import type { Crew } from './crew';
import { GROUP } from './shaders';

/** Work for the card, a group of up to 32 points each. Eight numbers a block: first point, points, face, output, first light, lights, sets, nothing. */
export class Blocks {
  data = new Uint32Array(8192); cost = new Float64Array(1024); count = 0;
  /** Blocks after each mark wait for those before it: they add to the same results. */
  marks: number[] = [];
  /** Splits a run of points. `cost` is about how many rays one point needs. */
  add(point: number, points: number, face: number, out: number, sets: number, cost: number, light = 0, lights = 0) {
    for (let i = 0; i < points; i += GROUP) {
      if (this.count === this.cost.length) { const d = new Uint32Array(this.data.length * 2), c = new Float64Array(this.count * 2); d.set(this.data); c.set(this.cost); this.data = d; this.cost = c; }
      const n = Math.min(GROUP, points - i), o = this.count * 8, D = this.data;
      D[o] = point + i; D[o + 1] = n; D[o + 2] = face; D[o + 3] = out + i * sets * 3; D[o + 4] = light; D[o + 5] = lights; D[o + 6] = sets;
      this.cost[this.count++] = n * cost;
    }
  }
  mark() { if (this.marks[this.marks.length - 1] !== this.count) this.marks.push(this.count); }
}
/** No points here, in a row of `foldRows`. */
export const NONE = 0xffffffff;
/** Averages results over places, leaving out hidden ones. Seven numbers a row: how many numbers one place has, then twice a first point, how many follow it and where their results start. The two averages are added up.
 *  Gives back for each row the first point that counts, or -1 if one of the two has none, and then the sums. */
export function foldRows(got: Float32Array, hid: Float32Array | null, rows: Uint32Array): Float32Array {
  let size = 0; for (let i = 0; i < rows.length; i += 7) size += rows[i] + 1;
  const out = new Float32Array(size), sum = new Float64Array(16), one = new Float64Array(16);
  for (let i = 0, o = 0; i < rows.length; i += 7) {
    const w = rows[i]; let spot = -1, ok = true; sum.fill(0);
    for (let h = i + 1; h < i + 7; h += 3) {
      const first = rows[h], n = rows[h + 1], at = rows[h + 2]; let c = 0; if (first === NONE) continue;
      one.fill(0);
      for (let q = 0; q < n; q++) if (!hid || !hid[first + q]) { c++; if (spot < 0) spot = first + q; for (let z = 0, g = at + q * w; z < w; z++) one[z] += got[g + z]; }
      if (!c) ok = false; else for (let z = 0; z < w; z++) sum[z] += one[z] / c;
    }
    out[o++] = ok ? spot : -1; for (let z = 0; z < w; z++) out[o++] = sum[z];
  }
  return out;
}
/** A number's bits as a whole number, for a block's fields. */
export const asBits = (v: number) => new Uint32Array(Float32Array.of(v).buffer)[0];
export class Stopped extends Error { constructor() { super('Stopped'); } }

/** Milliseconds one submission should take, so that the desktop stays smooth and Windows does not reset the driver. */
const SLICE = 16, GENTLE = 6;
/** The slowest speed to believe in, in rays a millisecond, and the one to start from: the first turns are small until the card has shown what it can do. */
const FLOOR = 4000;
/** Turns below this many rays are too short to time. A full turn at the slowest speed has to be above it, or the speed would never be learned again. */
const TIMED = 5e4;
export class Gpu {
  /** Other threads, where there are any. */ crew?: Crew;
  /** Only mray has it: it takes the triangles and builds trees of its own. */ scene?: (nodes: GPUBuffer, tris: GPUBuffer, parts: [number, number][]) => Promise<void>;
  private made = new Map<string, Promise<GPUComputePipeline>>(); /** What each pipeline is for, to tell them apart when timing. */ readonly names = new Map<GPUComputePipeline, string>();
  /** Rays a millisecond, learned as work comes back. It decides how work is cut up, never what comes out. */
  private rate = new Map<GPUComputePipeline, number>(); private lost: string | null = null; private error: string | null = null; private last = 0; private live = new Set<GPUBuffer>();
  private burst: { p: GPUComputePipeline | null; cost: number; ms: number } = { p: null, cost: 0, ms: 0 };
  /** Shorter turns, and a quarter as much rest as work. For Ultra, which keeps a card busy for minutes. */ gentle = false; private owed = 0;
  busy = 0;
  private constructor(readonly device: GPUDevice, readonly name: string, readonly signal?: AbortSignal) {
    void device.lost.then((i) => { this.lost = i.message || 'The graphics card stopped answering.'; });
    device.onuncapturederror = (e) => { this.error ??= e.error.message; };
  }
  static async open(signal?: AbortSignal): Promise<Gpu> {
    const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) throw new Error('No graphics card that supports WebGPU was found.');
    if (a.info.isFallbackAdapter) throw new Error('Only a software graphics adapter was found.');
    if (a.limits.maxStorageBuffersPerShaderStage < 9) throw new Error('This graphics card is too limited for lighting.');
    const d = await a.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: a.limits.maxStorageBufferBindingSize, maxBufferSize: a.limits.maxBufferSize, maxStorageBuffersPerShaderStage: 9 } });
    return new Gpu(d, a.info.description || a.info.vendor, signal);
  }
  check() { if (this.signal?.aborted) throw new Stopped(); if (this.lost) throw new Error(this.lost); if (this.error) throw new Error(this.error); }
  buffer(data: Float32Array | Uint32Array | number, usage: number = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST): GPUBuffer {
    const size = Math.max(256, typeof data === 'number' ? data * 4 : data.byteLength);
    if (size > this.device.limits.maxStorageBufferBindingSize) throw new Error('This map needs more graphics memory in one piece than the card allows.');
    const b = this.device.createBuffer({ size, usage }); this.live.add(b);
    if (typeof data !== 'number' && data.length) this.device.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>);
    return b;
  }
  /** A buffer with data that nobody changes any more. */
  lend(data: Float32Array | Uint32Array): GPUBuffer { return this.buffer(data); }
  free(...b: GPUBuffer[]) { for (const x of b) { this.live.delete(x); x.destroy(); } }
  close() { this.free(...this.live); this.device.destroy(); }
  /** One pipeline for each text and use. The card's speed is learned for each, so uses that differ in it have names of their own. */
  pipeline(code: string, use = ''): Promise<GPUComputePipeline> {
    let p = this.made.get(use + code);
    if (!p) { this.made.set(use + code, p = this.compile(code)); p.then((x) => this.names.set(x, use), () => {}); }
    return p;
  }
  private async compile(code: string): Promise<GPUComputePipeline> {
    const m = this.device.createShaderModule({ code }), bad = (await m.getCompilationInfo()).messages.filter((x) => x.type === 'error');
    if (bad.length) throw new Error(`Shader line ${bad[0].lineNum}: ${bad[0].message}`);
    return this.device.createComputePipelineAsync({ layout: 'auto', compute: { module: m, entryPoint: 'main' } });
  }
  private group(p: GPUComputePipeline, set: Uint32Array, bufs: (GPUBuffer | null)[]) {
    const u = this.buffer(set, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    return { u, g: this.device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [u, ...bufs].flatMap((buffer, binding) => buffer ? [{ binding, resource: { buffer } }] : []) }) };
  }
  /** Runs blocks in short submissions. `bufs` are bindings 1 and up; the blocks take binding 3. `set` is everything in the uniform after the first number. Given several, all blocks run once for each, in that order, without a pause in between. What may wait goes `later`, after everything else that is there. */
  run(p: GPUComputePipeline, set: number[] | number[][], bufs: (GPUBuffer | null)[], b: Blocks, onDone?: (part: number) => void, later = false): Promise<void> {
    // One after the other, whoever asks: only so many submissions may wait on the card.
    return new Promise((yes, no) => { this.line[later ? 1 : 0].push(() => this.go(p, set, bufs, b, onDone).then(yes, no)); void this.turn(); });
  }
  private line: (() => Promise<void>)[][] = [[], []]; private turning = false;
  private async turn() {
    if (this.turning) return;
    this.turning = true; for (let f; (f = this.line[0].shift() ?? this.line[1].shift());) await f(); this.turning = false;
  }
  private async go(p: GPUComputePipeline, set: number[] | number[][], bufs: (GPUBuffer | null)[], b: Blocks, onDone?: (part: number) => void) {
    const sets = (Array.isArray(set[0]) ? set : [set]) as number[][];
    if (!b.count || !sets.length) return;
    const list = this.buffer(b.data.subarray(0, b.count * 8)), all = [...bufs]; all[2] = list; b.mark();
    const pending: Promise<void>[] = []; let total = 0, done = 0;
    for (let i = 0; i < b.count; i++) total += b.cost[i] * sets.length;
    for (let i = 0, m = 0, r = 0; r < sets.length;) {
      this.check();
      const budget = (this.rate.get(p) ?? FLOOR) * (this.gentle ? GENTLE : SLICE), enc = this.device.createCommandEncoder(), used: GPUBuffer[] = []; let cost = 0;
      while (r < sets.length && cost < budget && used.length < 64) {
        while (b.marks[m] <= i) m++;
        const from = i, end = Math.min(b.marks[m] ?? b.count, from + 65535);
        while (i < end && cost < budget) cost += b.cost[i++];
        const { u, g } = this.group(p, new Uint32Array([from, ...sets[r]]), all), c = enc.beginComputePass(); used.push(u);
        c.setPipeline(p); c.setBindGroup(0, g); c.dispatchWorkgroups(i - from); c.end();
        if (i === b.count) { i = m = 0; r++; }
      }
      const start = performance.now(); this.device.queue.submit([enc.finish()]);
      pending.push(this.device.queue.onSubmittedWorkDone().then(() => {
        const now = performance.now(), ms = now - Math.max(start, this.last), B = this.burst; this.busy += Math.max(0.5, ms); if (this.gentle) this.owed += ms / 4;
        // Where other work held this thread up, the news of several turns comes in at once. The time in between says nothing then, so they are timed as one.
        const joined = start < this.last && ms < 1; this.last = now;
        if (joined && B.p === p) { B.cost += cost; B.ms += ms; } else this.burst = { p: joined ? null : p, cost, ms };
        // Grow slowly, shrink at once.
        if (this.burst.p && this.burst.cost > TIMED) { const old = this.rate.get(p) ?? FLOOR, r = this.burst.cost / Math.max(0.5, this.burst.ms); this.rate.set(p, Math.max(FLOOR, Math.min(r, old * 1.6))); }
        this.free(...used); done += cost; onDone?.(done / total);
      }));
      if (this.owed >= 8) { await Promise.all(pending.splice(0)); const w = this.owed; this.owed = 0; await new Promise((f) => setTimeout(f, w)); } else if (pending.length > 1) await pending.shift();
    }
    await Promise.all(pending); this.free(list); this.check();
  }
  async once(p: GPUComputePipeline, set: Uint32Array, bufs: GPUBuffer[], groups: number) {
    this.check();
    const enc = this.device.createCommandEncoder(), { u, g } = this.group(p, set, bufs), c = enc.beginComputePass();
    c.setPipeline(p); c.setBindGroup(0, g); c.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535)); c.end();
    this.device.queue.submit([enc.finish()]); await this.device.queue.onSubmittedWorkDone(); this.free(u);
  }
  copy(from: GPUBuffer, to: GPUBuffer, floats: number) { const e = this.device.createCommandEncoder(); e.copyBufferToBuffer(from, 0, to, 0, floats * 4); this.device.queue.submit([e.finish()]); }
  clear(b: GPUBuffer) { const e = this.device.createCommandEncoder(); e.clearBuffer(b); this.device.queue.submit([e.finish()]); }
  /** Reads the averages of rows of results, see `foldRows`. `size` and `points` are how much the two buffers hold. */
  async fold(got: GPUBuffer, size: number, hid: GPUBuffer | null, points: number, rows: Uint32Array): Promise<Float32Array> { const [a, h] = await Promise.all([this.read(got, size), hid ? this.read(hid, points) : null]); return foldRows(a, h, rows); }
  /** Reads the start of a buffer. Of each `of` numbers it gives back only the first `keep`. */
  async read(b: GPUBuffer, floats: number, of = 1, keep = of, _later = false): Promise<Float32Array> {
    this.check();
    const r = this.buffer(floats, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST), e = this.device.createCommandEncoder();
    e.copyBufferToBuffer(b, 0, r, 0, floats * 4); this.device.queue.submit([e.finish()]);
    try { await r.mapAsync(GPUMapMode.READ); } catch (x) { this.check(); throw x; }
    const all = new Float32Array(r.getMappedRange(0, floats * 4)), o = keep < of ? new Float32Array(floats / of * keep) : all.slice();
    if (keep < of) for (let i = 0, k = 0; i < floats; i += of) for (let a = 0; a < keep; a++) o[k++] = all[i + a];
    this.free(r); this.check();
    return o;
  }
}
