import { add, cross, dot, len, mul, norm, sub, type Vec3 } from './math';

// Valve's text format for shapes and animations.

/** The model tool turns everything a quarter to the left, so what goes in is turned to the right. */
export const turned = (v: number[]): Vec3 => [v[1], -v[0], v[2]];
export const unturned = (v: number[]): Vec3 => [-v[1], v[0], v[2]];
export const num = (x: number) => String(Math.round(x * 1e6) / 1e6 + 0);
export const ONE_BONE = 'version 1\nnodes\n0 "static_prop" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\n';
/** One corner of a triangle. `skin` names the bones that carry it, when it is not just `bone`. */
export const corner = (p: number[], n: number[], u: number, v: number, bone = 0, skin: [number, number][] = []) => `${bone} ${p.map(num).join(' ')} ${n.map(num).join(' ')} ${num(u)} ${num(1 - v)}${skin.length > 1 ? ` ${skin.length} ${skin.map(([b, w]) => `${b} ${num(w)}`).join(' ')}` : ''}`;
/** The outside of a cloud of points as triangles that face out. Null for points that lie in one plane. */
export function wrap(p: Vec3[]): [number, number, number][] | null {
  const size = Math.max(...[0, 1, 2].map((a) => Math.max(...p.map((q) => q[a])) - Math.min(...p.map((q) => q[a])))), eps = size * 1e-5, far = (f: (q: Vec3) => number) => p.reduce((b, q, i) => (f(q) > f(p[b]) ? i : b), 0); if (!(size > 0)) return null;
  const a = far((q) => q[0] + q[1] * 0.1), b = far((q) => len(sub(q, p[a]))), d = norm(sub(p[b], p[a])), c = far((q) => len(cross(sub(q, p[a]), d))), n = norm(cross(d, sub(p[c], p[a]))), e = far((q) => Math.abs(dot(sub(q, p[a]), n))); if (Math.abs(dot(sub(p[e], p[a]), n)) < eps * 10) return null;
  const mid = mul(add(add(p[a], p[b]), add(p[c], p[e])), 0.25), make = (x: number, y: number, z: number) => { let m = norm(cross(sub(p[y], p[x]), sub(p[z], p[x]))); let t: [number, number, number] = [x, y, z]; if (dot(m, sub(p[x], mid)) < 0) { m = mul(m, -1); t = [x, z, y]; } return { t, n: m, d: dot(m, p[x]) }; };
  let faces = [make(a, b, c), make(a, b, e), make(a, c, e), make(b, c, e)];
  p.forEach((q, i) => {
    if (i === a || i === b || i === c || i === e) return; const seen = faces.filter((f) => dot(f.n, q) - f.d > eps); if (!seen.length) return; const edge = new Map<string, [number, number]>();
    for (const f of seen) for (let k = 0; k < 3; k++) { const x = f.t[k], y = f.t[(k + 1) % 3]; if (!edge.delete(`${y},${x}`)) edge.set(`${x},${y}`, [x, y]); } const gone = new Set(seen); faces = faces.filter((f) => !gone.has(f)); for (const [x, y] of edge.values()) faces.push(make(x, y, i));
  });
  return faces.map((f) => f.t);
}
/** Solid pieces as triangles for the model tool's collision. They are a hair smaller, each by its own amount, or the tool would join the ones that touch. Each corner has one direction, or it would take every face as a piece. */
export function solidRows(pieces: Vec3[][], place: (p: Vec3) => Vec3 = (p) => p, bone = 0): { rows: string[]; pieces: number } {
  const rows: string[] = []; let n = 0;
  for (const all of pieces) {
    const ends = (l: Vec3[]) => [0, 1, 2].map((a) => [Math.min(...l.map((p) => p[a])), Math.max(...l.map((p) => p[a]))]), flat = ends(all), gap = 0.03 + (n % 5) * 0.02;
    // The tool cannot make anything thinner than half a unit, so flat pieces are given that much.
    let pts = all; flat.forEach(([lo, hi], a) => { if (hi - lo < 0.01) pts = pts.flatMap((p) => [-0.26, 0.26].map((s) => p.map((x, i) => (i === a ? (lo + hi) / 2 + s : x)) as Vec3)); });
    const box = ends(pts), c = box.map(([lo, hi]) => (lo + hi) / 2) as Vec3; pts = pts.map((p) => p.map((x, i) => { const d = box[i][1] - box[i][0]; return d < 0.52 ? c[i] + ((x - c[i]) * 0.52) / d : d < 0.8 ? x : x - Math.sign(x - c[i]) * Math.min(gap, Math.abs(x - c[i]) / 4); }) as Vec3);
    const tris = wrap(pts); if (!tris) continue; n++; const C = place(c), row = (i: number) => { const q = place(pts[i]); return corner(q, norm(sub(q, C)), 0, 0, bone); }; for (const t of tris) rows.push('phys', row(t[0]), row(t[1]), row(t[2]));
  }
  return { rows, pieces: n };
}
/** Triangles of a text file, in the game's directions. Bones stay where the file's first frame has them, which is how the corners are written. */
export function readSMD(s: string): { mat: string; pos: number[]; nor: number[]; uv: number[] }[] {
  const l = s.split(/\r?\n/), at = l.findIndex((x) => x.trim().toLowerCase() === 'triangles'), out = new Map<string, { mat: string; pos: number[]; nor: number[]; uv: number[] }>(); if (at < 0) throw new Error('This file has no shape in it.');
  for (let i = at + 1; i + 3 < l.length; i += 4) {
    const mat = l[i].trim().replace(/^"|"$/g, ''); if (!mat || mat.toLowerCase() === 'end') break; const m = out.get(mat) ?? { mat, pos: [], nor: [], uv: [] }; out.set(mat, m);
    for (let k = 1; k < 4; k++) { const v = l[i + k].trim().split(/\s+/).map(Number); if (v.length < 9 || v.slice(0, 9).some((x) => !Number.isFinite(x))) throw new Error(`Line ${i + k + 1} of this file is not a corner.`); m.pos.push(...unturned(v.slice(1, 4))); m.nor.push(...unturned(v.slice(4, 7))); m.uv.push(v[7], 1 - v[8]); }
  }
  return [...out.values()];
}
