import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { alone, type Crew } from './crew';
import type { Blocks, Gpu } from './gpu';
import { Stopped } from './gpu';
import { light, type LightReport } from './light';
import type { Reply, Request } from './page';
import { TASKS } from './tasks';
import { AMBIENT, AMBIENTALL, BURIED, DIRECT, DIRECTBEAM, DIRECTVEIL, DIRECTVEILBEAM, GATHER, GATHERALL, GATHERTHIN, GATHERVEIL, LEAP, PROPBOUNCE, PROPBOUNCEALL, PROPLIGHT, PROPLIGHTBEAM, PROPLIGHTVEIL, PROPLIGHTVEILBEAM, SHADE, SHADEPROP, SPREAD, TALLY } from './shaders';

// Lighting on ray tracing hardware, through mray (compiler/rad). It has the same methods as `Gpu`, so the passes in light.ts and rest.ts use either.
// It runs in a process of its own, never in a page: buffers go to mray over pipes, and what the passes add up stays on the card.

/** mray's name for each shader: what it does, then whether it looks through see-through surfaces, then whether it minds props or thrown pictures. */
const PROGRAMS = new Map<string, string>([[BURIED, 'buried00'], [DIRECT, 'direct00'], [DIRECTVEIL, 'direct10'], [DIRECTBEAM, 'direct01'], [DIRECTVEILBEAM, 'direct11'], [GATHER, 'gather00'], [GATHERTHIN, 'gather10'], [GATHERALL, 'gather01'], [GATHERVEIL, 'gather11'], [PROPLIGHT, 'prop00'], [PROPLIGHTVEIL, 'prop10'], [PROPLIGHTBEAM, 'prop01'], [PROPLIGHTVEILBEAM, 'prop11'], [PROPBOUNCE, 'bounce00'], [PROPBOUNCEALL, 'bounce11'], [AMBIENT, 'air00'], [AMBIENTALL, 'air11'], [SHADE, 'shade00'], [SHADEPROP, 'shadeprop00'], [SPREAD, 'spread'], [TALLY, 'tally'], [LEAP, 'leap']]);

/** For Ultra, which keeps a card busy for minutes: shorter pieces, and a quarter as much rest as work. */
export const GENTLE = ['-target', '4', '-rest', '0.25'];
/** Why mray gave up. */
export const CODE = { bad: 1, unfit: 3, lost: 4, memory: 5, stopped: 6 } as const;
export class NativeError extends Error {
  constructor(message: string, readonly code: number) { super(message); }
  /** Whether lighting may go on with WebGPU. After the card stopped answering it must not: the next try could take the desktop down. */
  get fallback() { return this.code !== CODE.lost && this.code !== CODE.stopped; }
}

/** Threads to help with, and one core left for this one and for mray each. More than six have too little to do. */
const HANDS = 6, hands = () => Math.max(0, Math.min(HANDS, Number(process.env.MALLET_THREADS ?? availableParallelism() - 2) || 0));
interface Job { name: keyof typeof TASKS; task: unknown; give: ArrayBufferLike[]; yes: (r: never) => void; no: (e: Error) => void }
/** Threads that run this file again, see the end of it. Null where there are too few cores for that. */
function threads(entry: string): Crew & { close(): void } | null {
  const n = hands(), queue: Job[] = [], idle: Worker[] = [], busy = new Map<Worker, Job>(); let dead: Error | null = null; if (!n) return null;
  const next = () => { while (queue.length && idle.length) { const w = idle.pop()!, j = queue.shift()!; busy.set(w, j); w.postMessage([j.name, j.task], j.give as ArrayBuffer[]); } };
  const fail = (e: Error) => { dead ??= e; for (const j of [...busy.values(), ...queue]) j.no(dead); busy.clear(); queue.length = 0; };
  const all = Array.from({ length: n }, () => {
    const w = new Worker(entry, { workerData: { mallet: 'light' }, argv: [] }); idle.push(w);
    w.on('message', (m: { r?: never; e?: string }) => { const j = busy.get(w); busy.delete(w); idle.push(w); if (j) if (m.e !== undefined) j.no(new Error(m.e)); else j.yes(m.r!); next(); });
    w.on('error', fail); w.on('exit', () => fail(new Error('A thread ended early.')));
    return w;
  });
  return {
    width: n, room: (bytes) => new SharedArrayBuffer(bytes), run: (name, task, give = []) => new Promise((yes, no) => { if (dead) { no(dead); return; } queue.push({ name, task, give, yes: yes as Job['yes'], no }); next(); }),
    close() { dead ??= new Stopped(); for (const w of all) void w.terminate(); },
  };
}
/** Moves the vertices of props to where every thread sees them, so that they are not copied for each task. */
function share(q: Request, crew: Crew) {
  for (const [, m] of q.models) for (const g of m?.bake?.meshes ?? []) for (const k of ['pos', 'nor', 'tan'] as const) { const a = new Float32Array(crew.room(g[k].byteLength)); a.set(g[k]); g[k] = a; }
}

interface Answer { seq: number; error?: string; code?: number; part?: number; name?: string; busy: number; slow: number; peak: number }
interface Waiting { yes: (data: Float32Array) => void; no: (e: Error) => void; onDone?: (part: number) => void }
type Id = number;

/** Puts mray's answers back together. Large ones are read straight into their own memory. */
class Reader {
  private head = Buffer.alloc(8); private have = 0; private json: Buffer | null = null; private data: Buffer | null = null; private at = 0;
  constructor(private readonly done: (a: Answer, data: Float32Array) => void) {}
  take(chunk: Buffer) {
    for (let i = 0; i < chunk.length;) {
      if (!this.json) {
        const n = chunk.copy(this.head, this.have, i, i + 8 - this.have); this.have += n; i += n;
        if (this.have === 8) { this.json = Buffer.alloc(this.head.readUInt32LE(0)); this.data = Buffer.from(new ArrayBuffer(this.head.readUInt32LE(4))); this.at = 0; }
        continue;
      }
      const j = this.json, d = this.data!;
      if (this.at < j.length) { const n = chunk.copy(j, this.at, i); this.at += n; i += n; } else { const n = chunk.copy(d, this.at - j.length, i); this.at += n; i += n; }
      if (this.at === j.length + d.length) { this.have = 0; this.json = this.data = null; this.done(JSON.parse(j.toString('utf8')) as Answer, new Float32Array(d.buffer as ArrayBuffer, 0, d.length >> 2)); }
    }
  }
}

export class NativeGpu {
  busy = 0; /** The longest piece of work, in milliseconds, and the most memory in use on the card. */ slowest = 0; peak = 0;
  private seq = 0; private ids = 0; private dead: Error | null = null; private waiting = new Map<number, Waiting>(); private ended: Promise<void>; private closing = false;
  private readonly abort = () => { this.send({ op: 'stop' }); this.fail(new Stopped()); };
  /** Settles once mray has said which card it uses, or why it has none. */ readonly ready: Promise<void>; private greeted!: (e: Error | null) => void;
  private constructor(private readonly child: ChildProcessWithoutNullStreams, readonly signal: AbortSignal | undefined) {
    let said = ''; this.ready = new Promise((yes, no) => { this.greeted = (e) => { if (e) no(e); else yes(); }; }); this.ready.catch(() => {}); const greeted = this.greeted;
    child.stderr.on('data', (x: Buffer) => { if (said.length < 4000) said += x.toString('utf8'); });
    const read = new Reader((a, data) => {
      this.busy = a.busy; this.slowest = a.slow; this.peak = a.peak;
      if (a.name !== undefined) { this.name = a.name; greeted(null); return; }
      if (a.error !== undefined) { const e = a.code === CODE.stopped ? new Stopped() : new NativeError(a.error, a.code ?? CODE.bad); greeted(e); this.fail(e); return; }
      const w = this.waiting.get(a.seq); if (!w) return;
      if (a.part !== undefined) w.onDone?.(a.part); else { this.waiting.delete(a.seq); w.yes(data); }
    });
    child.stdout.on('data', (x: Buffer) => read.take(x));
    // A pipe that closes early says so here too. The end of the process tells why.
    child.stdin.on('error', () => {});
    this.ended = new Promise((yes) => {
      const end = (e: Error) => { greeted(e); if (!this.closing) this.fail(e); yes(); };
      child.once('error', (e) => end(new NativeError(`mray could not be started: ${e.message}`, CODE.unfit)));
      child.once('close', (code) => end(new NativeError(said.trim() || `mray ended early (${code}).`, code || CODE.bad)));
    });
    signal?.addEventListener('abort', this.abort, { once: true });
  }
  name = ''; crew?: Crew; /** Said to mray when it starts, with `GENTLE`. */ gentle = false;
  /** Starts mray without waiting for the card, which takes a while to open. Requests queue up until then. */
  static start(exe: string, signal?: AbortSignal, args: string[] = []): NativeGpu {
    if (signal?.aborted) throw new Stopped();
    const child = spawn(exe, ['-serve', ...args], { windowsHide: true }), late = setTimeout(() => g.greeted(new NativeError('The graphics driver did not answer.', CODE.unfit)), 20000), g = new NativeGpu(child, signal);
    g.ready.then(() => clearTimeout(late), (e: Error) => { clearTimeout(late); g.fail(e); });
    return g;
  }
  /** Starts mray and waits for the card. Rejects with a `NativeError` where this PC cannot use it. */
  static async open(exe: string, signal?: AbortSignal, args: string[] = []): Promise<NativeGpu> { const g = NativeGpu.start(exe, signal, args); try { await g.ready; } catch (e) { g.close(); throw e; } return g; }
  private fail(e: Error) { this.dead ??= e; const w = [...this.waiting.values()]; this.waiting.clear(); for (const x of w) x.no(this.dead); }
  /** `mine`: the caller may go on to change the data before the pipe has taken it, so it is copied. */
  private send(m: object, data?: ArrayBufferView, mine = false) {
    if (this.closing || !this.child.stdin.writable) return;
    const j = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(8); h.writeUInt32LE(j.length, 0); h.writeUInt32LE(data?.byteLength ?? 0, 4);
    this.child.stdin.write(Buffer.concat([h, j]));
    if (data?.byteLength) { const d = Buffer.from(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength); this.child.stdin.write(mine ? Buffer.from(d) : d); }
  }
  private ask(m: object, data?: ArrayBufferView, onDone?: (part: number) => void): Promise<Float32Array> {
    this.check(); const seq = ++this.seq;
    return new Promise((yes, no) => { this.waiting.set(seq, { yes, no, onDone }); this.send({ ...m, seq }, data); });
  }
  check() { if (this.signal?.aborted) throw new Stopped(); if (this.dead) throw this.dead; }
  buffer(data: Float32Array | Uint32Array | number): Id {
    const id = ++this.ids; if (typeof data === 'number') this.send({ op: 'buffer', id, floats: data }); else this.send({ op: 'buffer', id, floats: 0 }, data, true);
    return id;
  }
  lend(data: Float32Array | Uint32Array): Id { const id = ++this.ids; this.send({ op: 'buffer', id, floats: 0 }, data); return id; }
  free(...ids: Id[]) { this.send({ op: 'free', ids }); }
  clear(id: Id) { this.send({ op: 'clear', id }); }
  copy(from: Id, to: Id, floats: number) { this.send({ op: 'copy', id: from, to, floats }); }
  /** Hands over the triangles, before anything else. `parts` says where each kind starts and how many there are: what stops light, then lit faces in two rows, every world face, and see-through ones. mray builds its own trees. */
  async scene(nodes: Id, tris: Id, parts: [number, number][]) { await this.ask({ op: 'scene', bufs: [nodes, tris], parts }); }
  pipeline(code: string): Promise<string> { const p = PROGRAMS.get(code); return p ? Promise.resolve(p) : Promise.reject(new NativeError('mray does not know this shader.', CODE.bad)); }
  async run(p: string, set: number[] | number[][], bufs: (Id | null)[], b: Blocks, onDone?: (part: number) => void, later = false) {
    const sets = (Array.isArray(set[0]) ? set : [set]) as number[][];
    if (!b.count || !sets.length) return;
    await this.ask({ op: 'run', later, prog: p, sets: sets.map((s) => s.map((v) => v ?? 0)), bufs: bufs.map((x) => x ?? 0) }, b.data.subarray(0, b.count * 8), onDone); onDone?.(1);
  }
  async once(p: string, set: Uint32Array, bufs: Id[], _groups: number) { await this.ask({ op: 'once', prog: p, sets: [[...set]], bufs }); }
  fold(got: Id, _size: number, hid: Id | null, _points: number, rows: Uint32Array): Promise<Float32Array> { return this.ask({ op: 'fold', id: got, to: hid ?? 0 }, rows); }
  read(id: Id, floats: number, of = 1, keep = of, later = false): Promise<Float32Array> { return this.ask({ op: 'read', id, floats, of, keep, later }); }
  /** Ends mray. It stops by itself once its input closes, and is ended after a while if it does not. */
  close() {
    if (this.closing) return;
    this.closing = true; this.signal?.removeEventListener('abort', this.abort); this.fail(new Stopped()); this.child.stdin.end();
    const late = setTimeout(() => this.child.kill(), 5000); void this.ended.then(() => clearTimeout(late));
  }
  /** Resolves once the process is gone. */
  get gone() { return this.ended; }
  /** The same thing under the name the passes know. They only use the methods above. */
  get asGpu(): Gpu { return this as unknown as Gpu; }
}

/** Lights a map with mray, in this process. Give the request the light page would get. It may still be on its way: mray starts meanwhile. */
export async function lightNative(exe: string, ask: Request | Promise<Request>, onProgress: (step: string, part: number) => void = () => {}, signal?: AbortSignal, args: string[] = []): Promise<{ bsp: Uint8Array; report: LightReport }> {
  const crew = typeof __filename === 'string' ? threads(__filename) : null, g = NativeGpu.start(exe, signal, args), name = (n: string) => n.toLowerCase().replace(/\\/g, '/');
  try {
    g.crew = crew ?? alone(); const q = await ask; if (crew) share(q, crew);
    const models = new Map(q.models), masks = new Map(q.masks), pictures = new Map(q.pictures);
    return await (light as LightOn)(q.file, { rad: q.rad, model: (n) => models.get(name(n)) ?? null, mask: (n) => masks.get(name(n)) ?? null, picture: (n) => pictures.get(n) ?? null }, { ...q.options, signal }, onProgress, g.asGpu);
  } finally { g.close(); crew?.close(); }
}

/** `light` with the card to use as its last argument. */
type LightOn = (...a: [...Parameters<typeof light>, Gpu?]) => ReturnType<typeof light>;

export type NativeReply = Exclude<Reply, { error: string }> | { error: string; code: number };
/** What to light and with which mray. The request may still be on its way. */
export interface NativeAsk { exe: string; args?: string[]; ask: Request | Promise<Request> }

/** Starts the process that `serveParent` runs in and gives it the request. `entry` is this file, built for Node. Rejects with a `NativeError`; its `fallback` says whether to try the light page next. */
export async function hostNative(entry: string, m: NativeAsk, onProgress: (step: string, part: number) => void, signal?: AbortSignal): Promise<{ bsp: Uint8Array; report: LightReport }> {
  const { utilityProcess } = await import('electron');
  if (signal?.aborted) throw new Stopped();
  const p = utilityProcess.fork(entry, ['--light', m.exe, ...m.args ?? []], { serviceName: 'Mallet lighting' }); let abort = () => {};
  try {
    return await new Promise((yes, no) => {
      abort = () => no(new Stopped()); signal?.addEventListener('abort', abort);
      p.on('message', (r: NativeReply) => { if ('step' in r) onProgress(r.step, r.part); else if ('error' in r) no(r.code === CODE.stopped ? new Stopped() : new NativeError(r.error, r.code)); else yes(r); });
      p.once('exit', (c) => no(new NativeError(`The lighting process ended early (${c}).`, CODE.bad)));
      p.once('spawn', () => void Promise.resolve(m.ask).then((q) => p.postMessage(q)).catch(no));
    });
  } finally { signal?.removeEventListener('abort', abort); p.kill(); } // mray ends with it, as its input closes.
}

/** The other side of `hostNative`. */
function serveParent() {
  const port = process.parentPort; let last = 0;
  const [exe, ...args] = process.argv.slice(process.argv.indexOf('--light') + 1), say = (r: NativeReply) => port.postMessage(r);
  lightNative(exe, new Promise((yes) => port.once('message', (e) => yes(e.data as Request))), (step, part) => { const t = performance.now(); if (t - last > 100) { last = t; say({ step, part }); } }, undefined, args)
    .then((r) => say(r), (x: unknown) => say({ error: x instanceof Error ? x.message : String(x), code: x instanceof NativeError ? x.code : x instanceof Stopped ? CODE.stopped : CODE.bad }));
}
/** What a thread of `threads` does. */
function serveThread() {
  parentPort!.on('message', ([name, task]: [keyof typeof TASKS, never]) => {
    try { const r = TASKS[name](task), give = name === 'colour' ? (r as Uint8Array[]).map((x) => x.buffer as ArrayBuffer) : []; parentPort!.postMessage({ r }, give); } catch (x) { parentPort!.postMessage({ e: x instanceof Error ? x.message : String(x) }); }
  });
}
if (!isMainThread && (workerData as { mallet?: string } | null)?.mallet === 'light') serveThread(); else if (process.type === 'utility' && process.argv.includes('--light')) serveParent();
