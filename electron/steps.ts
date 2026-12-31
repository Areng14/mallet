import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { materialKind } from '../src/core/optimize';
import { sealKind, type SealReport } from '../src/core/seal';
import { readVMT } from '../src/core/vmt';
import type { Content } from './content';
import type { Kinds, Said, Work } from './optimize.worker';

/** What each of these materials does to a brush. One that is missing or broken is left out. */
export async function kindsOf(names: string[], c: Content, ce = false): Promise<Kinds> {
  const out: Kinds = new Map();
  await Promise.all(names.map(async (n) => {
    const all: string[] = [], read = async (p: string) => { const t = (await c.read(p))?.toString('latin1') ?? null; if (t) all.push(t); return t; };
    try { const t = await read(`materials/${n}.vmt`); if (t) { const v = await readVMT(t, read), text = all.join('\n'); out.set(n, { seal: sealKind(v, text, ce), opt: materialKind(v, text) }); } } catch { /* the name decides */ }
  }));
  return out;
}
export interface Prepared { /** Whether a changed map was written. */ wrote: boolean; moved: number; message: string; /** What was done about cubemaps. */ cubes: string; /** What was done about lamps on things that move. */ rides: string; sealed: SealReport | null }
/** Where changed copies of a map's instances go while it is compiled. */
export const partsOf = (to: string) => to + '-parts';
async function write(to: string, m: { text: string | null; parts: [string, string][] }) {
  const dir = partsOf(to); await fs.rm(dir, { recursive: true, force: true });
  if (m.text === null) return;
  if (m.parts.length) { await fs.mkdir(dir, { recursive: true }); for (const [n, t] of m.parts) await fs.writeFile(path.join(dir, n), t, 'latin1'); }
  await fs.writeFile(to, m.text, 'latin1');
}
/** Writes the map to compile to `to`. Nothing is written when there was nothing to change. Gives up after `limit` seconds, which only maps that leak come near. */
export function prepare(ask: Omit<Work, 'parts'>, to: string, c: Content, signal: AbortSignal, limit = 45): Promise<Prepared> {
  const work: Work = { ...ask, parts: path.basename(partsOf(to)) };
  return new Promise((done, fail) => {
    if (signal.aborted) return fail(new Error('Stopped'));
    let sealed: SealReport | null = null, said = false;
    const w = new Worker(path.join(__dirname, 'optimize.cjs'), { workerData: work }), quit = (e: Error) => { clearTimeout(late); signal.removeEventListener('abort', stop); void w.terminate(); fail(e); }, stop = () => quit(new Error('Stopped'));
    const late = setTimeout(() => quit(new Error('It took too long.')), limit * 1000);
    signal.addEventListener('abort', stop, { once: true });
    w.on('error', quit); w.on('exit', () => { if (!said) quit(new Error('It ended early.')); });
    w.on('message', (m: Said) => {
      if ('ask' in m) kindsOf(m.ask, c, work.ce).then((k) => w.postMessage(k), quit);
      else if ('sealed' in m) sealed = m.sealed;
      // The worker ends by itself after this, perhaps before the file is written.
      else { said = true; write(to, m).then(() => { done({ wrote: m.text !== null, moved: m.moved, message: m.message, cubes: m.cubes, rides: m.rides, sealed }); quit(new Error()); }, quit); }
    });
  });
}
