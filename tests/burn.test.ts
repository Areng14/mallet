import { expect, test } from 'vitest';
import { looksOf } from '../src/core/looks';
import type { Vec3 } from '../src/core/math';
import type { Entity } from '../src/core/model';
import { burnGeo, scorchGeo } from '../src/view/burn';
test('a laser burns what it hits, and its emitter only glows', () => {
  const e = { kind: 'entity', uid: 1, id: 1, keys: [['classname', 'env_portal_laser'], ['origin', '0 0 0'], ['angles', '0 0 0']], outputs: [], ed: { visgroups: [], shown: true, extra: [] }, extra: [], parent: -1 } as unknown as Entity;
  expect(looksOf(e, () => [0, 0, 0] as Vec3, () => undefined)[0]).toMatchObject({ k: 'beam', burns: true });
  const start = { at: [0, 0, 0] as Vec3, way: [1, 0, 0] as Vec3, start: true }, end = { at: [100, 0, 0] as Vec3, way: [-1, 0, 0] as Vec3 };
  expect(burnGeo([start]).getAttribute('position').count).toBe(80); expect(burnGeo([start, end]).getAttribute('position').count).toBeGreaterThan(200);
  expect(scorchGeo([start]).getAttribute('position').count).toBe(0);
  for (const way of [[-1, 0, 0], [0, 0, 1], [0, -1, 0]] as Vec3[]) { const p = scorchGeo([{ at: [10, 20, 30], way }]).getAttribute('position'), at = [10, 20, 30], k = way.findIndex(Boolean); for (let i = 0; i < 4; i++) { const v = [p.getX(i), p.getY(i), p.getZ(i)]; expect(v[k]).toBeCloseTo(at[k] + way[k] * 0.2, 3); expect(v.every(Number.isFinite)).toBe(true); } }
});
