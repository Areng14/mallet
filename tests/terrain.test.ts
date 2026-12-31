import { expect, test } from 'vitest';
import { dispPoints } from '../src/core/disp';
import { dist, type Vec3 } from '../src/core/math';
import type { Solid } from '../src/core/model';
import { geoOf } from '../src/core/solid';
import { dab, ground, makeTerrain, type Sculpt, sew } from '../src/core/terrain';

const face = (s: Solid) => { const i = s.sides.findIndex((x) => x.disp), g = geoOf(s); return { i, d: s.sides[i].disp!, poly: g.faces[i], n: g.planes[i].n }; };
const pts = (s: Solid) => { const f = face(s); return dispPoints(f.d, f.poly, f.n); };
const hit = (s: Solid, at: Vec3, mode: Sculpt = 'raise', radius = 200) => { const f = face(s); return { ...s, sides: s.sides.map((x, i) => (i === f.i ? dab(x, f.poly, f.n, { at, radius, strength: 20, mode, level: [0, 0, 0] }) : x)) }; };
const land = () => ground([0, 0, 0], [1024, 512, 0], 0, 'x/y', 0.25).map((s, i) => ({ ...s, uid: i + 1 }));
/** Largest hole along the seam at x = 512. */
const gap = (a: Solid, b: Solid) => { const e = (s: Solid) => pts(s).filter((p) => Math.abs(p[0] - 512) < 0.5).sort((x, y) => x[1] - y[1]), p = e(a), q = e(b); const at = (l: Vec3[], y: number) => { const i = Math.max(1, l.findIndex((v) => v[1] >= y - 1e-6)), u = l[i - 1], v = l[i], t = (y - u[1]) / (v[1] - u[1] || 1); return u[2] + (v[2] - u[2]) * t; }; return Math.max(...[...p, ...q].map((v) => Math.abs(at(p, v[1]) - at(q, v[1])))); };

test('new ground is tiled and flat', () => {
  const l = land(); expect(l).toHaveLength(2);
  for (const s of l) { expect(geoOf(s).valid).toBe(true); expect(pts(s).every((p) => Math.abs(p[2]) < 0.01)).toBe(true); expect(s.sides.filter((x) => /nodraw/i.test(x.material))).toHaveLength(5); }
  expect(ground([0, 0, 0], [8, 8, 0], 0, 'x', 1)).toHaveLength(0); expect(ground([0, 0, 0], [20000, 20000, 0], 0, 'x', 1).length).toBeLessThanOrEqual(256);
});
test('sews pieces side by side, also when one is finer', () => {
  const [a, b] = land(), up = hit(a, [500, 256, 0]); expect(gap(up, b)).toBeGreaterThan(5);
  const [x, y] = sew([up, b]); expect(gap(x, y)).toBeLessThan(0.05);
  const f = face(b), bare = { ...b, sides: b.sides.map((s, i) => (i === f.i ? { ...s, disp: undefined } : s)) }, coarse = makeTerrain(bare, f.i); face(coarse).d.power; const c2 = { ...coarse, sides: coarse.sides.map((s, i) => (i === f.i ? { ...s, disp: { ...s.disp!, power: 2, normals: s.disp!.normals.slice(0, 25), distances: s.disp!.distances.slice(0, 25), offsets: s.disp!.offsets.slice(0, 25), offsetNormals: s.disp!.offsetNormals.slice(0, 25), alphas: s.disp!.alphas.slice(0, 25) } } : s)) };
  const r = sew([up, c2]), get = (u: number, o: Solid) => r.find((s) => s.uid === u) ?? o; expect(gap(get(1, up), get(2, c2))).toBeLessThan(0.05);
  expect(sew(r.length === 2 ? r : [get(1, up), get(2, c2)])).toHaveLength(0);
});
test('brushes do what they say', () => {
  const [a] = land(), up = hit(a, [256, 256, 0]), top = (s: Solid) => Math.max(...pts(s).map((p) => p[2]));
  expect(top(up)).toBeCloseTo(20, 1); expect(top(hit(up, [256, 256, 20], 'smooth'))).toBeLessThan(20); expect(top(hit(up, [256, 256, 20], 'flatten', 400))).toBeLessThan(2); expect(Math.min(...pts(hit(a, [256, 256, 0], 'lower')).map((p) => p[2]))).toBeCloseTo(-20, 1);
  expect(pts(hit(a, [256, 256, 0], 'rough')).some((p) => Math.abs(p[2]) > 0.5)).toBe(true); expect(hit(a, [5000, 0, 0]).sides.find((s) => s.disp)).toBe(a.sides.find((s) => s.disp));
  const p = pts(hit(up, [0, 0, 0], 'smooth', 900)), c = [[0, 0], [512, 0], [0, 512], [512, 512]]; expect(c.every(([x, y]) => p.some((q) => dist(q, [x, y, 0]) < 0.01))).toBe(true);
});
