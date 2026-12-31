import { expect, test } from 'vitest';
import { arcOf, bend, curveOf } from '../src/core/bend';
import { lengthOf } from '../src/core/along';
import { buildShape } from '../src/core/shapes';
import { geoOf, planeOf, uvAt, volume } from '../src/core/solid';
import { dist, dot, type Vec3 } from '../src/core/math';
import type { Solid } from '../src/core/model';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, box = (a: Vec3, b: Vec3) => buildShape('box', { min: a, max: b }, O, 'DEV/A')[0], o = { pieces: 0, repeat: false, upright: true };
const good = (l: Solid[]) => { for (const s of l) expect(geoOf(s).valid).toBe(true); }, sum = (l: Solid[]) => l.reduce((n, s) => n + volume(s), 0);
const quarter: Vec3[] = [[0, 0, 0], [512 * Math.SQRT1_2, 512 - 512 * Math.SQRT1_2, 0], [512, 512, 0]];
test('three points make a round arc', () => { const l = arcOf(quarter[0], quarter[1], quarter[2])!; for (const p of l) expect(dist(p, [0, 512, 0])).toBeCloseTo(512, 5); expect(lengthOf(l)).toBeCloseTo(512 * Math.PI / 2, 0); expect(arcOf([0, 0, 0], [5, 0, 0], [9, 0, 0])).toBe(null); expect(lengthOf(arcOf([0, 0, 0], [256, 256, 0], [0, 512, 0])!)).toBeCloseTo(256 * Math.PI, 0); });
test('a straight line changes nothing', () => {
  const w = box([0, -8, 0], [512, 8, 128]), r = bend([w], [], [[0, 0, 0], [512, 0, 0]], 0, [0, 0, 0], 512, o); expect(r.tight).toBe(false); expect(r.solids[0]).toHaveLength(1); expect(volume(r.solids[0][0])).toBeCloseTo(volume(w), 1);
  for (const x of r.solids[0][0].sides) { const n = planeOf(x.plane).n, was = w.sides.find((y) => dot(planeOf(y.plane).n, n) > 0.999)!; for (const v of geoOf(r.solids[0][0]).verts) { const a = uvAt(x, v), b = uvAt(was, v); if (Math.abs(dot(n, v) - planeOf(x.plane).d) < 0.1) { expect(a[0]).toBeCloseTo(b[0], 1); expect(a[1]).toBeCloseTo(b[1], 1); } } }
});
test('a wall bends into a quarter circle that is as thick as before and closed', () => {
  const w = box([0, -8, 0], [800, 8, 128]), l = curveOf(quarter), r = bend([w], [], l, 0, [0, 0, 0], 800, o), p = r.solids[0]; good(p); expect(p.length).toBe(8); expect(sum(p) / (lengthOf(l) * 16 * 128)).toBeCloseTo(1, 1);
  for (let i = 1; i < p.length; i++) { const both = geoOf(p[i]).verts.filter((v) => geoOf(p[i - 1]).verts.some((u) => dist(u, v) < 0.02)); expect(both).toHaveLength(4); }
  // The ends face where the curve goes, so straight walls fit onto them.
  expect(geoOf(p[0]).verts.filter((v) => Math.abs(v[0]) < 0.6)).toHaveLength(4); expect(geoOf(p.at(-1)!).verts.filter((v) => Math.abs(v[1] - 512) < 0.6)).toHaveLength(4);
  // Between pieces nothing is seen, so nothing is drawn. The texture runs on from one to the next.
  expect(p[3].sides.filter((x) => /nodraw/i.test(x.material))).toHaveLength(2); const top = (s: Solid) => s.sides.find((x) => dot(planeOf(x.plane).n, [0, 0, 1]) > 0.99)!, face = (s: Solid) => s.sides.find((x) => { const n = planeOf(x.plane).n; return Math.abs(n[2]) < 0.1 && !/nodraw/i.test(x.material); })!;
  const n0 = planeOf(face(p[3]).plane).n, next = p[4].sides.find((x) => dot(planeOf(x.plane).n, n0) > 0.9)!, seam = geoOf(p[3]).verts.filter((v) => geoOf(p[4]).verts.some((u) => dist(u, v) < 0.02) && Math.abs(dot(n0, v) - planeOf(face(p[3]).plane).d) < 0.1); expect(seam).toHaveLength(2);
  for (const v of seam) { const a = uvAt(face(p[3]), v), b = uvAt(next, v); expect(Math.abs(a[0] - b[0])).toBeLessThan(0.5); expect(Math.abs(a[1] - b[1])).toBeLessThan(0.5); } expect(top(p[3])).toBeTruthy();
});
test('climbing, upright or not, and a pillar', () => {
  const w = box([0, -32, 0], [512, 32, 16]), up: Vec3[] = [[0, 0, 0], [300, 0, 60], [600, 200, 200], [700, 500, 260]]; for (const upright of [true, false]) { const r = bend([w], [], curveOf(up), 0, [0, 0, 0], 512, { ...o, upright }); expect(r.tight).toBe(false); good(r.solids[0]); expect(r.solids[0].length).toBeGreaterThan(3); expect(sum(r.solids[0]) / (lengthOf(curveOf(up)) * 64 * 16)).toBeGreaterThan(0.85); }
  const pole = box([-16, -16, 0], [16, 16, 512]), r = bend([pole], [], curveOf([[0, 0, 0], [60, 0, 256], [256, 0, 460]]), 2, [0, 0, 0], 512, o); good(r.solids[0]); expect(r.tight).toBe(false); const b = geoOf(r.solids[0][0]).box; expect(b.min[1]).toBeCloseTo(-16, 1); expect(b.max[1]).toBeCloseTo(16, 1);
  const loop = curveOf([[0, 0, 0], [400, 20, 0], [600, 40, 300], [300, 60, 600], [0, 80, 300], [300, 100, 0], [800, 120, 0]]), k = bend([w], [], loop, 0, [0, 0, 0], 512, { ...o, upright: false }); good(k.solids[0]); expect(k.tight).toBe(false);
});
test('repeats, points and curves that are too tight', () => {
  const a = box([0, -8, 0], [128, 8, 128]), b = box([48, -12, 0], [80, 12, 140]), l = curveOf(quarter), r = bend([a, b], [[64, -20, 64]], l, 0, [0, 0, 0], 128, { ...o, repeat: true }), n = Math.round(lengthOf(l) / 128); expect(n).toBe(6); expect(r.points[0]).toHaveLength(n); good(r.solids.flat()); expect(r.tight).toBe(false);
  for (const p of r.points[0]) { expect(dist(p.at, [0, 512, 64])).toBeGreaterThan(525); expect(Math.abs(dot(p.x, p.y))).toBeLessThan(1e-6); expect(dot(p.z, [0, 0, 1])).toBeGreaterThan(0.99); }
  expect(bend([box([0, -200, 0], [512, 200, 16])], [], curveOf([[0, 0, 0], [60, 60, 0], [0, 120, 0]]), 0, [0, 0, 0], 512, o).tight).toBe(true);
});
test('a surf ramp keeps its slope all the way through a turn', () => {
  const ramp = buildShape('wedge', { min: [0, -96, 0], max: [1024, 96, 160] }, O, 'DEV/A')[0], slope = ramp.sides.map((x) => planeOf(x.plane).n).find((n) => n[2] > 0.05 && n[2] < 0.99)!, long = Math.abs(slope[0]) > 0.05 ? 1 : 0, w = geoOf(ramp).box;
  const start: Vec3 = [512, 0, 80]; start[long] = w.min[long]; const l = curveOf([start, [start[0] + 700, start[1] + 250, 80], [start[0] + 1000, start[1] + 1000, 80]]), r = bend([ramp], [], l, long, start, w.max[long] - w.min[long], o); if (long === 0) { expect(r.tight).toBe(false); }
  good(r.solids[0]); for (const s of r.solids[0]) for (const x of s.sides) { const n = planeOf(x.plane).n; if (n[2] > 0.05 && n[2] < 0.99) { expect(Math.abs(n[2] - slope[2])).toBeLessThan(0.04); expect(x.smoothing).toBeGreaterThan(0); } }
});
test('the surf ramp shape bends and drops with both its slopes kept steep', () => {
  const s = buildShape('surf', { min: [0, -128, 0], max: [1024, 128, 256] }, O, 'DEV/A')[0], n = s.sides.map((x) => planeOf(x.plane).n).filter((v) => v[2] > 0.05); expect(n).toHaveLength(2); for (const v of n) expect(v[2]).toBeLessThan(0.7);
  const r = bend([s], [], curveOf([[0, 0, 128], [700, 200, 40], [1000, 900, -80]]), 0, [0, 0, 128], 1024, o); expect(r.tight).toBe(false); good(r.solids[0]); for (const p of r.solids[0]) expect(p.sides.map((x) => planeOf(x.plane).n).filter((v) => v[2] > 0.05 && v[2] < 0.7).length).toBeGreaterThanOrEqual(2);
});
