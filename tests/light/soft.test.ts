import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { readBSP } from '../../src/core/bsp';
import { cross, dot, len, sub, type Vec3 } from '../../src/core/math';
import { patchLights } from '../../src/light/light';
import { EMIT, type Light, readLights, readRad } from '../../src/light/lights';
import { KIND, readScene } from '../../src/light/scene';
import { BULB, distance, soften } from '../../src/light/soft';

const lamp = (o: Partial<Light>): Light => ({ type: EMIT.point, origin: [0, 0, 0], color: [1, 1, 1], dir: [0, 0, -1], style: 0, stopdot: 0, stopdot2: 0, exponent: 0, constant: 1, linear: 0, quadratic: 0, radius: 0, fadeStart: 0, fadeEnd: 0, cap: 0, spread: 0, entity: 0, direct: true, indirect: true, ...o });
const wall = (z: number) => ({ pos: new Float32Array([-99, -99, z, 99, -99, z, 0, 99, z]), kind: Uint8Array.of(KIND.brush), owner: Int32Array.of(0), tint: Uint32Array.of(0), count: 1 });

test('distance to a triangle: its face, an edge and a corner', () => {
  const t = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]);
  expect(distance([2, 2, 5], t, 0)).toBeCloseTo(5); expect(distance([5, -3, 4], t, 0)).toBeCloseTo(5); expect(distance([-3, -4, 0], t, 0)).toBeCloseTo(5); expect(distance([13, 0, -4], t, 0)).toBeCloseTo(5);
});
test('lamps get a size that never reaches into a wall', () => {
  const L = [lamp({}), lamp({ size: 12 }), lamp({ size: 0 }), lamp({ type: EMIT.sun, spread: 0.1 }), lamp({ type: EMIT.sky })];
  soften(L, wall(-100)); expect(L.map((l) => l.spread)).toEqual([BULB, 12, 0, 0.1, 0]);
  soften(L, wall(-0.5)); expect(L[0].spread).toBeCloseTo(0.45); expect(L[1].spread).toBeCloseTo(0.45); expect(L[2].spread).toBe(0);
  soften(L, wall(0)); expect(L[0].spread).toBe(0);
});
test('a light entity can say how big it is', () => {
  const e = (s?: string) => [{ key: 'classname', value: 'light' }, { key: '_light', value: '255 255 255 200' }, ...(s === undefined ? [] : [{ key: '_lightsize', value: s }])];
  expect(readLights([e(), e('9'), e('0'), e('-3'), e('')], false).lights.map((l) => l.size)).toEqual([undefined, 9, 0, 0, undefined]);
});
test('a glowing patch is looked at over its own face and about its own area', () => {
  const b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps', 'p2_tex0010.bsp'))), s = readScene(b, { rad: readRad(['lights/white001 250 240 205 100 250 240 205 100']) }), L = patchLights(b, s, true);
  expect(L.length).toBeGreaterThan(0);
  for (const l of L) { const [u, v] = l.half!; expect(Math.abs(dot(u, l.dir)) + Math.abs(dot(v, l.dir)) + Math.abs(dot(u, v))).toBeLessThan(1e-3); const a = 4 * len(cross(u, v)) / l.area!; expect(a).toBeGreaterThan(0.85); expect(a).toBeLessThan(0.92); }
});
test('cutting big prop triangles keeps their area, their side and their colour', () => {
  const b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps', 'p2_shadow.bsp'))), shape = { meshes: [{ pos: new Float32Array([0, 0, 0, 300, 0, 0, 0, 200, 0]), index: Uint32Array.of(0, 1, 2), tint: [[1, 0.5, 0] as Vec3] }] };
  const s0 = readScene(b, { model: () => shape }), s1 = readScene(b, { model: () => shape, fine: 64 });
  const sum = (s: typeof s0) => { const n: Vec3 = [0, 0, 0]; let k = 0, long = 0; for (let t = 0; t < s.occluders.count; t++) if (s.occluders.kind[t] === KIND.prop) { const P = s.occluders.pos, v = (q: number) => [...P.subarray(t * 9 + q * 3, t * 9 + q * 3 + 3)] as Vec3, c = cross(sub(v(1), v(0)), sub(v(2), v(0))); c.forEach((x, i) => { n[i] += x; }); long = Math.max(long, len(sub(v(1), v(0))), len(sub(v(2), v(1))), len(sub(v(0), v(2)))); expect(s.occluders.tint[t]).toBe(255 | 128 << 8); k++; } return { n, k, long }; };
  if (!s0.props.length) return;
  const x = sum(s0), y = sum(s1); expect(y.k).toBeGreaterThan(x.k); expect(y.long).toBeLessThanOrEqual(64.01); y.n.forEach((v, i) => expect(v / Math.max(1, len(x.n))).toBeCloseTo(x.n[i] / Math.max(1, len(x.n)), 3));
});
