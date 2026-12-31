import { describe, expect, test } from 'vitest';
import { toRGBE } from '../../src/core/bsp';
import { alone, pieces } from '../../src/light/crew';
import { foldRows, NONE } from '../../src/light/gpu';
import { arcsine, Balls, long, middle, Nearest, packRGBE } from '../../src/light/quick';
import { dim, thin } from '../../src/light/tasks';

/** The same numbers every run. */
function dice(seed = 1) { let x = seed; return (to = 1) => { x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((x ^ x >>> 13) >>> 0) / 2 ** 32 * to; }; }
/** Unlit rectangles and lit points around them, `spread` units apart at most. */
function dark(faces: number, points: number, spread: number, seed = 1) {
  const r = dice(seed), poly = new Float64Array(faces * 12), plane = new Float64Array(faces * 8), pts = new Float32Array(points * 8), first = new Uint32Array(Math.ceil(points / 64) + 1);
  for (let i = 0; i < faces; i++) {
    const a = Math.floor(r(3)), b = (a + 1) % 3, c = (a + 2) % 3, up = r() < 0.5 ? 1 : -1, at = [r(spread), r(spread), r(spread)], w = 8 + r(300), h = 8 + r(300);
    [[0, 0], [w, 0], [w, h], [0, h]].forEach(([x, y], k) => { const q = i * 12 + (up > 0 ? k : 3 - k) * 3; poly[q + a] = at[a]; poly[q + b] = at[b] + x; poly[q + c] = at[c] + y; });
    plane[i * 8 + a] = at[a]; plane[i * 8 + b] = at[b] + w / 2; plane[i * 8 + c] = at[c] + h / 2; plane[i * 8 + 3] = 9 * (w * w + h * h) / 4; plane[i * 8 + 4 + a] = up; plane[i * 8 + 7] = up * at[a];
  }
  for (let j = 0, at = [0, 0, 0], n = [0, 0, 1]; j < points; j++) {
    if (j % 64 === 0) { first[j / 64] = j; at = [r(spread), r(spread), r(spread)]; const a = Math.floor(r(3)); n = [0, 0, 0]; n[a] = r() < 0.5 ? 1 : -1; if (r() < 0.2) { const l = Math.sqrt(3); n = [1 / l, -1 / l, 1 / l]; } }
    for (let a = 0; a < 3; a++) { pts[j * 8 + a] = at[a] + (n[a] ? 0 : (a % 2 ? j % 8 : (j >> 3) % 8) * 16); pts[j * 8 + 4 + a] = n[a]; }
  }
  first[first.length - 1] = points;
  return { dark: { at: Uint32Array.from({ length: faces + 1 }, (_, i) => i * 12), poly, plane }, pts, first, out: new Float32Array(points).fill(1) };
}
/** The plain way: every point with every face. */
function plainly({ dark: { poly, plane }, pts, out }: ReturnType<typeof dark>) {
  const o = out.slice();
  for (let j = 0; j < out.length; j++) {
    const p = [0, 1, 2].map((a) => pts[j * 8 + a]), n = [4, 5, 6].map((a) => pts[j * 8 + a]); let real = 0, seen = 0;
    for (let f = 0; f < plane.length; f += 8) {
      const d = [0, 1, 2].map((a) => plane[f + a] - p[a]);
      if (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] >= plane[f + 3] || d[0] * n[0] + d[1] * n[1] + d[2] * n[2] <= 0 || p[0] * plane[f + 4] + p[1] * plane[f + 5] + p[2] * plane[f + 6] - plane[f + 7] < 0.1) continue;
      const u = [0, 1, 2, 3].map((k) => [0, 1, 2].map((a) => poly[f / 8 * 12 + k * 3 + a] - p[a])), size = u.map((v) => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])); let whole = 0, bent = 0;
      u.forEach((a, k) => {
        const e = (k + 1) % 4, b = u[e], c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]); if (l < 1e-6) return;
        const side = (c[0] * n[0] + c[1] * n[1] + c[2] * n[2]) / l, x = Math.asin(Math.min(1, l / (size[k] * size[e])));
        bent += side * x; whole += side * (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0 ? Math.PI - x : x);
      });
      if (whole > 0) { real += whole; seen += Math.max(0, bent); }
    }
    if (real > 1e-3) o[j] = Math.min(1, seen / real);
  }
  return o;
}

describe('lighting on the graphics card: quick helpers give what the plain way gives', () => {
  test('numbers', () => {
    const r = dice(3), any = () => (r() - 0.5) * 10 ** r(12);
    for (let i = 0; i < 20000; i++) { const [x, y, z] = [any(), any(), any()]; expect(long(x, y, z)).toBe(Math.hypot(x, y, z)); const v = i % 2 ? r() : 1 - r() ** 8; expect(Math.abs(arcsine(v) - Math.asin(v))).toBeLessThan(1e-15); }
    expect(long(0, 0, 0)).toBe(0); expect(arcsine(1)).toBeCloseTo(Math.PI / 2, 15);
  });
  test('packed colours', () => {
    const r = dice(6), odd = [0, 1, 2, 256, 255.99998, 0.9999999, 1.0000001, 1e-36, 1.1e-36, 1e-37, 3.4e38, Infinity, NaN, -1, 65535.996], rgb = Float32Array.from({ length: 60000 }, () => r() < 0.3 ? odd[Math.floor(r(odd.length))] : r() * 2 ** (r(250) - 125)), got = new Uint8Array(80000), want = got.slice();
    for (let k = 0; k < 20000; k++) toRGBE(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2], want, k * 4);
    packRGBE(rgb, got, 0); expect(Buffer.compare(got, want)).toBe(0);
  });
  test('the middle of a list', () => {
    const r = dice(4), room = new Float32Array(400);
    for (let n = 0; n < 400; n++) { const a = Float32Array.from({ length: n * 3 + 3 }, () => n % 3 ? r(1000) : Math.floor(r(4))), l = a.filter((_, i) => i % 3 === 1).subarray(0, n).sort(); expect(middle(a, 1, n, room)).toBe(l[n >> 1] ?? 0); }
    expect(middle(Float32Array.of(3, 0, 0, NaN, 0, 0, 1, 0, 0), 0, 3, room)).toBe(3);
  });
  test('the nearest point and balls near a box', () => {
    const r = dice(5), pts = Float32Array.from({ length: 3000 }, () => Math.round(r(60))), list = Array.from({ length: 700 }, (_, i) => i * 3), near = new Nearest(pts, list);
    for (let k = 2100; k < 3000; k += 3) { let best = Infinity, to = -1; list.forEach((j, i) => { const d = (pts[j] - pts[k]) ** 2 + (pts[j + 1] - pts[k + 1]) ** 2 + (pts[j + 2] - pts[k + 2]) ** 2; if (d < best) { best = d; to = i; } }); expect(near.to(k)).toBe(to); }
    expect(new Nearest(pts, []).to(0)).toBe(-1);
    const b = Array.from({ length: 500 }, () => [r(9000) - 4500, r(9000) - 4500, r(9000) - 4500, r() < 0.05 ? 5000 : r(400)]), balls = new Balls(500, (i, o) => o.set(b[i]));
    for (let i = 0; i < 200; i++) { const lo = [r(9000) - 4500, r(9000) - 4500, r(9000) - 4500], hi = lo.map((v) => v + r(900)), got = balls.near(lo, hi); b.forEach((x, k) => { let d = 0; for (let a = 0; a < 3; a++) d += Math.max(0, lo[a] - x[a], x[a] - hi[a]) ** 2; if (d <= x[3] ** 2) expect(got).toContain(k); }); }
  });
  test('unlit faces, however the work is cut up', async () => {
    let dimmed = 0;
    for (const [seed, spread] of [[1, 300], [2, 900], [3, 2500]]) {
      const q = dark(120, 6400, spread, seed), want = plainly(q); dim({ ...q, from: 0, to: 100 });
      dimmed += want.filter((v) => v < 0.99).length; expect([...q.out]).toEqual([...want]);
      const again = q.out.fill(1), crew = alone(); await Promise.all(pieces(q.first, 100, 7).map(([from, to]) => crew.run('dim', { ...q, out: again, from, to }))); expect([...again]).toEqual([...want]);
    }
    expect(dimmed).toBeGreaterThan(100);
  });
  test('pieces cover everything once', () => {
    const start = [0, 5, 5, 5, 90, 91, 100, 100]; for (const many of [1, 2, 3, 50]) { const l = pieces(start, 7, many); expect(l[0][0]).toBe(0); expect(l[l.length - 1][1]).toBe(7); l.forEach(([a, e], i) => { expect(e).toBeGreaterThan(a); if (i) expect(a).toBe(l[i - 1][1]); }); }
    expect(pieces([0], 0, 4)).toEqual([]);
  });
  test('averages over places that are not hidden', () => {
    const got = Float32Array.of(1, 2, 3, 5, 7, 9, 100, 200, 300, 10, 20, 30), hid = Float32Array.of(0, 0, 1, 0);
    expect([...foldRows(got, hid, Uint32Array.of(3, 0, 3, 0, 3, 1, 9))]).toEqual([0, 13, 24.5, 36]);
    // One of the two has nothing to see: the row does not count. Without a list of hidden places all do.
    expect(foldRows(got, hid, Uint32Array.of(3, 0, 2, 0, 2, 1, 6))[0]).toBe(-1); expect([...foldRows(got, null, Uint32Array.of(3, NONE, 0, 0, 2, 1, 6))]).toEqual([2, 100, 200, 300]);
  });
  test('few samples stay as they are', () => { expect(thin(Float64Array.of(0, 0, 0), new Float32Array(18), [0], 16)).toEqual([0]); });
});
