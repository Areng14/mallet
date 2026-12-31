import { expect, test } from 'vitest';
import { decalPicture } from '../src/core/decal';
import { Doc, transformObj } from '../src/core/doc';
import { looksOf } from '../src/core/looks';
import { IDENT, type Mat } from '../src/core/math';
import { originOf, newEntity } from '../src/core/doc';
import type { Solid } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { geoOf, hullSolid } from '../src/core/solid';

const opts = { sides: 8, wall: 8, arc: 180, steps: 4, facing: 0 } as never;
const box = () => buildShape('box', { min: [0, 0, 0], max: [128, 128, 64] }, opts, 'brick/wall')[0];
const doc = () => { const d = new Doc(); d.edit('x', (t) => { t.add(box()); }); return d; };

test('skewing leans a brush and keeps the opposite side in place', () => {
  const m = [...IDENT] as Mat; m[1] = 0.5; const g = geoOf(transformObj(box(), m, { lock: true, scaleLock: false }) as Solid);
  expect(g.faces.length).toBe(6); expect(g.box).toEqual({ min: [0, 0, 0], max: [192, 128, 64] });
  expect(g.verts.filter((v) => v[1] === 0).map((v) => v[0]).sort((a, b) => a - b)).toEqual([0, 0, 128, 128]);
});
test('a split face folds outward, and an inward pull is not a dent', () => {
  const s = box(), v = geoOf(s).verts, out = hullSolid([...v, [64, 0, 96], [64, 128, 96]], s)!;
  expect(out.sides.length).toBe(7); expect(geoOf(out).box.max[2]).toBe(96);
  const inward = hullSolid([...v, [64, 0, 32], [64, 128, 32]], s)!; expect(geoOf(inward).verts.some((q) => q[2] === 32)).toBe(false);
});
test('a decal lands on the surface it touches, upright on walls', () => {
  const d = doc(), top = decalPicture([64, 64, 64], 'decals/x', [32, 16], d)!; expect(top.n[2]).toBeCloseTo(1); expect(top.sides.length).toBe(1);
  const wall = decalPicture([64, 0, 32], 'decals/x', [32, 16], d)!; expect(wall.n[1]).toBeCloseTo(-1); expect(Math.abs(wall.v[2])).toBeCloseTo(1);
  expect(decalPicture([500, 500, 500], 'decals/x', [32, 16], d)).toBeNull();
});
test('paths show a line to the next stop', () => {
  const a = newEntity(Object.entries({ classname: 'path_track', origin: '0 0 0', targetname: 'p1', target: 'p2' })), b = newEntity(Object.entries({ classname: 'path_track', origin: '64 0 0', targetname: 'p2' }));
  expect(looksOf(a, originOf, (n) => (n === 'p2' ? b : undefined))).toEqual([{ k: 'path', a: [0, 0, 0], b: [64, 0, 0] }]);
  expect(looksOf(b, originOf, () => undefined)).toEqual([]);
});
