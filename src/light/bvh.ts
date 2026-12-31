/** What a tree is made of, to hand it to another thread. */
export interface BvhParts { order: Uint32Array; box: Float32Array; info: Int32Array }
const PEND = new Int32Array(128), NEAR = new Float64Array(128);
/** A plain bounding volume tree over triangles, for checking on the processor. The GPU has its own. */
export class Bvh {
  private box: Float32Array; private info: Int32Array; readonly order: Uint32Array; private nodes = 0;
  /** `made` is another tree over the same triangles, perhaps from another thread, to take over. */
  constructor(readonly pos: Float32Array, readonly count: number, made?: BvhParts) {
    if (made) { this.order = made.order; this.box = made.box; this.info = made.info; return; }
    this.order = Uint32Array.from({ length: count }, (_, i) => i);
    this.box = new Float32Array(Math.max(1, count * 2) * 6); this.info = new Int32Array(Math.max(1, count * 2) * 2);
    if (count) this.build(0, count, Float32Array.from({ length: count * 3 }, (_, i) => { const t = Math.floor(i / 3) * 9, a = i % 3; return (pos[t + a] + pos[t + 3 + a] + pos[t + 6 + a]) / 3; }), -1);
  }
  get parts(): BvhParts { return { order: this.order, box: this.box, info: this.info }; }
  private build(from: number, to: number, mid: Float32Array, was: number): number {
    const id = this.nodes++, B = id * 6, b = this.box;
    for (let a = 0; a < 3; a++) { b[B + a] = Infinity; b[B + 3 + a] = -Infinity; }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) { const t = this.order[i]; for (let k = 0; k < 9; k++) { const v = this.pos[t * 9 + k], a = k % 3; if (v < b[B + a]) b[B + a] = v; if (v > b[B + 3 + a]) b[B + 3 + a] = v; } for (let a = 0; a < 3; a++) { const v = mid[t * 3 + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; } }
    const ax = [0, 1, 2].reduce((m, a) => hi[a] - lo[a] > hi[m] - lo[m] ? a : m, 0);
    if (to - from <= 4 || hi[ax] <= lo[ax]) { if (was >= 0) this.order.subarray(from, to).sort((x, y) => mid[x * 3 + was] - mid[y * 3 + was] || x - y); this.info[id * 2] = -from - 1; this.info[id * 2 + 1] = to - from; return id; }
    const half = (from + to) >> 1;
    this.split(from, to, half, mid, ax);
    this.build(from, half, mid, ax); this.info[id * 2] = this.build(half, to, mid, ax);
    return id;
  }
  /** Moves the triangles that come first along an axis in front of `half`. Equal ones go by their number, so there is only one right answer. */
  private split(from: number, to: number, half: number, mid: Float32Array, ax: number) {
    const q = this.order, less = (x: number, y: number) => { const d = mid[x * 3 + ax] - mid[y * 3 + ax]; return d ? d < 0 : x < y; };
    for (let a = from, b = to - 1; a < b;) {
      const m = (a + b) >> 1; let k = a, v = q[a];
      if (less(q[b], q[m]) !== less(q[b], q[a])) k = b; else if (less(q[m], q[a]) !== less(q[m], q[b])) k = m;
      v = q[k]; q[k] = q[b]; q[b] = v; let at = a;
      for (let i = a; i < b; i++) if (less(q[i], v)) { const x = q[i]; q[i] = q[at]; q[at++] = x; }
      q[b] = q[at]; q[at] = v;
      if (at === half) return;
      if (at < half) a = at + 1; else b = at - 1;
    }
  }
  /** The nearest triangle along a ray within `max`, or -1. Of several just as near, the first in `order`. */
  nearest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
    if (!this.count) return -1;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, b = this.box, p = this.pos, info = this.info, order = this.order;
    let best = -1, at = -1, far = max, n = 1; PEND[0] = 0; NEAR[0] = 0;
    while (n) {
      let id = PEND[--n]; if (NEAR[n] > far) continue;
      for (;;) {
        const right = info[id * 2];
        if (right < 0) break;
        // The nearer half first, as what is found there rules out most of the other.
        const L = (id + 1) * 6, R = right * 6;
        const lx0 = (b[L] - 1e-3 - ox) * ix, lx1 = (b[L + 3] + 1e-3 - ox) * ix, ly0 = (b[L + 1] - 1e-3 - oy) * iy, ly1 = (b[L + 4] + 1e-3 - oy) * iy, lz0 = (b[L + 2] - 1e-3 - oz) * iz, lz1 = (b[L + 5] + 1e-3 - oz) * iz;
        const rx0 = (b[R] - 1e-3 - ox) * ix, rx1 = (b[R + 3] + 1e-3 - ox) * ix, ry0 = (b[R + 1] - 1e-3 - oy) * iy, ry1 = (b[R + 4] + 1e-3 - oy) * iy, rz0 = (b[R + 2] - 1e-3 - oz) * iz, rz1 = (b[R + 5] + 1e-3 - oz) * iz;
        const l = Math.max(Math.min(lx0, lx1), Math.min(ly0, ly1), Math.min(lz0, lz1), 0), r = Math.max(Math.min(rx0, rx1), Math.min(ry0, ry1), Math.min(rz0, rz1), 0);
        // Written so that a ray along the side of a box, which gives no number, goes in.
        const inL = !(l > Math.min(Math.max(lx0, lx1), Math.max(ly0, ly1), Math.max(lz0, lz1), far)), inR = !(r > Math.min(Math.max(rx0, rx1), Math.max(ry0, ry1), Math.max(rz0, rz1), far));
        if (inL && inR) { if (r < l) { PEND[n] = id + 1; NEAR[n++] = l; id = right; } else { PEND[n] = right; NEAR[n++] = r; id = id + 1; } } else if (inL) id++; else if (inR) id = right; else { id = -1; break; }
      }
      if (id < 0) continue;
      for (let i = -info[id * 2] - 1, e = i + info[id * 2 + 1]; i < e; i++) {
        const t = order[i], o = t * 9, ax = p[o], ay = p[o + 1], az = p[o + 2], ux = p[o + 3] - ax, uy = p[o + 4] - ay, uz = p[o + 5] - az, vx = p[o + 6] - ax, vy = p[o + 7] - ay, vz = p[o + 8] - az;
        const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz;
        if (Math.abs(det) < 1e-12) continue;
        const k = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * k;
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux, v = (dx * qx + dy * qy + dz * qz) * k;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const d = (vx * qx + vy * qy + vz * qz) * k;
        if (d > 0 && (d < far || d === far && i < at)) { far = d; best = t; at = i; }
      }
    }
    return best;
  }
  /** The nearest triangle along a ray within `max`, or -1. With `any` it stops at the first one found. */
  hit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, any?: (t: number) => boolean): number {
    if (!any) return this.nearest(ox, oy, oz, dx, dy, dz, max);
    if (!this.count) return -1;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, b = this.box, p = this.pos, stack = [0];
    while (stack.length) {
      const id = stack.pop()!, B = id * 6;
      const x0 = (b[B] - 1e-3 - ox) * ix, x1 = (b[B + 3] + 1e-3 - ox) * ix, y0 = (b[B + 1] - 1e-3 - oy) * iy, y1 = (b[B + 4] + 1e-3 - oy) * iy, z0 = (b[B + 2] - 1e-3 - oz) * iz, z1 = (b[B + 5] + 1e-3 - oz) * iz;
      if (Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0) > Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), max)) continue;
      if (this.info[id * 2] >= 0) { stack.push(this.info[id * 2], id + 1); continue; }
      for (let i = -this.info[id * 2] - 1, e = i + this.info[id * 2 + 1]; i < e; i++) {
        const t = this.order[i], o = t * 9, ax = p[o], ay = p[o + 1], az = p[o + 2], ux = p[o + 3] - ax, uy = p[o + 4] - ay, uz = p[o + 5] - az, vx = p[o + 6] - ax, vy = p[o + 7] - ay, vz = p[o + 8] - az;
        const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz;
        if (Math.abs(det) < 1e-12) continue;
        const k = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * k;
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux, v = (dx * qx + dy * qy + dz * qz) * k;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const d = (vx * qx + vy * qy + vz * qz) * k;
        if (d > 0 && d < max && any(t)) return t;
      }
    }
    return -1;
  }
}
