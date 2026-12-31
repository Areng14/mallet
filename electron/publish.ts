import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Compiled, Game, PublishEvent } from '../src/api';
import { readBSP } from '../src/core/bsp';
import { type PublishJob, tagsOf, type WorkshopItem } from '../src/core/workshop';

const helper = () => process.env.MALLET_STEAM ?? path.join(__dirname, 'msteam.exe');
/** Only the first Portal 2 takes maps from here. Its Community Edition has a Workshop of its own. */
const dllOf = (g: Game) => { const f = path.join(g.root, 'bin', 'win64', 'steam_api64.dll'); return /[\\/]portal2$/i.test(g.dir) && existsSync(f) ? f : null; };
const bspOf = (g: Game, map: string) => path.join(g.dir, 'maps', path.basename(map, path.extname(map)) + '.bsp');
type Said = { type: 'list'; items: WorkshopItem[] } | { type: 'error'; text: string } | { type: 'step'; name: string; part: number } | { type: 'done'; id: string; terms: boolean };
let going: ChildProcess | null = null;

function ask(g: Game, what: object, hear: (s: Said) => void, keep: boolean): Promise<Said> {
  const dll = dllOf(g); if (!dll) return Promise.reject(new Error('Publishing works with Portal 2 only.')); if (!existsSync(helper())) return Promise.reject(new Error("Mallet's Steam helper is missing. Install Mallet again."));
  return new Promise((done, fail) => {
    const p = spawn(helper(), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); if (keep) going = p; let rest = '', end: Said | null = null;
    // Steam gets a minute for a list. An upload takes as long as it takes.
    const late = keep ? null : setTimeout(() => p.kill(), 60000);
    p.stdout!.setEncoding('utf8'); p.stdout!.on('data', (t: string) => { rest += t; const l = rest.split('\n'); rest = l.pop()!; for (const x of l) try { const s = JSON.parse(x) as Said; if (s.type === 'step') hear(s); else end = s; } catch { /* Steam's own chatter */ } });
    const over = () => { if (late) clearTimeout(late); if (going === p) going = null; };
    p.on('error', (e) => { over(); fail(e); });
    p.on('close', () => { over(); if (!end) fail(new Error(p.killed ? 'Stopped.' : 'Steam did not answer.')); else if (end.type === 'error') fail(new Error(end.text)); else done(end); });
    p.stdin!.on('error', () => {}); p.stdin!.end(JSON.stringify({ ...what, dll }));
  });
}
export const canPublish = (g: Game | null) => !!g && !!dllOf(g);
/** The maps the signed-in person has on the Workshop, newest change first. */
export async function workshopItems(g: Game): Promise<WorkshopItem[]> { const s = await ask(g, { do: 'list' }, () => {}, false); return s.type === 'list' ? s.items.sort((a, b) => b.updated - a.updated) : []; }
/** The compiled map that would be sent, or null. */
export async function compiledOf(g: Game, map: string): Promise<Compiled | null> {
  const f = bspOf(g, map), s = await fs.stat(f).catch(() => null); if (!s) return null; const v = await fs.stat(map).catch(() => null);
  let tags: string[] = []; try { tags = tagsOf(readBSP(await fs.readFile(f))); } catch { return null; }
  return { name: path.basename(f, '.bsp'), size: s.size, time: s.mtimeMs, old: !!v && v.mtimeMs > s.mtimeMs + 2000, tags };
}
export async function publish(g: Game, map: string, j: PublishJob, say: (e: PublishEvent) => void): Promise<{ id: string; terms: boolean }> {
  if (going) throw new Error('Another map is still being sent.');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mallet-publish-'));
  try {
    const f = bspOf(g, map), pic = path.join(dir, 'picture.jpg'), { map: send, picture, ...rest } = j; if (picture) await fs.writeFile(pic, Buffer.from(picture.replace(/^data:image\/jpeg;base64,/, ''), 'base64'));
    // The copy stays the same even if the map is compiled again while it is being sent.
    const copy = path.join(dir, 'map.bsp'); if (send) await fs.copyFile(f, copy);
    const s = await ask(g, { do: 'publish', ...rest, map: send ? copy : '', name: path.basename(f, '.bsp'), picture: picture ? pic : '' }, (e) => { if (e.type === 'step') say({ name: e.name, part: e.part }); }, true);
    if (s.type !== 'done') throw new Error('Steam did not answer.'); return { id: s.id, terms: s.terms };
  } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
export function stopPublish() { going?.kill(); }
