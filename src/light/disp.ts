import { type Bsp, type DispInfo, dispVerts } from '../core/bsp';
import { dispNormals, dispTris } from '../core/disp';
import { add, dist, lerp, mul, norm, type Vec3 } from '../core/math';
import type { FaceFrame } from './luxels';

export interface DispSurface { face: number; index: number; power: number; pts: Vec3[]; normals: Vec3[]; tris: number[]; at(u: number, v: number): { pos: Vec3; normal: Vec3 } }

/** Displacement meshes. Points run along the edge from corner 0 to corner 3 first, starting at the corner nearest `start`. */
export function dispSurfaces(b: Bsp, D: DispInfo[], fr: (FaceFrame | null)[]): DispSurface[] {
  if (!D.length) return [];
  const V = dispVerts(b), out: DispSurface[] = [];
  D.forEach((d, index) => {
    const f = fr[d.face];
    if (!f || f.poly.length !== 4) return;
    let k = 0;
    f.poly.forEach((p, i) => { if (dist(p, d.start) < dist(f.poly[k], d.start)) k = i; });
    const [p0, p1, p2, p3] = [0, 1, 2, 3].map((i) => f.poly[(k + i) % 4]), n = 2 ** d.power, w = n + 1, pts: Vec3[] = [];
    for (let i = 0; i <= n; i++) { const l = lerp(p0, p1, i / n), r = lerp(p3, p2, i / n); for (let j = 0; j <= n; j++) { const v = V[d.firstVert + i * w + j], o = lerp(l, r, j / n), q = v ? add(o, mul(v.vec, v.dist)) : o; pts.push(q.every(Number.isFinite) ? q : o); } }
    // Winding here runs clockwise, so swap to face outward.
    const t = dispTris(d.power), tris: number[] = [];
    for (let i = 0; i < t.length; i += 3) tris.push(t[i], t[i + 2], t[i + 1]);
    let nor = dispNormals(pts, tris);
    if (nor.reduce((s, q) => s + q[0] * f.normal[0] + q[1] * f.normal[1] + q[2] * f.normal[2], 0) < 0) { for (let i = 0; i < tris.length; i += 3) { const q = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = q; } nor = nor.map((q) => mul(q, -1)); }
    out.push({ face: d.face, index, power: d.power, pts, normals: nor, tris, at: () => { throw new Error(); } });
  });
  // Neighbouring displacements share their edge normals.
  const at = new Map<string, { o: DispSurface; i: number }[]>();
  for (const o of out) { const n = 2 ** o.power, w = n + 1; o.pts.forEach((p, i) => { const r = Math.floor(i / w), c = i % w; if (r && c && r < n && c < n) return; const q = p.map((v) => Math.round(v * 4)).join(), l = at.get(q); if (l) l.push({ o, i }); else at.set(q, [{ o, i }]); }); }
  for (const l of at.values()) if (l.length > 1) { const s = norm(l.reduce((a, x) => add(a, x.o.normals[x.i]), [0, 0, 0] as Vec3)); for (const x of l) x.o.normals[x.i] = s; }
  for (const o of out) {
    const n = 2 ** o.power, w = n + 1, flat = fr[o.face]!.normal;
    // `u` follows lightmap s and `v` lightmap t, whichever way the surface was started.
    o.at = (u, v) => {
      const x = Math.min(n - 1, Math.floor(u * n)), y = Math.min(n - 1, Math.floor(v * n)), fx = u * n - x, fy = v * n - y, i = y * w + x;
      const mix = (a: Vec3[]): Vec3 => {
        const p00 = a[i], p10 = a[i + 1], p01 = a[i + w], p11 = a[i + w + 1];
        // Follow the triangles, not a smooth patch.
        if ((x + y) % 2 === 0) return fx >= fy ? add(lerp(p00, p10, fx), mul(add(p11, mul(p10, -1)), fy)) : add(lerp(p00, p01, fy), mul(add(p11, mul(p01, -1)), fx));
        return fx + fy <= 1 ? add(add(p00, mul(add(p10, mul(p00, -1)), fx)), mul(add(p01, mul(p00, -1)), fy)) : add(add(p11, mul(add(p01, mul(p11, -1)), 1 - fx)), mul(add(p10, mul(p11, -1)), 1 - fy));
      };
      // Ground pulled together into a line or a point has no normal there. A ray cannot start without one.
      const m = norm(mix(o.normals)); return { pos: mix(o.pts), normal: m[0] || m[1] || m[2] ? m : flat };
    };
  }
  return out;
}
