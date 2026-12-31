import { add, cross, dot, len, mul, norm, sub, type Vec3 } from './math';
import type { Side, Solid } from './model';
import { type Plane, geoOf, uvAt } from './solid';

const r6 = (v: Vec3): Vec3 => v.map((x) => Math.round(x * 1e6) / 1e6 + 0) as Vec3, r4 = (x: number) => Math.round(x * 1e4) / 1e4 + 0;
/** Shifts a texture so the same spot of it lands on `to` as was at `from` before. */
function pin(s: Side, was: [number, number], at: Vec3): Side { const now = uvAt(s, at); return { ...s, u: { ...s.u, shift: r4(s.u.shift + was[0] - now[0]) }, v: { ...s.v, shift: r4(s.v.shift + was[1] - now[1]) } }; }
/** Slides a texture by a distance in the map. */
export const slide = (s: Side, by: Vec3): Side => ({ ...s, u: { ...s.u, shift: r4(s.u.shift - dot(by, s.u.axis) / s.u.scale) }, v: { ...s.v, shift: r4(s.v.shift - dot(by, s.v.axis) / s.v.scale) } });
/** Makes a texture bigger or smaller around a point. */
export const scaleAt = (s: Side, p: Vec3, kx: number, ky = kx): Side => pin({ ...s, u: { ...s.u, scale: r4(s.u.scale * kx) || s.u.scale }, v: { ...s.v, scale: r4(s.v.scale * ky) || s.v.scale } }, uvAt(s, p), p);
/** Turns a texture around a point, in degrees. */
export function turnAt(s: Side, p: Vec3, deg: number): Side {
  const n = norm(cross(s.u.axis, s.v.axis)), a = deg * Math.PI / 180, r = (v: Vec3) => r6(add(mul(v, Math.cos(a)), mul(cross(n, v), Math.sin(a))));
  return pin({ ...s, u: { ...s.u, axis: r(s.u.axis) }, v: { ...s.v, axis: r(s.v.axis) }, rotation: r4(((s.rotation + deg) % 360 + 360) % 360) }, uvAt(s, p), p);
}
export const flipAt = (s: Side, p: Vec3, x: boolean): Side => scaleAt(s, p, x ? -1 : 1, x ? 1 : -1);
export const middle = (poly: Vec3[]): Vec3 => mul(poly.reduce(add, [0, 0, 0] as Vec3), 1 / poly.length);

export interface Ref { uid: number; side: number }
/** Faces that lie flat against each other and touch, starting from one. */
export function flatArea(solids: Iterable<Solid>, from: Ref, sameMaterial: boolean): Ref[] {
  const all: { ref: Ref; poly: Vec3[]; mat: string }[] = []; let start: { ref: Ref; poly: Vec3[]; mat: string } | undefined, p: Plane | undefined;
  const list = [...solids]; for (const s of list) if (s.uid === from.uid) p = geoOf(s).planes[from.side]; if (!p) return [];
  for (const s of list) { const g = geoOf(s); g.planes.forEach((q, i) => { if (dot(q.n, p!.n) < 0.9999 || Math.abs(q.d - p!.d) > 0.1 || g.faces[i].length < 3) return; const x = { ref: { uid: s.uid, side: i }, poly: g.faces[i], mat: s.sides[i].material.toLowerCase() }; all.push(x); if (s.uid === from.uid && i === from.side) start = x; }); }
  if (!start) return [];
  const out = [start], left = new Set(all.filter((x) => x !== start && (!sameMaterial || x.mat === start!.mat)));
  for (let k = 0; k < out.length; k++) for (const x of left) if (touch(out[k].poly, x.poly, p.n)) { left.delete(x); out.push(x); }
  return out.map((x) => x.ref);
}
/** Whether two flat shapes on the same plane share part of an edge or overlap. */
export function touch(a: Vec3[], b: Vec3[], n: Vec3): boolean {
  for (const [p, q] of [[a, b], [b, a]]) for (let i = 0; i < p.length; i++) {
    const e = sub(p[(i + 1) % p.length], p[i]); if (len(e) < 0.01) continue; const out = norm(cross(e, n)), lim = dot(out, p[i]);
    if (Math.min(...q.map((v) => dot(out, v))) > lim + 0.1) return false;
  }
  // Meeting at just a corner does not count.
  const e = norm(sub(a[1], a[0])), f = cross(n, e), span = (d: Vec3) => { const x = a.map((v) => dot(v, d)), y = b.map((v) => dot(v, d)); return Math.min(Math.max(...x), Math.max(...y)) - Math.max(Math.min(...x), Math.min(...y)); };
  return span(e) > 0.5 || span(f) > 0.5;
}
