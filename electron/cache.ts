import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { deserialize, serialize } from 'node:v8';
import type { CompileJob, Game } from '../src/api';
import { type Bsp, entities, LUMP, readBSP, readGame, readPak, staticPropKey, withGame, withLumps, withPak, writeBSP } from '../src/core/bsp';
import { mountsOf } from './games';

/**
 * Remembers what compile steps made, so a step whose input is the same can be skipped. vbsp and HammerAddons take seconds and always
 * run when anything changed; visibility and lighting are looked up by what those two produced. When in doubt there is no key, and
 * the step runs.
 */
const looker = () => process.env.MALLET_STAMP ?? path.join(__dirname, 'mstamp.exe'), LIMIT = 2e9, FORMAT = 'mallet-1';
const sha = (...p: (string | Uint8Array)[]) => { const h = createHash('sha1'); for (const x of p) { h.update(`${x.length}:`); h.update(x); } return h.digest('hex'); };
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

/** A file as it is now. HammerAddons writes its settings again on every run, so those go by what they say. */
const stamp = async (f: string) => { try { if (/\.vdf$/i.test(f)) return `${f}|${sha(await fs.readFile(f))}`; const s = await fs.stat(f); return `${f}|${s.size}|${s.mtimeMs}`; } catch { return `${f}|none`; } };
/** Names, sizes and dates of the game's files: `all` of them, and `look`, the ones light depends on. Some games mount over a hundred thousand, so a small program of our own looks. */
async function world(g: Game) {
  const mounts = mountsOf(g), vpks = await Promise.all(mounts.map((m) => m.kind === 'vpk' ? stamp(m.path) : ''));
  const [all, look] = await new Promise<string[]>((done, fail) => {
    const p = execFile(looker(), (e, o) => { const l = o.trim().split(' '); if (e || l.length !== 2) fail(e ?? new Error('mstamp said nothing')); else done(l); });
    p.stdin!.on('error', () => {}); p.stdin!.end(mounts.filter((m) => m.kind !== 'vpk').map((m) => m.path + '\n').join(''));
  });
  // Which mount comes first decides which file is used.
  const order = mounts.map((m, i) => vpks[i] || m.path).join('\n');
  return { all: sha(all, order), look: sha(look, order) };
}
/** The map without what only the editor uses. */
const plain = (t: string) => t.replace(/^(versioninfo|viewsettings|cameras)\s*\{[\s\S]*?^\}/gm, '').replace(/^\s*"mapversion"\s+"\d*"\s*$/gm, '');
/** The map and every instance in it, wherever vbsp could find one. A missing one is noted, so the key changes if it turns up; Valve's own maps have some. */
async function mapKey(g: Game, map: string): Promise<string> {
  const seen = new Set<string>(), roots: string[] = [];
  for (let at = path.dirname(path.resolve(map)); ;) { roots.push(at); const up = path.dirname(at); if (up === at) break; at = up; }
  const info = await fs.readFile(path.join(g.dir, 'gameinfo.txt'), 'latin1').catch(() => ''), extra = /"?instancepath"?\s+"([^"]+)"/i.exec(info)?.[1];
  roots.push(g.dir, g.root, path.join(g.dir, 'maps'), path.join(g.root, 'sdk_content', 'maps')); for (const m of mountsOf(g)) if (m.kind !== 'vpk') roots.push(m.path, path.join(m.path, 'maps'));
  if (extra) roots.push(path.resolve(g.dir, extra), path.resolve(g.root, extra));
  const main = await fs.readFile(map, 'latin1'), todo = [main], out = [plain(main)];
  while (todo.length) for (const m of todo.pop()!.matchAll(/^\s*"file"\s+"([^"]+)"/gim)) {
    const name = m[1].replace(/\\/g, '/');
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase()); out.push(name);
    for (const r of new Set(roots)) for (const f of /\.vmf$/i.test(name) ? [name] : [name, name + '.vmf']) {
      const at = path.resolve(r, f), t = await fs.readFile(at, 'latin1').catch(() => null);
      if (t !== null) { out.push(at, plain(t)); todo.push(t); }
    }
  }
  return sha(...out);
}

/** Entities that only do logic, so visibility and light come out the same without them. */
const LOGIC = /^(logic_|math_|filter_|game_|point_(client|server)command$|point_(template|teleport|viewcontrol)$|ambient_generic$|env_(fade|shake|message|hudhint|instructor_hint|texturetoggle|soundscape.*)$|info_(target|player_start)$|func_instance_io_proxy$)/i;
/** What visibility or light can depend on in a compiled map. Output connections and logic are left out, and for visibility also lights and props. */
function shape(b: Bsp, vis: boolean): string {
  const E = entities(b), get = (e: { key: string; value?: string }[], k: string) => e.find((x) => x.key.toLowerCase() === k)?.value ?? '';
  // Spotlights can point at any entity.
  const aim = new Set(E.filter((e) => /^light/i.test(get(e, 'classname'))).map((e) => get(e, 'target').toLowerCase()).filter(Boolean));
  const ents = E.filter((e) => !(vis && /^(light|prop_)/i.test(get(e, 'classname')))).filter((e) => !LOGIC.test(get(e, 'classname')) || get(e, 'model') || aim.has(get(e, 'targetname').toLowerCase()))
    .map((e) => e.filter((x) => !/^mapversion$/i.test(x.key) && !(/^on/i.test(x.key) && (x.value ?? '').split(/[,\x1b]/).length >= 5)).map((x) => `${x.key}\t${x.value}`).join('\n'));
  const lumps = b.lumps.flatMap((l, i) => i === LUMP.ENTITIES || i === LUMP.GAME || i === LUMP.PAKFILE ? [] : [`${i} ${l.version}`, l.data]);
  const game = readGame(b).flatMap((g) => [`${g.id} ${g.version} ${g.flags}`, g.id === 'sprp' ? staticPropKey(b, g) : g.data]);
  const pak = readPak(b).filter((f) => /^(materials|models)[\\/]|\.rad$/i.test(f.name)).flatMap((f) => [f.name, f.data]);
  return sha(String(b.version), ents.join('\n\n'), ...lumps, ...game, ...pak);
}

interface Delta { /** Entities put after the ones there were. */ more?: Uint8Array; lumps: { i: number; version: number; data: Uint8Array }[]; game: { id: string; flags: number; version: number; data: Uint8Array }[] | null; pak: { name: string; data: Uint8Array }[] }
/** Where the entity text ends, without the zeros after it. */
const textEnd = (d: Uint8Array) => { let n = d.length; while (n && d[n - 1] === 0) n--; return n; };
/** What a step changed in the map. Null when it did something that cannot be carried over to another build of the map. */
function diff(a: Bsp, b: Bsp): Delta | null {
  const d: Delta = { lumps: [], game: null, pak: [] };
  for (let i = 0; i < 64; i++) {
    if (i === LUMP.GAME || i === LUMP.PAKFILE || same(a.lumps[i].data, b.lumps[i].data) && a.lumps[i].version === b.lumps[i].version) continue;
    if (i === LUMP.ENTITIES) { const n = textEnd(a.lumps[i].data); if (b.lumps[i].data.length <= n || !same(a.lumps[i].data.subarray(0, n), b.lumps[i].data.subarray(0, n))) return null; d.more = b.lumps[i].data.slice(n); continue; }
    d.lumps.push({ i, version: b.lumps[i].version, data: b.lumps[i].data });
  }
  const G = readGame(a), H = readGame(b);
  if (G.length !== H.length || G.some((x, i) => x.id !== H[i].id || x.version !== H[i].version || x.flags !== H[i].flags || !same(x.data, H[i].data))) d.game = H;
  const P = new Map(readPak(a).map((f) => [f.name, f])), Q = readPak(b), names = new Set(Q.map((f) => f.name));
  if ([...P.keys()].some((n) => !names.has(n)) || a.version !== b.version) return null;
  for (const f of Q) { const o = P.get(f.name); if (o && same(o.data, f.data) && o.method === f.method) continue; if (f.method) return null; d.pak.push({ name: f.name, data: f.data }); }
  return d;
}
function apply(a: Bsp, d: Delta): Uint8Array {
  let b = withLumps(a, Object.fromEntries(d.lumps.map((l) => [l.i, l])));
  if (d.more) { const l = a.lumps[LUMP.ENTITIES], n = textEnd(l.data), data = new Uint8Array(n + d.more.length); data.set(l.data.subarray(0, n)); data.set(d.more, n); b = withLumps(b, { [LUMP.ENTITIES]: { data, version: l.version } }); }
  if (d.game) b = withGame(b, d.game);
  if (d.pak.length) b = withPak(b, d.pak);
  return writeBSP(b);
}

/** One map's stored results. Anything that goes wrong here means "not stored", never a failed compile. */
export class Cache {
  private constructor(private dir: string, private base: string, private look: string, private full: string, private scratch: boolean) {}
  /** `tools` are the programs and settings this compile uses, `root` is the folder to keep results in. */
  static async open(g: Game, job: CompileJob, base: string, tools: string[], root: string): Promise<Cache | null> {
    if (job.onlyEnts || !existsSync(looker())) return null;
    try {
      const dir = path.join(root, sha(path.resolve(base).toLowerCase()));
      const ours = ['main.cjs', 'optimize.cjs', 'cubes.cjs', 'mbsp.cjs', 'light.js', 'light-preload.cjs', 'light.html', 'native.cjs', 'mray.exe', 'mvis.exe', 'mbsp.exe', 'mstamp.exe'].map((f) => path.join(__dirname, f));
      const [w, map, stamps] = await Promise.all([world(g), mapKey(g, base + '.vmf'), Promise.all([...ours, ...tools, base + '.rad'].map(stamp))]);
      const look = sha(FORMAT, g.id, w.look, ...stamps), { run: _r, scratch: _s, map: _m, ...options } = job;
      return new Cache(dir, base, look, sha(look, w.all, map, JSON.stringify(Object.entries(options).sort())), !!job.scratch);
    } catch (e) { console.error('Compile cache', e); return null; }
  }
  private async load(name: string, key: string): Promise<unknown> {
    if (this.scratch) return null;
    try {
      const d = await fs.readFile(path.join(this.dir, name));
      if (d.toString('latin1', 0, 40) !== key || d.toString('latin1', 40, 80) !== sha(d.subarray(80))) return null;
      void fs.utimes(this.dir, new Date(), new Date()).catch(() => {});
      return deserialize(d.subarray(80));
    } catch { return null; }
  }
  private async save(name: string, key: string, value: unknown) {
    const f = path.join(this.dir, name), body = serialize(value);
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(f + '.new', Buffer.concat([Buffer.from(key + sha(body), 'latin1'), body])); await fs.rename(f + '.new', f);
  }
  /** Puts the last finished map back if nothing it was made from has changed. */
  async whole(): Promise<boolean> {
    const d = await this.load('map', this.full) as Uint8Array | null, to = this.base + '.bsp';
    if (!d) return false;
    const now = await fs.readFile(to).catch(() => null);
    if (!now || !same(now, d)) await fs.writeFile(to, d);
    return true;
  }
  async keepWhole() {
    try { await this.save('map', this.full, new Uint8Array(await fs.readFile(this.base + '.bsp'))); } catch (e) { console.error('Compile cache', e); }
    await tidy(path.dirname(this.dir), this.dir).catch(() => {});
  }
  /** Runs a step, or puts back what it made last time from the same input. `step` answers whether its result may be kept. */
  async step(name: string, options: string, step: () => Promise<boolean>): Promise<boolean> {
    const f = this.base + '.bsp', file = `${name}-${options.replace(/\W+/g, '-')}`;
    let key = '', before: Bsp | null = null;
    try {
      before = readBSP(await fs.readFile(f));
      // The visibility step also reads the file of openings that vbsp leaves beside the map.
      key = sha(this.look, name, options, shape(before, name === 'vis'), name === 'vis' ? await fs.readFile(this.base + '.prt') : '');
      const d = await this.load(file, key) as Delta | null;
      if (d) { const out = apply(before, d); readBSP(out); await fs.writeFile(f, out); return true; }
    } catch (e) { key = ''; console.error('Compile cache', e); }
    if (await step() && key && before) try { const d = diff(before, readBSP(readFileSync(f))); if (d) await this.save(file, key, d); } catch (e) { console.error('Compile cache', e); }
    return false;
  }
}
/** Drops the maps compiled longest ago once the folder is over its limit. */
async function tidy(root: string, keep: string) {
  const dirs = await Promise.all((await fs.readdir(root)).map(async (n) => { const d = path.join(root, n), s = await fs.stat(d); let size = 0; for (const f of await fs.readdir(d)) size += (await fs.stat(path.join(d, f))).size; return { d, size, at: s.mtimeMs }; }));
  let total = dirs.reduce((a, x) => a + x.size, 0);
  for (const x of dirs.sort((a, b) => a.at - b.at)) { if (total <= LIMIT) return; if (x.d === keep) continue; await fs.rm(x.d, { recursive: true, force: true }); total -= x.size; }
}
