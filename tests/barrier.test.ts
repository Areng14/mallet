import { expect, test } from 'vitest';
import { barrier } from '../src/core/barrier';
import { classOf, type Entity, keyOf, type Solid } from '../src/core/model';
import { geoOf } from '../src/core/solid';
import { isStock, STOCK, stockOf, stockText } from '../src/core/stock';
import { readVMT } from '../src/core/vmt';
import { readVMF, writeVMF } from '../src/core/vmf';

const parts = (k: 'fizzler' | 'laser', w: number, r: number) => { const o = readVMF(writeVMF(barrier(k, w, r))).objects; return { ents: o.filter((x): x is Entity => x.kind === 'entity'), solids: o.filter((x): x is Solid => x.kind === 'solid') }; };
/** Where a face's picture starts and ends across the face, in whole pictures. */
const span = (s: Solid, i: number, px: number) => { const f = s.sides[i], p = geoOf(s).faces[i], d = (a: typeof f.u) => { const v = p.map((q) => (q[0] * a.axis[0] + q[1] * a.axis[1] + q[2] * a.axis[2]) / a.scale + a.shift).map((x) => x / px); return [Math.min(...v), Math.max(...v)].map((x) => Math.round(x * 1000) / 1000 + 0); }; return [d(f.u), d(f.v)]; };
test('a fizzler is made the way the game makes it', () => {
  const { ents, solids } = parts('fizzler', 512, 1), look = (s: Solid) => s.sides.filter((f) => /^effects/i.test(f.material)).map((f) => f.material); expect(ents.map(classOf)).toEqual(['trigger_portal_cleanser', 'prop_dynamic', 'prop_dynamic']);
  expect(solids.map((s) => geoOf(s).box)).toEqual([[0, 64], [64, 448], [448, 512]].map(([a, b]) => ({ min: [a, -1, 0], max: [b, 1, 128] }))); expect(look(solids[1])).toEqual(['effects/fizzler_center', 'effects/fizzler_center']); expect(look(solids[0]).sort()).toEqual(['effects/fizzler_l', 'effects/fizzler_r']);
  for (const s of solids) s.sides.forEach((f, i) => { if (/^effects/i.test(f.material)) expect(span(s, i, 1024)).toEqual([[0, 1], [0, 1]]); });
  // The left end is on the left from either side.
  const front = solids[0].sides.find((f) => f.plane.every((p) => p[1] === -1))!; expect(front.material).toBe('effects/fizzler_l');
  expect(ents.slice(1).map((e) => [keyOf(e, 'origin'), keyOf(e, 'angles')])).toEqual([['0 0 64', '0 270 0'], ['512 0 64', '0 90 0']]); expect(parts('fizzler', 100, 1).solids).toHaveLength(1);
});
test('a taller laser field gets more emitters and hurts all the way up', () => {
  const { ents, solids } = parts('laser', 300, 3); expect(ents.filter((e) => classOf(e) === 'prop_dynamic')).toHaveLength(6); const hurt = ents.find((e) => classOf(e) === 'trigger_hurt')!, h = solids.filter((s) => s.parent === hurt.uid); expect(h).toHaveLength(1); expect(geoOf(h[0]).box).toEqual({ min: [0, -1, 0], max: [300, 1, 384] });
  for (const s of solids) s.sides.forEach((f, i) => { if (/laserplane/i.test(f.material)) expect(span(s, i, 512)).toEqual([[0, 1], [0, 1]]); });
});
test('every ready-made piece reads as one instance', () => {
  expect(new Set(STOCK.map((s) => s.name)).size).toBe(STOCK.length); for (const s of STOCK) { expect(isStock(s.name)).toBe(true); expect(stockOf(s.name)).toBe(s); expect(s.name.split('/')).toHaveLength(2); const o = readVMF(stockText(s)).objects; expect(o).toHaveLength(1); expect(keyOf(o[0] as Entity, 'file')).toBe(s.file); }
});
test('a laser field keeps its own colors, and a fizzler its blue', async () => {
  const no = async () => null, v = (await readVMT('SolidEnergy\n{\n$basetexture "effects/a"\n$detail1 "effects/b"\n$detail2 "effects/c"\n$detail1blendmode 1\n$detail2blendmode 1\n$additive 1\n"!srgb?$outputintensity" .75\n$outputintensity .5\nProxies\n{\nLinearRamp\n{\nrate 0.04\nresultVar "$detail1offset[0]"\n}\n}\n}', no as never))!;
  expect(v.energy).toBeUndefined(); expect(v.layers).toEqual({ drift: 'effects/b', flicker: 'effects/c', gain: 0.5, turn: 0, rate: 0.04 });
  const f = (await readVMT('SolidEnergy\n{\n$basetexture "effects/a"\n$flowmap "effects/f"\n}', no as never))!; expect(f.energy).toEqual([0.25, 0.8, 1]); expect(f.layers).toBeUndefined();
});
test('an old Aperture fizzler flickers', async () => {
  const no = async () => null, of = async (end: string) => (await readVMT(`SolidEnergy\n{\n$flowmap "effects/f"\n$noise 1\n$total 1\nProxies\n{\nSine\n{\nsineMin 0.875\nsineMax 1.0\nsinePeriod 0.1\nresultVar $noise\n}\nMultiply\n{\nsrcvar1 $flow_color_intensity\nsrcvar2 $noise\nresultvar $total\n}\n${end}\n}\n}`, no as never))!.field!.flicker;
  expect(await of('Equals\n{\nsrcvar1 $total\nresultvar $flow_color_intensity\n}')).toEqual([0.875, 1, 0.1]);
  // Nothing uses the result here.
  expect(await of('')).toBeUndefined();
});
