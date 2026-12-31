/** An eight-way compressed bounding volume tree (Ylitie and others, 2017). Twenty 32-bit words a node, and triangles in the order the nodes name them. */
export interface Wide { nodes: Uint32Array; order: Uint32Array; count: number }

const BINS = 16, PAD = 0.01;
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer), bits = (v: number) => { f32[0] = v; return u32[0]; };

/** A plain binary tree first: surface area heuristic over sixteen bins, at most three triangles a leaf. */
function binary(pos: Float32Array, n: number) {
  // Bounds of each triangle, kept in the order of the tree, so that memory is read from front to back.
  const R = new Float32Array(n * 6), order = new Uint32Array(n), size = Math.max(2, n * 2);
  for (let t = 0; t < n; t++) {
    order[t] = t;
    for (let a = 0; a < 3; a++) { const x = pos[t * 9 + a], y = pos[t * 9 + 3 + a], z = pos[t * 9 + 6 + a]; R[t * 6 + a] = (x < y ? x < z ? x : z : y < z ? y : z) - PAD; R[t * 6 + 3 + a] = (x > y ? x > z ? x : z : y > z ? y : z) + PAD; }
  }
  // `kid` is the first of two neighbouring children, or -1 for a leaf.
  const box = new Float32Array(size * 6), kid = new Int32Array(size).fill(-1), from = new Uint32Array(size), num = new Uint32Array(size);
  let nodes = 1; from[0] = 0; num[0] = n;
  const cnt = new Int32Array(BINS * 3), bb = new Float32Array(BINS * 18), right = new Float64Array(BINS + 1), stack = new Int32Array(size); let top = 1;
  while (top) {
    const id = stack[--top], s = from[id], c = num[id], e = s + c;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, cx0 = Infinity, cy0 = Infinity, cz0 = Infinity, cx1 = -Infinity, cy1 = -Infinity, cz1 = -Infinity;
    for (let t = s * 6, end = e * 6; t < end; t += 6) {
      const a = R[t], b = R[t + 1], d = R[t + 2], f = R[t + 3], g = R[t + 4], h = R[t + 5], mx = a + f, my = b + g, mz = d + h;
      if (a < x0) x0 = a; if (b < y0) y0 = b; if (d < z0) z0 = d; if (f > x1) x1 = f; if (g > y1) y1 = g; if (h > z1) z1 = h;
      if (mx < cx0) cx0 = mx; if (mx > cx1) cx1 = mx; if (my < cy0) cy0 = my; if (my > cy1) cy1 = my; if (mz < cz0) cz0 = mz; if (mz > cz1) cz1 = mz;
    }
    { const o = id * 6; box[o] = x0; box[o + 1] = y0; box[o + 2] = z0; box[o + 3] = x1; box[o + 4] = y1; box[o + 5] = z1; }
    if (c <= 1) continue;
    const X = x1 - x0, Y = y1 - y0, Z = z1 - z0, whole = X < 0 ? 0 : X * Y + Y * Z + Z * X, kx = cx1 - cx0 > 1e-6 ? BINS * 0.99999 / (cx1 - cx0) : 0, ky = cy1 - cy0 > 1e-6 ? BINS * 0.99999 / (cy1 - cy0) : 0, kz = cz1 - cz0 > 1e-6 ? BINS * 0.99999 / (cz1 - cz0) : 0;
    let best = Infinity, ax = -1, at = 0;
    cnt.fill(0);
    for (let t = s * 6, end = e * 6; t < end; t += 6) {
      const a = R[t], b = R[t + 1], d = R[t + 2], f = R[t + 3], g = R[t + 4], h = R[t + 5];
      for (let ax = 0; ax < 3; ax++) {
        const k = ax === 0 ? kx : ax === 1 ? ky : kz; if (k === 0) continue;
        const i = ax * BINS + ((ax === 0 ? (a + f - cx0) * k : ax === 1 ? (b + g - cy0) * k : (d + h - cz0) * k) | 0), o = i * 6;
        if (cnt[i]++) { if (a < bb[o]) bb[o] = a; if (b < bb[o + 1]) bb[o + 1] = b; if (d < bb[o + 2]) bb[o + 2] = d; if (f > bb[o + 3]) bb[o + 3] = f; if (g > bb[o + 4]) bb[o + 4] = g; if (h > bb[o + 5]) bb[o + 5] = h; }
        else { bb[o] = a; bb[o + 1] = b; bb[o + 2] = d; bb[o + 3] = f; bb[o + 4] = g; bb[o + 5] = h; }
      }
    }
    for (let a = 0; a < 3; a++) {
      if ((a === 0 ? kx : a === 1 ? ky : kz) === 0) continue;
      const w = a * BINS; let q = 0; x0 = y0 = z0 = Infinity; x1 = y1 = z1 = -Infinity; right[BINS] = Infinity;
      for (let b = BINS - 1; b > 0; b--) {
        const n = cnt[w + b], o = (w + b) * 6;
        if (!n) { right[b] = right[b + 1]; continue; }
        if (bb[o] < x0) x0 = bb[o]; if (bb[o + 1] < y0) y0 = bb[o + 1]; if (bb[o + 2] < z0) z0 = bb[o + 2]; if (bb[o + 3] > x1) x1 = bb[o + 3]; if (bb[o + 4] > y1) y1 = bb[o + 4]; if (bb[o + 5] > z1) z1 = bb[o + 5];
        q += n; const X = x1 - x0, Y = y1 - y0, Z = z1 - z0; right[b] = (X * Y + Y * Z + Z * X) * q;
      }
      q = 0; x0 = y0 = z0 = Infinity; x1 = y1 = z1 = -Infinity;
      // A cut after an empty bin is the same as the one before it.
      for (let b = 0; b < BINS - 1; b++) {
        const n = cnt[w + b], o = (w + b) * 6;
        if (!n) continue;
        if (bb[o] < x0) x0 = bb[o]; if (bb[o + 1] < y0) y0 = bb[o + 1]; if (bb[o + 2] < z0) z0 = bb[o + 2]; if (bb[o + 3] > x1) x1 = bb[o + 3]; if (bb[o + 4] > y1) y1 = bb[o + 4]; if (bb[o + 5] > z1) z1 = bb[o + 5];
        q += n; const X = x1 - x0, Y = y1 - y0, Z = z1 - z0, v = (X * Y + Y * Z + Z * X) * q + right[b + 1]; if (v < best) { best = v; ax = a; at = b; }
      }
    }
    if (c <= 3 && (ax < 0 || best + whole >= whole * c)) continue;
    let mid = s;
    if (ax >= 0) {
      const k = ax === 0 ? kx : ax === 1 ? ky : kz, c0 = ax === 0 ? cx0 : ax === 1 ? cy0 : cz0;
      for (let i = s, j = e - 1; ;) {
        while (i <= j && (((R[i * 6 + ax] + R[i * 6 + ax + 3] - c0) * k) | 0) <= at) i++;
        while (i <= j && (((R[j * 6 + ax] + R[j * 6 + ax + 3] - c0) * k) | 0) > at) j--;
        if (i >= j) { mid = i; break; }
        const q = order[i]; order[i] = order[j]; order[j] = q; for (let a = i * 6, b = j * 6, w = 0; w < 6; w++, a++, b++) { const v = R[a]; R[a] = R[b]; R[b] = v; }
        i++; j--;
      }
    }
    if (mid === s || mid === e) mid = (s + e) >> 1;
    kid[id] = nodes; from[nodes] = s; num[nodes] = mid - s; from[nodes + 1] = mid; num[nodes + 1] = e - mid;
    stack[top++] = nodes + 1; stack[top++] = nodes; nodes += 2;
  }
  return { box, kid, from, num, order };
}

/** `node0` and `tri0` are added to every index, so that several trees can share one buffer. */
export function buildWide(pos: Float32Array, n: number, node0 = 0, tri0 = 0): Wide {
  if (!n) return { nodes: new Uint32Array(20), order: new Uint32Array(0), count: 1 };
  const t = binary(pos, n), B = t.box, order = new Uint32Array(n), queue = [0];
  let out = new Uint32Array(Math.max(1, Math.ceil(n / 2)) * 20), bytes = new Uint8Array(out.buffer), tris = 0;
  const area = (i: number) => { const x = B[i * 6 + 3] - B[i * 6], y = B[i * 6 + 4] - B[i * 6 + 1], z = B[i * 6 + 5] - B[i * 6 + 2]; return x * y + y * z + z * x; };
  const cost = new Float64Array(64), slot = new Int32Array(8), taken = new Uint8Array(8);
  for (let q = 0; q < queue.length; q++) {
    if ((q + 1) * 20 > out.length) { const o = new Uint32Array(out.length * 2); o.set(out); out = o; bytes = new Uint8Array(out.buffer); }
    const id = queue[q], kids = t.kid[id] < 0 ? [id] : [t.kid[id], t.kid[id] + 1];
    // Open the largest child until there are eight.
    while (kids.length < 8) { let k = -1, a = 0; for (let i = 0; i < kids.length; i++) if (t.kid[kids[i]] >= 0 && area(kids[i]) > a) { a = area(kids[i]); k = i; } if (k < 0) break; const c = t.kid[kids[k]]; kids[k] = c; kids.push(c + 1); }
    const p = [B[id * 6], B[id * 6 + 1], B[id * 6 + 2]], ex = [0, 1, 2].map((a) => Math.max(-100, Math.ceil(Math.log2((B[id * 6 + 3 + a] - p[a]) / 254.9)))), w = q * 20, by = w * 4;
    // Give each child the corner it lies nearest, so a ray can visit near ones first.
    for (let i = 0; i < kids.length; i++) { const k = kids[i] * 6, m = id * 6, x = B[k] + B[k + 3] - B[m] - B[m + 3], y = B[k + 1] + B[k + 4] - B[m + 1] - B[m + 4], z = B[k + 2] + B[k + 5] - B[m + 2] - B[m + 5]; for (let s = 0; s < 8; s++) cost[i * 8 + s] = (s & 4 ? x : -x) + (s & 2 ? y : -y) + (s & 1 ? z : -z); }
    slot.fill(-1); taken.fill(0);
    for (let r = 0; r < kids.length; r++) { let bi = -1, bs = 0, bc = -Infinity; for (let i = 0; i < kids.length; i++) if (!taken[i]) for (let s = 0; s < 8; s++) if (slot[s] < 0 && cost[i * 8 + s] > bc) { bc = cost[i * 8 + s]; bi = i; bs = s; } slot[bs] = kids[bi]; taken[bi] = 1; }
    for (let a = 0; a < 3; a++) { out[w + a] = bits(p[a]); bytes[by + 12 + a] = ex[a]; }
    out[w + 4] = node0 + queue.length; out[w + 5] = tri0 + tris;
    let mask = 0, own = 0;
    for (let s = 0; s < 8; s++) {
      const k = slot[s];
      if (k < 0) continue;
      if (t.kid[k] >= 0) { mask |= 1 << s; bytes[by + 24 + s] = 32 | (24 + s); queue.push(k); }
      else { const c = t.num[k]; bytes[by + 24 + s] = (c === 1 ? 32 : c === 2 ? 96 : 224) | own; for (let i = 0; i < c; i++) order[tris++] = t.order[t.from[k] + i]; own += c; }
      for (let a = 0; a < 3; a++) { const u = 2 ** ex[a]; bytes[by + 32 + a * 8 + s] = Math.max(0, Math.floor((B[k * 6 + a] - p[a]) / u)); bytes[by + 56 + a * 8 + s] = Math.min(255, Math.ceil((B[k * 6 + 3 + a] - p[a]) / u)); }
    }
    bytes[by + 15] = mask;
  }
  return { nodes: out.slice(0, queue.length * 20), order, count: queue.length };
}
