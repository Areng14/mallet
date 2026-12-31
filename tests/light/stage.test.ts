import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { entities, readBSP } from '../../src/core/bsp';
import { get } from '../../src/core/kv';
import type { Vec3 } from '../../src/core/math';
import { EMIT, type Light } from '../../src/light/lights';
import { placesOf } from '../../src/light/rest';
import { readScene } from '../../src/light/scene';
import { FILL, richerColor, SHINE, stage } from '../../src/light/stage';

// The room with a strip on its wall. The lights are put in by hand.
const b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps/p2_lamps.bsp'))), at = placesOf(b), luma = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const setup = (emit: Vec3, lamp?: Partial<Light>) => {
  const s = readScene(b), face = s.frames.findIndex((f) => f?.poly.every((p) => p[1] === 250) ?? false), f = s.frames[face]!, mid = [0, 1, 2].map((a) => (Math.min(...f.poly.map((p) => p[a])) + Math.max(...f.poly.map((p) => p[a]))) / 2) as Vec3;
  s.glow = [{ face, emit, area: 1000, mid }]; s.lights = lamp ? [{ type: EMIT.point, origin: mid.map((v, a) => v + f.normal[a] * 100) as Vec3, color: [1e6, 1.5e6, 2e6], dir: [0, 0, 0], style: 0, stopdot: 0, stopdot2: 0, exponent: 0, constant: 0, linear: 0, quadratic: 1, radius: 0, fadeStart: 0, fadeEnd: -1, cap: 1e22, spread: 0, entity: entities(b).findIndex((e) => !get(e, 'targetname')), direct: true, indirect: true, ...lamp }] : [];
  return s;
};
test('an unseen light gives way to the panel it stands for, and gives it its colour', () => {
  const s = setup([50, 50, 50], {}); expect(stage(b, s, at)).toBe(1); const [l, spill] = s.lights, e = s.glow[0].emit;
  expect(luma(l.color)).toBeCloseTo(luma([1e6, 1.5e6, 2e6]) * FILL, -1); expect(luma(e)).toBeGreaterThan(50); expect(luma(e)).toBeLessThanOrEqual(50 * SHINE + 0.01); expect(e[2]).toBeGreaterThan(e[0]);
  // It only helps the light map: the game must not light cubes and players with it.
  expect(spill.keep).toBe(false); expect(spill.fadeEnd).toBeGreaterThan(spill.fadeStart); expect(spill.color[2]).toBeGreaterThan(spill.color[0]);
});
test('a panel that takes over from nothing gets no brighter', () => { const s = setup([50, 40, 20]); stage(b, s, at); expect(luma(s.glow[0].emit)).toBeCloseTo(luma([50, 40, 20]), 3); });
test('lights that blink, are far away or do not shine straight keep their strength', () => {
  for (const o of [{ style: 5 }, { origin: [9e4, 0, 0] as Vec3 }, { type: EMIT.spot as number }, { direct: false }]) { const s = setup([50, 50, 50], o); stage(b, s, at); expect(luma(s.lights[0].color)).toBeCloseTo(luma([1e6, 1.5e6, 2e6]), -1); expect(luma(s.glow[0].emit)).toBeCloseTo(50, 3); }
});
test('more colour is not more light', () => { const c = richerColor([1, 0.4, 0.1]); expect(luma(c)).toBeCloseTo(luma([1, 0.4, 0.1]), 6); expect(c[0] / Math.max(c[2], 1e-9)).toBeGreaterThan(10); expect(richerColor([3, 3, 3]).every((v) => Math.abs(v - 3) < 1e-9)).toBe(true); expect(richerColor([0, 0, 0])).toEqual([0, 0, 0]); });
test('pale cool lights stay as white as they were made', () => { const c: Vec3 = [0.45, 0.67, 0.76]; expect(richerColor(c)).toEqual(c); const warm = richerColor([0.99, 0.69, 0.25]); expect(warm[2]).toBeLessThan(0.2); const blue = richerColor([0.1, 0.4, 1]); expect(blue[0]).toBeLessThan(0.05); });
test('strong colours get less more', () => { const r = (c: Vec3) => { const d = richerColor(c); return d[0] / d[1] / (c[0] / c[1]); }; expect(r([1, 0.6, 0.4])).toBeGreaterThan(r([1, 0.6, 0.02])); expect(r([1, 0.6, 0.02])).toBeGreaterThan(1); });
