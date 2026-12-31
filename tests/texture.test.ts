import { expect, test } from 'vitest';
import type { Vec3 } from '../src/core/math';
import type { Solid } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { geoOf, uvAt } from '../src/core/solid';
import { flatArea, flipAt, scaleAt, slide, turnAt } from '../src/core/texture';
const box = (min: Vec3, max: Vec3, uid: number, m = 'a') => ({ ...buildShape('box', { min, max }, { sides: 8, wall: 8, arc: 180, steps: 4, facing: 0 }, m)[0], uid }) as Solid;
const top = (s: Solid) => geoOf(s).planes.findIndex((p) => p.n[2] > 0.9), near = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 1));
test('changes keep their anchor in place', () => {
  const s = box([0, 0, 0], [128, 128, 16], 1), side = s.sides[top(s)], c: Vec3 = [64, 40, 16], q: Vec3 = [96, 40, 16], by: Vec3 = [24, -8, 0];
  near(uvAt(slide(side, by), [c[0] + 24, c[1] - 8, 16]), uvAt(side, c));
  for (const t of [scaleAt(side, c, 2), scaleAt(side, c, 0.5, 3), turnAt(side, c, 30), flipAt(side, c, true)]) near(uvAt(t, c), uvAt(side, c));
  near([uvAt(scaleAt(side, c, 2), q)[0] - uvAt(side, c)[0]], [(uvAt(side, q)[0] - uvAt(side, c)[0]) / 2]);
  const once = turnAt(side, c, 90); let x = once; for (let i = 0; i < 3; i++) x = turnAt(x, c, 90); near(uvAt(x, q), uvAt(side, q)); expect(x.rotation).toBe(0);
});
test('spreads over touching faces on the same surface', () => {
  const l = [box([0, 0, 0], [64, 64, 16], 1), box([64, 0, 0], [128, 64, 16], 2), box([128, 0, 0], [192, 64, 16], 3, 'b'), box([64, 64, 0], [128, 128, 16], 4), box([64, 0, 16], [128, 64, 32], 5), box([300, 0, 0], [364, 64, 16], 6)];
  const f = { uid: 1, side: top(l[0]) }; expect(flatArea(l, f, true).map((x) => x.uid).sort()).toEqual([1, 2, 4]); expect(flatArea(l, f, false).map((x) => x.uid).sort()).toEqual([1, 2, 3, 4]);
  expect(flatArea([l[0], l[3]], f, false)).toHaveLength(1);
});
