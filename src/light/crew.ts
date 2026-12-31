import { type Room, type Tasks, TASKS } from './tasks';

/** Who does the tasks: other threads, or this one in between other work. */
export interface Crew {
  /** How many tasks go on at once. */ readonly width: number;
  /** Memory for what tasks read and fill in. */ readonly room: Room;
  /** Numbers in `give` are handed over and gone afterwards. */
  run<K extends keyof Tasks>(name: K, task: Parameters<Tasks[K]>[0], give?: ArrayBufferLike[]): Promise<ReturnType<Tasks[K]>>;
}
/** Lets answers from the card in before going on. */
export const breath = (): Promise<void> => new Promise((yes) => { if (typeof setImmediate === 'function') setImmediate(yes); else { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); yes(); }; c.port2.postMessage(0); } });
/** Without other threads: one task after the other, whenever the caller has to wait. */
export function alone(): Crew {
  let last: Promise<unknown> = Promise.resolve();
  return { width: 1, room: (n) => new ArrayBuffer(n), run: (name, task) => { const r = last.then(breath).then(() => (TASKS[name] as (t: typeof task) => ReturnType<Tasks[typeof name]>)(task)); last = r.catch(() => {}); return r; } };
}
/** Cuts `n` things into pieces of about the same size, by where each starts. */
export function pieces(start: ArrayLike<number>, n: number, many: number): [number, number][] {
  const out: [number, number][] = [], all = start[n] - start[0];
  for (let i = 0, k = 1; i < n; k++) { let e = i + 1; const end = start[0] + all * k / many; while (e < n && start[e] < end) e++; out.push([i, e]); i = e; }
  return out;
}
