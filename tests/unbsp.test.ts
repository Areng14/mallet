import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { writeBSP } from '../src/core/bsp';
import { newEntity } from '../src/core/doc';
import type { Vec3 } from '../src/core/math';
import { mbsp, type MbspMaterial } from '../src/core/mbsp';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { geoOf, volume } from '../src/core/solid';
import { type Opened, openBSP, plainNames } from '../src/core/unbsp';
import { blankMeta, readVMF, writeVMF } from '../src/core/vmf';

const ESC = '\x1b';

// A compiled room, opened again.
const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, plain: MbspMaterial = { contents: 1, flags: 0, width: 512, height: 512, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' };
function room() {
  const objects: Obj[] = []; let n = 10;
  const box = (min: Vec3, max: Vec3, mat = 'WALL', parent = WORLD): Solid => { const s = { ...buildShape('box', { min, max }, O, mat)[0], uid: n, id: n++, parent }; objects.push(s); return s; };
  const ent = (cls: string, at?: Vec3, more: [string, string][] = []): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : []), ...more]), uid: n, id: n++ }; objects.push(e); return e; };
  for (let i = 0; i < 3; i++) for (const s of [0, 1]) { const lo: Vec3 = [-16, -16, -16], hi: Vec3 = [528, 528, 272], far = [512, 512, 256]; if (s) lo[i] = far[i]; else hi[i] = 0; box(lo, hi); }
  ent('info_player_start', [100, 100, 8]); return { box, ent, objects };
}
const reopened = (objects: Obj[]) => openBSP(writeBSP(mbsp({ objects, meta: blankMeta() }, { material: () => plain, name: 'Test', prop: () => undefined }).bsp));
const entsOf = (o: Opened) => o.data.objects.filter((x): x is Entity => x.kind === 'entity'), solidsOf = (o: Opened, parent = WORLD) => o.data.objects.filter((x): x is Solid => x.kind === 'solid' && x.parent === parent);

describe('opening compiled maps', () => {
  test('brushes, their texture and detail come back', () => {
    const m = room(), crate = m.box([64, 64, 0], [128, 160, 48]), side = crate.sides.find((_, i) => geoOf(crate).planes[i].n[2] > 0.9)!; Object.assign(side, { material: 'TOP', lightmap: 4, u: { axis: [0, 1, 0], shift: 24, scale: 0.5 }, v: { axis: [1, 0, 0], shift: -8, scale: 0.125 } });
    const d = m.ent('func_detail'); m.box([300, 300, 0], [332, 332, 32], 'WALL', d.uid); m.box([332, 300, 0], [364, 332, 32], 'WALL', d.uid);
    const o = reopened(m.objects); expect(o.lost).toEqual([]); expect(solidsOf(o)).toHaveLength(7);
    const c = solidsOf(o).find((s) => geoOf(s).box.max[2] === 48)!; expect(geoOf(c).box).toEqual({ min: [64, 64, 0], max: [128, 160, 48] });
    expect(c.sides.find((_, i) => geoOf(c).planes[i].n[2] > 0.9)).toMatchObject({ material: 'TOP', lightmap: 4, u: { axis: [0, 1, 0], shift: 24, scale: 0.5 }, v: { axis: [1, 0, 0], shift: -8, scale: 0.125 } });
    const e = entsOf(o).filter((x) => classOf(x) === 'func_detail'); expect(e).toHaveLength(1); expect(solidsOf(o, e[0].uid)).toHaveLength(2);
  });
  test('brush entities stand where they stood, with their outputs', () => {
    const m = room(), e = m.ent('func_door', [200, 200, 64], [['targetname', 'gate']]); e.outputs = [{ name: 'OnOpen', target: 'a', input: 'Trigger', param: 'x', delay: '0.5', times: '-1', sep: ESC }]; const s = m.box([180, 190, 0], [220, 210, 128], 'WALL', e.uid);
    const o = reopened(m.objects), d = entsOf(o).find((x) => classOf(x) === 'func_door')!; expect(keyOf(d, 'targetname')).toBe('gate'); expect(keyOf(d, 'model')).toBeUndefined(); expect(d.outputs).toEqual(e.outputs);
    const b = solidsOf(o, d.uid); expect(b).toHaveLength(1); expect(geoOf(b[0]).box).toEqual(geoOf(s).box); expect(b[0].sides.map((x) => ((x.u.shift % 512) + 512) % 512).sort()).toEqual(s.sides.map((x) => ((x.u.shift % 512) + 512) % 512).sort());
  });
  test('a map whose author said no stays closed', () => { const m = room(), meta = blankMeta(); meta.world.push(['no_decomp', '1']); const r = mbsp({ objects: m.objects, meta }, { material: () => plain, name: 'Test', prop: () => undefined }); expect(() => openBSP(writeBSP(r.bsp))).toThrow(/author/); });
  test('materials get their own name back', () => {
    const f = (name: string, text: string) => ({ name, method: 0, crc: 0, size: text.length, data: new TextEncoder().encode(text) }), n = plainNames([f('materials/maps/test/tile/wall_1_-2_3.vmt', 'patch { include "materials/tile/wall.vmt" }')]);
    expect(n('maps/test/tile/wall_1_-2_3')).toBe('tile/wall'); expect(n('MAPS/test/metal/floor_10_20_-30')).toBe('metal/floor'); expect(n('maps/test/water/goo_depth_64')).toBe('water/goo'); expect(n('tile/wall_1_2_3')).toBe('tile/wall_1_2_3');
  });
});

const P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2', V = P2 + '/portal2/maps';
const list = existsSync(V) ? readdirSync(V).filter((f) => /^(sp_a|mp_coop|e1912).*\.bsp$/.test(f)) : [];
for (const f of list.filter((_, i) => i % 24 === 0)) test(f, () => {
  const o = openBSP(readFileSync(path.join(V, f))), text = writeVMF(o.data), back = readVMF(text);
  const solids = o.data.objects.filter((x): x is Solid => x.kind === 'solid');
  expect(back.objects.length).toBe(o.data.objects.length); expect(back.repairs ?? []).toEqual([]); expect(solids.every((s) => geoOf(s).valid && volume(s) > 0)).toBe(true);
}, 60000);
