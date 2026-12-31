import type { Doc } from './doc';
import { type Box, dot } from './math';
import { keyOf, type Solid } from './model';
import { clipSolid, geoOf } from './solid';

const over = (a: Box, b: Box, gap: number) => [0, 1, 2].every((i) => a.min[i] < b.max[i] + gap && a.max[i] > b.min[i] - gap);
/** Whether two brushes share a face, an edge or room. */
export function meet(a: Solid, b: Solid, gap = 0.1): boolean {
  const g = geoOf(a), h = geoOf(b); if (!over(g.box, h.box, gap)) return false;
  // Something flat that keeps them apart: a face of either, or two edges together.
  const apart = (n: [number, number, number]) => { const l = Math.hypot(...n); if (l < 1e-6) return false; const d = (v: [number, number, number][]) => v.map((p) => dot(p, n) / l), x = d(g.verts), y = d(h.verts); return Math.min(...x) > Math.max(...y) + gap || Math.min(...y) > Math.max(...x) + gap; };
  if (g.planes.some((p) => apart(p.n)) || h.planes.some((p) => apart(p.n))) return false;
  const way = (q: typeof g) => { const out: [number, number, number][] = []; for (const [i, j] of q.edges) { const u = q.verts[i], v = q.verts[j], e: [number, number, number] = [v[0] - u[0], v[1] - u[1], v[2] - u[2]], l = Math.hypot(...e); e.forEach((_, k) => { e[k] /= l; }); if (!out.some((o) => Math.abs(dot(o, e)) > 0.9999)) out.push(e); } return out; };
  for (const u of way(g)) for (const v of way(h)) if (apart([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])) return false;
  return true;
}
/** Whether a whole brush lies in another one. */
export const within = (a: Solid, b: Solid) => { const h = geoOf(b); return geoOf(a).verts.every((v) => h.planes.every((p) => dot(p.n, v) - p.d < 0.1)); };
export const inBox = (a: Box, b: Box) => [0, 1, 2].every((i) => a.min[i] >= b.min[i] - 0.1 && a.max[i] <= b.max[i] + 0.1);
export const boxMeets = (s: Solid, b: Box, gap = 0.1) => { const g = geoOf(s); return over(g.box, b, gap) && g.planes.every((p) => { let low = -p.d; for (const i of [0, 1, 2]) low += p.n[i] * (p.n[i] > 0 ? b.min[i] : b.max[i]); return low < gap; }); };
export const boxesMeet = (a: Box, b: Box, gap = 0.1) => over(a, b, gap);

/** Everything wired to these entities, either way, on and on: outputs, parents and names in properties. */
export function wired(d: Doc, from: Iterable<number>): Set<number> {
  const to = new Map<number, Set<number>>(), link = (a: number, b: number) => { if (a !== b) { (to.get(a) ?? to.set(a, new Set()).get(a)!).add(b); (to.get(b) ?? to.set(b, new Set()).get(b)!).add(a); } }, names = new Set(d.entities().map((e) => (keyOf(e, 'targetname') ?? '').toLowerCase()).filter(Boolean));
  for (const e of d.entities()) {
    for (const o of e.outputs) if (o.target && !o.target.startsWith('!')) for (const x of d.named(o.target)) link(e.uid, x.uid);
    for (const [k, v] of e.keys) if (v && !/^(classname|targetname|model|message|origin|angles)$/i.test(k)) { const n = v.split(',')[0].trim(); if (names.has(n.toLowerCase())) for (const x of d.named(n)) link(e.uid, x.uid); }
  }
  const out = new Set(from), todo = [...out]; for (let u = todo.pop(); u !== undefined; u = todo.pop()) for (const x of to.get(u) ?? []) if (!out.has(x)) { out.add(x); todo.push(x); }
  return out;
}
/** What two brushes share, or null. */
export function shared(a: Solid, b: Solid): Solid | null { let r: Solid | null = a; for (const s of b.sides) { r = r && clipSolid(r, s.plane)[0]; if (!r) return null; } return r; }
