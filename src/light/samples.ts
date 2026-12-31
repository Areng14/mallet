import type { DispSurface } from './disp';
import { type FaceFrame, faceSamples, luxelAt, normalAt } from './luxels';
import type { LightScene, LitFace } from './scene';

/** Every place light is measured, as flat arrays. A face's samples run from `first[i]` to `first[i + 1]`, where `i` counts lit faces. */
export interface Samples {
  count: number; first: Uint32Array; at: Int32Array; s: Float32Array; t: Float32Array;
  /** Bounds of the cell, in luxels. */
  box: Float32Array; pos: Float32Array; normal: Float32Array;
  /** The cut outline of cells that are not whole squares. */
  poly: Map<number, [number, number][]>;
}
/** The place and normal of a displacement's sample. vrad puts these in the middles of a grid as wide as the lightmap, and luxels on its corners. */
export const discAt = (d: DispSurface, f: FaceFrame, s: number, t: number) => d.at(Math.min(1, Math.max(0, (s + 0.5) / f.w)), Math.min(1, Math.max(0, (t + 0.5) / f.h)));

export function sampleScene(s: LightScene): Samples {
  const first = new Uint32Array(s.faces.length + 1), discs = new Map(s.disps.map((d) => [d.face, d])), room = s.luxels;
  const at = new Int32Array(room), S = new Float32Array(room), T = new Float32Array(room), box = new Float32Array(room * 4), pos = new Float32Array(room * 3), normal = new Float32Array(room * 3), poly: Samples['poly'] = new Map();
  let n = 0;
  const put = (f: FaceFrame, a: number, u: number, v: number, x0: number, y0: number, x1: number, y1: number, d?: DispSurface) => {
    at[n] = a; S[n] = u; T[n] = v; box[n * 4] = x0; box[n * 4 + 1] = y0; box[n * 4 + 2] = x1; box[n * 4 + 3] = y1;
    if (d) { const q = discAt(d, f, u, v); pos.set(q.pos, n * 3); normal.set(q.normal, n * 3); }
    else { for (let c = 0; c < 3; c++) pos[n * 3 + c] = f.org[c] + u * f.du[c] + v * f.dv[c]; normal.set(f.vnormals ? normalAt(f, [pos[n * 3], pos[n * 3 + 1], pos[n * 3 + 2]]) : f.normal, n * 3); }
    n++;
  };
  s.faces.forEach((l, i) => {
    const f = s.frames[l.face]!, d = discs.get(l.face);
    first[i] = n;
    if (d) { for (let t = 0; t < l.h; t++) for (let q = 0; q < l.w; q++) put(f, t * l.w + q, q, t, q, t, q, t, d); return; }
    if (l.disp >= 0) return;
    // Plain rectangles that run along the grid need no cutting.
    const p = f.poly.map((v) => luxelAt(f, v)), x0 = Math.min(...p.map((v) => v[0])), x1 = Math.max(...p.map((v) => v[0])), y0 = Math.min(...p.map((v) => v[1])), y1 = Math.max(...p.map((v) => v[1]));
    if (p.length === 4 && p.every((v) => Math.min(Math.abs(v[0] - x0), Math.abs(v[0] - x1)) < 1e-4 && Math.min(Math.abs(v[1] - y0), Math.abs(v[1] - y1)) < 1e-4)) for (let t = 0; t < l.h; t++) for (let q = 0; q < l.w; q++) {
      const a = Math.max(q, x0), b = Math.min(q + 1, x1), c = Math.max(t, y0), e = Math.min(t + 1, y1);
      if (b <= a || e <= c || (b - a) * (e - c) <= 1e-4) continue;
      if (b - a < 1 || e - c < 1) poly.set(n, [[a, c], [b, c], [b, e], [a, e]]);
      put(f, t * l.w + q, (a + b) / 2, (c + e) / 2, a, c, b, e);
    } else for (const x of faceSamples(f)) { if (x.area < 0.99999) poly.set(n, x.poly); put(f, x.row * l.w + x.col, x.s, x.t, ...x.box); }
  });
  first[s.faces.length] = n;
  const k = (a: Float32Array, w: number) => a.slice(0, n * w);
  return { count: n, first, at: at.slice(0, n), s: k(S, 1), t: k(T, 1), box: k(box, 4), pos: k(pos, 3), normal: k(normal, 3), poly };
}

/** Which samples make up each luxel and how much each counts. Weights of a luxel add up to one. */
export interface Spread { row: Uint32Array; sample: Uint32Array; weight: Float32Array }

/** vrad's rule for flat faces: overlap over closeness, neighbours on the same smooth surface included. `bad` samples sit inside walls and are left out. Without `full`, luxels no sample reaches stay black, as in vrad. */
export function spreadOf(s: LightScene, S: Samples, bad: Uint8Array, full = true): Spread {
  const lit = new Map(s.faces.map((l, i) => [l.face, i])), row = new Uint32Array(s.luxels + 1);
  let sample = new Uint32Array(s.luxels * 5), weight = new Float32Array(s.luxels * 5), n = 0;
  const disp = dispSpread(s, S, bad), from: number[][] = [];
  s.faces.forEach((l, i) => {
    const px = l.w * l.h;
    for (let k = 0; k < px; k++) from[k] = [];
    if (l.disp >= 0) { for (let k = 0; k < px; k++) from[k] = disp.get(l.first + k) ?? []; }
    else {
      const f = s.frames[l.face]!;
      // vrad does not put a cell's corners in order. A neighbour whose lightmap runs the other way adds little or nothing, and one turned a quarter often nothing.
      const add = (j: number, s0: number, t0: number, x0: number, y0: number, x1: number, y1: number) => {
        for (let t = Math.max(0, Math.floor(y0)); t <= Math.min(l.h - 1, Math.ceil(y1)); t++) for (let q = Math.max(0, Math.floor(x0)); q <= Math.min(l.w - 1, Math.ceil(x1)); q++) {
          const a = (Math.min(x1 - q, 1) - Math.max(x0 - q, -1)) * (Math.min(y1 - t, 1) - Math.max(y0 - t, -1));
          if (a > 1e-3) from[t * l.w + q].push(j, a / Math.max(0.1, Math.abs(s0 - q), Math.abs(t0 - t)));
        }
      };
      // If a whole face is buried, its own light is as good as any.
      let good = false;
      for (let j = S.first[i]; j < S.first[i + 1]; j++) if (!bad[j]) { good = true; break; }
      for (let j = S.first[i]; j < S.first[i + 1]; j++) if (!good || !bad[j]) add(j, S.s[j], S.t[j], S.box[j * 4], S.box[j * 4 + 1], S.box[j * 4 + 2], S.box[j * 4 + 3]);
      for (const o of f.near) {
        const g = s.frames[o]!, k = lit.get(o);
        if (k === undefined || g.bump !== f.bump || g.face.dispinfo >= 0) continue;
        // Affine: this face's luxels as seen from the neighbour's.
        const m = (v: number[], w: number[]) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2], ss = m(f.toS, g.du), st = m(f.toS, g.dv), s1 = m(f.toS, g.org) + f.toS[3], ts = m(f.toT, g.du), tt = m(f.toT, g.dv), t1 = m(f.toT, g.org) + f.toT[3];
        for (let j = S.first[k]; j < S.first[k + 1]; j++) {
          if (bad[j]) continue;
          const a = ss * S.s[j] + st * S.t[j] + s1, b = ts * S.s[j] + tt * S.t[j] + t1;
          if (a < -3 || b < -3 || a > l.w + 2 || b > l.h + 2) continue;
          const B = j * 4, px0 = ss * S.box[B] + st * S.box[B + 1] + s1, py0 = ts * S.box[B] + tt * S.box[B + 1] + t1, px1 = ss * S.box[B + 2] + st * S.box[B + 3] + s1, py1 = ts * S.box[B + 2] + tt * S.box[B + 3] + t1;
          add(j, a, b, px0, py0, px1, py1);
        }
      }
    }
    if (full) fill(from, l);
    for (let k = 0; k < px; k++) {
      const e = from[k]; let sum = 0;
      for (let x = 1; x < e.length; x += 2) sum += e[x];
      if (n + e.length > sample.length) { const a = new Uint32Array(sample.length * 2 + e.length), b = new Float32Array(a.length); a.set(sample); b.set(weight); sample = a; weight = b; }
      for (let x = 0; x < e.length; x += 2) { sample[n] = e[x]; weight[n++] = e[x + 1] / sum; }
      row[l.first + k + 1] = n;
    }
  });
  return { row, sample: sample.slice(0, n), weight: weight.slice(0, n) };
}
/** Luxels no sample reaches take the light of the nearest one that has some, so edges never go black. */
function fill(from: number[][], l: LitFace) {
  let edge: number[] = [], empty = 0;
  const px = l.w * l.h;
  for (let k = 0; k < px; k++) from[k].length ? edge.push(k) : empty++;
  while (empty && edge.length) {
    const next: number[] = [];
    for (const k of edge) { const s = k % l.w, t = (k - s) / l.w; for (const q of [s > 0 ? k - 1 : -1, s < l.w - 1 ? k + 1 : -1, t > 0 ? k - l.w : -1, t < l.h - 1 ? k + l.w : -1]) if (q >= 0 && !from[q].length) { from[q] = from[k]; next.push(q); empty--; } }
    edge = next;
  }
}
/** Displacements: samples near each luxel, weighted by distance, across the seams between neighbours. Community Edition reaches one luxel's diagonal and Portal 2 a little over two. Fitted to vrad's output, not known exactly. */
function dispSpread(s: LightScene, S: Samples, bad: Uint8Array): Map<number, number[]> {
  const out = new Map<number, number[]>(), list = s.faces.map((l, i) => ({ l, i })).filter((x) => x.l.disp >= 0 && S.first[x.i + 1] > S.first[x.i]), reach = s.strata ? 1 : 2.2, discs = new Map(s.disps.map((d) => [d.face, d]));
  if (!list.length) return out;
  const size = (l: LitFace) => { const f = s.frames[l.face]!; return Math.hypot(...f.du, ...f.dv) * reach; };
  const key = (x: number, y: number, z: number, G: number) => ((Math.floor(x / G) + 65536) * 131072 + Math.floor(y / G) + 65536) * 131072 + Math.floor(z / G) + 65536;
  // Only the rims are looked up by place: inside a surface, neighbours are known by their number.
  const rim = (l: LitFace, k: number, n: number) => { const x = k % l.w, y = (k - x) / l.w; return x < n || y < n || x >= l.w - n || y >= l.h - n; }, wide = 4;
  const rims: number[] = []; for (const { l, i } of list) for (let j = S.first[i], k = 0; j < S.first[i + 1]; j++, k++) if (!bad[j] && rim(l, k, wide)) rims.push(j);
  // One surface can have luxels many times as large as the others, so each looks through cells of about its own reach.
  const grids = new Map<number, Map<number, number[]>>(), gridOf = (G: number) => {
    let cells = grids.get(G); if (cells) return cells; grids.set(G, cells = new Map());
    for (const j of rims) { const q = key(S.pos[j * 3], S.pos[j * 3 + 1], S.pos[j * 3 + 2], G), c = cells.get(q); if (c) c.push(j); else cells.set(q, [j]); }
    return cells;
  };
  const owner = new Uint32Array(S.count);
  for (const { i } of list) owner.fill(i, S.first[i], S.first[i + 1]);
  for (const { l, i } of list) {
    const r = size(l), d = discs.get(l.face)!, base = S.first[i], G = Math.max(8, 2 ** Math.ceil(Math.log2(r))), cells = gridOf(G);
    for (let k = 0; k < l.w * l.h; k++) {
      const u = k % l.w, v = (k - u) / l.w, p = d.at(u / Math.max(1, l.w - 1), v / Math.max(1, l.h - 1)), e: number[] = [];
      const add = (q: number) => {
        const D = Math.hypot(S.pos[q * 3] - p.pos[0], S.pos[q * 3 + 1] - p.pos[1], S.pos[q * 3 + 2] - p.pos[2]);
        if (D < r && S.normal[q * 3] * p.normal[0] + S.normal[q * 3 + 1] * p.normal[1] + S.normal[q * 3 + 2] * p.normal[2] > 0.15) e.push(q, 1 - D * D / (r * r));
      };
      for (let b = Math.max(0, v - wide); b <= Math.min(l.h - 1, v + wide); b++) for (let a = Math.max(0, u - wide); a <= Math.min(l.w - 1, u + wide); a++) if (!bad[base + b * l.w + a]) add(base + b * l.w + a);
      if (rim(l, k, wide)) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const q of cells.get(key(p.pos[0] + a * G, p.pos[1] + b * G, p.pos[2] + c * G, G)) ?? []) if (owner[q] !== i && s.faces[owner[q]].bump === l.bump) add(q);
      // Steep ground can stretch luxels past their own reach.
      if (!e.length && !bad[base + k]) e.push(base + k, 1);
      out.set(l.first + k, e);
    }
  }
  return out;
}
