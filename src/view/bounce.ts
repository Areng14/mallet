import * as THREE from 'three';
import { meanOf } from '../core/flicker';
import { mul, type Vec3 } from '../core/math';
import type { Answer, Ask, Grid, Poly } from './bounce.worker';
import type { Library } from './library';
import { SIDE, STEP } from './grid';
import { LIGHT, type Light, type Sun } from './lights';
import type { MapScene } from './scene';

const KIND = (l: Light) => (l.area ? 0 : l.spot ? 2 : 1);

/** Keeps the grid of bounced light up to date. The work happens in the background, on the graphics card. */
export class Bounce {
  private worker: Worker | null = null; private sent = new Set<string>(); private id = 0; private shape = -1; private due = 0; private first = 0; private last = '';
  /** Why there is no bounced light, when the computer cannot do it. */
  failed = ''; working = false; stats: { ms: number; times: number[]; close: number; texels: number; probes: number; tris: number } | null = null;
  constructor(private done: () => void) {}
  /** Gets the graphics card ready ahead of time. */
  warm() { this.open()?.postMessage({ warm: true } satisfies Ask); }
  /** There is light to show already, so new light can arrive quietly. */
  get ready() { return LIGHT.uGridOn.value > 0.5; }
  get busy() { return this.working || this.due > 0; }
  /** Something changed. The work starts once changes pause for a moment. */
  touch(now: number, soon = false) { if (this.failed) return; this.first ||= now; this.due = Math.min(this.first + 1500, now + (soon ? 0 : 300)); clearTimeout(this.timer); this.timer = window.setTimeout(this.done, Math.max(0, this.due - now) + 5); }
  /** Another map was opened, so the old light no longer fits. */
  clear() { LIGHT.uGridOn.value = 0; this.shape = -1; this.last = ''; }
  /** Lighting is not being shown, so nothing is waiting to be worked out. */
  pause() { this.due = this.first = 0; }
  stop() { this.due = this.first = 0; this.shape = -1; this.last = ''; this.id++; this.worker?.terminate(); this.worker = null; this.sent.clear(); this.working = false; LIGHT.uGridOn.value = 0; }
  /** Starts the work if it is time. */
  update(now: number, scene: MapScene, lib: Library, lights: Light[], sun: Sun | null, bend: boolean) {
    if (!this.due || this.working || now < this.due - 20) return;
    // Textures and models still on their way would only mean doing it all again.
    if (lib.work.done < lib.work.all) { clearTimeout(this.timer); this.timer = window.setTimeout(this.done, 150); return; }
    this.due = this.first = 0;
    if (!sun && !lights.some((l) => l.bounce)) { this.id++; this.clear(); return; }
    const w = this.open(); if (!w) return;
    const q: Extract<Ask, { id: number }> = { id: ++this.id, lights: new Float32Array(0), kinds: new Uint32Array(0), sky: sun?.sky ?? [0, 0, 0], bend, bounces: 8 };
    const list = lights.filter((l) => l.bounce), n = list.length + (sun ? 1 : 0);
    q.lights = new Float32Array(n * 19); q.kinds = new Uint32Array(n);
    list.forEach((l, i) => { q.lights.set([...l.pos, ...(l.beat ? mul(l.color, meanOf(l.beat)) : l.color), 0, ...l.dir, l.cos0, l.cos1, l.exp, ...l.att, ...l.fade, l.cap], i * 19); q.kinds[i] = KIND(l); });
    if (sun) { q.lights.set([0, 0, 0, ...sun.color, 0, ...sun.dir, 0, 0, 0, 1, 0, 0, 0, 0, 0], list.length * 19); q.kinds[list.length] = 3; }
    if (this.shape !== scene.block) {
      const m = scene.matter(), polys: Poly[] = m.faces.map((f) => ({ pts: f.pts, normal: f.normal, color: f.color })), fresh: Extract<Ask, { models: unknown }>['models'] = [];
      for (const p of m.props) if (!this.sent.has(p.model)) {
        const r = lib.model(p.model); if (!r) continue;
        this.sent.add(p.model); const names = r.matNames(0), pos: number[] = [], index: number[] = [];
        // Glass and grates on a model let light through.
        for (const g of r.geos) { const mt = lib.material(names[g.material] ?? ''); if (mt.state === 'ok' && !mt.model.userData.cast) continue; const at = pos.length / 3; for (const v of g.geo.getAttribute('position').array) pos.push(v); for (const i of g.geo.getIndex()!.array) index.push(at + i); }
        fresh.push({ key: p.model, pos: new Float32Array(pos), index: new Uint32Array(index) });
      }
      if (fresh.length) w.postMessage({ models: fresh } satisfies Ask);
      q.scene = { polys, props: m.props, fill: m.fill }; this.shape = scene.block;
    }
    // The same room and lights as last time, such as after a rename or a new selection, need no work.
    const sum = (a: ArrayLike<number>, h = 5381) => { for (let i = 0; i < a.length; i++) h = Math.imul(h, 33) ^ Math.round(a[i] * 1000); return h; };
    if (q.scene) { let h = sum(q.scene.fill); for (const p of q.scene.polys) h = sum(p.pts, p.color && p.color !== 'sky' ? sum(p.color, h) : h + 1); for (const p of q.scene.props) h = sum(p.at, h + p.model.length); this.room = h; }
    const sig = `${sum(q.lights)}|${this.room}|${n}|${q.sky}|${bend}`; if (sig === this.last) return;
    this.last = sig; this.working = true; w.postMessage(q);
  }
  private room = 0; private timer = 0;
  private open(): Worker | null {
    if (this.worker || this.failed) return this.worker;
    if (!navigator.gpu) { this.failed = 'This computer has no WebGPU.'; return null; }
    const w = this.worker = new Worker(new URL('./bounce.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<Answer>) => {
      const a = e.data; this.working = false;
      if ('error' in a) { this.fail(a.error); return; }
      if ('none' in a) { LIGHT.uGridOn.value = 0; this.done(); return; }
      this.show(a); this.done();
    };
    w.onerror = (e) => this.fail(e.message || 'The lighting worker did not start.');
    return w;
  }
  /** The light in the air at a place, from the nearest known spot. Null until it is worked out. */
  at(p: Vec3): Vec3 | null {
    if (LIGHT.uGridOn.value < 0.5) return null; type Box = { data: unknown; width: number; height: number }; const g = LIGHT.uGrid.value!.image as Box, ix = LIGHT.uGridIx.value!.image as Box, m = LIGHT.uGridMin.value, d = LIGHT.uGridDim.value, bk = LIGHT.uGridBk.value;
    const q = [p[0] - m.x, p[1] - m.y, p[2] - m.z].map((x) => x / STEP), b = q.map((x) => Math.floor(x / (SIDE - 1))); if (b.some((x, i) => x < 0 || x >= d.getComponent(i))) return null;
    const n = (ix.data as unknown as Float32Array)[b[0] + d.x * (b[1] + d.y * b[2])] - 1; if (n < 0) return null;
    const at = [n % bk.x, Math.floor(n / bk.x) % bk.y, Math.floor(n / bk.x / bk.y)].map((x, i) => x * SIDE + Math.round(q[i] - b[i] * (SIDE - 1))), a = g.data as unknown as Uint16Array, sum: Vec3 = [0, 0, 0]; let c = 0;
    for (let k = 0; k < 6; k++) { const j = 4 * (at[0] * 6 + k + g.width * (at[1] + g.height * at[2])), f = THREE.DataUtils.fromHalfFloat; if (f(a[j + 3]) < 0) continue; for (let i = 0; i < 3; i++) sum[i] += f(a[j + i]); c++; }
    return c ? [sum[0] / c, sum[1] / c, sum[2] / c] : null;
  }
  private fail(why: string) { console.warn('Bounced light is off:', why); this.stop(); this.failed = why; this.done(); }
  private show(g: Grid) {
    const mk = (a: Float32Array | Uint16Array, w: number, h: number, d: number, f: THREE.PixelFormat, t: THREE.TextureDataType) => { const x = new THREE.Data3DTexture(a as Float32Array<ArrayBuffer>, w, h, d); x.format = f; x.type = t; x.minFilter = x.magFilter = THREE.NearestFilter; x.unpackAlignment = 1; x.needsUpdate = true; return x; };
    LIGHT.uGrid.value?.dispose(); LIGHT.uGridIx.value?.dispose();
    LIGHT.uGrid.value = mk(g.data, g.size[0], g.size[1], g.size[2], THREE.RGBAFormat, THREE.HalfFloatType); LIGHT.uGridIx.value = mk(g.index, ...g.dim, THREE.RedFormat, THREE.FloatType);
    LIGHT.uGridMin.value.set(...g.min as Vec3); LIGHT.uGridDim.value.set(...g.dim); LIGHT.uGridBk.value.set(g.bricks[0], g.bricks[1]); LIGHT.uGridOn.value = 1;
    this.stats = { ms: g.ms, times: g.times, close: g.close, texels: g.texels, probes: g.probes, tris: g.tris };
  }
}
