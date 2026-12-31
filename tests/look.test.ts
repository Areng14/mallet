import { expect, test } from 'vitest';
import { readTransform, readVMT } from '../src/core/vmt';
import { moveLight, readLight, readSun } from '../src/view/lights';
import { anglesToMat, compass, compose, translation } from '../src/core/math';
import type { Entity } from '../src/core/model';

const ent = (k: Record<string, string>): Entity => ({ kind: 'entity', uid: 1, id: 1, keys: Object.entries(k), outputs: [], ed: { visgroups: [], shown: true, extra: [] }, extra: [] } as unknown as Entity);
const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 4));

test('a material can scale, turn and shift its own texture', () => {
  near(readTransform('center .5 .5 scale 2 2 rotate 0 translate 0 0')!, [2, 0, -0.5, 0, 2, -0.5]);
  near(readTransform('center 0 0 scale 1 1 rotate 90 translate 0.25 0')!, [0, -1, 0.25, 1, 0, 0]);
  expect(readTransform('center .5 .5 scale 1 1 rotate 0 translate 0 0')).toBeUndefined();
  expect(readTransform(undefined)).toBeUndefined();
});
test('a light is as bright as its setting at 100 units', () => {
  const l = readLight(ent({ classname: 'light', origin: '1 2 3', _light: '255 255 255 255', _constant_attn: '0', _linear_attn: '0', _quadratic_attn: '1' }))!;
  expect(l.color[0] / (l.att[2] * 100 * 100)).toBeCloseTo(1);
  expect(l.pos).toEqual([1, 2, 3]);
});
test('half and zero distances are respected', () => {
  const l = readLight(ent({ classname: 'light', origin: '0 0 0', _light: '255 255 255 255', _fifty_percent_distance: '200', _zero_percent_distance: '800' }))!;
  const at = (d: number) => 1 / (l.att[0] + d * (l.att[1] + d * l.att[2]));
  // The game's own compiler only makes light weak at the zero distance. It ends there when hard falloff is on.
  expect(at(200)).toBeCloseTo(0.5); expect(at(800)).toBeLessThan(0.05);
  const hard = readLight(ent({ classname: 'light', origin: '0 0 0', _light: '255 255 255 255', _fifty_percent_distance: '200', _zero_percent_distance: '800', _hardfalloff: '1' }))!;
  expect(hard.radius).toBeLessThanOrEqual(800); expect(hard.fade[1]).toBe(800);
});
test('spotlights aim by pitch, and turn with an instance', () => {
  const l = readLight(ent({ classname: 'light_spot', origin: '0 0 0', angles: '-90 0 0', pitch: '-90', _light: '255 255 255 200', _quadratic_attn: '1', _cone: '45' }))!;
  near(l.dir, [0, 0, -1]);
  const flat = readLight(ent({ classname: 'light_spot', origin: '10 0 0', angles: '0 0 0', _light: '255 255 255 200', _quadratic_attn: '1' }))!;
  const m = moveLight(flat, compose(translation([5, 5, 5]), anglesToMat([0, 90, 0])));
  near(m.dir, [0, 1, 0]); near(m.pos, [5, 15, 5]);
});
test('lights that start off stay off, and the sun points down', () => {
  expect(readLight(ent({ classname: 'light', targetname: 'a', spawnflags: '1', _light: '255 255 255 200' }))).toBeNull();
  expect(readSun(ent({ classname: 'light_environment', angles: '0 0 0', pitch: '-60', _light: '255 255 255 200', _ambient: '10 10 10 20' }))!.dir[2]).toBeCloseTo(-Math.sin(Math.PI / 3));
});
test('directions have names', () => {
  expect(compass('-90 0 0')).toBe('Up'); expect(compass('90 45 0')).toBe('Down');
  expect(compass('0 -270 0')).toBe('North'); expect(compass('0 270 0')).toBe('South'); expect(compass('0 360 0')).toBe('East'); expect(compass('-45 90 0')).toBeUndefined();
});
test('signs and fizzlers keep their own colors', async () => {
  const none = async () => null;
  const sign = await readVMT('Refract { $basetexture "a/white" $localrefract 1 $refracttinttexture "a/blue" }', none), glass = await readVMT('Refract { $refracttinttexture "a/blue" }', none);
  expect(sign.tint).toBe('a/blue'); expect(glass.tint).toBeUndefined();
  const f = await readVMT('SolidEnergy { $basetexture "a/ripples" $FLOW_COLOR "[0.025 0.08 0.1]" }', none);
  expect(f.energy!.map((v) => Math.round(v * 100) / 100)).toEqual([0.25, 0.8, 1]);
});

test('glass says how it bends the view, or how deep its picture sits', async () => {
  const none = async () => null;
  const clear = await readVMT('Refract { $refractamount .025 $bluramount 1 $refracttint "[.5 1 1]" $normalmap "glass/n" }', none), panel = await readVMT('Refract { $refractamount .02 $normalmap "glass/n" $localrefract 1 $localrefractdepth .05 $basetexture "glass/c" }', none);
  expect(clear.bend).toEqual({ normal: 'glass/n', amount: 0.025, soft: 1, tint: [0.5, 1, 1], tex: undefined, depth: undefined }); expect(panel.bend!.depth).toBe(0.05);
  expect((await readVMT('LightmappedGeneric { $basetexture "a/b" }', none)).bend).toBeUndefined();
});
