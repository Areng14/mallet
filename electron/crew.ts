import { availableParallelism } from 'node:os';
import { MessageChannel, type MessagePort, receiveMessageOnPort, Worker } from 'node:worker_threads';
import type { Crew } from '../src/core/optimize';
import { type Scene, trace, type Traced } from '../src/core/trace';

/** What a helper is given to do. `state` counts the helpers that began and those that are done. */
interface Task { scene: Scene; state: Int32Array }
/** The longest to wait for the others once there is nothing left to take, in milliseconds. */
const PATIENCE = 10_000;

/** Runs in each helper: waits for one task. */
export function help(port: MessagePort) {
  port.once('message', ({ scene, state }: Task) => {
    Atomics.add(state, 0, 1);
    try { const t = trace(scene); port.postMessage(t, [t.out.buffer, t.points.buffer, t.rows.buffer, t.list.buffer] as ArrayBuffer[]); } catch { /* the looks it took are missing, which the others notice */ }
    Atomics.add(state, 1, 1); Atomics.notify(state, 1); port.close();
  });
}
/** Starts helpers ahead of time, since that takes a moment. Two processors stay free for the rest of the computer. */
export function crew(entry: string, most = Math.min(7, availableParallelism() - 3)): { share: Crew; end(): void } {
  const ports: MessagePort[] = [];
  for (let i = 0; i < most; i++) { const { port1, port2 } = new MessageChannel(), w = new Worker(entry, { workerData: { help: port2 }, transferList: [port2] }); w.on('error', () => { /* its part is found missing */ }); w.unref(); port1.unref(); ports.push(port1); }
  const share: Crew = (scene, mine) => {
    const state = new Int32Array(new SharedArrayBuffer(8)), late = Date.now() + PATIENCE;
    for (const p of ports) p.postMessage({ scene, state } satisfies Task);
    const all = [mine()];
    // Every look is taken now. Whoever has one began before this, so a helper that is still starting is not waited for.
    for (;;) { const done = Atomics.load(state, 1); if (done >= Atomics.load(state, 0)) break; if (Date.now() > late) return null; Atomics.wait(state, 1, done, 200); }
    for (const p of ports) { const m = receiveMessageOnPort(p); if (m) all.push(m.message as Traced); }
    let looks = 0; for (const t of all) for (let i = 0; i < t.out.length; looks++) { let n = t.out[i + 1] + 4; for (i += 2; n; n--) i += t.out[i] + 1; }
    return looks === scene.from.length || all.some((t) => t.odd) ? all : null;
  };
  return { share, end: () => { for (const p of ports) p.close(); } };
}
