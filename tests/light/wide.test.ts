import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readBSP } from '../../src/core/bsp';
import { sampleScene, spreadOf } from '../../src/light/samples';
import { readScene } from '../../src/light/scene';
import { buildWide } from '../../src/light/wide';

const load = (n: string) => readScene(readBSP(readFileSync(path.join(import.meta.dirname, 'maps', n + '.bsp'))));

/** Every triangle a tree names, with a check that each box above it holds it. */
function walk(pos: Float32Array, n: number, node0: number, tri0: number) {
  const w = buildWide(pos, n, node0, tri0), by = new Uint8Array(w.nodes.buffer, w.nodes.byteOffset), f = new Float32Array(w.nodes.buffer, w.nodes.byteOffset), seen = new Uint8Array(n); let loose = 0;
  const visit = (id: number, lo: number[], hi: number[]): void => {
    const o = id * 20, B = o * 4, mask = by[B + 15];
    for (let s = 0; s < 8; s++) {
      const m = by[B + 24 + s];
      if (!m) continue;
      const box = (at: number) => [0, 1, 2].map((a) => f[o + a] + by[B + at + a * 8 + s] * 2 ** (by[B + 12 + a] << 24 >> 24)), l = box(32).map((v, a) => Math.max(v, lo[a])), h = box(56).map((v, a) => Math.min(v, hi[a]));
      if (mask >> s & 1) { let before = 0; for (let k = 0; k < s; k++) before += mask >> k & 1; visit(w.nodes[o + 4] - node0 + before, l, h); continue; }
      for (let k = 0, c = m >> 5; c; k++, c >>= 1) {
        const t = w.order[w.nodes[o + 5] - tri0 + (m & 31) + k]; seen[t]++;
        for (let v = 0; v < 9; v++) if (pos[t * 9 + v] < l[v % 3] - 1e-3 || pos[t * 9 + v] > h[v % 3] + 1e-3) loose++;
      }
    }
  };
  visit(0, [-Infinity, -Infinity, -Infinity], [Infinity, Infinity, Infinity]);
  return { seen, loose };
}

describe('lighting on the graphics card: what the processor prepares', () => {
  test('the wide tree holds every triangle once, inside its boxes', () => {
    let r = 7; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647, many = 5000, pos = new Float32Array(many * 9);
    for (let t = 0; t < many; t++) { const c = [rnd() * 8000 - 4000, rnd() * 8000 - 4000, rnd() * 2000], z = rnd() < 0.05 ? 3000 : 60; for (let v = 0; v < 9; v++) pos[t * 9 + v] = c[v % 3] + (rnd() - 0.5) * z; }
    const s = load('ce_shadow'), same = new Float32Array(9 * 40).fill(5);
    for (const [p, n] of [[pos, many], [pos, 1], [same, 40], [s.occluders.pos, s.occluders.count]] as const) for (const [a, b] of [[0, 0], [100, 900]]) {
      const w = walk(p, n, a, b);
      expect(w.loose).toBe(0); expect(w.seen.every((c) => c === 1)).toBe(true);
    }
  });
  test.each(['ce_bump', 'ce_smoothb', 'p2_shadow'])('%s: every luxel is a whole mix of samples that are not in walls', (n) => {
    const s = load(n), S = sampleScene(s), bad = new Uint8Array(S.count);
    for (let j = 0; j < S.count; j += 3) bad[j] = 1;
    const p = spreadOf(s, S, bad);
    for (let k = 0; k < s.luxels; k++) { let sum = 0; for (let i = p.row[k]; i < p.row[k + 1]; i++) { sum += p.weight[i]; expect(bad[p.sample[i]]).toBe(0); } expect(sum).toBeCloseTo(1, 4); }
  });
});
