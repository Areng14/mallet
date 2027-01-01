import { type Brush, dispFlat, dispPoints, newDisp } from './disp';
import { add, type Box, cross, dist, dot, lerp, mul, norm, sub, type Vec3 } from './math';
import type { Disp, Side, Solid } from './model';
import { geoOf, hullSolid } from './solid';

export type Sculpt = Brush | 'rough';
export interface Dab { at: Vec3; radius: number; strength: number; mode: Sculpt; /** A point on the level that Flatten works toward. */ level: Vec3; /** Works along this instead of the way the ground leans. */ way?: Vec3; /** The way the ground leans at each point, from `leans`. Without it, the face is looked at by itself. */ lean?: Vec3[]; hard?: boolean; /** What sits beside each border point, from `rim`. */ rim?: Map<string, Vec3[][]> }
interface Face { solid: Solid; i: number; disp: Disp; poly: Vec3[]; n: Vec3 }

/** Stores new positions for a terrain face's points. */
export function withPoints(d: Disp, poly: Vec3[], n: Vec3, pts: Vec3[]): Disp {
  const flat = dispFlat(d, poly), normals: Vec3[] = [], distances: number[] = [];
  pts.forEach((p, i) => { const v = sub(sub(p, flat[i]), mul(n, d.elevation)), l = Math.hypot(...v); distances.push(l); normals.push(l > 1e-6 ? mul(v, 1 / l) : [0, 0, 0]); });
  return { ...d, normals, distances, offsets: pts.map(() => [0, 0, 0] as Vec3) };
}
/** Hills and dips from -1 to 1 about `wide` units apart, with smaller ones on them. They depend only on the place and the seed, so neighbors get the same ones. */
export function hills(p: Vec3, wide: number, seed = 0): number {
  const at = (x: number, y: number, z: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed + 1, 1103515245); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967295 * 2 - 1; }, ease = (t: number) => t * t * (3 - 2 * t);
  let sum = 0, all = 0; for (let o = 0, k = 1; o < 3; o++, k /= 2) {
    const q = p.map((v) => Math.round(v * 64) / 64 / wide * 2 ** o + 0.371 * o), c = q.map(Math.floor), f = q.map((v, i) => ease(v - c[i])); let v = 0;
    for (let i = 0; i < 8; i++) v += at(c[0] + (i & 1), c[1] + ((i >> 1) & 1), c[2] + (i >> 2)) * (i & 1 ? f[0] : 1 - f[0]) * (i & 2 ? f[1] : 1 - f[1]) * (i & 4 ? f[2] : 1 - f[2]);
    sum += v * k; all += k;
  }
  return Math.max(-1, Math.min(1, sum / all * 1.6));
}
/** Smooth bumps that depend only on the place, so neighbors get the same ones. */
const wave = (p: Vec3) => Math.sin(p[0] * 0.031 + p[1] * 0.017 + 1.3) * Math.sin(p[1] * 0.037 - p[0] * 0.011 + p[2] * 0.013) * 0.6 + Math.sin(p[0] * 0.083 + p[1] * 0.071) * Math.sin(p[1] * 0.097 - p[2] * 0.061 + 0.7) * 0.4;

/** Which way the ground faces at each point of a grid, evened out a little so that rough ground does not grow spikes. */
function facing(d: Disp, poly: Vec3[], n: Vec3): Vec3[] {
  const w = 2 ** d.power + 1, pts = dispPoints(d, poly, n), flat = dispFlat(d, poly), at = (l: Vec3[], r: number, c: number) => l[Math.max(0, Math.min(w - 1, r)) * w + Math.max(0, Math.min(w - 1, c))];
  const out = (l: Vec3[], r: number, c: number) => cross(sub(at(l, r, c + 1), at(l, r, c - 1)), sub(at(l, r + 1, c), at(l, r - 1, c))), side = dot(out(flat, w >> 1, w >> 1), n) < 0 ? -1 : 1;
  let l = pts.map((_, i) => { const v = mul(out(pts, Math.floor(i / w), i % w), side), k = Math.hypot(...v); return k > 1e-6 ? mul(v, 1 / k) : n; });
  for (let t = 0; t < 2; t++) l = l.map((v, i) => { const r = Math.floor(i / w), c = i % w, s = [at(l, r - 1, c), at(l, r + 1, c), at(l, r, c - 1), at(l, r, c + 1)].reduce(add, mul(v, 2)); return Math.hypot(...s) > 1e-3 ? norm(s) : v; });
  return l;
}
/** Which way the ground faces at every point of these terrain faces, by brush and side. Pieces that meet agree along their border. */
export function leans(solids: Solid[]): Map<string, Vec3[]> {
  const out = new Map<string, Vec3[]>(), met = new Map<string, { l: Vec3[]; i: number }[]>();
  for (const f of solids.flatMap(facesOf)) {
    const l = facing(f.disp, f.poly, f.n), w = 2 ** f.disp.power + 1, pts = dispPoints(f.disp, f.poly, f.n); out.set(`${f.solid.uid}:${f.i}`, l);
    for (const i of new Set(edges(w).flat())) { const k = spot(pts[i]), at = met.get(k); if (at) at.push({ l, i }); else met.set(k, [{ l, i }]); }
  }
  for (const g of met.values()) if (g.length > 1) { const s = g.reduce((a, x) => add(a, x.l[x.i]), [0, 0, 0] as Vec3); if (Math.hypot(...s) > 1e-3) { const v = norm(s); for (const x of g) x.l[x.i] = v; } }
  return out;
}
/** Takes back the moves that would turn a piece of the ground over. */
function unfolded(w: number, was: Vec3[], now: Vec3[], lean: Vec3[]): Vec3[] {
  const out = [...now], tri = (l: Vec3[], a: number, b: number, c: number) => { const v = cross(sub(l[b], l[a]), sub(l[c], l[a])); return dot(v, add(add(lean[a], lean[b]), lean[c])); };
  for (let r = 0; r < w - 1; r++) for (let c = 0; c < w - 1; c++) { const a = r * w + c, b = a + 1, d = a + w, e = d + 1; for (const t of [[a, b, e], [a, e, d], [a, b, d], [b, e, d]]) { const x = tri(was, t[0], t[1], t[2]), y = tri(out, t[0], t[1], t[2]); if (x * y <= 0 && Math.abs(x) > 1e-3) for (const i of t) out[i] = was[i]; } }
  return out;
}

/** One touch of the brush on one terrain face. Returns the same side if it was out of reach. */
export function dab(side: Side, poly: Vec3[], n: Vec3, b: Dab): Side {
  const d = side.disp!, w = 2 ** d.power + 1, pts = dispPoints(d, poly, n);
  const near = pts.map((p) => { const t = 1 - dist(p, b.at) / b.radius; return t <= 0 ? 0 : b.hard ? 1 : t * t * (3 - 2 * t); });
  if (near.every((t) => !t)) return side;
  if (b.mode === 'paint' || b.mode === 'erase') { const s = b.mode === 'paint' ? 4 : -4; return { ...side, disp: { ...d, alphas: d.alphas.map((a, i) => Math.max(0, Math.min(255, a + s * near[i] * b.strength))) } }; }
  const ease = Math.min(1, b.strength / 16), up = b.mode === 'lower' ? -1 : 1, way = b.way ?? n, lean = b.way || (b.mode !== 'raise' && b.mode !== 'lower' && b.mode !== 'rough') ? null : b.lean ?? facing(d, poly, n), flat = b.rim && b.mode === 'smooth' ? dispFlat(d, poly) : null;
  const moved = pts.map((p, i) => {
    const k = near[i]; if (!k) return p;
    if (b.mode === 'raise' || b.mode === 'lower') return add(p, mul(lean ? lean[i] : way, up * k * b.strength));
    if (b.mode === 'rough') return add(p, mul(lean ? lean[i] : way, wave(p) * k * b.strength));
    if (b.mode === 'flatten') return add(p, mul(way, dot(sub(b.level, p), way) * k * ease));
    const r = Math.floor(i / w), c = i % w, nb: Vec3[] = [];
    // Where another piece carries on past the border, the points on both sides count.
    const beside = flat && (r === 0 || c === 0 || r === w - 1 || c === w - 1) ? b.rim!.get(spot(flat[i])) : undefined;
    if (beside && beside.length > 1) { const l = beside.flat(); return lerp(p, mul(l.reduce(add, [0, 0, 0] as Vec3), 1 / l.length), k * ease); }
    // On an edge, only the neighbors along it count, so smoothing does not pull the border inward.
    for (const [a, e] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) if (a >= 0 && e >= 0 && a < w && e < w && !((r === 0 || r === w - 1) && a !== r) && !((c === 0 || c === w - 1) && e !== c)) nb.push(pts[a * w + e]);
    return nb.length < 2 ? p : lerp(p, mul(nb.reduce(add, [0, 0, 0] as Vec3), 1 / nb.length), k * ease);
  });
  return { ...side, disp: withPoints(d, poly, n, lean ? unfolded(w, pts, moved, lean) : moved) };
}
const facesOf = (s: Solid): Face[] => { const g = geoOf(s); return s.sides.flatMap((x, i) => (x.disp && g.faces[i].length === 4 ? [{ solid: s, i, disp: x.disp, poly: g.faces[i], n: g.planes[i].n }] : [])); };
/** Grid positions along the four edges of a face with `w` points a side. */
const edges = (w: number) => [0, 1, 2, 3].map((e) => Array.from({ length: w }, (_, k) => (e === 0 ? k : e === 1 ? k * w + w - 1 : e === 2 ? (w - 1) * w + k : k * w)));

const spot = (p: Vec3) => p.map((v) => Math.round(v * 4)).join();
/** For every border point of these terrain faces, its neighbors on each face that shares it. */
export function rim(solids: Solid[]): Map<string, Vec3[][]> {
  const out = new Map<string, Vec3[][]>();
  for (const f of solids.flatMap(facesOf)) {
    const w = 2 ** f.disp.power + 1, flat = dispFlat(f.disp, f.poly), pts = dispPoints(f.disp, f.poly, f.n);
    for (const i of new Set(edges(w).flat())) { const r = Math.floor(i / w), c = i % w, l = ([[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]] as const).filter(([a, e]) => a >= 0 && e >= 0 && a < w && e < w).map(([a, e]) => pts[a * w + e]), k = spot(flat[i]), at = out.get(k); if (at) at.push(l); else out.set(k, [l]); }
  }
  return out;
}
/** Turns the terrain faces of some brushes into one flowing curve through their corners. Faces that touch are rounded together, and the outer border keeps its corners. */
export function subdivide(solids: Solid[]): Solid[] {
  const faces = solids.flatMap(facesOf); if (!faces.length) return [];
  const at: Vec3[] = [], ids = new Map<string, number>(), id = (p: Vec3) => { const k = spot(p); let i = ids.get(k); if (i === undefined) { i = at.push(p) - 1; ids.set(k, i); } return i; };
  // Every face starts as one square, in the order its points are stored in.
  let pts = at, grids = faces.map((f) => { const q = dispFlat(f.disp, f.poly), w = 2 ** f.disp.power + 1; return [q[0], q[w - 1], q[(w - 1) * w], q[w * w - 1]].map(id); }), w = 2;
  const deep = Math.max(...faces.map((f) => f.disp.power));
  for (let step = 0; step < deep; step++) {
    const n = pts.length, quads: number[][] = []; for (const g of grids) for (let r = 0; r < w - 1; r++) for (let c = 0; c < w - 1; c++) quads.push([g[r * w + c], g[r * w + c + 1], g[(r + 1) * w + c + 1], g[(r + 1) * w + c]]);
    const mid = quads.map((q) => mul(q.reduce((a, i) => add(a, pts[i]), [0, 0, 0] as Vec3), 0.25)), key = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
    const lines = new Map<number, { a: number; b: number; f: number[] }>(), round: number[][] = Array.from({ length: n }, () => []); quads.forEach((q, f) => q.forEach((a, k) => { round[a].push(f); const b = q[(k + 1) % 4], e = lines.get(key(a, b)); if (e) e.f.push(f); else lines.set(key(a, b), { a, b, f: [f] }); }));
    const next: Vec3[] = [], half = new Map<number, number>(), arms: { m: Vec3; open: boolean; to: number }[][] = Array.from({ length: n }, () => []);
    for (const e of lines.values()) { const m = mul(add(pts[e.a], pts[e.b]), 0.5), open = e.f.length !== 2; arms[e.a].push({ m, open, to: e.b }); arms[e.b].push({ m, open, to: e.a }); }
    for (let i = 0; i < n; i++) {
      const p = pts[i], out = arms[i].filter((x) => x.open), k = arms[i].length;
      if (out.length) next.push(out.length === 2 && round[i].length > 1 ? add(mul(p, 0.75), mul(add(pts[out[0].to], pts[out[1].to]), 0.125)) : p);
      else { const F = mul(round[i].reduce((a, f) => add(a, mid[f]), [0, 0, 0] as Vec3), 1 / round[i].length), R = mul(arms[i].reduce((a, x) => add(a, x.m), [0, 0, 0] as Vec3), 1 / k); next.push(mul(add(add(F, mul(R, 2)), mul(p, k - 3)), 1 / k)); }
    }
    for (const [k, e] of lines) half.set(k, next.push(e.f.length === 2 ? mul(add(add(pts[e.a], pts[e.b]), add(mid[e.f[0]], mid[e.f[1]])), 0.25) : mul(add(pts[e.a], pts[e.b]), 0.5)) - 1);
    const first = next.length; next.push(...mid); let f = 0; const W = w * 2 - 1;
    grids = grids.map((g) => { const o = new Array<number>(W * W); for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const y = r >> 1, x = c >> 1; o[r * W + c] = r % 2 && c % 2 ? first + f + y * (w - 1) + x : r % 2 ? half.get(key(g[y * w + x], g[(y + 1) * w + x]))! : c % 2 ? half.get(key(g[y * w + x], g[y * w + x + 1]))! : g[y * w + x]; } f += (w - 1) ** 2; return o; });
    pts = next; w = W;
  }
  const done = new Map<number, Solid>();
  faces.forEach((f, k) => { const m = 2 ** f.disp.power, skip = (w - 1) / m, p: Vec3[] = []; for (let r = 0; r <= m; r++) for (let c = 0; c <= m; c++) p.push(pts[grids[k][r * skip * w + c * skip]]); const s = done.get(f.solid.uid) ?? f.solid; done.set(f.solid.uid, { ...s, sides: s.sides.map((x, i) => (i === f.i ? { ...x, disp: { ...withPoints(f.disp, f.poly, f.n, p), subdiv: 0 } } : x)) }); });
  return [...done.values()];
}
/** The same surface with a finer or coarser grid. */
export function repower(d: Disp, poly: Vec3[], n: Vec3, power: number): Disp {
  if (power === d.power) return d;
  const pts = dispPoints(d, poly, n), w = 2 ** d.power, m = 2 ** power, next: Disp = { ...newDisp(poly, power), start: d.start, elevation: d.elevation, subdiv: d.subdiv, flags: d.flags };
  const at = <T,>(l: T[], mix: (a: T, b: T, t: number) => T) => { const o: T[] = []; for (let i = 0; i <= m; i++) for (let j = 0; j <= m; j++) { const y = i / m * w, x = j / m * w, r = Math.min(w - 1, Math.floor(y)), c = Math.min(w - 1, Math.floor(x)), g = (a: number, b: number) => l[(r + a) * (w + 1) + c + b]; o.push(mix(mix(g(0, 0), g(0, 1), x - c), mix(g(1, 0), g(1, 1), x - c), y - r)); } return o; };
  return { ...withPoints(next, poly, n, at(pts, lerp)), alphas: at(d.alphas, (a, b, t) => a + (b - a) * t) };
}
/** Rounds the corner where two faces meet near `at`, all along it, into a curve that starts `radius` away from the corner. `can` says which plain faces may become terrain.
 * Returns the brushes that changed, or null when there is no sharp corner there. */
export function roundCorner(solids: Solid[], uid: number, side: number, at: Vec3, radius: number, can: (s: Solid, i: number) => boolean = () => false): Solid[] | null {
  type F = { s: Solid; i: number; poly: Vec3[]; n: Vec3; d: number; land: boolean };
  const all: F[] = solids.flatMap((s) => { const g = geoOf(s); return s.sides.flatMap((x, i) => (g.faces[i]?.length === 4 && (x.disp || can(s, i)) ? [{ s, i, poly: g.faces[i], n: g.planes[i].n, d: dot(g.planes[i].n, g.faces[i][0]), land: !!x.disp }] : [])); });
  const A = all.find((f) => f.s.uid === uid && f.i === side); if (!A) return null;
  const ptsOf = (f: F) => (f.land ? dispPoints(f.s.sides[f.i].disp!, f.poly, f.n) : f.poly), span = (f: F, c: Vec3, t: Vec3): [number, number] => { const v = f.poly.map((p) => dot(sub(p, c), t)); return [Math.min(...v), Math.max(...v)]; };
  /** How far a face reaches to each side of the corner, measured along `w`. */
  const reach = (f: F, c: Vec3, w: Vec3): [number, number] => { const u = f.poly.map((p) => dot(sub(p, c), w)); return [Math.min(...u), Math.max(...u)]; };
  let best: { B: F; c: Vec3; t: Vec3; far: number } | null = null;
  for (const B of all) {
    const k = dot(A.n, B.n); if (B === A || Math.abs(k) > 0.94) continue;
    const t = norm(cross(A.n, B.n)), q = 1 - k * k, c0 = add(mul(A.n, (A.d - B.d * k) / q), mul(B.n, (B.d - A.d * k) / q)), c = add(c0, mul(t, dot(sub(at, c0), t))), off = dist(c, at), /** Of two at the same edge, terrain comes first, then a wall that rises from this face, not the side hidden under it. */ far = off + (B.land ? 0 : 0.5) + (B.poly.some((p) => dot(A.n, p) > A.d + 1) ? 0 : 0.25); if (off > radius || (best && far >= best.far)) continue;
    // Both have to come up to the corner, and be there next to the click.
    if ([A, B].some((f) => { const [lo, hi] = reach(f, c, cross(f.n, t)), [v0, v1] = span(f, c, t); return lo > 2 || hi < -2 || v0 > radius || v1 < -radius; }) || [A, B].every((f) => { const [lo, hi] = reach(f, c, cross(f.n, t)); return lo < -2 && hi > 2; })) continue;
    best = { B, c, t, far };
  }
  if (!best) return null;
  const { B, c, t } = best, away = (f: F, o: F): Vec3 => { const w = cross(f.n, t), [lo, hi] = reach(f, c, w); return lo < -2 && hi > 2 ? (dot(w, o.n) > 0 ? w : mul(w, -1)) : hi > -lo ? w : mul(w, -1); }, a = away(A, B), b = away(B, A);
  const like = (f: F, o: F, w: Vec3) => (f === o || f.land) && dot(f.n, o.n) > 0.999 && Math.abs(f.d - o.d) < 0.5 && (() => { const [lo, hi] = reach(f, c, w); return lo < 2 && hi > 2; })(), As = all.filter((f) => like(f, A, a)), Bs = all.filter((f) => like(f, B, b));
  // The stretch of the corner that both sides share, without gaps, around the click.
  const join = (l: F[]) => { let r: [number, number] = span(l[0], c, t); const left = l.slice(1).map((f) => span(f, c, t)); for (let hit = true; hit;) { hit = false; for (const s of left) if (s[0] <= r[1] + 1 && s[1] >= r[0] - 1 && (s[0] < r[0] - 0.01 || s[1] > r[1] + 0.01)) { r = [Math.min(r[0], s[0]), Math.max(r[1], s[1])]; hit = true; } } return r; };
  const ra = join([A, ...As.filter((f) => f !== A)]), rb = join([B, ...Bs.filter((f) => f !== B)]), v0 = Math.max(ra[0], rb[0]), v1 = Math.min(ra[1], rb[1]); if (v1 - v0 < 1) return null;
  const room = Math.min(...[[A, a], [B, b]].map(([f, w]) => reach(f as F, c, w as Vec3)[1])), cell = (f: F, p: number) => Math.max(...f.poly.map((q, i) => dist(q, f.poly[(i + 1) % 4]))) / 2 ** p, r = Math.min(room, Math.max(radius, 2 * Math.max(cell(A, 4), cell(B, 4))));
  const half = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / 2, mid = norm(add(a, b)), big = r * Math.tan(half), turn = Math.PI / 2 - half, o = add(c, mul(mid, r / Math.cos(half)));
  // Rounded already: the points along the corner have left it.
  const worn = [...As, ...Bs].flatMap((f) => (f.land ? dispFlat(f.s.sides[f.i].disp!, f.poly).flatMap((p, i) => { const q = sub(p, c), v = dot(q, t); return v >= v0 && v <= v1 && Math.hypot(...sub(q, mul(t, v))) < 1 ? [dist(p, ptsOf(f)[i])] : []; }) : [])); worn.sort((x, y) => x - y); // The middle one counts, so another curve at the end of this corner does not matter.
  if (worn.length && worn[worn.length >> 1] > 0.12 * (r / Math.cos(half) - big)) return null;
  const out = new Map<number, Solid>();
  for (const [f, w] of [...As.map((f) => [f, a] as const), ...Bs.map((f) => [f, b] as const)]) {
    let s = out.get(f.s.uid) ?? f.s; if (!s.sides[f.i].disp) s = makeTerrain(s, f.i); let d = s.sides[f.i].disp; if (!d) continue;
    let p = d.power; while (p < 4 && cell(f, p) > r / 4) p++; d = repower(d, f.poly, f.n, p);
    const side2 = norm(sub(w, mul(mid, dot(w, mid))));
    const next = dispPoints(d, f.poly, f.n).map((q) => {
      const e = sub(q, c), u = dot(e, w), v = dot(e, t), h = dot(e, f.n), k = Math.max(-1, u / r); if (k >= 1) return q;
      // Past the end of the corner it fades back to flat.
      const x = Math.max(0, 1 - Math.max(v0 - v, v - v1, 0) / r), much = x * x * (3 - 2 * x); if (!much) return q;
      const g = k * turn, out2 = add(mul(mid, -Math.cos(g)), mul(side2, Math.sin(g))), face = dot(sub(add(c, mul(w, r)), o), f.n) > 0 ? out2 : mul(out2, -1);
      // A floor that runs on under the wall follows the same curve just behind it, so no gap can show.
      return lerp(q, add(add(o, mul(out2, big)), add(add(mul(t, v), mul(face, h * Math.max(0, k))), mul(face, k < 0 ? Math.max(-2, k * r * 0.1) : 0))), much);
    });
    const sides = s.sides.slice(); sides[f.i] = { ...sides[f.i], disp: withPoints(d, f.poly, f.n, next) }; out.set(s.uid, { ...s, sides });
  }
  // Where a third face closes the end and both corners with it are round already, the three meet in a bowl.
  const side3 = dot(sub(o, c), A.n) > 0 ? 1 : -1, now = (f: F) => out.get(f.s.uid) ?? f.s, bent = (x: F, y: F) => {
    const l = [x, y].flatMap((f) => { const e = now(f).sides[f.i].disp; if (!e) return []; const flat = dispFlat(e, f.poly), p = dispPoints(e, f.poly, f.n); return flat.flatMap((q, i) => (Math.abs(dot(q, x.n) - x.d) < 1 && Math.abs(dot(q, y.n) - y.d) < 1 ? [dist(q, p[i])] : [])); }).sort((g, h) => g - h);
    return l.length > 0 && l[l.length >> 1] > big * 0.2;
  };
  const ends: { C: F; v: number }[] = [];
  for (const f of all) { const k = dot(f.n, t); if (!f.land || Math.abs(k) < 0.99 || Math.abs(dot(A.n, B.n)) > 0.1) continue; const v = (f.d - dot(f.n, c)) / k, tip = add(c, mul(t, v)); if (v > v0 - 1 && v < v1 + 1 && Math.min(...f.poly.map((p) => dist(p, tip))) < 64 && !ends.some((e) => Math.abs(e.v - v) < 1) && bent(A, f) && bent(B, f)) ends.push({ C: f, v }); }
  for (const { C, v } of ends) {
    const tip = add(c, mul(t, v));
    const three = [A, B, C], hub = add(add(tip, mul(add(A.n, B.n), side3 * big / (1 + dot(A.n, B.n)))), mul(C.n, side3 * big)), gap = (p: Vec3) => three.map((f) => side3 * (dot(f.n, p) - f.d));
    for (const f of [...As, ...Bs, ...all.filter((x) => x.land && dot(x.n, C.n) > 0.999 && Math.abs(x.d - C.d) < 0.5)]) {
      const s = now(f), e = s.sides[f.i].disp; if (!e) continue; let ch = false; const flat = dispFlat(e, f.poly), pts = dispPoints(e, f.poly, f.n).map((p, i) => {
        // Worked out from the flat place, so points at the same spot on two faces land on the same spot of the bowl.
        const g = gap(flat[i]); if (g.some((x) => x >= big || x < -big * 0.9)) return p; ch = true;
        const q = g.map((x) => Math.tan((1 - x / big) * Math.PI / 4)), w = norm(three.reduce((s2, h, k) => add(s2, mul(h.n, -side3 * q[k])), [0, 0, 0] as Vec3)); return add(hub, mul(w, big + Math.min(2, Math.max(0, -Math.min(...g) * 0.1))));
      });
      if (ch) { const sides = s.sides.slice(); sides[f.i] = { ...sides[f.i], disp: withPoints(e, f.poly, f.n, pts) }; out.set(s.uid, { ...s, sides }); }
    }
  }
  return [...out.values()];
}
/** Joins the borders of terrain faces that sit side by side. Returns only the brushes that changed. */
export function sew(solids: Solid[]): Solid[] {
  const fs = solids.flatMap(facesOf).map((f) => ({ ...f, flat: dispFlat(f.disp, f.poly), pts: dispPoints(f.disp, f.poly, f.n), al: f.disp.alphas.slice(), w: 2 ** f.disp.power + 1, ch: false }));
  const at = new Map<string, [number, number][]>(), key = spot;
  fs.forEach((f, fi) => { for (const i of new Set(edges(f.w).flat())) { const k = key(f.flat[i]), l = at.get(k); if (l) l.push([fi, i]); else at.set(k, [[fi, i]]); } });
  const put = (fi: number, i: number, p: Vec3, a: number) => { const f = fs[fi]; if (dist(f.pts[i], p) > 0.01) { f.pts[i] = p; f.ch = true; } if (Math.abs(f.al[i] - a) > 0.5) { f.al[i] = a; f.ch = true; } };
  for (const l of at.values()) if (l.length > 1) { const p = mul(l.map(([f, i]) => fs[f].pts[i]).reduce(add, [0, 0, 0] as Vec3), 1 / l.length), a = l.reduce((x, [f, i]) => x + fs[f].al[i], 0) / l.length; for (const [f, i] of l) put(f, i, p, a); }
  // A finer face beside a coarser one: its extra points must lie on the straight lines between the coarse ones.
  fs.forEach((f, fi) => { for (const i of new Set(edges(f.w).flat())) {
    if (at.get(key(f.flat[i]))!.length > 1) continue;
    const q = f.flat[i];
    search: for (let gi = 0; gi < fs.length; gi++) { const g = fs[gi]; if (gi === fi) continue; for (const e of edges(g.w)) { const a = g.flat[e[0]], z = g.flat[e[g.w - 1]], L = dist(a, z), t = dot(sub(q, a), sub(z, a)) / (L * L); if (t <= 0 || t >= 1 || dist(lerp(a, z, t), q) > 0.3) continue; const s = Math.min(g.w - 2, Math.floor(t * (g.w - 1))), u = t * (g.w - 1) - s; put(fi, i, lerp(g.pts[e[s]], g.pts[e[s + 1]], u), g.al[e[s]] * (1 - u) + g.al[e[s + 1]] * u); break search; } }
  } });
  const out = new Map<number, Solid>();
  for (const f of fs) if (f.ch) { const s = out.get(f.solid.uid) ?? f.solid, sides = s.sides.slice(); sides[f.i] = { ...sides[f.i], disp: { ...withPoints(f.disp, f.poly, f.n, f.pts), alphas: f.al } }; out.set(s.uid, { ...s, sides }); }
  return [...out.values()];
}
/** How finely to split a face, so its squares come out around 32 units wide. */
export function powerFor(poly: Vec3[]): number { const l = Math.max(...poly.map((p, i) => dist(p, poly[(i + 1) % 4]))); return l >= 384 ? 4 : l >= 160 ? 3 : 2; }
/** Turns one four-sided face into terrain. */
export function makeTerrain(s: Solid, i: number, power?: number): Solid { const f = geoOf(s).faces[i]; return f.length !== 4 || s.sides[i].disp ? s : { ...s, sides: s.sides.map((x, k) => (k === i ? { ...x, lightmap: Math.max(x.lightmap, Math.ceil(Math.max(...f.map((p, j) => dist(p, f[(j + 1) % 4]))) / 100)), disp: newDisp(f, power ?? powerFor(f)) } : x)) }; }
/** Flat ground made of square pieces. `z` is its height; the pieces hang below it. */
export function ground(a: Vec3, b: Vec3, z: number, material: string, scale: number, thick = 16): Solid[] {
  const lo = [Math.min(a[0], b[0]), Math.min(a[1], b[1])], size = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])], tile = Math.max(512, Math.ceil(Math.max(...size) / 16 / 64) * 64), n = size.map((s) => Math.max(1, Math.ceil(s / tile))), out: Solid[] = [];
  if (size[0] < 32 || size[1] < 32) return [];
  const cut = (k: number, i: number) => Math.round(lo[k] + size[k] * i / n[k]);
  for (let x = 0; x < n[0]; x++) for (let y = 0; y < n[1]; y++) {
    const box: Box = { min: [cut(0, x), cut(1, y), z - thick], max: [cut(0, x + 1), cut(1, y + 1), z] }, p: Vec3[] = []; for (let i = 0; i < 8; i++) p.push([i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]]);
    const s = hullSolid(p); if (!s) continue;
    const top = geoOf(s).planes.findIndex((q) => q.n[2] > 0.9); if (top < 0) continue;
    out.push(makeTerrain({ ...s, sides: s.sides.map((q, i) => (i === top ? { ...q, material, u: { ...q.u, scale }, v: { ...q.v, scale } } : q)) }, top));
  }
  return out;
}
