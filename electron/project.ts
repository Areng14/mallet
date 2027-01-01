import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import type { Game, Project, ProjectFile } from '../src/api';
import { readPCF } from '../src/core/assets';
import { openCues } from '../src/core/cuefile';
import { readMDL } from '../src/core/mdl';
import { soundFile } from '../src/core/sound';
import { readText } from '../src/core/textfile';
import { getTexture, writeVTF } from '../src/core/vtfwrite';

/** The folders of a project that hold game files. */
export const KINDS = ['materials', 'models', 'sound', 'scripts', 'particles', 'resource'];
const FILE = 'project.json';

/** The project a map belongs to: the folder it sits in, when that has a project file. Every map in the folder is part of it. */
export async function projectOf(map: string | null): Promise<Project | null> {
  if (!map) return null;
  const root = path.dirname(map);
  try {
    const j = JSON.parse(await fs.readFile(path.join(root, FILE), 'utf8')) as { mallet?: number; name?: string; game?: string };
    if (!j.mallet || !/\.vmf$/i.test(map)) return null;
    return { root, name: String(j.name ?? path.basename(root)), map, game: String(j.game ?? '') };
  } catch { return null; }
}
async function walk(dir: string, rel: string, out: ProjectFile[], depth = 0) {
  if (depth > 16) return;
  for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const f = path.join(dir, d.name), r = rel + '/' + d.name;
    if (d.isDirectory()) await walk(f, r, out, depth + 1);
    else if (d.isFile() && !/\.tmp$/i.test(d.name)) { const s = await fs.stat(f).catch(() => null); if (s) out.push({ path: r, size: s.size, time: s.mtimeMs }); }
  }
}
export async function filesOf(root: string, kinds = [...KINDS, 'instances']): Promise<ProjectFile[]> {
  const out: ProjectFile[] = [];
  await Promise.all(kinds.map((k) => walk(path.join(root, k), k, out)));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
/** The project's maps. The copy that a compile makes to start at the camera is not one of them. */
export async function mapsOf(root: string): Promise<ProjectFile[]> {
  const out: ProjectFile[] = [];
  for (const n of await fs.readdir(root).catch(() => [] as string[])) {
    if (!/\.vmf$/i.test(n)) continue; const f = path.join(root, n), s = await fs.stat(f).catch(() => null); if (!s?.isFile()) continue;
    if (/_here\.vmf$/i.test(n) && (await fs.readFile(f, 'latin1').catch(() => '')).includes('"mallet_here"')) continue;
    out.push({ path: n, size: s.size, time: s.mtimeMs });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
/** A path inside the project, or an error for one that leaves it. */
export function inside(root: string, rel: string): string {
  const f = path.resolve(root, rel), r = path.relative(path.resolve(root), f);
  if (/^[^\\/]+\.vmf$/i.test(r) && !r.startsWith('..')) return f;
  if (!r || r.startsWith('..') || path.isAbsolute(r) || ![...KINDS, 'instances'].includes(r.split(path.sep)[0].toLowerCase())) throw new Error('That file is not part of the project.');
  return f;
}
/** Sounds and effects that a map asks for by name: the files each name is in, and what it needs itself. */
type Names = Map<string, { file: string; uses: string[] }[]>;
async function namesIn(have: Map<string, string>): Promise<Names> {
  const out: Names = new Map(), add = (n: string, file: string, uses: string[]) => { const k = n.toLowerCase(), l = out.get(k); if (l) l.push({ file, uses }); else out.set(k, [{ file, uses }]); };
  for (const [p, f] of have) try {
    if (/^scripts\/(.+\/)?[^/]*sounds?[^/]*\.txt$/.test(p)) for (const c of openCues(readText(await fs.readFile(f)).text) ?? []) add(c.name, p, c.waves.map(soundFile));
    if (p.startsWith('particles/') && p.endsWith('.pcf')) for (const e of readPCF(await fs.readFile(f))) add(e.name, p, [...e.materials, ...e.models, ...e.kids]);
  } catch { /* A broken file is named when it is opened or packed. */ }
  return out;
}
/** Every custom file a map needs, found by trying each value in it as a file. `loose` gives the place of a file that only this computer has. */
export async function usedBy(text: string, loose: (p: string) => string | null, instance: (f: string) => Promise<{ path: string; text: string } | null>, names?: Names): Promise<{ files: Map<string, string>; maps: Map<string, string> }> {
  const files = new Map<string, string>(), maps = new Map<string, string>(), seen = new Set<string>();
  const tidy = (s: string) => s.trim().toLowerCase().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\//, '');
  const take = async (p: string): Promise<void> => {
    if (seen.has(p)) return; seen.add(p);
    const f = loose(p); if (!f) return; files.set(p, f);
    if (p.endsWith('.vmt') || p.endsWith('.nut')) for (const m of (await fs.readFile(f, 'latin1')).matchAll(/"([^"\r\n]*)"|([^\s"{}]+)/g)) await tryAll(m[1] ?? m[2]);
    if (p.endsWith('.mdl')) {
      const base = p.slice(0, -4); for (const e of ['.vvd', '.dx90.vtx', '.vtx', '.sw.vtx', '.dx80.vtx', '.phy', '.ani']) await take(base + e);
      const m = readMDL(await fs.readFile(f), null, null); for (const t of m.textures) for (const d of [...m.dirs, '']) await take('materials/' + tidy(d + '/' + t).replace(/\.vmt$/, '') + '.vmt');
    }
  };
  const tryAll = async (raw: string) => {
    if (raw.length > 260) return;
    const key = raw.trim().toLowerCase(), by = names?.get(key); if (by && !seen.has('name:' + key)) { seen.add('name:' + key); for (const n of by) { await take(n.file); for (const u of n.uses) await tryAll(u); } }
    for (const w of raw.includes(' ') ? [raw, ...raw.split(/\s+/)] : [raw]) {
      const v = tidy(w).replace(/^[*#@<>^)}$!?]+/, ''); if (!v || /^[-\d. ]*$/.test(v) || v.includes('..')) continue;
      const m = v.replace(/^materials\//, '').replace(/\.(vmt|vtf|spr)$/, '');
      await take(`materials/${m}.vmt`); await take(`materials/${m}.vtf`);
      if (v.endsWith('.mdl')) await take(v.startsWith('models/') ? v : 'models/' + v);
      if (/\.(wav|mp3)$/.test(v)) await take(v.startsWith('sound/') ? v : 'sound/' + v);
      await take(`scripts/vscripts/${v.replace(/\.nut$/, '')}.nut`);
      for (const s of ['bk', 'dn', 'ft', 'lf', 'rt', 'up']) await take(`materials/skybox/${v}${s}.vmt`);
    }
  };
  const read = async (t: string): Promise<void> => {
    const vals = new Set<string>(); for (const m of t.matchAll(/^\s*"([^"]*)"\s+"([^"\r\n]*)"/gm)) if (!/^(plane|uaxis|vaxis|id|origin|angles)$/i.test(m[1])) vals.add(m[2]);
    for (const v of vals) { if (/\.vmf$/i.test(v)) { const f = v.replace(/\\/g, '/').replace(/^\/+/, ''); if (maps.has(f.toLowerCase()) || f.split('/').includes('..') || path.isAbsolute(f)) continue; const i = await instance(f); if (i) { maps.set(f.toLowerCase(), i.path); await read(i.text); } } else await tryAll(v); }
  };
  await read(text); return { files, maps };
}
const clean = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
/** Makes the folder, with a copy of the map in it. Nothing is moved, and nothing that exists is written over. */
export async function makeProject(o: { parent: string; name: string; text: string; game: Game; used: Iterable<[string, string]> }): Promise<{ map: string; copied: number }> {
  const name = clean(o.name); if (!name) throw new Error('Give the project a name with letters or numbers.');
  const root = path.join(o.parent, name);
  if (existsSync(root)) throw new Error(`There is already a folder named ${name} there.`);
  // Built beside its final place, so a failure leaves nothing half made.
  const tmp = `${root}.${process.pid}.tmp`; let copied = 0;
  await fs.mkdir(tmp, { recursive: true });
  try {
    for (const p of ['scripts/vscripts', `materials/${name}`, 'models', 'sound', 'instances']) await fs.mkdir(path.join(tmp, p), { recursive: true });
    for (const [p, f] of o.used) { const to = path.join(tmp, p); if (path.relative(tmp, to).startsWith('..')) continue; await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(f, to); copied++; }
    await fs.writeFile(path.join(tmp, name + '.vmf'), o.text);
    await fs.writeFile(path.join(tmp, FILE), JSON.stringify({ mallet: 1, name, map: name + '.vmf', game: o.game.name }, null, 2) + '\n');
    await fs.rename(tmp, root);
  } catch (e) { await fs.rm(tmp, { recursive: true, force: true }); throw e; }
  return { map: path.join(root, name + '.vmf'), copied };
}

/** Puts another map in the project, with the custom files it uses. Files the project has already stay as they are; `kept` names the ones that differ. */
export async function addMap(p: Project, o: { name: string; text: string; used?: Iterable<[string, string]> }): Promise<{ map: string; copied: number; kept: string[] }> {
  const name = clean(o.name); if (!name) throw new Error('Give the map a name with letters or numbers.');
  const map = path.join(p.root, name + '.vmf'), kept: string[] = []; let copied = 0;
  if (existsSync(map)) throw new Error(`The project already has a map named ${name}.`);
  for (const [f, from] of o.used ?? []) {
    const to = path.join(p.root, f); if (path.relative(p.root, to).startsWith('..') || path.resolve(to) === path.resolve(from)) continue;
    if (existsSync(to)) { if (!(await fs.readFile(from)).equals(await fs.readFile(to))) kept.push(f); continue; }
    await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL); copied++;
  }
  await fs.writeFile(map, o.text, { flag: 'wx' });
  return { map, copied, kept };
}
type Inst = (map: string, f: string) => Promise<{ path: string; text: string } | null>;
/** The project's files that one map uses, and the ones that its other maps use. */
export async function usesOf(p: Project, text: string, instance: Inst): Promise<{ here: Set<string>; others: Set<string> }> {
  const have = new Map((await filesOf(p.root)).map((f) => [f.path.toLowerCase(), path.join(p.root, f.path)]));
  const names = await namesIn(have), of = async (map: string, t: string) => { const u = await usedBy(t, (f) => have.get(f) ?? null, (f) => instance(map, f), names); return [...u.files.keys(), ...u.maps.keys()]; };
  const rest = (await mapsOf(p.root)).map((m) => path.join(p.root, m.path)).filter((m) => m.toLowerCase() !== p.map.toLowerCase());
  const [here, ...others] = await Promise.all([of(p.map, text), ...rest.map(async (m) => of(m, await fs.readFile(m, 'latin1').catch(() => '')))]);
  return { here: new Set(here), others: new Set(others.flat()) };
}

/** Turns a picture into a texture and a material under the project's own folder. */
export async function addTexture(p: Project, file: string, rgba: Uint8Array, width: number, height: number): Promise<string> {
  const base = clean(path.basename(file).replace(/\.[^.]+$/, '')) || 'texture', dir = path.join(p.root, 'materials', p.name);
  let name = base; for (let i = 2; existsSync(path.join(dir, name + '.vmt')) || existsSync(path.join(dir, name + '.vtf')); i++) name = base + '_' + i;
  const img = getTexture(rgba, width, height), rel = `${p.name}/${name}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name + '.vtf'), writeVTF(img));
  await fs.writeFile(path.join(dir, name + '.vmt'), `"LightmappedGeneric"\r\n{\r\n\t"$basetexture" "${rel}"\r\n${img.clear ? '\t"$translucent" "1"\r\n' : ''}}\r\n`);
  return rel;
}

/** Puts a project's files where the game and the compilers look for them, for as long as a compile runs. */
export async function stage(g: Game, map: string): Promise<{ files: string[]; clash: string[]; undo(): Promise<void> } | null> {
  const p = await projectOf(map); if (!p) return null;
  const note = path.join(p.root, '.mallet-staged.json'), made: { file: string; size: number; time: number }[] = [], dirs: string[] = [], files: string[] = [], clash: string[] = [];
  const undo = async () => {
    for (const m of made) { const s = await fs.stat(m.file).catch(() => null); if (s && s.size === m.size && Math.abs(s.mtimeMs - m.time) < 2) await fs.rm(m.file, { force: true }).catch(() => {}); }
    for (const d of [...dirs].reverse()) await fs.rmdir(d).catch(() => {}); // Only goes when it is empty.
    await fs.rm(note, { force: true });
  };
  // Copies a crash left behind last time go first.
  try { const old = JSON.parse(await fs.readFile(note, 'utf8')) as { made: typeof made; dirs: string[] }, home = path.resolve(g.dir).toLowerCase() + path.sep; for (const m of old.made) if (path.resolve(m.file).toLowerCase().startsWith(home)) made.push(m); for (const d of old.dirs) if (path.resolve(d).toLowerCase().startsWith(home)) dirs.push(d); await undo(); made.length = dirs.length = 0; } catch { /* nothing was left */ }
  try {
    const all = await filesOf(p.root, KINDS), want: { from: string; to: string }[] = [];
    for (const f of all) {
      const from = path.join(p.root, f.path), to = path.join(g.dir, f.path);
      files.push(f.path.toLowerCase());
      if (existsSync(to)) { if (!(await fs.readFile(from)).equals(await fs.readFile(to))) clash.push(f.path); continue; }
      want.push({ from, to });
    }
    for (const { to } of want) { const need: string[] = []; for (let d = path.dirname(to); !existsSync(d) && !dirs.includes(d); d = path.dirname(d)) need.unshift(d); dirs.push(...need); }
    for (const { from, to } of want) { const s = await fs.stat(from); made.push({ file: to, size: s.size, time: Math.floor(s.mtimeMs) }); }
    // Written down before the first copy, so a crash can always be cleaned up.
    if (made.length) await fs.writeFile(note, JSON.stringify({ made, dirs }));
    for (const [i, { from, to }] of want.entries()) { await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL); const t = new Date(made[i].time); await fs.utimes(to, t, t); }
  } catch (e) { await undo(); throw e; }
  return { files, clash, undo };
}
