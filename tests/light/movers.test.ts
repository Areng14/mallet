import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ambientSamples, entities, fromRGBE, LUMP, models, readBSP, withLumps, writeBSP } from '../../src/core/bsp';
import { get, type KV } from '../../src/core/kv';
import type { Vec3 } from '../../src/core/math';
import { hasLight, readLight, writeLight } from '../../src/light/lightmap';
import type { Light } from '../../src/light/lights';
import { airLamps, openSides, roams, travel } from '../../src/light/movers';

const kv = (o: Record<string, string>): KV[] => Object.entries(o).map(([key, value]) => ({ key, value }) as KV), b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps/p2_shadow.bsp'))), range = hasLight(b, 'hdr') ? 'hdr' : 'ldr';
const lamp = (origin: Vec3): Light => ({ type: 1, origin, color: [3e4, 1e4, 1e4], dir: [0, 0, 0], style: 0, stopdot: 0, stopdot2: 0, exponent: 0, constant: 0, linear: 1, quadratic: 0, radius: 0, fadeStart: 64, fadeEnd: 352, cap: 1e22, spread: 0, entity: -1, direct: true, indirect: true, keep: false });
test('doors, lifts and brushes that hang on something move, others do not', () => {
  for (const c of ['func_door', 'func_movelinear', 'func_tracktrain', 'func_physbox']) expect(roams(kv({ classname: c }))).toBe(true);
  expect(roams(kv({ classname: 'func_brush' }))).toBe(false); expect(roams(kv({ classname: 'func_brush', parentname: 'arm' }))).toBe(true); expect(roams(kv({ classname: 'trigger_once', parentname: 'arm' }))).toBe(false);
});
test('a door goes as far as it is long, less its lip', () => {
  const to = (o: Record<string, string>) => travel(kv(o), [64, 32, 128])?.map((v) => Math.round(v) + 0); expect(to({ classname: 'func_door', movedir: '0 90 0', lip: '4' })).toEqual([0, 28, 0]); expect(to({ classname: 'func_door', movedir: '-90 0 0' })).toEqual([0, 0, 128]);
  expect(to({ classname: 'func_movelinear', movedir: '0 0 0', movedistance: '200' })).toEqual([200, 0, 0]); expect(to({ classname: 'func_physbox' })).toBeUndefined();
});
test('a map with nothing that moves stays the same', () => { if (!entities(b).some((e) => /^\*/.test(get(e, 'model') ?? '') && roams(e))) expect(openSides(b, range).bsp).toBe(b); });
test('a lamp that ends with the compile lights the air near it and nothing behind a wall', () => {
  const al = range === 'hdr' ? LUMP.LEAF_AMBIENT_LIGHTING_HDR : LUMP.LEAF_AMBIENT_LIGHTING, start = entities(b).find((e) => get(e, 'classname') === 'info_player_start'), at = (get(start ?? [], 'origin') ?? '0 0 64').split(' ').map(Number) as Vec3, sum = (x: typeof b) => ambientSamples(x, al).map((s) => { let v = 0; for (let k = 0; k < 6; k++) v += fromRGBE(Uint8Array.from(s.cube), k * 4)[0]; return v; });
  const was = sum(b), now = sum(readBSP(writeBSP(airLamps(b, range, [lamp([at[0], at[1], at[2] + 32])])))); expect(now.length).toBe(was.length); expect(now.some((v, i) => v > was[i] * 1.02)).toBe(true); expect(now.every((v, i) => v >= was[i] * 0.98)).toBe(true);
  expect(airLamps(b, range, [])).toBe(b); expect(sum(airLamps(b, range, [lamp([9e4, 0, 0])]))).toEqual(was);
});
test('a side that was hidden gets the light of the room, on a door but not on a brush that stays', () => {
  // No test map has a door, so one lit wall becomes a model of its own, worn by an entity, and goes black.
  const light = readLight(b, range), hid = light.filter((l) => l.styles[0].style === 0 && Math.max(...l.styles[0].rgb) > 1).sort((x, y) => y.w * y.h - x.w * x.h)[0], old = b.lumps[LUMP.MODELS].data, more = new Uint8Array(old.length + 48), n = models(b).length; more.set(old); more.set(old.subarray(0, 48), old.length);
  const v = new DataView(more.buffer); v.setInt32(old.length + 40, hid.face, true); v.setInt32(old.length + 44, 1, true); hid.styles[0].rgb.fill(0);
  const wear = (c: string) => { const e = b.lumps[LUMP.ENTITIES], was = new TextDecoder('latin1').decode(e.data).replace(/\0+$/, ''); return withLumps(writeLight(b, range, light), { [LUMP.MODELS]: { data: more }, [LUMP.ENTITIES]: { data: new TextEncoder().encode(`${was}{\n"classname" "${c}"\n"model" "*${n}"\n}\n\0`), version: e.version } }); };
  const o = openSides(wear('func_door'), range), now = readLight(o.bsp, range); expect(o.sides).toBe(1); expect(Math.min(...now.find((l) => l.face === hid.face)!.styles[0].rgb)).toBeGreaterThan(0);
  now.forEach((l, i) => { if (l.face !== hid.face) expect(l.styles[0].rgb).toEqual(light[i].styles[0].rgb); }); expect(openSides(wear('func_brush'), range).sides).toBe(0);
});
