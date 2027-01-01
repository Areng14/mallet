import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type MessagePort, parentPort, Worker, workerData } from 'node:worker_threads';
import { addCubemaps, type CubemapReport, placeCubemaps } from '../src/core/cubemaps';
import { changeParts, finer } from '../src/core/finer';
import { moving } from '../src/core/moving';
import { type MaterialKind, optimize, readCompiled } from '../src/core/optimize';
import { seal, type SealKind, type SealReport } from '../src/core/seal';
import { keyOf } from '../src/core/model';
import { type MapData, writeVMF } from '../src/core/vmf';
import { crew, help } from './crew';

// Closes small leaks and moves brushes that block no view, in a copy of the map. Apart from the main process, since a big map takes seconds.
export interface Work { map: string; /** Where the game keeps its maps. */ maps: string; /** More folders the editor finds instances in. vbsp does not look there, so those get copied to beside the map. */ more?: string[]; seal: boolean; /** vbsp found a leak, so look for thinner gaps. */ leaks: boolean; opt: boolean; /** Add cubemaps where there are none. */ cubes: boolean; /** Make lamps on things that move into lights that move along. */ rides?: boolean; /** Units between light samples, where they are further apart now. 0 leaves them. */ fine: number; /** The folder beside the map for changed copies of its instances. */ parts: string; /** Community Edition. */ ce: boolean }
export type Kinds = Map<string, { seal: SealKind; opt: MaterialKind }>;
export type Said = { ask: string[] } | { sealed: SealReport } | { text: string | null; moved: number; message: string; cubes: string; /** What was done about lamps on things that move. */ rides: string; /** Changed copies of instances, by their name in `Work.parts`. */ parts: [string, string][] };
/** What this thread is: a helper of another, one that only finds places for cubemaps, or the one that does the rest. */
type Role = Work & { help?: undefined; only?: 'cubes' } | { help: MessagePort };
/** Maps with fewer brushes than this are done before other threads have started. */
const MANY = 300;
const role = workerData as Role;
if (role.help) help(role.help); else main(role);

function main(w: Work & { only?: 'cubes' }) {
  const port = parentPort!, read = (f: string) => readCompiled(readFileSync(f, 'latin1')), data = read(w.map);
  // vbsp looks beside the main map first, then in the game's maps folder, also for an instance inside another.
  const far = new Set<string>(), held = new Map<string, MapData | undefined>(), names = new Set<string>(), todo = [data];
  while (todo.length) for (const o of todo.pop()!.objects) {
    if (o.kind === 'solid') { for (const s of o.sides) names.add(s.material); continue; }
    const f = o.kind === 'entity' && /^func_instance$/i.test(keyOf(o, 'classname') ?? '') ? keyOf(o, 'file') : undefined;
    if (!f || held.has(f)) continue;
    const n = f.replace(/\\/g, '/'), seek = (l: string[]) => l.flatMap((d) => (/\.vmf$/i.test(n) ? [n] : [n, n + '.vmf']).map((x) => path.resolve(d, x))).find((x) => existsSync(x)), near = seek([path.dirname(w.map), w.maps]), at = near ?? seek(w.more ?? []);
    if (at && !near) far.add(f);
    let d: MapData | undefined;
    try { d = at ? read(at) : undefined; } catch { /* as good as missing */ }
    held.set(f, d); if (d) todo.push(d);
  }
  const big = !w.only && data.objects.filter((o) => o.kind === 'solid').length > MANY, hands = big && w.opt ? crew(__filename) : null;
  // Cubemaps go by the walls alone, which moving brushes into func_detail does not change. So another thread can look for places at the same time.
  const beside = big && w.cubes ? new Worker(__filename, { workerData: { ...w, only: 'cubes' } }) : null;
  const found = beside && new Promise<CubemapReport | null>((yes) => { beside.on('message', (m: Said | { found: CubemapReport | null }) => { if ('found' in m) yes(m.found); }); beside.on('error', () => yes(null)); beside.on('exit', () => yes(null)); });
  port.once('message', async (kinds: Kinds) => {
    beside?.postMessage(kinds);
    const opts = { column: w.ce ? 4096 : 1024, instance: (f: string) => held.get(f) };
    let out = data, moved = 0, message = '', cubes = '', rides = '', parts: [string, string][] = [];
    if (w.seal) { const r = seal(out, { ...opts, leaks: w.leaks, material: (n) => kinds.get(n)?.seal }); out = r.data; if (!w.only) port.postMessage({ sealed: r.report } satisfies Said); }
    const place = () => placeCubemaps(out, { instance: opts.instance, material: (n) => kinds.get(n)?.opt });
    if (w.only) { let f: CubemapReport | null = null; try { f = place().report; } catch { /* the map keeps its own */ } port.postMessage({ found: f }); return; }
    if (w.opt) { const r = optimize(out, { ...opts, material: (n) => kinds.get(n)?.opt, crew: hands?.share }); out = r.data; moved = r.report.moved.length; message = r.report.message; }
    hands?.end();
    // Not worth losing the rest over.
    if (w.cubes) try { const f = await found; if (f) { if (f.added.length) out = addCubemaps(out, f.added); cubes = f.message; } else { const r = place(); out = r.data; cubes = r.report.message; } } catch { /* the map keeps its own */ }
    if (w.fine || w.rides || far.size) {
      let made = 0; const left: string[] = [], change = (d: MapData) => {
        let to = d;
        if (w.rides) { const r = moving(d); to = r.data; made += r.report.made; left.push(...r.report.left.map((x) => `the light with id ${x.id} stays where it is because ${x.why}`)); }
        return w.fine ? finer(to, w.fine).data : to;
      };
      const r = changeParts(change(out), held, change, (n) => `${w.parts}/${n}.vmf`, far); out = r.data; parts = r.parts.map((p) => [path.posix.basename(p.name), writeVMF(p.data)]);
      rides = [...(made ? [`${made === 1 ? 'one light rides' : `${made} lights ride`} on something that moves, so the game lights ${made === 1 ? 'it' : 'them'} as it runs, without shadows`] : []), ...left.slice(0, 5)].join('. ');
    }
    port.postMessage({ text: out === data ? null : writeVMF(out), moved, message, cubes, rides, parts } satisfies Said);
  });
  if (!w.only) port.postMessage({ ask: [...names] } satisfies Said);
}
