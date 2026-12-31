import { add, compose, dist, IDENT, lerp, type Mat, norm, rotation, sub, translation, type Vec3 } from './math';

export type Facing = 'same' | 'turn' | 'tilt';
export interface Along { /** Distance from one copy to the next. */ every: number; /** Goes in a smooth curve through the points. */ curve: boolean; facing: Facing; /** Changes the distance a little, so the last copy sits on the last point. */ fit: boolean }
/** No path makes more copies than this. */
export const MOST = 500;

/** The line through the points, as many short straight pieces. */
export function lineOf(points: Vec3[], curve: boolean): Vec3[] {
  const p = points.filter((x, i) => !i || dist(x, points[i - 1]) > 0.01); if (!curve || p.length < 3) return p;
  // Catmull-Rom with even spacing of its knots by distance, so it never loops at close points.
  const out: Vec3[] = [p[0]], end = (a: Vec3, b: Vec3) => add(a, sub(a, b));
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i - 1] ?? end(p[0], p[1]), b = p[i], c = p[i + 1], d = p[i + 2] ?? end(c, b), k = (x: Vec3, y: Vec3) => Math.sqrt(dist(x, y)), t1 = k(a, b), t2 = t1 + k(b, c), t3 = t2 + k(c, d), mix = (x: Vec3, y: Vec3, s: number, e: number, t: number) => lerp(x, y, (t - s) / (e - s)), n = Math.max(8, Math.min(64, Math.ceil(dist(b, c) / 8)));
    for (let j = 1; j <= n; j++) { const t = t1 + (t2 - t1) * j / n, q1 = mix(a, b, 0, t1, t), q2 = mix(b, c, t1, t2, t), q3 = mix(c, d, t2, t3, t); out.push(j === n ? c : mix(mix(q1, q2, 0, t2, t), mix(q2, q3, t1, t3, t), t1, t2, t)); }
  }
  return out;
}
export const lengthOf = (l: Vec3[]) => l.reduce((n, p, i) => (i ? n + dist(p, l[i - 1]) : 0), 0);
/** Where things sit along a line, the first at its start, and which way the line goes there. */
export function stops(l: Vec3[], every: number, fit: boolean): { at: Vec3; dir: Vec3 }[] {
  const total = lengthOf(l); if (l.length < 2 || !(every > 0) || total < 0.01) return [];
  const n = Math.min(MOST, fit ? Math.max(1, Math.round(total / every)) : Math.floor(total / every + 1e-6)), step = fit ? total / Math.max(1, Math.round(total / every)) : every, out: { at: Vec3; dir: Vec3 }[] = [];
  const at = (s: number): { p: Vec3; i: number } => { let left = s; for (let i = 1; i < l.length; i++) { const d = dist(l[i - 1], l[i]); if (left <= d || i === l.length - 1) return { p: lerp(l[i - 1], l[i], d ? Math.min(1, left / d) : 0), i }; left -= d; } return { p: l[0], i: 1 }; };
  // The direction is taken a little to both sides, so a thing on a corner faces between its two legs.
  const near = Math.min(step / 4, 8);
  for (let k = 0; k <= n; k++) { const s = Math.min(total, k * step), { p, i } = at(s), a = at(Math.max(0, s - near)).p, b = at(Math.min(total, s + near)).p; out.push({ at: p, dir: dist(a, b) > 0.001 ? norm(sub(b, a)) : norm(sub(l[i], l[i - 1])) }); }
  return out;
}
const DEG = 180 / Math.PI;
const frame = (d: Vec3, tilt: boolean): Mat => { const flat = Math.hypot(d[0], d[1]), yaw = flat > 1e-4 ? Math.atan2(d[1], d[0]) * DEG : 0; return tilt ? compose(rotation(2, yaw), rotation(1, -Math.atan2(d[2], flat) * DEG)) : rotation(2, yaw); };
const flip = (m: Mat): Mat => [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0];
/** How each copy moves, for a thing that stands at the first point. The thing itself is not among them. */
export function copiesAlong(points: Vec3[], o: Along): Mat[] {
  const l = stops(lineOf(points, o.curve), o.every, o.fit); if (l.length < 2) return [];
  const from = l[0], back = flip(frame(from.dir, o.facing === 'tilt')), home = translation([-from.at[0], -from.at[1], -from.at[2]]);
  return l.slice(1).map((s) => compose(translation(s.at), compose(o.facing === 'same' ? IDENT : compose(frame(s.dir, o.facing === 'tilt'), back), home)));
}
