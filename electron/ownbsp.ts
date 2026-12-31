import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { MbspMaterial, MbspProp, MbspReport } from '../src/core/mbsp';
import type { Content } from './content';
import type { MbspSaid, MbspWork } from './mbsp.worker';
import { mbspMaterials } from './mbspmats';
import { mbspProps } from './mbspprops';

/** The biggest map tried takes under a second, so one that is still going after this many milliseconds never ends. */
const LIMIT = 180000;
type Made = { unfit: string; big?: boolean } | { report: MbspReport & { /** Why the fast version could not do it. */ failed?: string } };
/** What no other version would do better: the map itself is at fault, or time is up. */
export class Final extends Error {}
/** Finds out what materials and models are like. */
type Look = (names: string[], models: string[]) => Promise<[Map<string, MbspMaterial>, Map<string, MbspProp>]>;
/** Builds a map with mbsp. Answers what it made, or why the map has to go to vbsp. mbsp.exe and the worker give the same bytes; the worker is slower, and stands in when the program is missing or fails. */
export async function ownGeometry(work: MbspWork, c: Content, signal: AbortSignal): Promise<Made> {
  const exe = path.join(__dirname, 'mbsp.exe'), until = Date.now() + LIMIT, look: Look = (names, models) => Promise.all([mbspMaterials(names, (p) => c.read(p)), mbspProps(models, (p) => c.read(p))]); let failed = '';
  if (existsSync(exe)) try { return await byProgram([exe], work, look, signal, until); }
  catch (e) { if (e instanceof Final) throw new Error(e.message); failed = (e as Error).message; console.error('mbsp.exe', failed); }
  const made = await byWorker(work, look, signal, until);
  return failed && 'report' in made ? { report: { ...made.report, failed } } : made;
}
function byWorker(work: MbspWork, look: Look, signal: AbortSignal, until: number): Promise<Made> {
  return new Promise((done, fail) => {
    if (signal.aborted) return fail(new Error('Stopped'));
    const w = new Worker(path.join(__dirname, 'mbsp.cjs'), { workerData: work }), end = (e?: Error) => { clearTimeout(late); signal.removeEventListener('abort', stop); void w.terminate(); if (e) fail(e); }, stop = () => end(new Error('Stopped')), late = setTimeout(() => end(new Error('It took too long.')), until - Date.now());
    signal.addEventListener('abort', stop, { once: true });
    w.on('error', end); w.on('exit', () => end(new Error('It ended early.')));
    w.on('message', (m: MbspSaid) => { if ('ask' in m) look(m.ask, m.props).then(([mats, props]) => w.postMessage({ mats, props }), end); else { done(m); end(); } });
  });
}
/** The program talks in messages with their length in front, see compiler/bsp/wire.go. */
export function byProgram([exe, ...args]: string[], work: MbspWork, look: Look, signal: AbortSignal, until: number): Promise<Made> {
  return new Promise((done, fail) => {
    if (signal.aborted) return fail(new Final('Stopped'));
    let p: ChildProcessWithoutNullStreams, over = false, asked = false, why = '', got: Buffer[] = [], size = 0;
    try { p = spawn(exe, args, { windowsHide: true }); } catch (e) { return fail(e as Error); }
    const free = () => { over = true; clearTimeout(late); signal.removeEventListener('abort', stop); };
    // Only once it is gone can nothing write any more.
    const end = (e: Error) => {
      if (over) return; free();
      const gone = () => void Promise.all(['.mbsp.tmp', '.mbsp2.tmp'].map((x) => fs.rm(work.base + x, { force: true }).catch(() => {}))).then(() => fail(e));
      if (p.pid === undefined || p.exitCode !== null || p.signalCode !== null) gone(); else { p.once('exit', gone); p.kill(); }
    };
    const stop = () => end(new Final('Stopped')), late = setTimeout(() => end(new Final('It took too long.')), until - Date.now()), odd = () => end(new Error('It gave an answer that makes no sense.'));
    const send = (d: Uint8Array) => { const n = Buffer.alloc(4); n.writeUInt32LE(d.length); p.stdin.write(n); p.stdin.write(d); };
    signal.addEventListener('abort', stop, { once: true });
    p.on('error', end); p.stdin.on('error', () => { /* the exit says why */ }); p.stderr.on('data', (d: Buffer) => { if (why.length < 2000) why += d.toString(); });
    p.on('close', (code) => end(new Error(why.trim().split('\n')[0].replace(/^Error: /, '').slice(0, 300) || `It ended early, with code ${code}.`)));
    p.stdout.on('data', (d: Buffer) => {
      if (over) return; got.push(d); size += d.length;
      while (!over && size >= 4) {
        if (got[0].length < 4) got = [Buffer.concat(got)];
        const n = got[0].readUInt32LE(0); if (n > 1 << 28) return odd(); if (size < n + 4) return;
        const all = Buffer.concat(got); got = [all.subarray(n + 4)]; size -= n + 4;
        let m: unknown; try { m = JSON.parse(all.toString('utf8', 4, n + 4)); } catch { return odd(); }
        if (!asked && isAsk(m)) { asked = true; look(m.ask, m.props).then(([mats, props]) => { if (!over) answer(mats, props).forEach(send); }).catch(end); }
        else if (isFail(m)) end(new Final(m.fail)); else if (isMade(m)) { free(); p.stdin.end(); done(m); } else return odd();
      }
    });
    send(Buffer.from(JSON.stringify({ ...work, name: path.basename(work.base).toLowerCase() })));
  });
}
const texts = (x: unknown): x is string[] => Array.isArray(x) && x.every((q) => typeof q === 'string'), has = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isAsk = (m: unknown): m is { ask: string[]; props: string[] } => has(m) && texts(m.ask) && texts(m.props), isFail = (m: unknown): m is { fail: string } => has(m) && typeof m.fail === 'string';
const isMade = (m: unknown): m is Made => { if (!has(m)) return false; if (typeof m.unfit === 'string') return true; const r = m.report, l = has(r) ? r.leak : undefined;
  return has(r) && [r.brushes, r.faces, r.leaves, r.clusters, r.portals].every(Number.isInteger) && texts(r.warnings) && (l === null || has(l) && typeof l.from === 'string' && Array.isArray(l.path) && l.path.length > 0 && l.path.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))); };
/** What the materials and models are like: the texts, and then the numbers that have to come through whole and the points of the models. */
function answer(mats: Map<string, MbspMaterial>, props: Map<string, MbspProp>): Uint8Array[] {
  const nums = new Float64Array(mats.size * 7); let i = 0, count = 0;
  for (const m of mats.values()) { nums.set([m.width, m.height, ...m.reflectivity, m.density ?? NaN, m.thickness ?? NaN], i); i += 7; }
  for (const p of props.values()) for (const h of p.hulls) count += h.length * 3;
  const list = (points: Float32Array | Float64Array) => { let k = 0, same = true; for (const p of props.values()) for (const h of p.hulls) for (const q of h) for (let a = 0; a < 3; a++, k++) { points[k] = q[a]; same &&= points[k] === q[a]; } return same; };
  let points: Float32Array | Float64Array = new Float32Array(count); const wide = !list(points); if (wide) { points = new Float64Array(count); list(points); }
  const head = { mats: [...mats].map(([name, m]) => ({ name, contents: m.contents, flags: m.flags, surfaceprop: m.surfaceprop, mirror: m.mirror, bottom: m.bottom, grows: m.grows, flat: m.flat })), props: [...props].map(([name, p]) => ({ name, fixed: p.fixed, list: p.list, hulls: p.hulls.map((h) => h.length) })), wide };
  return [Buffer.from(JSON.stringify(head)), Buffer.concat([new Uint8Array(nums.buffer), new Uint8Array(points.buffer)])];
}
/** What the log says about a map mbsp built. */
export function sayReport(r: MbspReport & { failed?: string }, seconds: number): string[] {
  const at = (p: number[]) => `(${p.map((x) => Math.round(x)).join(' ')})`;
  return [...(r.failed ? [`mbsp.exe could not build this map, so its slower version did. ${r.failed}`] : []), ...r.warnings.map((x) => `Warning: ${x}`), `mbsp: ${r.brushes} brushes, ${r.faces} faces and ${r.clusters} visibility areas in ${seconds.toFixed(1)} seconds`, ...(r.leak ? [`mbsp: the map leaked. ${r.leak.from} can reach the outside, which is at ${at(r.leak.path[r.leak.path.length - 1])}`] : [])];
}
