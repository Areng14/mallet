// Helpers for the parts of lighting that go over many points. They keep numbers in flat arrays, as small ones cost more to make than the sums in between.

/** Finds the nearest of some points, the first in the list among equals. `list` holds where each starts in `pts`. */
export class Nearest {
  private readonly by: Int32Array; private readonly along: Float64Array; private readonly axis: number;
  constructor(private readonly pts: Float32Array, private readonly list: ArrayLike<number>) {
    const n = list.length, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { const v = pts[list[i] + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
    let axis = 0; for (const a of [1, 2]) if (hi[a] - lo[a] > hi[axis] - lo[axis]) axis = a;
    const by = Int32Array.from({ length: n }, (_, i) => i).filter((i) => Number.isFinite(pts[list[i] + axis])).sort((x, y) => pts[list[x] + axis] - pts[list[y] + axis] || x - y);
    this.axis = axis; this.by = by; this.along = Float64Array.from(by, (i) => pts[list[i] + axis]);
  }
  /** Which entry of the list is nearest to the point that starts at `k`, or -1 in an empty list. */
  to(k: number): number {
    const { pts, list, by, along } = this, n = by.length, x = pts[k], y = pts[k + 1], z = pts[k + 2], at = pts[k + this.axis]; if (!Number.isFinite(at)) return -1;
    let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (along[m] < at) lo = m + 1; else hi = m; }
    let best = Infinity, found = -1, down = lo - 1, up = lo;
    // Both ways from its own place, until the distance along this one axis is already too far. Equal ones are still looked at.
    while (down >= 0 || up < n) {
      let s: number;
      const a = down >= 0 ? at - along[down] : Infinity, b = up < n ? along[up] - at : Infinity;
      if (a < b) { if (a * a > best) break; s = by[down--]; } else { if (b * b > best) break; s = by[up++]; }
      const j = list[s], dx = pts[j] - x, dy = pts[j + 1] - y, dz = pts[j + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best || d === best && s < found) { best = d; found = s; }
    }
    return found;
  }
}

/** Finds the balls that could touch a box, in the order they were given. */
export class Balls {
  private readonly cells = new Map<number, number[]>(); private readonly wide: number[] = []; private readonly stamp: Int32Array; private turn = 0;
  constructor(count: number, ball: (i: number, out: Float64Array) => void, private readonly size = 512) {
    const b = new Float64Array(4); this.stamp = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      ball(i, b); const r = b[3], x0 = this.cell(b[0] - r), x1 = this.cell(b[0] + r), y0 = this.cell(b[1] - r), y1 = this.cell(b[1] + r), z0 = this.cell(b[2] - r), z1 = this.cell(b[2] + r);
      if (!((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) <= 64)) { this.wide.push(i); continue; }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const k = this.key(x, y, z), l = this.cells.get(k); if (l) l.push(i); else this.cells.set(k, [i]); }
    }
  }
  private cell(v: number) { return Math.floor(v / this.size); }
  // Places far apart may share a key. That only adds balls to look at.
  private key(x: number, y: number, z: number) { return (x & 1023) << 20 | (y & 1023) << 10 | z & 1023; }
  near(lo: ArrayLike<number>, hi: ArrayLike<number>): number[] {
    const x0 = this.cell(lo[0]), x1 = this.cell(hi[0]), y0 = this.cell(lo[1]), y1 = this.cell(hi[1]), z0 = this.cell(lo[2]), z1 = this.cell(hi[2]), out = this.wide.slice(), t = ++this.turn;
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) <= this.stamp.length)) return Array.from(this.stamp, (_, i) => i);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const l = this.cells.get(this.key(x, y, z)); if (l) for (const i of l) if (this.stamp[i] !== t) { this.stamp[i] = t; out.push(i); } }
    return out.sort((a, b) => a - b);
  }
}

/** The middle value of `n` numbers, every third from `at` on, as sorting them would give. `room` is space to work in. */
export function middle(a: Float32Array, at: number, n: number, room: Float32Array): number {
  let odd = false, lo = 0, hi = n - 1; const k = n >> 1; if (!n) return 0;
  for (let i = 0, j = at; i < n; i++, j += 3) { const v = a[j]; room[i] = v; if (v !== v) odd = true; }
  if (odd) return room.subarray(0, n).sort()[k];
  // Only the part that holds the middle is sorted further.
  while (lo < hi) {
    const x = room[lo + hi >> 1]; let i = lo, j = hi;
    while (i <= j) { while (room[i] < x) i++; while (room[j] > x) j--; if (i <= j) { const t = room[i]; room[i++] = room[j]; room[j--] = t; } }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return room[k];
}
/** Math.hypot of three numbers, bit for bit as V8 works it out, in half the time. */
export function long(x: number, y: number, z: number): number {
  x = Math.abs(x); y = Math.abs(y); z = Math.abs(z);
  let m = x > y ? x : y; if (z > m) m = z;
  if (!(m > 0) || m === Infinity) return Math.hypot(x, y, z);
  let n = x / m, a = n * n, s = a, c = 0, t: number;
  n = y / m; a = n * n; t = s + a; c = t - s - a; s = t;
  n = z / m; a = n * n - c; t = s + a;
  return Math.sqrt(t) * m;
}
/** Math.asin for 0 to 1, in half the time and right to within 1e-15. */
export function arcsine(x: number): number {
  const low = x < 0.5, t = low ? x * x : (1 - x) * 0.5;
  const r = t * (1.66666666666666657415e-1 + t * (-3.25565818622400915405e-1 + t * (2.01212532134862925881e-1 + t * (-4.00555345006794114027e-2 + t * (7.91534994289814532176e-4 + t * 3.47933107596021167570e-5))))) / (1 + t * (-2.40339491173441421878 + t * (2.02094576023350569471 + t * (-6.88283971605453293030e-1 + t * 7.70381505559019352791e-2))));
  if (low) return x + x * r;
  const s = Math.sqrt(t); return Math.PI / 2 - 2 * (s + s * r);
}

const one = new Float32Array(1), bits = new Uint32Array(one.buffer), scale = Float64Array.from({ length: 256 }, (_, e) => 2 ** (128 - e));
/** Writes colours as `toRGBE` does. 32 bit numbers carry the power of two it has to work out. */
export function packRGBE(rgb: Float32Array, out: Uint8Array, at: number) {
  for (let k = 0; k < rgb.length; k += 3, at += 4) {
    const r = rgb[k], g = rgb[k + 1], b = rgb[k + 2], m = Math.max(r, g, b);
    if (!(m > 1e-36)) { out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0; continue; }
    one[0] = m; const e = m === Infinity ? 127 : (bits[0] >>> 23) - 134, s = scale[e + 128];
    out[at] = Math.min(255, r * s); out[at + 1] = Math.min(255, g * s); out[at + 2] = Math.min(255, b * s); out[at + 3] = e;
  }
}
