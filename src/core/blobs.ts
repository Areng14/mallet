/** One skin around many drops, like the game's own Blobulator: drops that come close melt together. */

/** From the middle of a full drop to its skin, the game's own size. The game lets drops pull on each other up to 44 away, but past 28 that no longer shows, and the finer skin (4 instead of the game's 6.4) looks better up close. */
export const SKIN = 10.4, PULL = 28, MESH = 4;
const MOST = 1.5e6;

export class Blobs {
  position = new Float32Array(3000); normal = new Float32Array(3000); index = new Uint32Array(6000); points = 0; count = 0;
  private field = new Float32Array(0); private spot = new Int32Array(0);
  private room(p: number, i: number) {
    if (p * 3 > this.position.length) { for (const k of ['position', 'normal'] as const) { const a = new Float32Array(p * 6); a.set(this[k]); this[k] = a; } }
    if (i > this.index.length) { const a = new Uint32Array(i * 2); a.set(this.index); this.index = a; }
  }
  /** Drops are x, y, z and size, one after the other. A size of 1 is a full drop and 0 is none. */
  build(drops: Float32Array, n: number) {
    this.points = this.count = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) if (drops[i * 4 + 3] > 0) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], drops[i * 4 + k]); hi[k] = Math.max(hi[k], drops[i * 4 + k]); } if (!(lo[0] <= hi[0])) return;
    // A spray that covers a very large space gets a coarser skin, to keep it quick.
    let cell = MESH; const span = (c: number) => lo.map((x, k) => Math.ceil((hi[k] - x + PULL * 2) / c) + 3); let d = span(cell); while (d[0] * d[1] * d[2] > MOST) d = span(cell *= 1.25);
    // The grid keeps still while the drops move, or the skin would shimmer.
    const [w, h, l] = d, o = lo.map((x) => Math.floor((x - PULL) / cell) * cell), row = w, slab = w * h, size = slab * l; if (this.field.length < size) { this.field = new Float32Array(size); this.spot = new Int32Array(size); } const f = this.field, spot = this.spot; f.fill(0, 0, size);
    for (let i = 0; i < n; i++) {
      const s = drops[i * 4 + 3]; if (s <= 0) continue; const x = drops[i * 4] - o[0], y = drops[i * 4 + 1] - o[1], z = drops[i * 4 + 2] - o[2], R = PULL * s, R2 = R * R, k = 1 / (R2 / (SKIN * SKIN * s * s) - 1), least = SKIN * SKIN * s * s * 0.01;
      for (let c = Math.max(0, Math.ceil((z - R) / cell)); c <= Math.min(l - 1, Math.floor((z + R) / cell)); c++) for (let b = Math.max(0, Math.ceil((y - R) / cell)); b <= Math.min(h - 1, Math.floor((y + R) / cell)); b++) {
        const q = (c * cell - z) ** 2 + (b * cell - y) ** 2; if (q >= R2) continue; const half = Math.sqrt(R2 - q), end = Math.min(w - 1, Math.floor((x + half) / cell));
        for (let a = Math.max(0, Math.ceil((x - half) / cell)), at = c * slab + b * row + a; a <= end; a++, at++) { const r = a * cell - x, m = (R2 / Math.max(least, q + r * r) - 1) * k; f[at] += m * m; }
      }
    }
    // One point in every cell that the skin passes through, joined to its neighbours.
    const near = (at: number) => (f[at] > 0 ? Math.min(4, 1 / Math.sqrt(Math.sqrt(f[at]))) : 4), v = new Float32Array(8);
    for (let c = 0; c < l - 1; c++) for (let b = 0; b < h - 1; b++) for (let a = 0, at = c * slab + b * row; a < w - 1; a++, at++) {
      const t = [at, at + 1, at + row, at + row + 1, at + slab, at + slab + 1, at + slab + row, at + slab + row + 1]; let mask = 0; for (let k = 0; k < 8; k++) if (f[t[k]] >= 1) mask |= 1 << k; if (mask === 0 || mask === 255) continue;
      for (let k = 0; k < 8; k++) v[k] = near(t[k]) - 1; let px = 0, py = 0, pz = 0, m = 0;
      for (let k = 0; k < 8; k++) for (let e = 1; e < 8; e <<= 1) { if (k & e) continue; const j = k | e; if ((v[k] <= 0) === (v[j] <= 0)) continue; const g = v[k] / (v[k] - v[j]); px += (k & 1) + (e === 1 ? g : 0); py += (k >> 1 & 1) + (e === 2 ? g : 0); pz += (k >> 2) + (e === 4 ? g : 0); m++; }
      if (!m) { px = py = pz = 0.5; m = 1; } px /= m; py /= m; pz /= m; this.room(this.points + 1, this.count + 18); const p = this.points * 3; spot[at] = this.points++;
      this.position[p] = o[0] + (a + px) * cell; this.position[p + 1] = o[1] + (b + py) * cell; this.position[p + 2] = o[2] + (c + pz) * cell;
      const mix = (i: number, j: number, k: number, q: number, s: number, u: number) => (v[i] * (1 - s) + v[j] * s) * (1 - u) + (v[k] * (1 - s) + v[q] * s) * u, nx = mix(1, 3, 5, 7, py, pz) - mix(0, 2, 4, 6, py, pz), ny = mix(2, 3, 6, 7, px, pz) - mix(0, 1, 4, 5, px, pz), nz = mix(4, 5, 6, 7, px, py) - mix(0, 1, 2, 3, px, py), g = Math.hypot(nx, ny, nz) || 1;
      this.normal[p] = nx / g; this.normal[p + 1] = ny / g; this.normal[p + 2] = nz / g;
      // Where the skin crosses an edge of this cell, the four cells around that edge make a square.
      const face = (i: number, j: number) => { const q = spot[at], r = spot[at - i], s = spot[at - i - j], u = spot[at - j], x = this.index; let y = this.count; if (mask & 1) { x[y++] = q; x[y++] = r; x[y++] = s; x[y++] = q; x[y++] = s; x[y++] = u; } else { x[y++] = q; x[y++] = s; x[y++] = r; x[y++] = q; x[y++] = u; x[y++] = s; } this.count = y; };
      const s0 = mask & 1; if (s0 !== (mask >> 1 & 1) && b && c) face(row, slab); if (s0 !== (mask >> 2 & 1) && a && c) face(slab, 1); if (s0 !== (mask >> 4 & 1) && a && b) face(1, row);
    }
  }
}
