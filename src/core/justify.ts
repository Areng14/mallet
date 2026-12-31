import type { Vec3 } from './math';
import type { Side } from './model';
import { uvAt } from './solid';

/** The part of a texture that some points of a face show, in pixels. */
export function spanOf(s: Side, pts: Vec3[]) { const p = pts.map((q) => uvAt(s, q)), us = p.map((q) => q[0]), vs = p.map((q) => q[1]); return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) }; }
export type Just = 'fit' | 'l' | 'r' | 't' | 'b' | 'c';
/** Stretches a texture over some points, `times` times each way, or lines it up with one of their edges. */
export function justify(s: Side, pts: Vec3[], [w, t]: [number, number], how: Just, times: [number, number] = [1, 1]): Side {
  const b = spanOf(s, pts);
  if (how === 'fit') { const k = { ...s, u: { ...s.u, scale: s.u.scale * (b.u1 - b.u0) / w / times[0], shift: 0 }, v: { ...s.v, scale: s.v.scale * (b.v1 - b.v0) / t / times[1], shift: 0 } }, c = spanOf(k, pts); return { ...k, u: { ...k.u, shift: -c.u0 }, v: { ...k.v, shift: -c.v0 } }; }
  const u = how === 'l' ? -b.u0 : how === 'r' ? w - b.u1 : how === 'c' ? w / 2 - (b.u0 + b.u1) / 2 : 0, v = how === 't' ? -b.v0 : how === 'b' ? t - b.v1 : how === 'c' ? t / 2 - (b.v0 + b.v1) / 2 : 0;
  return { ...s, u: { ...s.u, shift: s.u.shift + u }, v: { ...s.v, shift: s.v.shift + v } };
}
