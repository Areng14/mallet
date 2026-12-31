import { describe, expect, test } from 'vitest';
import { Bvh } from '../../src/light/bvh';

let seed = 1; const rnd = () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, (seed >>> 0) / 2 ** 32);
/** Triangles on a coarse grid, so that many lie on top of each other or have the same middle. */
const soup = (n: number) => Float32Array.from({ length: n * 9 }, () => Math.floor(rnd() * 5) * 16);

describe('The tree over triangles', () => {
  test('cuts each half where sorting would', () => {
    for (const n of [1, 4, 5, 9, 200, 1000]) {
      const pos = soup(n), mid = (t: number, a: number) => Math.fround((pos[t * 9 + a] + pos[t * 9 + 3 + a] + pos[t * 9 + 6 + a]) / 3), out: number[] = [];
      const cut = (l: number[]) => {
        const lo = [0, 1, 2].map((a) => Math.min(...l.map((t) => mid(t, a)))), hi = [0, 1, 2].map((a) => Math.max(...l.map((t) => mid(t, a)))), ax = [0, 1, 2].reduce((m, a) => hi[a] - lo[a] > hi[m] - lo[m] ? a : m, 0);
        if (l.length <= 4 || hi[ax] <= lo[ax]) { out.push(...l); return; }
        const s = [...l].sort((x, y) => mid(x, ax) - mid(y, ax) || x - y), h = l.length >> 1; cut(s.slice(0, h)); cut(s.slice(h));
      };
      cut([...Array(n).keys()]);
      expect([...new Bvh(pos, n).order]).toEqual(out);
    }
  });
  test('finds the nearest one, and of several just as near the first', () => {
    const n = 300, pos = soup(n), b = new Bvh(pos, n), all = new Bvh(pos, n, { order: b.order, box: Float32Array.of(-1e9, -1e9, -1e9, 1e9, 1e9, 1e9), info: Int32Array.of(-1, n) }); let hits = 0;
    for (let i = 0; i < 3000; i++) {
      const o = [rnd() * 90 - 12, rnd() * 90 - 12, rnd() * 90 - 12] as const, d = i % 3 ? [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5] as const : [[1, 0, 0], [0, -1, 0], [0, 0, 1]][i % 9 / 3] as [number, number, number], max = i % 2 ? 1e6 : 30, t = b.hit(...o, ...d, max);
      expect(t).toBe(all.hit(...o, ...d, max)); if (t >= 0) hits++;
      expect(b.hit(...o, ...d, max, () => true) >= 0).toBe(t >= 0);
    }
    expect(hits).toBeGreaterThan(500);
  });
});
