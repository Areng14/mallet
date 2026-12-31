import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Game } from '../src/api';

/** Every instance file a map can use, by the name it is used with. Looks where readInstance does. */
export async function instancesFor(map: string | null, game: Game | null): Promise<string[]> {
  const dirs: string[] = [], out = new Map<string, string>();
  if (map) { let d = path.dirname(map); for (let i = 0; i < 6; i++) { dirs.push(d); const up = path.dirname(d); if (up === d) break; d = up; } }
  if (game) dirs.push(game.mapDir, path.join(game.root, 'sdk_content', 'maps'), path.join(game.dir, 'maps'));
  const walk = async (dir: string, rel: string, deep: number): Promise<void> => {
    if (deep > 8 || out.size >= 5000) return;
    for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (d.isDirectory()) await walk(path.join(dir, d.name), `${rel}/${d.name}`, deep + 1);
      else if (d.isFile() && /\.vmf$/i.test(d.name)) { const r = `${rel}/${d.name}`; if (!out.has(r.toLowerCase())) out.set(r.toLowerCase(), r); }
    }
  };
  for (const d of new Set(dirs.map((x) => path.resolve(x)))) await walk(path.join(d, 'instances'), 'instances', 0);
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}
const MARKS: [number, number[]][] = [[0, [0x89, 0x50, 0x4e, 0x47]], [0, [0xff, 0xd8, 0xff]], [8, [0x57, 0x45, 0x42, 0x50]], [0, [0x42, 0x4d]], [0, [0x47, 0x49, 0x46, 0x38]]];
/** Reads a picture from this computer for an AI app, after the user agreed. Nothing but pictures, and nothing from the network. */
export async function readPicture(file: string): Promise<Uint8Array> {
  if (!path.isAbsolute(file) || /^[\\/]{2}/.test(file)) throw new Error('Give the full path of a picture on this computer.');
  if (!/\.(png|jpe?g|webp|bmp|gif)$/i.test(file)) throw new Error('Only png, jpg, webp, bmp and gif pictures can be used.');
  const s = await fs.stat(file).catch(() => null); if (!s?.isFile()) throw new Error('There is no such file.');
  if (s.size > 64 * 1024 * 1024) throw new Error('That picture is larger than 64 MB.');
  const b = await fs.readFile(file); if (!MARKS.some(([o, m]) => m.every((x, i) => b[o + i] === x))) throw new Error('That file is not a picture.');
  return new Uint8Array(b);
}
