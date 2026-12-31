// Everything the graphics card runs. Two trees share the node and triangle buffers: what stops light, then every lit face.

export const GROUP = 32;
/** The most directions one point looks in before the card moves on. */
export const ROUND = 128;
/** Lights one point looks at before the card moves on. With more, a turn waits for its slowest point while most of the card has nothing to do. */
export const LAMPS = 8;
export const COMMON = /* wgsl */`
struct Job { base: u32, dirs: u32, first: u32, total: u32, root: u32, seed: u32, strata: u32, sun: u32, veil: u32, sky: u32, loose: u32, stride: u32, ax: u32, ay: u32, ux: f32, uy: f32, vx: f32, vy: f32 };
struct Block { point: u32, count: u32, face: u32, out: u32, light: u32, lights: u32, sets: u32, pad: u32 };
struct Point { pos: vec3f, a: f32, normal: vec3f, b: f32 };
struct Face { normal: vec3f, bump: f32, s: vec3f, flip: f32, t: vec3f, bent: f32 };
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var<storage, read> nodes: array<vec4u>;
@group(0) @binding(2) var<storage, read> tris: array<vec4f>;
@group(0) @binding(3) var<storage, read> blocks: array<Block>;
@group(0) @binding(4) var<storage, read> points: array<Point>;
@group(0) @binding(5) var<storage, read> faces: array<Face>;
@group(0) @binding(6) var<storage, read_write> out: array<f32>;
const FAR = 1e6;
// A ray that starts on a surface has not hit it: a grate must not hold back the light that reaches the grate itself. The same distance as for hardware ray tracing.
const NEAR = 1e-3;
fn inverse(d: vec3f) -> vec3f { return 1.0 / select(d, select(vec3f(-1e-20), vec3f(1e-20), d >= vec3f(0)), abs(d) < vec3f(1e-20)); }
/** Children a ray meets: the first node and triangle they start at, a bit each for triangles below 24 and nodes from 24 up, and which children are nodes. */
fn kids(n: u32, o: vec3f, inv: vec3f, oct: u32, from_: f32, far: f32) -> vec4u {
  let a = nodes[n * 5u]; let b = nodes[n * 5u + 1u]; let c = nodes[n * 5u + 2u]; let d = nodes[n * 5u + 3u]; let e = nodes[n * 5u + 4u];
  let ex = vec3i(extractBits(bitcast<i32>(a.w), 0u, 8u), extractBits(bitcast<i32>(a.w), 8u, 8u), extractBits(bitcast<i32>(a.w), 16u, 8u));
  let k = bitcast<vec3f>((ex + 127) << vec3u(23u)) * inv; let q = (bitcast<vec3f>(a.xyz) - o) * inv;
  let near = vec3<bool>((oct & 4u) != 0u, (oct & 2u) != 0u, (oct & 1u) != 0u);
  let lo = array<vec2u, 3>(c.xy, c.zw, d.xy); let hi = array<vec2u, 3>(d.zw, e.xy, e.zw);
  let nx = select(hi[0], lo[0], near.x); let fx = select(lo[0], hi[0], near.x);
  let ny = select(hi[1], lo[1], near.y); let fy = select(lo[1], hi[1], near.y);
  let nz = select(hi[2], lo[2], near.z); let fz = select(lo[2], hi[2], near.z);
  var hits = 0u;
  for (var g = 0u; g < 2u; g++) {
    let t0 = max(max(vec4f(unpack4xU8(nx[g])) * k.x + q.x, vec4f(unpack4xU8(ny[g])) * k.y + q.y), max(vec4f(unpack4xU8(nz[g])) * k.z + q.z, vec4f(from_)));
    let t1 = min(min(vec4f(unpack4xU8(fx[g])) * k.x + q.x, vec4f(unpack4xU8(fy[g])) * k.y + q.y), min(vec4f(unpack4xU8(fz[g])) * k.z + q.z, vec4f(far)));
    let m = unpack4xU8(b[2u + g]); let inner = ((m & (m << vec4u(1u))) >> vec4u(4u)) & vec4u(1u);
    let r = select(vec4u(0u), (m >> vec4u(5u)) << ((m ^ (inner * oct)) & vec4u(31u)), t0 <= t1 * 1.0000004);
    hits |= r.x | r.y | r.z | r.w;
  }
  return vec4u(b.x, b.y, hits, a.w >> 24u);
}
/** Distance along the ray, or -1, then the two weights. */
fn meet(t: u32, o: vec3f, d: vec3f) -> vec3f {
  let a = tris[t * 3u].xyz; let u = tris[t * 3u + 1u].xyz; let v = tris[t * 3u + 2u].xyz;
  let p = cross(d, v); let det = dot(u, p);
  if (abs(det) < 1e-12) { return vec3f(-1); }
  let k = 1.0 / det; let s = o - a; let x = dot(s, p) * k;
  if (x < -1e-6 || x > 1.000001) { return vec3f(-1); }
  let q = cross(s, u); let y = dot(d, q) * k;
  if (y < -1e-6 || x + y > 1.000001) { return vec3f(-1); }
  return vec3f(dot(v, q) * k, x, y);
}
/** Which way a point is lifted off its surface: along the face, or along the point's own normal on a displacement. */
fn lift(f: Face, q: Point) -> vec3f { return select(f.normal, q.normal, f.bent > 0); }
/** Whether a ray holds something that is no number. Such a ray would meet every box in the map and hang the card. Looked up in the bits, since a compiler may take it that all numbers are real. */
fn odd(o: vec3f, d: vec3f) -> bool { let s = o + d * 1e-3; return (bitcast<u32>(s.x + s.y + s.z) & 0x7f800000u) == 0x7f800000u; }
fn hash(v: u32) -> u32 { var x = v * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return (x >> 22u) ^ x; }
fn bumps(f: Face, n: vec3f) -> array<vec3f, 3> {
  var y = normalize(cross(n, f.s)); let x = normalize(cross(y, n)); y *= f.flip;
  return array<vec3f, 3>(x * 0.8164965809 + n * 0.5773502692, x * -0.4082482905 + y * 0.7071067812 + n * 0.5773502692, x * -0.4082482905 - y * 0.7071067812 + n * 0.5773502692);
}
`;
/** A walk through one tree. `body` sees each triangle \`t\` that is met at \`h.x\`, before \`far\`, and may shorten \`far\` or return. \`most\` stops a walk that visits more nodes than it ever should. Boxes that end before \`near\` are passed over. */
const walk = (name: string, args: string, result: string, start: string, body: string, end: string, most = 0, near = '0.0') => /* wgsl */`
fn ${name}(root: u32, o: vec3f, d: vec3f, limit: f32${args}) ${result} {
  let inv = inverse(d); let oct = select(0u, 4u, d.x >= 0) | select(0u, 2u, d.y >= 0) | select(0u, 1u, d.z >= 0);
  var far = select(limit, -1.0, odd(o, d)); var stack: array<vec2u, 28>; var top = 0u; var group = vec2u(root, 0x80000000u); ${start}${most ? ' var visits = 0u;' : ''}
  loop {${most ? ` visits++; if (visits > ${most}u) { break; }` : ''}
    let bit = firstLeadingBit(group.y); let slot = (bit - 24u) ^ oct; let n = group.x + countOneBits(group.y & 0xffu & ~(0xffffffffu << (slot & 31u)));
    group.y &= ~(1u << bit);
    if (group.y > 0xffffffu) { stack[top] = group; top++; }
    let k = kids(n, o, inv, oct, ${near}, far); var leaf = k.z & 0xffffffu; group = vec2u(k.x, (k.z & 0xff000000u) | k.w);
    while (leaf != 0u) {
      let j = firstTrailingBit(leaf); leaf &= leaf - 1u; let t = k.y + j; let h = meet(t, o, d);
      if (h.x > NEAR && h.x < far) { ${body} }
    }
    if (group.y <= 0xffffffu) { if (top == 0u) { break; } top--; group = stack[top]; }
  }
  ${end}
}`;
const KINDOF = 'bitcast<u32>(tris[t * 3u].w)';
/** Whether anything but sky is in the way. What stopped the last ray often stops the next one too, so that is tried first. */
const stops = (name: string, args: string, call: string, own: string) => /* wgsl */`
var<private> held = 0xffffffffu;` + walk(`${name}_`, args, '-> bool', '', `if (${KINDOF} != 1u${own}) { held = t; return true; }`, 'return false;') + /* wgsl */`
fn ${name}(root: u32, o: vec3f, d: vec3f, limit: f32${args}) -> bool {
  if (held != 0xffffffffu) { let t = held; let h = meet(t, o, d); if (h.x > NEAR && h.x < limit${own}) { return true; } }
  return ${name}_(root, o, d, limit${call});
}`;
export const shadow = stops('blocked', '', '', '');
export const nearest = walk('nearest', '', '-> vec2f', 'var best = -1.0;', 'far = h.x; best = f32(t);', 'return vec2f(far, best);');
/** The nearest triangle, but of those that share a place, one for which `first` holds. Maps often have two faces back to back, and which of them a ray meets first is luck. */
const settled = (name: string, first: string) => walk(name, '', '-> vec2f', 'var best = -1.0; var at = limit; var good = false;', `let g = ${first}; let slack = 0.002 + at * 1e-5; if (best < 0 || h.x < at - slack || (g && !good) || (g == good && h.x < at)) { at = h.x; best = f32(t); good = g; far = min(limit, at + 0.002 + at * 1e-5); }`, 'return vec2f(at, best);');
const ALONG = 'dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d)';
/** Meets the face that looks at the ray before one that looks away. */
const facing = settled('facing', `${ALONG} < 0`);
export const kindAt = /* wgsl */`fn kindAt(t: u32) -> u32 { return ${KINDOF}; }`;

/** Marks points that sit inside something solid: the first thing they see is its far side. */
export const BURIED = COMMON + settled('inside', `${KINDOF} == 0u && ${ALONG} > 0`) + kindAt + /* wgsl */`
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let p = points[b.point + i]; let n = lift(faces[b.face], p); var back = 0u;
  let side = normalize(cross(n, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.7)));
  for (var k = 0u; k < 3u; k++) {
    // Three slanted rays, so one that slips through a crack does not decide.
    let a = f32(k) * 2.0943951 + 0.4; let d = normalize(n + (side * cos(a) + cross(n, side) * sin(a)) * 0.31);
    let h = inside(job.root, p.pos + n, d, FAR);
    if (h.y >= 0) { let t = u32(h.y); if (kindAt(t) == 0u && dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) > 0) { back++; } }
  }
  out[b.out + i] = select(0.0, 1.0, back >= 2u);
}`;

/** What is left of light on its way through grates, fences and glass. They have a tree of their own at `job.veil`, 0 where a map has none. A triangle's record sits after the trees: where its corners lie in the texture, then where the texture starts and its size. */
const veiled = walk('veils', '', '-> vec3f', 'var left = vec3f(1);', `let r = ${KINDOF}; let a = bitcast<vec4f>(nodes[r]); let b = nodes[r + 1u]; let c = bitcast<vec2f>(b.xy); let q = fract(a.xy + (a.zw - a.xy) * h.y + (c - a.xy) * h.z); let w = b.w & 0xffffu; let g = b.w >> 16u; let x = min(u32(q.y * f32(g)), g - 1u) * w + min(u32(q.x * f32(w)), w - 1u); left *= unpack4x8unorm(nodes[b.z + x / 4u][x % 4u]).xyz; if (all(left < vec3f(0.004))) { return vec3f(0); }`, 'return left;') + /* wgsl */`
fn veil(p: vec3f, d: vec3f, far: f32) -> vec3f { if (job.veil == 0u) { return vec3f(1); } return veils(job.veil, p, d, far); }
`;
const LIGHTS = /* wgsl */`
struct Light { pos: vec3f, kind: u32, color: vec3f, spread: f32, dir: vec3f, stopdot: f32, stopdot2: f32, exponent: f32, constant: f32, linear: f32, quadratic: f32, fadeStart: f32, fadeEnd: f32, cap: f32 };
@group(0) @binding(7) var<storage, read> lights: array<Light>;
@group(0) @binding(8) var<storage, read> list: array<u32>;
@group(0) @binding(9) var<storage, read> dirs: array<vec4f>;
fn bend(c: f32) -> f32 { return select(max(c, 0.0), (max(c, 0.0) + max(c, 0.0) * max(c, 0.0)) * 0.5, job.strata != 0u); }
fn strength(l: Light, d: f32) -> f32 {
  let x = min(l.cap, max(1.0, d)); var f = 1.0 / (l.constant + l.linear * x + l.quadratic * x * x);
  if (l.fadeEnd > l.fadeStart) { let k = 1.0 - clamp((d - l.fadeStart) / (l.fadeEnd - l.fadeStart), 0.0, 1.0); f *= k * k * k * (k * (k * 6.0 - 15.0) + 10.0); }
  return f;
}
fn cone(l: Light, c: f32) -> f32 {
  if (c <= l.stopdot2) { return 0.0; }
  if (c > l.stopdot) { return c; }
  let t = (c - l.stopdot2) / (l.stopdot - l.stopdot2);
  return c * select(t, pow(t, l.exponent), l.exponent != 0 && l.exponent != 1);
}
`;
/** Lamps that throw a picture. Their `kind` is 16 more than the place of two records in `nodes`: which way the picture's sides run, where its largest size starts, and how big that is. It is blurred to about the size of what is lit, `foot` units. */
const BEAM = /* wgsl */`
fn spot(at: u32, w: u32, h: u32, x: i32, y: i32) -> vec3f {
  if (x < 0 || y < 0 || x >= i32(w) || y >= i32(h)) { return vec3f(0); }
  let i = u32(y) * w + u32(x); return pow(unpack4x8unorm(nodes[at + i / 4u][i % 4u]).xyz, vec3f(2.2));
}
fn sized(at: u32, w: u32, h: u32, u: vec2f) -> vec3f {
  let q = u * vec2f(f32(w), f32(h)) - 0.5; let c = floor(q); let f = q - c; let x = i32(c.x); let y = i32(c.y);
  return mix(mix(spot(at, w, h, x, y), spot(at, w, h, x + 1, y), f.x), mix(spot(at, w, h, x, y + 1), spot(at, w, h, x + 1, y + 1), f.x), f.y);
}
fn beam(l: Light, n: vec3f, far: f32, foot: f32) -> vec3f {
  let a = nodes[l.kind - 16u]; let b = nodes[l.kind - 15u]; let right = bitcast<vec3f>(a.xyz); let up = bitcast<vec3f>(b.xyz); let z = -dot(n, l.dir); if (z <= 1e-3) { return vec3f(0); }
  let u = vec2f(0.5 - 0.5 * dot(n, right) / z, 0.5 + 0.5 * dot(n, up) / z); if (any(abs(u - 0.5) > vec2f(4))) { return vec3f(0); }
  var w = b.w & 0xffffu; var h = b.w >> 16u; var at = a.w;
  let lod = clamp(log2(max(1.0, foot * 0.5 / (z * far) * max(f32(w) * length(right), f32(h) * length(up)))), 0.0, f32(firstLeadingBit(max(w, h))));
  for (var k = 0u; k < u32(lod); k++) { at += (w * h + 3u) / 4u; w = max(1u, w >> 1u); h = max(1u, h >> 1u); }
  let near = sized(at, w, h, u); if (fract(lod) == 0) { return near; }
  return mix(near, sized(at + (w * h + 3u) / 4u, max(1u, w >> 1u), max(1u, h >> 1u), u), fract(lod));
}
`;
/** What a point outside the 3D skybox still has to get past: a ray that meets the sky goes on in the skybox, from the place there that stands for its start. A sun or sky light names its first skybox camera with `constant` and says how many with `linear`; a camera keeps its scale in `spread`. Bit 31 of a place in `list` marks points in the skybox itself, which skip this. */
const rooms = (sees: string) => /* wgsl */`
fn past(l: Light, wide: bool, p: vec3f, d: vec3f, skip: u32) -> bool {
  if (!wide) { return true; }
  for (var c = 0u; c < u32(l.linear); c++) { let s = lights[u32(l.constant) + c]; let q = s.pos + p * s.spread; if (!(${sees})) { return false; } }
  return true;
}
`;
const RIM = /* wgsl */`let side = normalize(cross(n, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.7))); let up = cross(n, side);
  let a = vec3f(l.stopdot, l.stopdot2, l.exponent); let b = vec3f(l.constant, l.linear, l.quadratic);`, AIM = /* wgsl */`let x = fract(0.5 + f32(k) * 0.7548776662); let y = fract(0.5 + f32(k) * 0.5698402910); let t = y * 6.2831853;
    let v = l.pos + select((side * cos(t) + up * sin(t)) * (sqrt(x) * l.spread), a * (x * 2.0 - 1.0) + b * (y * 2.0 - 1.0), patched) - p;
    let far0 = length(v); let r = v / max(far0, 1e-9); let far = far0 - cut;`;
/** How much of a lamp a point sees. `spread` is a lamp's radius, and says of a glowing patch that its half sides are in `stopdot` to `quadratic`. A few rays decide first whether there is a shadow edge at all. `worth` is the most it could add: below a tenth of the smallest step of a screen, few rays do. */
const seenOf = (hits: string, veils = false) => veils ? /* wgsl */`${veiled}
fn seenOf(l: Light, p: vec3f, n: vec3f, d: f32, skip: u32, worth: f32) -> vec3f {
  let patched = l.kind == 0u; let cut = select(0.0, 1.0, patched);
  if (l.spread <= 0) { let r = n; let far = d - cut; if (${hits}) { return vec3f(0); } return veil(p, r, far); }
  ${RIM} var seen = vec3f(0); var k = 0u;
  for (let most = select(64u, 4u, worth < 0.1); k < most; k++) {
    if (k == 16u && (all(seen == vec3f(0)) || all(seen == vec3f(16)))) { break; }
    ${AIM} if (!(${hits})) { seen += veil(p, r, far); }
  }
  return seen / f32(k);
}
` : /* wgsl */`
fn seenOf(l: Light, p: vec3f, n: vec3f, d: f32, skip: u32, worth: f32) -> f32 {
  let patched = l.kind == 0u; let cut = select(0.0, 1.0, patched);
  if (l.spread <= 0) { let r = n; let far = d - cut; return select(1.0, 0.0, ${hits}); }
  ${RIM} var seen = 0u; var k = 0u;
  for (let most = select(64u, 4u, worth < 0.1); k < most; k++) {
    if (k == 16u && (seen == 0u || seen == k)) { break; }
    ${AIM} if (!(${hits})) { seen++; }
  }
  return f32(seen) / f32(k);
}
`;
// The sky has a small tree of its own. Most ways indoors never meet it, and where one does, anything in between settles it.
const daylight = /* wgsl */`fn daylight(p: vec3f, d: vec3f) -> bool { let h = nearest(job.sky, p, d, FAR); return h.y >= 0 && !blocked(job.root, p, d, h.x); }`;
const daylit = /* wgsl */`fn daylit(p: vec3f, d: vec3f) -> vec3f { let h = nearest(job.sky, p, d, FAR); if (h.y < 0 || blocked(job.root, p, d, h.x)) { return vec3f(0); } return veil(p, d, h.x); }`;
/** Light straight from lights. Results add up in \`out\`, three numbers for each set of each point. The sky is seen in rounds of `seed` directions from `first`: thousands of rays in one go take longer than a submission may. */
const direct = (veils: boolean, beams = false) => COMMON + shadow + nearest + kindAt + /* wgsl */`
${LIGHTS}${beams ? BEAM : ''}${seenOf('blocked(job.root, p, r, far)', veils)}${daylight}${veils ? daylit : ''}${rooms('daylight(q, d)')}@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let f = faces[b.face]; let q = points[b.point + i]; let p = q.pos + lift(f, q); let m = bumps(f, q.normal); let bumped = b.sets > 1u;
  var sum: array<vec3f, 4>;
  for (var j = 0u; j < b.lights; j++) {
    let at = list[b.light + j]; ${beams ? 'var' : 'let'} l = lights[at & 0x7fffffffu]; let wide = at < 0x80000000u; var k = vec4f(0);${veils ? ' var tint = vec3f(1);' : ''}
    if (l.kind == 3u) {
      let d = -l.dir; k = vec4f(bend(dot(q.normal, d)), max(dot(m[0], d), 0.0), max(dot(m[1], d), 0.0), max(dot(m[2], d), 0.0));
      if (k.x <= 0) { continue; }
      let n = select(1u, job.sun, l.spread > 0); var seen = ${veils ? 'vec3f(0)' : '0u'};
      for (var r = 0u; r < n; r++) {
        let e = select(d, normalize(d + dirs[job.dirs + r].xyz * l.spread), l.spread > 0);
        ${veils ? 'let c = daylit(p, e); if (any(c > vec3f(0)) && past(l, wide, p, e, 0u)) { seen += c; }' : 'if (daylight(p, e) && past(l, wide, p, e, 0u)) { seen++; }'}
      }
      ${veils ? 'tint = seen / f32(n);' : 'k *= f32(seen) / f32(n);'}
    } else if (l.kind == 5u) {
      var all = 0.0; var total = 0.0; var front = vec4f(0); var got = vec4f(0);${veils ? ' var hues = array<vec3f, 4>();' : ''}
      for (var r = 0u; r < job.dirs; r++) {
        let d = dirs[r].xyz; var c = vec4f(dot(q.normal, d), dot(m[0], d), dot(m[1], d), dot(m[2], d));
        if (c.x <= 1e-6) { continue; }
        c = vec4f(bend(c.x), bend(c.y), bend(c.z), bend(c.w)); all += 1.0; total += c.x; front += select(vec4f(0), vec4f(1), c > vec4f(0));
        if (r - job.first >= job.seed) { continue; }
        ${veils ? 'let v = daylit(p, d); if (any(v > vec3f(0)) && past(l, wide, p, d, 0u)) { let g = max(c, vec4f(0)); hues[0] += v * g.x; hues[1] += v * g.y; hues[2] += v * g.z; hues[3] += v * g.w; }' : 'if (daylight(p, d) && past(l, wide, p, d, 0u)) { got += c; }'}
      }
      ${veils ? 'if (all > 0) { let e = select(vec4f(0), all / total / max(front, vec4f(1)), front > vec4f(0)); sum[0] += l.color * hues[0] * e.x; if (bumped) { sum[1] += l.color * hues[1] * e.y; sum[2] += l.color * hues[2] * e.z; sum[3] += l.color * hues[3] * e.w; } }\n      continue;' : 'if (all > 0) { k = select(vec4f(0), got / total * all / max(front, vec4f(1)), front > vec4f(0)); }'}
    } else {
      let v = l.pos - p; let d = length(v); let n = v / max(d, 1e-9);
      k = vec4f(bend(dot(q.normal, n)), max(dot(m[0], n), 0.0), max(dot(m[1], n), 0.0), max(dot(m[2], n), 0.0));
      if (k.x <= 0) { continue; }
      var s = 0.0;
      if (l.kind == 0u) { s = max(0.0, -dot(n, l.dir)) / max(1.0, d * d); } else { s = strength(l, d); if (l.kind == 2u) { s *= cone(l, -dot(n, l.dir)); }${beams ? ' if (l.kind >= 16u) { s *= max(0.0, -dot(n, l.dir)); l.color *= beam(l, n, d, q.a); if (all(l.color <= vec3f(0))) { continue; } }' : ''} }
      if (s == 0) { continue; }
      let part = seenOf(l, p, n, d, 0u, s * max(max(k.x, k.y), max(k.z, k.w)) * max(l.color.x, max(l.color.y, l.color.z))); ${veils ? 'if (all(part == vec3f(0))) { continue; }\n      k *= s; tint = part;' : 'if (part == 0) { continue; }\n      k *= s * part;'}
    }
    ${veils ? 'let hue = l.color * tint;' : ''} sum[0] += ${veils ? 'hue' : 'l.color'} * k.x;
    if (bumped) { ${['y', 'z', 'w'].map((c, i) => `sum[${i + 1}] += ${veils ? 'hue' : 'l.color'} * k.${c};`).join(' ')} }
  }
  for (var s = 0u; s < b.sets; s++) { let o = b.out + (i * b.sets + s) * 3u; out[o] += sum[s].x; out[o + 1u] += sum[s].y; out[o + 2u] += sum[s].z; }
}`;
export const DIRECT = direct(false);
/** The same, past surfaces that let part of the light through. */
export const DIRECTVEIL = direct(true);
/** The same two for maps with lamps that throw a picture. A point's `a` is then how wide the place it stands for is. */
export const DIRECTBEAM = direct(false, true), DIRECTVEILBEAM = direct(true, true);

/** Light off the outside of a prop's triangle. Its colour is packed beside it, and its light sits after the luxels, from `job.sun`. */
const SHINE = /* wgsl */`fn shine(t: u32, d: vec3f) -> vec3f { return select(vec3f(0), light[job.sun + t].xyz * unpack4x8unorm(bitcast<u32>(tris[t * 3u + 2u].w)).xyz, dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) < 0); }`;
/** Light that has already landed on something. Rays leave each point; what they meet gives back its light times its colour.
 * One more set at the end holds how many surfaces the rays met and how many there were. Water and glass count and so does what is behind them, and where that adds up to more than a full view, vrad scales the light down. */
const gather = (props: boolean, veils = false) => COMMON + nearest + kindAt + (veils ? veiled : '') + /* wgsl */`
struct Lit { a: vec4f, b: vec4f, c: vec4f };
@group(0) @binding(7) var<storage, read> lit: array<Lit>;
@group(0) @binding(8) var<storage, read> light: array<vec4f>;
fn texel(first: u32, w: u32, h: u32, x: i32, y: i32) -> vec3f { return light[first + u32(clamp(y, 0, i32(h) - 1)) * w + u32(clamp(x, 0, i32(w) - 1))].xyz; }
fn glow(t: u32, u: f32, v: f32) -> vec3f {
  let l = lit[bitcast<u32>(tris[t * 3u].w)]; let q = l.a.xy + l.a.zw * u + l.b.xy * v; let first = bitcast<u32>(l.c.y); let size = bitcast<u32>(l.c.z); let w = size & 0xffffu; let h = size >> 16u;
  let c = floor(q); let f = q - c; let x = i32(c.x); let y = i32(c.y);
  return mix(mix(texel(first, w, h, x, y), texel(first, w, h, x + 1, y), f.x), mix(texel(first, w, h, x, y + 1), texel(first, w, h, x + 1, y + 1), f.x), f.y) * vec3f(l.b.zw, l.c.x);
}
${props ? SHINE : ''}
/** How much an unlit face counts at this point. */
var<private> dark: f32;
${walk('through', ', near: f32', '-> vec4f', 'var sum = vec4f(0);', 'if (dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) < 0) { sum += vec4f(glow(t, h.y, h.z), select(1.0, dark, lit[bitcast<u32>(tris[t * 3u].w)].c.w > 0)); }', 'return sum;', 0, 'near')}
/** Lit faces that lie on something solid are only looked for right where the ray ends. The few that do not, such as water, have a tree of their own. */
fn lands(p: vec3f, d: vec3f, hit: vec2f) -> vec4f {
  let far = hit.x * 1.00001 + 0.05; let near = select(0.0, max(0.0, hit.x * 0.98 - 1.0), hit.y >= 0);
  var met = through(job.total, p, d, far, near); if (job.loose != 0u) { met += through(job.loose, p, d, far, 0.0); } return met;
}
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let f = faces[b.face]; let q = points[b.point + i]; let flat_ = lift(f, q); let p = q.pos + flat_; let n = q.normal; let m = bumps(f, n); let bumped = b.sets > 2u;
  let side = normalize(cross(n, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.7))); let up = cross(n, side);
  // Rays lie on an even lattice. Each point moves it by an amount of its own, but by no more than one of its cells, since any further is the same lattice again. So neighbours look almost the same way at the same time, which the card is quicker at, while their errors differ and cancel out.
  let me = b.point + i + job.seed; let own = vec2f(f32(me * 3242174889u), f32(me * 2447445414u)) * 2.3283064e-10; let r0 = bitcast<u32>(i32(own.x * job.ux + own.y * job.vx)); let r1 = bitcast<u32>(i32(own.x * job.uy + own.y * job.vy)); let mixed = select(1.0, 0.5, bumped);
  var sum: array<vec3f, 5>; dark = q.b;
  for (var j = 0u; j < job.dirs; j++) {
    // Whole numbers wrap, so nothing is lost to rounding.
    let at = job.first + j * job.stride; let x = f32(at * job.ax + r0) * 2.3283064e-10; let y = f32(at * job.ay + r1) * 2.3283064e-10;
    // Bumped faces send half their rays evenly, since bump directions care about shallow light.
    let even = bumped && (j & 1u) == 1u; let c = clamp(select(sqrt(x), x, even), 1e-4, 1.0); let s = sqrt(1.0 - c * c); let a = y * 6.2831853;
    let d = side * (s * cos(a)) + up * (s * sin(a)) + n * c;
    let k = 1.0 / (mixed * c + (1.0 - mixed) * 0.5); sum[4].y += c * k;
    if (dot(d, flat_) <= 1e-3) { continue; }
    let hit = nearest(job.root, p, d, FAR);
    ${props ? 'var' : 'let'} met = lands(p, d, hit);${props ? ` if (hit.y >= 0 && kindAt(u32(hit.y)) == 3u) { met += vec4f(shine(u32(hit.y), d), 1); }` : ''} let g = met.xyz${veils ? ' * veil(p, d, hit.x)' : ''}; sum[4].x += met.w * c * k;
    sum[0] += g * (c * k);
    if (bumped) { sum[1] += g * (max(dot(m[0], d), 0.0) * k); sum[2] += g * (max(dot(m[1], d), 0.0) * k); sum[3] += g * (max(dot(m[2], d), 0.0) * k); }
  }
  sum[b.sets - 1u] = sum[4];
  for (var s = 0u; s < b.sets; s++) { let o = b.out + (i * b.sets + s) * 3u; out[o] += sum[s].x; out[o + 1u] += sum[s].y; out[o + 2u] += sum[s].z; }
}`;

export const GATHER = gather(false);
/** The same, with light off static props too. */
export const GATHERALL = gather(true);
export const GATHERVEIL = gather(true, true);
/** For the other qualities, when they are asked to look through textures. */
export const GATHERTHIN = gather(false, true);

/** Spreads what samples gathered over the luxels and adds the direct light, ready for the next bounce. */
export const SPREAD = /* wgsl */`
struct Job { luxels: u32, scale: f32 };
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var<storage, read> row: array<u32>;
@group(0) @binding(2) var<storage, read> part: array<vec2u>;
@group(0) @binding(3) var<storage, read> got: array<f32>;
@group(0) @binding(4) var<storage, read> direct: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> light: array<vec4f>;
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) j: u32) {
  let i = (w.y * 65535u + w.x) * ${GROUP}u + j; if (i >= job.luxels) { return; }
  var s = vec3f(0);
  for (var k = row[i]; k < row[i + 1u]; k++) { let e = part[k]; let o = e.x * 6u; s += vec3f(got[o], got[o + 1u], got[o + 2u]) * bitcast<f32>(e.y) / max(1.0, got[o + 3u] / max(got[o + 4u], 1e-9)); }
  light[i] = vec4f(direct[i].xyz + s * job.scale, 0);
}`;

/** What a round of bounces changed. The first adds up all light, and how much of it moved either way, over 4,096 places a group. The second goes on along the last step by \`scale\`: each bounce adds a steady share of the one before, so where that leads is known early. */
const CHANGE = /* wgsl */`
struct Job { luxels: u32, scale: f32 };
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(2) var<storage, read> was: array<vec4f>;`;
export const TALLY = CHANGE + /* wgsl */`
@group(0) @binding(1) var<storage, read> now: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> out: array<vec4f>;
var<workgroup> part: array<vec3f, ${GROUP}>;
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) j: u32) {
  let g = w.y * 65535u + w.x; var s = vec3f(0); let from_ = (g * ${GROUP}u + j) * 128u;
  for (var i = from_; i < min(from_ + 128u, job.luxels); i++) { let a = now[i].xyz; let d = a - was[i].xyz; s += vec3f(a.x + a.y + a.z, d.x + d.y + d.z, abs(d.x) + abs(d.y) + abs(d.z)); }
  part[j] = s; workgroupBarrier();
  if (j == 0u) { var t = vec3f(0); for (var k = 0u; k < ${GROUP}u; k++) { t += part[k]; } out[g] = vec4f(t, 0); }
}`;
export const LEAP = CHANGE + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> now: array<vec4f>;
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) j: u32) {
  let i = (w.y * 65535u + w.x) * ${GROUP}u + j; if (i >= job.luxels) { return; }
  now[i] = max(vec4f(0), now[i] + (now[i] - was[i]) * job.scale);
}`;

/** Light on vertices of props. Two points a vertex: its place and normal with `a` for a bump map and `b` for the way up, then the tangent with `a` for "ignore normals". A block's `face` is the number, plus one, of a prop that casts no shadow on itself.
 * Twelve results a vertex: three colours, then the sun's share of each in Community Edition. */
const VERTEX = /* wgsl */`
struct Vertex { pos: vec3f, normal: vec3f, m: array<vec3f, 3>, bumped: bool, loose: bool };
fn vertex(i: u32) -> Vertex {
  let a = points[i * 2u]; let b = points[i * 2u + 1u]; let bumped = a.a > 0; var m = array<vec3f, 3>();
  if (bumped) { m = bumps(Face(a.normal, 1.0, b.pos, a.b, vec3f(0), 0.0), a.normal); }
  return Vertex(a.pos, a.normal, m, bumped, b.a > 0);
}
fn bend(c: f32) -> f32 { return select(max(c, 0.0), (max(c, 0.0) + max(c, 0.0) * max(c, 0.0)) * 0.5, job.strata != 0u); }
/** How light from one way is shared by the three colours. They add up to three. */
fn share(v: Vertex, d: vec3f) -> vec3f {
  if (!v.bumped) { return vec3f(1); }
  let k = vec3f(bend(dot(v.m[0], d)), bend(dot(v.m[1], d)), bend(dot(v.m[2], d))); let s = k.x + k.y + k.z;
  return select(vec3f(0), 3.0 * k / max(s, 1e-9), s > 1e-9);
}`;
const other = stops('covered', ', skip: u32', ', skip', ' && (skip == 0u || bitcast<u32>(tris[t * 3u + 1u].w) != skip)');
const open = nearest + /* wgsl */`
fn sunlit(root: u32, p: vec3f, d: vec3f, skip: u32) -> bool { let h = nearest(job.sky, p, d, FAR); return h.y >= 0 && !covered(root, p, d, h.x, skip); }`;
const propLight = (veils: boolean, beams = false) => COMMON + LIGHTS.replace(/fn bend[^\n]*\n/, '') + (beams ? BEAM : '') + VERTEX + other + open + seenOf('covered(job.root, p, r, far, skip)', veils) + rooms('sunlit(job.root, q, d, skip)') + /* wgsl */`
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let v = vertex(b.point + i); var sum = array<vec3f, 3>(); var sun = vec3f(0);
  for (var j = 0u; j < b.lights; j++) {
    let at = list[b.light + j]; ${beams ? 'var' : 'let'} l = lights[at & 0x7fffffffu]; let wide = at < 0x80000000u;
    if (l.kind == 5u) {
      var total = 0.0; var got = vec3f(0); let p = v.pos + v.normal * 4.0;
      for (var r = 0u; r < job.dirs; r++) {
        let d = dirs[r].xyz; let c = bend(dot(v.normal, d)); if (c <= 0) { continue; }
        total += c; if (r - job.first < job.seed && sunlit(job.root, p, d, b.face) && past(l, wide, p, d, b.face)) { got += share(v, d) * c; }
      }
      got /= max(total, 1e-9); for (var s = 0u; s < 3u; s++) { sum[s] += l.color * got[s]; }
      continue;
    }
    ${veils ? 'var tint = vec3f(1); ' : ''}var d = -l.dir; var p = v.pos + d * 4.0; var k = 1.0; var away = FAR;
    if (l.kind != 3u) {
      if (all(l.pos == v.pos)) { continue; } p = v.pos + normalize(l.pos - v.pos) * 4.0; let q = l.pos - p; let far = length(q); d = q / max(far, 1e-9); away = far;
      if (l.kind == 0u) { k = max(0.0, -dot(d, l.dir)) / max(1.0, far * far); } else { k = strength(l, far); if (l.kind == 2u) { k *= cone(l, -dot(d, l.dir)); }${beams ? ' if (l.kind >= 16u) { k *= max(0.0, -dot(d, l.dir)); l.color *= beam(l, d, far, 4.0); if (all(l.color <= vec3f(0))) { continue; } }' : ''} }
    }
    let c = bend(select(dot(v.normal, d), 0.3535534, v.loose)); if (c <= 0 || k <= 0) { continue; }
    if (l.kind == 3u) {
      let n = select(1u, job.sun, l.spread > 0); var seen = 0u;
      for (var r = 0u; r < n; r++) { let e = select(d, normalize(d + dirs[job.dirs + r].xyz * l.spread), l.spread > 0); if (sunlit(job.root, p, e, b.face) && past(l, wide, p, e, b.face)) { seen++; } }
      k = f32(seen) / f32(n);
      if (job.strata != 0u) { sun += share(v, d) * (c * k / 3.0); continue; }
    } else { ${veils ? 'tint = seenOf(l, p, d, away - select(1.0, 0.0, l.kind == 0u), b.face, c * k * max(l.color.x, max(l.color.y, l.color.z)));' : 'k *= seenOf(l, p, d, away - select(1.0, 0.0, l.kind == 0u), b.face, c * k * max(l.color.x, max(l.color.y, l.color.z)));'} if (k <= 0) { continue; } }
    let g = share(v, d); for (var s = 0u; s < 3u; s++) { sum[s] += l.color${veils ? ' * tint' : ''} * (c * k * g[s]); }
  }
  let o = b.out + i * 12u;
  for (var s = 0u; s < 3u; s++) { out[o + s * 3u] += sum[s].x; out[o + s * 3u + 1u] += sum[s].y; out[o + s * 3u + 2u] += sum[s].z; out[o + 9u + s] += sun[s]; }
}`;
export const PROPLIGHT = propLight(false);
export const PROPLIGHTVEIL = propLight(true);
export const PROPLIGHTBEAM = propLight(false, true), PROPLIGHTVEILBEAM = propLight(true, true);

/** How closed in a place is: 0 in the open, 1 with something right on it from every side. A block's `light` holds how far to look, as a float. What is near counts for more. Sky does not count, nor does a prop from inside, since vertices often lie inside the simple shape that stands for it. */
const shade = (props: boolean) => COMMON + (props ? VERTEX : '') + walk('close', ', skip: u32', '-> f32', '', `let what = ${KINDOF}; if (what != 1u && (what != 3u || ((skip == 0u || bitcast<u32>(tris[t * 3u + 1u].w) != skip) && dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) < 0))) { far = h.x; }`, 'return 1.0 - far / limit;', 4096) + /* wgsl */`
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  ${props ? 'let v = vertex(b.point + i); let n = v.normal; let flat_ = n; let p = v.pos + n * 0.5; let skip = b.face;' : 'let q = points[b.point + i]; let flat_ = lift(faces[b.face], q); let n = q.normal; let p = q.pos + flat_; let skip = 0u;'}
  // Some models have vertices with no normal. A ray made from one would be no number at all, meet every box in the map and hang the card.
  if (!(dot(n, n) > 0.25)) { return; }
  let side = normalize(cross(n, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.7))); let up = cross(n, side);
  let r0 = hash(b.point + i); let r1 = hash(r0); let reach = bitcast<f32>(b.light); var sum = 0.0;
  for (var j = 0u; j < job.dirs; j++) {
    let x = f32((job.first + j) * 3242174889u + r0) * 2.3283064e-10; let y = f32((job.first + j) * 2447445414u + r1) * 2.3283064e-10;
    let c = clamp(sqrt(x), 1e-4, 1.0); let s = sqrt(1.0 - c * c); let a = y * 6.2831853; let d = side * (s * cos(a)) + up * (s * sin(a)) + n * c;
    if (dot(d, flat_) <= 1e-3) { continue; }
    sum += close(job.root, p, d, reach, skip);
  }
  out[b.out + i] += sum;
}`;
export const SHADE = shade(false), SHADEPROP = shade(true);

/** What the world looks like once it is lit. `job.total` is the tree of every world face, lit or not, and `seen` describes each of its triangles. */
const LOOK = /* wgsl */`
struct Seen { a: vec4f, b: vec4f, tint: vec3f, kind: u32, average: vec3f, pad: f32 };
@group(0) @binding(7) var<storage, read> seen: array<Seen>;
@group(0) @binding(8) var<storage, read> light: array<vec4f>;
/** The first world face a ray sees: how far and which triangle, below 0 for none. */
fn ahead(p: vec3f, d: vec3f) -> vec2f {
  var gone = 0.0;
  // As in vrad: walls that split the map show their light from behind too, and faces of detail brushes are not there from behind.
  for (var k = 0u; k < 8u; k++) {
    let n = facing(job.total, p + d * gone, d, FAR); if (n.y < 0) { break; }
    let h = vec2f(n.x + gone, n.y); let t = u32(n.y);
    if (seen[bitcast<u32>(tris[t * 3u].w)].pad == 0 || dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) <= 0) { return h; }
    gone = h.x + 0.05;
  }
  return vec2f(FAR, -1.0);
}
/** Light leaving that face, 1 for a white surface at full light. The spread is how wide the ray gets with distance. The last number is 1 where it meets the sky. */
fn leaving(h: vec2f, p: vec3f, d: vec3f, spread: f32) -> vec4f {
  if (h.y < 0) { return vec4f(0); } let t = u32(h.y);
  let s = seen[bitcast<u32>(tris[t * 3u].w)];
  if (s.kind != 1u) { return vec4f(0, 0, 0, select(0.0, 1.0, s.kind == 2u)); }
  let m = meet(t, p, d); let at = vec2i(floor(s.a.xy + s.a.zw * m.y + s.b.xy * m.z)); let first = bitcast<u32>(s.b.z); let size = bitcast<u32>(s.b.w); let w = size & 0xffffu; let hi = size >> 16u;
  let k = light[first + u32(clamp(at.y, 0, i32(hi) - 1)) * w + u32(clamp(at.x, 0, i32(w) - 1))].xyz;
  return vec4f(mix(k, s.average, clamp((h.x * spread - 20.0) / 20.0, 0.0, 1.0)) * s.tint / 255.0, 0);
}
fn look(p: vec3f, d: vec3f, spread: f32) -> vec4f { return leaving(ahead(p, d), p, d, spread); }`;
/** Ultra also sees static props, which give light back too, and looks through glass. A prop's own triangles sit in the tree at `job.root` and their light after the luxels, from `job.sun`. Only the outside of a prop counts: vertices often lie inside the simple shape that stands for it. */
const lookPast = /* wgsl */`${SHINE}
${walk('propAt', ', skip: u32', '-> vec2f', 'var best = -1.0;', `if (${KINDOF} == 3u && (skip == 0u || bitcast<u32>(tris[t * 3u + 1u].w) != skip) && dot(cross(tris[t * 3u + 1u].xyz, tris[t * 3u + 2u].xyz), d) < 0) { far = h.x; best = f32(t); }`, 'return vec2f(far, best);')}
${veiled}
fn lookPast(p: vec3f, d: vec3f, spread: f32, off: f32, skip: u32) -> vec4f {
  let w = ahead(p, d); let far = w.x; let q = p + d * off; let h = propAt(job.root, q, d, far - off, skip);
  if (h.y >= 0) { return vec4f(shine(u32(h.y), d) / 255.0 * veil(p, d, h.x + off), 0); }
  return leaving(w, p, d, spread) * vec4f(veil(p, d, far), 1);
}`;
/** Bounced light on vertices of props, in rounds as for the sky. */
const propBounce = (all: boolean) => COMMON + facing + LOOK + (all ? lookPast : '') + VERTEX + /* wgsl */`
@group(0) @binding(9) var<storage, read> dirs: array<vec4f>;
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let v = vertex(b.point + i); var sum = array<vec3f, 3>(); var total = 0.0;
  for (var r = 0u; r < job.dirs; r++) {
    let d = dirs[r].xyz; let c = dot(v.normal, d); if (c <= 0) { continue; }
    total += c; if (r - job.first >= job.seed) { continue; } let g = ${all ? 'lookPast(v.pos, d, 0.0, 1.0, b.face)' : 'look(v.pos, d, 0.0)'}.xyz * 255.0;
    // Portal 2's vrad forgets the cosine on top and keeps it below, so its props get about twice the light.
    if (job.strata == 0u) { sum[0] += g; continue; }
    var k = vec3f(1);
    if (v.bumped) { k = max(vec3f(dot(v.m[0], d), dot(v.m[1], d), dot(v.m[2], d)), vec3f(0)); let s = k.x + k.y + k.z; k *= 3.0 / max(s, 1e-9); }
    for (var s = 0u; s < 3u; s++) { sum[s] += g * (c * k[s]); }
  }
  let o = b.out + i * 12u; for (var s = 0u; s < 3u; s++) { let g = sum[s] / max(total, 1e-9); out[o + s * 3u] += g.x; out[o + s * 3u + 1u] += g.y; out[o + s * 3u + 2u] += g.z; }
}`;
export const PROPBOUNCE = propBounce(false);
export const PROPBOUNCEALL = propBounce(true);
/** The six colours around a point in the air. Lights here are weak texture lights, which the engine leaves to these colours. */
const ambient = (all: boolean) => COMMON + nearest + facing + shadow + LOOK + (all ? lookPast : '') + /* wgsl */`
struct Lamp { pos: vec3f, a: f32, color: vec3f, b: f32, dir: vec3f, c: f32 };
@group(0) @binding(9) var<storage, read> dirs: array<vec4f>;
@group(0) @binding(10) var<storage, read> lamps: array<Lamp>;
@compute @workgroup_size(${GROUP}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) i: u32) {
  let b = blocks[job.base + w.x]; if (i >= b.count) { return; }
  let p = points[b.point + i].pos; var sum = array<vec3f, 6>(); var total = array<f32, 6>();
  let sky = lamps[0].color; // The first is the sky.
  for (var r = 0u; r < job.dirs; r++) {
    let d = dirs[r].xyz; let g = ${all ? 'lookPast(p, d, dirs[r].w, 0.0, 0u)' : 'look(p, d, dirs[r].w)'}; let e = g.xyz + sky * g.w;
    for (var a = 0u; a < 3u; a++) { let s = a * 2u + select(0u, 1u, d[a] < 0); let c = abs(d[a]); sum[s] += e * c; total[s] += c; }
  }
  for (var s = 0u; s < 6u; s++) { sum[s] /= max(total[s], 1e-9); }
  for (var j = 1u; j < arrayLength(&lamps); j++) {
    let l = lamps[j]; if (l.b == 0) { continue; }
    let v = l.pos - p; let far = length(v); let d = v / max(far, 1e-9); let k = -dot(d, l.dir) / (far * far + l.c); // Its real size keeps a lamp from blinding what is right next to it.
    if (k <= 0 || k * max(l.color.x, max(l.color.y, l.color.z)) < 1e-5 || blocked(job.root, p, d, far - 1.0)) { continue; }
    for (var a = 0u; a < 3u; a++) { sum[a * 2u + select(0u, 1u, d[a] < 0)] += l.color * (k * abs(d[a]))${all ? ' * veil(p, d, far - 1.0)' : ''}; }
  }
  let o = b.out + i * 18u; for (var s = 0u; s < 6u; s++) { out[o + s * 3u] = sum[s].x; out[o + s * 3u + 1u] = sum[s].y; out[o + s * 3u + 2u] = sum[s].z; }
}`;
export const AMBIENT = ambient(false);
export const AMBIENTALL = ambient(true);
