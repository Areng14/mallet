import { add, applyInvT, applyPoint, applyVec, type Box, compose, cross, det, dist, dot, emptyBox, growBox, len, lerp, type Mat, mul, norm, sub, type Vec3 } from './math';
import { type Disp, newEditor, type Side, type Solid } from './model';

export interface Plane { n: Vec3; d: number }
export interface Geo {
  /** One polygon per side, counter-clockwise seen from outside. Empty when the side is cut away. */
  faces: Vec3[][]; planes: Plane[]; verts: Vec3[];
  /** Vertex index pairs, each edge once. */
  edges: [number, number][];
  faceVerts: number[][]; box: Box; valid: boolean;
}
const HUGE = 1 << 18, EPS = 0.01;

export function planeOf(p: [Vec3, Vec3, Vec3]): Plane {
  const n = norm(cross(sub(p[0], p[1]), sub(p[2], p[1])));
  // Clean near-axis normals so boxes stay exact.
  for (let i = 0; i < 3; i++) if (Math.abs(n[i]) > 1 - 1e-12) return { n: [i === 0 ? Math.sign(n[0]) : 0, i === 1 ? Math.sign(n[1]) : 0, i === 2 ? Math.sign(n[2]) : 0], d: Math.sign(n[i]) * p[1][i] };
  return { n, d: dot(n, p[1]) };
}
export function planeQuad({ n, d }: Plane): Vec3[] {
  const a = Math.abs(n[2]) > 0.9 ? [1, 0, 0] as Vec3 : [0, 0, 1] as Vec3;
  const u = norm(cross(a, n)), v = cross(n, u), o = mul(n, d);
  const at = (s: number, t: number) => add(o, add(mul(u, s * HUGE), mul(v, t * HUGE)));
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}
/** Keeps the part of a polygon behind the plane. */
export function clipPoly(poly: Vec3[], { n, d }: Plane, eps = 1e-5): Vec3[] {
  const out: Vec3[] = [], c = poly.length;
  if (!c) return out;
  const ds = poly.map((p) => dot(n, p) - d);
  for (let i = 0; i < c; i++) {
    const j = (i + 1) % c, a = ds[i], b = ds[j];
    if (a <= eps) out.push(poly[i]);
    if ((a > eps && b < -eps) || (a < -eps && b > eps)) out.push(lerp(poly[i], poly[j], a / (a - b)));
  }
  return out;
}
const cache = new WeakMap<Side[], Geo>();

export function geoOf(s: { sides: Side[] }): Geo {
  const hit = cache.get(s.sides);
  if (hit) return hit;
  const planes = s.sides.map((x) => planeOf(x.plane));
  const verts: Vec3[] = [], box = emptyBox(), edgeUse = new Map<number, number>();
  const faceVerts: number[][] = [];
  const faces = planes.map((p, i) => {
    let poly: Vec3[] = len(p.n) < 0.5 ? [] : planeQuad(p);
    for (let j = 0; j < planes.length && poly.length; j++) {
      if (j === i) continue;
      // Two sides on one plane: the first keeps the face.
      if (dot(planes[j].n, p.n) > 0.999999 && Math.abs(planes[j].d - p.d) < EPS) { if (j < i) poly = []; continue; }
      poly = clipPoly(poly, planes[j]);
    }
    const idx: number[] = [];
    for (const q of poly) {
      const c = q.map((x) => { const r = Math.round(x); return Math.abs(r - x) < 1e-3 ? r + 0 : x; }) as Vec3;
      let k = verts.findIndex((v) => Math.abs(v[0] - c[0]) < 0.03 && Math.abs(v[1] - c[1]) < 0.03 && Math.abs(v[2] - c[2]) < 0.03);
      if (k < 0) { k = verts.length; verts.push(c); }
      if (idx[idx.length - 1] !== k) idx.push(k);
    }
    while (idx.length > 1 && idx[0] === idx[idx.length - 1]) idx.pop();
    if (idx.length < 3) idx.length = 0;
    idx.forEach((a, m) => { const b = idx[(m + 1) % idx.length], e = Math.min(a, b) * 65536 + Math.max(a, b); edgeUse.set(e, (edgeUse.get(e) ?? 0) + 1); });
    faceVerts.push(idx);
    return idx.map((k) => verts[k]);
  });
  verts.forEach((v) => growBox(box, v));
  const edges = [...edgeUse.keys()].map((e) => [Math.floor(e / 65536), e % 65536] as [number, number]);
  const open = verts.some((v) => v.some((x) => Math.abs(x) > HUGE / 2));
  const valid = verts.length >= 4 && !open && faces.every((f) => f.length >= 3) && [...edgeUse.values()].every((c) => c === 2);
  const g: Geo = { faces, planes, verts, edges, faceVerts, box, valid };
  cache.set(s.sides, g);
  return g;
}

/** World-aligned texture axes for a normal, as Hammer picks them. */
export function worldAxes(n: Vec3): [Vec3, Vec3] {
  const a = n.map(Math.abs);
  if (a[2] >= a[0] && a[2] >= a[1]) return [[1, 0, 0], [0, -1, 0]];
  return a[0] >= a[1] ? [[0, 1, 0], [0, 0, -1]] : [[1, 0, 0], [0, 0, -1]];
}
export function faceAxes(n: Vec3): [Vec3, Vec3] {
  const [u0, v0] = worldAxes(n);
  const u = norm(cross(v0, n)), flip = dot(u, u0) < 0 ? -1 : 1;
  const uu = mul(u, flip);
  let v = norm(cross(n, uu));
  if (dot(v, v0) < 0) v = mul(v, -1);
  return [uu, v];
}
const tidy = (v: Vec3): Vec3 => v.map((x) => { const r = Math.round(x * 1e6) / 1e6; return r + 0; }) as Vec3;

export function newSide(plane: [Vec3, Vec3, Vec3], material: string, scale = 0.25): Side {
  const [u, v] = worldAxes(planeOf(plane).n);
  return { id: 0, plane, material, u: { axis: u, shift: 0, scale }, v: { axis: v, shift: 0, scale }, rotation: 0, lightmap: 16, smoothing: 0, extra: [] };
}
/** Three points of a face in the order VMF wants (clockwise from outside), spread wide for precision. */
export function planePoints(poly: Vec3[]): [Vec3, Vec3, Vec3] {
  let best = -1, r: [Vec3, Vec3, Vec3] = [poly[2], poly[1], poly[0]];
  const c = poly.length;
  for (let i = 0; i < c; i++) for (let j = i + 1; j < c; j++) for (let k = j + 1; k < c; k++) {
    const area = len(cross(sub(poly[j], poly[i]), sub(poly[k], poly[i])));
    if (area > best + 1e-6) { best = area; r = [poly[k], poly[j], poly[i]]; }
  }
  return r;
}
export const makeSolid = (sides: Side[], parent = 0): Solid => ({ kind: 'solid', uid: 0, id: 0, parent, sides, ed: newEditor(), extra: [] });

/**
 * Builds a valid solid around points. Each new face takes its look from the old side
 * that shares the most vertices (vertex indexes in `points` match the old solid's).
 */
export function hullSolid(points: Vec3[], from?: Solid, material = 'TOOLS/TOOLSNODRAW'): Solid | null {
  const pts = points, planes: { n: Vec3; d: number; on: number[] }[] = [];
  const c = pts.length;
  for (let i = 0; i < c; i++) for (let j = i + 1; j < c; j++) for (let k = j + 1; k < c; k++) {
    if (planes.some((p) => p.on.includes(i) && p.on.includes(j) && p.on.includes(k))) continue;
    let n = cross(sub(pts[j], pts[i]), sub(pts[k], pts[i]));
    const l = len(n);
    if (l < 1e-3) continue;
    n = mul(n, 1 / l);
    let d = dot(n, pts[i]), pos = false, neg = false;
    const on: number[] = [];
    for (let m = 0; m < c && !(pos && neg); m++) {
      const q = dot(n, pts[m]) - d;
      if (q > EPS) pos = true; else if (q < -EPS) neg = true; else on.push(m);
    }
    if (pos === neg) continue;
    if (pos) { n = mul(n, -1); d = -d; }
    planes.push({ n, d, on });
  }
  if (planes.length < 4) return null;
  const old = from && geoOf(from);
  const used = new Set<number>();
  const sides = planes.map((p) => {
    const mid = mul(p.on.reduce((a, i) => add(a, pts[i]), [0, 0, 0] as Vec3), 1 / p.on.length);
    const a = norm(sub(pts[p.on[0]], mid)), b = cross(p.n, a);
    const ring = p.on.map((i) => ({ i, t: Math.atan2(dot(sub(pts[i], mid), b), dot(sub(pts[i], mid), a)) })).sort((x, y) => x.t - y.t).map((x) => pts[x.i]);
    const plane = planePoints(ring);
    if (!from || !old) return newSide(plane, material);
    let best = 0, score = -Infinity;
    old.faceVerts.forEach((fv, i) => {
      const s = fv.filter((x) => p.on.includes(x)).length * 2 + dot(old.planes[i].n, p.n);
      if (s > score) { score = s; best = i; }
    });
    const src = from.sides[best], first = !used.has(best);
    used.add(best);
    const side: Side = { ...src, plane, id: first ? src.id : 0 };
    if (side.disp && !(first && ring.length === 4)) delete side.disp;
    else if (side.disp) side.disp = moveDispStart(side.disp, old.faces[best], old.faceVerts[best].map((x) => pts[x]));
    return fixAxes(side);
  });
  const solid: Solid = from ? { ...from, sides } : makeSolid(sides);
  return geoOf(solid).valid ? solid : null;
}
function moveDispStart(d: Disp, before: Vec3[], after: Vec3[]): Disp {
  let k = 0;
  before.forEach((p, i) => { if (dist(p, d.start) < dist(before[k], d.start)) k = i; });
  return { ...d, start: after[k] ?? d.start };
}
/** Resets texture axes that ended up edge-on to their face, which would smear the texture. */
export function fixAxes(s: Side): Side {
  const { n } = planeOf(s.plane), t = cross(s.u.axis, s.v.axis);
  if (Math.abs(dot(norm(t), n)) > 0.02 && len(t) > 0.01) return s;
  const [u, v] = worldAxes(n);
  return { ...s, u: { ...s.u, axis: u }, v: { ...s.v, axis: v }, rotation: 0 };
}

export interface LockOpts { lock: boolean; scaleLock: boolean }
export function transformSolid(s: Solid, m: Mat, o: LockOpts): Solid {
  const flip = det(m) < 0;
  const isScale = Math.abs(Math.abs(det(m)) - 1) > 1e-6 || [0, 1, 2].some((c) => Math.abs(Math.hypot(m[c], m[c + 4], m[c + 8]) - 1) > 1e-6);
  const lock = isScale ? o.scaleLock : o.lock;
  const t: Vec3 = [m[3], m[7], m[11]];
  const sides = s.sides.map((x) => {
    const p = x.plane.map((q) => applyPoint(m, q)) as [Vec3, Vec3, Vec3];
    if (flip) p.reverse();
    const side: Side = { ...x, plane: p };
    if (lock) {
      const ax = (a: Side['u']) => {
        const w = applyInvT(m, mul(a.axis, 1 / a.scale)), l = len(w) || 1;
        const axis = tidy(mul(w, 1 / l));
        return { axis, scale: Math.round(1e6 / l) / 1e6, shift: Math.round((a.shift - dot(t, w)) * 1e4) / 1e4 };
      };
      side.u = ax(x.u); side.v = ax(x.v);
    }
    if (x.disp) side.disp = transformDisp(x.disp, m, flip);
    return lock ? side : fixAxes(side);
  });
  return { ...s, sides };
}
function transformDisp(d: Disp, m: Mat, flip: boolean): Disp {
  const n = 2 ** d.power + 1;
  const tr = <T>(a: T[]): T[] => flip ? a.map((_, i) => a[(i % n) * n + Math.floor(i / n)]) : a;
  const normals: Vec3[] = [], distances: number[] = [];
  d.normals.forEach((v, i) => { const w = applyVec(m, mul(v, d.distances[i])), l = len(w); distances.push(l); normals.push(l > 1e-9 ? mul(w, 1 / l) : norm(applyVec(m, v))); });
  let tags = d.tags;
  if (flip) {
    const q = n - 1;
    tags = tags.map((_, i) => { const r = Math.floor(i / (2 * q)), c = Math.floor((i % (2 * q)) / 2); return d.tags[c * 2 * q + r * 2 + (1 - (i % 2))]; });
  }
  return { ...d, start: applyPoint(m, d.start), normals: tr(normals), distances: tr(distances), offsets: tr(d.offsets.map((v) => applyVec(m, v))), offsetNormals: tr(d.offsetNormals.map((v) => norm(applyVec(m, v)))), alphas: tr(d.alphas), tags };
}

/** The part of a solid behind a new side, or null when nothing solid is left there. */
export function cutBehind(s: Solid, side: Side): Solid | null {
  const g = geoOf(s), sides = [...s.sides, side], f = geoOf({ sides });
  // A displacement only survives on a face the cut did not touch.
  const torn = (i: number) => f.faces[i].length !== 4 || f.faces[i].some((v) => !g.faces[i]?.some((o) => dist(o, v) < 0.05));
  const kept = sides.flatMap((x, i) => f.faces[i].length < 3 ? [] : [x.disp && torn(i) ? { ...x, disp: undefined } : x]);
  const r = { ...s, sides: kept.length === sides.length && kept.every((x, i) => x === sides[i]) ? sides : kept };
  return geoOf(r).valid ? r : null;
}
/** Cuts by a plane. Returns the part behind and the part in front, null where nothing is left. */
export function clipSolid(s: Solid, points: [Vec3, Vec3, Vec3], material?: string): [Solid | null, Solid | null] {
  const g = geoOf(s), p = planeOf(points);
  const ds = g.verts.map((v) => dot(p.n, v) - p.d);
  if (ds.every((d) => d <= EPS)) return [s, null];
  if (ds.every((d) => d >= -EPS)) return [null, s];
  const cut = (plane: [Vec3, Vec3, Vec3]) => cutBehind(s, { ...newSide(plane, material ?? s.sides[0].material, s.sides[0].u.scale), lightmap: s.sides[0].lightmap });
  return [cut(points), cut([points[2], points[1], points[0]])];
}
/** Removes the cutter's volume from a solid. Null means they do not touch. */
export function carve(s: Solid, cutter: Solid): Solid[] | null {
  const a = geoOf(s).box, b = geoOf(cutter).box;
  for (let i = 0; i < 3; i++) if (a.max[i] <= b.min[i] + EPS || a.min[i] >= b.max[i] - EPS) return null;
  const out: Solid[] = [];
  let rest: Solid | null = s;
  for (const side of cutter.sides) {
    const [back, front]: [Solid | null, Solid | null] = clipSolid(rest, side.plane, side.material);
    if (front) out.push(front);
    rest = back;
    if (!rest) return null;
  }
  return out;
}
/** Walls of the given thickness. Positive goes inward, negative outward. */
export function hollow(s: Solid, thick: number): Solid[] | null {
  const g = geoOf(s);
  const shifted = (by: number): Solid => ({ ...s, sides: s.sides.map((x, i) => ({ ...x, disp: undefined, plane: x.plane.map((p) => add(p, mul(g.planes[i].n, by))) as [Vec3, Vec3, Vec3] })) });
  const outer = thick > 0 ? s : shifted(-thick), inner = thick > 0 ? shifted(-thick) : s;
  if (!geoOf(inner).valid || geoOf(inner).verts.some((v) => geoOf(outer).planes.some((p) => dot(p.n, v) - p.d > EPS))) return null;
  return carve(outer, inner);
}
export function volume(s: Solid): number {
  const g = geoOf(s);
  let v = 0;
  for (const f of g.faces) for (let i = 2; i < f.length; i++) v += dot(f[0], cross(f[i - 1], f[i])) / 6;
  return v;
}
/** Joins solids when together they make one convex shape. */
export function merge(list: Solid[]): Solid | null {
  const pts: Vec3[] = [];
  for (const s of list) for (const v of geoOf(s).verts) if (!pts.some((p) => dist(p, v) < 0.05)) pts.push(v);
  const h = hullSolid(pts);
  if (!h) return null;
  const want = list.reduce((a, s) => a + volume(s), 0);
  if (Math.abs(volume(h) - want) > want * 1e-4) return null;
  const all = list.flatMap((s) => s.sides.map((x) => ({ x, p: planeOf(x.plane) })));
  const sides = h.sides.map((x) => {
    const p = planeOf(x.plane), m = all.find((a) => dot(a.p.n, p.n) > 0.9999 && Math.abs(a.p.d - p.d) < 0.1);
    return m ? { ...m.x, plane: x.plane, disp: undefined } : x;
  });
  return { ...list[0], sides };
}
/** Moves one face along its normal. */
export function pushFace(s: Solid, i: number, by: number): Solid | null {
  const n = geoOf(s).planes[i].n;
  const sides = s.sides.map((x, k) => k === i ? { ...x, plane: x.plane.map((p) => add(p, mul(n, by))) as [Vec3, Vec3, Vec3], disp: x.disp && { ...x.disp, start: add(x.disp.start, mul(n, by)) } } : x);
  const r = { ...s, sides }, g = geoOf(r);
  if (!g.valid) return null;
  return r;
}
export const uvAt = (s: Side, p: Vec3): [number, number] => [dot(p, s.u.axis) / s.u.scale + s.u.shift, dot(p, s.v.axis) / s.v.scale + s.v.shift];

/** Ray against a convex solid. */
export function raySolid(o: Vec3, d: Vec3, s: Solid): { t: number; face: number } | null {
  let t0 = 0, t1 = Infinity, face = -1;
  const ps = geoOf(s).planes;
  for (let i = 0; i < ps.length; i++) {
    const nd = dot(ps[i].n, d), h = ps[i].d - dot(ps[i].n, o);
    if (Math.abs(nd) < 1e-12) { if (h < 0) return null; continue; }
    const t = h / nd;
    if (nd < 0) { if (t > t0) { t0 = t; face = i; } } else if (t < t1) t1 = t;
    if (t0 > t1) return null;
  }
  return face < 0 ? null : { t: t0, face };
}
export { compose };
