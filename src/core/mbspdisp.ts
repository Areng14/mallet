import { add, cross, dist, dot, len, lerp, mul, sub, type Vec3 } from './math';
import type { Disp, Side } from './model';

// What mbsp writes for displacements: their points, who their neighbours are, which triangle each light sample lies in, and the shape around them that the game's physics uses.

/** A displacement on its way into the file. `poly` holds its corners in the order the file keeps them, clockwise from the front. */
export interface DispPart { disp: Disp; poly: Vec3[]; contents: number; /** World units between two light samples. */ step: number; face: number }
export interface DispLumps { info: Uint8Array; verts: Uint8Array; tris: Uint8Array; samples: Uint8Array; phys: Uint8Array }

/** vbsp and the game stop above this many light samples along a side. */
export const MOST = 125;
const f32 = Math.fround;
/** Corners from the one the displacement starts at. The rows of points run from the first towards the second, and each row towards the fourth. */
export function cornersOf(d: Disp, poly: Vec3[]): Vec3[] {
  let k = 0; poly.forEach((p, i) => { if (dist(p, d.start) < dist(poly[k], d.start)) k = i; });
  return [0, 1, 2, 3].map((i) => poly[(k + i) % 4]);
}
/** The light samples along each row and down the rows, less one. They follow the length of the sides, not the texture. */
export function dispSize(d: Disp, poly: Vec3[], step: number): [number, number] {
  const c = cornersOf(d, poly), long = (a: number, b: number) => len(sub(c[a], c[b])), n = (l: number) => Math.trunc(l / step + 0.002) + 1;
  return [n(Math.max(long(3, 0), long(2, 1))), n(Math.max(long(1, 0), long(2, 3)))];
}
/** World units between two light samples, as a whole number, which is how the game's own tools count them. */
export const lightStep = (s: Side) => Math.max(1, Math.trunc(f32(1 / f32(Math.sqrt(f32(dot(s.u.axis.map((x) => f32(x / s.lightmap)) as Vec3, s.u.axis.map((x) => f32(x / s.lightmap)) as Vec3)))))));
/** Where a point went, as a direction and how far along it. vbsp takes no notice of the elevation. */
const movesOf = (d: Disp): { vec: Vec3; dist: number }[] => d.normals.map((n, i) => { const v = add(mul(n, d.distances[i]), d.offsets[i]), l = len(v); return { vec: l ? mul(v, 1 / l) : [0, 0, 0], dist: l }; });

// Neighbours. Sides are left, top, right and bottom, and side i runs from corner i to corner i + 1. A span is a whole side, or its lower or upper half.
interface Sub { to: number; turn: number; span: number; there: number }
interface Near { edges: (Sub | null)[][]; corners: number[][] }
const meet = (a: Vec3, b: Vec3) => dist(a, b) < 0.1;
/** `raised` holds the corners after they were moved: two that only touch at a corner have to touch there. */
export function dispNear(list: Vec3[][], raised = list): Near[] {
  const out: Near[] = list.map(() => ({ edges: [0, 1, 2, 3].map(() => [null, null]), corners: [[], [], [], []] })), at = new Map<string, number[]>(), CELL = 16;
  const mids = list.map((c) => c.map((p, i) => lerp(p, c[(i + 1) % 4], 0.5)));
  list.forEach((c, i) => { for (const k of new Set([...c, ...mids[i]].map((p) => p.map((x) => Math.floor(x / CELL)).join()))) { const l = at.get(k); if (l) l.push(i); else at.set(k, [i]); } });
  const near = (i: number) => { const s = new Set<number>(); for (const p of list[i]) for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const j of at.get([p[0] + x, p[1] + y, p[2] + z].map((q) => Math.floor(q / CELL)).join()) ?? []) if (j !== i) s.add(j); return s; };
  // Along sides 2 and 3 the points run the other way than the corners do.
  const half = (side: number, first: boolean) => first === (side < 2) ? 1 : 2;
  const join = (i: number, e: number, span: number, j: number, f: number, there: number) => { const s = out[i].edges[e]; if (!s[span === 2 ? 1 : 0]) s[span === 2 ? 1 : 0] = { to: j, turn: (f - e + 2) & 3, span, there }; };
  list.forEach((a, i) => {
    for (const j of [...near(i)].sort((p, q) => p - q)) {
      if (j < i) continue; const b = list[j]; let any = false;
      for (let e = 0; e < 4 && !any; e++) for (let f = 0; f < 4 && !any; f++) {
        const a0 = a[e], a1 = a[(e + 1) % 4], b0 = b[f], b1 = b[(f + 1) % 4], am = mids[i][e], bm = mids[j][f], head = meet(a0, b1), tail = meet(a1, b0); let mine = 0, his = 0;
        if (head && tail) any = true; else if (meet(a0, b1) && meet(am, b0)) { mine = half(e, true); any = true; } else if (meet(am, b1) && meet(a1, b0)) { mine = half(e, false); any = true; } else if (tail && meet(a0, bm)) { his = half(f, true); any = true; } else if (head && meet(a1, bm)) { his = half(f, false); any = true; }
        if (any) { join(i, e, mine, j, f, his); join(j, f, his, i, e, mine); }
      }
      if (!any) for (let e = 0; e < 4 && !any; e++) for (let f = 0; f < 4 && !any; f++) if (meet(a[e], b[f]) && meet(raised[i][e], raised[j][f])) { any = true; if (out[i].corners[e].length < 4) out[i].corners[e].push(j); if (out[j].corners[f].length < 4) out[j].corners[f].push(i); }
    }
  });
  return out;
}

/** Point `t` of side `e`, counted along the rows or down them. */
const along = (e: number, t: number, w: number) => e === 0 ? t * w : e === 1 ? (w - 1) * w + t : e === 2 ? t * w + w - 1 : t;
/** The points that stay. Where a neighbour has none, or cannot keep it, ours has to go too, and so does everything that builds on it, or cracks would open. */
export function dispAllowed(powers: number[], near: Near[]): Uint8Array[] {
  const on = powers.map((p) => new Uint8Array((2 ** p + 1) ** 2).fill(1));
  /** A square is split in four around its middle. The middle of a small square needs the two sides it touches of the big one split, and a split side needs the middles on both sides of it. */
  const settle = (i: number) => {
    const n = 2 ** powers[i], a = on[i], has = (x: number, y: number) => x < 0 || y < 0 || x > n || y > n || a[y * (n + 1) + x] === 1;
    for (let h = n / 2; h >= 1; h /= 2) {
      if (h < n / 2) for (let y = h; y < n; y += 2 * h) for (let x = h; x < n; x += 2 * h) { const sx = (x - h) % (4 * h) ? 1 : -1, sy = (y - h) % (4 * h) ? 1 : -1; if (!has(x + sx * h, y - sy * h) || !has(x - sx * h, y + sy * h)) a[y * (n + 1) + x] = 0; }
      for (let y = 0; y <= n; y += h) { const level = (y / h) % 2 === 0; for (let x = level ? h : 0; x <= n; x += 2 * h) if (level ? !has(x, y - h) || !has(x, y + h) : !has(x - h, y) || !has(x + h, y)) a[y * (n + 1) + x] = 0; }
    }
  };
  for (let again = true; again;) {
    again = false;
    powers.forEach((p, i) => {
      const n = 2 ** p; let lost = false;
      near[i].edges.forEach((s, e) => { for (const q of s) if (q) {
        const f = (q.turn + e + 2) & 3, m = 2 ** powers[q.to], from = q.span === 2 ? n / 2 : 0, long = q.span ? n / 2 : n, his = q.there === 2 ? m / 2 : 0, size = q.there ? m / 2 : m;
        for (let t = 1; t < long; t++) {
          const k = along(e, from + t, n + 1); if (!on[i][k]) continue;
          // Neighbours count against each other, unless one of them is a right or bottom side.
          const r = (e < 2) === (f < 2) ? 1 - t / long : t / long, u = his + r * size;
          if (!Number.isInteger(u) || !on[q.to][along(f, u, m + 1)]) { on[i][k] = 0; lost = true; }
        }
      } });
      if (lost) { settle(i); again = true; }
    });
  }
  return on;
}

// Around the middle of a square, clockwise from the lower right. -1 is a side, the others the small square in that corner.
const RING: [number, number, number][] = [[1, -1, 3], [0, -1, -1], [-1, -1, 2], [-1, 0, -1], [-1, 1, 1], [0, 1, -1], [1, 1, 0], [1, 0, -1], [1, -1, 3]], KIDS: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
/** The triangles left with some points gone, in the order the game's own tools walk them. */
export function dispMesh(power: number, on?: Uint8Array): number[] {
  const w = 2 ** power + 1, out: number[] = [];
  const walk = (x: number, y: number, h: number) => {
    const kid = KIDS.map(([a, b]) => h > 1 && (!on || on[(y + b * h / 2) * w + x + a * h / 2] === 1));
    KIDS.forEach(([a, b], i) => { if (kid[i]) walk(x + a * h / 2, y + b * h / 2, h / 2); });
    let last = -1;
    for (const [a, b, k] of RING) { if (k >= 0 && kid[k]) { last = -1; continue; } const v = (y + b * h) * w + x + a * h; if (on && !on[v]) continue; if (last >= 0) out.push(last, v, y * w + x); last = v; }
  };
  walk((w - 1) / 2, (w - 1) / 2, (w - 1) / 2); return out;
}
/** How much of each corner of a triangle makes up a point, in the plane. */
function share(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, x: number, y: number): Vec3 {
  const twice = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => f32(f32(f32(bx - ax) * f32(cy - ay)) - f32(f32(by - ay) * f32(cx - ax))), k = f32(1 / twice(ax, ay, bx, by, cx, cy));
  return [f32(twice(bx, by, cx, cy, x, y) * k), f32(twice(cx, cy, ax, ay, x, y) * k), f32(twice(ax, ay, bx, by, x, y) * k)];
}

// The shape around a displacement. The game keeps things from falling through by it. Its corners are points of the grid, and it is stored in bytes, so it has at most 87 corners.
interface Hull { base: number; tris: number[][] }
const CORNERS = 87, SLACK = 0.01;
/** The convex shape around some of the points, by number. Null when they are flat. */
export function hullOf(pts: Vec3[], ids: number[]): number[][] | null {
  // A little noise, so that points in one line or plane need no care of their own.
  const at = (i: number): Vec3 => { const s = (k: number) => { const x = Math.sin((i + 1) * k) * 43758.5453; return (x - Math.floor(x) - 0.5) * 1e-3; }; return [pts[i][0] + s(12.9898), pts[i][1] + s(78.233), pts[i][2] + s(37.719)]; };
  interface F { v: number[]; n: Vec3; d: number; far: number; best: number }
  const out = new Set<number>();
  for (;;) {
    const list = ids.filter((i) => !out.has(i)), P = new Map(list.map((i) => [i, at(i)])), far = (f: (p: Vec3) => number) => { let b = list[0], m = -Infinity; for (const i of list) { const q = f(P.get(i)!); if (q > m) { m = q; b = i; } } return { b, m }; };
    const a = far((p) => -p[0] - p[1] * 1e-3 - p[2] * 1e-6).b, A = P.get(a)!, b = far((p) => dist(p, A)).b, B = P.get(b)!, c = far((p) => len(cross(sub(p, A), sub(B, A)))).b, x = cross(sub(B, A), sub(P.get(c)!, A)), l = len(x); if (!l) return null;
    const n = mul(x, 1 / l), h = far((p) => Math.abs(dot(n, sub(p, A)))); if (h.m < 0.02) return null;
    const D = P.get(h.b)!, make = (v: number[]): F => { const [p, q, r] = v.map((i) => P.get(i)!), u = cross(sub(q, p), sub(r, p)), k = len(u), m = k ? mul(u, 1 / k) : u, d = dot(m, p); let top = SLACK, best = -1; for (const i of list) { if (v.includes(i)) continue; const s = dot(m, P.get(i)!) - d; if (s > top) { top = s; best = i; } } return { v, n: m, d, far: top, best }; };
    const base = dot(n, sub(D, A)) > 0 ? [a, c, b] : [a, b, c]; let faces = [base, [base[1], base[0], h.b], [base[2], base[1], h.b], [base[0], base[2], h.b]].map(make);
    for (let count = 4; count < CORNERS; count++) {
      let f: F | null = null; for (const g of faces) if (g.best >= 0 && (!f || g.far > f.far)) f = g; if (!f) break;
      const p = P.get(f.best)!, id = f.best, edge = new Map<string, F>(); for (const g of faces) g.v.forEach((v, i) => edge.set(`${v},${g.v[(i + 1) % 3]}`, g));
      const seen = new Set([f]), rim: [number, number][] = [], todo = [f];
      while (todo.length) { const g = todo.pop()!; g.v.forEach((v, i) => { const w = g.v[(i + 1) % 3], o = edge.get(`${w},${v}`)!; if (seen.has(o)) return; if (dot(o.n, p) - o.d > 0) { seen.add(o); todo.push(o); } }); }
      for (const g of seen) g.v.forEach((v, i) => { const w = g.v[(i + 1) % 3]; if (!seen.has(edge.get(`${w},${v}`)!)) rim.push([v, w]); });
      faces = [...faces.filter((g) => !seen.has(g)), ...rim.map(([v, w]) => make([v, w, id]))];
    }
    // A triangle as thin as a line has no side to speak of: leave out its middle corner and start again.
    let drop = -1; for (const f of faces) { const q = f.v.map((i) => pts[i]), e = [0, 1, 2].map((i) => dist(q[(i + 1) % 3], q[(i + 2) % 3])), k = e.indexOf(Math.max(...e)); if (len(cross(sub(q[1], q[0]), sub(q[2], q[0]))) / (e[k] || 1) < SLACK) { drop = f.v[k]; break; } }
    if (drop < 0) return faces.map((f) => f.v); out.add(drop);
  }
}
/** The hulls of one displacement as the game stores them. `mesh` is what `dispMesh` gives, so it runs clockwise. Numbers of points have to fit in a byte, so the finest grid is cut in two. */
export function physDisp(pts: Vec3[], power: number, mesh: number[]): Uint8Array {
  const n = 2 ** power, w = n + 1, hulls: Hull[] = [];
  for (const [lo, hi] of n > 8 ? [[0, n / 2], [n / 2, n]] : [[0, n]]) {
    const base = lo * w, count = (hi - lo + 1) * w, last = count - 1, ids = Array.from({ length: count }, (_, i) => base + i);
    // What is flat gets a flat shape: both of its sides, with one point inside for the back.
    const flat = [[2 * n, 0, n], [0, last, n], [0, last - n, last], [2 * n, n, last], [last - n, 0, 2 * n], [last - n, 2 * n, last]];
    hulls.push({ base, tris: hullOf(pts, ids)?.map((t) => t.map((v) => v - base)) ?? flat });
  }
  const parts: number[][] = [], heads: number[] = [], own = new Set<string>(), sides = new Set<number>();
  for (let i = 0; i < mesh.length; i += 3) for (let k = 0; k < 3; k++) { const [a, b, c] = [mesh[i + (k + 2) % 3], mesh[i + (k + 1) % 3], mesh[i + k]]; own.add(`${a},${b},${c}`); sides.add(Math.min(a, b) * 65536 + Math.max(a, b)); }
  for (const { base, tris } of hulls) {
    // What the hull shares with the surface itself goes last.
    const real = (t: number[]) => own.has(t.map((v) => v + base).join()), list = [...tris.filter((t) => !real(t)), ...tris.filter(real)], edges: [number, number][] = [], at = new Map<string, number>();
    const all: { a: number; b: number; real: boolean }[] = [], num = (a: number, b: number) => `${Math.min(a, b)},${Math.max(a, b)}`;
    for (const t of list) t.forEach((a, i) => { const b = t[(i + 1) % 3], k = num(a, b); if (!at.has(k)) { at.set(k, all.length); all.push({ a, b, real: sides.has((Math.min(a, b) + base) * 65536 + Math.max(a, b) + base) }); } });
    const order = [...all.filter((e) => !e.real), ...all.filter((e) => e.real)]; order.forEach((e, i) => { at.set(num(e.a, e.b), i); edges.push([e.a, e.b]); });
    // The triangle a needle pushed straight in would come out of.
    const flat = list.map((t) => { const [p, q, r] = t.map((v) => pts[v + base]), x = cross(sub(q, p), sub(r, p)), l = len(x) || 1, m = mul(x, 1 / l); return { n: m, d: dot(m, p), c: mul(add(add(p, q), r), 1 / 3) }; });
    const behind = flat.map((f, i) => { let out = i ? 0 : 1, near = Infinity; flat.forEach((g, j) => { const s = -dot(g.n, f.n); if (j === i || s < 1e-4) return; const d = (g.d - dot(g.n, f.c)) / s; if (d < near - 1e-6) { near = d; out = j; } }); return out; });
    heads.push(list.length, tris.length - tris.filter(real).length, edges.length, all.filter((e) => !e.real).length, base);
    parts.push([...list.flatMap((t, i) => [...t.map((a, k) => at.get(num(a, t[(k + 1) % 3]))!), behind[i]]), ...edges.flat()]);
  }
  return Uint8Array.from([hulls.length, 0, 0, 0, ...heads, ...parts.flat()]);
}

const SOLIDS = 0x2 | 0x1 | 0x8 | 0x10000 | 0x20000;
export function dispLumps(list: DispPart[]): DispLumps {
  const sizes = list.map((p) => (2 ** p.disp.power + 1) ** 2), info = new DataView(new ArrayBuffer(list.length * 176)), corners = list.map((p) => cornersOf(p.disp, p.poly)), moved = list.map((p) => movesOf(p.disp));
  const near = dispNear(corners, corners.map((c, i) => c.map((p, k) => { const n = 2 ** list[i].disp.power, m = moved[i][[0, n * (n + 1), n * (n + 2), n][k]]; return add(p, mul(m.vec, m.dist)); }))), on = dispAllowed(list.map((p) => p.disp.power), near);
  const verts = new Float32Array(sizes.reduce((n, s) => n + s * 5, 0)), tris: number[] = [], samples: number[] = [], phys: Uint8Array[] = []; let v = 0;
  list.forEach((p, i) => {
    const d = p.disp, o = i * 176, n = 2 ** d.power, w = n + 1, c = corners[i], moves = moved[i], mesh = dispMesh(d.power, on[i]);
    const flat = (k: number) => { const y = Math.floor(k / w) / n; return lerp(lerp(c[0], c[1], y), lerp(c[3], c[2], y), k % w / n); }, pts = moves.map((m, k) => add(flat(k), mul(m.vec, m.dist)));
    // A point that the mesh leaves out is put on the triangle that covers it.
    const used = new Set(mesh);
    if (used.size < pts.length) for (let k = 0; k < pts.length; k++) if (!used.has(k)) for (let t = 0; t < mesh.length; t += 3) {
      const [a, b, e] = [mesh[t], mesh[t + 1], mesh[t + 2]], s = share(a % w, Math.floor(a / w), b % w, Math.floor(b / w), e % w, Math.floor(e / w), k % w, Math.floor(k / w)); if (s.some((x) => x < 0 || x > 1)) continue;
      pts[k] = add(add(mul(pts[a], s[0]), mul(pts[b], s[1])), mul(pts[e], s[2])); moves[k] = { vec: sub(pts[k], flat(k)), dist: 1 }; break;
    }
    [...d.start, v, tris.length].forEach((x, a) => a < 3 ? info.setFloat32(o + a * 4, x, true) : info.setInt32(o + a * 4, x, true));
    // The top bit says that these are flags.
    info.setInt32(o + 20, d.power, true); info.setUint32(o + 24, (Number(d.flags) | 0x80000000) >>> 0, true); info.setInt32(o + 32, p.contents, true); info.setUint16(o + 36, p.face, true); info.setInt32(o + 44, samples.length, true);
    near[i].edges.forEach((e, a) => e.forEach((s, b) => { const q = o + 48 + a * 12 + b * 6; info.setUint16(q, s ? s.to : 0xffff, true); if (s) { info.setUint8(q + 2, s.turn); info.setUint8(q + 3, s.span); info.setUint8(q + 4, s.there); } }));
    near[i].corners.forEach((l, a) => { const q = o + 96 + a * 10; l.forEach((x, b) => info.setUint16(q + b * 2, x, true)); info.setUint8(q + 8, l.length); });
    const bits = new Uint32Array(10).fill(0xffffffff); on[i].forEach((x, k) => { if (!x) bits[k >> 5] &= ~(1 << (k & 31)); }); bits.forEach((x, k) => info.setUint32(o + 136 + k * 4, x, true));
    moves.forEach((m, k) => { verts.set([...m.vec, m.dist, d.alphas[k]], (v + k) * 5); }); v += pts.length;
    // Whether one can walk or build there, as the map says or as it insists.
    for (const t of d.tags) tris.push(((t & 2 ? t & 4 : t & 1) ? 2 : 0) | ((t & 16 ? t & 32 : t & 8) ? 4 : 0));
    // Each light sample: its triangle, in the order they are walked, and its place in it.
    const [U, V] = dispSize(d, p.poly, p.step), all = dispMesh(d.power), lx = (k: number) => f32(k % w * U / n + 0.5), ly = (k: number) => f32(Math.floor(k / w) * V / n + 0.5);
    const wide = U + 1, off = new Float64Array(wide * (V + 1)).fill(Infinity), of = new Uint16Array(off.length), part = new Float64Array(off.length * 3);
    for (let t = 0; t < all.length; t += 3) {
      const [ax, bx, cx] = [lx(all[t]), lx(all[t + 1]), lx(all[t + 2])], [ay, by, cy] = [ly(all[t]), ly(all[t + 1]), ly(all[t + 2])];
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1)), x1 = Math.min(U, Math.ceil(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1)), y1 = Math.min(V, Math.ceil(Math.max(ay, by, cy)));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = y * wide + x; if (!off[k]) continue; const g = share(ax, ay, bx, by, cx, cy, x + 0.5, y + 0.5), out = -Math.min(g[0], g[1], g[2], 0); if (out < off[k]) { off[k] = out; of[k] = t / 3; part.set(g, k * 3); } }
    }
    for (let k = 0; k < of.length; k++) { if (of[k] >= 255) samples.push(255, of[k] - 255); else samples.push(of[k]); for (let a = 0; a < 3; a++) samples.push(Math.trunc(Math.min(1, Math.max(0, part[k * 3 + a])) * 255.9)); }
    phys.push(p.contents & SOLIDS ? physDisp(pts, d.power, mesh) : new Uint8Array(0));
  });
  const head = 2 + list.length * 2, all = new Uint8Array(phys.reduce((n, p) => n + p.length, head)), hv = new DataView(all.buffer); hv.setUint16(0, list.length, true); let at = head;
  phys.forEach((p, i) => { hv.setUint16(2 + i * 2, p.length || 0xffff, true); all.set(p, at); at += p.length; });
  return { info: new Uint8Array(info.buffer), verts: new Uint8Array(verts.buffer), tris: new Uint8Array(Uint16Array.from(tris).buffer), samples: Uint8Array.from(samples), phys: all };
}
