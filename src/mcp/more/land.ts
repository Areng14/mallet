// Terrain as heights above the ground plan: pure math for the terrain and scatter tools.
import { dispNormals, dispPoints, dispTris, newDisp } from '../../core/disp';
import { add, cross, dist, dot, lerp, mul, norm, sub, type Vec3 } from '../../core/math';
import type { Disp, Solid } from '../../core/model';
import { geoOf } from '../../core/solid';
import { withPoints } from '../../core/terrain';

type P2 = [number, number];
/** One terrain face with its points in place. `up`: it is ground, so its points move straight up and down. */
export interface Face { s: Solid; i: number; w: number; poly: Vec3[]; n: Vec3; up: boolean; pts: Vec3[]; al: number[]; tris: number[]; ch: boolean }
export const facesOf = (s: Solid): Face[] => {
  const g = geoOf(s);
  return s.sides.flatMap((x, i) => (x.disp && g.faces[i].length === 4 ? [{ s, i, w: 2 ** x.disp.power + 1, poly: g.faces[i], n: g.planes[i].n, up: g.planes[i].n[2] > 0.5, pts: dispPoints(x.disp, g.faces[i], g.planes[i].n), al: x.disp.alphas.slice(), tris: dispTris(x.disp.power), ch: false }] : []));
};
/** The brushes again, with the points and paint of their changed faces. */
export function finish(faces: Face[]): Solid[] {
  const out = new Map<number, Solid>();
  for (const f of faces) if (f.ch) { const s = out.get(f.s.uid) ?? f.s, sides = s.sides.slice(); sides[f.i] = { ...sides[f.i], disp: { ...withPoints(sides[f.i].disp!, f.poly, f.n, f.pts), alphas: f.al } }; out.set(s.uid, { ...s, sides }); }
  return [...out.values()];
}
const deg = (c: number) => Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
/** How steep the ground is at each point, in degrees. 0 is level. */
export const slopes = (f: Face) => dispNormals(f.pts, f.tris).map((n) => deg(n[2]));
export const steepness = (n: Vec3) => deg(n[2]);
export const range = (l: number[]) => ({ min: l.reduce((a, b) => Math.min(a, b), Infinity), max: l.reduce((a, b) => Math.max(a, b), -Infinity) });

export interface Spot { z: number; n: Vec3; a: number; f: Face }
/** Finds the terrain above or below places on the ground plan. Made for one state of the faces. */
export function looker(faces: Face[]) {
  const l = faces.map((f) => ({ f, x: range(f.pts.map((p) => p[0])), y: range(f.pts.map((p) => p[1])) })), E = 1e-3;
  /** The highest surface at x, y that is not above `top`. */
  return (x: number, y: number, top = Infinity): Spot | null => {
    let best: Spot | null = null;
    for (const { f, x: bx, y: by } of l) {
      if (x < bx.min - E || x > bx.max + E || y < by.min - E || y > by.max + E) continue;
      for (let k = 0; k < f.tris.length; k += 3) {
        const [i, j, m] = [f.tris[k], f.tris[k + 1], f.tris[k + 2]], a = f.pts[i], b = f.pts[j], c = f.pts[m], d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
        if (Math.abs(d) < 1e-6) continue;
        const v = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / d, w = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / d;
        if (v < -E || w < -E || v + w > 1 + E) continue;
        const z = a[2] + (b[2] - a[2]) * v + (c[2] - a[2]) * w; if (z > top || best && z <= best.z) continue;
        best = { z, n: norm(cross(sub(b, a), sub(c, a))), a: f.al[i] + (f.al[j] - f.al[i]) * v + (f.al[m] - f.al[i]) * w, f };
      }
    }
    return best;
  };
}

/** Numbers that look random but are the same for the same seed. */
export function dice(seed: number) { let a = Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bd1e995; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ease = (t: number) => t * t * (3 - 2 * t);
const at = (x: number, y: number, seed: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed | 0, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 2147483648 - 1; };
/** Smooth bumps between -1 and 1, about `size` units wide, with finer ones on top. */
export function noise(x: number, y: number, size: number, seed: number): number {
  let sum = 0, all = 0;
  for (let o = 0, k = 1; o < 3; o++, k /= 2.2) {
    const s = size / 2 / 2 ** o, u = x / s, v = y / s, i = Math.floor(u), j = Math.floor(v), a = ease(u - i), b = ease(v - j), q = (p: number, r: number) => at(i + p, j + r, seed + o * 101);
    sum += k * ((q(0, 0) * (1 - a) + q(1, 0) * a) * (1 - b) + (q(0, 1) * (1 - a) + q(1, 1) * a) * b); all += k;
  }
  return sum / all;
}

export type Mode = 'raise' | 'lower' | 'smooth' | 'flatten' | 'rough' | 'paint' | 'erase';
/** One pull along a line of points. Places with two numbers count on the ground plan, whatever height the ground has there. */
export interface Stroke { mode: Mode; path: (P2 | Vec3)[]; radius: number; amount: number; hard: number; level?: number; seed: number }
/** Runs a stroke over the faces and returns how many points it reached. Where strokes cross or a path bends, a point still moves only once. */
export function stroke(faces: Face[], b: Stroke): number {
  const flat = b.path[0].length === 2, line = b.path.map((p) => [p[0], p[1], p[2] ?? 0] as Vec3), inner = b.radius * Math.min(b.hard, 0.999); let hit = 0;
  const weight = (p: Vec3) => {
    const q: Vec3 = flat ? [p[0], p[1], 0] : p; let far = dist(q, line[0]);
    for (let i = 1; i < line.length; i++) { const d = sub(line[i], line[i - 1]), l = dot(d, d), t = l ? Math.max(0, Math.min(1, dot(sub(q, line[i - 1]), d) / l)) : 0; far = Math.min(far, dist(q, add(line[i - 1], mul(d, t)))); }
    return far <= inner ? 1 : far >= b.radius ? 0 : ease(1 - (far - inner) / (b.radius - inner));
  };
  const todo = faces.filter((f) => !flat || f.up).map((f) => ({ f, k: f.pts.map(weight) })).filter((x) => x.k.some((k) => k));
  const start = b.mode === 'flatten' && b.level === undefined && flat ? looker(faces.filter((f) => f.up))(line[0][0], line[0][1])?.z : undefined, level = b.level ?? start ?? line[0][2];
  for (const { f, k } of todo) {
    hit += k.filter((x) => x).length; f.ch = true;
    if (b.mode === 'paint' || b.mode === 'erase') { f.al = f.al.map((a, i) => Math.max(0, Math.min(255, a + (b.mode === 'paint' ? 1 : -1) * k[i] * b.amount))); continue; }
    const up: Vec3 = f.up ? [0, 0, 1] : f.n;
    if (b.mode === 'smooth') { for (let n = 0; n < b.amount; n++) f.pts = smooth(f, k); continue; }
    f.pts = f.pts.map((p, i) => {
      if (!k[i]) return p;
      if (b.mode === 'flatten') return add(p, mul(up, k[i] * (f.up ? level - p[2] : dot(sub(line[0], p), f.n))));
      return add(p, mul(up, k[i] * b.amount * (b.mode === 'raise' ? 1 : b.mode === 'lower' ? -1 : f.up ? noise(p[0], p[1], 160, b.seed) : noise(p[0] + p[1], p[2], 160, b.seed))));
    });
  }
  return hit;
}
function smooth({ pts, w }: Face, k: number[]): Vec3[] {
  return pts.map((p, i) => {
    if (!k[i]) return p; const r = Math.floor(i / w), c = i % w, nb: Vec3[] = [];
    // On an edge only the neighbors along it count, so the border stays where it is.
    for (const [a, e] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) if (a >= 0 && e >= 0 && a < w && e < w && !((r === 0 || r === w - 1) && a !== r) && !((c === 0 || c === w - 1) && e !== c)) nb.push(pts[a * w + e]);
    return nb.length < 2 ? p : lerp(p, mul(nb.reduce(add, [0, 0, 0] as Vec3), 1 / nb.length), k[i]);
  });
}

export interface Area { min: P2; max: P2 }
export interface Heights { set?: number; slope?: { from: Vec3; to: Vec3; width?: number }; grid?: (number | null)[][]; relative?: boolean; noise?: { height: number; size: number; seed: number }; add?: number }
/** Gives ground points new heights worked out from where they are. Returns how many it reached. `fade` softens the way into the area. */
export function heights(faces: Face[], h: Heights, area: Area | undefined, fade: number): number {
  let hit = 0; const E = 0.05;
  for (const f of faces) {
    if (!f.up) continue; let ch = false;
    const pts = f.pts.map((p) => {
      let k = 1, z: number | null = p[2]; const [x, y] = p;
      if (area) { const d = Math.min(x - area.min[0], area.max[0] - x, y - area.min[1], area.max[1] - y); if (d < -E) return p; if (fade) k = ease(Math.max(0, Math.min(1, d / fade))); }
      if (h.set !== undefined) z = h.set;
      else if (h.slope) {
        const { from: a, to: b, width } = h.slope, d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]), t = ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (l * l), side = Math.abs((x - a[0]) * d[1] - (y - a[1]) * d[0]) / l;
        if (width !== undefined) { const past = Math.max(side - width / 2, -t * l, (t - 1) * l); if (past > (fade || E)) return p; if (past > 0 && fade) k *= ease(1 - past / fade); }
        z = a[2] + (b[2] - a[2]) * Math.max(0, Math.min(1, t));
      } else if (h.grid && area) {
        // Rows run from north to south like a map, and each row from west to east.
        const g = h.grid, u = Math.max(0, Math.min(1, (x - area.min[0]) / (area.max[0] - area.min[0]))) * (g[0].length - 1), v = Math.max(0, Math.min(1, (area.max[1] - y) / (area.max[1] - area.min[1]))) * (g.length - 1), i = Math.min(g[0].length - 2, Math.floor(u)), j = Math.min(g.length - 2, Math.floor(v)), a = u - i, b = v - j;
        z = 0; for (const [r, c, q] of [[j, i, (1 - a) * (1 - b)], [j, i + 1, a * (1 - b)], [j + 1, i, (1 - a) * b], [j + 1, i + 1, a * b]] as const) if (q > 1e-6) { const o = g[r][c]; z = o === null || z === null ? null : z + o * q; }
        if (z === null) return p; if (h.relative) z += p[2];
      }
      if (h.noise) z += h.noise.height * noise(x, y, h.noise.size, h.noise.seed);
      z += h.add ?? 0; hit++; const to = p[2] + (z - p[2]) * k; if (Math.abs(to - p[2]) < 1e-6) return p;
      ch = true; return [x, y, to] as Vec3;
    });
    if (ch) { f.pts = pts; f.ch = true; }
  }
  return hit;
}
/** The same surface on a finer or coarser grid. */
export function resample(d: Disp, poly: Vec3[], n: Vec3, power: number): Disp {
  const w = 2 ** d.power, to = 2 ** power, old = dispPoints(d, poly, n), fresh = { ...newDisp(poly, power), start: d.start, flags: d.flags }, pts: Vec3[] = [], alphas: number[] = [];
  for (let i = 0; i <= to; i++) for (let j = 0; j <= to; j++) {
    const y = i / to * w, x = j / to * w, r = Math.min(w - 1, Math.floor(y)), c = Math.min(w - 1, Math.floor(x)), u = y - r, v = x - c, a = r * (w + 1) + c, b = a + 1, q = a + w + 1, e = q + 1;
    // The two halves of the square the point falls in, cut the way the game cuts it.
    const l: [number, number][] = (r + c) % 2 === 0 ? (v >= u ? [[a, 1 - v], [b, v - u], [e, u]] : [[a, 1 - u], [q, u - v], [e, v]]) : u + v <= 1 ? [[a, 1 - u - v], [b, v], [q, u]] : [[e, u + v - 1], [q, 1 - v], [b, 1 - u]];
    pts.push(l.reduce((s, [k, m]) => add(s, mul(old[k], m)), [0, 0, 0] as Vec3)); alphas.push(l.reduce((s, [k, m]) => s + d.alphas[k] * m, 0));
  }
  return { ...withPoints(fresh, poly, n, pts), alphas };
}
/** How wide the squares of a face are, about. */
export const square = (f: Face) => Math.max(...f.poly.map((p, i) => dist(p, f.poly[(i + 1) % 4]))) / (f.w - 1);
