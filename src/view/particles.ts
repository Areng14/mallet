import * as THREE from 'three';
import { anglesOf, type Doc, originOf } from '../core/doc';
import { parseKV } from '../core/kv';
import { meant } from '../core/vmt';
import { anglesToMat, applyPoint, applyVec, compose, IDENT, type Mat, translation, type Vec3 } from '../core/math';
import { classOf, type Entity, keyOf, type Solid } from '../core/model';
import { type Effects, indexEffects, type POp, type PSystem, readManifest, readSheet, type Sheet } from '../core/pcf';
import { geoOf, raySolid } from '../core/solid';
import type { MapData } from '../core/vmf';
import { HDR } from './film';
import { BEHIND, BEHIND_GLSL } from './glass';
import { FOG, FOG_GLSL, type Library, SKYBOX } from './library';
import { LAYER_3D, LAYER_GAME } from './scene';

// ---- What a particle remembers. Every field is one row of numbers, `cap` long.
const X = 0, PX = 3, LIFE = 6, RAD = 7, ROT = 8, ROTS = 9, R = 10, A = 13, CT = 14, SEQ = 15, TRAIL = 16, ID = 17, YAW = 18, SEQ1 = 19, A2 = 20, NX = 21, PITCH = 24, SV = 25, SF = 28, FIELDS = 29;
/** The game's numbers for these fields, as the files use them. */
const SCALAR: Record<number, number> = { 1: LIFE, 3: RAD, 4: ROT, 5: ROTS, 7: A, 8: CT, 9: SEQ, 10: TRAIL, 11: ID, 12: YAW, 13: SEQ1, 16: A2, 18: SF, 20: PITCH };
const VECTOR: Record<number, number> = { 0: X, 2: PX, 6: R, 17: SV, 21: NX };
const RADIANS = new Set([ROT, ROTS, YAW, PITCH]), DEG = Math.PI / 180;
/** Most particles alive at once, the most milliseconds one frame may take, and the pause before an effect that ended plays again. */
export const LIMITS = { alive: 8000, ms: 4, rest: 1 };

/** A repeatable stream of numbers from 0 to 1. */
export function seeded(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const TABLE = (() => { const r = seeded(7), t = new Float32Array(4096); for (let i = 0; i < 4096; i++) t[i] = r(); return t; })();
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const cell = (x: number, y: number, z: number) => TABLE[(Math.imul(x, 73) + Math.imul(y, 179) + Math.imul(z, 283)) & 4095];
/** Smooth noise from -1 to 1. */
function noise(x: number, y: number, z: number) {
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z), s = (t: number) => t * t * (3 - 2 * t), u = s(x - a), v = s(y - b), w = s(z - c), m = (p: number, q: number, k: number) => p + (q - p) * k;
  return m(m(m(cell(a, b, c), cell(a + 1, b, c), u), m(cell(a, b + 1, c), cell(a + 1, b + 1, c), u), v), m(m(cell(a, b, c + 1), cell(a + 1, b, c + 1), u), m(cell(a, b + 1, c + 1), cell(a + 1, b + 1, c + 1), u), v), w) * 2 - 1;
}
const clamp = (x: number, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x), ramp = (x: number, a: number, b: number) => (b === a ? (x >= b ? 1 : 0) : clamp((x - a) / (b - a))), bias = (t: number, b: number) => (b === 0.5 || b <= 0 ? t : t / ((1 / b - 2) * (1 - t) + 1)), ease = (t: number) => t * t * (3 - 2 * t);

// ---- Control points: places an effect hangs on. A child effect sees its parent's unless it was given its own.
export class Points {
  own = new Map<number, Mat>();
  constructor(private up: Points | null, private lost: (i: number) => Mat = () => IDENT) {}
  has(i: number): boolean { return this.own.has(i) || !!this.up?.has(i); }
  get(i: number): Mat { return this.own.get(i) ?? (this.up ? this.up.get(i) : this.lost(i)); }
  top(): number { let m = this.up ? this.up.top() : 0; for (const k of this.own.keys()) if (k > m) m = k; return m; }
}

type Init = (s: Sys, i: number) => void;
type Act = (s: Sys, dt: number, k: number) => void;
interface Emit { count(s: Sys, dt: number, k: number): number; over(s: Sys): boolean; gate: ((t: number) => number) | null }
interface Draw { kind: 'sprite' | 'trail' | 'rope'; /** Size of a drop of gel, or 0 for anything else. */ ball: number; fps: boolean; rate: number; rate2: number; fit: boolean; orient: number; min: number; max: number; fade: number; tail: number[]; fixed: boolean; texel: number; cuts: number; scroll: number; /** How strong and how large it is drawn while nothing is in front of it. */ thin: number; wide: number }
interface Step { act: Act; gate: ((t: number) => number) | null }
/** An effect's settings turned into steps to run. */
interface Plan { def: PSystem; cap: number; first: number; base: number[]; inits: Init[]; /** Steps that place control points, done before anything is born. */ points: Step[]; ops: Step[]; forces: Step[]; limits: Step[]; emits: Emit[]; draws: Draw[]; kids: { plan: Plan; delay: number }[]; mats: Set<string>; walls: boolean; far: number; sorted: boolean; mem: number; shown: boolean }

/** One playing effect, or one part of it. */
export class Sys {
  n = 0; time = 0; was = 0.05; born = 0; a: Float32Array; z: Float32Array; mem: Float64Array; kids: Sys[] = []; dead: Uint8Array; cps: Points; killed = false; wait = 0; again = false;
  constructor(readonly plan: Plan, readonly root: Root, readonly up: Sys | null, wait = 0) {
    this.a = grab(plan.cap); this.z = grab(plan.cap); this.dead = new Uint8Array(plan.cap); this.mem = new Float64Array(plan.mem); this.cps = new Points(up ? up.cps : root.cps); this.wait = wait;
    for (const k of plan.kids) this.kids.push(new Sys(k.plan, root, this, k.delay));
  }
  free() { drop(this.a); drop(this.z); for (const k of this.kids) k.free(); }
  reset() { this.n = this.time = this.born = 0; this.was = 0.05; this.mem.fill(0); this.cps.own.clear(); this.again = this.killed = false; this.plan.kids.forEach((k, i) => { this.kids[i].reset(); this.kids[i].wait = k.delay; }); }
  /** The same number for the same particle every time it is asked. */
  luck(i: number, salt: number) { return TABLE[(this.a[ID * this.plan.cap + i] * 17 + salt * 131 + this.root.seed) & 4095]; }
  set(f: number, i: number, v: number) { const j = f * this.plan.cap + i; this.a[j] = v; this.z[j] = v; }
  kill(i: number) { this.dead[i] = 1; this.killed = true; }
  get over(): boolean { return this.wait <= 0 && this.n === 0 && this.plan.emits.every((e) => e.over(this)) && this.kids.every((k) => k.over); }
  count(): number { let c = this.n; for (const k of this.kids) c += k.count(); return c; }
  step(dt: number, budget: { left: number }) {
    if (this.wait > 0) { this.wait -= dt; if (this.wait > 0) return; }
    const p = this.plan, first = this.time === 0; this.time += dt;
    for (const o of p.points) { const k = o.gate ? o.gate(this.time) : 1; if (k > 0) o.act(this, dt, k); }
    let more = first ? p.first : 0; for (const e of p.emits) { const k = e.gate ? e.gate(this.time) : 1; if (k > 0) more += e.count(this, dt, k); }
    more = Math.min(more, p.cap - this.n, budget.left); if (more > 0) { budget.left -= more; this.birth(more); }
    for (const o of p.ops) { const k = o.gate ? o.gate(this.time) : 1; if (k > 0) o.act(this, dt, k); }
    if (this.killed) this.sweep();
    this.was = dt;
    for (const k of this.kids) k.step(dt, budget);
  }
  private birth(more: number) {
    const p = this.plan, c = p.cap, at = this.cps.get(0);
    for (let j = 0; j < more; j++) {
      const i = this.n++; this.dead[i] = 0;
      for (let f = 0; f < FIELDS; f++) this.a[f * c + i] = p.base[f];
      for (let q = 0; q < 3; q++) this.a[q * c + i] = this.a[(PX + q) * c + i] = at[q * 4 + 3];
      this.a[ID * c + i] = this.born++; this.a[CT * c + i] = this.time;
      for (let f = 0; f < FIELDS; f++) this.z[f * c + i] = this.a[f * c + i];
      for (const f of p.inits) f(this, i);
    }
    if (this.killed) this.sweep();
  }
  /** Closes the gaps dead particles left. The order stays, since ropes are strung in it. */
  private sweep() {
    const c = this.plan.cap; let w = 0;
    for (let i = 0; i < this.n; i++) { if (this.dead[i]) { this.dead[i] = 0; continue; } if (w !== i) for (let f = 0; f < FIELDS; f++) { this.a[f * c + w] = this.a[f * c + i]; this.z[f * c + w] = this.z[f * c + i]; } w++; }
    this.n = w; this.killed = false;
  }
}
/** Number rows are used again, so effects that loop leave no garbage. */
const spare = new Map<number, Float32Array[]>();
const grab = (cap: number) => spare.get(cap)?.pop() ?? new Float32Array(cap * FIELDS);
const drop = (a: Float32Array) => { const c = a.length / FIELDS, l = spare.get(c) ?? spare.set(c, []).get(c)!; if (l.length < 32) l.push(a); };

// ---- Reading settings. Missing ones have the game's own defaults.
const num = (o: { at: PSystem['at'] }, k: string, d: number) => { const v = o.at.get(k); return typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : d; };
const vec = (o: { at: PSystem['at'] }, k: string, d: Vec3): Vec3 => { const v = o.at.get(k); return Array.isArray(v) && v.length >= 3 ? [v[0], v[1], v[2]] : d; };
const flag = (o: { at: PSystem['at'] }, k: string, d = false) => { const v = o.at.get(k); return v === undefined ? d : v !== false && v !== 0; };
/** Lets a step fade in and out over the effect's life. Null when it always runs in full. */
function gateOf(o: POp) {
  const a = num(o, 'operator start fadein', 0), b = num(o, 'operator end fadein', 0), c = num(o, 'operator start fadeout', 0), d = num(o, 'operator end fadeout', 0), loop = num(o, 'operator fade oscillate', 0);
  if (!a && !b && !c && !d) return null;
  return (t: number) => { if (loop > 0) t = (t / loop) % 1; if (t < a) return 0; if (b > a && t < b) return (t - a) / (b - a); if (c > 0 && t > c) return d > c && t < d ? 1 - (t - c) / (d - c) : 0; return 1; };
}
const UP: Vec3 = [0, 0, 1], O3: Vec3 = [0, 0, 0], ONE: Vec3 = [1, 1, 1], lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const angle = (f: number) => (RADIANS.has(f) ? DEG : 1), fieldOf = (o: POp, k: string, d: number) => SCALAR[num(o, k, d)] ?? RAD;
/** Moves a particle, and where it was, so its speed stays. */
const shift = (s: Sys, i: number, x: number, y: number, z: number) => { const c = s.plan.cap; [x, y, z].forEach((v, q) => { s.a[q * c + i] += v; s.a[(PX + q) * c + i] += v; s.z[q * c + i] = s.a[q * c + i]; }); };
const push = (s: Sys, i: number, v: Vec3) => { for (let q = 0; q < 3; q++) s.a[(PX + q) * s.plan.cap + i] -= v[q] * s.was; };
/** A curve from one control point to another that can bow out in the middle. */
function pathOf(o: POp) {
  const from = num(o, 'start control point number', 0), to = num(o, 'end control point number', 0), mid = num(o, 'mid point position', 0.5), bulge = num(o, 'bulge', num(o, 'random bulge', 0)), way = num(o, 'bulge control 0=random 1=orientation of start pnt 2=orientation of end point', 0), pairs = flag(o, 'use sequential cp pairs between start and end point');
  return (s: Sys, t: number, luck: number, out: Vec3): Vec3 => {
    let a = from, b = to; if (pairs && to > from) { const x = clamp(t) * (to - from), k = Math.min(to - from - 1, Math.floor(x)); a = from + k; b = a + 1; t = x - k; }
    const p = s.cps.get(a), q = s.cps.get(b), g = Math.hypot(q[3] - p[3], q[7] - p[7], q[11] - p[11]), m = way === 1 ? p : q;
    for (let k = 0; k < 3; k++) {
      const u = p[k * 4 + 3], v = q[k * 4 + 3], h = u + (v - u) * mid + (bulge ? (way ? m[k * 4] * bulge * g : (TABLE[(luck * 977 + k * 31) & 4095] * 2 - 1) * bulge * (Math.abs(bulge) > 1 ? 1 : g)) : 0);
      out[k] = lerp(lerp(u, h, t), lerp(h, v, t), t);
    }
    return out;
  };
}
/** Writes a remapped value: as it is, or times what the field started or stands at. */
const writer = (o: POp, f: number) => {
  const first = flag(o, 'output is scalar of initial random range'), now = flag(o, 'output is scalar of current value'), k = angle(f);
  return (s: Sys, i: number, v: number, birth: boolean) => { const j = f * s.plan.cap + i, x = first ? s.z[j] * v : now ? s.a[j] * v : v * k; s.a[j] = f === A || f === A2 ? clamp(x) : f === SEQ || f === SEQ1 ? Math.floor(x) : x; if (birth) s.z[j] = s.a[j]; };
};
const T: Vec3 = [0, 0, 0], ball = (r: () => number, out: Vec3): Vec3 => { for (let n = 0; n < 16; n++) { out[0] = r() * 2 - 1; out[1] = r() * 2 - 1; out[2] = r() * 2 - 1; if (out[0] ** 2 + out[1] ** 2 + out[2] ** 2 <= 1) break; } return out; };

/** What happens to a particle when it is born. */
const INITS: Record<string, (o: POp, salt: number, sheet: () => Sheet | null) => Init> = {
  'lifetime random': (o) => { const a = num(o, 'lifetime_min', 0), b = num(o, 'lifetime_max', 0), e = num(o, 'lifetime_random_exponent', 1); return (s, i) => s.set(LIFE, i, lerp(a, b, s.root.rnd() ** e)); },
  'radius random': (o) => { const a = num(o, 'radius_min', 1), b = num(o, 'radius_max', 1), e = num(o, 'radius_random_exponent', 1); return (s, i) => s.set(RAD, i, lerp(a, b, s.root.rnd() ** e)); },
  'alpha random': (o) => { const a = num(o, 'alpha_min', 255) / 255, b = num(o, 'alpha_max', 255) / 255, e = num(o, 'alpha_random_exponent', 1); return (s, i) => s.set(A, i, lerp(a, b, s.root.rnd() ** e)); },
  'color random': (o) => { const a = vec(o, 'color1', [255, 255, 255]), b = vec(o, 'color2', [255, 255, 255]); const perc = num(o, 'tint_perc', 0), gain = num(o, 'light amplification amount', 1), mode = num(o, 'tint blend mode', 0), lo = vec(o, 'tint clamp min', [0, 0, 0]), hi = vec(o, 'tint clamp max', [255, 255, 255]);
    return (s, i) => {
      const t = s.root.rnd(), l = perc > 0 ? s.root.light() : null;
      for (let q = 0; q < 3; q++) { const x = lerp(a[q], b[q], t) / 255; if (!l) { s.set(R + q, i, x); continue; } const y = clamp(Math.pow(Math.max(0, l[q]), 1 / 2.2) * gain, lo[q] / 255, hi[q] / 255); s.set(R + q, i, lerp(x, mode === 4 ? x * y : mode === 2 ? Math.min(x, y) : mode === 3 ? Math.max(x, y) : y, perc)); }
    }; },
  'color lit per particle': (o, n, h) => INITS['color random'](o, n, h),
  'rotation random': (o) => { const z = num(o, 'rotation_initial', 0), a = num(o, 'rotation_offset_min', 0), b = num(o, 'rotation_offset_max', 360), e = num(o, 'rotation_random_exponent', 1), f = flag(o, 'randomly_flip_direction'); return (s, i) => s.set(ROT, i, (z + lerp(a, b, s.root.rnd() ** e)) * DEG * (f && s.root.rnd() < 0.5 ? -1 : 1)); },
  'rotation speed random': (o) => { const z = num(o, 'rotation_speed_constant', 0), a = num(o, 'rotation_speed_random_min', 0), b = num(o, 'rotation_speed_random_max', 360), f = flag(o, 'randomly_flip_direction', true); return (s, i) => s.set(ROTS, i, (z + lerp(a, b, s.root.rnd())) * DEG * (f && s.root.rnd() < 0.5 ? -1 : 1)); },
  'rotation yaw random': (o) => { const z = num(o, 'yaw_initial', 0), a = num(o, 'yaw_offset_min', 0), b = num(o, 'yaw_offset_max', 360); return (s, i) => s.set(YAW, i, (z + lerp(a, b, s.root.rnd())) * DEG); },
  'rotation yaw flip random': (o) => { const k = num(o, 'flip percentage', 0.5); return (s, i) => { if (s.root.rnd() < k) s.set(YAW, i, Math.PI); }; },
  'sequence random': (o) => { const a = num(o, 'sequence_min', 0), b = num(o, 'sequence_max', 0); return (s, i) => s.set(SEQ, i, Math.floor(lerp(a, b + 1, s.root.rnd()))); },
  'sequence two random': (o) => { const a = num(o, 'sequence_min', 0), b = num(o, 'sequence_max', 0); return (s, i) => s.set(SEQ1, i, Math.floor(lerp(a, b + 1, s.root.rnd()))); },
  'trail length random': (o) => { const a = num(o, 'length_min', 0.1), b = num(o, 'length_max', 0.1), e = num(o, 'length_random_exponent', 1); return (s, i) => s.set(TRAIL, i, lerp(a, b, s.root.rnd() ** e)); },
  'position within sphere random': (o) => {
    const cp = num(o, 'control_point_number', 0), any = flag(o, 'randomly distribute to highest supplied control point'), a = num(o, 'distance_min', 0), b = num(o, 'distance_max', 0), w = vec(o, 'distance_bias', ONE), ab = vec(o, 'distance_bias_absolute_value', O3), here = flag(o, 'bias in local system'), v0 = num(o, 'speed_min', 0), v1 = num(o, 'speed_max', 0), e = num(o, 'speed_random_exponent', 1), l0 = vec(o, 'speed_in_local_coordinate_system_min', O3), l1 = vec(o, 'speed_in_local_coordinate_system_max', O3), local = [...l0, ...l1].some(Boolean), grow = num(o, 'randomly distribution growth time', 0);
    return (s, i) => {
      const r = s.root.rnd, m = s.cps.get(any ? cp + Math.floor(r() * (s.cps.top() - cp + 1)) : cp), d = ball(r, T), l = Math.hypot(d[0], d[1], d[2]) || 1, far = lerp(a, b, l) * (grow > 0 ? Math.min(1, s.time / grow) : 1);
      let x = d[0] * w[0], y = d[1] * w[1], z = d[2] * w[2]; if (ab[0]) x = Math.abs(x) * Math.sign(ab[0]); if (ab[1]) y = Math.abs(y) * Math.sign(ab[1]); if (ab[2]) z = Math.abs(z) * Math.sign(ab[2]);
      const n = Math.hypot(x, y, z) || 1; let u: Vec3 = [x / n, y / n, z / n]; if (here) u = applyVec(m, u);
      const v = lerp(v0, v1, r() ** e), q: Vec3 = [u[0] * v, u[1] * v, u[2] * v]; for (let k = 0; k < 3; k++) { s.set(X + k, i, m[k * 4 + 3] + u[k] * far); s.set(PX + k, i, m[k * 4 + 3] + u[k] * far); }
      if (local) { const g = applyVec(m, [lerp(l0[0], l1[0], r()), lerp(l0[1], l1[1], r()), lerp(l0[2], l1[2], r())]); q[0] += g[0]; q[1] += g[1]; q[2] += g[2]; }
      push(s, i, q);
    };
  },
  'position within box random': (o) => { const cp = num(o, 'control point number', 0), a = vec(o, 'min', O3), b = vec(o, 'max', O3); return (s, i) => { const m = s.cps.get(cp); for (let k = 0; k < 3; k++) { const v = m[k * 4 + 3] + lerp(a[k], b[k], s.root.rnd()); s.set(X + k, i, v); s.set(PX + k, i, v); } }; },
  'position on model random': (o) => { const cp = num(o, 'control_point_number', 0); return (s, i) => { const m = s.cps.get(cp), d = ball(s.root.rnd, T); for (let k = 0; k < 3; k++) { s.set(X + k, i, m[k * 4 + 3] + d[k] * 16); s.set(PX + k, i, m[k * 4 + 3] + d[k] * 16); } }; },
  'position modify offset random': (o) => { const cp = num(o, 'control_point_number', 0), a = vec(o, 'offset min', O3), b = vec(o, 'offset max', O3), here = flag(o, 'offset in local space 0/1'), fat = flag(o, 'offset proportional to radius 0/1'); return (s, i) => { const r = s.root.rnd, k = fat ? s.a[RAD * s.plan.cap + i] : 1, v: Vec3 = [lerp(a[0], b[0], r()) * k, lerp(a[1], b[1], r()) * k, lerp(a[2], b[2], r()) * k], w = here ? applyVec(s.cps.get(cp), v) : v; shift(s, i, w[0], w[1], w[2]); }; },
  'position modify warp random': (o) => {
    const cp = num(o, 'control point number', 0), a = vec(o, 'warp min', ONE), b = vec(o, 'warp max', ONE), t0 = num(o, 'warp transition start time', 0), t1 = num(o, 'warp transition time (treats min/max as start/end sizes)', 0), byN = flag(o, 'use particle count instead of time');
    return (s, i) => { const m = s.cps.get(cp), c = s.plan.cap, t = t1 > 0 ? ramp(byN ? s.a[ID * c + i] : s.time, t0, t0 + t1) : -1, d = [0, 1, 2].map((k) => s.a[k * c + i] - m[k * 4 + 3]), l: Vec3 = [0, 0, 0]; for (let k = 0; k < 3; k++) l[k] = (d[0] * m[k] + d[1] * m[4 + k] + d[2] * m[8 + k]) * (lerp(a[k], b[k], t < 0 ? s.root.rnd() : t) - 1); const w = applyVec(m, l); shift(s, i, w[0], w[1], w[2]); };
  },
  'position along ring': (o) => {
    const cp = num(o, 'control point number', 0), rad = num(o, 'initial radius', 0), fat = num(o, 'thickness', 0), v0 = num(o, 'min initial speed', 0), v1 = num(o, 'max initial speed', 0), even = flag(o, 'even distribution'), many = num(o, 'even distribution count', -1), flat = flag(o, 'xy velocity only', true), turn = anglesToMat([num(o, 'pitch', 0), num(o, 'yaw', 0), num(o, 'roll', 0)]);
    return (s, i) => { const r = s.root.rnd, m = s.cps.get(cp), t = (even ? s.a[ID * s.plan.cap + i] / Math.max(1, many > 0 ? many : s.plan.cap) : r()) * Math.PI * 2, f = ball(r, T), q: Vec3 = [Math.cos(t), Math.sin(t), 0], z: Vec3 = [f[0] * fat, f[1] * fat, f[2] * fat], g = applyVec(m, applyVec(turn, [q[0] * rad + z[0], q[1] * rad + z[1], z[2]])), v = lerp(v0, v1, r()), n = Math.hypot(g[0], g[1], g[2]) || 1, u = flat || rad ? applyVec(m, applyVec(turn, q)) : [g[0] / n, g[1] / n, g[2] / n]; for (let k = 0; k < 3; k++) { s.set(X + k, i, m[k * 4 + 3] + g[k]); s.set(PX + k, i, m[k * 4 + 3] + g[k]); } push(s, i, [u[0] * v, u[1] * v, u[2] * v]); };
  },
  'position along path sequential': (o) => { const go = pathOf(o), many = Math.max(1, num(o, 'particles to map from start to end', 100) - 1), loop = flag(o, 'restart behavior (0 = bounce, 1 = loop )', true), wide = num(o, 'maximum distance', 0); return (s, i) => { const id = s.a[ID * s.plan.cap + i]; let t = id / many; if (loop) t = (id % (many + 1)) / many; else { t %= 2; if (t > 1) t = 2 - t; } const p = go(s, t, s.root.seed, [0, 0, 0]), d = ball(s.root.rnd, T); for (let k = 0; k < 3; k++) { s.set(X + k, i, p[k] + d[k] * wide); s.set(PX + k, i, p[k] + d[k] * wide); } }; },
  'position along path random': (o) => { const go = pathOf(o), wide = num(o, 'maximum distance', 0); return (s, i) => { const p = go(s, s.root.rnd(), s.root.rnd() * 4096, [0, 0, 0]), d = ball(s.root.rnd, T); for (let k = 0; k < 3; k++) { s.set(X + k, i, p[k] + d[k] * wide); s.set(PX + k, i, p[k] + d[k] * wide); } }; },
  'position along epitrochoid': (o) => {
    const cp = num(o, 'control point number', 0), a = num(o, 'first dimension 0-2 (-1 disables)', 0), b = num(o, 'second dimension 0-2 (-1 disables)', 1), r1 = num(o, 'radius 1', 40), r2 = num(o, 'radius 2', 24), h = num(o, 'point offset', 4), dens = num(o, 'particle density', 0.25), byN = flag(o, 'use particle count instead of creation time'), add = flag(o, 'offset from existing position'), here = flag(o, 'local space');
    return (s, i) => { const c = s.plan.cap, t = (byN ? s.a[ID * c + i] : s.time * 40) * dens, k = r1 + r2, v: Vec3 = [0, 0, 0]; if (a >= 0 && a < 3) v[a] = k * Math.cos(t) - h * Math.cos(k / (r2 || 1) * t); if (b >= 0 && b < 3) v[b] = k * Math.sin(t) - h * Math.sin(k / (r2 || 1) * t); const m = s.cps.get(cp), w = here ? applyVec(m, v) : v; if (add) shift(s, i, w[0], w[1], w[2]); else for (let q = 0; q < 3; q++) { s.set(X + q, i, m[q * 4 + 3] + w[q]); s.set(PX + q, i, m[q * 4 + 3] + w[q]); } };
  },
  'position from parent particles': () => (s, i) => { const u = s.up; if (!u?.n) { s.kill(i); return; } const j = Math.floor(s.root.rnd() * u.n); for (let k = 0; k < 6; k++) s.set(k, i, u.a[k * u.plan.cap + j]); },
  'position from parent cache': (o, n, h) => INITS['position from parent particles'](o, n, h),
  'position modify place on ground': (o) => { const far = num(o, 'max trace length', 128); return (s, i) => { const z = s.root.floor(); if (z !== null && s.a[2 * s.plan.cap + i] - z <= far && s.a[2 * s.plan.cap + i] >= z - 1) shift(s, i, 0, 0, z - s.a[2 * s.plan.cap + i]); }; },
  'velocity random': (o) => { const cp = num(o, 'control_point_number', 0), v0 = num(o, 'random_speed_min', 0), v1 = num(o, 'random_speed_max', 0), a = vec(o, 'speed_in_local_coordinate_system_min', O3), b = vec(o, 'speed_in_local_coordinate_system_max', O3); return (s, i) => { const r = s.root.rnd, d = ball(r, [0, 0, 0]), l = Math.hypot(d[0], d[1], d[2]) || 1, v = lerp(v0, v1, r()) / l, g = applyVec(s.cps.get(cp), [lerp(a[0], b[0], r()), lerp(a[1], b[1], r()), lerp(a[2], b[2], r())]); push(s, i, [d[0] * v + g[0], d[1] * v + g[1], d[2] * v + g[2]]); }; },
  'velocity noise': (o) => {
    const cp = num(o, 'control point number', 0), ts = num(o, 'time noise coordinate scale', 1), ss = num(o, 'spatial noise coordinate scale', 0.01), a = vec(o, 'output minimum', O3), b = vec(o, 'output maximum', ONE), to = num(o, 'time coordinate offset', 0), so = vec(o, 'spatial coordinate offset', O3), ab = vec(o, 'absolute value', O3), iv = vec(o, 'invert abs value', O3), here = flag(o, 'apply velocity in local space (0/1)');
    return (s, i) => { const c = s.plan.cap, t = (s.time + to) * ts, v: Vec3 = [0, 0, 0]; for (let k = 0; k < 3; k++) { let n = noise((s.a[i] + so[0]) * ss + t + k * 101.3, (s.a[c + i] + so[1]) * ss + t + k * 57.7, (s.a[2 * c + i] + so[2]) * ss + t); if (ab[k]) { n = Math.abs(n); if (iv[k]) n = 1 - n; v[k] = lerp(a[k], b[k], n); } else v[k] = lerp(a[k], b[k], n * 0.5 + 0.5); } push(s, i, here ? applyVec(s.cps.get(cp), v) : v); };
  },
  'velocity set from control point': (o) => { const cp = num(o, 'control point number', 0), k = num(o, 'velocity scale', 1); return (s, i) => { const m = s.cps.get(cp); push(s, i, [m[3] * k, m[7] * k, m[11] * k]); }; },
  'remap initial scalar': (o) => { const f = fieldOf(o, 'output field', 3), g = fieldOf(o, 'input field', 8), a = num(o, 'input minimum', 0), b = num(o, 'input maximum', 1), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), t0 = num(o, 'emitter lifetime start time (seconds)', -1), t1 = num(o, 'emitter lifetime end time (seconds)', -1), only = flag(o, 'only active within specified input range'), put = writer(o, f); return (s, i) => { if (t0 >= 0 && t1 > 0 && (s.time < t0 || s.time > t1)) return; const v = s.a[g * s.plan.cap + i] / angle(g); if (only && (v < a || v > b)) return; put(s, i, lerp(c, d, ramp(v, a, b)), true); }; },
  'remap noise to scalar': (o) => { const f = fieldOf(o, 'output field', 3), ts = num(o, 'time noise coordinate scale', 0.1), ss = num(o, 'spatial noise coordinate scale', 0.001), to = num(o, 'time coordinate offset', 0), so = vec(o, 'spatial coordinate offset', O3), a = num(o, 'output minimum', 0), b = num(o, 'output maximum', 1), ab = flag(o, 'absolute value'), put = writer(o, f); return (s, i) => { const c = s.plan.cap, t = (s.time + to) * ts, n = noise((s.a[i] + so[0]) * ss + t, (s.a[c + i] + so[1]) * ss + t, (s.a[2 * c + i] + so[2]) * ss + t); put(s, i, lerp(a, b, ab ? Math.abs(n) : n * 0.5 + 0.5), true); }; },
  'remap particle count to scalar': (o) => { const f = fieldOf(o, 'output field', 3), a = num(o, 'input minimum', 0), b = num(o, 'input maximum', 10), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), only = flag(o, 'only active within specified input range'), put = writer(o, f); return (s, i) => { const v = s.a[ID * s.plan.cap + i]; if (!only || (v >= a && v <= b)) put(s, i, lerp(c, d, ramp(v, a, b)), true); }; },
  'remap initial distance to control point to scalar': (o) => { const go = nearCp(o); return (s, i) => go(s, i, true); },
  'remap control point to scalar': (o) => { const go = cpScalar(o); return (s, i) => go(s, i, true); },
  'remap control point to vector': (o) => { const go = cpVector(o); return (s, i) => go(s, i, true); },
  'normal align to cp': (o) => { const cp = num(o, 'control_point_number', 0); return (s, i) => { const m = s.cps.get(cp); for (let k = 0; k < 3; k++) s.set(NX + k, i, m[k * 4]); }; },
  'normal modify offset random': (o) => { const cp = num(o, 'control_point_number', 0), a = vec(o, 'offset min', O3), b = vec(o, 'offset max', O3), here = flag(o, 'offset in local space 0/1'); return (s, i) => { const r = s.root.rnd, v: Vec3 = [lerp(a[0], b[0], r()), lerp(a[1], b[1], r()), lerp(a[2], b[2], r())], w = here ? applyVec(s.cps.get(cp), v) : v; for (let k = 0; k < 3; k++) s.set(NX + k, i, s.a[(NX + k) * s.plan.cap + i] + w[k]); }; },
  'lifetime from sequence': (o, _n, sheet) => { const fps = num(o, 'frames per second', 30) || 30; return (s, i) => { const q = sheet()?.seqs.get(s.a[SEQ * s.plan.cap + i]); if (q) s.set(LIFE, i, q.total / fps); }; },
  'lifetime pre-age noise': (o) => { const a = num(o, 'start age minimum', 0), b = num(o, 'start age maximum', 1); return (s, i) => s.set(CT, i, s.time - lerp(a, b, s.root.rnd()) * s.a[LIFE * s.plan.cap + i]); },
  'move particles between 2 control points': (o) => {
    const cp = num(o, 'end control point', 1), v0 = num(o, 'minimum speed', 1), v1 = num(o, 'maximum speed', 1), wide = num(o, 'end spread', 0), a = num(o, 'start offset', 0), b = num(o, 'end offset', 0);
    return (s, i) => { const c = s.plan.cap, m = s.cps.get(cp), e = ball(s.root.rnd, T), d: Vec3 = [m[3] + e[0] * wide - s.a[i], m[7] + e[1] * wide - s.a[c + i], m[11] + e[2] * wide - s.a[2 * c + i]], l = Math.hypot(...d) || 1, v = lerp(v0, v1, s.root.rnd()) || 1; shift(s, i, d[0] / l * a, d[1] / l * a, d[2] / l * a); for (let k = 0; k < 3; k++) s.set(PX + k, i, s.a[k * c + i]); push(s, i, [d[0] / l * v, d[1] / l * v, d[2] / l * v]); s.set(LIFE, i, Math.max(0.01, (l - a - b) / v)); };
  },
};

function nearCp(o: POp) {
  const cp = num(o, 'control point', 0), f = fieldOf(o, 'output field', 3), a = num(o, 'distance minimum', 0), b = num(o, 'distance maximum', 128), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), only = flag(o, 'only active within specified distance'), put = writer(o, f);
  return (s: Sys, i: number, birth: boolean) => { const m = s.cps.get(cp), n = s.plan.cap, l = Math.hypot(s.a[i] - m[3], s.a[n + i] - m[7], s.a[2 * n + i] - m[11]); if (!only || (l >= a && l <= b)) put(s, i, lerp(c, d, ramp(l, a, b)), birth); };
}
function cpScalar(o: POp) { const cp = num(o, 'input control point number', 0), q = clamp(num(o, 'input field 0-2 x/y/z', 0), 0, 2), f = fieldOf(o, 'output field', 3), a = num(o, 'input minimum', 0), b = num(o, 'input maximum', 1), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), put = writer(o, f); return (s: Sys, i: number, birth: boolean) => put(s, i, s.cps.has(cp) || !s.root.demo ? lerp(c, d, ramp(s.cps.get(cp)[q * 4 + 3], a, b)) : d, birth); }
/** Mostly colors handed over as a place. In a preview without one, the brightest is used. */
function cpVector(o: POp) { const cp = num(o, 'input control point number', 0), f = VECTOR[num(o, 'output field', 0)] ?? SV, a = vec(o, 'input minimum', O3), b = vec(o, 'input maximum', O3), c = vec(o, 'output minimum', O3), d = vec(o, 'output maximum', O3); return (s: Sys, i: number, birth: boolean) => { const m = s.cps.get(cp), real = s.cps.has(cp) || !s.root.demo; for (let k = 0; k < 3; k++) { const v = real ? lerp(c[k], d[k], ramp(m[k * 4 + 3], a[k], b[k])) : d[k]; s.a[(f + k) * s.plan.cap + i] = v; if (birth) s.z[(f + k) * s.plan.cap + i] = v; } }; }
/** Runs something for every particle. */
const each = (f: (s: Sys, i: number, dt: number, k: number) => void): Act => (s, dt, k) => { for (let i = 0; i < s.n; i++) f(s, i, dt, k); };
const ageOf = (s: Sys, i: number) => s.time - s.a[CT * s.plan.cap + i], partOf = (s: Sys, i: number) => (s.time - s.a[CT * s.plan.cap + i]) / Math.max(1e-6, s.a[LIFE * s.plan.cap + i]);
/** Adds to a field over time, between two moments of a particle's life. */
const rampBy = (o: POp, salt: number, simple: boolean): Act => { const f = fieldOf(o, 'ramp field', 3), a = num(o, simple ? 'ramp rate' : 'ramp rate min', 0) * angle(f), b = simple ? a : num(o, 'ramp rate max', 0) * angle(f), t0 = num(o, simple ? 'start time' : 'start time min', 0), t1 = num(o, simple ? 'end time' : 'end time min', simple ? 1 : 1e9), part = flag(o, 'start/end proportional', true), bright = f === A || f === A2; return each((s, i, dt) => { const t = part && t1 <= 1 ? partOf(s, i) : ageOf(s, i); if (t < t0 || t > t1) return; const j = f * s.plan.cap + i, v = s.a[j] + lerp(a, b, s.luck(i, salt)) * dt; s.a[j] = bright ? clamp(v) : f === RAD ? Math.max(0, v) : v; }); };

/** What goes on while particles live. `mem` keeps a few numbers for a step between frames. */
const OPS: Record<string, (o: POp, salt: number, plan: Plan) => Act> = {
  'movement basic': (o, _n, plan) => {
    const g = vec(o, 'gravity', O3), drag = Math.max(1e-6, 1 - Math.max(0, num(o, 'drag', 0)));
    return (s, dt) => {
      const c = s.plan.cap, a = s.a, n = s.n; if (!n) return;
      if (FORCE.length < n * 3) FORCE = new Float32Array(Math.max(n * 3, FORCE.length * 2)); const f = FORCE; for (let q = 0; q < 3; q++) f.fill(g[q], q * n, (q + 1) * n);
      for (const x of plan.forces) { const k = x.gate ? x.gate(s.time) : 1; if (k > 0) x.act(s, dt, k); }
      const keep = dt / s.was * Math.exp(Math.log(drag) * 30 * dt), d2 = dt * dt;
      for (let q = 0; q < 3; q++) for (let i = 0, p = q * c, w = (PX + q) * c, e = q * n; i < n; i++, p++, w++, e++) { const x = a[p]; a[p] = x + (x - a[w]) * keep + f[e] * d2; a[w] = x; }
      for (const x of plan.limits) { const k = x.gate ? x.gate(s.time) : 1; if (k > 0) x.act(s, dt, k); }
    };
  },
  'lifespan decay': () => each((s, i) => { if (ageOf(s, i) >= s.a[LIFE * s.plan.cap + i]) s.kill(i); }),
  'radius scale': (o) => { const t0 = num(o, 'start_time', 0), t1 = num(o, 'end_time', 1), a = num(o, 'radius_start_scale', 1), b = num(o, 'radius_end_scale', 1), soft = flag(o, 'ease_in_and_out'), w = num(o, 'scale_bias', 0.5); return each((s, i) => { const t = partOf(s, i); if (t < t0) return; const x = ramp(t, t0, t1), j = RAD * s.plan.cap + i; s.a[j] = s.z[j] * lerp(a, b, soft ? ease(x) : bias(x, w)); }); },
  'alpha fade and decay': (o) => { const a = num(o, 'start_alpha', 1), z = num(o, 'end_alpha', 0), t0 = num(o, 'start_fade_in_time', 0), t1 = num(o, 'end_fade_in_time', 0.5), t2 = num(o, 'start_fade_out_time', 0.5), t3 = num(o, 'end_fade_out_time', 1); return each((s, i) => { const t = partOf(s, i); if (t >= 1) { s.kill(i); return; } const j = A * s.plan.cap + i; s.a[j] = s.z[j] * (t < t1 ? lerp(a, 1, ramp(t, t0, t1)) : t > t2 ? lerp(1, z, ramp(t, t2, t3)) : 1); }); },
  'alpha fade in random': (o, n) => { const a = num(o, 'fade in time min', 0.25), b = num(o, 'fade in time max', 0.25), e = num(o, 'fade in time exponent', 1), part = flag(o, 'proportional 0/1', true); return each((s, i, dt) => { const age = ageOf(s, i), l = lerp(a, b, s.luck(i, n) ** e) * (part ? s.a[LIFE * s.plan.cap + i] : 1), j = A * s.plan.cap + i; if (age < l) s.a[j] = s.z[j] * ease(clamp(age / l)); else if (age - dt < l) s.a[j] = s.z[j]; }); },
  'alpha fade out random': (o, n) => { const a = num(o, 'fade out time min', 0.25), b = num(o, 'fade out time max', 0.25), e = num(o, 'fade out time exponent', 1), part = flag(o, 'proportional 0/1', true), soft = flag(o, 'ease in and out', true), w = num(o, 'fade bias', 0.5); return each((s, i) => { const life = s.a[LIFE * s.plan.cap + i], l = lerp(a, b, s.luck(i, n) ** e) * (part ? life : 1), left = life - ageOf(s, i); if (left < l) { const t = clamp(left / l), j = A * s.plan.cap + i; s.a[j] = s.z[j] * (soft ? ease(t) : bias(t, w)); } }); },
  'alpha fade in simple': (o) => { const l = num(o, 'proportional fade in time', 0.25); return each((s, i, dt) => { const t = partOf(s, i), j = A * s.plan.cap + i; if (t < l) s.a[j] = s.z[j] * ease(clamp(t / l)); else if (t - dt / s.a[LIFE * s.plan.cap + i] < l) s.a[j] = s.z[j]; }); },
  'alpha fade out simple': (o) => { const l = num(o, 'proportional fade out time', 0.25); return each((s, i) => { const t = 1 - partOf(s, i), j = A * s.plan.cap + i; if (t < l) s.a[j] = s.z[j] * ease(clamp(t / l)); }); },
  'color fade': (o) => { const v = vec(o, 'color_fade', [255, 255, 255]), t0 = num(o, 'fade_start_time', 0), t1 = num(o, 'fade_end_time', 1), soft = flag(o, 'ease_in_and_out', true); return each((s, i) => { let t = partOf(s, i); if (t < t0) return; t = ramp(t, t0, t1); if (soft) t = ease(t); for (let q = 0; q < 3; q++) { const j = (R + q) * s.plan.cap + i; s.a[j] = lerp(s.z[j], v[q] / 255, t); } }); },
  'rotation basic': () => each((s, i, dt) => { const c = s.plan.cap; s.a[ROT * c + i] += s.a[ROTS * c + i] * dt; }),
  'rotation spin roll': (o) => spin(ROT, num(o, 'spin_rate_degrees', 0), num(o, 'spin_rate_min', 0), num(o, 'spin_stop_time', 0)),
  'rotation spin yaw': (o) => spin(YAW, num(o, 'yaw_rate_degrees', 0), num(o, 'yaw_rate_min', 0), num(o, 'yaw_stop_time', 0)),
  'oscillate scalar': (o, n) => {
    const f = fieldOf(o, 'oscillation field', 7), g = angle(f), r0 = num(o, 'oscillation rate min', 0) * g, r1 = num(o, 'oscillation rate max', 0) * g, q0 = num(o, 'oscillation frequency min', 1), q1 = num(o, 'oscillation frequency max', 1), part = flag(o, 'proportional 0/1', true), partEnd = flag(o, 'start/end proportional', true), a0 = num(o, 'start time min', 0), a1 = num(o, 'start time max', 0), b0 = num(o, 'end time min', 1), b1 = num(o, 'end time max', 1), m = num(o, 'oscillation multiplier', 2), ph = num(o, 'oscillation start phase', 0.5), bright = f === A || f === A2;
    return each((s, i, dt) => { const age = ageOf(s, i), t = partOf(s, i), e = partEnd ? t : age; if (e < lerp(a0, a1, s.luck(i, n)) || e > lerp(b0, b1, s.luck(i, n + 1))) return; const j = f * s.plan.cap + i, v = s.a[j] + lerp(r0, r1, s.luck(i, n + 2)) * dt * Math.sin(Math.PI * (m * (part ? t : s.time) * lerp(q0, q1, s.luck(i, n + 3)) + ph)); s.a[j] = bright ? clamp(v) : f === RAD ? Math.max(0, v) : v; });
  },
  'oscillate scalar simple': (o) => { const f = fieldOf(o, 'oscillation field', 7), r = num(o, 'oscillation rate', 0) * angle(f), q = num(o, 'oscillation frequency', 1), m = num(o, 'oscillation multiplier', 2), ph = num(o, 'oscillation start phase', 0.5), bright = f === A || f === A2; return each((s, i, dt) => { const j = f * s.plan.cap + i, v = s.a[j] + r * dt * Math.sin(Math.PI * (m * s.time * q + ph)); s.a[j] = bright ? clamp(v) : v; }); },
  'oscillate vector': (o, n) => {
    const f = VECTOR[num(o, 'oscillation field', 0)] ?? SV, r0 = vec(o, 'oscillation rate min', O3), r1 = vec(o, 'oscillation rate max', O3), q0 = vec(o, 'oscillation frequency min', ONE), q1 = vec(o, 'oscillation frequency max', ONE), part = flag(o, 'proportional 0/1', true), partEnd = flag(o, 'start/end proportional', true), a0 = num(o, 'start time min', 0), a1 = num(o, 'start time max', 0), b0 = num(o, 'end time min', 1), b1 = num(o, 'end time max', 1), m = num(o, 'oscillation multiplier', 2), ph = num(o, 'oscillation start phase', 0.5);
    return each((s, i, dt) => { const t = partOf(s, i), e = partEnd ? t : ageOf(s, i); if (e < lerp(a0, a1, s.luck(i, n)) || e > lerp(b0, b1, s.luck(i, n + 1))) return; for (let q = 0; q < 3; q++) s.a[(f + q) * s.plan.cap + i] += lerp(r0[q], r1[q], s.luck(i, n + 2 + q)) * dt * Math.sin(Math.PI * (m * (part ? t : s.time) * lerp(q0[q], q1[q], s.luck(i, n + 5 + q)) + ph)); });
  },
  'ramp scalar linear simple': (o, n) => rampBy(o, n, true), 'ramp scalar spline simple': (o, n) => rampBy(o, n, true), 'ramp scalar linear random': (o, n) => rampBy(o, n, false), 'ramp scalar spline random': (o, n) => rampBy(o, n, false),
  'clamp scalar': (o) => { const f = fieldOf(o, 'output field', 3), a = num(o, 'output minimum', 0) * angle(f), b = num(o, 'output maximum', 1) * angle(f); return each((s, i) => { const j = f * s.plan.cap + i; s.a[j] = clamp(s.a[j], a, b); }); },
  'movement lock to control point': (o, _n, plan) => {
    const cp = num(o, 'control_point_number', 0), at = plan.mem; plan.mem += 4;
    return (s) => { const m = s.cps.get(cp), w = s.mem, x = m[3] - w[at], y = m[7] - w[at + 1], z = m[11] - w[at + 2], had = w[at + 3]; w[at] = m[3]; w[at + 1] = m[7]; w[at + 2] = m[11]; w[at + 3] = 1; if (had && (x || y || z)) for (let i = 0; i < s.n; i++) shift(s, i, x, y, z); };
  },
  'movement lock to bone': (o, n, plan) => OPS['movement lock to control point'](o, n, plan),
  'movement dampen relative to control point': (o) => { const cp = num(o, 'control_point_number', 0), far = num(o, 'falloff range', 100) || 1, k = num(o, 'dampen scale', 1); return each((s, i) => { const m = s.cps.get(cp), c = s.plan.cap, a = s.a, l = Math.hypot(a[i] - m[3], a[c + i] - m[7], a[2 * c + i] - m[11]) / far; if (l >= 1) return; const t = lerp(1, l, clamp(k)); for (let q = 0; q < 3; q++) a[q * c + i] = lerp(a[(PX + q) * c + i], a[q * c + i], t); }); },
  'movement max velocity': (o) => { const most = num(o, 'maximum velocity', 0); return each((s, i, dt) => { if (most <= 0) return; const c = s.plan.cap, a = s.a, d = [0, 1, 2].map((q) => a[q * c + i] - a[(PX + q) * c + i]), l = Math.hypot(...d) / dt; if (l > most) for (let q = 0; q < 3; q++) a[q * c + i] = a[(PX + q) * c + i] + d[q] * most / l; }); },
  'movement maintain position along path': (o) => { const go = pathOf(o), many = Math.max(1, num(o, 'particles to map from start to end', 100) - 1), hold = clamp(num(o, 'cohesion strength', 1)), p: Vec3 = [0, 0, 0]; return each((s, i) => { const c = s.plan.cap; go(s, (s.a[ID * c + i] % (many + 1)) / many, s.root.seed, p); for (let q = 0; q < 3; q++) { const j = q * c + i, d = (p[q] - s.a[j]) * hold; s.a[j] += d; s.a[(PX + q) * c + i] += d; } }); },
  'set control point positions': (o) => {
    const from = num(o, 'control point to offset positions from', 0), world = flag(o, 'set positions in world space'), list = ([['first', [128, 0, 0]], ['second', [0, 128, 0]], ['third', [-128, 0, 0]], ['fourth', [0, -128, 0]]] as [string, Vec3][]).map(([n, d], i) => [num(o, `${n} control point number`, i + 1), vec(o, `${n} control point location`, d)] as [number, Vec3]);
    return (s) => { const m = s.cps.get(from); for (const [n, v] of list) { const p = world ? v : applyPoint(m, v), own = s.cps.own.get(n) ?? m; s.cps.own.set(n, [own[0], own[1], own[2], p[0], own[4], own[5], own[6], p[1], own[8], own[9], own[10], p[2]]); } };
  },
  'set control point rotation': (o, _n, plan) => { const cp = num(o, 'control point', 0), rate = num(o, 'rotation rate', 180) * DEG, w = vec(o, 'rotation axis', UP), l = Math.hypot(...w) || 1, [x, y, z] = w.map((q) => q / l), placed = plan.def.operators.some((q) => q.fn === 'set control point positions'); return (s, dt) => { const up = s.up ? s.up.cps : s.root.cps, m = s.cps.own.get(cp) ?? up.get(cp), at = placed ? m : up.get(cp), t = rate * dt, c = Math.cos(t), n = Math.sin(t), k = 1 - c, r = compose(m, [c + x * x * k, x * y * k - z * n, x * z * k + y * n, 0, y * x * k + z * n, c + y * y * k, y * z * k - x * n, 0, z * x * k - y * n, z * y * k + x * n, c + z * z * k, 0]); r[3] = at[3]; r[7] = at[7]; r[11] = at[11]; s.cps.own.set(cp, r); }; },
  'set control point to impact point': (o) => { const cp = num(o, 'control point to set', 1), from = num(o, 'control point to trace from', 1), far = num(o, 'max trace length', 1024), way = vec(o, 'trace direction override', O3), back = num(o, 'offset end point amount', 0); return (s) => { const m = s.cps.get(from), d: Vec3 = way.some(Boolean) ? way : [m[0], m[4], m[8]], l = Math.min(far, s.root.hit([m[3], m[7], m[11]], d) ?? far) - back, q = [...m] as Mat; for (let k = 0; k < 3; k++) q[k * 4 + 3] += d[k] * l; s.cps.own.set(cp, q); }; },
  'set child control points from particle positions': (o) => { const first = num(o, 'first control point to set', 0), many = Math.min(64, num(o, '# of control points to set', 1)); return (s) => { for (const k of s.kids) for (let i = 0; i < Math.min(many, s.n); i++) k.cps.own.set(first + i, here(s, i)); }; },
  'set per child control point from particle positions': (o) => { const cp = num(o, 'control point to set', 0); return (s) => s.kids.forEach((k, i) => { if (i < s.n) k.cps.own.set(cp, here(s, i)); }); },
  'set control points from particle positions': (o) => { const first = num(o, 'first control point to set', 0), many = Math.min(64, num(o, '# of control points to set', 1)); return (s) => { for (let i = 0; i < Math.min(many, s.n); i++) s.cps.own.set(first + i, here(s, i)); }; },
  'remap control point to vector': (o) => { const go = cpVector(o); return each((s, i) => go(s, i, false)); },
  'remap control point to scalar': (o) => { const go = cpScalar(o); return each((s, i) => go(s, i, false)); },
  'remap distance to control point to scalar': (o) => { const go = nearCp(o); return each((s, i) => go(s, i, false)); },
  'remap percentage between two control points to scalar': (o) => { const p = num(o, 'starting control point', 0), q = num(o, 'ending control point', 1), a = num(o, 'percentage minimum', 0), b = num(o, 'percentage maximum', 1), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), put = writer(o, fieldOf(o, 'output field', 3)); return each((s, i) => { const u = s.cps.get(p), v = s.cps.get(q), n = s.plan.cap, x = v[3] - u[3], y = v[7] - u[7], z = v[11] - u[11], l = x * x + y * y + z * z || 1; put(s, i, lerp(c, d, ramp(((s.a[i] - u[3]) * x + (s.a[n + i] - u[7]) * y + (s.a[2 * n + i] - u[11]) * z) / l, a, b)), false); }); },
  'remap direction to cp to vector': (o) => { const cp = num(o, 'control point', 0), f = VECTOR[num(o, 'output field', 0)] ?? SV, unit = flag(o, 'normalize'), k = num(o, 'scale factor', 1); return each((s, i) => { const m = s.cps.get(cp), c = s.plan.cap, d = [m[3] - s.a[i], m[7] - s.a[c + i], m[11] - s.a[2 * c + i]], l = unit ? Math.hypot(...d) || 1 : 1; for (let q = 0; q < 3; q++) s.a[(f + q) * c + i] = d[q] / l * k; }); },
  'remap velocity to vector': (o) => { const f = VECTOR[num(o, 'output field', 0)] ?? SV, unit = flag(o, 'normalize'), k = num(o, 'scale factor', 1); return each((s, i, dt) => { const c = s.plan.cap, d = [0, 1, 2].map((q) => (s.a[q * c + i] - s.a[(PX + q) * c + i]) / dt), l = unit ? Math.hypot(...d) || 1 : 1; for (let q = 0; q < 3; q++) s.a[(f + q) * c + i] = d[q] / l * k; }); },
  'remap speed to scalar': (o) => { const a = num(o, 'input minimum', 0), b = num(o, 'input maximum', 1), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), put = writer(o, fieldOf(o, 'output field', 3)); return each((s, i, dt) => { const n = s.plan.cap, x = s.a; put(s, i, lerp(c, d, ramp(Math.hypot(x[i] - x[PX * n + i], x[n + i] - x[(PX + 1) * n + i], x[2 * n + i] - x[(PX + 2) * n + i]) / dt, a, b)), false); }); },
  'remap scalar': (o) => { const g = fieldOf(o, 'input field', 7), a = num(o, 'input minimum', 0), b = num(o, 'input maximum', 1), c = num(o, 'output minimum', 0), d = num(o, 'output maximum', 1), put = writer(o, fieldOf(o, 'output field', 3)); return each((s, i) => put(s, i, lerp(c, d, ramp(s.a[g * s.plan.cap + i] / angle(g), a, b)), false)); },
  'lerp initial scalar': (o) => { const f = fieldOf(o, 'output field', 3), v = num(o, 'value to lerp to', 1) * angle(f), t0 = num(o, 'start time', 0), t1 = num(o, 'end time', 1); return each((s, i) => { const t = partOf(s, i); if (t >= t0) { const j = f * s.plan.cap + i; s.a[j] = lerp(s.z[j], v, ramp(t, t0, t1)); } }); },
  'inherit attribute from parent particle': (o) => { const n = num(o, 'inherited field', 3), f = SCALAR[n], g = VECTOR[n], k = num(o, 'scale', 1); return each((s, i) => { const u = s.up; if (!u?.n) return; const j = s.a[ID * s.plan.cap + i] % u.n; if (g !== undefined) for (let q = 0; q < 3; q++) s.a[(g + q) * s.plan.cap + i] = u.a[(g + q) * u.plan.cap + j] * k; else if (f !== undefined) s.a[f * s.plan.cap + i] = u.a[f * u.plan.cap + j] * k; }); },
  'normal lock to control point': (o) => { const cp = num(o, 'control_point_number', 0); return each((s, i) => { const m = s.cps.get(cp); for (let q = 0; q < 3; q++) s.a[(NX + q) * s.plan.cap + i] = m[q * 4]; }); },
  'lifespan minimum velocity decay': (o) => { const v = num(o, 'minimum velocity', 1); return each((s, i, dt) => { const c = s.plan.cap, a = s.a; if (Math.hypot(a[i] - a[PX * c + i], a[c + i] - a[(PX + 1) * c + i], a[2 * c + i] - a[(PX + 2) * c + i]) / dt < v) s.kill(i); }); },
  'lifespan minimum alpha decay': (o) => { const v = num(o, 'minimum alpha', 0); return each((s, i) => { const c = s.plan.cap; if (s.a[A * c + i] * s.a[A2 * c + i] <= v && ageOf(s, i) > 0.05) s.kill(i); }); },
  'lifespan minimum radius decay': (o) => { const v = num(o, 'minimum radius', 1); return each((s, i) => { if (s.a[RAD * s.plan.cap + i] <= v) s.kill(i); }); },
  'cull when crossing plane': (o) => { const cp = num(o, 'control point for point on plane', 0), d = num(o, 'cull plane offset', 0), w = vec(o, 'plane normal', UP); return each((s, i) => { const m = s.cps.get(cp), c = s.plan.cap; if ((s.a[i] - m[3]) * w[0] + (s.a[c + i] - m[7]) * w[1] + (s.a[2 * c + i] - m[11]) * w[2] < d) s.kill(i); }); },
  'cull when crossing sphere': (o) => { const cp = num(o, 'control point', 0), d = num(o, 'cull distance', 0), inside = flag(o, 'cull inside instead of outside'); return each((s, i) => { const m = s.cps.get(cp), c = s.plan.cap; if (Math.hypot(s.a[i] - m[3], s.a[c + i] - m[7], s.a[2 * c + i] - m[11]) < d === inside) s.kill(i); }); },
  'cull random': (o, n) => { const k = num(o, 'cull percentage', 0.5), t0 = num(o, 'cull start time', 0), t1 = num(o, 'cull end time', 1); return each((s, i) => { if (s.luck(i, n) < k && partOf(s, i) > lerp(t0, t1, s.luck(i, n + 1))) s.kill(i); }); },
  'restart effect after duration': (o) => { const a = num(o, 'minimum restart time', 0), b = num(o, 'maximum restart time', 1); return (s) => { if (s.time > Math.max(0.05, lerp(a, b, TABLE[s.root.seed & 4095]))) s.again = true; }; },
};
const here = (s: Sys, i: number): Mat => { const c = s.plan.cap, m = s.cps.get(0); return [m[0], m[1], m[2], s.a[i], m[4], m[5], m[6], s.a[c + i], m[8], m[9], m[10], s.a[2 * c + i]]; };
const spin = (f: number, rate: number, low: number, stop: number): Act => each((s, i, dt) => { const t = stop > 0 ? clamp(partOf(s, i) / stop) : 0; s.a[f * s.plan.cap + i] += lerp(rate, low, t) * DEG * dt; });

let FORCE = new Float32Array(3072);
const FORCES: Record<string, (o: POp) => Act> = {
  'random force': (o) => { const a = vec(o, 'min force', O3), b = vec(o, 'max force', O3); return (s, _dt, k) => { for (let q = 0; q < 3; q++) if (a[q] || b[q]) for (let i = 0; i < s.n; i++) FORCE[q * s.n + i] += lerp(a[q], b[q], s.root.rnd()) * k; }; },
  'pull towards control point': (o) => { const cp = num(o, 'control point number', 0), g = num(o, 'amount of force', 0), e = num(o, 'falloff power', 2); return (s, _dt, k) => { const m = s.cps.get(cp), c = s.plan.cap, n = s.n; for (let i = 0; i < n; i++) { const x = m[3] - s.a[i], y = m[7] - s.a[c + i], z = m[11] - s.a[2 * c + i], l = Math.max(1, Math.hypot(x, y, z)), f = g * k / l ** (e + 1); FORCE[i] += x * f; FORCE[n + i] += y * f; FORCE[2 * n + i] += z * f; } }; },
  'twist around axis': (o) => { const g = num(o, 'amount of force', 0), w = vec(o, 'twist axis', UP), own = flag(o, 'object local space axis 0/1'); return (s, _dt, k) => { const m = s.cps.get(0), c = s.plan.cap, n = s.n, u = own ? applyVec(m, w) : w, l = Math.hypot(...u) || 1, [a, b, d] = u.map((q) => q / l); for (let i = 0; i < n; i++) { let x = s.a[i] - m[3], y = s.a[c + i] - m[7], z = s.a[2 * c + i] - m[11]; const h = x * a + y * b + z * d; x -= h * a; y -= h * b; z -= h * d; const f = g * k / (Math.hypot(x, y, z) || 1); FORCE[i] += (b * z - d * y) * f; FORCE[n + i] += (d * x - a * z) * f; FORCE[2 * n + i] += (a * y - b * x) * f; } }; },
};
const LIMITERS: Record<string, (o: POp) => Act> = {
  // The game tests every particle against the world. Here each effect only knows the nearest wall in six directions, which is enough for floors.
  'collision via traces': (o) => {
    const up = num(o, 'amount of bounce', 0), along = num(o, 'amount of slide', 0), fat = num(o, 'radius scale', 1), die = flag(o, 'kill particle on collision');
    return (s) => { const c = s.plan.cap, a = s.a; for (const w of s.root.walls()) for (let i = 0; i < s.n; i++) { const p = w.q * c + i, was = (PX + w.q) * c + i, r = Math.min(4, a[RAD * c + i] * fat * 0.25), d = (a[p] - w.at) * w.way - r; if (d >= 0 || (a[was] - w.at) * w.way < -4) continue; if (die) { s.kill(i); continue; } const v = (a[p] - a[was]) * w.way; a[p] = w.at + r * w.way; a[was] = a[p] + v * up * w.way; for (let q = 0; q < 3; q++) if (q !== w.q) a[(PX + q) * c + i] = lerp(a[q * c + i], a[(PX + q) * c + i], along); } };
  },
  'constrain distance to control point': (o) => { const cp = num(o, 'control point number', 0), a = num(o, 'minimum distance', 0), b = num(o, 'maximum distance', 100), off = vec(o, 'offset of center', O3); return (s) => { const m = s.cps.get(cp), p = applyPoint(m, off), c = s.plan.cap; for (let i = 0; i < s.n; i++) { const x = s.a[i] - p[0], y = s.a[c + i] - p[1], z = s.a[2 * c + i] - p[2], l = Math.hypot(x, y, z) || 1, k = clamp(l, a, b) / l; if (k !== 1) { s.a[i] = p[0] + x * k; s.a[c + i] = p[1] + y * k; s.a[2 * c + i] = p[2] + z * k; } } }; },
  'constrain distance to path between two control points': (o) => { const go = pathOf(o), far = num(o, 'maximum distance', 100), mid = num(o, 'maximum distance middle', -1), end = num(o, 'maximum distance end', -1), least = num(o, 'minimum distance', 0), slow = num(o, 'travel time', 10) || 1, p: Vec3 = [0, 0, 0]; return (s) => { const c = s.plan.cap; for (let i = 0; i < s.n; i++) { const t = clamp(ageOf(s, i) / slow), m = mid < 0 ? far : mid, e = end < 0 ? far : end, most = t < 0.5 ? lerp(far, m, t * 2) : lerp(m, e, t * 2 - 1); go(s, t, s.a[ID * c + i], p); const x = s.a[i] - p[0], y = s.a[c + i] - p[1], z = s.a[2 * c + i] - p[2], l = Math.hypot(x, y, z) || 1, k = clamp(l, least, Math.max(least, most)) / l; if (k !== 1) { s.a[i] = p[0] + x * k; s.a[c + i] = p[1] + y * k; s.a[2 * c + i] = p[2] + z * k; } } }; },
  'prevent passing through a plane': (o) => { const cp = num(o, 'control point number', 0), at = vec(o, 'plane point', O3), w = vec(o, 'plane normal', UP), world = flag(o, 'global origin'); return (s) => { const m = s.cps.get(cp), c = s.plan.cap, p = world ? at : [at[0] + m[3], at[1] + m[7], at[2] + m[11]]; for (let i = 0; i < s.n; i++) { const d = (s.a[i] - p[0]) * w[0] + (s.a[c + i] - p[1]) * w[1] + (s.a[2 * c + i] - p[2]) * w[2]; if (d < 0) for (let q = 0; q < 3; q++) s.a[q * c + i] -= w[q] * d; } }; },
};
const scaleBy = (o: POp) => { const cp = num(o, 'emission count scale control point', -1), q = clamp(num(o, 'emission count scale control point field', 0), 0, 2); return (s: Sys) => (cp >= 0 && s.cps.has(cp) ? Math.max(0, s.cps.get(cp)[q * 4 + 3]) : 1); };
const EMITS: Record<string, (o: POp, plan: Plan) => Omit<Emit, 'gate'>> = {
  emit_continuously: (o, plan) => { const m = plan.mem++, rate = num(o, 'emission_rate', 100), t0 = num(o, 'emission_start_time', 0), t1 = num(o, 'emission_duration', 0), by = scaleBy(o); return { count: (s, dt, k) => { if (s.time < t0 || (t1 > 0 && s.time > t0 + t1)) return 0; s.mem[m] += rate * k * dt * by(s); const c = Math.floor(s.mem[m]); s.mem[m] -= c; return c; }, over: (s) => rate <= 0 || (t1 > 0 && s.time > t0 + t1) }; },
  emit_instantaneously: (o, plan) => { const m = plan.mem++, many = num(o, 'num_to_emit', 100), least = num(o, 'num_to_emit_minimum', -1), t0 = num(o, 'emission_start_time', 0), most = num(o, 'maximum emission per frame', -1), by = scaleBy(o), all = Math.max(1, Math.round(many)); return { count: (s) => { if (s.time < t0 || s.mem[m] >= all) return 0; const want = least >= 0 && !s.mem[m] ? Math.round(lerp(least, many, s.root.rnd())) : all - s.mem[m], c = most > 0 ? Math.min(most, want) : want; s.mem[m] = most > 0 ? s.mem[m] + c : all; return Math.round(c * by(s)); }, over: (s) => s.mem[m] >= all }; },
  'emit noise': (o, plan) => { const m = plan.mem++, a = num(o, 'emission minimum', 0), b = num(o, 'emission maximum', 100), t0 = num(o, 'emission_start_time', 0), t1 = num(o, 'emission_duration', 0), ts = num(o, 'time noise coordinate scale', 0.1); return { count: (s, dt, k) => { if (s.time < t0 || (t1 > 0 && s.time > t0 + t1)) return 0; s.mem[m] += Math.max(0, lerp(a, b, noise(s.time * ts, s.root.seed, 3) * 0.5 + 0.5)) * k * dt; const c = Math.floor(s.mem[m]); s.mem[m] -= c; return c; }, over: (s) => t1 > 0 && s.time > t0 + t1 }; },
  'emit to maintain count': (o) => { const many = num(o, 'count to maintain', 100), t0 = num(o, 'emission_start_time', 0); return { count: (s) => (s.time < t0 ? 0 : Math.max(0, many - s.n)), over: () => many <= 0 }; },
};
/** Everything the preview understands, for tests and reports. */
export const KNOWN = { initializers: INITS, operators: OPS, forces: FORCES, constraints: LIMITERS, emitters: EMITS, renderers: { render_animated_sprites: 1, render_sprite_trail: 1, render_rope: 1, render_blobs: 1 } } as Record<string, Record<string, unknown>>;

const matKey = (n: string) => n.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase().replace(/^materials\//, '').replace(/\.vmt$/, '');
/** Turns a definition and its children into steps. A child that names its own parent is left out. */
export function planOf(name: string, defs: Map<string, PSystem>, sheet: (mat: string) => Sheet | null = () => null, above: string[] = [], size = { n: 0 }): Plan | null {
  const k = name.toLowerCase(), def = defs.get(k); if (!def || above.includes(k) || above.length > 8 || size.n++ > 96) return null;
  const mat = matKey(def.material), color = def.at.get('color'), c = Array.isArray(color) ? color : [255, 255, 255, 255], base = new Array(FIELDS).fill(0);
  base[LIFE] = 1; base[RAD] = num(def, 'radius', 5); base[ROT] = num(def, 'rotation', 0) * DEG; base[ROTS] = num(def, 'rotation_speed', 0) * DEG; for (let q = 0; q < 3; q++) base[R + q] = (c[q] ?? 255) / 255; base[A] = (c[3] ?? 255) / 255; base[A2] = 1; base[SEQ] = num(def, 'sequence_number', 0); base[SEQ1] = num(def, 'sequence_number 1', 0); base[TRAIL] = 0.1; base[NX + 2] = 1;
  const p: Plan = { def, cap: clamp(Math.round(num(def, 'max_particles', 1000)), 1, 2000), first: num(def, 'initial_particles', 0), base, inits: [], points: [], ops: [], forces: [], limits: [], emits: [], draws: [], kids: [], mats: new Set(), walls: false, far: num(def, 'maximum draw distance', 100000), sorted: flag(def, 'sort particles', true), mem: 0, shown: num(def, 'control point to only enable rendering if it is the camera', -1) < 0 && !flag(def, 'screen space effect') };
  let salt = 1; const s = () => (salt += 11), on = (o: POp) => num(o, 'operator end cap state', -1) !== 1;
  for (const o of def.initializers) { const f = INITS[o.fn]; if (f) p.inits.push(f(o, s(), () => sheet(mat))); }
  for (const o of def.forces) { const f = FORCES[o.fn]; if (f) p.forces.push({ act: f(o), gate: gateOf(o) }); }
  for (const o of def.constraints) { const f = LIMITERS[o.fn]; if (f) p.limits.push({ act: f(o), gate: gateOf(o) }); }
  for (const o of def.operators) { const f = OPS[o.fn]; if (f && on(o)) (/^set control point (positions|rotation|to impact)/.test(o.fn) ? p.points : p.ops).push({ act: f(o, s(), p), gate: gateOf(o) }); }
  for (const o of def.emitters) { const f = EMITS[o.fn]; if (f && on(o)) p.emits.push({ ...f(o, p), gate: gateOf(o) }); }
  if (p.shown) for (const o of def.renderers) {
    const kind = o.fn === 'render_animated_sprites' || o.fn === 'render_blobs' ? 'sprite' : o.fn === 'render_sprite_trail' ? 'trail' : o.fn === 'render_rope' ? 'rope' : null; if (!kind) continue; p.mats.add(mat);
    const tail = o.at.get('tail color and alpha scale factor');
    p.draws.push({ kind, ball: o.fn === 'render_blobs' ? (num(o, 'render_radius', 1.3) + num(o, 'cutoff_radius', 3.3)) / 2 : 0, fps: flag(o, 'use animation rate as fps'), rate: num(o, 'animation rate', 0.1), rate2: num(o, 'second sequence animation rate', 0), fit: flag(o, 'animation_fit_lifetime'), orient: num(o, 'orientation_type', -1), min: num(o, 'min length', 0), max: num(o, 'max length', 2000), fade: num(o, 'length fade in time', 0), tail: Array.isArray(tail) ? tail : [1, 1, 1, 1], fixed: flag(o, 'constrain radius to length', true), texel: num(o, 'texel_size', 4), cuts: clamp(Math.round(num(o, 'subdivision_count', 3)), 1, 12), scroll: num(o, 'texture_scroll_rate', 0), ...(num(o, 'visibility proxy input control point number', -1) >= 0 ? { thin: num(o, 'visibility alpha scale maximum', 1), wide: num(o, 'visibility radius scale maximum', 1) } : { thin: 1, wide: 1 }) });
  }
  p.walls = def.constraints.some((o) => o.fn === 'collision via traces');
  for (const kid of def.kids) { const q = planOf(kid.name, defs, sheet, [...above, k], size); if (q) p.kids.push({ plan: q, delay: kid.delay }); }
  return p;
}
const matsOf = (p: Plan, out = new Set<string>()): Set<string> => { for (const m of p.mats) out.add(m); for (const k of p.kids) matsOf(k.plan, out); return out; };

type Ray = (o: Vec3, d: Vec3) => number | null;
/** One effect in the map, or the one a browser shows. */
export class Root {
  cps: Points; sys: Sys | null = null; rnd: () => number; seed: number; rest = 0; rounds = 0; r = 128; far = 0; mid: Vec3 = [0, 0, 0]; late = 0; /** Where it was placed, before anything carries it. */ base: Mat | null = null;
  private wallsAt: { q: number; at: number; way: number }[] | null = null;
  constructor(readonly name: string, /** Shown by itself, so points nobody placed are made up. */ readonly demo: boolean, private ray: Ray | null = null) { this.seed = hash(name) & 0xffff; this.rnd = seeded(this.seed); this.cps = new Points(null, demo ? (i) => { const m = this.cps.own.get(0) ?? IDENT; return compose(m, translation([i * 128, 0, 0])); } : undefined); }
  /** The light where the effect stands, if it is known. */
  light(): Vec3 | null { const m = this.cps.get(0); return this.demo ? null : AIR.at([m[3], m[7], m[11]]); }
  hit(o: Vec3, d: Vec3) { return this.ray ? this.ray(o, d) : null; }
  walls() {
    if (this.wallsAt) return this.wallsAt; const m = this.cps.get(0), o: Vec3 = [m[3], m[7], m[11]]; this.wallsAt = [];
    for (let q = 0; q < 3; q++) for (const way of [-1, 1]) { const d: Vec3 = [0, 0, 0]; d[q] = way; const p = [...o] as Vec3; if (way < 0) p[q] += 1; const h = this.hit(p, d); if (h !== null) this.wallsAt.push({ q, at: p[q] + h * way, way: -way }); }
    return this.wallsAt;
  }
  floor() { return this.walls().find((w) => w.q === 2 && w.way > 0)?.at ?? null; }
  moved() { this.wallsAt = null; }
  restart(plan: Plan) { if (this.sys) this.sys.reset(); else this.sys = new Sys(plan, this, null); this.rest = 0; this.rnd = seeded(this.seed + this.rounds++ * 7919); this.wallsAt = null; }
  stop() { this.sys?.free(); this.sys = null; }
  /** Moves the effect on. True while there is something to see. */
  step(dt: number, budget: { left: number }): boolean {
    const s = this.sys!; if (this.rest > 0) { this.rest -= dt; if (this.rest <= 0) { this.restart(s.plan); } else return false; }
    s.step(dt, budget);
    if (s.again) { this.restart(s.plan); return true; }
    if (s.over) { this.rest = LIMITS.rest; }
    return true;
  }
}

// ---- Drawing. One card is 32 numbers, and the graphics card turns it to face the view.
const CARD = 32, KIND = { face: 0, upright: 1, ground: 2, normal: 3, trail: 4, rope: 5, strip: 6 };
const VERT = /* glsl */`precision highp float; precision highp int;
in vec3 position; in vec4 a0, a1, a2, a3, a4, a5, a6, a7;
uniform mat4 viewMatrix; uniform mat4 projectionMatrix; uniform vec3 cameraPosition; uniform vec4 uSize;
out vec4 vA; out vec4 vB; out vec4 vC; out float vMix; out vec3 vP;
void main() {
  vec2 c = position.xy; float kind = a1.z, r = a0.w; vec3 p = a0.xyz; vC = a6; vMix = a1.w; vB = vec4(0.0);
  vec2 q = vec2(c.x, -c.y) * 0.5 + 0.5; vA = vec4(mix(a2.xy, a2.zw, q), mix(a3.xy, a3.zw, q));
  if (kind < 3.5) {
    vB = vec4(mix(a4.xy, a4.zw, q), mix(a5.xy, a5.zw, q));
    float d = distance(cameraPosition, p); r = min(max(r, uSize.x * d), uSize.y * d); vC.a *= 1.0 - clamp((r / max(d, 0.001) - uSize.z) / max(uSize.w - uSize.z, 0.0001), 0.0, 1.0);
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    if (kind > 2.5) { vec3 n = normalize(a7.xyz + vec3(0.0, 0.0, 0.00001)); right = normalize(cross(abs(n.z) > 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0), n)); up = cross(n, right); }
    else if (kind > 1.5) { right = vec3(1.0, 0.0, 0.0); up = vec3(0.0, 1.0, 0.0); }
    else if (kind > 0.5) { up = vec3(0.0, 0.0, 1.0); right = normalize(cross(p - cameraPosition, up)); }
    float s = sin(a1.x), k = cos(a1.x); c = vec2(c.x * k - c.y * s, c.x * s + c.y * k);
    p += (right * c.x * cos(a1.y) + cross(right, up) * c.x * sin(a1.y) + up * c.y) * r;
  } else if (kind < 4.5) {
    float e = 0.5 - c.y * 0.5; p += a7.xyz * e; vec3 s = cross(a7.xyz, cameraPosition - p); p += s / max(length(s), 0.0001) * c.x * r; vC = mix(a6, a5, e);
  } else {
    float e = c.y * 0.5 + 0.5; p = mix(a0.xyz, a3.xyz, e); r = mix(a0.w, a3.w, e); vec3 t = mix(a4.xyz, a7.xyz, e), s = kind > 5.5 ? t : cross(t, cameraPosition - p); p += s / max(length(s), 0.0001) * c.x * r; vC = mix(a6, a5, e); vA = vec4(q.x, mix(a2.x, a2.y, e), 0.0, 0.0);
  }
  vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); if (vC.a <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
/** `uHow`: 0 see-through, 1 added, 2 both. The result already holds its own coverage, so one kind of blending does for all. */
const FRAG = /* glsl */`precision highp float; precision highp int; precision highp sampler2D;
in vec4 vA; in vec4 vB; in vec4 vC; in float vMix; in vec3 vP; layout(location = 0) out highp vec4 outColor;
uniform sampler2D map; uniform float uHow; uniform float uOver; uniform float uSelf; uniform float uCut; uniform float uTwo; uniform float uHdr; uniform vec3 cameraPosition; ${FOG_GLSL} uniform float uRoom; uniform vec3 uLo; uniform vec3 uHi;
void main() {
  if (uRoom > 0.5 && (any(lessThan(vP, uLo)) || any(greaterThan(vP, uHi)))) discard;
  vec4 t = texture(map, vA.xy); if (vMix > 0.0) t = mix(t, texture(map, vA.zw), vMix);
  if (uTwo > 0.5) t.rgb = max(texture(map, vB.xy).rgb, vec3(0.0));
  float a = t.a * vC.a; if (uCut > 0.0) { if (t.a < uCut) discard; a = vC.a; }
  vec3 l = pow(max(t.rgb * vC.rgb, 0.0), vec3(2.2)) * uOver; float cover = uHow > 0.5 && uHow < 1.5 ? 0.0 : a, gain = uHow > 1.5 ? a * (1.0 + uSelf) : a;
  if (uFogAt.w > 0.5) { float f = fogged(vP); l = mix(l, uFogCol * step(uHow, 0.5), f); }
  if (uHdr > 0.5) { outColor = vec4(l * gain, cover); return; }
  // On screen colors, light that is added covers a little of what is behind it, or a few faint sprites would already be white.
  vec3 c = uHow < 0.5 ? pow(min(l, 1.0), vec3(1.0 / 2.2)) * a : min(pow(l, vec3(1.0 / 2.2)) * min(gain, 1.0), 1.0);
  outColor = vec4(c, uHow < 0.5 ? cover : max(cover, max(c.r, max(c.g, c.b)) * 0.6));
}`;
/** Drops of gel: round, shiny and solid. */
const GEL = /* glsl */`precision highp float; precision highp int; precision highp sampler2D;
in vec4 vA; in vec4 vB; in vec4 vC; in float vMix; in vec3 vP; layout(location = 0) out highp vec4 outColor;
uniform sampler2D map; uniform mat4 viewMatrix; uniform vec3 cameraPosition; uniform float uHdr; ${FOG_GLSL} uniform float uRoom; uniform vec3 uLo; uniform vec3 uHi;
void main() {
  if (uRoom > 0.5 && (any(lessThan(vP, uLo)) || any(greaterThan(vP, uHi)))) discard;
  vec2 q = vA.xy * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard; mat3 m = transpose(mat3(viewMatrix)); vec3 n = normalize(m * vec3(q.x, -q.y, sqrt(1.0 - d))), way = normalize(cameraPosition - vP);
  vec3 c = pow(texture(map, vP.xz * 0.006 + n.xy * 0.1).rgb, vec3(2.2)) * (0.55 + 0.45 * n.z), h = normalize(way + vec3(0.0, 0.0, 1.0)); float s = max(0.0, dot(n, h));
  c = c * vC.rgb + vC.rgb * (pow(s, 40.0) * 0.35 + pow(s, 300.0) + 0.12 * pow(1.0 - max(0.0, dot(n, way)), 4.0));
  if (uFogAt.w > 0.5) c = mix(c, uFogCol, fogged(vP)); outColor = vec4(uHdr > 0.5 ? c : pow(c, vec3(1.0 / 2.2)), 1.0);
}`;
/** Heat haze and ripples: the picture behind, moved by the particle's relief. */
const WARP = /* glsl */`precision highp float; precision highp int; precision highp sampler2D;
#define texture2D texture
in vec4 vA; in vec4 vB; in vec4 vC; in float vMix; in vec3 vP; layout(location = 0) out highp vec4 outColor;
uniform sampler2D map; uniform vec4 uWarp; uniform vec3 uTintGlass; uniform float uRoom; uniform vec3 uLo; uniform vec3 uHi; ${BEHIND_GLSL}
void main() {
  if (uBehindAt.z < 1.0 || (uRoom > 0.5 && (any(lessThan(vP, uLo)) || any(greaterThan(vP, uHi))))) discard;
  vec4 b = texture(map, vA.xy); if (vMix > 0.0) b = mix(b, texture(map, vA.zw), vMix); float a = b.a * vC.a; if (a < 0.004) discard;
  vec4 q = behind((b.xy * 2.0 - 1.0) * uWarp.x * a, uWarp.y); outColor = vec4(q.rgb * uTintGlass, q.a) * min(1.0, a * 4.0);
}`;
const WHITE = (() => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; })();
function cardMaterial() {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: { map: { value: WHITE }, uHow: { value: 0 }, uOver: { value: 1 }, uSelf: { value: 0 }, uCut: { value: 0 }, uTwo: { value: 0 }, uSize: { value: new THREE.Vector4(0, 20, 10, 20) }, uHdr: HDR, ...FOG, ...SKYBOX } });
}
/** All particles of one material: one buffer, one draw. */
class Sheaf {
  mat = cardMaterial(); mesh: THREE.Mesh; data = new Float32Array(64 * CARD); n = 0; state: 'loading' | 'ok' | 'none' = 'loading'; sheet: Sheet | null = null; smooth = true; tall = 256; card = true; flat = false; two = false; sorts = true; ready: Promise<void>;
  private buf!: THREE.InstancedInterleavedBuffer;
  constructor(readonly name: string, lib: Library) { this.mesh = new THREE.Mesh(this.geo(), this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.matrixAutoUpdate = false; this.mesh.userData.noCast = true; this.mesh.layers.set(LAYER_3D); this.mesh.layers.enable(LAYER_GAME); this.ready = this.load(lib).catch((e) => { console.warn('Particle material failed', name, e); this.state = 'none'; }); }
  private geo() {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', CORNERS.clone()); g.setIndex(FACES.clone()); this.buf = new THREE.InstancedInterleavedBuffer(this.data, CARD); this.buf.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < 8; i++) g.setAttribute('a' + i, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)); g.instanceCount = 0; return g;
  }
  /** Makes room for more cards and says where they start. */
  room(more: number) { const need = (this.n + more) * CARD; if (need > this.data.length) { const d = new Float32Array(Math.max(need, this.data.length * 2)); d.set(this.data); this.data = d; this.mesh.geometry.dispose(); this.mesh.geometry = this.geo(); } return this.n * CARD; }
  flush() { this.mesh.visible = this.n > 0; const g = this.mesh.geometry as THREE.InstancedBufferGeometry; g.instanceCount = this.n; if (this.n) { this.buf.clearUpdateRanges(); this.buf.addUpdateRange(0, this.n * CARD); this.buf.needsUpdate = true; } }
  free() { this.mesh.geometry.dispose(); this.mat.dispose(); }
  private async load(lib: Library) {
    const m = lib.material(this.name); await m.ready; const v = m.vmt; let u = this.mat.uniforms;
    if (!v || m.state !== 'ok' || /water/.test(v.shader)) { this.state = 'none'; return; }
    const at = new Map<string, string>(), eat = async (text: string, depth: number) => { const b = parseKV(text).find((k) => k.kids); for (const k of b?.kids ?? []) if (k.value !== undefined) { const key = k.key.toLowerCase(), q = key.lastIndexOf('?'); if (q < 0 ? !at.has(key) : meant(key.slice(0, q))) at.set(key.slice(q + 1), k.value); } else if (k.kids && /^(insert|replace)$/i.test(k.key)) for (const q of k.kids) if (q.value !== undefined) at.set(q.key.toLowerCase(), q.value); const inc = b?.key.toLowerCase() === 'patch' && depth < 4 ? at.get('include') : undefined; if (inc) { at.delete('include'); const t = await window.api.read('materials/' + matKey(inc) + '.vmt'); if (t) await eat(new TextDecoder('latin1').decode(t), depth + 1); } };
    const src = await window.api.read('materials/' + this.name + '.vmt'); if (src) await eat(new TextDecoder('latin1').decode(src), 0);
    const n = (k: string, d: number) => { const x = parseFloat(at.get(k) ?? ''); return Number.isFinite(x) ? x : d; };
    this.card = v.shader.startsWith('spritecard');
    if (v.base) { u.map.value = m.normal.uniforms.map.value; const f = await window.api.read('materials/' + v.base + '.vtf'); if (f) this.sheet = readSheet(f); this.tall = m.height; }
    if (v.shader.includes('paintblob')) {
      const x = this.mat; this.mat = this.mesh.material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: GEL, side: THREE.DoubleSide, uniforms: x.uniforms }); x.dispose(); u.map.value = m.normal.uniforms.map.value; this.sheet = null; this.sorts = false; this.state = 'ok'; return;
    }
    if (v.bend) {
      const x = this.mat; this.mat = this.mesh.material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: WARP, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { ...x.uniforms, ...BEHIND, uWarp: { value: new THREE.Vector4(v.bend.amount, v.bend.soft, 0, 0) }, uTintGlass: { value: new THREE.Vector3(...v.bend.tint) } } }); x.dispose(); u = this.mat.uniforms; this.mat.userData.bends = true;
      u.map.value = m.normal.uniforms.uBumpTex.value;
    }
    const added = !v.bend && v.additive || v.shader === 'sprite', self = n('$addself', 0);
    u.uHow.value = added ? 1 : self > 0 ? 2 : 0; u.uSelf.value = self; u.uOver.value = n('$overbrightfactor', 1) || 1; u.uCut.value = v.alphatest ? n('$alphatestreference', 0.5) || 0.5 : 0; this.two = n('$dualsequence', 0) > 0; u.uTwo.value = this.two ? 1 : 0;
    if (n('$mod2x', 0)) { u.uHow.value = 0; u.uOver.value = 1; }
    u.uSize.value.set(n('$minsize', 0), n('$maxsize', 20), n('$startfadesize', 10), n('$endfadesize', 20)); this.smooth = n('$blendframes', 1) > 0; this.flat = n('$orientation', 0) === 3; this.sorts = !added;
    if (n('$ignorez', 0)) this.mat.depthTest = false;
    this.mesh.renderOrder = added ? 8 : 6; this.state = 'ok';
  }
}
const CORNERS = new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3), FACES = new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 1, 3, 2]), 1);

/** Where in the picture a particle's frame is. Writes the frame and the next one, and returns how far it is between them. */
function frame(b: Sheaf, seq: number, turns: number, d: Float32Array, at: number, next: number): number {
  const q = b.sheet && (b.sheet.seqs.get(seq) ?? b.sheet.seqs.get(0) ?? b.sheet.seqs.values().next().value);
  if (!q) { d[at] = d[at + 1] = 0; d[at + 2] = d[at + 3] = 1; return 0; }
  const n = q.ends.length; let f = 0, mix = 0;
  if (n > 1) { const t = (q.clamp ? clamp(turns, 0, 0.99999) : turns - Math.floor(turns)) * q.total; while (f < n - 1 && t >= q.ends[f]) f++; const from = f ? q.ends[f - 1] : 0; mix = (t - from) / (q.ends[f] - from); }
  for (let k = 0; k < 4; k++) d[at + k] = q.rects[f * 4 + k];
  if (next < 0 || n < 2 || !b.smooth) return 0;
  const g = f + 1 < n ? f + 1 : q.clamp ? f : 0; for (let k = 0; k < 4; k++) d[next + k] = q.rects[g * 4 + k];
  return mix;
}
let KEYS = new Float64Array(1024);
function fill(s: Sys, w: Draw, b: Sheaf, cam: Vec3) {
  const c = s.plan.cap, a = s.a, n = s.n; if (!n || b.state !== 'ok') return;
  const dt = s.was;
  if (w.kind === 'rope') { if (n > 1) rope(s, w, b); return; }
  let o = b.room(n); const d = b.data; let sort = b.sorts && s.plan.sorted && n > 1;
  if (sort) { if (KEYS.length < n) KEYS = new Float64Array(n * 2); for (let i = 0; i < n; i++) KEYS[i] = -Math.min(1e9, Math.round(((a[i] - cam[0]) ** 2 + (a[c + i] - cam[1]) ** 2 + (a[2 * c + i] - cam[2]) ** 2) * 16)) * 4096 + i; KEYS.subarray(0, n).sort(); }
  const kind = w.kind === 'trail' ? KIND.trail : w.orient === 1 ? KIND.upright : w.orient === 2 ? KIND.ground : w.orient === 3 || (b.flat && w.orient < 0) ? KIND.normal : KIND.face;
  for (let j = 0; j < n; j++) {
    const i = sort ? ((KEYS[j] % 4096) + 4096) % 4096 : j, al = a[A * c + i] * a[A2 * c + i] * w.thin, r = w.ball || a[RAD * c + i] * w.wide; if (al <= 0.002 || r <= 0) continue;
    const age = s.time - a[CT * c + i], seq = a[SEQ * c + i];
    d[o] = a[i]; d[o + 1] = a[c + i]; d[o + 2] = a[2 * c + i]; d[o + 3] = r;
    d[o + 4] = a[ROT * c + i]; d[o + 5] = a[YAW * c + i]; d[o + 6] = kind;
    let turns = w.fit ? age / Math.max(1e-6, a[LIFE * c + i]) : age * w.rate; if (w.fps && !w.fit) turns /= b.sheet?.seqs.get(seq)?.total ?? 1;
    d[o + 7] = frame(b, seq, turns, d, o + 8, o + 12);
    if (b.two && kind < KIND.trail) frame(b, a[SEQ1 * c + i], age * (w.rate2 || w.rate), d, o + 16, -1);
    d[o + 24] = a[R * c + i]; d[o + 25] = a[(R + 1) * c + i]; d[o + 26] = a[(R + 2) * c + i]; d[o + 27] = al;
    if (kind === KIND.normal) { d[o + 28] = a[NX * c + i]; d[o + 29] = a[(NX + 1) * c + i]; d[o + 30] = a[(NX + 2) * c + i]; }
    else if (kind === KIND.trail) {
      const x = a[PX * c + i] - a[i], y = a[(PX + 1) * c + i] - a[c + i], z = a[(PX + 2) * c + i] - a[2 * c + i], l = Math.hypot(x, y, z); if (l < 1e-5) continue;
      const long = clamp(l / dt * a[TRAIL * c + i] * (w.fade > 0 ? Math.min(1, age / w.fade) : 1), w.min, w.max), k = long / l; if (long <= 0) continue;
      d[o + 28] = x * k; d[o + 29] = y * k; d[o + 30] = z * k; if (w.fixed && r > long) d[o + 3] = long;
      for (let q = 0; q < 4; q++) d[o + 20 + q] = d[o + 24 + q] * (w.tail[q] ?? 1);
    }
    o += CARD; b.n++;
  }
}
/** Strings particles together with a smooth curve through them. */
function rope(s: Sys, w: Draw, b: Sheaf) {
  const c = s.plan.cap, a = s.a, n = s.n, m = w.cuts, total = (n - 1) * m; let o = b.room(total); const d = b.data, scale = b.card ? w.texel : 1 / Math.max(1e-3, b.tall * (w.texel || 4));
  let v = (s.time * w.scroll * (b.card ? 1 : scale)) % 1, far = 0; const p = [0, 0, 0], t = [0, 0, 0], q = [0, 0, 0], u = [0, 0, 0];
  const at = (i: number, x: number, out: number[], way: number[]) => { const h = i ? i - 1 : 0, j = i + 1, k = Math.min(n - 1, i + 2); for (let e = 0; e < 3; e++) { const A0 = a[e * c + h], B = a[e * c + i], C = a[e * c + j], D = a[e * c + k], g = C - A0, l = 2 * A0 - 5 * B + 4 * C - D, r = 3 * B - A0 - 3 * C + D; out[e] = B + 0.5 * x * (g + x * (l + x * r)); way[e] = 0.5 * (g + x * (2 * l + 3 * x * r)); } };
  const side = (i: number, w0: number[]) => { const x = a[NX * c + i], y = a[(NX + 1) * c + i], z = a[(NX + 2) * c + i], [e, f, g] = w0; w0[0] = f * z - g * y; w0[1] = g * x - e * z; w0[2] = e * y - f * x; };
  const paint = (i: number, x: number, e: number) => { for (let k = 0; k < 3; k++) d[e + k] = lerp(a[(R + k) * c + i], a[(R + k) * c + i + 1], x); d[e + 3] = lerp(a[A * c + i] * a[A2 * c + i], a[A * c + i + 1] * a[A2 * c + i + 1], x); };
  at(0, 0, p, t); if (b.flat) side(0, t);
  for (let i = 0; i < n - 1; i++) for (let k = 1; k <= m; k++) {
    const x0 = (k - 1) / m, x1 = k / m; at(i, x1, q, u); if (b.flat) side(i, u);
    const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = lerp(a[RAD * c + i], a[RAD * c + i + 1], x0); d[o + 4] = d[o + 5] = d[o + 7] = 0; d[o + 6] = b.flat ? KIND.strip : KIND.rope;
    d[o + 8] = v + far * scale; far += l; d[o + 9] = v + far * scale; d[o + 12] = q[0]; d[o + 13] = q[1]; d[o + 14] = q[2]; d[o + 15] = lerp(a[RAD * c + i], a[RAD * c + i + 1], x1);
    for (let e = 0; e < 3; e++) { d[o + 16 + e] = t[e]; d[o + 28 + e] = u[e]; p[e] = q[e]; t[e] = u[e]; } paint(i, x0, o + 24); paint(i, x1, o + 20); o += CARD; b.n++;
  }
}

/** The game's effects, read once and shared by everything that plays them. */
const LISTS = new WeakMap<object, Promise<Effects>>();
export function effectsOf(lib: Library): Promise<Effects> {
  const key = lib.game ?? lib, hit = LISTS.get(key); if (hit) return hit;
  const p = (async () => {
    const list = await window.api.read('particles/particles_manifest.txt'), first = list ? readManifest(new TextDecoder('latin1').decode(list)) : [], more = ((lib as Library & { particles?: string[] }).particles ?? []).map((f) => 'particles/' + f.replace(/\\/g, '/').toLowerCase().replace(/^particles\//, '').replace(/\.pcf$/, '') + '.pcf');
    // Files for old graphics cards and unused leftovers repeat effects of the real ones, so they come last.
    const old = (f: string) => /_(dx80|unused)\.pcf$/.test(f); return indexEffects([...new Set([...first, ...more.filter((f) => !old(f)), ...more.filter(old)])], (f) => window.api.read(f));
  })();
  LISTS.set(key, p); p.catch(() => LISTS.delete(key)); return p;
}

interface Want { key: string; name: string; cps: [number, Mat][] }
export interface SyncOptions { /** The open map's path, for effects inside instances. */ map?: string | null; /** Where a drag has moved the selection. */ drag?: Mat | null; /** What the drag moves, when that is more than the selection. */ moving?: ReadonlySet<number>; /** Anything that changes when the map does. While it stays the same, a call costs nothing. */ stamp?: string }
/** Plays the map's info_particle_system effects in the 3D view. */
export class Particles {
  readonly root = new THREE.Group(); /** Called when effects or their pictures finished loading, so the view can be drawn again. */ onReady: () => void = () => {};
  /** What the last frame cost, for tests. */
  readonly stats = { ms: 0, alive: 0, cards: 0, playing: 0 };
  private fx: Effects | null = null; private loading: Promise<void> | null = null; private sheaves = new Map<string, Sheaf>(); private plans = new Map<string, Plan | null>(); private roots = new Map<string, Root>(); private demo: Root | null = null;
  /** How many materials the playing effects have. */
  get kinds() { let n = 0; for (const s of this.sheaves.values()) if (s.state === 'ok') n++; return n; }
  private stamp: unknown[] = []; private last = -1; private turn = 0; private views: THREE.Frustum[] = []; private seen = 0; private eye: THREE.Mesh; private inside = new WeakMap<MapData, Want[]>(); private era = 0;
  constructor(private lib: Library) {
    this.root.matrixAutoUpdate = false;
    // Never draws anything: it only tells which way each view looks, so effects out of sight can rest. It also gets the shader built early.
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', CORNERS.clone()); g.setIndex(FACES.clone()); g.instanceCount = 0;
    this.eye = new THREE.Mesh(g, cardMaterial()); this.eye.frustumCulled = false; this.eye.userData.noCast = true; this.eye.layers.set(LAYER_3D); this.eye.layers.enable(LAYER_GAME); this.root.add(this.eye);
    this.eye.onBeforeRender = (_gl, _s, cam) => { if (this.seen < 0 || this.views.length > 8) { this.views = []; this.seen = 0; } this.views.push(new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))); };
  }
  /** Another game was opened. */
  forget() { this.era++; this.fx = this.base = null; this.loading = null; this.stamp = []; this.last = -1; for (const r of this.roots.values()) r.stop(); this.demo?.stop(); this.demo = null; this.roots.clear(); this.plans.clear(); this.inside = new WeakMap(); for (const s of this.sheaves.values()) { this.root.remove(s.mesh); s.free(); } this.sheaves.clear(); LISTS.delete(this.lib.game ?? this.lib); }
  private ours: PSystem[] = []; private base: Effects | null = null;
  /** Plays effects that are being edited in place of the game's own. */
  use(l: PSystem[]) { this.ours = l; if (this.base) this.join(); }
  private join() { const b = this.base!; this.fx = this.ours.length ? { ...b, systems: new Map([...b.systems, ...this.ours.map((s): [string, PSystem] => [s.name.toLowerCase(), s])]) } : b; this.plans.clear(); this.stamp = []; }
  private load() {
    const era = this.era;
    return this.loading ??= effectsOf(this.lib).then((e) => { if (era !== this.era) return; this.base = e; this.join(); for (const b of e.bad) console.warn('Particle file skipped', b.file, b.why); this.stamp = []; this.onReady(); }).catch((e) => { console.warn('Particles were not read', e); });
  }
  /** Names of every effect the game can play by name. Empty until they are read; `onReady` tells when. */
  list(): string[] { void this.load(); const f = this.fx; return f ? [...f.systems.values()].filter((s) => s.at.get('preventnamebasedlookup') !== true && /^[\x20-\x7e]+$/.test(s.name)).map((s) => s.name).sort((a, b) => a.localeCompare(b)) : []; }
  /** Plays one effect by itself, for a browser. Null ends it. */
  show(name: string | null, at: Vec3 = [0, 0, 0]) { this.demo?.stop(); this.demo = null; if (!name) return; void this.load(); this.demo = new Root(name, true, (o, d) => (d[2] < -0.9 ? Math.max(0, o[2] - at[2] + 64) : null)); this.demo.cps.own.set(0, translation(at)); }

  /** How far the effect shown by itself reaches, once it plays. */
  reach() { return this.demo?.sys && this.demo.sys.count() ? this.demo.r : 0; }
  /** The effect shown by itself draws nothing, or the game has no such effect. */
  get idle() { return !!this.fx && !!this.demo && this.plan(this.demo.name) === null; }
  /** Ends everything this one made. What was read from the game stays for the others. */
  free() { this.era++; for (const r of this.roots.values()) r.stop(); this.demo?.stop(); this.demo = null; for (const s of this.sheaves.values()) s.free(); this.sheaves.clear(); this.eye.geometry.dispose(); (this.eye.material as THREE.Material).dispose(); }
  /** Reads the map's effects again. `visible` says which objects are not hidden. */
  sync(doc: Doc, visible: (uid: number) => boolean, o: SyncOptions = {}) {
    const stamp = [o.stamp, doc, doc.selection, this.fx, o.drag?.join()]; if (o.stamp !== undefined && stamp.every((x, i) => x === this.stamp[i])) return; this.stamp = stamp;
    const leaves = o.drag ? o.moving ?? doc.leaves() : null, want = new Map<string, Want>(), move = (e: Entity, m: Mat) => (o.drag && leaves!.has(e.uid) ? compose(o.drag, m) : m), find = (n: string) => { const t = doc.named(n)[0]; return t && ((doc.shown(t.uid) as Entity | undefined) ?? t); };
    for (const x of doc.objects.values()) {
      if (x.kind !== 'entity') continue; const c = classOf(x), inst = c === 'func_instance'; if (!inst && c !== 'info_particle_system') continue;
      const e = doc.shown(x.uid) as Entity | undefined; if (!e || !visible(x.uid)) continue;
      if (inst) { const m = move(e, placeOf(e)), sel = doc.selection.has(x.uid); this.take(this.lib.instanceOf(o.map ?? null, e), m, x.uid + '', sel, want, 0, o.map ?? null); }
      else if (starts(e) || doc.selection.has(x.uid)) want.set(x.uid + '', wantOf(e, x.uid + '', find, move));
    }
    for (const [k, r] of this.roots) { const w = want.get(k); if (!w || w.name !== r.name) { r.stop(); this.roots.delete(k); } }
    if (!want.size) return; void this.load();
    // Where walls are is only looked up when an effect starts, so this reads the map as it is then.
    const ray: Ray = (p, d) => { let best = Infinity; for (const x of doc.objects.values()) { if (x.kind !== 'solid' || !solidWall(x)) continue; const h = raySolid(p, d, x); if (h && h.t > 0 && h.t < best) best = h.t; } return best < 8192 ? best : null; };
    for (const w of want.values()) {
      let r = this.roots.get(w.key); if (!r) { r = new Root(w.name, false, ray); r.seed = (r.seed + hash(w.key)) & 0xffff; this.roots.set(w.key, r); }
      const old = r.cps.own.get(0); if (old && old.some((v, i) => v !== w.cps[0][1][i])) r.moved();
      r.cps.own.clear(); for (const [i, m] of w.cps) r.cps.own.set(i, m); r.base = w.cps[0]?.[1] ?? null;
    }
  }
  /** Moves effects that are attached to something along with it. */
  carry(rides: (uid: number) => boolean, ride: (uid: number) => Mat | null) { for (const [k, r] of this.roots) { const u = Number(k); if (!r.base || !rides(u)) continue; const m = ride(u); r.cps.own.set(0, m ? compose(m, r.base) : r.base); } }
  private take(data: MapData | null | undefined, m: Mat, key: string, sel: boolean, out: Map<string, Want>, depth: number, map: string | null) {
    if (!data || depth > 6) return; let l = this.inside.get(data);
    if (!l) { const ents = data.objects.filter((o): o is Entity => o.kind === 'entity' && o.ed.shown), names = new Map(ents.map((e) => [(keyOf(e, 'targetname') ?? '').toLowerCase(), e])); l = ents.filter((e) => classOf(e) === 'info_particle_system').map((e) => ({ ...wantOf(e, '/' + e.uid, (n) => names.get(n.toLowerCase())), key: (starts(e) ? '' : '?') + '/' + e.uid })); this.inside.set(data, l); }
    for (const w of l) if (sel || w.key[0] !== '?') out.set(key + w.key, { ...w, key: key + w.key, cps: w.cps.map(([i, x]) => [i, compose(m, x)]) });
    for (const o of data.objects) if (o.kind === 'entity' && o.ed.shown && classOf(o) === 'func_instance') this.take(this.lib.instanceOf(map, o), compose(m, placeOf(o)), key + '/' + o.uid, sel, out, depth + 1, map);
  }

  private sheaf(name: string) { let s = this.sheaves.get(name); if (!s) { this.sheaves.set(name, s = new Sheaf(name, this.lib)); this.root.add(s.mesh); void s.ready.then(() => this.onReady()); } return s; }
  private plan(name: string) { const k = name.toLowerCase(); let p = this.plans.get(k); if (p === undefined) { p = planOf(k, this.fx!.systems, (m) => this.sheaves.get(m)?.sheet ?? null); this.plans.set(k, p); if (p) for (const m of matsOf(p)) this.sheaf(m); } return p; }
  /** Moves everything on to a moment in seconds. True while something on screen moves. */
  tick(seconds: number, camera: Vec3): boolean {
    const t0 = performance.now(), dt = this.last < 0 ? 0 : clamp(seconds - this.last, 0, 0.1); this.last = seconds; this.seen = -1;
    const had = this.stats.cards > 0; this.stats.playing = 0; this.stats.alive = 0;
    if (!this.fx || (!this.roots.size && !this.demo)) { if (had) this.clear(); this.stats.cards = 0; return had; }
    if (dt <= 0) return had;
    const all = this.demo ? [...this.roots.values(), this.demo] : [...this.roots.values()], on: Root[] = []; let alive = 0, moving = false;
    for (const r of all) {
      const plan = this.plan(r.name); if (!plan) continue;
      if (!r.sys) { if (![...matsOf(plan)].every((m) => this.sheaves.get(m)!.state !== 'loading')) continue; r.restart(plan); const m = r.cps.get(0); r.mid = [m[3], m[7], m[11]]; r.r = 128; }
      const m = r.cps.get(0); BALL.center.set(m[3], m[7], m[11]); BALL.radius = r.r + Math.hypot(r.mid[0] - m[3], r.mid[1] - m[7], r.mid[2] - m[11]); r.far = Math.hypot(m[3] - camera[0], m[7] - camera[1], m[11] - camera[2]);
      alive += r.sys!.count(); if (r.far > plan.far || (this.views.length && !this.views.some((v) => v.intersectsSphere(BALL)))) continue; on.push(r);
    }
    // When there is too much to do, some effects wait for the next frame and then catch up.
    const budget = { left: LIMITS.alive - alive }, n = on.length; let i = 0;
    for (; i < n; i++) { const r = on[(this.turn + i) % n]; r.late = Math.min(0.1, r.late + dt); if (performance.now() - t0 > LIMITS.ms * 0.6 && i) continue; if (r.step(r.late, budget)) moving = true; r.late = 0; r.r = reach(r); }
    this.turn = n ? (this.turn + 1) % n : 0;
    on.sort((a, b) => b.far - a.far); for (const s of this.sheaves.values()) s.n = 0;
    let cards = 0; const put = (s: Sys) => { if (s.plan.draws.length) { const b = this.sheaves.get(matKey(s.plan.def.material)); if (b) for (const w of s.plan.draws) fill(s, w, b, camera); } this.stats.alive += s.n; for (const k of s.kids) put(k); };
    for (const r of on) if (r.sys) put(r.sys);
    for (const s of this.sheaves.values()) { s.flush(); cards += s.n; }
    this.stats.cards = cards; this.stats.playing = n; this.stats.ms = performance.now() - t0;
    return cards > 0 || had || moving;
  }
  private clear() { for (const s of this.sheaves.values()) { s.n = 0; s.flush(); } }
}
const BALL = new THREE.Sphere();
/** Asks how light it is somewhere. Set by the editor. */
export const AIR: { at: (p: Vec3) => Vec3 | null } = { at: () => null };
const placeOf = (e: Entity) => compose(translation(originOf(e)), anglesToMat(anglesOf(e)));
const starts = (e: Entity) => (parseFloat(keyOf(e, 'start_active') ?? '0') || 0) !== 0;
/** Editor-only brushes do not stop particles. */
const solidWall = (s: Solid) => s.sides.some((x) => !/^tools[\\/]tools(trigger|clip|playerclip|npcclip|grenadeclip|hint|skip|skybox|areaportal|occluder|fog|invisible)/i.test(x.material)) && geoOf(s).valid;
function wantOf(e: Entity, key: string, find: (n: string) => Entity | undefined, move: (e: Entity, m: Mat) => Mat = (_e, m) => m): Want {
  const cps: [number, Mat][] = [[0, move(e, placeOf(e))]];
  for (const [k, v] of e.keys) { const n = /^cpoint(\d+)$/i.exec(k); if (!n || !v || Number(n[1]) < 1 || Number(n[1]) > 63) continue; const t = find(v); if (t) cps.push([Number(n[1]), move(t, placeOf(t))]); }
  return { key, name: keyOf(e, 'effect_name') ?? '', cps };
}
/** How far an effect's particles got from its middle. */
function reach(r: Root) { const m = r.cps.get(0); let far = 64; const go = (s: Sys) => { const c = s.plan.cap; for (let i = 0; i < s.n; i++) { const d = Math.abs(s.a[i] - m[3]) + Math.abs(s.a[c + i] - m[7]) + Math.abs(s.a[2 * c + i] - m[11]) + s.a[RAD * c + i]; if (d > far) far = d; } for (const k of s.kids) go(k); }; if (r.sys) go(r.sys); r.mid = [m[3], m[7], m[11]]; return far; }
