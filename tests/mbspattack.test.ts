import { describe, expect, test } from 'vitest';
import { models, brushes, entities, faces, LUMP, leafs, nodes, planes, readBSP, texdatas, texinfos, texNames, writeBSP } from '../src/core/bsp';
import { newEntity } from '../src/core/doc';
import { readCompiled } from '../src/core/flood';
import { flatten } from '../src/core/instances';
import type { Vec3 } from '../src/core/math';
import { CONTENTS, type MbspMaterial, mbsp, SURF } from '../src/core/mbsp';
import { type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { blankMeta, type MapData } from '../src/core/vmf';

// Maps that once came out wrong, or not at all. What is expected is what vbsp makes of the same map, unless it says otherwise.
const plain: MbspMaterial = { contents: 1, flags: 0, width: 512, height: 512, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' };
const MATS: Record<string, Partial<MbspMaterial>> = { WALL: {}, OTHER: {}, SKIP: { contents: 0, flags: SURF.nodraw | SURF.skip | SURF.nolight }, GLASS: { contents: CONTENTS.window }, CLIP: { contents: CONTENTS.playerclip | CONTENTS.detail, flags: SURF.nodraw | SURF.nolight }, GRATE: { contents: CONTENTS.grate }, GOO: { contents: CONTENTS.water, flags: SURF.warp, bottom: 'UNDER' }, UNDER: { contents: CONTENTS.water, flags: SURF.warp }, DOOR: { contents: CONTENTS.areaportal, flags: SURF.nodraw } };
const material = (n: string) => MATS[n] ? { ...plain, ...MATS[n] } : undefined;
function make() {
  const objects: Obj[] = []; let n = 10; const meta = blankMeta();
  const shape = (kind: string, a: Vec3, b: Vec3, mat: string, parent: number, sides = 8): Solid => { const s = { ...buildShape(kind as 'box', { min: a, max: b }, { sides, wall: 16, arc: 180, steps: 8, facing: 0 }, mat)[0], uid: n, id: n++, parent }; objects.push(s); return s; };
  const box = (a: Vec3, b: Vec3, mat = 'WALL', parent = WORLD) => shape('box', a, b, mat, parent);
  const ent = (cls: string, at?: Vec3, more: [string, string][] = []): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : []), ...more]), uid: n, id: n++ }; objects.push(e); return e; };
  const room = (a: Vec3, b: Vec3) => { for (let i = 0; i < 3; i++) for (const s of [0, 1]) { const lo = a.map((x) => x - 16) as Vec3, hi = b.map((x) => x + 16) as Vec3; if (s) lo[i] = b[i]; else hi[i] = a[i]; box(lo, hi); } };
  return { shape, box, ent, room, objects, data: (): MapData => ({ objects, meta }) };
}
const hall = (to: Vec3 = [512, 512, 256]) => { const m = make(); m.room([0, 0, 0], to); m.ent('info_player_start', [32, 32, 8]); return m; };
const build = (m: ReturnType<typeof make>, more = {}) => { const r = mbsp(m.data(), { material, name: 'Test', ...more }); return { ...r, b: readBSP(writeBSP(r.bsp)) }; };
type B = ReturnType<typeof readBSP>;
const leafAt = (b: B, p: Vec3) => { const N = nodes(b), P = planes(b); let n = 0; while (n >= 0) { const q = P[N[n].planenum]; n = N[n].children[q.normal[0] * p[0] + q.normal[1] * p[1] + q.normal[2] * p[2] >= q.dist ? 0 : 1]; } return leafs(b)[-n - 1]; };
const materialsOf = (b: B) => { const t = texinfos(b), d = texdatas(b), names = texNames(b); return faces(b).map((f) => names[d[t[f.texinfo].texdata].name].toUpperCase()); };
const areaOf = (b: B, mat: string) => { const m = materialsOf(b); return faces(b).reduce((a, f, i) => a + (m[i] === mat ? f.area : 0), 0); };
const worldKey = (b: B, k: string) => entities(b)[0].find((x) => x.key === k)?.value;

describe('mbsp with odd maps', () => {
  test('a map without anything in the world comes to an end', () => {
    const m = make(); m.ent('info_player_start', [32, 32, 8]); expect(build(m).report).toMatchObject({ brushes: 0, leak: { from: 'info_player_start' } });
    const e = m.ent('func_brush', [100, 100, 50]); m.box([80, 80, 30], [120, 120, 70], 'WALL', e.uid); expect(build(m).report.brushes).toBe(1);
  });
  test('a side given twice, or one that cuts nothing, does not cost the brush', () => {
    for (const spare of ['twice', 'far'] as const) {
      const m = hall(), s = m.box([200, 200, 0], [264, 264, 64]), x = s.sides[0];
      (s as { sides: Solid['sides'] }).sides = [...s.sides, { ...x, id: 999, plane: spare === 'twice' ? x.plane : buildShape('box', { min: [-900, -900, -900], max: [900, 900, 900] }, { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, 'WALL')[0].sides[0].plane }];
      const { b, report } = build(m); expect(report).toMatchObject({ brushes: 7, warnings: [] }); expect(leafAt(b, [230, 230, 30]).contents & 1).toBe(1);
    }
  });
  test('a lightmap scale of 0 or below never reaches the file', () => {
    for (const [scale, per] of [[0, 1 / 16], [-16, 1], [0.4, 1 / 16], [8.7, 1 / 8]]) {
      const m = hall([64, 64, 64]); for (const o of m.objects) if (o.kind === 'solid') for (const x of o.sides) x.lightmap = scale;
      const { b } = build(m); for (const t of texinfos(b)) { expect(t.light.every(Number.isFinite)).toBe(true); expect(Math.max(...t.light.slice(0, 3).map(Math.abs))).toBeCloseTo(per, 5); }
    }
  });
  test('what only holds brushes of the world does not start a leak', () => {
    for (const cls of ['func_detail', 'func_viscluster']) { const m = hall(), e = m.ent(cls, [900, 100, 50]); m.box([100, 100, 10], [140, 140, 14], 'WALL', e.uid); expect(build(m).report.leak).toBeNull(); }
    const m = hall(); m.ent('info_target', [900, 100, 50]); expect(build(m).report.leak?.from).toBe('info_target');
  });
  test('the world says its version and whole numbers for its size, without the small copy for the sky', () => {
    const m = hall([512, 512, 255.75]); m.room([2000, 0, 0], [2100, 100, 100]); m.ent('sky_camera', [2050, 50, 50]);
    const { b, report } = build(m, { revision: 7 }); expect(report.leak).toBeNull(); expect(worldKey(b, 'mapversion')).toBe('7'); expect(worldKey(b, 'world_maxs')).toBe('512 512 255');
  });
  test('doors between areas are in no leaf', () => {
    const m = hall([1024, 512, 256]); m.box([504, 0, 0], [520, 200, 256]); m.box([504, 300, 0], [520, 512, 256]); m.box([504, 200, 128], [520, 300, 256]);
    const e = m.ent('func_areaportal'); m.box([508, 200, 0], [516, 300, 128], 'DOOR', e.uid); const { b } = build(m), list = new Uint16Array(b.lumps[LUMP.LEAFBRUSHES].data.slice().buffer), B = brushes(b);
    expect(B.some((x) => x.contents & CONTENTS.areaportal)).toBe(true); expect([...list].some((i) => B[i].contents & CONTENTS.areaportal)).toBe(false);
  });
  test('water in a detail is no pool', () => {
    const m = hall(), e = m.ent('func_detail'); m.box([200, 200, 0], [300, 300, 40], 'GOO', e.uid); const { b } = build(m); expect(b.lumps[LUMP.LEAFWATERDATA].data).toHaveLength(0); expect(materialsOf(b)).not.toContain('UNDER');
    const w = hall(); w.box([200, 200, 0], [300, 300, 40], 'GOO'); expect(build(w).b.lumps[LUMP.LEAFWATERDATA].data).toHaveLength(12);
  });
  test('a brush that starts with a skip side is no detail and shows nothing', () => {
    const m = hall(), e = m.ent('func_detail'), s = m.box([200, 200, 100], [264, 264, 164], 'OTHER', e.uid); s.sides[0].material = 'SKIP';
    const { b } = build(m); expect(brushes(b)[6].contents).toBe(0); expect(materialsOf(b)).not.toContain('OTHER');
  });
  test('of two that share a surface, the one that would fall into more pieces is left whole', () => {
    // A strip that crosses into a wide block: the strip loses one end, the block would lose a notch.
    const face = (first: 'strip' | 'block', inside: boolean) => { const m = hall(), e = inside ? m.ent('func_brush', [100, 100, 100]).uid : WORLD, strip = () => m.box([130, 120, 100], [190, 140, 130], 'OTHER', e), block = () => m.box([100, 100, 100], [160, 160, 130], 'WALL', e); if (first === 'strip') { strip(); block(); } else { block(); strip(); } return areaOf(build(m).b, 'OTHER'); };
    const alone = 2 * 30 * 20 + 2 * 30 * 30 + 20 * 30; for (const inside of [false, true]) for (const first of ['strip', 'block'] as const) expect(face(first, inside)).toBeCloseTo(alone, 0);
  });
  test('glass shows before a grate in the same place', () => {
    for (const order of [['GLASS', 'GRATE'], ['GRATE', 'GLASS']]) { const m = hall(); m.box([200, 200, 100], [264, 264, 164], order[0]); m.box([200, 200, 100], [264, 264, 164], order[1]); const { b } = build(m); expect(areaOf(b, 'GLASS')).toBeCloseTo(6 * 64 * 64, 0); expect(areaOf(b, 'GRATE')).toBe(0); }
  });
  test('a round end with many corners is drawn in parts of at most 32', () => {
    const m = hall(); m.shape('cylinder', [56, 56, 0], [456, 456, 60], 'OTHER', WORLD, 48); const { b } = build(m);
    expect(Math.max(...faces(b).map((f) => f.numedges))).toBeLessThanOrEqual(32); const top = areaOf(b, 'OTHER'), r = 200; expect(top).toBeGreaterThan(48 / 2 * r * r * Math.sin(2 * Math.PI / 48) * 0.99);
  });
  test('each part of a wide floor is only listed where it is', () => {
    const m = hall([4096, 4096, 256]); for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) m.box([x * 500 + 100, y * 500 + 100, 0], [x * 500 + 164, y * 500 + 164, 200]);
    const { b } = build(m); expect(leafs(b).reduce((a, l) => a + l.numfaces, 0)).toBeLessThan(5 * faces(b).length);
  });
  test('of a key that is given twice the last value counts', () => {
    const d = readCompiled('world\n{\n"id" "1"\n"classname" "worldspawn"\n}\nentity\n{\n"id" "2"\n"classname" "info_target"\n"targetname" "a"\n"TargetName" "b"\n}\n'), e = d.objects.find((o) => o.kind === 'entity') as Entity;
    expect(e.keys.filter(([k]) => k.toLowerCase() === 'targetname').map(([, v]) => v)).toEqual(['b']);
  });
  test('instances without a name are numbered by their place among all', () => {
    const inner = make(); inner.ent('info_target', [0, 0, 0], [['targetname', 't']]); const m = make();
    m.ent('func_instance', [0, 0, 0], [['file', 'a'], ['targetname', 'x']]); m.ent('func_instance', [64, 0, 0], [['file', 'a']]); m.ent('func_instance', [128, 0, 0], [['file', 'a']]);
    const names = flatten(m.data(), () => inner.data(), null).data.objects.flatMap((o) => o.kind === 'entity' ? o.keys.filter(([k]) => k === 'targetname').map(([, v]) => v) : []); expect(names).toEqual(['x-t', 'InstanceAuto2-t', 'InstanceAuto3-t']);
  });
  test('every brush entity starts at a node, also one made only of clips or of nothing solid', () => {
    const m = hall(); for (const [i, mat] of ['CLIP', 'WALL', 'SKIP'].entries()) { const e = m.ent('func_brush', [100 + i * 100, 200, 50]); m.box([90 + i * 100, 190, 40], [110 + i * 100, 210, 60], mat, e.uid); }
    const { b } = build(m); expect(models(b).length).toBeGreaterThan(2); for (const x of models(b)) { expect(x.headnode).toBeGreaterThanOrEqual(0); expect(x.headnode).toBeLessThan(nodes(b).length); }
  });
});
