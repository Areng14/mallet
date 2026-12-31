import { expect, test } from 'vitest';
import { tubeGeo } from '../src/view/funnel';
test('a funnel starts at its emitter, ends at the wall and stays round', () => {
  const g = tubeGeo({ a: [10, 20, 30], dir: [1, 0, 0], side: [0, 1, 0], up: [0, 0, 1], far: 500, small: false, back: false, plain: false } as never), p = g.getAttribute('position'), uv = g.getAttribute('uv');
  let lo = Infinity, hi = -Infinity, r0 = Infinity, r1 = 0; for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getY(i) - 20, p.getZ(i) - 30); lo = Math.min(lo, p.getX(i)); hi = Math.max(hi, p.getX(i)); r0 = Math.min(r0, r); r1 = Math.max(r1, r); expect(Number.isFinite(uv.getX(i) + uv.getY(i))).toBe(true); }
  expect(lo).toBeGreaterThanOrEqual(10); expect(lo).toBeLessThanOrEqual(29); expect(hi).toBeCloseTo(510, 0); expect(r0).toBeCloseTo(1, 4); expect(r1).toBeCloseTo(1, 4);
});
