import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Game, PlayEvent } from '../src/api';
import { type PlayOptions, playGame } from './ingame';

/** Plays a compiled map, and keeps the walked path and the pictures of the notes in `dir`. */
export async function playtest(g: Game, dir: string, key: string, map: string, name: string, send: (e: PlayEvent) => void, o: PlayOptions = {}) {
  const lines: number[][][] = []; let cut = true, had = false; await fs.mkdir(path.join(dir, 'pictures'), { recursive: true });
  const keep = async () => { if (had) await fs.writeFile(path.join(dir, key + '.json'), JSON.stringify(lines)); };
  let count = 0, writing = Promise.resolve(); const save = () => { writing = writing.then(keep).catch(() => {}); return writing; };
  try {
    await playGame(g, name, {
      ready: () => send({ type: 'ready', map }),
      step: (at, jump) => { if (jump) cut = true; if (cut) lines.push([]); lines[lines.length - 1].push(at); send({ type: 'step', map, at, cut }); cut = false; had = true; if (lines.length % 50 === 0 && lines[lines.length - 1].length === 1) void save(); },
      mark: async (at, pitch, yaw, picture) => { const id = randomBytes(8).toString('hex'); count++; const b = await picture().catch(() => null); if (b) await fs.writeFile(path.join(dir, 'pictures', id + '.jpg'), b); send({ type: 'mark', map, at, pitch, yaw, picture: b ? id : null }); await save(); },
    }, o);
    await save(); send({ type: 'done', map, notes: count });
  } catch (e) { await save(); send({ type: 'done', map, notes: count, error: (e as Error).message }); }
}
export const walkOf = async (dir: string, key: string): Promise<number[][][]> => JSON.parse(await fs.readFile(path.join(dir, key + '.json'), 'utf8').catch(() => '[]'));
export const notePicture = async (dir: string, id: string): Promise<Uint8Array | null> => (/^[0-9a-f]{16}$/.test(id) ? fs.readFile(path.join(dir, 'pictures', id + '.jpg')).catch(() => null) : null);
