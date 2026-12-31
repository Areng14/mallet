import type { Doc, Tx } from '../../core/doc';
import type { Side } from '../../core/model';
import { type Entity, keyOf, type Obj, type Solid, WORLD, withKey } from '../../core/model';
import { compose, cross, dist, dot, len, type Mat, mul, norm, sub, translation, type Vec3 } from '../../core/math';
import { type Claude, wait } from '../host';
import { Say } from '../say';
import { isOverlay, readOverlay, under, writeOverlay } from '../../core/overlay';
import { carve, clipSolid, geoOf, hullSolid, volume } from '../../core/solid';

/** After something was loaded: waits until the user lets go of what they drag, so no change lands in the middle of it. */
export async function calm(c: Claude) { for (let i = 0; c.ed.busy && i < 30; i++) await wait(100); if (c.ed.busy) throw new Say('The user is dragging something in the map right now. Try again in a moment.'); }
/** The move and turn that takes three points to where they are now. */
export function between(a: Vec3[], b: Vec3[]): Mat {
  const axes = (p: Vec3[]) => { const u = norm(sub(p[0], p[1])), n = norm(cross(u, sub(p[2], p[1]))); return [u, n, cross(n, u)]; }, p = axes(a), q = axes(b), r = [0, 1, 2].flatMap((i) => [...[0, 1, 2].map((j) => p.reduce((n, _, k) => n + q[k][i] * p[k][j], 0)), 0]) as Mat;
  return compose(translation(b[1]), compose(r, translation(mul(a[1], -1))));
}
/** Brushes that may lie in others without harm. */
export const PASS = /^tools[\\/]tools(trigger|clip|playerclip|npcclip|grateclip|areaportal|hint|skip|occluder|blocklight|blocklos|origin|fog|skyfog)/i;
export const passes = (s: Solid) => s.sides.every((x) => PASS.test(x.material));
const areaOf = (f: Vec3[]) => { let a = 0; for (let i = 2; i < f.length; i++) a += len(cross(sub(f[i - 1], f[0]), sub(f[i], f[0]))) / 2; return a; };
/** How much space two brushes share, by their real shape. 0 when they only touch. */
export function shared(a: Solid, b: Solid): number {
  const p = geoOf(a).box, q = geoOf(b).box; if ([0, 1, 2].some((i) => p.max[i] <= q.min[i] + 0.01 || q.max[i] <= p.min[i] + 0.01)) return 0;
  let r: Solid | null = a; for (const x of b.sides) { r = clipSolid(r, x.plane)[0]; if (!r) return 0; }
  const v = volume(r), area = geoOf(r).faces.reduce((n, f) => n + areaOf(f), 0); return 2 * v / area > 0.05 ? v : 0;
}
/** World brushes that share space with the given ones, by uid. */
export function hits(d: Doc, made: Solid[]): Set<number> {
  const mine = new Set(made.map((s) => s.uid)), l = made.filter((s) => s.parent === WORLD && !passes(s)), out = new Set<number>(); if (!l.length) return out;
  for (const o of d.objects.values()) if (o.kind === 'solid' && o.parent === WORLD && !mine.has(o.uid) && !passes(o) && l.some((s) => shared(o, s) > 0)) out.add(o.uid);
  return out;
}
/** Whether a brush fills its bounds. */
export const isBox = (s: Solid) => { const g = geoOf(s), [x, y, z] = [0, 1, 2].map((i) => g.box.max[i] - g.box.min[i]); return volume(s) > x * y * z * 0.9999; };
export const whole = (s: Solid) => geoOf(s).verts.every((v) => v.every((x) => Math.abs(x - Math.round(x)) < 0.01));
export const terrain = (l: Solid[]) => l.reduce((n, s) => n + s.sides.filter((x) => x.disp).length, 0);

/** The map as it will be when the edit is done, enough of it to look things up in. */
export function ahead(t: Tx): Doc { const m = new Map<number, Obj>(t.doc.objects); for (const [u, o] of t.touched) if (o) m.set(u, o); else m.delete(u); return { objects: m, shown: (u: number) => m.get(u) } as unknown as Doc; }
export const sidesOf = (e: Entity) => (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number);
/** Lays an overlay on whatever is under it now. False when nothing is. */
export function reattach(t: Tx, uid: number, among?: (id: number) => boolean): boolean {
  const e = t.get(uid), w = isOverlay(e) ? readOverlay(e) : null; if (!w) return true;
  let l = under(w, ahead(t)); if (among) l = l.filter(among); if (!l.length) return false;
  if (l.length !== w.sides.length || l.some((x) => !w.sides.includes(x))) t.set(writeOverlay(e as Entity, { ...w, sides: l })); return true;
}
/** Which old side became which new ones, while brushes are being changed. */
export type Kin = Map<number, number[]>;
/** Puts the pieces of a brush in its place. The biggest one stays the same brush. Returns all pieces, that one first. */
export function split(t: Tx, s: Solid, parts: Solid[], kin: Kin, ed?: Solid['ed']): Solid[] {
  const big = parts.reduce((a, b) => (volume(b) > volume(a) ? b : a)), first = { ...t.fill({ ...big, uid: s.uid, id: s.id }), ...(ed ? { ed } : {}) }, out = [first]; t.set(first);
  for (const x of s.sides) kin.set(x.id, first.sides.some((y) => y.id === x.id) ? [x.id] : []);
  for (const p of parts) if (p !== big) { const a = t.add({ ...p, kind: 'solid' as const, ...(ed ? { ed } : {}) }); p.sides.forEach((x, i) => { if (x.id) kin.get(x.id)?.push(a.sides[i].id); }); out.push(a); }
  return out;
}
/** A brush that got new sides, or lost some, under the same number. */
export function swap(t: Tx, was: Solid, now: Solid, kin: Kin): Solid { const r = t.fill(now); t.set(r); for (const x of was.sides) kin.set(x.id, r.sides.some((y) => y.id === x.id) ? [x.id] : []); return r; }
/** Points overlays and other things that name sides at what those sides became. Returns the overlays that hang loose now. */
export function relay(t: Tx, kin: Kin, touched: Solid[]): Entity[] {
  const loose: Entity[] = [], fresh = new Set(touched.flatMap((s) => (t.get(s.uid) as Solid | undefined)?.sides.map((x) => x.id) ?? []));
  for (const o of ahead(t).objects.values()) {
    if (o.kind !== 'entity') continue; const l = sidesOf(o); if (!l.some((x) => kin.has(x))) continue;
    const next = l.flatMap((x) => kin.get(x) ?? [x]);
    if (next.length !== l.length || next.some((x, i) => x !== l[i])) t.set(withKey(o, 'sides', next.join(' ')));
    if (isOverlay(o) && !reattach(t, o.uid, (x) => next.includes(x) || fresh.has(x))) loose.push(o);
  }
  return loose;
}
/** Removes entities whose last brush went away. */
export function tidy(t: Tx, parents: Iterable<number>) { for (const p of new Set(parents)) if (p !== WORLD && ![...ahead(t).objects.values()].some((o) => o.kind === 'solid' && o.parent === p)) t.remove(p); }

/** Walls around a brush, left open where `open` says so. Positive goes inward, negative outward. */
export function shell(s: Solid, thick: number, open: (n: Vec3) => boolean): Solid[] | null {
  const g = geoOf(s), moved = (by: number): Solid => ({ ...s, sides: s.sides.map((x, i): Side => ({ ...x, disp: undefined, plane: x.plane.map((p) => p.map((v, k) => v + (open(g.planes[i].n) ? 0 : g.planes[i].n[k] * by))) as [Vec3, Vec3, Vec3] })) });
  const outer = thick > 0 ? s : moved(-thick), inner = thick > 0 ? moved(-thick) : { ...s, sides: s.sides.map((x) => ({ ...x, disp: undefined })) }, o = geoOf(outer), n = geoOf(inner);
  if (!o.valid || !n.valid || n.verts.some((v) => o.planes.some((p) => dot(p.n, v) - p.d > 0.01))) return null;
  const r = carve(outer, inner); return r?.length ? r : null;
}
/** Rebuilds a brush from moved corners, in the order geoOf lists them, and says which corner cannot be one. */
export function remake(s: Solid, points: Vec3[]): Solid | Vec3 | null {
  const r = hullSolid(points, s); if (!r) return null; const v = geoOf(r).verts;
  return points.find((p) => !v.some((q) => dist(p, q) < 0.06)) ?? r;
}
/** Three points of a plane, so that its normal is `n`. */
export function planeAt(n: Vec3, on: Vec3): [Vec3, Vec3, Vec3] {
  const a: Vec3 = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : Math.abs(n[1]) > 0.9 ? [0, 0, 1] : [1, 0, 0], u0 = sub(a, mul(n, dot(a, n))), u = mul(u0, 1 / len(u0)), v = cross(n, u), at = (d: Vec3): Vec3 => [on[0] + d[0] * 128, on[1] + d[1] * 128, on[2] + d[2] * 128];
  return [at(u), on, at(v)];
}
