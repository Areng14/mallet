import type { IpcMain } from 'electron';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import type { Game, MapOnDisk, Project } from '../src/api';
import { bundle } from './bundle';
import { inside } from './project';

/** What an AI app may do with files, beyond what the window itself does. Nothing here writes over a file. */
interface Env { game(): Game | null; project(): Project | null }
const TEXT = /\.(nut|vmt|txt|cfg)$/i, same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const taken = (f: string) => new Error(`There is already a file named ${path.basename(f)} there.`);
async function fresh(to: string, body: string | Buffer) { try { await fs.writeFile(to, body, { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw taken(to); throw e; } }

/** Where a new file may go: in the map's folder or below it. Text files only in the project's own folders. */
export function placeFor(home: string, rel: string, project: string | null): string {
  const f = rel.replace(/\\/g, '/'), seg = f.split('/');
  if (!f || path.isAbsolute(f) || /[:*?"<>|\0-\x1f]/.test(f) || seg.some((s) => !s || s === '.' || s === '..' || /[. ]$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s))) throw new Error('That name cannot be used for a file.');
  if (TEXT.test(f)) { if (!project || !same(project, home)) throw new Error('This map is not in a project.'); return inside(project, f); }
  if (!/\.vmf$/i.test(f)) throw new Error('Only maps, scripts, materials and other text files can be made here.');
  return path.join(home, ...seg);
}
async function walk(dir: string, rel: string, deep: number, out: MapOnDisk[]) {
  for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (out.length >= 3000) return; const f = path.join(dir, d.name), r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) { if (deep > 0) await walk(f, r, deep - 1, out); } else if (d.isFile() && /\.vmf$/i.test(d.name)) { const s = await fs.stat(f).catch(() => null); if (s) out.push({ path: f, file: r, size: s.size, time: s.mtimeMs }); }
  }
}

export function startFiles(ipc: IpcMain, env: Env) {
  /** Makes a new file beside the map, or in the game's maps folder for a map that has none yet. */
  ipc.handle('mcpCreate', async (_e, map: string | null, rel: string, text: string) => {
    const home = map ? path.dirname(path.resolve(map)) : env.game()?.mapDir; if (!home) throw new Error('The map has no file yet and no game is chosen, so there is no folder to save in.');
    if (map && !existsSync(map)) throw new Error("The map's own file is gone.");
    const to = placeFor(home, String(rel), env.project()?.root ?? null); if (existsSync(to)) throw taken(to);
    // A folder that is really a link to somewhere else would lead out. Looked at before anything is made there, and again after.
    const out = (real: string) => real.startsWith('..') || path.isAbsolute(real); let near = path.dirname(to); while (!existsSync(near) && path.dirname(near) !== near) near = path.dirname(near);
    if (existsSync(home) && out(path.relative(await fs.realpath(home), await fs.realpath(near)))) throw new Error('That folder leads out of the map folder.');
    await fs.mkdir(path.dirname(to), { recursive: true });
    const real = path.relative(await fs.realpath(home), await fs.realpath(path.dirname(to))); if (out(real)) throw new Error('That folder leads out of the map folder.');
    await fresh(to, String(text)); return to;
  });
  /** Map files an instance or a tab could be opened from: near the map, and the game's. `file` is how a map names them. */
  ipc.handle('mcpMaps', async (_e, map: string | null) => {
    const g = env.game(), out: MapOnDisk[] = [], seen = new Set<string>(), add = async (dir: string, rel: string, deep: number) => { const l: MapOnDisk[] = []; await walk(path.join(dir, rel), rel, deep, l); for (const f of l) { const k = path.resolve(f.path).toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(f); } } };
    if (map) { let d = path.dirname(path.resolve(map)); if (path.dirname(d) !== d) await add(d, '', 3); for (let i = 0; i < 5; i++) { const up = path.dirname(d); if (up === d) break; d = up; await add(d, 'instances', 5); } }
    if (g) for (const d of [g.mapDir, path.join(g.root, 'sdk_content', 'maps'), path.join(g.dir, 'maps')]) await add(d, '', 4);
    return out.slice(0, 3000);
  });
  /** Saves the open project as one new file. Without a place, inside the project's folder. */
  ipc.handle('mcpExport', async (_e, to: string | null) => {
    const p = env.project(); if (!p) throw new Error('This map is not in a project.');
    if (to && (!/^([a-z]:[\\/]|[\\/]{2}[^\\/?.])/i.test(to) || /[:*?"<>|\0-\x1f]/.test(to.slice(2)) || !/\.(mallet|zip)$/i.test(to))) throw new Error('Give a full path that ends in .mallet or .zip.');
    let f = to ?? path.join(p.root, p.name + '.mallet'); if (!to) for (let i = 2; existsSync(f); i++) f = path.join(p.root, `${p.name}_${i}.mallet`); if (existsSync(f)) throw taken(f);
    if (!existsSync(path.dirname(f))) throw new Error('There is no such folder.');
    await fresh(f, await bundle(p.root, p.name)); return f;
  });
}
