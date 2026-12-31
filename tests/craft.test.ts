import { expect, test } from 'vitest';
import { bevel, cutHole, evenBox, growFrom, tile } from '../src/core/craft';
import { boxMeets, meet, wired, within } from '../src/core/pick';
import { buildShape } from '../src/core/shapes';
import { geoOf, planeOf, transformSolid, volume } from '../src/core/solid';
import { about, rotation, type Vec3 } from '../src/core/math';
import { Doc, newEntity } from '../src/core/doc';
import type { Solid } from '../src/core/model';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, box = (a: Vec3, b: Vec3, mat = 'DEV/A') => buildShape('box', { min: a, max: b }, O, mat)[0];
const cube = () => box([0, 0, 0], [128, 128, 128]), solids = (d: Doc) => [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid');
test('a bevel takes the same off both faces', () => {
  const r = bevel(cube(), 16, 1, 'upright')!; expect(geoOf(r).valid).toBe(true); expect(r.sides).toHaveLength(10); expect(volume(r)).toBeCloseTo(128 * (128 * 128 - 4 * 16 * 16 / 2), 0);
  const v = geoOf(r).verts; expect(v.some((p) => p[0] === 16 && p[1] === 0)).toBe(true); expect(v.some((p) => p[0] === 0 && p[1] === 0)).toBe(false);
});
test('more steps come close to a real rounding', () => {
  const r = bevel(cube(), 32, 8, 'upright')!, round = 128 * (128 * 128 - (4 - Math.PI) * 32 * 32); expect(Math.abs(volume(r) / round - 1)).toBeLessThan(0.003); expect(geoOf(r).valid).toBe(true);
  expect(bevel(cube(), 16, 1, 'top')!.sides).toHaveLength(10); const all = bevel(cube(), 16, 1, 'all')!; expect(all.sides).toHaveLength(18); expect(geoOf(all).valid).toBe(true);
  expect(bevel(cube(), 16, 1, 'picked', [[0, 0, 0], [0, 0, 128]])!.sides).toHaveLength(7); expect(bevel(cube(), 16, 1, 'picked', [[0, 0, 0]])).toBe(null);
  // Too big for the brush, on every edge at once.
  expect(bevel(box([0, 0, 0], [64, 64, 64]), 200, 1, 'upright')).toBe(null);
});
test('a brush grows out of a slanted face too', () => {
  const s = transformSolid(cube(), about(rotation(2, 30), [0, 0, 0]), { lock: true, scaleLock: true });
  s.sides.forEach((x, i) => { const r = growFrom(s, i, 32)!; expect(volume(r)).toBeCloseTo(128 * 128 * 32, -1); const n = planeOf(x.plane).n, end = r.sides.find((y) => { const m = planeOf(y.plane).n; return m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > 0.999; })!; expect(end.u).toEqual(x.u); });
  expect(growFrom(s, 0, 0)).toBe(null); expect(volume(growFrom(s, 0, -32)!)).toBeCloseTo(128 * 128 * 32, -1);
});
test('tiles fill the same room, and an overlay follows its face', () => {
  const d = new Doc(); let s!: Solid, o!: number; d.edit('a', (t) => { s = t.add(box([0, 0, 0], [512, 16, 256])) as Solid; o = t.add(newEntity([['classname', 'info_overlay'], ['sides', String(s.sides[0].id)]])).uid; });
  let r: ReturnType<typeof tile> = null; d.edit('Split', (t) => { r = tile(t, [s], [128, 0, 128], [0, 0, 0]); }); expect(r!.pieces).toBe(8); expect(solids(d)).toHaveLength(8); expect(solids(d).reduce((n, x) => n + volume(x), 0)).toBeCloseTo(volume(s), 0);
  const e = d.objects.get(o)!; if (e.kind !== 'entity') throw 0; const l = e.keys.find(([k]) => k === 'sides')![1].split(' ').map(Number), ids = new Set(solids(d).flatMap((x) => x.sides.map((y) => y.id))); expect(l.every((x) => ids.has(x))).toBe(true); expect(new Set(solids(d).flatMap((x) => x.sides.map((y) => y.id))).size).toBe(8 * 6); d.undo(); expect(solids(d)).toHaveLength(1);
  d.edit('Too many', (t) => { r = tile(t, [s], [1, 1, 1], [0, 0, 0]); }); expect(r).toBe(null); expect(solids(d)).toHaveLength(1);
});
test('a hole goes right through the wall and leaves the floor alone', () => {
  const d = new Doc(); let w!: Solid, f!: Solid; d.edit('a', (t) => { w = t.add(box([0, 0, 0], [512, 32, 256])) as Solid; f = t.add(box([0, -256, -16], [512, 256, 0])) as Solid; });
  const hole = evenBox({ min: [191.6, 6, -0.4], max: [320.2, 20, 112.3] }, 8); expect(hole).toEqual({ min: [192, 8, 0], max: [320, 24, 112] }); let n = { cut: 0, whole: 0 }; d.edit('Cut', (t) => { n = cutHole(t, [w, f], hole); });
  expect(n).toEqual({ cut: 1, whole: 0 }); expect(solids(d).reduce((a, x) => a + volume(x), 0)).toBeCloseTo(volume(w) + volume(f) - 128 * 32 * 112, 0);
});
test('touching, inside and wired', () => {
  const a = cube(), b = box([128, 0, 0], [256, 128, 128]), c = box([130, 0, 0], [256, 128, 128]), turned = transformSolid(box([140, 140, 0], [240, 240, 128]), about(rotation(2, 45), [190, 190, 0]), { lock: true, scaleLock: true });
  expect(meet(a, b)).toBe(true); expect(meet(a, c)).toBe(false); const by = (k: number) => transformSolid(turned, [1, 0, 0, k, 0, 1, 0, k, 0, 0, 1, 0], { lock: true, scaleLock: true });
  // Their boxes overlap long before the shapes do.
  expect(meet(a, turned)).toBe(false); expect(meet(a, by(-24))).toBe(false); expect(meet(a, by(-27))).toBe(true); expect(within(box([8, 8, 8], [32, 32, 32]), a)).toBe(true); expect(within(b, a)).toBe(false); expect(boxMeets(a, { min: [120, 120, 120], max: [140, 140, 140] })).toBe(true); expect(boxMeets(a, { min: [129, 0, 0], max: [140, 140, 140] })).toBe(false);
  const d = new Doc(); let ids: number[] = []; d.edit('e', (t) => { const e = (n: string, x: [string, string][] = [], to = '') => t.add({ ...newEntity([['classname', 'logic_relay'], ['targetname', n], ...x]), outputs: to ? [{ name: 'OnTrigger', target: to, input: 'Trigger', param: '', delay: '0', times: '-1' } as never] : [] }).uid; ids = [e('a', [], 'b'), e('b'), e('c', [['parentname', 'b']]), e('d')]; });
  expect([...wired(d, [ids[1]])].sort()).toEqual([ids[0], ids[1], ids[2]].sort()); expect([...wired(d, [ids[3]])]).toEqual([ids[3]]);
});
