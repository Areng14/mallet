import { type Bake, packBake } from './props';
import { arcsine, Balls, long, Nearest } from './quick';

// Work on many points that needs nothing but numbers, so that other threads can do it. See crew.ts. Everything here gives the same whoever does it and however it is cut up.

/** Memory that other threads can see too, where there are any. */
export type Room = (bytes: number) => ArrayBufferLike;

/** Unlit faces, all numbers one after the other: `poly` from `at[i]` to `at[i + 1]`, and for each its middle, reach squared, normal and distance. */
export interface DarkFaces { at: Uint32Array; poly: Float64Array; plane: Float64Array }
/** `pts` holds eight numbers a point, `first` where the points of each lit face start. One number a point goes to `out`. */
export interface DimTask { dark: DarkFaces; pts: Float32Array; first: Uint32Array; out: Float32Array; from: number; to: number }
/** How much of a full view unlit faces take at each point of some lit faces. */
export function dim({ dark, pts, first, out, from, to }: DimTask) {
  const D = dark.plane, count = dark.at.length - 1, wide = dark.at.reduce((m, v, i) => i ? Math.max(m, v - dark.at[i - 1]) : m, 0), U = new Float64Array(wide), L = new Float64Array(wide / 3);
  // Most faces have few of them near, and are behind some of those. What is left out here for a whole face would be left out below at each of its points.
  const grid = new Balls(count, (i, o) => { for (let a = 0; a < 3; a++) o[a] = D[i * 8 + a]; o[3] = Math.sqrt(D[i * 8 + 3]) + 0.01; }), lo = new Float64Array(6), hi = new Float64Array(6);
  for (let i = from; i < to; i++) {
    lo.fill(Infinity); hi.fill(-Infinity);
    for (let j = first[i]; j < first[i + 1]; j++) for (let a = 0; a < 6; a++) { const v = pts[j * 8 + (a < 3 ? a : a + 1)]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
    if (!(lo[0] <= hi[0])) continue;
    const even = lo[3] === hi[3] && lo[4] === hi[4] && lo[5] === hi[5], near = grid.near(lo, hi).filter((k) => {
      let d = 0, up = -D[k * 8 + 7], front = 0;
      for (let a = 0; a < 3; a++) { const m = D[k * 8 + a], n = D[k * 8 + 4 + a], g = Math.max(0, lo[a] - m, m - hi[a]); d += g * g; up += Math.max(n * lo[a], n * hi[a]); front += Math.max((m - lo[a]) * lo[a + 3], (m - hi[a]) * lo[a + 3]); }
      return d < D[k * 8 + 3] + 0.01 && up > 0.09 && (!even || front > -0.01);
    });
    if (near.length) for (let j = first[i]; j < first[i + 1]; j++) if (!one(near, j, false)) one(near, j, true);
  }
  /** Works out one point. With the fast arcsine it says no where the last digit kept could come out either way. */
  function one(near: number[], j: number, exact: boolean): boolean {
    const Q = dark.poly, o = j * 8, px = pts[o], py = pts[o + 1], pz = pts[o + 2], nx = pts[o + 4], ny = pts[o + 5], nz = pts[o + 6]; let real = 0, seen = 0, open = true, slack = 1e-13;
    // Where no edge spans more than a right angle, both sums below are the same and the view is a full one.
    for (let i = 0; i < near.length && open; i++) {
      const a0 = dark.at[near[i]], a1 = dark.at[near[i] + 1]; let ax = Q[a1 - 3] - px, ay = Q[a1 - 2] - py, az = Q[a1 - 1] - pz;
      for (let k = a0; k < a1; k += 3) { const bx = Q[k] - px, by = Q[k + 1] - py, bz = Q[k + 2] - pz; if (ax * bx + ay * by + az * bz < 0) { open = false; break; } ax = bx; ay = by; az = bz; }
    }
    if (open) return true;
    for (let i = 0; i < near.length; i++) {
      const f = near[i] * 8, dx = D[f] - px, dy = D[f + 1] - py, dz = D[f + 2] - pz;
      // A face whose middle lies behind the surface counts for nothing, and one far away for next to nothing.
      if (dx * dx + dy * dy + dz * dz >= D[f + 3] || dx * nx + dy * ny + dz * nz <= 0 || px * D[f + 4] + py * D[f + 5] + pz * D[f + 6] - D[f + 7] < 0.1) continue;
      const q = dark.at[near[i]], m = (dark.at[near[i] + 1] - q) / 3; let whole = 0, bent = 0;
      for (let k = 0; k < m; k++) { const x = U[k * 3] = Q[q + k * 3] - px, y = U[k * 3 + 1] = Q[q + k * 3 + 1] - py, z = U[k * 3 + 2] = Q[q + k * 3 + 2] - pz; L[k] = Math.sqrt(x * x + y * y + z * z); }
      for (let k = 0; k < m; k++) {
        const e = k + 1 === m ? 0 : k + 1, ax = U[k * 3], ay = U[k * 3 + 1], az = U[k * 3 + 2], bx = U[e * 3], by = U[e * 3 + 1], bz = U[e * 3 + 2], cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx, l = Math.sqrt(cx * cx + cy * cy + cz * cz);
        if (l < 1e-6) continue;
        const side = (cx * nx + cy * ny + cz * nz) / l, r = Math.min(1, l / (L[k] * L[e])), a = exact ? Math.asin(r) : arcsine(r);
        bent += side * a; whole += side * (ax * bx + ay * by + az * bz < 0 ? Math.PI - a : a);
      }
      slack += m * 1e-14; if (!exact && Math.abs(whole) < slack) return false;
      if (whole > 0) { real += whole; seen += Math.max(0, bent); }
    }
    if (!exact && (Math.abs(real - 1e-3) < slack || real > 1e-3 && Math.fround(Math.min(1, (seen - slack) / (real + slack))) !== Math.fround(Math.min(1, (seen + slack) / (real - slack))))) return false;
    if (real > 1e-3) out[j] = Math.min(1, seen / real);
    return true;
  }
}

/** The map's tree of leaves: two children and four numbers of a plane for each node. Of each leaf its cluster, and whether it is solid (1) or part of the 3D skybox (2). */
export interface Tree { head: number; kid: Int32Array; plane: Float64Array; cluster: Int32Array; kind: Uint8Array }
export function leafAt(t: Omit<Tree, 'kind'>, x: number, y: number, z: number): number {
  const { kid, plane } = t; let i = kid.length ? t.head : -1;
  while (i >= 0) { const q = i * 4; i = kid[i * 2 + (plane[q] * x + plane[q + 1] * y + plane[q + 2] * z >= plane[q + 3] ? 0 : 1)]; }
  return -i - 1;
}
export interface PropTask { tree: Tree; strata: boolean; pts: Float32Array; props: { bake: Bake; matrix: ArrayLike<number>; first: number; n: number; skin: number; plain: boolean }[] }
export interface PropPlace { bad: Uint8Array; boxed: boolean; lo: number[]; hi: number[]; where: number[] }
/** Puts the vertices of props into the world, sixteen numbers each. */
export function place({ tree, strata, pts, props }: PropTask): PropPlace[] {
  const q = new Float64Array(3), leafs = tree.cluster.length;
  return props.map(({ bake, matrix: m, first, n, skin, plain }) => {
    const bad = new Uint8Array(n), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], where = new Set<number>(); let boxed = false, last: number | undefined, v = first;
    for (const g of bake.meshes) {
      const bump = strata && (bake.bumped[skin] ?? bake.bumped[0])?.[g.material];
      for (let i = 0; i < g.pos.length / 3; i++, v++) {
        turn(m, g.pos, i * 3, q); q[0] += m[3]; q[1] += m[7]; q[2] += m[11];
        const k = v * 16, l = leafAt(tree, q[0], q[1], q[2]);
        for (let a = 0; a < 3; a++) { pts[k + a] = q[a]; if (q[a] < lo[a]) lo[a] = q[a]; if (q[a] > hi[a]) hi[a] = q[a]; }
        if (l >= leafs || tree.kind[l] & 1) bad[v - first] = 1; else { if (tree.cluster[l] !== last) where.add(last = tree.cluster[l]); if (tree.kind[l] & 2) boxed = true; }
        turn(m, g.nor, i * 3, q); const s1 = long(q[0], q[1], q[2]); for (let a = 0; a < 3; a++) pts[k + 4 + a] = s1 > 0 ? q[a] / s1 : 0;
        turn(m, g.tan, i * 4, q); const size = long(q[0], q[1], q[2]); for (let a = 0; a < 3; a++) pts[k + 8 + a] = q[a] / (size || 1);
        pts[k + 3] = bump && size > 1e-6 ? 1 : 0; pts[k + 7] = g.tan[i * 4 + 3] < 0 ? -1 : 1; pts[k + 11] = plain ? 1 : 0;
      }
    }
    if (!strata) aside(bad, pts, first);
    return { bad, boxed, lo, hi, where: [...where] };
  });
}
/** Three numbers from `at` on, turned by a matrix. */
function turn(m: ArrayLike<number>, v: Float32Array, at: number, out: Float64Array) {
  const x = v[at], y = v[at + 1], z = v[at + 2];
  out[0] = m[0] * x + m[1] * y + m[2] * z; out[1] = m[4] * x + m[5] * y + m[6] * z; out[2] = m[8] * x + m[9] * y + m[10] * z;
}
/** Moves each vertex inside a wall to the nearest one of its prop that is not, keeping its own normal. vrad looks for its light from there. */
function aside(bad: Uint8Array, pts: Float32Array, first: number) {
  const good: number[] = []; bad.forEach((x, i) => { if (!x) good.push((first + i) * 16); });
  if (!good.length || good.length === bad.length) return;
  const near = new Nearest(pts, good);
  bad.forEach((x, i) => { if (!x) return; const k = (first + i) * 16, to = near.to(k); if (to >= 0) pts.copyWithin(k, good[to], good[to] + 3); });
}

/** The even random numbers vrad places its air samples with: "ran1" of Numerical Recipes, started at 0 again for every leaf. */
function stream(): () => number {
  const step = (x: number) => { const k = Math.floor(x / 127773), y = 16807 * (x - k * 127773) - 2836 * k; return y < 0 ? y + 2147483647 : y; }, table = new Float64Array(32); let x = 1, y = 0;
  for (let j = 39; j >= 0; j--) { x = step(x); if (j < 32) table[j] = x; }
  y = table[0];
  return () => { x = step(x); const j = Math.floor(y / 67108864); y = table[j]; table[j] = x; return Math.min(y / 2147483647, 1 - 1.2e-7); };
}
/** `box` holds the corners of each leaf. `brush` says where the solid brushes of each leaf start, where the planes of each brush do, and the planes. */
export interface SpotTask { tree: Omit<Tree, 'kind'>; leafs: Uint32Array; box: Float64Array; brush: { leaf: Uint32Array; brush: Uint32Array; plane: Float64Array }; asVrad: boolean; /** So many in every leaf, for `fit`. */ each?: number; from: number; to: number }
/** Places in the air of some leaves. `count` says how many each leaf has, below zero where none was free and its middle has to do. */
export function spots({ tree, leafs, box, brush: { leaf, brush, plane }, asVrad, each, from, to }: SpotTask): { pts: Float64Array; count: Int32Array } {
  const pts: number[] = [], count = new Int32Array(to - from);
  // Detail brushes do not split the map, so the leaf around one is open all through it.
  const filled = (i: number, x: number, y: number, z: number) => {
    for (let k = leaf[i]; k < leaf[i + 1]; k++) {
      let out = false; for (let q = brush[k] * 4, e = brush[k + 1] * 4; q < e && !out; q += 4) out = plane[q] * x + plane[q + 1] * y + plane[q + 2] * z > plane[q + 3];
      if (!out) return true;
    }
    return false;
  };
  // About one try for each space the size of a player, at vrad's own places. vrad means to do this too, but multiplies the width by itself three times, so narrow leaves get a single try there.
  for (let i = from; i < to; i++) {
    const [x0, y0, z0] = box.subarray(i * 6, i * 6 + 3), sx = box[i * 6 + 3] - x0, sy = box[i * 6 + 4] - y0, sz = box[i * 6 + 5] - z0, [a, b, c] = [sx / 32, sy / 32, sz / 64].map((v) => Math.max(1, Math.floor(v))), want = each ?? Math.min(128, Math.max(a ** 3, asVrad ? 1 : a * b * c)), r = stream(); let n = 0;
    for (let k = 0; k < want * 1000 && n < want; k++) { const x = x0 + sx * r(), y = y0 + sy * r(), z = z0 + sz * r(); if (leafAt(tree, x, y, z) === leafs[i] && !filled(i, x, y, z)) { pts.push(x, y, z); n++; } }
    if (!n) pts.push(x0 + sx / 2, y0 + sy / 2, z0 + sz / 2);
    count[i - from] = n || -1;
  }
  return { pts: Float64Array.from(pts), count };
}

/** Every step below the brightest byte. */
const BYTES = Uint8Array.from({ length: 5000 }, (_, n) => Math.min(255, Math.round(127.5 * (n / 1024) ** (1 / 2.2))));
/** Baked colours keep half their range for light brighter than white, in steps of a 1024th. */
export const vertexByte = (v: number) => { const n = Math.round(Math.max(0, v) / 255 * 1024); return n >= BYTES.length ? 255 : BYTES[n]; };
/** `pts` holds the vertices, sixteen numbers each. Only Community Edition's need them. */
export interface ColourTask { got: Float32Array; pts: Float32Array | null; props: { bake: Bake; first: number; bad: Uint8Array }[] }
/** The files that hold the baked colours of some props. `got` has twelve numbers of light a vertex, or three without `pts`. */
export const colour = ({ got, pts, props }: ColourTask) => props.map(({ bake, first, bad }) => {
  const n = bad.length, size = pts ? 12 : 4, out = new Uint8Array(n * size);
  let from = 0;
  for (const m of bake.meshes) {
    const to = from + m.pos.length / 3, good: number[] = [];
    if (pts) for (let i = from; i < to; i++) if (!bad[i]) good.push((first + i) * 16);
    const near = pts && good.length && good.length < to - from ? new Nearest(pts, good) : null;
    for (let i = from; i < to; i++) {
      let k = first + i;
      // In Community Edition, vertices inside walls take the colour of the nearest one that is not.
      if (near && bad[i]) { const j = near.to(k * 16); if (j >= 0) k = good[j] / 16; }
      const g = k * (pts ? 12 : 3), q = i * size;
      for (let c = 0; c < size / 4; c++) { for (let a = 0; a < 3; a++) out[q + c * 4 + a] = vertexByte(got[g + c * 3 + 2 - a]); out[q + c * 4 + 3] = pts ? Math.min(255, Math.round(got[g + 9 + c] * 255)) : 255; }
    }
    from = to;
  }
  return packBake(bake, out, pts ? 12 : 4);
});

/** Samples in the air: three numbers of place and eighteen of light each. `runs` holds the first sample and the number of samples of each leaf. */
export interface ThinTask { pos: Float64Array; cubes: Float32Array; runs: Uint32Array; most: number }
/** Which samples each leaf keeps, in order. */
export const thinAll = ({ pos, cubes, runs, most }: ThinTask): number[][] => Array.from({ length: runs.length / 2 }, (_, i) => thin(pos, cubes, Array.from({ length: runs[i * 2 + 1] }, (_, k) => runs[i * 2] + k), most));
const gamma = (v: number) => Math.min(1, Math.max(0, v)) ** (1 / 2.2) * 255;
/** vrad's choice: drop whichever sample is closest to another in place and colour until few enough are left, then those the others already predict. */
export function thin(P: Float64Array, C: Float32Array, all: number[], most: number): number[] {
  const apart = (x: number, y: number) => { let m = 0; for (let k = x * 18, j = y * 18, e = k + 18; k < e; k++, j++) { const d = Math.abs(C[k] - C[j]); if (d > m) m = d; } return long(P[x * 3] - P[y * 3], P[x * 3 + 1] - P[y * 3 + 1], P[x * 3 + 2] - P[y * 3 + 2]) * (0.1 + 0.9 * (m < 1e-4 ? 0 : Math.min(1, m))); };
  // How far apart each two are, kept while the list changes: only the newest has to be measured.
  const list: number[] = [], N = most + 1, D = new Float64Array(N * N);
  for (const x of all) {
    const n = list.length; for (let i = 0; i < n; i++) D[i * N + n] = apart(list[i], x);
    list.push(x);
    if (n < most) continue;
    let worst = 0, at = Infinity;
    for (let i = 0; i < n; i++) for (let j = i + 1; j <= n; j++) if (D[i * N + j] < at) { at = D[i * N + j]; worst = i; }
    list[worst] = list[n]; list.pop();
    for (let i = 0; i < n; i++) if (i < worst) D[i * N + worst] = D[i * N + n]; else if (i > worst) D[worst * N + i] = D[i * N + n];
  }
  for (let i = 0; i < list.length && list.length > 1; i++) {
    const g = new Float64Array(18), me = list[i]; let sum = 0, off = 0;
    for (const x of list) { if (x === me) continue; const a = P[x * 3] - P[me * 3], b = P[x * 3 + 1] - P[me * 3 + 1], c = P[x * 3 + 2] - P[me * 3 + 2], w = 1 / (a * a + b * b + c * c + 1); sum += w; for (let k = 0; k < 18; k++) g[k] += C[x * 18 + k] * w; }
    for (let k = 0; k < 18; k++) off = Math.max(off, Math.abs(gamma(g[k] / sum) - gamma(C[me * 18 + k])));
    if (off < 3) list.splice(i--, 1);
  }
  return list;
}

/** `box` holds the corners of the leaf of each run. */
export interface FitTask extends ThinTask { box: Float64Array }
/** What a leaf keeps, with places as the file holds them, in 255ths of the leaf. */
export interface Fitted { at: Uint8Array; cubes: Float32Array }
/** Ultra's choice. The game mixes a leaf's samples by one over the square of the distance, so what counts is that the mix is right everywhere, not each sample at its own place.
 *  One place after the other is picked, always the one that promises to take away the most error, and after each the light of all is worked out anew by least squares over every measured place. */
export function fit(P: Float64Array, C: Float32Array, first: number, N: number, box: ArrayLike<number>, most: number): Fitted {
  const X = new Float64Array(N * 3), Q = new Uint8Array(N * 3), worth = new Float64Array(N), err = new Float64Array(N).fill(1), sum = new Float64Array(N), base = first * 18; let mean = 0;
  for (let i = 0; i < N; i++) {
    for (let a = 0; a < 3; a++) { const lo = box[a], d = Math.max(1e-6, box[a + 3] - lo), q = Math.max(0, Math.min(255, Math.round((P[(first + i) * 3 + a] - lo) / d * 255))); Q[i * 3 + a] = q; X[i * 3 + a] = lo + d * q / 255; }
    for (let k = 0; k < 18; k++) worth[i] += C[base + i * 18 + k] / 18; mean += worth[i] / N;
  }
  mean += 1e-4; for (let i = 0; i < N; i++) worth[i] = 1 / (worth[i] + 0.2 * mean);
  most = Math.min(most, N); const near = new Float64Array(most * N), used = new Uint8Array(N), pick: number[] = [], w = new Float64Array(most), g = new Float64Array(18), A = new Float64Array(most * most), R = new Float64Array(most * 18), tries = Math.min(TRIES, N);
  const weight = (a: number, b: number) => { const x = X[a * 3] - X[b * 3], y = X[a * 3 + 1] - X[b * 3 + 1], z = X[a * 3 + 2] - X[b * 3 + 2]; return 1 / (x * x + y * y + z * z + 1); };
  while (pick.length < most) {
    let top = -1, add = -1;
    for (let t = 0; t < tries; t++) {
      const c = Math.floor(t * N / tries); if (used[c]) continue;
      let gain = 0; for (let i = 0; i < N; i++) { const v = weight(c, i); gain += err[i] * v / (v + (pick.length ? sum[i] : 1 / 4096)); }
      if (gain > top) { top = gain; add = c; }
    }
    if (add < 0) break;
    const n = pick.push(add); used[add] = 1; for (let i = 0; i < N; i++) sum[i] += near[(n - 1) * N + i] = weight(add, i);
    A.fill(0); R.fill(0);
    for (let x = 0; x < N; x++) {
      for (let i = 0; i < n; i++) w[i] = near[i * N + x] / sum[x];
      for (let i = 0; i < n; i++) { const v = w[i] * worth[x]; for (let j = i; j < n; j++) A[i * most + j] += v * w[j]; for (let k = 0, o = base + x * 18; k < 18; k++) R[i * 18 + k] += v * C[o + k]; }
    }
    // Held a little towards what was measured there, which keeps two samples side by side from pulling apart.
    for (let i = 0; i < n; i++) { A[i * most + i] += 1 / mean; for (let k = 0; k < 18; k++) R[i * 18 + k] += C[base + pick[i] * 18 + k] / mean; for (let j = 0; j < i; j++) A[i * most + j] = A[j * most + i]; }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const f = A[j * most + i] / A[i * most + i]; if (!f) continue; for (let k = i; k < n; k++) A[j * most + k] -= f * A[i * most + k]; for (let k = 0; k < 18; k++) R[j * 18 + k] -= f * R[i * 18 + k]; }
    for (let i = n - 1; i >= 0; i--) for (let k = 0; k < 18; k++) { let v = R[i * 18 + k]; for (let j = i + 1; j < n; j++) v -= A[i * most + j] * R[j * 18 + k]; R[i * 18 + k] = v / A[i * most + i]; }
    // Light cannot be less than none.
    for (let i = 0; i < n * 18; i++) if (!(R[i] > 0)) R[i] = 0;
    let all = 0;
    for (let x = 0; x < N; x++) {
      g.fill(0); for (let i = 0; i < n; i++) { const v = near[i * N + x] / sum[x]; for (let k = 0; k < 18; k++) g[k] += v * R[i * 18 + k]; }
      let e = 0; for (let k = 0, o = base + x * 18; k < 18; k++) e += Math.abs(g[k] - C[o + k]); err[x] = e * worth[x]; all += err[x];
    }
    if (all < 0.01 * 18 * N) break;
  }
  return { at: Uint8Array.from(pick.flatMap((i) => [Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2]])), cubes: Float32Array.from(R.subarray(0, pick.length * 18)) };
}
/** How many of the measured places may hold a sample. All count for the error. */
const TRIES = 100;
export const fitAll = ({ pos, cubes, runs, box, most }: FitTask): Fitted[] => Array.from({ length: runs.length / 2 }, (_, i) => fit(pos, cubes, runs[i * 2], runs[i * 2 + 1], box.subarray(i * 6, i * 6 + 6), most));

export const TASKS = { dim, place, spots, colour, thin: thinAll, fit: fitAll };
export type Tasks = typeof TASKS;
