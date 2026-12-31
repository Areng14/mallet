import { add, cross, dist, lerp, mul, norm, sub, type Vec3 } from './math';
import type { Disp } from './model';

/** The flat grid under a displacement. `poly` is counter-clockwise; VMF counts corners the other way. */
export function dispFlat(d: Disp, poly: Vec3[]): Vec3[] {
  const q = [...poly].reverse();
  let k = 0;
  q.forEach((p, i) => { if (dist(p, d.start) < dist(q[k], d.start)) k = i; });
  const [a, b, c, e] = [0, 1, 2, 3].map((i) => q[(k + i) % 4]);
  const n = 2 ** d.power, out: Vec3[] = [];
  for (let i = 0; i <= n; i++) { const l = lerp(a, b, i / n), r = lerp(e, c, i / n); for (let j = 0; j <= n; j++) out.push(lerp(l, r, j / n)); }
  return out;
}
export function dispPoints(d: Disp, poly: Vec3[], normal: Vec3): Vec3[] {
  return dispFlat(d, poly).map((p, i) => add(add(add(p, mul(d.normals[i], d.distances[i])), d.offsets[i]), mul(normal, d.elevation)));
}
/** Counter-clockwise triangles over the grid, with the diagonal switching each quad as the engine does. */
export function dispTris(power: number): number[] {
  const n = 2 ** power, w = n + 1, t: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = i * w + j, b = a + 1, c = a + w, e = c + 1;
    if ((i + j) % 2 === 0) t.push(a, b, e, a, e, c); else t.push(a, b, c, b, e, c);
  }
  return t;
}
export function dispNormals(pts: Vec3[], tris: number[]): Vec3[] {
  const out: Vec3[] = pts.map(() => [0, 0, 0]);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]], n = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
    for (const k of [a, b, c]) out[k] = add(out[k], n);
  }
  return out.map(norm);
}
export function newDisp(poly: Vec3[], power: number): Disp {
  const c = (2 ** power + 1) ** 2, zero = (): Vec3[] => Array.from({ length: c }, () => [0, 0, 0] as Vec3);
  return { power, start: poly[0], elevation: 0, subdiv: 0, flags: '0', normals: zero(), distances: new Array(c).fill(0), offsets: zero(), offsetNormals: zero(), alphas: new Array(c).fill(0), tags: new Array(2 * 4 ** power).fill(9), extra: [{ key: 'allowed_verts', kids: [{ key: '10', value: '-1 -1 -1 -1 -1 -1 -1 -1 -1 -1' }] }] };
}
export type Brush = 'raise' | 'lower' | 'smooth' | 'flatten' | 'paint' | 'erase';
