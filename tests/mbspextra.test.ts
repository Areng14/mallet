import { describe, expect, test } from 'vitest';
import { brushes, entities, faces, LUMP, readBSP, texNames, writeBSP } from '../src/core/bsp';
import { mbspMaterials } from '../electron/mbspmats';
import { mbspProps } from '../electron/mbspprops';
import { newEntity } from '../src/core/doc';
import { flatten } from '../src/core/instances';
import { CONTENTS, type MbspMaterial, mbsp, SURF } from '../src/core/mbsp';
import { growthLump, growthModels, overGame, readGrowth, spotOn } from '../src/core/mbspextra';
import { parseKV } from '../src/core/kv';
import type { Vec3 } from '../src/core/math';
import { type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { blankMeta, type MapData } from '../src/core/vmf';

const LIST = `detail
{
 xgrass { density 3000
  a { alpha 1 m1 { model "models/a.mdl" amount 0.4 upright 1 minAngle 20 maxAngle 50 } m2 { model "models/b.mdl" amount 0.4 detailOrientation 2 } }
  b { alpha 0 m1 { model "models/c.mdl" amount 1 } } }
 xsprite { density 5000
  a { alpha 1 s1 { sprite "0 0 64 64 512" spritesize "0.5 0.0 16 24" spriterandomscale 0.2 amount 0.25 detailOrientation 2 sway 0.5 }
      s2 { sprite "64 0 32 64 256" sprite_shape cross amount 0.25 upright 1 shape_size 0.5 shape_angle 30 } } }
}`;
const props = (x: Uint8Array) => {
  const v = new DataView(x.buffer, x.byteOffset, x.byteLength); let p = 4; const text = (o: number) => new TextDecoder().decode(x.subarray(o, o + 128)).replace(/\0.*$/s, ''), models = Array.from({ length: v.getInt32(0, true) }, (_, i) => text(4 + i * 128)); p += models.length * 128;
  const sprites = v.getInt32(p, true); p += 4 + sprites * 32; const n = v.getInt32(p, true); p += 4;
  return { models, sprites, list: Array.from({ length: n }, (_, i) => { const o = p + i * 52, f = (k: number) => +v.getFloat32(o + k * 4, true).toFixed(2); return { at: [f(0), f(1), f(2)], turn: [f(3) + 0, f(4) + 0, f(5) + 0], what: v.getUint16(o + 24, true), leaf: v.getUint16(o + 26, true), type: x[o + 44], orient: x[o + 40], sway: x[o + 37], angle: x[o + 38], size: x[o + 39] }; }) };
};
const need = { ents: [] as Entity[], leafOf: () => 0, barred: () => false, usable: (): boolean | undefined => true, warn: () => {} };
const square: Vec3[] = [[160, 100, 32], [100, 100, 32], [100, 160, 32], [160, 160, 32]];

const plain: MbspMaterial = { contents: 1, flags: 0, width: 512, height: 512, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' };
const MATS: Record<string, Partial<MbspMaterial>> = { WALL: {}, GRASS: { grows: 'XGrass' }, SLIME: { contents: CONTENTS.slime | CONTENTS.translucent, flags: SURF.nopaint }, UNSEEN: { contents: CONTENTS.grate | CONTENTS.translucent, flags: SURF.nodraw | SURF.nolight }, PIN: { contents: CONTENTS.origin, flags: SURF.nodraw | SURF.nolight }, CLIP: { contents: CONTENTS.playerclip | CONTENTS.detail, flags: SURF.nodraw | SURF.nolight }, SKIP: { contents: 0, flags: SURF.nodraw | SURF.skip | SURF.nolight }, BLEND: { flat: '"LightmappedGeneric"\n{\n}\n' } };
const material = (n: string) => MATS[n] ? { ...plain, ...MATS[n] } : undefined;
function make() {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3, mat: string | string[] = 'WALL', parent = WORLD): Solid => { const s = { ...buildShape('box', { min: a, max: b }, { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, 'WALL')[0], uid: n, id: n++, parent }; objects.push(s); s.sides.forEach((x, i) => { x.id = n * 10 + i; x.material = typeof mat === 'string' ? mat : mat[Math.min(i, mat.length - 1)]; }); return s; };
  const ent = (cls: string, at?: Vec3, more: [string, string][] = [], extra = ''): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : []), ...more]), uid: n, id: n++, extra: parseKV(extra) }; objects.push(e); return e; };
  for (let i = 0; i < 3; i++) for (const s of [0, 1]) { const lo: Vec3 = [-16, -16, -16], hi: Vec3 = [528, 528, 272]; if (s) lo[i] = i === 2 ? 256 : 512; else hi[i] = 0; box(lo, hi); }
  ent('info_player_start', [100, 100, 100]);
  return { box, ent, data: (): MapData => ({ objects, meta: blankMeta() }) };
}
const build = (m: ReturnType<typeof make>, more = {}) => { const r = mbsp(m.data(), { material, name: 'Test', prop: () => ({ hulls: [], fixed: true }), ...more }); return { ...r, b: readBSP(writeBSP(r.bsp)) }; };
const faceIds = (b: ReturnType<typeof readBSP>) => new Uint16Array(b.lumps[LUMP.FACEIDS].data.slice().buffer);
/** The side of a box that looks up. */
const topOf = (s: Solid) => s.sides.find((x) => x.plane.every((p) => p[2] === Math.max(...s.sides.flatMap((q) => q.plane.map((v) => v[2])))))!.id;
const keysOf = (b: ReturnType<typeof readBSP>, cls: string) => entities(b).map((k) => Object.fromEntries(k.map((x) => [x.key, x.value ?? '']))).filter((k) => k.classname === cls);
const grown = (b: ReturnType<typeof readBSP>) => { const g = b.lumps[LUMP.GAME].data, v = new DataView(g.buffer, g.byteOffset, g.byteLength); for (let i = 0; i < v.getInt32(0, true); i++) { const o = 4 + i * 16; if (v.getInt32(o, true) === 0x64707270) { const at = v.getInt32(o + 8, true), size = v.getInt32(o + 12, true); const file = writeBSP(b), start = at; return props(file.slice(start, start + size)); } } return props(new Uint8Array(12)); };

describe('detail props', () => {
  test('a surface gets the props that vbsp gives it', () => {
    // From vbsp itself, for the same surface and the same list.
    const r = props(growthLump({ ...need, types: readGrowth(LIST), grounds: [{ type: 'xgrass', material: 'x', id: 79, normal: [0, 0, 1], poly: square }] }));
    const want = [[150.53, 108.93, 31.8, 'b'], [102.13, 149.62, -25.93, 'b'], [146.6, 143.71, 58.2, 'a'], [117.76, 150.64, -83, 'b'], [117.89, 157.35, 139.94, 'b'], [136.71, 148.9, 163.83, 'a']] as const; expect(r.list).toHaveLength(want.length);
    want.forEach(([x, y, yaw, m], i) => { const p = r.list[i]; expect(p.at[0]).toBeCloseTo(x, 1); expect(p.at[1]).toBeCloseTo(y, 1); expect(p.at[2]).toBe(32); expect(p.turn[1]).toBeCloseTo(yaw, 1); expect(r.models[p.what]).toBe(`models/${m}.mdl`); expect(p.orient).toBe(m === 'b' ? 2 : 0); });
  });
  test('the pieces of one side do not repeat each other, and builds do', () => {
    const g = { type: 'xgrass', material: 'x', id: 79, normal: [0, 0, 1] as Vec3, poly: square }, run = () => growthLump({ ...need, types: readGrowth(LIST), grounds: [g, g] }), l = props(run()).list; expect(run()).toEqual(run());
    expect(l.filter((p) => p.at.join() === l[0].at.join())).toHaveLength(1);
  });
  test('steep ground, barred places and models that move get none', () => {
    const at = (normal: Vec3, more = {}) => props(growthLump({ ...need, types: readGrowth(LIST.replace('upright 1 minAngle', 'minAngle').replace(' m2 { model "models/b.mdl" amount 0.4 detailOrientation 2 }', '')), grounds: [{ type: 'xgrass', material: 'x', id: 79, normal, poly: square }], ...more })).list.length, said: string[] = [];
    expect(at([0, 0, 1])).toBeGreaterThan(0); expect(at([1, 0, 0])).toBe(0); expect(at([0, 0, 1], { barred: () => true })).toBe(0); expect(at([0, 0, 1], { usable: () => false, warn: (s: string) => said.push(s) })).toBe(0); expect(said).toEqual(['The model models/a.mdl was not made to stand still, so it cannot be a detail prop.']);
  });
  test('sprites keep their shape, and what a mapper put down is there too', () => {
    const e = [{ ...newEntity([['classname', 'prop_detail'], ['model', 'models\\D.mdl'], ['origin', '1 2 3'], ['detailOrientation', '1']]), uid: 1, id: 1 }, { ...newEntity([['classname', 'prop_detail_sprite'], ['origin', '4 5 6'], ['position_ul', '-8 16'], ['position_lr', '8 0'], ['tex_ul', '10 20'], ['tex_size', '64 64'], ['tex_total_size', '512']]), uid: 2, id: 2 }];
    const r = props(growthLump({ ...need, ents: e, types: readGrowth(LIST), grounds: [{ type: 'xsprite', material: 'x', id: 53, normal: [0, 0, 1], poly: square.map((p) => p.map((x) => x * 2) as Vec3) }] }));
    expect(new Set(r.list.map((p) => `${p.type} ${p.sway} ${p.angle} ${p.size}`))).toEqual(new Set(['1 127 0 0', '2 0 30 127', '0 0 0 0', '1 0 0 0'])); expect(r.sprites).toBe(3); expect(r.models).toEqual(['models/D.mdl']); expect(r.list.at(-1)!.at).toEqual([4, 5, 6]);
  });
  test('terrain grows by its own shape and by how much of each texture shows', () => {
    const w = 3, d = { power: 1, start: [0, 0, 0] as Vec3, elevation: 0, subdiv: 0, flags: '0', normals: Array.from({ length: w * w }, () => [0, 0, 1] as Vec3), distances: [0, 0, 0, 0, 8, 0, 0, 0, 0], offsets: Array.from({ length: w * w }, () => [0, 0, 0] as Vec3), offsetNormals: [], alphas: [0, 0, 0, 0, 255, 0, 0, 0, 0], tags: [], extra: [] };
    const spot = spotOn(d, [[0, 0, 0], [0, 64, 0], [64, 64, 0], [64, 0, 0]]), top = spot(0.5, 0.5); expect(top.at[2]).toBeCloseTo(8, 3); expect(top.alpha).toBeCloseTo(1, 3); expect(spot(0, 0)).toMatchObject({ at: [0, 0, 0], alpha: 0 }); expect(spot(0.25, 0.1).normal[2]).toBeGreaterThan(0.9);
  });
  test('a list knows its models, and a broken sprite is named', () => { expect(growthModels(readGrowth(LIST))).toEqual(['models/c.mdl', 'models/a.mdl', 'models/b.mdl']); expect(() => readGrowth('d { t { a { s { sprite "1 2" } } } }')).toThrow(/sprite/); });
  test('they stand in the leaves of the map, and a missing list is said', () => {
    const m = make(); m.box([0, 0, 0], [512, 512, 16], 'GRASS'); m.ent('prop_detail', [50, 50, 40], [['model', 'models/a.mdl']]); const wall = m.ent('func_detail_blocker', [0, 0, 0]); m.box([256, 0, 16], [512, 512, 64], 'UNSEEN', wall.uid);
    const { b, report } = build(m, { growth: readGrowth(LIST) }), g = grown(b).list; expect(report.warnings).toEqual([]); expect(g.length).toBeGreaterThan(100); expect(g.every((p) => p.at[0] <= 256)).toBe(true); expect(g.map((p) => p.leaf)).toEqual(g.map((p) => p.leaf).sort((x, y) => x - y)); expect(keysOf(b, 'prop_detail')).toEqual([]);
    expect(build(m).report.warnings[0]).toMatch(/GRASS should grow XGrass, which needs a detail.vbsp/);
  });
});

describe('what else mbsp builds', () => {
  test('occluders are only their sides', () => {
    const m = make(), e = m.ent('func_occluder', undefined, [['targetname', 'hide'], ['StartActive', '1']]); m.box([200, 100, 0], [208, 300, 128], 'UNSEEN', e.uid).sides.forEach((s) => { s.material = 'TRIG'; });
    const more = { material: (n: string) => n === 'TRIG' ? { ...plain, flags: SURF.trigger | SURF.nolight } : material(n) }, { b } = build(m, more), v = new Int32Array(b.lumps[LUMP.OCCLUSION].data.slice().buffer), f = new Float32Array(v.buffer);
    expect([...v.slice(0, 4)]).toEqual([1, 0, 0, 6]); expect([...f.slice(4, 10)]).toEqual([200, 100, 0, 208, 300, 128]); expect(v[10]).toBe(1); expect(v[11]).toBe(6); expect(b.lumps[LUMP.OCCLUSION].version).toBe(2); expect(v).toHaveLength(1 + 10 + 1 + 18 + 1 + 24);
    expect(keysOf(b, 'func_occluder')[0]).toMatchObject({ occludernumber: '0', model: '', targetname: 'hide' });
  });
  test('a ladder is what the game calls one', () => { const m = make(), e = m.ent('func_ladder', undefined, [['team', '2']]); m.box([200, 100, 0], [208, 140, 128], 'UNSEEN', e.uid); const { b } = build(m), k = keysOf(b, 'func_simpleladder')[0]; expect(k).toMatchObject({ team: '0', model: '*1', 'normal.z': '1.000000' }); expect(brushes(b).some((x) => x.contents & CONTENTS.ladder)).toBe(true); });
  test('no moving shadows where a mapper says so', () => { const m = make(), s = m.box([200, 200, 0], [264, 264, 64]); m.ent('info_no_dynamic_shadow', [0, 0, 8], [['sides', String(topOf(s))]]); const { b } = build(m), ids = faceIds(b), marked = faces(b).flatMap((f, i) => f.prims & 0x8000 ? [ids[i]] : []); expect(new Set(marked)).toEqual(new Set([topOf(s)])); expect(keysOf(b, 'info_no_dynamic_shadow')).toEqual([]); });
  test('a brush of origin material sets what an entity turns around', () => {
    const m = make(), e = m.ent('func_door_rotating'); m.box([200, 200, 0], [264, 208, 64], 'WALL', e.uid); m.box([196, 200, 0], [204, 208, 64], 'PIN', e.uid); const { b, report } = build(m); expect(keysOf(b, 'func_door_rotating')[0].origin).toBe('200 204 32'); expect(report.brushes).toBe(7);
    m.box([10, 10, 0], [20, 20, 10], 'PIN'); expect(build(m).report.warnings[0]).toMatch(/marks an origin/);
  });
  test('lights that switch remember how they looked', () => {
    const m = make(); m.ent('light', [50, 50, 50], [['targetname', 'a'], ['style', '3']]); m.ent('light_dynamic', [50, 60, 50], [['targetname', 'd'], ['style', '2']]); for (let i = 0; i < 33; i++) m.ent('light', [60, 60, 50], [['targetname', `n${i}`]]);
    const { b, report } = build(m), l = keysOf(b, 'light'); expect(l[0]).toMatchObject({ style: '32', defaultstyle: '3' }); expect(keysOf(b, 'light_dynamic')[0].style).toBe('2'); expect(l.filter((k) => Number(k.style) > 63)).toEqual([]); expect(report.warnings).toEqual(['The map has 34 differently named lights. The game can only switch 32, so the other 2 stay as they are.']);
  });
  test('pictures on a shore have a list of their own', () => {
    const m = make(), s = m.box([200, 200, 0], [264, 264, 64]); m.ent('info_overlay_transition', [232, 200, 64], [], `overlaytransition { overlaydata { material WALL StartU 0 EndU 1 StartV 0 EndV 1 BasisOrigin "[232 200 64]" BasisU "[1 0 0]" BasisV "[0 -1 0]" BasisNormal "[0 0 1]" uv0 "[-8 -8 0]" uv1 "[-8 8 0]" uv2 "[8 8 0]" uv3 "[8 -8 0]" sides "${topOf(s)}" } }`);
    const { b } = build(m), x = b.lumps[50].data, v = new DataView(x.buffer, x.byteOffset, x.byteLength); expect(x).toHaveLength(1120); expect([v.getInt32(0, true), v.getUint16(6, true)]).toEqual([513, 1]); expect([0, 3, 6, 9].map((i) => v.getFloat32(1048 + (i + 2) * 4, true))).toEqual([1, 0, 0, 1]); expect(faceIds(b)[v.getInt32(8, true)]).toBe(topOf(s)); expect(keysOf(b, 'info_overlay_transition')).toEqual([]);
  });
  test('slime is a liquid seen from both sides, and clips are never seen', () => {
    const count = (mat: string | string[]) => { const m = make(); m.box([200, 200, 32], [264, 264, 64], mat); const { b } = build(m); return { faces: faces(b).length, wet: b.lumps[LUMP.LEAFWATERDATA].data.length, names: texNames(b) }; }, none = count('CLIP').faces;
    expect(count('SLIME')).toMatchObject({ faces: none + 12, wet: 12 }); expect(count(['CLIP', 'WALL']).faces).toBe(none);
  });
  test('a solid brush with sides nobody looks at does not open the map', () => { const m = make(); m.box([200, 200, 0], [264, 264, 64], ['WALL', 'SKIP']); m.box([300, 200, 0], [364, 264, 64], ['CLIP', 'SKIP']); expect(build(m).report.leak).toBeNull(); });
  test('a blend for terrain is its first texture on a brush', () => { const m = make(); m.box([200, 200, 0], [264, 264, 64], 'BLEND'); const { b, report } = build(m); expect(texNames(b)).toContain('maps/test/blend_wvt_patch'); expect(report.warnings).toEqual([]); });
  test('too much for the game is said, and what only vbsp cannot take is fine', () => {
    const m = make(); for (let i = 0; i < 1030; i++) m.box([8 + i % 32 * 15, 8 + (i >> 5) * 15, 32], [16 + i % 32 * 15, 16 + (i >> 5) * 15, 40], 'UNSEEN', m.ent('func_brush').uid); expect(overGame(writeBSP(build(m).bsp))).toEqual({ why: 'it has too many brush entities for the game, 1031 of 1024', coarser: false });
    const o = make(), s = o.box([0, 0, 0], [512, 512, 16]); for (let i = 0; i < 600; i++) o.ent('info_overlay', [50, 50, 16], [['material', 'WALL'], ['sides', String(topOf(s))]]); const f = build(o); expect(overGame(writeBSP(f.bsp))).toBeUndefined(); expect(f.b.lumps[LUMP.OVERLAYS].data).toHaveLength(600 * 352);
  }, 30000);
});

describe('what vbsp makes of a material', () => {
  const look = async (body: string, shader = 'LightmappedGeneric') => (await mbspMaterials(['x'], async (p) => p === 'materials/x.vmt' ? Buffer.from(`"${shader}"\n{\n$basetexture a\n${body}\n}`) : null)).get('x')!;
  test('one switch counts before another', async () => {
    const T = CONTENTS.translucent; const rows: [string, number, number][] = [['%compilesky 1\n%compilehint 1', 1, 0x404], ['%compileorigin 1', CONTENTS.origin, 0x480], ['%compilenochop 1', 1, 0x4000], ['%compiletrigger 1', 1, 0x440], ['%compileladder 1', 0x20000001, 0], ['%compileteam 1', 0x801, 0], ['%compileslime 1', 0x10 | T, 0x2000], ['%compilewater 1\n%compilenolight 1', 0x20 | T, 0x3008], ['%compileblocklos 1\n%compilenonsolid 1\n%compileladder 1', 0x40, 0], ['%compilenonsolid 1', 0x80, 0], ['%compileinvisible 1', 8 | T, 0x480], ['%hotsurface 1', 1, 0x20], ['%playerclip 1\n%noportal 1', 0x8010000, 0x480], ['%compileclip 1', 0x8030000, 0x480], ['$vertexalpha 1', 2 | T, 0x10]];
    for (const [body, contents, flags] of rows) { const m = await look(body); expect([body, m.contents, m.flags]).toEqual([body, contents, flags]); }
    expect(await look('$normalmap b\n%compilewater 1', 'Water')).toMatchObject({ flags: 0x3808 }); expect(await look('$localrefract 1', 'Refract')).toMatchObject({ contents: 1, flags: 0x400 }); expect(await look('%detailtype grass')).toMatchObject({ grows: 'grass' });
    const flat = (await look('$basetexture2 b\n$bumpmap c\n"GPU>=1" { $bumpmap2 d }', 'WorldVertexTransition')).flat!; expect(flat).toMatch(/LightmappedGeneric/); expect(flat).toMatch(/\$bumpmap"? /); expect(flat).not.toMatch(/basetexture2/);
  });
  test('a list inside a pack brings its models along', async () => { const r = await mbspProps(['detail.vbsp'], async (p) => p === 'detail.vbsp' ? Buffer.from(LIST) : null); expect(r.get('detail.vbsp')!.list).toBe(LIST); });
});

test('what an instance is given, as vbsp counts it', () => {
  const inner = { objects: [{ ...newEntity([['classname', 'info_target'], ['a', '$a'], ['b', '$b'], ['c', '$c'], ['d', '$d'], ['x', 'x$a-y']]), uid: 1, id: 1 }, { ...newEntity([['classname', 'func_instance_parms'], ['parm1', '$a string media/entry.bik'], ['parm2', '$b integer 7'], ['parm3', '$c string']]), uid: 2, id: 2 }] as Obj[], meta: blankMeta() };
  const run = (...r: string[]) => { const e = { ...newEntity([['classname', 'func_instance'], ['file', 'f'], ...r.map((v, i): [string, string] => [`replace0${i + 1}`, v])]), uid: 9, id: 9 }, k = new Map((flatten({ objects: [e], meta: blankMeta() }, () => inner, null).data.objects[0] as Entity).keys); return ['a', 'b', 'c', 'd', 'x'].map((n) => k.get(n)); };
  expect(run('$a ???', '$b ???', '$c ???', '$d ???')).toEqual(['media/entry.bik', '7', '???', '???', 'xmedia/entry.bik-y']); expect(run('$a', '$b 1', '$b 2')).toEqual(['media/entry.bik', '2', '$c', '$d', 'xmedia/entry.bik-y']);
});
