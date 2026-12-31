export type Vec3 = [number, number, number];
/** Row-major 3x4 affine transform: p' = A p + t. */
export type Mat = [number, number, number, number, number, number, number, number, number, number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const norm = (a: Vec3): Vec3 => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
export const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const snap = (v: number, g: number) => Math.round(v / g) * g + 0;
export const snap3 = (v: Vec3, g: number): Vec3 => [snap(v[0], g), snap(v[1], g), snap(v[2], g)];

export interface Box { min: Vec3; max: Vec3 }
export const emptyBox = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
export function growBox(b: Box, p: Vec3) {
  for (let i = 0; i < 3; i++) { if (p[i] < b.min[i]) b.min[i] = p[i]; if (p[i] > b.max[i]) b.max[i] = p[i]; }
}
export function unionBox(b: Box, o: Box) { if (validBox(o)) { growBox(b, o.min); growBox(b, o.max); } }
export const validBox = (b: Box) => b.min[0] <= b.max[0];
export const boxCenter = (b: Box): Vec3 => mul(add(b.min, b.max), 0.5);
export const boxSize = (b: Box): Vec3 => sub(b.max, b.min);
export const boxCorners = (b: Box): Vec3[] => {
  const o: Vec3[] = [];
  for (let i = 0; i < 8; i++) o.push([i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
  return o;
};

export const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export const translation = (t: Vec3): Mat => [1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2]];
export const applyVec = (m: Mat, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];
export const applyPoint = (m: Mat, p: Vec3): Vec3 => { const v = applyVec(m, p); return [v[0] + m[3], v[1] + m[7], v[2] + m[11]]; };
export function compose(a: Mat, b: Mat): Mat {
  const r = new Array(12) as unknown as Mat;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
    r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0);
  }
  return r;
}
export const about = (m: Mat, c: Vec3): Mat => compose(translation(c), compose(m, translation(mul(c, -1))));
export const scaling = (s: Vec3): Mat => [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0];
/** Right-handed rotation about a main axis, in degrees. Exact at multiples of 90. */
/** Turns straight up into another direction, by the shortest way. */
export function tilted(n: Vec3): Mat { if (n[2] < -0.9999) return rotation(0, 180); const x = -n[1], y = n[0], c = n[2], k = 1 / (1 + c); return [c + x * x * k, x * y * k, y, 0, x * y * k, c + y * y * k, -x, 0, -y, x, c, 0]; }
export function rotation(axis: number, deg: number): Mat {
  const q = ((deg % 360) + 360) % 360;
  let c = Math.cos(q * Math.PI / 180), s = Math.sin(q * Math.PI / 180);
  if (q % 90 === 0) { c = Math.round(c); s = Math.round(s); }
  const m = [...IDENT] as Mat, u = (axis + 1) % 3, v = (axis + 2) % 3;
  m[u * 4 + u] = c; m[u * 4 + v] = -s; m[v * 4 + u] = s; m[v * 4 + v] = c;
  return m;
}
export const det = (m: Mat) =>
  m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
/** Multiplies by the inverse transpose of the linear part (how plane normals and texture axes move). */
export function applyInvT(m: Mat, v: Vec3): Vec3 {
  const d = det(m);
  const c0: Vec3 = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8]];
  const c1: Vec3 = [m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9]];
  const c2: Vec3 = [m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]];
  return [dot(c0, v) / d, dot(c1, v) / d, dot(c2, v) / d];
}
/** Source angles (pitch yaw roll, degrees) to a rotation. */
export function anglesToMat(a: Vec3): Mat {
  const [p, y, r] = a.map((d) => d * Math.PI / 180);
  const sp = Math.sin(p), cp = Math.cos(p), sy = Math.sin(y), cy = Math.cos(y), sr = Math.sin(r), cr = Math.cos(r);
  return [cp * cy, sr * sp * cy - cr * sy, cr * sp * cy + sr * sy, 0,
    cp * sy, sr * sp * sy + cr * cy, cr * sp * sy - sr * cy, 0,
    -sp, sr * cp, cr * cp, 0];
}
export function matToAngles(m: Mat): Vec3 {
  const fx = m[0], fy = m[4], fz = m[8], lx = m[1], ly = m[5], lz = m[9], uz = m[10];
  const xy = Math.hypot(fx, fy), D = 180 / Math.PI;
  const out: Vec3 = xy > 0.001
    ? [Math.atan2(-fz, xy) * D, Math.atan2(fy, fx) * D, Math.atan2(lz, uz) * D]
    : [Math.atan2(-fz, xy) * D, Math.atan2(-lx, ly) * D, 0];
  return out.map((v) => { const n = ((v % 360) + 360) % 360; const r = Math.round(n * 1e4) / 1e4; return r === 360 ? 0 : r; }) as Vec3;
}
export const parseVec = (s: string | undefined): Vec3 => {
  const n = (s ?? '').trim().split(/\s+/).map(Number);
  return [n[0] || 0, n[1] || 0, n[2] || 0];
};
export const num = (n: number) => { const r = Math.round(n * 1e6) / 1e6; return String(r === 0 ? 0 : r); };
export const vecStr = (v: Vec3) => v.map(num).join(' ');

/** Named directions as Source angles. North is up in the top view. */
export const COMPASS: [string, string][] = [['Up', '-90 0 0'], ['Down', '90 0 0'], ['North', '0 90 0'], ['South', '0 270 0'], ['East', '0 0 0'], ['West', '0 180 0']];
/** Which way angles point. */
export const aimOf = (s: string): Vec3 => { const m = anglesToMat(parseVec(s)); return [m[0], m[4], m[8]]; };
/** The name of a direction, if it is straight along an axis. */
export const compass = (s: string) => { const a = aimOf(s); return COMPASS.find(([, v]) => dot(aimOf(v), a) > 0.99999)?.[0]; };
