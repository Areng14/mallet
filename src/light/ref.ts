import { add, dot, len, mul, norm, sub, type Vec3 } from '../core/math';
import { through } from './beam';
import type { Bvh } from './bvh';
import { EMIT, type Light } from './lights';
import type { Extras } from './options';
import { bumpNormals, type FaceFrame, luxelAt, luxelPos, normalAt } from './luxels';
import { KIND, type LightScene, samplesOf } from './scene';

/** Evenly spread directions over the whole sphere. */
export const sphere = (n: number): Vec3[] => Array.from({ length: n }, (_, i) => { const z = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - z * z), a = i * 2.399963229728653; return [r * Math.cos(a), r * Math.sin(a), z]; });

// A slow, plain version of vrad's direct light, used to pin the formulas down against real output. See SPEC.md.

/** Strength of a point or spot light at a distance, before angles. */
export function falloff(l: Light, d: number): number {
  const x = Math.min(l.cap, Math.max(1, d));
  let f = 1 / (l.constant + l.linear * x + l.quadratic * x * x);
  if (l.fadeEnd > l.fadeStart) { const t = Math.min(1, Math.max(0, (d - l.fadeStart) / (l.fadeEnd - l.fadeStart))), k = 1 - t; f *= k * k * k * (k * (k * 6 - 15) + 10); }
  return f;
}
/** Whether a lamp adds too little to matter to anything this far away. Only asked for with an option. */
export const faint = (l: Light, far: number, X: Extras) => { const least = l.style ? X.cullStyled ?? X.cull : X.cull; return !!least && Math.max(...l.color) * (l.type === EMIT.surface ? 1 / Math.max(1, far * far) : falloff(l, Math.max(1, far))) < least; };
/** Spotlight cone: full inside `stopdot`, none outside `stopdot2`, and scaled by the cosine throughout. */
export function cone(l: Light, c: number): number {
  if (c <= l.stopdot2) return 0;
  if (c > l.stopdot) return c;
  const t = (c - l.stopdot2) / (l.stopdot - l.stopdot2);
  return c * (l.exponent && l.exponent !== 1 ? Math.pow(t, l.exponent) : t);
}

/** Community Edition's cosine for flat light. Bump sets, and all of Portal 2, use the plain cosine. */
export const soften = (c: number) => c <= 0 ? 0 : (c + c * c) / 2;

/** Direct light just above a point (vrad measures one unit off the face) for each of `normals`, split by light style. */
export function direct(s: LightScene, bvh: Bvh, at: Vec3, face: FaceFrame, normals: Vec3[], sky: Vec3[] = []): Map<number, Vec3[]> {
  const plain = (c: number) => Math.max(0, c), cos = s.strata ? soften : plain, out = new Map<number, Vec3[]>(), p: Vec3 = [at[0] + face.normal[0], at[1] + face.normal[1], at[2] + face.normal[2]];
  const put = (l: Light, k: number[], hue: Vec3 = [1, 1, 1]) => { let o = out.get(l.style); if (!o) out.set(l.style, o = normals.map(() => [0, 0, 0] as Vec3)); k.forEach((v, i) => { for (let c = 0; c < 3; c++) o![i][c] += l.color[c] * hue[c] * v; }); };
  for (const l of s.lights) {
    if (l.type === EMIT.sun) {
      const d = mul(l.dir, -1), k = normals.map((n, i) => (i ? plain : cos)(dot(n, d)));
      if (k[0] <= 0) continue;
      // A wide sun is the same light seen through many directions, a point on a small sphere each. The angle to the surface stays that of the middle.
      let seen = 0;
      const n = l.spread ? sky.length : 1;
      for (let i = 0; i < n; i++) { const e = l.spread ? norm(add(d, mul(sky[i], l.spread))) : d, h = bvh.hit(...p, ...e, 1e6); if (h >= 0 && s.occluders.kind[h] === KIND.sky) seen++; }
      if (seen) put(l, k.map((x) => x * seen / n));
    } else if (l.type === EMIT.sky) {
      // Bump sets are scaled up for the part of their own half-space that lies behind the surface.
      let sum = 0, all = 0;
      const got = normals.map(() => 0), front = normals.map(() => 0);
      for (const d of sky) {
        const k = normals.map((n) => cos(dot(n, d)));
        if (k[0] <= 1e-6) continue;
        sum += k[0]; all++;
        k.forEach((v, i) => { if (v > 0) front[i]++; });
        const h = bvh.hit(...p, ...d, 1e6);
        if (h >= 0 && s.occluders.kind[h] === KIND.sky) k.forEach((v, i) => { got[i] += v; });
      }
      if (all) put(l, got.map((v, i) => front[i] ? v / sum * all / front[i] : 0));
    } else {
      const v = sub(l.origin, p), d = len(v), n = norm(v), k = normals.map((q, i) => (i ? plain : cos)(dot(q, n)));
      if (k[0] <= 0) continue;
      const f = l.type === EMIT.surface ? Math.max(0, -dot(n, l.dir)) / Math.max(1, d * d) : falloff(l, d) * (l.type === EMIT.spot ? l.beam ? Math.max(0, -dot(n, l.dir)) : cone(l, -dot(n, l.dir)) : 1), shown = l.beam && s.picture?.(l.beam.tex);
      if (!f) continue;
      // A glowing face must not shade itself.
      if (bvh.hit(...p, ...n, l.type === EMIT.surface ? d - 1 : d, (t) => s.occluders.kind[t] !== KIND.sky) >= 0) continue;
      put(l, k.map((x) => x * f), shown ? through(l, shown, p) : undefined);
    }
  }
  return out;
}

/** How closed in a place is, from 0 to 1, as the card works it out for `-ao`: near things count for more, and the sky for nothing. */
export function closed(s: LightScene, bvh: Bvh, at: Vec3, n: Vec3, radius: number, rays = 1024): number {
  const u = norm(Math.abs(n[2]) > 0.7 ? [0, n[2], -n[1]] : [n[1], -n[0], 0]), v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]], p = add(at, n), P = s.occluders.pos; let sum = 0;
  for (let i = 0; i < rays; i++) {
    const c = Math.sqrt((i + 0.5) / rays), r = Math.sqrt(1 - c * c), a = i * 2.399963229728653, d = [0, 1, 2].map((k) => u[k] * r * Math.cos(a) + v[k] * r * Math.sin(a) + n[k] * c) as Vec3, t = bvh.hit(...p, ...d, radius);
    if (t < 0 || s.occluders.kind[t] === KIND.sky) continue;
    const q = (k: number): Vec3 => [P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2]], e = sub(q(1), q(0)), f = sub(q(2), q(0)), m: Vec3 = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    sum += 1 - dot(sub(q(0), p), m) / dot(d, m) / radius;
  }
  return sum / rays;
}

/** Spreads a face's samples over its luxels the way vrad does: by overlap and closeness. `from` may include samples of neighbours. */
export function toLuxels(f: FaceFrame, from: { s: number; t: number; box: number[]; light: number[] }[], channels: number): Float32Array {
  const out = new Float32Array(f.w * f.h * channels), sum = new Float32Array(f.w * f.h);
  for (const x of from) for (let t = Math.max(0, Math.floor(x.box[1])); t <= Math.min(f.h - 1, Math.ceil(x.box[3])); t++) for (let s = Math.max(0, Math.floor(x.box[0])); s <= Math.min(f.w - 1, Math.ceil(x.box[2])); s++) {
    const a = Math.max(0, Math.min(x.box[2] - s, 1) - Math.max(x.box[0] - s, -1)) * Math.max(0, Math.min(x.box[3] - t, 1) - Math.max(x.box[1] - t, -1));
    if (a <= 1e-3) continue;
    const w = a / Math.max(0.1, Math.abs(x.s - s), Math.abs(x.t - t)), k = t * f.w + s;
    sum[k] += w;
    for (let c = 0; c < channels; c++) out[k * channels + c] += w * x.light[c];
  }
  for (let k = 0; k < sum.length; k++) if (sum[k] > 0) for (let c = 0; c < channels; c++) out[k * channels + c] /= sum[k];
  return out;
}
type Lit = ReturnType<typeof samplesOf>[number] & { light: number[] };
/** vrad's extra pass: samples that differ from a neighbour are measured again on a 4x4 grid (2x2 for the sky), up to four times over. */
function refine(s: LightScene, bvh: Bvh, f: FaceFrame, style: number, sky: Vec3[], list: Lit[], extra: boolean) {
  const sets = f.bump ? 4 : 1, grid = new Float32Array(f.w * f.h * sets), sun = { ...s, lights: s.lights.filter((l) => l.type !== EMIT.sky && l.style === style) }, amb = { ...s, lights: s.lights.filter((l) => l.type === EMIT.sky && l.style === style) };
  const near = (p: Vec3, n: Vec3, scene: LightScene) => scene.lights.length ? direct(scene, bvh, p, f, f.bump ? [n, ...bumpNormals(f, n)] : [n], sky).get(style)?.flat() : undefined;
  const cell = (x: Lit) => x.row * f.w + x.col;
  const mark = (x: Lit) => { for (let q = 0; q < sets; q++) grid[cell(x) + q * f.w * f.h] = Math.pow((x.light[q * 3] + x.light[q * 3 + 1] + x.light[q * 3 + 2]) / 256, 1 / 2.2); };
  for (const x of list) { const p = near(x.pos, x.normal, sun), q = near(x.pos, x.normal, amb); x.light = Array.from({ length: sets * 3 }, (_, i) => (p?.[i] ?? 0) + (q?.[i] ?? 0)); mark(x); }
  if (!extra) return;
  const seen = new Set<Lit>();
  const many = (x: Lit, n: number, scene: LightScene) => {
    const sum = new Array<number>(sets * 3).fill(0); let k = 0;
    for (let a = 0; a < n; a++) for (let c = 0; c < n; c++) {
      const u = x.s + (a - (n - 1) / 2) / n, v = x.t + (c - (n - 1) / 2) / n;
      if (!inside(x.poly, u, v)) continue;
      const p = luxelPos(f, u, v); k++;
      near(p, normalAt(f, p), scene)?.forEach((y, i) => { sum[i] += y; });
    }
    return k ? sum.map((y) => y / k) : null;
  };
  for (let pass = 0, again = true; pass < 4 && again; pass++) {
    again = false;
    const steep = list.map((x) => {
      if (seen.has(x)) return 0;
      const at = cell(x), i = at % f.w, j = (at - i) / f.w; let g = 0;
      for (let q = 0; q < sets; q++) for (let b = Math.max(0, j - 1); b <= Math.min(f.h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(f.w - 1, i + 1); a++) g = Math.max(g, Math.abs(grid[at + q * f.w * f.h] - grid[b * f.w + a + q * f.w * f.h]));
      return g;
    });
    list.forEach((x, i) => {
      if (steep[i] < 0.0625) return;
      seen.add(x); again = true;
      const d = many(x, 4, sun), a = many(x, 2, amb);
      if (d && a) { x.light = d.map((v, k) => v + a[k]); mark(x); }
    });
  }
}
function inside(p: [number, number][], u: number, v: number): boolean {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = (b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0]); if (Math.abs(c) < 1e-5) continue; if (s && Math.sign(c) !== s) return false; s = Math.sign(c); }
  return true;
}

/** Direct light for one flat face, one style: three numbers per luxel per bump set. */
export function lightFace(s: LightScene, bvh: Bvh, f: FaceFrame, style = 0, sky: Vec3[] = [], extra = true): Float32Array {
  const sets = f.bump ? 4 : 1, from: Parameters<typeof toLuxels>[1] = [];
  for (const i of [f.index, ...f.near]) {
    const g = s.frames[i]!;
    if (g.bump !== f.bump) continue;
    const list = samplesOf(g).map((x): Lit => ({ ...x, light: [] }));
    refine(s, bvh, g, style, sky, list, extra);
    for (const x of list) {
      let { s: a, t: c, box } = x;
      if (g !== f) {
        [a, c] = luxelAt(f, x.pos);
        const p = luxelAt(f, luxelPos(g, box[0], box[1])), q = luxelAt(f, luxelPos(g, box[2], box[3]));
        box = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
      }
      from.push({ s: a, t: c, box, light: x.light });
    }
  }
  return toLuxels(f, from, sets * 3);
}
