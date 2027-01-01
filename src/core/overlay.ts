import type { Doc } from './doc';
import { dispPoints, dispTris } from './disp';
import { add, applyPoint, applyVec, cross, dot, len, type Mat, mul, norm, parseVec, sub, type Vec3 } from './math';
import { classOf, type Entity, isTool, keyOf, type Obj, type Solid, withKey } from './model';
import { geoOf } from './solid';

/** A picture laid on surfaces. Corners run bottom left, top left, top right, bottom right, along u and v from o. */
export interface Overlay { o: Vec3; u: Vec3; v: Vec3; n: Vec3; pts: P2[]; tu: P2; tv: P2; material: string; sides: number[]; order: number }
export type P2 = [number, number];
export interface Piece { pts: Vec3[]; uv: P2[]; n: Vec3 }
export type FindSide = (id: number) => { solid: Solid; i: number } | undefined;
export const isOverlay = (e: { kind: string } | null | undefined): e is Entity => e?.kind === 'entity' && classOf(e as Entity) === 'info_overlay';

export function readOverlay(e: Entity): Overlay | null {
  const v = (k: string) => { const s = keyOf(e, k); return s === undefined ? null : parseVec(s); }, u = v('BasisU'), n = v('BasisNormal'), o = v('BasisOrigin') ?? v('origin'), num = (k: string, d: number) => { const x = Number(keyOf(e, k)); return keyOf(e, k)?.trim() && Number.isFinite(x) ? x : d; };
  const pts = [0, 1, 2, 3].map((i) => v('uv' + i));
  if (!u || !n || !o || len(u) < 0.5 || len(n) < 0.5 || pts.some((p) => !p)) return null;
  return { o, u, v: v('BasisV') ?? cross(n, u), n, pts: pts.map((p) => [p![0], p![1]] as P2), tu: [num('StartU', 0), num('EndU', 1)], tv: [num('StartV', 0), num('EndV', 1)], material: keyOf(e, 'material') ?? '', sides: (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite), order: num('RenderOrder', 0) };
}
const n6 = (x: number, k = 1e4) => String(Math.round(x * k) / k + 0);
export function writeOverlay(e: Entity, w: Overlay): Entity {
  const v = (a: Vec3, k?: number) => a.map((x) => n6(x, k)).join(' '), set: [string, string][] = [['BasisNormal', v(w.n, 1e6)], ['BasisOrigin', v(w.o)], ['BasisU', v(w.u, 1e6)], ['BasisV', v(w.v, 1e6)], ['StartU', n6(w.tu[0])], ['EndU', n6(w.tu[1])], ['StartV', n6(w.tv[0])], ['EndV', n6(w.tv[1])], ...w.pts.map((p, i) => ['uv' + i, `${n6(p[0])} ${n6(p[1])} 0`] as [string, string]), ['material', w.material], ['sides', w.sides.join(' ')], ['RenderOrder', String(w.order)], ['origin', v(w.o)]];
  return set.reduce((x, [k, s]) => withKey(x, k, s), e);
}
/** Directions for a picture that stands upright on a surface. */
export function upright(n: Vec3, top?: Vec3): { u: Vec3; v: Vec3 } { const t: Vec3 = Math.abs(n[2]) > 0.9 ? top ?? [0, 1, 0] : [0, 0, 1], v = norm(sub(t, mul(n, dot(t, n)))); return { u: cross(v, n), v }; }
export const cornersOf = (w: Overlay): Vec3[] => w.pts.map((p) => add(w.o, add(mul(w.u, p[0]), mul(w.v, p[1]))));
export const flatOf = (w: Overlay, p: Vec3): P2 => { const d = sub(p, w.o); return [dot(d, w.u), dot(d, w.v)]; };

/** Where a point of the four-cornered shape falls in it, as 0 to 1 both ways. */
function inside(q: P2[], x: number, y: number): P2 {
  let s = 0.5, t = 0.5;
  for (let k = 0; k < 8; k++) {
    const f = (i: 0 | 1) => (1 - s) * (1 - t) * q[0][i] + (1 - s) * t * q[1][i] + s * t * q[2][i] + s * (1 - t) * q[3][i], ds = (i: 0 | 1) => (1 - t) * (q[3][i] - q[0][i]) + t * (q[2][i] - q[1][i]), dt = (i: 0 | 1) => (1 - s) * (q[1][i] - q[0][i]) + s * (q[2][i] - q[3][i]);
    const ex = x - f(0), ey = y - f(1), a = ds(0), b = dt(0), c = ds(1), d = dt(1), det = a * d - b * c; if (Math.abs(det) < 1e-9 || Math.abs(ex) + Math.abs(ey) < 1e-6) break;
    s += (ex * d - b * ey) / det; t += (a * ey - c * ex) / det;
  }
  return [s, t];
}
/** All that finding surfaces needs to know about a map. */
export type Brushes = Pick<Doc, 'shown'> & { objects: ReadonlyMap<number, Obj> };
/** The part of one polygon the picture covers. */
function cover(w: Overlay, poly: Vec3[], n: Vec3): Piece | null {
  if (dot(n, w.n) < 0.05) return null;
  const area = w.pts.reduce((a, p, i) => { const q = w.pts[(i + 1) % 4]; return a + p[0] * q[1] - q[0] * p[1]; }, 0), sg = Math.sign(area) || 1;
  let l = poly.map((p) => ({ p, f: flatOf(w, p) }));
  for (let i = 0; i < 4 && l.length; i++) {
    const a = w.pts[i], b = w.pts[(i + 1) % 4], side = (f: P2) => ((b[0] - a[0]) * (f[1] - a[1]) - (b[1] - a[1]) * (f[0] - a[0])) * sg, out: typeof l = [];
    l.forEach((x, k) => { const y = l[(k + 1) % l.length], p = side(x.f), q = side(y.f); if (p >= 0) out.push(x); if ((p > 0 && q < 0) || (p < 0 && q > 0)) { const t = p / (p - q), at = add(x.p, mul(sub(y.p, x.p), t)); out.push({ p: at, f: flatOf(w, at) }); } });
    l = out;
  }
  if (l.length < 3) return null;
  return { pts: l.map((x) => x.p), n, uv: l.map((x) => { const [s, t] = inside(w.pts, ...x.f); return [w.tu[0] + (w.tu[1] - w.tu[0]) * s, w.tv[0] + (w.tv[1] - w.tv[0]) * t]; }) };
}
function onFace(w: Overlay, s: Solid, i: number): Piece[] {
  const g = geoOf(s), poly = g.faces[i], n = g.planes[i]?.n, d = s.sides[i].disp; if (!poly?.length || !n) return [];
  if (!d || poly.length !== 4) { const p = cover(w, poly, n); return p ? [p] : []; }
  const pts = dispPoints(d, poly, n), tr = dispTris(d.power), out: Piece[] = [];
  for (let k = 0; k < tr.length; k += 3) { const t = [pts[tr[k]], pts[tr[k + 1]], pts[tr[k + 2]]]; let m = norm(cross(sub(t[1], t[0]), sub(t[2], t[0]))); if (dot(m, n) < 0) m = mul(m, -1); const p = cover(w, t, m); if (p) out.push(p); }
  return out;
}
/** The shapes a picture takes on its surfaces. */
export const piecesOf = (w: Overlay, find: FindSide): Piece[] => w.sides.flatMap((id) => { const f = find(id); return f ? onFace(w, f.solid, f.i) : []; });

const areaOf = (p: Piece) => { let a: Vec3 = [0, 0, 0]; for (let i = 2; i < p.pts.length; i++) a = add(a, cross(sub(p.pts[i - 1], p.pts[0]), sub(p.pts[i], p.pts[0]))); return len(a) / 2; };
/** The game only draws overlays on the world and on func_detail. */
export const holds = (d: Brushes, s: Solid) => { const p = d.objects.get(s.parent); return !(p?.kind === 'entity') || /^(worldspawn|func_detail)/i.test(classOf(p)); };
/** Every surface right under the picture. */
export function under(w: Overlay, d: Brushes, visible: (uid: number) => boolean = () => true, any = false): number[] {
  const c = cornersOf(w), lo = [0, 1, 2].map((i) => Math.min(...c.map((p) => p[i])) - 1), hi = [0, 1, 2].map((i) => Math.max(...c.map((p) => p[i])) + 1), out: number[] = [], base = dot(w.n, w.o);
  for (const o of d.objects.values()) {
    if (o.kind !== 'solid') continue;
    const s = d.shown(o.uid) as Solid | undefined; if (!s) continue; const g = geoOf(s), pad = s.sides.some((x) => x.disp) ? 512 : 0;
    if (g.box.min.some((x, i) => x > hi[i] + pad) || g.box.max.some((x, i) => x < lo[i] - pad) || !visible(o.uid) || (!any && !holds(d, s))) continue;
    s.sides.forEach((x, i) => {
      const n = g.planes[i]?.n; if (!n || dot(n, w.n) < 0.5 || isTool(x.material) || !x.id) return;
      const l = onFace(w, s, i).filter((p) => areaOf(p) > 0.05); if (!l.length) return;
      const far = l.flatMap((p) => p.pts.map((q) => Math.abs(dot(w.n, q) - base)));
      if (x.disp ? Math.min(...far) < 48 : dot(n, w.n) > 0.999 ? far[0] < 1 : Math.min(...far) < 1) out.push(x.id);
    });
  }
  return out;
}
export const sameSides = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
/** Finds sides by number, for one list of solids. */
export function sideIndex(solids: Iterable<Solid>): FindSide { const m = new Map<number, { solid: Solid; i: number }>(); for (const solid of solids) solid.sides.forEach((s, i) => m.set(s.id, { solid, i })); return (id) => m.get(id); }
/** Overlays that sit only on brushes in the list, so they should travel with them. */
export function riders(d: Doc, moving: ReadonlySet<number>): Entity[] {
  const ids = new Set<number>(); for (const u of moving) { const o = d.objects.get(u); if (o?.kind === 'solid') for (const s of o.sides) ids.add(s.id); }
  if (!ids.size) return [];
  return d.entities().filter((e) => isOverlay(e) && !moving.has(e.uid) && (() => { const s = (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number); return s.length > 0 && s.every((x) => ids.has(x)); })());
}
/** Moves, turns, flips or stretches an overlay along with whatever it lies on. */
export function transformOverlay(e: Entity, m: Mat): Entity {
  const w = readOverlay(e); if (!w) return e;
  const u = applyVec(m, w.u), v = applyVec(m, w.v), n0 = norm(cross(u, v)), flip = dot(cross(applyVec(m, [1, 0, 0]), applyVec(m, [0, 1, 0])), applyVec(m, [0, 0, 1])) < 0, n = flip ? mul(n0, -1) : n0, u1 = norm(u);
  const r: Overlay = { ...w, o: applyPoint(m, w.o), n, u: u1, v: cross(n, u1), pts: [] };
  const pts = cornersOf(w).map((p) => flatOf(r, applyPoint(m, p)));
  // A mirrored picture lists its corners from the other side, so they still run the same way round.
  return writeOverlay(e, flip ? { ...r, pts: [pts[3], pts[2], pts[1], pts[0]], tu: [w.tu[1], w.tu[0]] } : { ...r, pts });
}
