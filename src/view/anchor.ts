import type { Doc } from '../core/doc';
import { anglesOf, originOf } from '../core/doc';
import { add, anglesToMat, applyInvT, applyPoint, cross, det, dot, type Mat, sub, type Vec3 } from '../core/math';
import { type Entity, keyOf } from '../core/model';
import { sizeOf } from '../core/resize';

// The point a selection turns around, kept as a place on the thing itself. It then follows moves, turns, resizes and undo.

export interface Tied { uid: number; at: Vec3 }
/** The key that holds how much bigger than its model an entity is. */
export const SCALE = /^(modelscale|uniformscale)$/i;
export const scaleOf = (e: Entity): Vec3 => sizeOf(keyOf(e, 'modelscale') ?? keyOf(e, 'uniformscale'));

/** Three directions and a place that move exactly as the object does. */
function frameOf(d: Doc, uid: number): Mat | null {
  let o = d.objects.get(uid); const kid = o?.kind === 'entity' ? [...(d.kids.get(uid) ?? [])][0] : undefined; if (kid !== undefined) o = d.objects.get(kid);
  if (!o) return null;
  if (o.kind === 'entity') { const m = anglesToMat(anglesOf(o)), p = originOf(o), s = scaleOf(o); return m.map((x, i) => (i % 4 === 3 ? p[(i - 3) / 4] ?? 0 : x * s[i % 4])) as Mat; }
  const [p, a, b] = o.sides[0].plane, u = sub(a, p), v = sub(b, p), n = cross(u, v); let w: Vec3 | null = null, far = 1e-6;
  for (const s of o.sides) for (const q of s.plane) { const k = Math.abs(dot(sub(q, p), n)); if (k > far) { far = k; w = sub(q, p); } }
  return w && [u[0], v[0], w[0], p[0], u[1], v[1], w[1], p[1], u[2], v[2], w[2], p[2]];
}
export function tie(d: Doc, uids: Iterable<number>, at: Vec3): Tied | null {
  for (const uid of uids) { const m = frameOf(d, uid); if (!m || Math.abs(det(m)) < 1e-9) continue; const t: Mat = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0]; return { uid, at: applyInvT(t, sub(at, [m[3], m[7], m[11]])) }; }
  return null;
}
export function untie(d: Doc, t: Tied): Vec3 | null { const m = frameOf(d, t.uid); return m && applyPoint(m, t.at).map((x) => Math.round(x * 1e4) / 1e4) as Vec3; }
/** A box with directions of its own. */
export interface Turned { at: Vec3; dirs: [Vec3, Vec3, Vec3]; half: Vec3 }
export const turnedMat = (b: Turned): Mat => [b.dirs[0][0], b.dirs[1][0], b.dirs[2][0], b.at[0], b.dirs[0][1], b.dirs[1][1], b.dirs[2][1], b.at[1], b.dirs[0][2], b.dirs[1][2], b.dirs[2][2], b.at[2]];
export const faceMid = (b: Turned, i: number, s: number): Vec3 => add(b.at, b.dirs[i].map((x) => x * b.half[i] * s) as Vec3);
