import { add, type Box, cross, dot, emptyBox, growBox, mul, norm, sub, type Vec3 } from './math';
import { type Wall, type Walls } from './sweep';

/** A gel sprayer. `kind` is the game's number for the gel. */
export interface Spray { at: Vec3; dir: Vec3; kind: number; rate: number; most: number; speed: [number, number]; spread: number; angle: number; streaks: number; streakTime: [number, number]; streakSlow: [number, number]; /** Only paints. */ silent: boolean; /** Never paints. */ dry: boolean }
/** One drop: where it starts, how it flies and when it lands. */
export interface Drop { p: Vec3; v: Vec3; size: number; life: number }
export interface Mark { p: Vec3; n: Vec3; r: number; kind: number }
/** Gravity, air drag, and the reach of one drop's paint, all from the game's own settings. */
export const FULL = 0.88, FALL = 600, DRAG = 0.1, REACH = 60;
/** Paint fills whole lightmap squares, so on a coarser lightmap it reaches further. Measured in the game with squares of 8, 16 and 32 units. */
const SPILL = 0.75, grainOf = (w: Wall, i: number) => Math.max(4, Math.min(64, w.grain[i]));
const LONGEST = 8;
/** Where a drop is after some time. */
export const dropAt = (p: Vec3, v: Vec3, t: number): Vec3 => { const k = (1 - Math.exp(-DRAG * t)) / DRAG; return [p[0] + v[0] * k, p[1] + v[1] * k, p[2] + (v[2] + FALL / DRAG) * k - FALL / DRAG * t]; };
export const speedAt = (v: Vec3, t: number): Vec3 => { const k = Math.exp(-DRAG * t); return [v[0] * k, v[1] * k, (v[2] + FALL / DRAG) * k - FALL / DRAG]; };
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Sprays for a while and says how the drops fly and what they paint. The same sprayer always gives the same result. */
export function spray(s: Spray, walls: Walls): { drops: Drop[]; marks: Mark[] } {
  const drops: Drop[] = [], marks: Mark[] = [], r = dice(7), between = ([a, b]: [number, number]) => a + (b - a) * r(), side = norm(cross(s.dir, Math.abs(s.dir[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), up = cross(side, s.dir), n = 220;
  for (let i = 0; i < n; i++) {
    let o: Vec3; do o = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]; while (dot(o, o) > 1);
    const turn = r() * Math.PI * 2, tilt = Math.min(180, s.angle) * Math.PI / 180 * Math.sqrt(r()), way = add(mul(s.dir, Math.cos(tilt)), mul(add(mul(side, Math.cos(turn)), mul(up, Math.sin(turn))), Math.sin(tilt))), p = add(s.at, mul(o, s.spread)), v = mul(way, between(s.speed)), size = between([0.7, 1]);
    let at = p, life = 0, hit = null as ReturnType<Walls['sweep']>;
    for (let t = 0; t < LONGEST && !hit;) { const step = Math.min(0.1, Math.max(1 / 60, 96 / Math.max(1, Math.hypot(...speedAt(v, t))))), to = dropAt(p, v, t + step); hit = walls.sweep(at, to); if (hit) life = t + step * hit.t; else { at = to; t += step; life = t; } }
    drops.push({ p, v, size, life }); if (!hit || s.dry || hit.wall.cleans) continue;
    marks.push({ p: hit.p, n: hit.n, r: REACH * size, kind: s.kind });
    // A drop that comes in flat may run along the surface and paint a thin trail.
    const coming = speedAt(v, life), fast = Math.hypot(...coming), steep = Math.asin(Math.min(1, Math.abs(dot(coming, hit.n)) / Math.max(1, fast))) * 180 / Math.PI; if (steep > 45 || r() * 100 >= s.streaks) continue;
    let run = sub(coming, mul(hit.n, dot(coming, hit.n))), here = add(hit.p, hit.n), norm1 = hit.n; const slow = between(s.streakSlow), end = between(s.streakTime);
    for (let t = 0; t < end; t += 1 / 30) {
      const q = Math.hypot(...run); if (q < 20) break; const to = add(here, mul(run, 1 / 30)), stop = walls.sweep(here, to); if (stop) { if (stop.wall.cleans) break; norm1 = stop.n; here = add(stop.p, norm1); run = sub(run, mul(norm1, dot(run, norm1))); } else here = to;
      const under = walls.sweep(here, sub(here, mul(norm1, 20))); if (!under || under.wall.cleans) break; norm1 = under.n; here = add(under.p, norm1); marks.push({ p: under.p, n: norm1, r: REACH * 0.3 * size, kind: s.kind }); run = mul(run, Math.max(0, 1 - slow / 30 / q));
    }
  }
  return { drops, marks };
}

/** Paint on one face. Four values from 0 to 1 per cell: blue, orange, white, and any other gel. `u` and `v` run along the face from `o`, one cell being `step` wide. */
export interface Coat { poly: Vec3[]; tris?: Vec3[]; n: Vec3; o: Vec3; u: Vec3; v: Vec3; step: number; w: number; h: number; cover: Float32Array }
const SLOT = [0, 3, 1, 2];
/** Puts the drops' paint on every surface within their reach, in the order they landed. Cleansing gel takes it off again. */
export function coat(marks: Mark[], walls: Walls, takes: (material: string) => boolean): Coat[] {
  const by = new Map<Wall, Map<number, Mark[]>>();
  // Paint does not reach a face that has something else in front of it.
  const open = (m: Mark, w: Wall, i: number) => { const { n, d } = w.planes[i], f = w.faces[i]; if (Math.abs(dot(n, m.p) - d) < 2) return true; let q = sub(m.p, mul(n, dot(n, m.p) - d)); f.forEach((a, k) => { const out = norm(cross(sub(f[(k + 1) % f.length], a), n)), far = dot(sub(q, a), out); if (far > 0) q = sub(q, mul(out, far)); }); const hit = walls.sweep(add(m.p, m.n), add(q, n)); return !hit || hit.wall === w || hit.t > 0.9; };
  for (const m of marks) {
    const far = m.r + 64 * SPILL, b: Box = { min: sub(m.p, [far, far, far]), max: add(m.p, [far, far, far]) };
    for (const w of walls.near(b)) if (!w.clip && !w.cleans) w.planes.forEach((q, i) => {
      if (w.faces[i].length < 3 || (w.ground && !w.ground.some((g) => g.side === i))) return; const d = dot(q.n, m.p) - q.d; if (!w.ground && (d < -2 || d >= m.r)) return;
      if (w.faces[i].every((_, k) => dot(sub(m.p, w.faces[i][k]), norm(cross(q.n, sub(w.faces[i][(k + 1) % w.faces[i].length], w.faces[i][k])))) > -m.r - SPILL * grainOf(w, i)) && takes(w.mats[i]) && open(m, w, i)) { let f = by.get(w); if (!f) by.set(w, f = new Map()); const l = f.get(i); if (l) l.push(m); else f.set(i, [m]); }
    });
  }
  const out: Coat[] = [];
  for (const [w, f] of by) for (const [i, l] of f) {
    const n = w.planes[i].n, u = norm(cross(Math.abs(n[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], n)), v = cross(n, u), poly = w.faces[i], a = [Infinity, Infinity], z = [-Infinity, -Infinity], pa = [Infinity, Infinity], pz = [-Infinity, -Infinity], on = (p: Vec3) => [dot(u, p), dot(v, p)], spill = SPILL * grainOf(w, i);
    for (const m of l) on(m.p).forEach((x, k) => { a[k] = Math.min(a[k], x - m.r - spill); z[k] = Math.max(z[k], x + m.r + spill); }); for (const p of poly) on(p).forEach((x, k) => { pa[k] = Math.min(pa[k], x); pz[k] = Math.max(pz[k], x); });
    const lo = a.map((x, k) => Math.max(x, pa[k])), hi = z.map((x, k) => Math.min(x, pz[k])); if (lo[0] >= hi[0] || lo[1] >= hi[1]) continue;
    const step = Math.max(grainOf(w, i), Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 380), W = Math.ceil((hi[0] - lo[0]) / step) + 6, H = Math.ceil((hi[1] - lo[1]) / step) + 6, cover = new Float32Array(W * H * 4), x0 = (Math.floor(lo[0] / step) - 2) * step, y0 = (Math.floor(lo[1] / step) - 2) * step, ground = w.ground?.find((g) => g.side === i)?.tris;
    for (const m of l) {
      const [cx, cy] = on(m.p), far = m.r + spill, high = ground ? 0 : dot(n, m.p) - w.planes[i].d, slot = SLOT[m.kind] ?? -1;
      for (let y = Math.max(0, Math.floor((cy - far - y0) / step)); y <= Math.min(H - 1, Math.ceil((cy + far - y0) / step)); y++) for (let x = Math.max(0, Math.floor((cx - far - x0) / step)); x <= Math.min(W - 1, Math.ceil((cx + far - x0) / step)); x++) {
        const d = far - Math.hypot(x0 + (x + 0.5) * step - cx, y0 + (y + 0.5) * step - cy, high); if (d <= 0) continue; const k = Math.min(1, d / step + 0.25) * 0.4, at = (y * W + x) * 4;
        for (let j = 0; j < 4; j++) cover[at + j] = j === slot ? cover[at + j] + (1 - cover[at + j]) * k : cover[at + j] * (1 - k);
      }
    }
    // Paint stops short of full, a little less in some squares than in others, so the splat's own shape keeps showing.
    for (let k = 0; k < W * H; k++) { const s = Math.sin((k % W + x0 / step) * 12.9898 + (Math.floor(k / W) + y0 / step) * 78.233) * 43758.5453, top = FULL - 0.1 * (s - Math.floor(s)); for (let j = 0; j < 4; j++) cover[k * 4 + j] *= top; }
    const base = w.planes[i].d; out.push({ poly, tris: ground, n, o: add(mul(n, base), add(mul(u, x0), mul(v, y0))), u, v, step, w: W, h: H, cover });
  }
  return out;
}
export const boxAround = (l: Vec3[]): Box => { const b = emptyBox(); for (const p of l) growBox(b, p); return b; };
