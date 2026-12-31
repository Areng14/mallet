import { expect, test } from 'vitest';
import { dispPoints, newDisp } from '../src/core/disp';
import { gradeAt, gradeOf, looksOf } from '../src/core/looks';
import { boundsOfPoints } from './newdraw.util';
import type { Vec3 } from '../src/core/math';
import type { Entity, Solid } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { geoOf } from '../src/core/solid';
import { subdivide } from '../src/core/terrain';
import { readVMT } from '../src/core/vmt';

const ent = (k: Record<string, string>) => ({ kind: 'entity', uid: 1, id: 1, keys: Object.entries(k), outputs: [], ed: { visgroups: [], shown: true, extra: [] }, extra: [], parent: -1 }) as unknown as Entity;
const at = () => [0, 0, 0] as Vec3, vmt = (s: string) => readVMT(s, async () => null);

test('screens keep both of their pictures, and how the second one slides', async () => {
  const laser = await vmt('UnlitTwoTexture { $basetexture a $texture2 b\\c Proxies { TextureScroll { texturescrollvar $texture2transform texturescrollrate 1 texturescrollangle 0 } } }');
  expect(laser.second).toEqual({ tex: 'b/c', scroll: [1, 0], scale: 1 }); expect(laser.camera).toBeUndefined();
  const tv = await vmt('UnlitTwoTexture { $basetexture _rt_Camera $texture2 scan $off "[0 0]" Proxies { LinearRamp { rate -0.5 initialValue 0 resultVar "$off[1]" } TextureTransform { translateVar $off resultVar $texture2transform } } }');
  expect(tv.camera).toBe(true); expect(tv.base).toBeUndefined(); expect(tv.second!.scroll).toEqual([0, -0.5]);
});
test('a chamber sign stands up from its lower left corner', () => {
  const [l] = looksOf(ent({ classname: 'vgui_screen', panelname: 'sp_progress_sign', width: '94', height: '190', angles: '0 0 0' }), at, () => undefined);
  expect(l).toMatchObject({ k: 'sign', at: [0, 0, 0] }); if (l.k !== 'sign') return; expect(l.side[1]).toBeCloseTo(94); expect(l.up[2]).toBeCloseTo(190);
  expect(looksOf(ent({ classname: 'vgui_screen', panelname: 'other' }), at, () => undefined)).toEqual([]);
});
test('colour changes fade out between their two distances', () => {
  const g = gradeOf(ent({ classname: 'color_correction', filename: 'Scripts\\a.raw', minfalloff: '100', maxfalloff: '300', maxweight: '0.8', origin: '1 2 3' }))!;
  expect(g).toMatchObject({ file: 'scripts/a.raw', at: [1, 2, 3] }); expect([0, 200, 400].map((d) => gradeAt(g, d))).toEqual([0.8, 0.4, 0]); expect(gradeAt({ ...g, max: -1 }, 9999)).toBe(0.8);
  expect(gradeOf(ent({ classname: 'color_correction', filename: 'a', StartDisabled: '1' }))).toBeNull();
});
test('a ring is closed, valid and stays in its box', () => {
  const o = { sides: 12, wall: 32, arc: 360, steps: 8, facing: 0 }, l = buildShape('torus', { min: [-128, -128, 0], max: [128, 128, 32] }, o, 'm'), b = boundsOfPoints(l);
  expect(l.length).toBe(12); expect(l.every((s) => geoOf(s).valid)).toBe(true); expect(b.min[2]).toBeGreaterThan(-3); expect(b.max[0]).toBeLessThan(132);
  const c = buildShape('cylinder', { min: [0, 0, 0], max: [100, 100, 64] }, { ...o, sides: 10, whole: true }, 'm'); expect(geoOf(c[0]).valid).toBe(true); expect(c[0].sides.flatMap((s) => s.plane.flat()).every(Number.isInteger)).toBe(true);
});
test('terrain curves run through neighbours without a gap', () => {
  const box = (x: number, z: number): Solid => { const [s] = buildShape('box', { min: [x, 0, z], max: [x + 128, 128, z + 16] }, { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, 'm'), g = geoOf(s), i = g.planes.findIndex((p) => p.n[2] > 0.9); return { ...s, uid: x + 1, sides: s.sides.map((q, k) => (k === i ? { ...q, disp: newDisp(g.faces[i], 3) } : q)) } as Solid; };
  const pts = (s: Solid) => { const g = geoOf(s), i = s.sides.findIndex((q) => q.disp); return dispPoints(s.sides[i].disp!, g.faces[i], g.planes[i].n); };
  const two = subdivide([box(0, 0), box(128, 0)]); expect(two.length).toBe(2); for (const s of two) for (const p of pts(s)) { expect(p.every(Number.isFinite)).toBe(true); expect(p[2]).toBeCloseTo(16, 3); }
  const [a, b] = two.map(pts), edge = a.filter((p) => Math.abs(p[0] - 128) < 0.01); expect(edge.length).toBe(9); for (const p of edge) expect(b.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.01)).toBe(true);
});
test('a portal door is outlined at its full size, with a line to its partner', () => {
  const b = ent({ classname: 'linked_portal_door', origin: '500 0 0' }), a = ent({ classname: 'linked_portal_door', width: '32', height: '56', partnername: 'b', angles: '0 0 0' });
  const l = looksOf(a, (e) => (e === b ? [500, 0, 0] : [0, 0, 0]) as Vec3, (n) => (n === 'b' ? b : undefined)); expect(l.length).toBe(5); expect(l.every((x) => x.k === 'path')).toBe(true);
  const ys = l.slice(0, 4).flatMap((x) => (x.k === 'path' ? [x.a[1]] : [])); expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(64); expect(l[4]).toMatchObject({ a: [0, 0, 0], b: [500, 0, 0] });
});
