import type { Bsp } from '../core/bsp';
import { cross, dot, len, norm, sub, type Vec3 } from '../core/math';
import type { Unit } from './light';
import { EMIT, type Light } from './lights';
import { type Places, skyFrom, skyRooms } from './rest';
import { KIND, type LightScene, type Occluders } from './scene';

// What only the best quality does: lamps with a size, and light that comes off static props.

/** Radius in units of a lamp that does not say. Small, since many lamps sit right behind an edge, where a bigger one washes the shadow out. */
export const BULB = 1;

/** Distance from a point to a triangle, `t` counted in `P`. */
export function distance(p: Vec3, P: Float32Array, t: number): number {
  const v = (k: number): Vec3 => [P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2]], a = v(0), b = v(1), c = v(2), n = cross(sub(b, a), sub(c, a)), l = len(n);
  const corners = [a, b, c];
  if (l > 1e-9 && corners.every((q, i) => dot(cross(sub(corners[(i + 1) % 3], q), sub(p, q)), n) >= 0)) return Math.abs(dot(sub(p, a), n)) / l;
  return Math.min(...corners.map((q, i) => { const e = sub(corners[(i + 1) % 3], q), w = sub(p, q), k = Math.max(0, Math.min(1, dot(w, e) / Math.max(1e-12, dot(e, e)))); return Math.hypot(w[0] - e[0] * k, w[1] - e[1] * k, w[2] - e[2] * k); }));
}

/** Gives lamps their size, or with `all` off only those that ask for one. One that sits close to something is made smaller, so that no part of it is inside a wall and the light keeps its strength. */
export function soften(L: Light[], O: Occluders, all = true) {
  const lamps = L.filter((l) => (l.type === EMIT.point || l.type === EMIT.spot) && (all || l.size)), P = O.pos;
  if (all) for (const l of L) if (l.type === EMIT.surface && l.half) l.spread = 1;
  for (const l of lamps) l.spread = l.size ?? BULB;
  for (let t = 0; t < O.count; t++) {
    if (O.kind[t] === KIND.sky) continue;
    const k = t * 9, x0 = Math.min(P[k], P[k + 3], P[k + 6]), x1 = Math.max(P[k], P[k + 3], P[k + 6]), y0 = Math.min(P[k + 1], P[k + 4], P[k + 7]), y1 = Math.max(P[k + 1], P[k + 4], P[k + 7]), z0 = Math.min(P[k + 2], P[k + 5], P[k + 8]), z1 = Math.max(P[k + 2], P[k + 5], P[k + 8]);
    for (const l of lamps) { const [x, y, z] = l.origin, r = l.spread; if (x + r < x0 || x - r > x1 || y + r < y0 || y - r > y1 || z + r < z0 || z - r > z1) continue; l.spread = Math.min(r, 0.9 * distance(l.origin, P, t)); }
  }
  for (const l of lamps) if (l.spread < 0.05) l.spread = 0;
}

/** Triangles of props as places that take light and give it back. */
export interface PropPlaces { count: number; /** Eight numbers a point, as the shader reads them. */ points: Float32Array; /** The point of each triangle in the tree, or -1. */ at: Int32Array; props: { first: number; count: number; where: Set<number>; mid: Vec3; r: number; boxed: boolean }[] }
export interface PropGlow extends PropPlaces { units: Unit[]; runs: { u: Unit; first: number; count: number; out: number }[] }
/** `order` is the tree's order of triangles and `base` the number of points before these. Points of one prop follow each other. */
export function propPlaces(b: Bsp, s: LightScene, order: Uint32Array, vis: Places, base: number): PropPlaces | null {
  const O = s.occluders, by = new Map<number, number[]>();
  order.forEach((t, i) => { if (O.kind[t] !== KIND.prop) return; const l = by.get(O.owner[t]); if (l) l.push(i); else by.set(O.owner[t], [i]); });
  let count = 0; for (const l of by.values()) count += l.length;
  if (!count) return null;
  const rooms = skyRooms(b, vis), out: PropPlaces = { count, points: new Float32Array(count * 8), at: new Int32Array(order.length).fill(-1), props: [] };
  let n = 0;
  for (const slots of by.values()) {
    const first = n, where = new Set<number>(), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let boxed = false;
    for (const i of slots) {
      const k = order[i] * 9, P = O.pos, v = (q: number): Vec3 => [P[k + q * 3], P[k + q * 3 + 1], P[k + q * 3 + 2]], a = v(0), c = v(1), d = v(2), mid = [0, 1, 2].map((x) => (a[x] + c[x] + d[x]) / 3) as Vec3, leaf = vis.leafs[vis.leaf(...mid)];
      for (let x = 0; x < 3; x++) { lo[x] = Math.min(lo[x], mid[x]); hi[x] = Math.max(hi[x], mid[x]); }
      if (leaf && !(leaf.contents & 1)) { where.add(leaf.cluster); boxed ||= rooms.inside(mid); }
      const e = cross(sub(c, a), sub(d, a));
      out.points.set(mid, n * 8); out.points.set(len(e) > 1e-12 ? norm(e) : [0, 0, 1], n * 8 + 4); out.at[i] = n++;
    }
    const mid = lo.map((x, a) => (x + hi[a]) / 2) as Vec3;
    out.props.push({ first: base + first, count: n - first, where, mid, r: Math.hypot(hi[0] - mid[0], hi[1] - mid[1], hi[2] - mid[2]) + 5, boxed });
  }
  return out;
}
/** Pairs those places with the lights that could reach them. */
export function propGlow(b: Bsp, s: LightScene, L: Light[], P: PropPlaces, vis: Places): PropGlow {
  const open = skyFrom(b, vis), out: PropGlow = { ...P, units: [], runs: [] }, from = L.map((l) => l.type === EMIT.sun || l.type === EMIT.sky ? -1 : vis.cluster(l.origin)), base = P.props[0].first;
  for (const { first, count, where, mid, r, boxed } of P.props) {
    const day = [...where].some(open.cluster), u: Unit = { i: s.faces.length, style: 0, sets: 1, near: [], sky: [], out: 0, got: new Float32Array(0), boxed };
    // Only light that never changes bounces.
    L.forEach((l, i) => {
      if (l.style || !l.indirect || Math.max(...l.color) <= 0 || !where.size) return;
      if (l.type === EMIT.sky) { if (day) u.sky.push(i); return; }
      if (l.type === EMIT.sun) { if (day) u.near.push(i); return; }
      const d = sub(mid, l.origin);
      if (l.type === EMIT.surface && dot(d, l.dir) + r <= 0 || l.fadeEnd > l.fadeStart && len(d) - r > l.fadeEnd || !vis.open(from[i], where)) return;
      u.near.push(i);
    });
    out.units.push(u); out.runs.push({ u, first, count, out: (first - base) * 3 });
  }
  return out;
}
