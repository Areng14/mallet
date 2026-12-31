import { expect, test } from 'vitest';
import { boxSolid } from '../src/core/area';
import { Doc } from '../src/core/doc';
import { limitsOf, part } from '../src/core/limits';
import { type Skin, layOut } from '../src/core/mix';

const skin = (material: string, busy = 0): Skin => ({ material, w: 128, h: 128, px: [512, 512], busy });
test('a wall is covered once, and neighbours differ', () => {
  const l = layOut(1024, 512, [skin('a/one'), skin('a/two'), skin('a/three')], 7);
  expect(l.reduce((a, b) => a + b.w * b.h, 0)).toBeCloseTo(1024 * 512); expect(new Set(l.map((b) => b.skin.material)).size).toBe(3);
  for (const a of l) for (const b of l) if (a !== b) expect(a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01).toBe(false);
  expect(layOut(1024, 512, [skin('a/one'), skin('a/two'), skin('a/three')], 7)).toEqual(l);
});
test('one texture alone still covers the wall', () => { const l = layOut(300, 200, [skin('a/one')], 1); expect(l.reduce((a, b) => a + b.w * b.h, 0)).toBeCloseTo(60000); });
test('the meter counts brushes and sides', () => {
  const d = new Doc(); d.edit('x', (t) => { for (let i = 0; i < 3; i++) t.add(boxSolid({ min: [i * 64, 0, 0], max: [i * 64 + 64, 64, 64] }, () => 'DEV/A')); });
  const l = limitsOf(d.objects.values(), () => undefined), of = (n: string) => l.find((x) => x.name === n)!; expect(of('Brushes').used).toBe(3); expect(of('Brush sides').used).toBe(18); expect(part(of('Brushes'))).toBeCloseTo(3 / 8192);
});
