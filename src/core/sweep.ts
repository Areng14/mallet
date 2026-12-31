import { type Disp } from './model';
import { dispPoints, dispTris } from './disp';
import { add, type Box, cross, dot, emptyBox, growBox, lerp, norm, sub, type Vec3 } from './math';

/** Something solid in the way: a convex brush, or the raised ground on one. */
export interface Wall { box: Box; planes: { n: Vec3; d: number }[]; faces: Vec3[][]; mats: string[]; /** Size of one lightmap square on each face. The game keeps paint in squares of that size. */ grain: number[]; /** Raised ground, three corners at a time, and the side it is on. */ ground?: { side: number; tris: Vec3[] }[]; /** Only stops players. */ clip?: boolean; /** Removes gel. */ cleans?: boolean }
export interface Touch { t: number; p: Vec3; n: Vec3; wall: Wall; side: number }
export function wallOf(planes: { n: Vec3; d: number }[], faces: Vec3[][], sides: { material: string; lightmap?: number; disp?: Disp | null }[]): Wall {
  const box = emptyBox(); for (const f of faces) for (const p of f) growBox(box, p); let ground: Wall['ground'];
  sides.forEach((s, side) => { if (!s.disp || faces[side].length !== 4) return; const pts = dispPoints(s.disp, faces[side], planes[side].n), tris = dispTris(s.disp.power).map((i) => pts[i]); for (const p of tris) growBox(box, p); (ground ??= []).push({ side, tris }); });
  return { box, planes, faces, mats: sides.map((s) => s.material), grain: sides.map((s) => s.lightmap || 16), ground };
}

const CELL = 256, GAP = 1 / 32, UNIT: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** Everything solid in a map, sorted by place so that a short step only looks at what is near. */
export class Walls {
  private cells = new Map<string, Wall[]>(); private wide: Wall[] = [];
  constructor(list: Iterable<Wall>) {
    for (const w of list) {
      const a = w.box.min.map((x) => Math.floor(x / CELL)), b = w.box.max.map((x) => Math.floor(x / CELL)); if (!b.every(Number.isFinite) || !a.every(Number.isFinite)) continue;
      if ((b[0] - a[0] + 1) * (b[1] - a[1] + 1) * (b[2] - a[2] + 1) > 400) { this.wide.push(w); continue; }
      for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) { const k = `${x},${y},${z}`, l = this.cells.get(k); if (l) l.push(w); else this.cells.set(k, [w]); }
    }
  }
  near(b: Box): Set<Wall> {
    const out = new Set<Wall>(), take = (l: Wall[]) => { for (const w of l) if (w.box.min.every((x, i) => x <= b.max[i] && w.box.max[i] >= b.min[i])) out.add(w); }; take(this.wide);
    const lo = b.min.map((x) => Math.floor(x / CELL)), hi = b.max.map((x) => Math.floor(x / CELL)); for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const l = this.cells.get(`${x},${y},${z}`); if (l) take(l); }
    return out;
  }
  /** The first thing a box with these half sizes meets on its way. A box that starts inside something passes through it. */
  sweep(from: Vec3, to: Vec3, half: Vec3 = [0, 0, 0], player = false): Touch | null {
    const b = emptyBox(); for (const p of [from, to]) { growBox(b, sub(p, half)); growBox(b, add(p, half)); } for (let i = 0; i < 3; i++) { b.min[i] -= 1; b.max[i] += 1; }
    let best: Touch | null = null; const reach = (n: Vec3) => Math.abs(n[0]) * half[0] + Math.abs(n[1]) * half[1] + Math.abs(n[2]) * half[2], thick = half.some((x) => x > 0), found = (t: number, n: Vec3, wall: Wall, side: number) => { if (t < (best?.t ?? 1.0001)) best = { t: Math.max(0, t), p: lerp(from, to, Math.max(0, t)), n, wall, side }; };
    for (const w of this.near(b)) {
      if (w.clip && !player) continue;
      if (w.ground) { for (const g of w.ground) for (let k = 0; k < g.tris.length; k += 3) {
        const [p, q, r] = [g.tris[k], g.tris[k + 1], g.tris[k + 2]]; let n = norm(cross(sub(q, p), sub(r, p))); if (dot(n, w.planes[g.side].n) < 0) n = [-n[0], -n[1], -n[2]]; const o = dot(n, p) + reach(n), a = dot(n, from) - o, z = dot(n, to) - o; if (a < -1 || z >= a || z > 0) continue;
        const t = Math.max(0, (a - GAP) / (a - z)), at = lerp(from, to, t), slack = thick ? Math.max(half[0], half[1]) * 0.5 : 0.1; let inside = true;
        for (const [u, v, c] of [[p, q, r], [q, r, p], [r, p, q]]) { const m = norm(cross(n, sub(v, u))), side = Math.sign(dot(m, sub(c, u))) || 1; if (dot(m, sub(at, u)) * side < -slack) { inside = false; break; } } if (inside) found(t, n, w, g.side);
      } continue; }
      let into = -1, out = 1, side = -1, n: Vec3 = UNIT[2], began = false, miss = false; const one = (pn: Vec3, pd: number, i: number) => {
        const o = pd + reach(pn), a = dot(pn, from) - o, z = dot(pn, to) - o; if (a > 0) began = true; if (a > 0 && z >= a) { miss = true; return; } if (a <= 0 && z <= 0) return;
        if (a > z) { const f = (a - GAP) / (a - z); if (f > into) { into = f; n = pn; side = i; } } else { const f = (a + GAP) / (a - z); if (f < out) out = f; }
      };
      for (let i = 0; i < w.planes.length && !miss; i++) one(w.planes[i].n, w.planes[i].d, i);
      // The box around a brush takes care of its sharp corners.
      if (thick && !miss) for (let i = 0; i < 3 && !miss; i++) { one(UNIT[i], w.box.max[i], side); if (!miss) one([-UNIT[i][0], -UNIT[i][1], -UNIT[i][2]], -w.box.min[i], side); }
      if (!miss && began && into > -1 && into < out) found(into, n, w, side);
    }
    return best;
  }
}
