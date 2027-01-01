import { add, applyInvT, applyPoint, applyVec, type Box, compose, cross, dot, emptyBox, growBox, len, type Mat, mul, norm, sub, translation, type Vec3 } from './math';
import { geoOf, hullSolid } from './solid';

// Lets props fall and come to rest on the map, much as they would in the game.

/** A shape without dents. Bodies and the map are made of these. */
export interface Hull { verts: Vec3[]; faces: { n: Vec3; idx: number[] }[]; /** Directions of its edges, each once. */ edges: Vec3[]; box: Box; mid: Vec3; volume: number }
/** Builds a hull around points. Many points are thinned to the ones that stick out furthest. */
export function hullOf(points: Vec3[]): Hull | null {
  let p = points;
  if (p.length > 40) { const keep = new Set<Vec3>(); for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) { if (!x && !y && !z) continue; let best = p[0], far = -Infinity; for (const q of p) { const d = q[0] * x + q[1] * y + q[2] * z; if (d > far) { far = d; best = q; } } keep.add(best); } p = [...keep]; }
  const b = emptyBox(); for (const q of p) growBox(b, q);
  // Something flat, such as a sign, gets a little thickness.
  const thin = [0, 1, 2].filter((a) => b.max[a] - b.min[a] < 1); if (thin.length) p = p.flatMap((q) => [-0.5, 0.5].map((s) => q.map((v, a) => (thin.includes(a) ? v + s : v)) as Vec3));
  const s = hullSolid(p); if (!s) return null;
  const g = geoOf(s); if (!g.valid) return null;
  return fromFaces(g.verts, g.planes.map((q, i) => ({ n: q.n, idx: g.faceVerts[i] })), g.edges);
}
export function fromFaces(verts: Vec3[], faces: { n: Vec3; idx: number[] }[], lines: [number, number][]): Hull {
  const box = emptyBox(); for (const v of verts) growBox(box, v);
  const edges: Vec3[] = []; for (const [a, b] of lines) { const d = norm(sub(verts[b], verts[a])); if (!edges.some((e) => Math.abs(dot(e, d)) > 0.9995)) edges.push(d); }
  let volume = 0, mid: Vec3 = [0, 0, 0]; const o = verts[0];
  for (const f of faces) for (let k = 2; k < f.idx.length; k++) { const a = verts[f.idx[0]], b = verts[f.idx[k - 1]], c = verts[f.idx[k]], v = Math.abs(dot(sub(a, o), cross(sub(b, o), sub(c, o)))) / 6; volume += v; mid = add(mid, mul(add(add(a, b), add(c, o)), v / 4)); }
  return { verts, faces, edges, box, volume, mid: volume > 1e-6 ? mul(mid, 1 / volume) : mul(add(box.min, box.max), 0.5) };
}
/** Moves a hull, or stretches it. */
export function moveHull(h: Hull, m: Mat): Hull {
  const verts = h.verts.map((v) => applyPoint(m, v)), box = emptyBox(), k = Math.cbrt(Math.abs(dot([m[0], m[4], m[8]], cross([m[1], m[5], m[9]], [m[2], m[6], m[10]])))) || 1; for (const v of verts) growBox(box, v);
  return { verts, faces: h.faces.map((f) => ({ n: norm(applyInvT(m, f.n)), idx: f.idx })), edges: h.edges.map((e) => norm(applyVec(m, e))), box, mid: applyPoint(m, h.mid), volume: h.volume * k ** 3 };
}
/** A triangle of terrain as a thin slab below its surface. */
export function slab(a: Vec3, b: Vec3, c: Vec3, up: Vec3, thick = 12): Hull | null { const n0 = norm(cross(sub(b, a), sub(c, a))); if (!len(n0)) return null; const n = dot(n0, up) < 0 ? mul(n0, -1) : n0, d = mul(n, -thick); return hullOf([a, b, c, add(a, d), add(b, d), add(c, d)]); }

const M = 1 / 0.0254;
/** The solid pieces of a model, from its collision file. Only the first solid counts: the rest belong to ragdolls. */
export const readPHY = (d: Uint8Array): Vec3[][] => solidsOf(d, 1).solids[0] ?? [];
/** Every solid of a collision file with its pieces, and the text after them that says how they hang together. */
export function solidsOf(d: Uint8Array, most = 256): { solids: Vec3[][][]; text: string } {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), solids: Vec3[][][] = [];
  if (d.length < 24) return { solids, text: '' };
  const count = Math.min(most, v.getInt32(8, true) || 1); let head = v.getInt32(0, true);
  for (let i = 0; i < count; i++) {
    const out: Vec3[][] = []; if (head < 16 || head + 4 > d.length) break; const size = v.getInt32(head, true), at = head + 4; if (size <= 0) break; head = at + size;
    if (size < 76 || at + size > d.length || v.getUint32(at, true) !== 0x59485056 || v.getInt16(at + 6, true) !== 0) { solids.push(out); continue; }
    const s = at + 28, root = s + v.getInt32(s + 32, true), end = at + size, seen = new Set<number>();
    const walk = (n: number, depth: number) => {
      if (depth > 64 || n < s || n + 28 > end || seen.has(n)) return; seen.add(n);
      const right = v.getInt32(n, true), off = v.getInt32(n + 4, true);
      if (right) { walk(n + 28, depth + 1); walk(n + right, depth + 1); return; }
      const l = n + off; if (l < s || l + 16 > end) return;
      const pts = l + v.getInt32(l, true), tris = v.getInt16(l + 12, true), used = new Set<number>();
      for (let t = 0; t < tris && l + 32 + t * 16 <= end; t++) for (let e = 0; e < 3; e++) used.add(v.getUint16(l + 20 + t * 16 + e * 4, true));
      const p: Vec3[] = []; for (const i of used) { const o = pts + i * 16; if (o < s || o + 12 > end) return; p.push([v.getFloat32(o, true) * M, v.getFloat32(o + 8, true) * M, -v.getFloat32(o + 4, true) * M]); }
      if (p.length > 3) out.push(p);
    };
    walk(root, 0); solids.push(out);
  }
  let text = ''; if (count >= v.getInt32(8, true)) for (let i = head; i < d.length && d[i]; i++) text += String.fromCharCode(d[i]); return { solids, text };
}

type Q = [number, number, number, number];
const turn = (q: Q): Mat => { const [x, y, z, w] = q; return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0, 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0, 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0]; };
interface Body { id: number; shapes: Hull[]; now: Hull[]; box: Box; im: number; ii: Vec3; pos: Vec3; q: Q; rot: Mat; v: Vec3; w: Vec3; still: number; /** At rest, with everything it touches at rest too. */ nap: boolean; start: Mat; com: Vec3; near: Hull[]; asked: Vec3 | null; push: Vec3 }
interface Contact { a: Body; b: Body | null; p: Vec3; n: Vec3; deep: number; ra: Vec3; rb: Vec3; t: [Vec3, Vec3]; m: [number, number, number]; j: [number, number, number]; back: number; ease: number }

const apart = (a: Box, b: Box, e = 0) => a.min[0] > b.max[0] + e || b.min[0] > a.max[0] + e || a.min[1] > b.max[1] + e || b.min[1] > a.max[1] + e || a.min[2] > b.max[2] + e || b.min[2] > a.max[2] + e;
/** Where two hulls touch: the way that parts them soonest, and the points along it. */
export function touch(A: Hull, B: Hull, slack = 0.4): { n: Vec3; pts: { p: Vec3; deep: number }[] } | null {
  let best = Infinity, bx = 0, by = 0, bz = 0, kind = 0, face = 0; const da = sub(A.mid, B.mid);
  const test = (x: number, y: number, z: number, k: number, f: number, cost: number) => {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of A.verts) { const d = v[0] * x + v[1] * y + v[2] * z; if (d < a0) a0 = d; if (d > a1) a1 = d; } for (const v of B.verts) { const d = v[0] * x + v[1] * y + v[2] * z; if (d < b0) b0 = d; if (d > b1) b1 = d; }
    const up = b1 - a0, down = a1 - b0; if (up < -slack || down < -slack) return false;
    // Which way out: a face knows its own side, an edge pair takes the shorter.
    const s = k === 1 ? 1 : k === 2 ? -1 : up < down ? 1 : -1, deep = (s > 0 ? up : down) + cost; if (deep < best) { best = deep; bx = x * s; by = y * s; bz = z * s; kind = k; face = f; } return true;
  };
  for (let i = 0; i < B.faces.length; i++) { const n = B.faces[i].n; if (!test(n[0], n[1], n[2], 1, i, 0)) return null; }
  for (let i = 0; i < A.faces.length; i++) { const n = A.faces[i].n; if (!test(n[0], n[1], n[2], 2, i, 0.05)) return null; }
  for (const e of A.edges) for (const f of B.edges) { const x = e[1] * f[2] - e[2] * f[1], y = e[2] * f[0] - e[0] * f[2], z = e[0] * f[1] - e[1] * f[0], l = Math.hypot(x, y, z); if (l < 0.02) continue; if (!test(x / l, y / l, z / l, 3, 0, 0.15)) return null; }
  const n: Vec3 = [bx, by, bz]; if (kind === 3 && dot(n, da) < 0 && best > 2) { /* deep inside: keep the shortest way out */ }
  // The flattest face of one is cut to the outline of the other.
  const pick = (h: Hull, d: Vec3) => { let k = 0, m = -Infinity; h.faces.forEach((f, i) => { const x = dot(f.n, d); if (x > m) { m = x; k = i; } }); return { k, m }; };
  const fb = pick(B, n), fa = pick(A, mul(n, -1)), onB = kind === 1 || (kind === 3 && fb.m >= fa.m), R = onB ? B : A, I = onB ? A : B, rf = R.faces[kind === 1 || kind === 2 ? face : onB ? fb.k : fa.k], inc = pick(I, mul(rf.n, -1));
  let poly = I.faces[inc.k].idx.map((i) => I.verts[i]); const rp = rf.idx.map((i) => R.verts[i]), c = mul(rp.reduce(add, [0, 0, 0] as Vec3), 1 / rp.length);
  for (let i = 0; i < rp.length && poly.length; i++) {
    const a = rp[i], b = rp[(i + 1) % rp.length]; let s = norm(cross(sub(b, a), rf.n)); if (dot(s, sub(c, a)) > 0) s = mul(s, -1); const lim = dot(s, a), next: Vec3[] = [];
    for (let k = 0; k < poly.length; k++) { const p = poly[k], q = poly[(k + 1) % poly.length], x = dot(s, p) - lim, y = dot(s, q) - lim; if (x <= 0) next.push(p); if (x * y < 0) next.push(add(p, mul(sub(q, p), x / (x - y)))); }
    poly = next;
  }
  const top = dot(rf.n, rp[0]), pts = poly.map((p) => ({ p, deep: top - dot(rf.n, p) })).filter((x) => x.deep > -slack);
  if (!pts.length || (kind === 3 && Math.max(fa.m, fb.m) < 0.9)) { const reach = (h: Hull, d: Vec3) => { let m = -Infinity; for (const v of h.verts) m = Math.max(m, dot(v, d)); const l = h.verts.filter((v) => dot(v, d) > m - 0.05); return mul(l.reduce(add, [0, 0, 0] as Vec3), 1 / l.length); }; const p = mul(add(reach(A, mul(n, -1)), reach(B, n)), 0.5); return { n, pts: [{ p, deep: best }] }; }
  const out: Vec3 = onB ? rf.n : mul(rf.n, -1);
  if (pts.length > 4) { // Four spread out points hold a face as well as twenty.
    const [u] = [norm(cross(Math.abs(out[2]) > 0.7 ? [1, 0, 0] : [0, 0, 1], out))], w = cross(out, u), keep = new Set<(typeof pts)[number]>(); for (const d of [add(u, w), sub(u, w), mul(add(u, w), -1), sub(w, u)]) keep.add(pts.reduce((m, x) => (dot(x.p, d) > dot(m.p, d) ? x : m))); return { n: out, pts: [...keep] };
  }
  return { n: out, pts };
}

export interface Loose { id: number; /** The pieces it is made of, around its own origin. */ hulls: Hull[]; at: Mat }
/** A stretch of time in which things fall. */
export class Drop {
  private list: Body[] = []; time = 0; done = false;
  constructor(items: Loose[], private world: Hull[]) {
    for (const it of items) {
      // Any sizing goes into the shape, so the rest is only turning and moving.
      const k = [0, 1, 2].map((c) => Math.hypot(it.at[c], it.at[c + 4], it.at[c + 8]) || 1), shapes = k.every((x) => x === 1) ? it.hulls : it.hulls.map((h) => moveHull(h, [k[0], 0, 0, 0, 0, k[1], 0, 0, 0, 0, k[2], 0]));
      const vol = shapes.reduce((n, h) => n + h.volume, 0), com = mul(shapes.reduce((c, h) => add(c, mul(h.mid, h.volume)), [0, 0, 0] as Vec3), 1 / vol), b = emptyBox(); for (const h of shapes) { growBox(b, h.box.min); growBox(b, h.box.max); }
      const s = sub(b.max, b.min).map((x) => Math.max(4, x)) as Vec3, mass = Math.max(8, vol), i = (x: number, y: number) => 12 / (mass * (x * x + y * y)), r = it.at.map((x, n) => (n % 4 === 3 ? 0 : x / k[n % 4])) as Mat;
      const o: Body = { id: it.id, shapes: shapes.map((h) => moveHull(h, translation(mul(com, -1)))), now: [], box: b, im: 1 / mass, ii: [i(s[1], s[2]), i(s[0], s[2]), i(s[0], s[1])], pos: add([it.at[3], it.at[7], it.at[11]], applyVec(r, com)), q: [0, 0, 0, 1], rot: r, v: [0, 0, 0], w: [0, 0, 0], still: 0, nap: false, start: r, com, near: [], asked: null, push: [0, 0, 0] };
      this.place(o); this.list.push(o);
    }
  }
  private place(b: Body) {
    b.rot = compose(turn(b.q), b.start); const m = [...b.rot] as Mat; m[3] = b.pos[0]; m[7] = b.pos[1]; m[11] = b.pos[2]; b.now = b.shapes.map((h) => moveHull(h, m)); b.box = emptyBox(); for (const h of b.now) { growBox(b.box, h.box.min); growBox(b.box, h.box.max); }
    if (!b.asked || len(sub(b.asked, b.pos)) > 48) { b.asked = b.pos; b.near = this.world.filter((h) => !apart(h.box, b.box, 64)); }
  }
  /** Turns a push by how hard the body is to spin. */
  private spin(b: Body, t: Vec3): Vec3 { const r = b.rot, l = [r[0] * t[0] + r[4] * t[1] + r[8] * t[2], r[1] * t[0] + r[5] * t[1] + r[9] * t[2], r[2] * t[0] + r[6] * t[1] + r[10] * t[2]]; return applyVec(r, [l[0] * b.ii[0], l[1] * b.ii[1], l[2] * b.ii[2]]); }
  step(dt = 1 / 120) {
    if (this.done) return; this.time += dt; const all: Contact[] = [];
    for (const b of this.list) if (!b.nap) { b.v = [b.v[0], b.v[1], b.v[2] - 600 * dt]; const s = len(b.v); if (s > 1200) b.v = mul(b.v, 1200 / s); }
    const meet = (a: Body, b: Body | null, A: Hull, B: Hull) => {
      if (apart(A.box, B.box, 0.4)) return; const t = touch(A, B); if (!t) return;
      const u = norm(cross(Math.abs(t.n[2]) > 0.7 ? [1, 0, 0] : [0, 0, 1], t.n)), w = cross(t.n, u);
      for (const { p, deep } of t.pts) {
        const ra = sub(p, a.pos), rb: Vec3 = b ? sub(p, b.pos) : [0, 0, 0], m = [t.n, u, w].map((d) => { const x = this.spin(a, cross(ra, d)), y = b ? this.spin(b, cross(rb, d)) : [0, 0, 0] as Vec3; return 1 / (a.im + dot(cross(x, ra), d) + (b ? b.im + dot(cross(y, rb), d) : 0)); }) as Contact['m'], hit = dot(this.speed(a, b, ra, rb), t.n);
        all.push({ a, b, p, n: t.n, deep, ra, rb, t: [u, w], m, j: [0, 0, 0], ease: 0, back: hit < -60 ? -hit * 0.12 : 0 });
      }
    };
    for (let i = 0; i < this.list.length; i++) {
      const a = this.list[i];
      if (!a.nap) for (const h of a.near) if (!apart(h.box, a.box, 0.4)) for (const s of a.now) meet(a, null, s, h);
      for (let k = i + 1; k < this.list.length; k++) { const b = this.list[k]; if ((a.nap && b.nap) || apart(a.box, b.box, 0.4)) continue; for (const s of a.now) for (const t of b.now) meet(a, b, s, t); }
    }
    for (let n = 0; n < 14; n++) for (const c of all) {
      const go = (d: Vec3, want: number, k: 0 | 1 | 2, lo: number, hi: number) => { const x = (want - dot(this.speed(c.a, c.b, c.ra, c.rb), d)) * c.m[k], j = Math.min(hi, Math.max(lo, c.j[k] + x)), by = j - c.j[k]; c.j[k] = j; if (by) this.shove(c, mul(d, by)); };
      // A gap still open may close, but no further.
      go(c.n, c.deep < 0 ? c.deep / dt : c.back, 0, 0, Infinity); const f = c.j[0] * 0.65; go(c.t[0], 0, 1, -f, f); go(c.t[1], 0, 2, -f, f);
    }
    // Overlaps are eased apart without adding speed.
    for (let n = 0; n < 10; n++) for (const c of all) {
      const x = Math.min(2, (c.deep - 0.05) * 0.25); if (x <= 0) continue; const k = c.a.im + (c.b?.im ?? 0), has = dot(c.a.push, c.n) - (c.b ? dot(c.b.push, c.n) : 0), was = c.ease; c.ease = Math.max(0, was + (x - has) / k); const by = c.ease - was; if (!by) continue;
      c.a.push = add(c.a.push, mul(c.n, by * c.a.im)); if (c.b) c.b.push = sub(c.b.push, mul(c.n, by * c.b.im));
    }
    // Things that touch come to rest together, so a pile does not creep.
    const root = new Map<Body, Body>(this.list.map((b) => [b, b])), top = (b: Body): Body => { let x = b; while (root.get(x) !== x) x = root.get(x)!; return x; };
    for (const c of all) if (c.b) root.set(top(c.a), top(c.b));
    const rest = new Map<Body, number>(); for (const b of this.list) { const t = top(b); rest.set(t, Math.min(rest.get(t) ?? Infinity, b.still)); } for (const b of this.list) b.nap = rest.get(top(b))! >= 0.5;
    let moving = false;
    for (const b of this.list) {
      if (b.nap) { b.v = [0, 0, 0]; b.w = [0, 0, 0]; b.push = [0, 0, 0]; continue; } moving = true;
      const calm = len(b.v) < 5 && len(b.w) < 0.12; b.v = mul(b.v, calm ? 0.96 : 0.9995); b.w = mul(b.w, calm ? 0.94 : 0.992);
      b.pos = add(add(b.pos, mul(b.v, dt)), b.push); b.push = [0, 0, 0]; const [x, y, z, w] = b.q, [i, j, k] = mul(b.w, dt / 2), q: Q = [x + i * w + j * z - k * y, y + j * w + k * x - i * z, z + k * w + i * y - j * x, w - i * x - j * y - k * z], l = Math.hypot(...q); b.q = q.map((n) => n / l) as Q;
      b.still = calm ? b.still + dt : 0; this.place(b);
    }
    if (!moving || this.time > 12) this.done = true;
  }
  private speed(a: Body, b: Body | null, ra: Vec3, rb: Vec3): Vec3 { const v = add(a.v, cross(a.w, ra)); return b ? sub(v, add(b.v, cross(b.w, rb))) : v; }
  private shove(c: Contact, j: Vec3) { c.a.v = add(c.a.v, mul(j, c.a.im)); c.a.w = add(c.a.w, this.spin(c.a, cross(c.ra, j))); if (c.b) { c.b.v = sub(c.b.v, mul(j, c.b.im)); c.b.w = sub(c.b.w, this.spin(c.b, cross(c.rb, j))); } }
  /** How each thing has moved since the start, by id. Things that fell out of the map are left out. */
  moves(floor = -Infinity): Map<number, Mat> {
    const out = new Map<number, Mat>();
    for (const b of this.list) { if (b.pos[2] < floor) continue; const r0 = b.start, inv: Mat = [r0[0], r0[4], r0[8], 0, r0[1], r0[5], r0[9], 0, r0[2], r0[6], r0[10], 0], r = compose(b.rot, inv), at = sub(b.pos, applyVec(b.rot, b.com)), was = this.from.get(b.id)!, t = sub(at, applyVec(r, was)); r[3] = t[0]; r[7] = t[1]; r[11] = t[2]; out.set(b.id, r); }
    return out;
  }
  private from = new Map<number, Vec3>(); 
  /** Remembers where things were, to tell how far they went. */
  begin() { for (const b of this.list) this.from.set(b.id, sub(b.pos, applyVec(b.rot, b.com))); return this; }
}
