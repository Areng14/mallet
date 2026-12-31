import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { radFiles } from '../../electron/light';
import type { Game } from '../../src/api';
import { entities, LUMP, readBSP, staticProps, withGame, withLumps } from '../../src/core/bsp';
import { get } from '../../src/core/kv';
import { dot, len, type Vec3 } from '../../src/core/math';
import { aimBeams, chain, packBeams, pictureName, pictureOf, renameLights, sidesOf, through } from '../../src/light/beam';
import { Bvh } from '../../src/light/bvh';
import { EMIT, readLights, readRad, shadowless, throughTexture } from '../../src/light/lights';
import { argsFor, readArgs, SHADE } from '../../src/light/options';
import { closed, faint } from '../../src/light/ref';
import { casters, KIND, type LightScene, readScene } from '../../src/light/scene';
import { BULB, soften } from '../../src/light/soft';
import { maskOf } from '../../src/light/veil';

const ent = (o: Record<string, string>) => Object.entries(o).map(([key, value]) => ({ key, value }));
const spot = (o: Record<string, string> = {}) => ent({ classname: 'light_projected', origin: '0 0 0', angles: '0 0 0', _light: '255 255 255 255', _quadratic_attn: '1', _cone: '45', _inner_cone: '30', texturename: 'a/b', ...o });
const plain = (w: number, h: number, f: (x: number, y: number) => number[]) => { const px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(f(x, y), (y * w + x) * 4); return pictureOf(px, w, h); };

test('nothing typed changes nothing', () => { expect(readArgs([])).toEqual({ set: {}, valve: [], notes: [] }); });
test('ambient occlusion is on with its own name or any of its settings', () => {
  expect(readArgs(['-ao']).set.shade).toEqual(SHADE); expect(readArgs(['-AmbientOcclusion']).set.shade).toEqual(SHADE);
  expect(readArgs(['-aoscale', '0.3', '-aoradius', '64']).set.shade).toEqual({ radius: 64, scale: 0.3 });
  expect(readArgs(['-ao']).valve).toEqual([]);
});
test('numbers out of range are pulled in and said so, and missing ones are said too', () => {
  const r = readArgs(['-aoscale', '7', '-aoradius', '-ao', '-bounce', 'x']);
  expect(r.set.shade).toEqual({ radius: 32, scale: 1 }); expect(r.set.bounces).toBeUndefined(); expect(r.notes.length).toBe(3); expect(r.notes[0]).toContain('1 was used');
});
test("only what Valve's vrad knows is handed on to it", () => {
  const r = readArgs(['-ao', '-textureshadows', '-worldtextureshadows', '-bounce', '20', '-lights', 'my.rad', '-smooth', '30', '-final']);
  expect(r.valve).toEqual(['-textureshadows', '-bounce', '20', '-lights', 'my.rad', '-smooth', '30', '-final']);
  expect(r.set).toMatchObject({ veils: true, bounces: 20, rad: ['my.rad'] }); expect(r.notes.length).toBe(2);
});

test('texture names are read however they are written', () => { for (const n of ['effects/flashlight001', 'materials\\Effects\\flashlight001.vtf', '/effects//flashlight001.vmt ']) expect(pictureName(n)).toBe('effects/flashlight001'); });
test('a thrown picture lies the right way round: its top up and its left on the left', () => {
  // Looking along +X with Z up, left is +Y.
  const p = plain(16, 16, (x, y) => [x < 8 ? 255 : 0, y < 8 ? 255 : 0, 0, 255]), L = readLights([spot()], false).lights; expect(aimBeams(L, () => p)).toEqual([]);
  const at = (y: number, z: number) => through(L[0], p, [100, y, z]).map((v) => Math.round(v));
  expect(at(50, 50)).toEqual([1, 1, 0]); expect(at(-50, 50)).toEqual([0, 1, 0]); expect(at(50, -50)).toEqual([1, 0, 0]); expect(at(-50, -50)).toEqual([0, 0, 0]);
  expect(at(120, 0)).toEqual([0, 0, 0]); expect(through(L[0], p, [-100, 0, 0])).toEqual([0, 0, 0]);
});
test('roll turns the picture and a lamp pointing straight down still has a top', () => {
  const p = plain(16, 16, (_x, y) => [y < 8 ? 255 : 0, 0, 0, 255]), [l] = readLights([spot({ angles: '0 0 90' })], false).lights; aimBeams([l], () => p);
  expect(Math.round(through(l, p, [100, -50, 0])[0])).toBe(1); expect(Math.round(through(l, p, [100, 50, 0])[0])).toBe(0);
  const [d] = readLights([spot({ pitch: '-90', angles: '-90 0 0' })], false).lights; aimBeams([d], () => p); expect(d.dir[2]).toBeCloseTo(-1); expect(len(d.beam!.up)).toBeCloseTo(1); expect(dot(d.beam!.up, d.dir)).toBeCloseTo(0);
});
test('the longer side of a picture is as wide as the cone, and the lamp reaches its corners', () => {
  const s = sidesOf([1, 0, 0], [0, 0, 1], 45, 200, 100); expect(1 / len(s.right)).toBeCloseTo(1); expect(1 / len(s.up)).toBeCloseTo(0.5);
  const p = plain(4, 4, () => [255, 255, 255, 255]), [l] = readLights([spot()], false).lights; aimBeams([l], () => p); expect(l.stopdot2).toBeCloseTo(1 / Math.sqrt(3)); expect(l.beam!.edge).toBeCloseTo(Math.SQRT1_2);
});
test('alpha dims the picture, and a missing one leaves a plain spotlight', () => {
  expect(plain(2, 2, () => [255, 255, 255, 128]).mean[0]).toBeCloseTo(128 / 255, 2);
  const [l] = readLights([spot()], false).lights, was = l.stopdot2; expect(aimBeams([l], () => null)[0]).toContain('a/b'); expect(l.beam).toBeUndefined(); expect(l.stopdot2).toBe(was); expect(l.type).toBe(EMIT.spot);
});
test('smaller sizes of a picture keep its light, and lamps share one copy', () => {
  const p = plain(5, 3, (x) => [x * 60, 255, 0, 255]), c = chain(p), last = c[c.length - 4]; expect(c.length).toBe((4 + 1 + 1) * 4);
  expect(((last & 255) / 255) ** 2.2).toBeCloseTo(p.mean[0], 2); expect(last >> 8 & 255).toBe(255);
  const L = readLights([spot(), spot()], false).lights; aimBeams(L, () => p); const k = packBeams(L, () => p, 10); expect([...k.at.values()]).toEqual([10, 12]); expect(k.data[3]).toBe(14); expect(k.data[11]).toBe(14); expect(k.data[7]).toBe(5 | 3 << 16); expect(k.data.length).toBe(16 + c.length);
});
test('classes the game does not know become light_spot, for Portal 2 only', () => {
  const b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps', 'p2_spot2.bsp'))), text = '{\n"classname" "light_projected"\n"note" "light_projected"\n}\n{\n"classname" "light_directional"\n}\n\0', e = withLumps(b, { [LUMP.ENTITIES]: { data: Uint8Array.from(text, (c) => c.charCodeAt(0)), version: 0 } });
  const r = entities(renameLights(e)); expect(r.map((x) => get(x, 'classname'))).toEqual(['light_spot', 'light_spot']); expect(get(r[0], 'note')).toBe('light_projected'); expect(renameLights(b)).toBe(b);
});

test('a model that stands in for a moving thing casts a shadow only when asked', () => {
  const r = casters([ent({ classname: 'prop_dynamic', model: 'models\\A.mdl', origin: '1 2 3', angles: '0 90 0', vrad_model_cast_shadows: '1', modelscale: '2' }), ent({ classname: 'prop_dynamic', model: 'models/b.mdl' }), ent({ classname: 'func_brush', model: '*3', vrad_model_cast_shadows: '1' })], 7);
  expect(r.length).toBe(1); expect(r[0]).toMatchObject({ index: 7, model: 'models/a.mdl', origin: [1, 2, 3], angles: [0, 90, 0], scale: [2, 2, 2] });
});
test('lights are left out by what they would add, and only when asked', () => {
  const [l] = readLights([ent({ classname: 'light', _light: '255 255 255 255', _quadratic_attn: '1' })], false).lights;
  expect(faint(l, 1e6, {})).toBe(false); const near = faint(l, 10, { cull: 0.01 }), far = faint(l, 1e6, { cull: 0.01 }); expect([near, far]).toEqual([false, true]); expect(faint({ ...l, style: 33 }, 10, { cull: 0.01, cullStyled: 1e9 })).toBe(true);
});
test('only lamps that ask for a size are soft outside Ultra', () => {
  const L = readLights([ent({ classname: 'light', _light: '9' }), ent({ classname: 'light', _light: '9', _light_radius: '6' })], false).lights, none = { pos: new Float32Array(9), kind: Uint8Array.of(KIND.brush), owner: Int32Array.of(0), tint: Uint32Array.of(0), count: 0 };
  soften(L, none, false); expect(L.map((l) => l.spread)).toEqual([0, 6]); soften(L, none); expect(L[0].spread).toBe(BULB);
});
test('a corner is more closed in than open floor', () => {
  const s = readScene(readBSP(readFileSync(path.join(import.meta.dirname, 'maps', 'p2_shadow.bsp')))), quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d], R = 1000;
  const pos = new Float32Array([...quad([0, -R, -R], [0, R, -R], [0, R, R], [0, -R, R])]), t: LightScene = { ...s, occluders: { pos, kind: Uint8Array.of(KIND.brush, KIND.brush), owner: Int32Array.of(0, 0), tint: Uint32Array.of(0, 0), count: 2 } }, bvh = new Bvh(pos, 2), up: Vec3 = [0, 0, 1];
  const by = [2, 16, 40].map((x) => closed(t, bvh, [x, 0, 0], up, 32)); expect(by[0]).toBeGreaterThan(0.35); expect(by[0]).toBeLessThan(0.5); expect(by[1]).toBeLessThan(by[0]); expect(by[2]).toBe(0);
  t.occluders.kind.fill(KIND.sky); expect(closed(t, bvh, [2, 0, 0], up, 32)).toBe(0);
});
test('more .rad files are found beside the map, with or without the ending', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-rad-')); writeFileSync(path.join(dir, 'x.rad'), 'one'); writeFileSync(path.join(dir, 'm.rad'), 'own'); const gone: string[] = [];
  expect(await radFiles({ dir: path.join(dir, 'none'), root: dir, mounts: [] } as unknown as Game, path.join(dir, 'm.bsp'), ['x', 'x.rad', 'y'], (n) => gone.push(n))).toEqual(['own', 'one', 'one']); expect(gone).toEqual(['y']);
  for (const f of ['x.rad', 'm.rad']) unlinkSync(path.join(dir, f)); rmdirSync(dir);
});
test('a .rad file can take shadows away, or let them through textures', () => {
  const r = readRad(['noshadow Tree_Leaves.vmt\nforcetextureshadow props_foliage\\Tree.mdl\nforcetextureshadow models/fence\nlights/white 255 255 255 100']);
  expect(shadowless(r, 'tree_leaves')).toBe(true); expect(shadowless(r, 'tree_leaves_lod')).toBe(true); expect(shadowless(r, 'tree_trunk')).toBe(false); expect(shadowless(undefined, 'tree_leaves')).toBe(false);
  expect(throughTexture(r, 'models/props_foliage/tree.mdl')).toBe(true); expect(throughTexture(r, 'models\\Fence.mdl')).toBe(true); expect(throughTexture(r, 'models/other.mdl')).toBe(false); expect(r.lights.size).toBe(1);
});
test('models that a .rad file names hold light back by their texture, and others stay solid', () => {
  const d = new Uint8Array(4 + 128 + 4 + 4 + 56), v = new DataView(d.buffer); v.setInt32(0, 1, true); d.set(new TextEncoder().encode('models/a.mdl'), 4); v.setInt32(136, 1, true);
  const b = withGame({ ...readBSP(readFileSync(path.join(import.meta.dirname, 'maps', 'p2_shadow.bsp'))), version: 20 }, [{ id: 'sprp', flags: 0, version: 4, data: d }]), m = maskOf(Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0), 2, 1, { cut: true })!, name = staticProps(b)[0].model, shape = { meshes: [{ pos: Float32Array.of(0, 0, 0, 9, 0, 0, 0, 9, 0), index: Uint32Array.of(0, 1, 2), uv: Float32Array.of(0, 0, 1, 0, 0, 1), veil: ['leaf'] }] };
  const read = (rad: string) => readScene(b, { model: () => shape, leaf: () => m, rad: readRad([rad]) }), one = read(''), two = read(`forcetextureshadow ${name}`);
  expect(one.veils.count).toBe(0); expect(two.veils.count).toBeGreaterThan(0); expect(two.occluders.count + two.veils.count).toBe(one.occluders.count);
});
test('Fast lets light through grates too, and Full with Valve\'s look stays like vrad', () => {
  expect(readArgs(argsFor('fast', ['-bounce', '2']))).toMatchObject({ set: { veils: true, bounces: 2 }, notes: [] }); expect(readArgs(argsFor('fast', ['-textureshadows'])).notes).toEqual([]);
  for (const q of ['full', 'best']) expect(readArgs(argsFor(q, [])).set.veils).toBeUndefined();
});
