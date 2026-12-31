import { expect, test } from 'vitest';
import type { Vec3 } from '../src/core/math';
import type { Entity } from '../src/core/model';
import { bendsLaser, legsOf, type PropHit, stopsLaser } from '../src/view/laser';
const wall = (_o: Vec3, d: Vec3) => ({ t: 500, n: [-d[0], -d[1], -d[2]] as Vec3 });
const cube = (id: string, t: number, at: Vec3, way: Vec3): PropHit => ({ t, n: [-1, 0, 0], id, catches: false, via: { at, way } });
test('a laser turns at a redirection cube and burns the wall it ends on', () => {
  const l = legsOf([0, 0, 0], [1, 0, 0], 8192, wall, (_o, d) => (d[0] > 0.5 ? cube('a', 80, [100, 0, 0], [0, 1, 0]) : null));
  expect(l).toHaveLength(2); expect(l[0]).toMatchObject({ b: [80, 0, 0] }); expect(l[0].out).toBeUndefined(); expect(l[1].a).toEqual([100, 0, 0]); expect(l[1].b).toEqual([100, 500, 0]); expect(l[1].out![1]).toBe(-1);
});
test('two cubes that face each other do not go on forever', () => {
  const l = legsOf([0, 5, 0], [0, -1, 0], 8192, wall, (_o, _d, _f, not) => (not === 'a' ? cube('b', 80, [100, 0, 0], [-1, 0, 0]) : cube('a', 80, [0, 0, 0], [1, 0, 0])));
  expect(l).toHaveLength(3); expect(l[2].out).toBeUndefined();
});
test('a plain prop stops it with sparks, a catcher without', () => {
  const hit = (catches: boolean) => legsOf([0, 0, 0], [1, 0, 0], 8192, wall, () => ({ t: 50, n: [-1, 0, 0], id: 'p', catches }))[0];
  expect(hit(false)).toMatchObject({ b: [50, 0, 0], out: [-1, 0, 0], prop: true }); expect(hit(true).out).toBeUndefined();
});
test('what a laser goes through', () => {
  const e = (...keys: [string, string][]) => ({ kind: 'entity', keys } as unknown as Entity);
  expect(stopsLaser(e(), 'prop_weighted_cube')).toBe(true); expect(stopsLaser(e(), 'prop_laser_relay')).toBe(false); expect(stopsLaser(e(['solid', '0']), 'prop_static')).toBe(false); expect(stopsLaser(e(), 'light')).toBe(false);
  expect(bendsLaser('models/props/reflection_cube.mdl')).toBe(true); expect(bendsLaser('models/props/metal_box.mdl')).toBe(false);
});
