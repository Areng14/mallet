import { applyPoint, cross, dot, len, type Mat, sub, type Vec3 } from '../core/math';
import { Blocks, Gpu } from '../light/gpu';
import { COMMON, GROUP, kindAt, nearest } from '../light/shaders';
import { buildWide, type Wide } from '../light/wide';
import { SIDE, STEP } from './grid';

// Works out bounced light for the 3D view: light lands on every surface, bounces a few times, and is
// then gathered at a grid of points that walls and props read from.

/** A flat piece of a brush or terrain. `color` is how much light it gives back; null gives back none, 'sky' lets the sky in. */
export interface Poly { pts: Float32Array; normal: Vec3; color: Vec3 | null | 'sky' }
/** Nineteen numbers a light, in the order of the shader's struct. Kinds as in the compiled map: 0 glowing surface, 1 point, 2 spot, 3 sun. */
export type Ask = { warm: true } | { id: number; /** Left out when only lights changed. */ scene?: { polys: Poly[]; props: { model: string; at: Mat }[]; fill: Float32Array }; lights: Float32Array; kinds: Uint32Array; sky: Vec3; bend: boolean; bounces: number } | { models: { key: string; pos: Float32Array; index: Uint32Array }[] };
export interface Grid { id: number; min: Vec3; dim: [number, number, number]; index: Float32Array; bricks: [number, number, number]; size: [number, number, number]; data: Uint16Array; ms: number; /** Preparing, bounces, grid. */ times: number[]; close: number; texels: number; probes: number; tris: number; }
export type Answer = Grid | { error: string } | { none: number };

const CELLS = SIDE - 1, BRICK = STEP * CELLS, BLACK = 0xffffffff, SKY = 0xfffffffe, TEXEL = 32, RAYS = 64, PROBE_RAYS = 192, AIR_RAYS = 48;

const SHARED = COMMON + nearest + kindAt + /* wgsl */`
struct Lit { a: vec4f, b: vec4f, c: vec4f };
@group(0) @binding(7) var<storage, read> lit: array<Lit>;
@group(0) @binding(8) var<storage, read> light: array<vec4f>;
fn first(o: vec3f, d: vec3f, limit: f32) -> vec2f { let a = nearest(job.root, o, d, limit); let b = nearest(job.total, o, d, a.x); return select(a, b, b.y >= 0); }
fn texel(at: u32, w: u32, h: u32, x: i32, y: i32) -> vec4f { let t = light[at + u32(clamp(y, 0, i32(h) - 1)) * w + u32(clamp(x, 0, i32(w) - 1))]; return vec4f(t.xyz * t.w, t.w); }
fn glow(t: u32, u: f32, v: f32) -> vec3f {
  let l = lit[kindAt(t)]; let q = l.a.xy + l.a.zw * u + l.b.xy * v; let at = bitcast<u32>(l.c.y); let size = bitcast<u32>(l.c.z); let w = size & 0xffffu; let h = size >> 16u;
  let c = floor(q); let f = q - c; let x = i32(c.x); let y = i32(c.y);
  let s = mix(mix(texel(at, w, h, x, y), texel(at, w, h, x + 1, y), f.x), mix(texel(at, w, h, x, y + 1), texel(at, w, h, x + 1, y + 1), f.x), f.y);
  return s.xyz / max(s.w, 0.001) * vec3f(l.b.zw, l.c.x);
}
/** What comes back along a ray, and how far it went. Minus the distance if it met the back of something. */
fn look(o: vec3f, d: vec3f) -> vec4f {
  let h = first(o, d, FAR); if (h.y < 0) { return vec4f(lit[0].a.xyz, FAR); }
  let t = u32(h.y); let k = kindAt(t); if (k == ${SKY}u) { return vec4f(lit[0].a.xyz, h.x); }
  let back = dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) > 0; if (k == ${BLACK}u) { return vec4f(0, 0, 0, select(h.x, -h.x, back && f32(t) >= lit[0].a.w)); }
  if (back) { return vec4f(0, 0, 0, -h.x); }
  let m = meet(t, o, d); return vec4f(glow(t, m.y, m.z), h.x);
}
fn turn(i: u32, seed: u32) -> vec2f { let r = hash(seed); return vec2f(f32(i * 3242174889u + r), f32(i * 2447445414u + hash(r))) * 2.3283064e-10; }
`;
/** Light straight from lights onto surface points, kept for the bounces. The fourth number says whether the point is in the open. */
const DIRECT = SHARED.replace('@group(0) @binding(8) var<storage, read> light: array<vec4f>;', '@group(0) @binding(8) var<storage, read_write> light: array<vec4f>;') + /* wgsl */`
struct Light { pos: vec3f, kind: u32, color: vec3f, spread: f32, dir: vec3f, stopdot: f32, stopdot2: f32, exponent: f32, constant: f32, linear: f32, quadratic: f32, fadeStart: f32, fadeEnd: f32, cap: f32 };
@group(0) @binding(9) var<storage, read> lights: array<Light>;
fn bend(c: f32) -> f32 { return select(c, (c + c * c) * 0.5, job.strata != 0u); }
fn strength(l: Light, d: f32) -> f32 {
  let x = min(l.cap, max(1.0, d)); var f = 1.0 / (l.constant + l.linear * x + l.quadratic * x * x);
  if (l.fadeEnd > l.fadeStart) { let k = 1.0 - clamp((d - l.fadeStart) / (l.fadeEnd - l.fadeStart), 0.0, 1.0); f *= k * k * k * (k * (k * 6.0 - 15.0) + 10.0); }
  return f;
}
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let q = points[b.point + i]; let n = q.normal; let p = q.pos + n; var sum = vec3f(0);
  let side = normalize(cross(n, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.7))); var buried = 0u;
  for (var k = 0u; k < 3u; k++) { let a = f32(k) * 2.0943951 + 0.4; if (look(p, normalize(n + (side * cos(a) + cross(n, side) * sin(a)) * 0.31)).w < 0) { buried++; } }
  if (buried >= 2u) { light[b.out + i] = vec4f(0); return; }
  for (var j = 0u; j < job.dirs; j++) {
    let l = lights[j]; var d: vec3f; var far = FAR; var s = 1.0;
    if (l.kind == 3u) { d = -l.dir; } else {
      let v = l.pos - p; far = length(v); d = v / max(far, 1e-6);
      if (l.kind == 0u) { s = max(0.0, -dot(d, l.dir)) / max(1.0, far * far); far -= 1.0; } else { s = strength(l, far); }
      if (l.kind == 2u) { let c = -dot(d, l.dir); if (c <= l.stopdot2) { continue; } s *= c; if (c < l.stopdot) { let t = (c - l.stopdot2) / (l.stopdot - l.stopdot2); s *= select(t, pow(t, l.exponent), l.exponent != 0 && l.exponent != 1); } }
    }
    let c = dot(n, d); if (c <= 0) { continue; }
    let got = l.color * (s * bend(c)); if (max(got.x, max(got.y, got.z)) < 0.00002) { continue; }
    let h = first(p, d, far); if (h.y >= 0 && !(l.kind == 3u && kindAt(u32(h.y)) == ${SKY}u)) { continue; }
    sum += got;
  }
  light[b.out + i] = vec4f(sum, 1);
}`;
const GATHER = SHARED + /* wgsl */`
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let q = points[b.point + i]; let n = q.normal; let p = q.pos + n; var sum = vec3f(0);
  let side = normalize(cross(n, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.7))); let up = cross(n, side);
  for (var j = 0u; j < job.dirs; j++) {
    let x = turn(j, b.point + i + job.seed); let c = sqrt(max(x.x, 1e-6)); let s = sqrt(1.0 - c * c); let a = x.y * 6.2831853;
    sum += look(p, side * (s * cos(a)) + up * (s * sin(a)) + n * c).xyz;
  }
  sum /= f32(job.dirs); let o = b.out + i * 3u; out[o] = sum.x; out[o + 1u] = sum.y; out[o + 2u] = sum.z;
}`;
/** Six sides a point: the light that falls on a surface facing that way, and how far one can see the other way. */
const PROBE = SHARED + /* wgsl */`
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let p = points[b.point + i].pos; var sum: array<vec3f, 6>; var all: array<f32, 6>; var back = 0u;
  for (var j = 0u; j < job.dirs; j++) {
    let x = turn(j, b.point + i + job.seed); let z = 1.0 - 2.0 * x.x; let s = sqrt(max(0.0, 1.0 - z * z)); let a = x.y * 6.2831853; let d = vec3f(s * cos(a), s * sin(a), z);
    let l = look(p, d); if (l.w < 0) { back++; }
    for (var k = 0u; k < 6u; k++) { let c = select(d[k >> 1u], -d[k >> 1u], (k & 1u) == 1u); if (c > 0) { sum[k] += l.xyz * c; all[k] += c; } }
  }
  let bad = back * 4u > job.dirs;
  for (var k = 0u; k < 6u; k++) {
    var d = vec3f(0); d[k >> 1u] = select(-1.0, 1.0, (k & 1u) == 1u); let e = sum[k] / max(all[k], 1e-6); let o = b.out + (i * 6u + k) * 4u;
    out[o] = e.x; out[o + 1u] = e.y; out[o + 2u] = e.z; out[o + 3u] = select(min(abs(look(p, d).w), 1000.0), -1.0, bad);
  }
}`;

const models = new Map<string, { pos: Float32Array; index: Uint32Array }>();
let gpu: Gpu | null = null, pipes: GPUComputePipeline[] = [], running: Promise<void> = Promise.resolve();
let propTree: { sig: string; n: number; tris: Float32Array; tree: Wide } | null = null;
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v: number) { f32[0] = Math.min(65000, Math.abs(v)); const x = u32[0], e = (x >> 23) - 112; const h = e <= -10 ? 0 : e <= 0 ? ((x & 0x7fffff) | 0x800000) >> (14 - e) : (e << 10) | ((x >> 13) & 1023); return v < 0 ? h | 0x8000 : h; }

/** Cuts flat pieces into squares of light. Points that miss the piece move onto its nearest edge. */
function surfaces(polys: Poly[]) {
  const pos: number[] = [], kind: number[] = [], lit: number[] = new Array(12).fill(0), pts: number[] = [], bits = (v: number) => { u32[0] = v; return f32[0]; };
  let count = 0;
  for (const { pts: P, normal: n, color } of polys) {
    const m = P.length / 3, at = (i: number): Vec3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], A = at(0), flip = dot(cross(sub(at(1), A), sub(at(2), A)), n) < 0;
    let id = color === 'sky' ? SKY : BLACK, U: Vec3 = [1, 0, 0], V: Vec3 = [0, 1, 0], lo = [0, 0], step = [1, 1];
    if (color && color !== 'sky') {
      // Lines the grid up with the longest edge.
      let best = 0; for (let i = 0; i < m; i++) { const e = sub(at((i + 1) % m), at(i)), l = len(e); if (l > best) { best = l; U = [e[0] / l, e[1] / l, e[2] / l]; } }
      V = cross(n, U); const us = [], vs = []; for (let i = 0; i < m; i++) { us.push(dot(at(i), U)); vs.push(dot(at(i), V)); }
      lo = [Math.min(...us), Math.min(...vs)]; const size = [Math.max(...us) - lo[0], Math.max(...vs) - lo[1]], w = Math.min(256, Math.max(1, Math.ceil(size[0] / TEXEL))), h = Math.min(256, Math.max(1, Math.ceil(size[1] / TEXEL)));
      step = [size[0] / w || 1, size[1] / h || 1]; id = lit.length / 12;
      const f = (p: Vec3) => [(dot(p, U) - lo[0]) / step[0] - 0.5, (dot(p, V) - lo[1]) / step[1] - 0.5], mid = [us.reduce((a, b) => a + b) / m, vs.reduce((a, b) => a + b) / m], base = dot(A, n);
      // Tile numbers for the first corner and both edges are filled in per triangle below.
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let q = [lo[0] + (x + 0.5) * step[0], lo[1] + (y + 0.5) * step[1]], out = false, near = Infinity, to = q;
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m, ex = us[j] - us[i], ey = vs[j] - vs[i], side = (ex * (q[1] - vs[i]) - ey * (q[0] - us[i])) * (flip ? -1 : 1); if (side < 0) out = true;
          const t = Math.max(0, Math.min(1, ((q[0] - us[i]) * ex + (q[1] - vs[i]) * ey) / (ex * ex + ey * ey || 1))), c = [us[i] + ex * t, vs[i] + ey * t], d = (c[0] - q[0]) ** 2 + (c[1] - q[1]) ** 2; if (d < near) { near = d; to = c; }
        }
        if (out) { const dx = mid[0] - to[0], dy = mid[1] - to[1], l = Math.hypot(dx, dy) || 1, k = Math.min(1, 2 / l); q = [to[0] + dx * k, to[1] + dy * k]; }
        pts.push(U[0] * q[0] + V[0] * q[1] + n[0] * base, U[1] * q[0] + V[1] * q[1] + n[1] * base, U[2] * q[0] + V[2] * q[1] + n[2] * base, 0, n[0], n[1], n[2], 0);
      }
      const first = count; count += w * h;
      for (let k = 2; k < m; k++) { const [a, b, c] = flip ? [0, k, k - 1] : [0, k - 1, k], q0 = f(at(a)), q1 = f(at(b)), q2 = f(at(c)); kind.push(lit.length / 12); lit.push(q0[0], q0[1], q1[0] - q0[0], q1[1] - q0[1], q2[0] - q0[0], q2[1] - q0[1], color[0], color[1], color[2], bits(first), bits(w | h << 16), 0); pos.push(...at(a), ...at(b), ...at(c)); }
      continue;
    }
    for (let k = 2; k < m; k++) { const [a, b, c] = flip ? [0, k, k - 1] : [0, k - 1, k]; kind.push(id); pos.push(...at(a), ...at(b), ...at(c)); }
  }
  return { pos: new Float32Array(pos), kind, lit: new Float32Array(lit), points: new Float32Array(pts.length ? pts : new Array<number>(8).fill(0)), count };
}
/** Triangles as the shaders read them: a corner, two edges and what the triangle is. */
function pack(to: Float32Array, at: number, pos: Float32Array, order: Uint32Array, kind: (t: number) => number) {
  const tag = new Uint32Array(to.buffer);
  order.forEach((t, i) => { const o = (at + i) * 12, p = t * 9; for (let a = 0; a < 3; a++) { to[o + a] = pos[p + a]; to[o + 4 + a] = pos[p + 3 + a] - pos[p + a]; to[o + 8 + a] = pos[p + 6 + a] - pos[p + a]; } tag[o + 3] = kind(t); });
}
function propTris(list: { model: string; at: Mat }[]) {
  const sig = list.map((p) => p.model + p.at.join()).join('|'); if (propTree?.sig === sig) return propTree;
  let n = 0; for (const p of list) n += (models.get(p.model)?.index.length ?? 0) / 3;
  const pos = new Float32Array(n * 9); let o = 0;
  for (const p of list) { const g = models.get(p.model); if (!g) continue; const q = new Float32Array(g.pos.length); for (let i = 0; i < q.length; i += 3) q.set(applyPoint(p.at, [g.pos[i], g.pos[i + 1], g.pos[i + 2]]), i); for (let i = 0; i < g.index.length; i++) { const v = g.index[i] * 3; pos[o++] = q[v]; pos[o++] = q[v + 1]; pos[o++] = q[v + 2]; } }
  const tree = buildWide(pos, n), tris = new Float32Array(n * 12); pack(tris, 0, pos, tree.order, () => BLACK); return propTree = { sig, n, tris, tree };
}
/** Bricks that hold a surface, and the points in them, each point once. */
function layout(points: Float32Array, count: number, fill: Float32Array) {
  // Points are numbered by one integer: two million cells each way is far beyond the largest map.
  const near = new Set<number>(), on = new Map<number, number[]>(), P = 2 ** 16, O = P / 2, key = (x: number, y: number, z: number) => ((x + O) * P + y + O) * P + z + O, at0 = (v: number, s: number) => Math.floor((v - STEP / 2) / s);
  const cell = (x: number, y: number, z: number) => { near.add(key(at0(x, STEP), at0(y, STEP), at0(z, STEP))); }, add = (x: number, y: number, z: number) => { const a = at0(x, BRICK), b = at0(y, BRICK), c = at0(z, BRICK), k = key(a, b, c); if (!on.has(k)) on.set(k, [a, b, c]); };
  for (let i = 0; i < count; i++) { const o = i * 8, p = (k: number, a: number) => points[o + a] + points[o + 4 + a] * k; cell(p(3, 0), p(3, 1), p(3, 2)); add(p(3, 0), p(3, 1), p(3, 2)); add(p(40, 0), p(40, 1), p(40, 2)); }
  for (let i = 0; i < fill.length; i += 6) for (let z = fill[i + 2]; ; z = Math.min(fill[i + 5], z + BRICK)) { for (let y = fill[i + 1]; ; y = Math.min(fill[i + 4], y + BRICK)) { for (let x = fill[i]; ; x = Math.min(fill[i + 3], x + BRICK)) { add(x, y, z); if (x >= fill[i + 3]) break; } if (y >= fill[i + 4]) break; } if (z >= fill[i + 5]) break; }
  const want = new Set<number>(); for (const k of near) for (let i = 0; i < 8; i++) want.add(k + ((i & 1) * P + ((i >> 1) & 1)) * P + (i >> 2));
  const b = [...on.values()], lo = [0, 1, 2].map((a) => b.reduce((m, q) => Math.min(m, q[a]), Infinity)), dim = [0, 1, 2].map((a) => b.reduce((m, q) => Math.max(m, q[a]), -Infinity) - lo[a] + 1) as Vec3;
  const ids = new Map<number, number>(), at: number[] = [], first: number[] = [], rest: number[] = [], slot = new Uint32Array(b.length * SIDE ** 3); let total = 0;
  b.forEach((q, n) => { for (let z = 0, k = n * SIDE ** 3; z < SIDE; z++) for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, k++) {
    const X = q[0] * CELLS + x, Y = q[1] * CELLS + y, Z = q[2] * CELLS + z, h = key(X, Y, Z), edge = !(x % CELLS) || !(y % CELLS) || !(z % CELLS); let id = edge ? ids.get(h) : undefined; // Only points on a brick's sides are shared.
    if (id === undefined) { id = total++; if (edge) ids.set(h, id); (want.has(h) ? first : rest).push(id); at.push(X * STEP + STEP / 2, Y * STEP + STEP / 2, Z * STEP + STEP / 2, 0, 0, 0, 1, 0); }
    slot[k] = id;
  } });
  // The ones that matter most go to the front of the list.
  const order = [...first, ...rest], moved = new Uint32Array(order.length), sorted = new Float32Array(at.length); order.forEach((id, n) => { moved[id] = n; for (let k = 0; k < 8; k++) sorted[n * 8 + k] = at[id * 8 + k]; });
  return { b, lo, dim, slot: slot.map((id) => moved[id]), probes: total, close: first.length, at: sorted };
}

/** The parts that stay the same while only lights change. */
function prepare(q: NonNullable<Extract<Ask, { id: number }>['scene']>) {
  const t0 = performance.now(), s = surfaces(q.polys), n = s.kind.length, t1 = performance.now(), P = propTris(q.props), t2 = performance.now(), world = buildWide(s.pos, n, P.tree.count, P.n), t3 = performance.now();
  const nodes = new Uint32Array(P.tree.nodes.length + world.nodes.length); nodes.set(P.tree.nodes); nodes.set(world.nodes, P.tree.nodes.length);
  const tris = new Float32Array((n + P.n) * 12); tris.set(P.tris); pack(tris, P.n, s.pos, world.order, (t) => s.kind[t]);
  s.lit[3] = P.n; // Triangles before this one belong to props, whose backs mean nothing.
  const spots = s.count ? layout(s.points, s.count, q.fill) : null!;
  console.debug('bounce', [t1 - t0, t2 - t1, t3 - t2, performance.now() - t3].map(Math.round).join(' '));
  return { s, n, total: n + P.n, nodes, tris, root: P.tree.count, spots };
}
let room: ReturnType<typeof prepare> | null = null;
async function ready(): Promise<Gpu> {
  if (!gpu) {
    gpu = await Gpu.open();
  }
  const g = gpu; if (!pipes.length) pipes = await Promise.all([DIRECT, GATHER, PROBE].map((c) => g.pipeline(c)));
  return g;
}
async function solve(q: Extract<Ask, { id: number }>) {
  const t0 = performance.now(); if (q.scene) room = prepare(q.scene);
  const times = [performance.now() - t0];
  const g = await ready();
  if (!room?.s.count) { postMessage({ none: q.id } satisfies Answer); return; }
  const { s, total, nodes, tris, root, spots } = room;
  s.lit.set(q.sky, 0);
  const L = q.kinds.length, lights = new Float32Array(Math.max(1, L) * 20), lk = new Uint32Array(lights.buffer);
  for (let i = 0; i < L; i++) { const a = q.lights.subarray(i * 19, i * 19 + 19), o = i * 20; lights.set(a.subarray(0, 3), o); lk[o + 3] = q.kinds[i]; lights.set(a.subarray(3), o + 4); }
  const bufs = { nodes: g.buffer(nodes), tris: g.buffer(tris), points: g.buffer(s.points), lit: g.buffer(s.lit), light: g.buffer(s.count * 4), lights: g.buffer(lights), out: g.buffer(s.count * 3) }, live = Object.values(bufs);
  try {
    const set = (dirs: number, seed: number) => [dirs, 0, root, 0, seed, q.bend ? 1 : 0, 0], work = (count: number, sets: number, cost: number, from = 0) => { const b = new Blocks(); b.add(from, count - from, 0, from * sets * 3, sets, cost); return b; }, all = [bufs.nodes, bufs.tris, null];
    const direct = new Blocks(); for (let i = 0; i < s.count; i += GROUP) direct.add(i, Math.min(GROUP, s.count - i), 0, i, 1, 3 + Math.min(L, 12));
    await g.run(pipes[0], set(L, 0), [bufs.nodes, bufs.tris, null, bufs.points, null, null, bufs.lit, bufs.light, bufs.lights], direct);
    const first = await g.read(bufs.light, s.count * 4) , now = first.slice(), at = g.buffer(spots.at), out = g.buffer(spots.probes * 24); live.push(at, out);
    for (let b = 0; b < q.bounces; b++) {
      await g.run(pipes[1], set(RAYS, b * 7919), [bufs.nodes, bufs.tris, null, bufs.points, null, bufs.out, bufs.lit, bufs.light], work(s.count, 1, RAYS * 2));
      const got = await g.read(bufs.out, s.count * 3); let was = 0, is = 0;
      for (let i = 0; i < s.count; i++) for (let c = 0; c < 3; c++) { const v = first[i * 4 + c] + got[i * 3 + c] * first[i * 4 + 3]; was += now[i * 4 + c]; is += v; now[i * 4 + c] = v; }
      g.device.queue.writeBuffer(bufs.light, 0, now as Float32Array<ArrayBuffer>); if (is - was < is * 0.01) break;
    }
    const t2 = performance.now(); await g.run(pipes[2], set(PROBE_RAYS, 17), [...all, at, null, out, bufs.lit, bufs.light], work(spots.close, 8, PROBE_RAYS * 2));
    await g.run(pipes[2], set(AIR_RAYS, 17), [...all, at, null, out, bufs.lit, bufs.light], work(spots.probes, 8, AIR_RAYS * 2, spots.close)); times.push(performance.now() - t2);
    times.splice(1, 0, t2 - t0 - times[0]); const v = await g.read(out, spots.probes * 24), count = spots.b.length, bx = Math.min(count, 32), by = Math.min(Math.ceil(count / bx), 48), bz = Math.ceil(count / bx / by), W = bx * SIDE * 6, H = by * SIDE, data = new Uint16Array(W * H * bz * SIDE * 4), index = new Float32Array(spots.dim[0] * spots.dim[1] * spots.dim[2]);
    const hv = Uint16Array.from({ length: v.length }, (_, i) => toHalf(v[i]));
    spots.b.forEach((q2, m) => {
      index[(q2[0] - spots.lo[0]) + spots.dim[0] * ((q2[1] - spots.lo[1]) + spots.dim[1] * (q2[2] - spots.lo[2]))] = m + 1;
      const X = m % bx, Y = Math.floor(m / bx) % by, Z = Math.floor(m / bx / by);
      for (let z = 0, k = m * SIDE ** 3; z < SIDE; z++) for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, k++) data.set(hv.subarray(spots.slot[k] * 24, spots.slot[k] * 24 + 24), (((Z * SIDE + z) * H + Y * SIDE + y) * W + (X * SIDE + x) * 6) * 4);
    });
    const a: Grid = { id: q.id, min: spots.lo.map((x) => x * BRICK + STEP / 2) as Vec3, dim: spots.dim, index, bricks: [bx, by, bz], size: [W, H, bz * SIDE], data, ms: performance.now() - t0, times, close: spots.close, texels: s.count, probes: spots.probes, tris: total };
    postMessage(a, { transfer: [index.buffer, data.buffer] });
  } finally { g.free(...live); }
}
addEventListener('message', (e: MessageEvent<Ask>) => {
  const q = e.data;
  if ('models' in q) { for (const m of q.models) models.set(m.key, m); propTree = null; return; }
  // A card that cannot do this is reported when there is light to work out.
  if ('warm' in q) { running = running.then(() => ready()).then(() => {}, () => { gpu?.close(); gpu = null; pipes = []; }); return; }
  running = running.then(() => solve(q)).catch((x: unknown) => { gpu?.close(); gpu = null; pipes = []; postMessage({ error: x instanceof Error ? x.message : String(x) } satisfies Answer); });
});
