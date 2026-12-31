import { promises as fs, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { Game } from '../src/api';
import { type Files, findAssets, listFor, type Lost, type Source, tidy } from '../src/core/assets';
import { type Bsp, crc32, LUMP, readBSP, readGame, readPak, withLumps, writeBSP } from '../src/core/bsp';
import { type Fgd, parseFGD } from '../src/core/fgd';
import { block, get, parseKV } from '../src/core/kv';
import { mountsOf, steamLibraries } from './games';
import { saveBSP } from './light';
import { type Entry, Vpk } from './vpk';

export interface PackOptions {
  /** Only look: `added` and `bytes` then say what `pack` would add. */
  check?: boolean;
  /** Also pack files that stand in for one of the game's own with other contents. */
  changed?: boolean;
  /** Also write the lists that make the game load custom sounds, soundscapes and particles with this map, where the map has none. */
  lists?: boolean;
  /** Game paths to pack as well when they are custom, whether or not the map is seen to use them. */
  carry?: string[];
  /** Where to write. The map itself by default. */
  out?: string;
  fgd?: Fgd;
}
export interface PackReport {
  added: { path: string; size: number }[]; missing: Lost[]; bytes: number;
  /** Whether the map was written. */
  wrote: boolean;
  /** Files that replace one of the game's own on this computer only. Other players see the game's version. */
  changed: Lost[];
  /** Files from another mounted game, which other players need as well. */
  other: (Lost & { game: string })[];
  /** Files a map cannot carry, such as movies. */
  apart: Lost[];
  notes: string[];
}

const KNOWN = 0x71f617d0;
/** File names and sizes from one of Steam's own lists of what it installed. */
function readManifest(d: Uint8Array, out: Map<string, number>) {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let p = 0;
  const num = () => { let r = 0, m = 1; for (;;) { const c = d[p++]; r += (c & 127) * m; if (c < 128) return r; m *= 128; } };
  const fields = (end: number, on: (k: number, value: number, from: number) => void) => {
    while (p < end) { const k = num(), t = k & 7; if (t === 0) on(k >>> 3, num(), 0); else if (t === 2) { const n = num(), from = p; on(k >>> 3, n, from); p = from + n; } else if (t === 1) p += 8; else if (t === 5) p += 4; else throw new Error('Unknown list format'); }
  };
  const dec = new TextDecoder();
  while (p + 8 <= d.length) {
    const id = v.getUint32(p, true), end = p + 8 + v.getUint32(p + 4, true);
    if (id === 0x32c415ab || end > d.length) break;
    p += 8;
    if (id === KNOWN) fields(end, (k, n, from) => { if (k !== 1 || !from) return; let name = '', size = 0; p = from; fields(from + n, (k, x, at) => { if (k === 1 && at) name = dec.decode(d.subarray(at, at + x)); else if (k === 2) size = x; }); if (name) out.set(tidy(name), size); });
    // The names can be scrambled, in which case the list is of no use.
    else if (id === 0x1f4812be) fields(end, (k, x) => { if (k === 4 && x) out.clear(); });
    p = end;
  }
}
interface App { name: string; root: string; files: Map<string, number> | null }
const apps = new Map<string, { stamp: string; app: App }>();
/** The Steam game a folder belongs to, with the files Steam installed for it. */
function appAt(dir: string): App | null {
  for (const lib of steamLibraries()) {
    const common = path.join(lib, 'steamapps', 'common') + path.sep;
    if (!(dir + path.sep).toLowerCase().startsWith(common.toLowerCase())) continue;
    const name = dir.slice(common.length).split(path.sep)[0];
    return name ? appNamed(lib, (k) => get(k, 'installdir')?.toLowerCase() === name.toLowerCase()) ?? { name, root: common + name, files: null } : null;
  }
  return null;
}
function appNamed(lib: string, is: (k: NonNullable<ReturnType<typeof block>>) => boolean): App | null {
  const dir = path.join(lib, 'steamapps');
  const depots: string[] = [];
  let name = '', root = '';
  for (const f of ls(dir)) {
    if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
    const k = calm(() => parseKV(readFileSync(path.join(dir, f), 'latin1'))[0]?.kids);
    if (!k || !is(k)) continue;
    // A game and its demo or tools can share a folder.
    const called = get(k, 'name') ?? ''; if (!name || called.length < name.length) name = called; root = path.join(dir, 'common', get(k, 'installdir') ?? '');
    for (const d of block(k, 'InstalledDepots') ?? []) { const m = get(d.kids, 'manifest'); if (m) depots.push(`${d.key}_${m}.manifest`); }
  }
  if (!root) return null;
  const stamp = depots.join(), old = apps.get(root.toLowerCase());
  if (old?.stamp === stamp) return old.app;
  const files = new Map<string, number>();
  let whole = depots.length > 0;
  for (const m of depots) {
    let d: Buffer | null = null;
    for (const l of steamLibraries()) try { d = readFileSync(path.join(l, 'depotcache', m)); break; } catch { /* Steam keeps them in its own folder */ }
    try { const n = files.size; if (d) readManifest(d, files); if (!d || files.size === n && d.length > 400) whole = false; } catch { whole = false; }
  }
  const app: App = { name, root, files: whole ? files : null };
  apps.set(root.toLowerCase(), { stamp, app });
  return app;
}
/** Steam locks these files for a moment while it writes them. */
function calm<T>(read: () => T): T | null { for (let i = 0; i < 8; i++) try { return read(); } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); } return null; }
/**
 * Tells the files Steam installed from the user's own, for files in the same Steam game as `dir`. An edited file counts as the user's.
 * Null when `dir` is in no Steam game or Steam's lists cannot be read. Ask once for many files: this reads the lists again if they changed.
 */
export function shippedIn(dir: string): ((file: string) => boolean) | null {
  const app = appAt(path.resolve(dir)), files = app?.files;
  if (!app || !files) return null;
  return (file) => { const size = files.get(tidy(path.relative(app.root, path.resolve(file)))); if (size === undefined) return false; try { return statSync(file).size === size; } catch { return false; } };
}
/** What a packed file holds, or null when it is compressed in a way Node cannot undo. */
function plain(f: ReturnType<typeof readPak>[number]): Uint8Array | null { if (f.method === 0) return f.data; try { return f.method === 8 ? inflateRawSync(f.data) : null; } catch { return null; } }
const ls = (d: string) => { try { return readdirSync(d); } catch { return []; } };

interface Place { path: string; vpk?: Vpk; app: App | null; ours: boolean; /** For an archive, whether Steam installed it. */ shipped: boolean }
type Hit = { place: Place; from: Exclude<Source, 'pak'>; size: number } & ({ file: string } | { vpk: Vpk; entry: Entry });

/** The game's folders, seen by who the files came from. */
class Library implements Files {
  private places: Place[] = [];
  private dirs = new Map<string, Map<string, string>>();
  private hits = new Map<string, Hit[]>();
  readonly packed: Map<string, ReturnType<typeof readPak>[number]>;
  readonly notes: string[] = [];
  private mine = new Set<string>();
  /** `changed`: this computer's version wins over the game's when they differ. */
  constructor(b: Bsp, private changed: boolean) { this.packed = new Map(readPak(b).map((f) => [tidy(f.name), f])); }

  static async open(g: Game, b: Bsp, changed = false): Promise<Library> {
    const l = new Library(b, changed), info = parseKV(readFileSync(g.id, 'latin1')).find((k) => k.key.toLowerCase() === 'gameinfo')?.kids, id = get(block(info, 'FileSystem'), 'SteamAppId');
    // A mod kept elsewhere still runs on the game whose number it gives.
    const own = new Set([appAt(path.resolve(g.root)), ...steamLibraries().map((lib) => id ? appNamed(lib, (k) => get(k, 'appid') === id) : null)].flatMap((a) => a ? [a.root.toLowerCase()] : []));
    l.places = (await Promise.all(mountsOf(g).map(async (m): Promise<Place | null> => {
      const app = appAt(m.path), ours = !!app && own.has(app.root.toLowerCase()), rel = app ? tidy(path.relative(app.root, m.path)) : '';
      if (m.kind === 'dir') return { path: m.path, app, ours, shipped: false };
      const shipped = !!app && (app.files ? app.files.has(rel) : !/_dlc[3-9]\d*\/|(^|\/)(custom|addons|download|workshop)\//.test(rel));
      try { return { path: m.path, vpk: await Vpk.open(m.path), app, ours, shipped }; } catch (e) { l.notes.push(`${m.path} could not be read: ${e instanceof Error ? e.message : e}.`); return null; }
    }))).filter((p): p is Place => !!p);
    for (const a of new Set(l.places.flatMap((p) => p.ours && p.app && !p.app.files ? [p.app.name] : []))) l.notes.push(`Steam's list of ${a}'s files was not found, so loose files in its folders count as yours unless the game's archives hold the same file.`);
    return l;
  }
  private dir(d: string): Map<string, string> {
    let m = this.dirs.get(d);
    if (!m) { m = new Map(); try { for (const f of readdirSync(d, { withFileTypes: true })) m.set(f.name.toLowerCase(), (f.isDirectory() ? '/' : '') + f.name); } catch { /* not every folder has every subfolder */ } this.dirs.set(d, m); }
    return m;
  }
  /** Every copy in the game's folders, best first. */
  find(p: string): Hit[] {
    let h = this.hits.get(p);
    if (h) return h;
    this.hits.set(p, h = []);
    const cut = p.lastIndexOf('/'), folder = p.slice(0, Math.max(0, cut)), name = p.slice(cut + 1);
    for (const place of this.places) {
      const from = (shipped: boolean) => !shipped ? 'custom' : place.ours ? 'game' : 'other';
      if (place.vpk) { const e = place.vpk.files.get(p); if (e) h.push({ place, from: from(place.shipped), size: e.length + (e.preload?.length ?? 0), vpk: place.vpk, entry: e }); continue; }
      const real = this.dir(path.join(place.path, folder)).get(name);
      if (!real || real[0] === '/') continue;
      const file = path.join(place.path, folder, real), size = statSync(file, { throwIfNoEntry: false })?.size;
      if (size === undefined) continue;
      const was = place.app?.files?.get(tidy(path.relative(place.app.root, file)));
      h.push({ place, from: from(was === size), size, file });
    }
    return h;
  }
  async bytes(h: Hit): Promise<Buffer> {
    if (!('file' in h)) { const d = await h.vpk.read(h.entry); if (crc32(d) !== h.entry.crc) throw new Error(`${h.place.path} is damaged`); return d; }
    return fs.readFile(h.file);
  }
  /** The copy that decides where a file belongs: the game's, then this computer's, then another game's. */
  best(p: string): Hit | undefined { const h = this.find(p); return this.mine.has(p) ? h[0] : h.find((x) => x.from === 'game') ?? h.find((x) => x.from === 'custom') ?? h[0]; }
  async where(p: string): Promise<Source | null> { if (this.changed && await this.hides(p)) this.mine.add(p); return this.packed.has(p) ? 'pak' : this.best(p)?.from ?? null; }
  async read(p: string): Promise<Uint8Array | null> {
    const f = this.packed.get(p);
    if (f) return plain(f);
    const h = this.best(p);
    return h ? this.bytes(h) : null;
  }
  async copies(p: string): Promise<{ from: Source; data: Uint8Array }[]> {
    const f = this.packed.get(p), d = f && plain(f);
    return [...(d ? [{ from: 'pak' as const, data: d }] : []), ...await Promise.all(this.find(p).map(async (h) => ({ from: h.from, data: await this.bytes(h) })))];
  }
  async list(folder: string, ext: string, deep = false): Promise<string[]> {
    const out = new Set<string>(), add = (k: string) => { if (k.startsWith(folder) && k.endsWith(ext) && (deep || !k.includes('/', folder.length))) out.add(k); };
    const walk = (root: string, rel: string) => { for (const [k, real] of this.dir(path.join(root, rel))) if (real[0] !== '/') add(rel + k); else if (deep) walk(root, rel + k + '/'); };
    for (const k of this.packed.keys()) add(k);
    for (const p of this.places) if (p.vpk) for (const k of p.vpk.files.keys()) add(k); else walk(p.path, folder);
    return [...out];
  }
  /** Files on this computer that hide one of the game's own and differ from it. */
  async hides(p: string): Promise<Hit | null> {
    if (this.packed.has(p)) return null;
    const h = this.find(p), i = h.findIndex((x) => x.from === 'game'), top = h[0];
    if (i < 1 || top.from !== 'custom') return null;
    return top.size === h[i].size && (await this.bytes(top)).equals(await this.bytes(h[i])) ? null : top;
  }
  async close() { await Promise.all(this.places.map((p) => p.vpk?.close())); }
}

/** Names are stored with one byte a letter, as the game and the map's own lists have them. Null for a name that does not fit. */
let letters: Map<string, number> | null = null;
function nameBytes(s: string): Uint8Array | null {
  letters ??= new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder('latin1').decode(Uint8Array.of(i)), i]));
  const out = Array.from(s, (c) => letters!.get(c));
  return out.includes(undefined) ? null : Uint8Array.from(out as number[]);
}
/** Adds files to a pack without touching a byte of the ones in it. */
export function addToPak(old: Uint8Array, add: { name: string; data: Uint8Array }[]): Uint8Array {
  const v = new DataView(old.buffer, old.byteOffset, old.byteLength);
  let end = old.length - 22;
  if (old.length) while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (old.length && end < 0) throw new Error('The packed files cannot be read');
  const count = old.length ? v.getUint16(end + 10, true) : 0, dir = old.length ? v.getUint32(end + 16, true) : 0, size = old.length ? v.getUint32(end + 12, true) : 0;
  if (dir + size > Math.max(0, end)) throw new Error('The packed file list is broken');
  if (count + add.length > 65535) throw new Error('Too many packed files');
  const names = add.map((f) => { const n = nameBytes(f.name); if (!n) throw new Error(`${f.name} has letters that cannot be packed`); return n; }), tail = old.length ? old.slice(end) : new Uint8Array(22), more = add.reduce((n, f, i) => n + 30 + names[i].length + f.data.length, 0), rows = add.reduce((n, _, i) => n + 46 + names[i].length, 0);
  // Everything between the last file and the list stays, so old offsets still hold.
  const out = new Uint8Array(dir + more + size + rows + tail.length), o = new DataView(out.buffer), list = dir + more;
  out.set(old.subarray(0, dir)); out.set(old.subarray(dir, dir + size), list);
  let p = dir, q = list + size;
  add.forEach((f, i) => {
    const n = names[i], head = (at: number) => { o.setUint16(at, 10, true); o.setUint32(at + 10, crc, true); o.setUint32(at + 14, f.data.length, true); o.setUint32(at + 18, f.data.length, true); o.setUint16(at + 22, n.length, true); }, crc = crc32(f.data);
    o.setUint32(q, 0x02014b50, true); o.setUint16(q + 4, 20, true); head(q + 6); o.setUint32(q + 42, p, true); out.set(n, q + 46); q += 46 + n.length;
    o.setUint32(p, 0x04034b50, true); head(p + 4); out.set(n, p + 30); out.set(f.data, p + 30 + n.length); p += 30 + n.length + f.data.length;
  });
  out.set(tail, q); o.setUint32(q, 0x06054b50, true);
  o.setUint16(q + 8, count + add.length, true); o.setUint16(q + 10, count + add.length, true); o.setUint32(q + 12, size + rows, true); o.setUint32(q + 16, list, true);
  return out;
}
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
/** Reads a finished map back: every old file as it was, every new one whole, every other lump untouched. */
function verify(file: Uint8Array, old: Bsp, add: { name: string; data: Uint8Array }[]) {
  const b = readBSP(file), now = readPak(b), was = readPak(old), bad = (n: string) => new Error(`${n} did not survive packing, so the map was left alone`);
  if (now.length !== was.length + add.length) throw bad('The file list');
  // In order, since a pack can hold one name twice.
  was.forEach((f, i) => { const n = now[i]; if (n.name !== f.name || n.crc !== f.crc || n.method !== f.method || !same(n.data, f.data)) throw bad(f.name); });
  add.forEach((f, i) => { const n = now[was.length + i]; if (n.name !== f.name || n.crc !== crc32(n.data) || !same(n.data, f.data)) throw bad(f.name); });
  b.lumps.forEach((l, i) => { if (i !== LUMP.PAKFILE && i !== LUMP.GAME && !same(l.data, old.lumps[i].data)) throw bad(`Lump ${i}`); });
  const g = readGame(b);
  readGame(old).forEach((l, i) => { if (g[i]?.id !== l.id || !same(g[i].data, l.data)) throw bad(`Game lump ${l.id}`); });
}

function fgdOf(g: Game): Fgd | undefined {
  const dirs = [path.dirname(g.fgd), g.bin, path.join(g.root, 'bin'), g.dir];
  try { return parseFGD(readFileSync(g.fgd, 'latin1'), (n) => { for (const d of dirs) try { return readFileSync(path.join(d, n), 'latin1'); } catch { /* try the next */ } return null; }); } catch { return undefined; }
}

/** Virus scanners and the game hold a map for a moment, so this waits a little before it gives up. */
async function free<T>(file: string, run: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) try { return await run(); } catch (e) {
    if (!/^(EPERM|EBUSY|EACCES)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e;
    if (i > 3) throw new Error(`${path.basename(file)} is in use by another program or cannot be written there, so nothing was packed. Close the program and try again.`, { cause: e });
    await new Promise((r) => setTimeout(r, 100 << i));
  }
}

/** Puts every custom file a compiled map uses into the map. Nothing to add leaves the file as it is. */
export async function pack(bspPath: string, game: Game, opts: PackOptions = {}): Promise<PackReport> {
  const stamp = async () => { const s = await fs.stat(bspPath); return `${s.size} ${s.mtimeMs}`; }, before = await stamp();
  const old = readBSP(await free(bspPath, () => fs.readFile(bspPath))), map = path.basename(bspPath).replace(/\.bsp$/i, '').toLowerCase(), lib = await Library.open(game, old, opts.changed);
  try {
    const fgd = opts.fgd ?? fgdOf(game), a = await findAssets(old, map, lib, fgd), add: { name: string; data: Uint8Array }[] = [], notes = [...lib.notes, ...a.notes], changed: Lost[] = [], other: PackReport['other'] = [], apart: Lost[] = [];
    if (!fgd) notes.push('The game\'s entity list could not be read, so some files named in entity settings may be left out.');
    const seen = new Set(a.files.map((f) => f.path));
    // A project's own files, such as scripts that only other scripts name.
    for (const p of new Set((opts.carry ?? []).map(tidy))) if (!seen.has(p) && await lib.where(p) === 'custom') a.files.push({ path: p, from: 'custom', by: ['the project'] });
    for (const f of a.files) {
      if (f.from !== 'pak' && await lib.hides(f.path)) changed.push({ path: f.path, by: f.by });
      if (f.from === 'custom') { if (/\.(bik|webm)$/.test(f.path)) apart.push({ path: f.path, by: f.by }); else if (!nameBytes(f.path)) notes.push(`${f.path} was not packed, because the game cannot read its name. Rename it with plain letters.`); else add.push({ name: f.path, data: await lib.bytes(lib.best(f.path)!) }); }
      else if (f.from === 'other') other.push({ path: f.path, by: f.by, game: lib.best(f.path)!.place.app!.name });
    }
    for (const kind of ['sound', 'soundscape', 'particle'] as const) {
      const l = a.unlisted.filter((u) => u.kind === kind), name = listFor(kind, map);
      if (!l.length) continue;
      const free = !a.files.some((f) => f.path === name);
      if (opts.lists && free) add.push({ name, data: kind === 'particle' ? Buffer.from(`"particles_manifest"\r\n{\r\n${l.map((u) => `\t"file"\t"${u.path}"\r\n`).join('')}}\r\n`, 'latin1') : Buffer.concat(await Promise.all(l.map(async (u) => Buffer.from([...await lib.read(u.path) ?? [], 13, 10])))) });
      else notes.push(`The game does not load ${l.map((u) => u.path).join(', ')} by itself, so ${l.flatMap((u) => u.names).slice(0, 5).join(', ')} may not work for other players. ${free ? `A list named ${name} can load ${l.length > 1 ? 'them' : 'it'} with the map.` : `${kind === 'particle' ? 'Name' : 'Copy'} ${l.length > 1 ? 'them' : 'it'} in${kind === 'particle' ? '' : 'to'} ${name}.`}`);
    }
    const report: PackReport = { added: add.map((f) => ({ path: f.name, size: f.data.length })), missing: a.missing, bytes: add.reduce((n, f) => n + f.data.length, 0), wrote: false, changed, other, apart, notes };
    if (opts.check || !add.length) return report;
    const to = opts.out ?? bspPath, at = await fs.stat(to).catch(() => null);
    if (at && !(at.mode & 0o200)) throw new Error(`${path.basename(to)} is read-only, so nothing was packed.`);
    if (Number(before.split(' ')[0]) + report.bytes > 0x7ff00000) throw new Error(`The custom files take ${Math.round(report.bytes / 1e6)} MB, which would make the map larger than the 2 GB a map can be. Nothing was packed.`);
    const file = writeBSP(withLumps(old, { [LUMP.PAKFILE]: { data: addToPak(old.lumps[LUMP.PAKFILE].data, add) } }));
    verify(file, old, add);
    if (await stamp() !== before) throw new Error('The map changed while it was being packed');
    await free(to, () => saveBSP(to, file));
    report.wrote = true;
    return report;
  } finally { await lib.close(); }
}
/** Only looks, for a map that HammerAddons has packed. */
export const checkPack = (bspPath: string, game: Game, opts: PackOptions = {}) => pack(bspPath, game, { ...opts, check: true });
