import { describe, expect, test } from 'vitest';
import { brushes, entities, faces, LUMP, leafs, models, nodes, planes, readBSP, readPak, texNames, writeBSP } from '../src/core/bsp';
import { newEntity } from '../src/core/doc';
import { flatten } from '../src/core/instances';
import { CONTENTS, type MbspMaterial, type MbspProp, mbsp, SURF, unfit } from '../src/core/mbsp';
import { type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import type { Vec3 } from '../src/core/math';
import { buildShape } from '../src/core/shapes';
import { blankMeta, type MapData } from '../src/core/vmf';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 };
const plain: MbspMaterial = { contents: 1, flags: 0, width: 512, height: 512, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' };
const MATS: Record<string, Partial<MbspMaterial>> = { WALL: {}, SHINY: { mirror: [{ name: 'shiny', text: 'x' }] }, LAYER: { mirror: [{ name: 'layer', text: 'patch { include "materials/shiny.vmt" insert { $a 1 } }' }, { name: 'shiny', text: 'x' }] }, HINT: { contents: 0, flags: SURF.nodraw | SURF.hint | SURF.nolight }, SKIP: { contents: 0, flags: SURF.nodraw | SURF.skip | SURF.nolight }, GOO: { contents: CONTENTS.water | CONTENTS.translucent, flags: SURF.warp | SURF.bump | SURF.noshadows | SURF.nopaint }, GATE: { contents: CONTENTS.areaportal, flags: SURF.nodraw | SURF.nolight } };
const material = (n: string) => MATS[n] ? { ...plain, ...MATS[n] } : undefined;
function make() {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3, mat: string | ((n: Vec3) => string) = 'WALL', parent = WORLD): Solid => { const s = { ...buildShape('box', { min: a, max: b }, O, 'WALL')[0], uid: n, id: n++, parent }; objects.push(s); if (typeof mat === 'string') for (const x of s.sides) x.material = mat; return s; };
  const ent = (cls: string, at?: Vec3, more: [string, string][] = []): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : []), ...more]), uid: n, id: n++ }; objects.push(e); return e; };
  const room = (a: Vec3, b: Vec3, open = false) => { for (let i = 0; i < 3; i++) for (const s of [0, 1]) { if (open && i === 2 && s) continue; const lo = a.map((x) => x - 16) as Vec3, hi = b.map((x) => x + 16) as Vec3; if (s) lo[i] = b[i]; else hi[i] = a[i]; box(lo, hi); } };
  return { box, ent, room, data: (): MapData => ({ objects, meta: blankMeta() }) };
}
const CRATE: MbspProp = { hulls: [[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? 8 : -8, i & 2 ? 8 : -8, i & 4 ? 16 : 0] as Vec3)], fixed: true };
const hall = (open = false) => { const m = make(); m.room([0, 0, 0], [512, 512, 256], open); m.ent('info_player_start', [100, 100, 8]); return m; };
const build = (m: ReturnType<typeof make>) => { const r = mbsp(m.data(), { material, name: 'Test', prop: () => CRATE }); return { ...r, b: readBSP(writeBSP(r.bsp)) }; };
/** What the tree says about a point: its leaf. */
const leafAt = (b: ReturnType<typeof readBSP>, p: Vec3, from = 0) => { const N = nodes(b), P = planes(b); let n = from; while (n >= 0) { const q = P[N[n].planenum]; n = N[n].children[q.normal[0] * p[0] + q.normal[1] * p[1] + q.normal[2] * p[2] >= q.dist ? 0 : 1]; } return leafs(b)[-n - 1]; };

describe('mbsp', () => {
  test('a room has an inside, walls and nothing outside', () => {
    const { b, report, prt } = build(hall());
    expect(report).toMatchObject({ brushes: 6, faces: 6, clusters: 1, leak: null, warnings: [] });
    expect(leafAt(b, [200, 200, 100])).toMatchObject({ contents: 0, cluster: 0 }); expect(leafAt(b, [-8, 200, 100]).contents & 1).toBe(1); expect(leafAt(b, [900, 0, 0]).cluster).toBe(-1);
    expect(brushes(b)).toHaveLength(6); expect(b.version).toBe(21); expect(prt.split('\n').slice(0, 3)).toEqual(['PRT1', '1', '0']);
    expect(faces(b).reduce((a, f) => a + f.area, 0)).toBeCloseTo(2 * 512 * 512 + 4 * 512 * 256, 0);
  });
  test('an open room leaks, with the way out', () => {
    const { report } = build(hall(true)); expect(report.leak?.from).toBe('info_player_start'); expect(report.leak!.path[0]).toEqual([100, 100, 8]); expect(report.leak!.path.length).toBeGreaterThan(1);
  });
  test('a cubemap outside the map is not a leak', () => { const m = hall(); m.ent('env_cubemap', [-300, 0, 0]); expect(build(m).report.leak).toBeNull(); });
  test('detail does not divide the space, structure does', () => {
    const a = hall(), d = a.ent('func_detail'); a.box([200, 0, 0], [216, 400, 256], 'WALL', d.uid); expect(build(a).report.clusters).toBe(1);
    const c = hall(); c.box([200, 0, 0], [216, 400, 256]); expect(build(c).report.clusters).toBeGreaterThan(1);
  });
  test('a hint cuts once, and its skip sides do not', () => {
    const m = hall(), h = m.box([256, 0, 0], [264, 512, 256], 'SKIP'); h.sides.find((s) => s.plane.every((p) => p[0] === 256))!.material = 'HINT';
    expect(build(m).report).toMatchObject({ clusters: 2, portals: 1, faces: 6 });
  });
  test('entity brushes become a model around their origin', () => {
    const m = hall(), e = m.ent('func_brush', [300, 300, 64]); m.box([284, 284, 48], [316, 316, 80], 'WALL', e.uid);
    const { b } = build(m), M = models(b); expect(M).toHaveLength(2); expect(M[1].mins.every((x: number) => x <= -16 && x > -20)).toBe(true);
    expect(entities(b).some((k) => k.some((x) => x.key === 'model' && x.value === '*1'))).toBe(true); expect(leafAt(b, [0, 0, 0], M[1].headnode).contents & 1).toBe(1);
    expect(b.lumps[LUMP.PHYSCOLLIDE].data.length).toBeGreaterThan(1000);
  });
  test('shiny sides take the nearest cubemap in front of them, and layered materials keep their layers', () => {
    const m = hall(); m.box([200, 200, 0], [264, 264, 64], 'SHINY'); m.box([400, 200, 0], [420, 264, 64], 'LAYER'); m.ent('env_cubemap', [100, 230, 64]); m.ent('env_cubemap', [480.7, 230, 64], [['cubemapsize', '7']]);
    const { b } = build(m), names = texNames(b), pak = new Map(readPak(b).map((f) => [f.name, new TextDecoder().decode(f.data)]));
    expect(names).toEqual(expect.arrayContaining(['maps/test/shiny_100_230_64', 'maps/test/shiny_480_230_64']));
    expect(pak.get('materials/maps/test/shiny_100_230_64.vmt')).toContain('maps/test/c100_230_64'); expect(pak.get('materials/maps/test/layer_480_230_64.vmt')).toContain('materials/maps/test/shiny_480_230_64.vmt');
    for (const n of ['cubemapdefault', 'c100_230_64']) for (const e of ['.vtf', '.hdr.vtf']) expect(pak.has(`materials/maps/test/${n}${e}`)).toBe(true);
    expect([...new Int32Array(b.lumps[LUMP.CUBEMAPS].data.slice().buffer)]).toEqual([100, 230, 64, 0, 480, 230, 64, 7]); expect(entities(b).some((k) => k.some((x) => x.value === 'env_cubemap'))).toBe(false);
  });
  test('a map it cannot build yet is named', () => {
    expect(unfit(hall().data(), material)).toBeUndefined();
    const water = hall(); water.box([0, 0, 0], [512, 512, 32], 'GOO'); expect(unfit(water.data(), material)).toBeUndefined();
    const loop = hall(); loop.ent('func_instance'); expect(unfit(loop.data(), material)).toMatch(/instance/);
  });
  test('water has a surface, an underside and a depth', () => {
    const m = hall(); m.box([0, 0, 0], [512, 512, 32], 'GOO'); const { b } = build(m);
    expect(leafAt(b, [200, 200, 16]).contents & CONTENTS.water).toBeTruthy(); expect(leafAt(b, [200, 200, 100]).contents).toBe(0);
    const w = b.lumps[LUMP.LEAFWATERDATA].data, v = new DataView(w.buffer, w.byteOffset); expect([v.getFloat32(0, true), v.getFloat32(4, true)]).toEqual([32, 0]);
    expect(entities(b).some((k) => k.some((x) => x.value === 'water_lod_control'))).toBe(true);
  });
  test('an areaportal parts two areas, and one with a way around it does nothing', () => {
    const two = (gap: boolean) => { const m = hall(); m.box([250, 0, 0], [258, 200, 256]); m.box([250, 264, 0], [258, 512, gap ? 200 : 256]); m.box([250, 200, 128], [258, 264, 256]); const e = m.ent('func_areaportal', undefined, [['targetname', 'gate']]); m.box([250, 200, 0], [258, 264, 128], 'GATE', e.uid); m.ent('info_target', [400, 100, 8]); return build(m); };
    const shut = two(false), open = two(true); expect(shut.report.warnings).toEqual([]); expect(shut.b.lumps[LUMP.AREAS].data.length / 8).toBe(3); expect(shut.b.lumps[LUMP.AREAPORTALS].data.length / 12).toBe(3);
    expect(shut.report.leak).toBeNull(); expect(open.report.warnings).toHaveLength(1);
  });
  test('static props are kept with their leaves, and those outside are left out', () => {
    const m = hall(); m.ent('prop_static', [200, 200, 0], [['model', 'models/crate.mdl'], ['solid', '6'], ['angles', '0 45 0']]); m.ent('prop_static', [900, 0, 0], [['model', 'models/crate.mdl']]);
    const { b, report } = build(m), g = b.lumps[LUMP.GAME].data, t = new TextDecoder('latin1').decode(g); expect(t).toContain('models/crate.mdl');
    expect(report.leak).toBeNull(); expect(report.warnings).toHaveLength(1); expect(report.warnings[0]).toMatch(/900 0 0 is outside/); expect(entities(b).some((k) => k.some((x) => x.value === 'prop_static'))).toBe(false);
  });
  test('an overlay goes on the faces it lists', () => {
    const m = hall(), s = m.box([100, 100, 0], [200, 200, 16]), top = s.sides.find((x) => x.plane.every((p) => p[2] === 16))!; top.id = 4242;
    m.ent('info_overlay', [150, 150, 16], [['material', 'WALL'], ['sides', '4242'], ['BasisOrigin', '150 150 16'], ['BasisU', '1 0 0'], ['BasisV', '0 1 0'], ['BasisNormal', '0 0 1'], ['StartU', '0'], ['EndU', '1'], ['StartV', '0'], ['EndV', '1'], ['uv0', '-16 -16 0'], ['uv1', '-16 16 0'], ['uv2', '16 16 0'], ['uv3', '16 -16 0']]);
    const { b } = build(m), d = b.lumps[LUMP.OVERLAYS].data, v = new DataView(d.buffer, d.byteOffset); expect(d.length).toBe(352); expect(v.getUint16(6, true) & 0x3fff).toBe(1);
    const f = faces(b)[v.getInt32(8, true)]; expect(planes(b)[f.planenum]).toMatchObject({ normal: [0, 0, 1], dist: 16 });
  });
  test('instances are placed, turned, named and filled in', () => {
    const inner = make(); inner.box([-8, -8, 0], [8, 24, 16]); inner.ent('info_target', [32, 0, 0], [['targetname', 'spot'], ['angles', '0 0 0'], ['message', '$say']]); inner.ent('info_target', [0, 0, 0], [['targetname', '@all']]);
    const m = hall(); m.ent('func_instance', [200, 200, 0], [['targetname', 'a'], ['angles', '0 90 0'], ['file', 'x.vmf'], ['replace01', '$say hello']]); m.ent('func_instance', [300, 100, 0], [['file', 'gone.vmf']]);
    const r = flatten(m.data(), (f) => f === 'x.vmf' ? inner.data() : undefined, null), at = r.data.objects.filter((o): o is Entity => o.kind === 'entity').map((e) => Object.fromEntries(e.keys));
    expect(r.missing).toEqual(['gone.vmf']); expect(at.some((e) => e.classname === 'func_instance')).toBe(false); expect(at.some((e) => e.targetname === '@all')).toBe(true);
    expect(at.find((e) => e.targetname === 'a-spot')).toMatchObject({ origin: '200 232 0', angles: '0 90 0', message: 'hello' });
    const s = r.data.objects.filter((o): o is Solid => o.kind === 'solid').at(-1)!, xs = s.sides.flatMap((x) => x.plane); expect([0, 1, 2].map((i) => [Math.min(...xs.map((p) => p[i])), Math.max(...xs.map((p) => p[i]))])).toEqual([[176, 208], [192, 208], [0, 16]]);
    expect(new Set(r.data.objects.map((o) => o.uid)).size).toBe(r.data.objects.length);
  });
  test('slopes that are nearly the same keep their own planes, and equal ones share', () => {
    const m = hall(), all = m.data().objects, ramp = (y: number, t: number) => { const b = m.box([128, y, 0], [256, y + 64, 64]), up = (p: Vec3): Vec3 => [p[0], p[1], 64 + (p[0] - 128) * t]; all[all.indexOf(b)] = { ...b, sides: b.sides.map((x) => x.plane.every((p) => p[2] === 64) ? { ...x, plane: x.plane.map(up) as [Vec3, Vec3, Vec3] } : x) }; };
    ramp(64, 0.1); ramp(192, 0.1 + 1.35e-5); ramp(320, 0.1);
    expect(new Set(planes(build(m).b).map((p) => p.normal[0]).filter((x) => x < -0.09 && x > -0.11)).size).toBe(2);
  });
  test('a missing material is a warning', () => { const m = hall(); m.box([200, 200, 0], [264, 264, 64], 'NOPE'); expect(build(m).report.warnings).toEqual(['The material NOPE was not found.']); });
});
