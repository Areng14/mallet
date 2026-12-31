import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { type Crew, materialKind, optimize, readCompiled } from '../src/core/optimize';
import { trace } from '../src/core/trace';
import { newEntity } from '../src/core/doc';
import { buildShape } from '../src/core/shapes';
import { geoOf } from '../src/core/solid';
import { blankMeta, type MapData, readVMF, writeVMF } from '../src/core/vmf';
import { classOf, type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import type { Vec3 } from '../src/core/math';
import { readVMT } from '../src/core/vmt';
import { maps, read } from './util';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, BRICK = 'BRICK/A';
/** A small map maker: ids count up from 10 in the order things are added. */
function make() {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3, mat = BRICK, parent = WORLD): Solid => { const s = { ...buildShape('box', { min: a, max: b }, O, mat)[0], uid: n, id: n++, parent }; objects.push(s); return s; };
  const ent = (cls: string, at?: Vec3): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : [])]), uid: n, id: n++ }; objects.push(e); return e; };
  /** Six walls, 16 thick, around the inside given. Leaves out the faces listed as axis and side, such as '0+'. */
  const room = (a: Vec3, b: Vec3, skip: string[] = []) => { for (let i = 0; i < 3; i++) for (const s of ['-', '+']) {
    if (skip.includes(i + s)) continue;
    const lo = a.map((x) => x - 16) as Vec3, hi = b.map((x) => x + 16) as Vec3;
    if (s === '-') hi[i] = a[i]; else lo[i] = b[i];
    box(lo, hi);
  } };
  return { objects, box, ent, room, data: (): MapData => ({ objects, meta: blankMeta() }) };
}
/** One room 1024 wide with a player in it. */
const hall = () => { const m = make(); m.room([0, 0, 0], [1024, 1024, 256]); m.ent('info_player_start', [100, 100, 8]); return m; };

describe('what moves', () => {
  test('pillars and trim move, walls stay, and the input is untouched', () => {
    const m = hall(), pillar = m.box([500, 500, 0], [508, 508, 256]), trim = m.box([0, 0, 0], [1024, 8, 8]);
    const data = m.data(), before = writeVMF(data), { data: out, report } = optimize(data);
    expect(report.moved).toEqual([pillar.id, trim.id]);
    expect(report.kept).toEqual({ 'seals the map': 6 });
    expect(writeVMF(data)).toBe(before);
    const e = out.objects.filter((o): o is Entity => o.kind === 'entity' && classOf(o) === 'func_detail');
    expect(e).toHaveLength(1);
    expect(out.objects.filter((o) => o.kind === 'solid' && o.parent === e[0].uid).map((o) => o.id)).toEqual([pillar.id, trim.id]);
    expect(new Set(out.objects.map((o) => o.id)).size).toBe(out.objects.length);
    expect(new Set(out.objects.map((o) => o.uid)).size).toBe(out.objects.length);
    expect(readVMF(writeVMF(out)).objects).toHaveLength(out.objects.length);
  });
  test('a dividing wall stays, whole or in small pieces', () => {
    const one = hall(); one.ent('light', [900, 900, 64]);
    const wall = one.box([504, 0, 0], [520, 896, 256]);
    expect(optimize(one.data()).report.moved).not.toContain(wall.id);
    const many = hall(); many.ent('light', [900, 900, 64]);
    const bits: Solid[] = []; for (let y = 0; y < 896; y += 64) for (let z = 0; z < 256; z += 64) bits.push(many.box([504, y, z], [520, y + 64, z + 64]));
    const { report } = optimize(many.data());
    // Every one of them looks harmless alone. A few at the open end may go.
    expect(report.moved.filter((id) => bits.some((b) => b.id === id)).length).toBeLessThan(bits.length * 0.15);
  });
  test('two layers: one of them has to stay', () => {
    const m = hall(), a = m.box([500, 0, 0], [516, 896, 256]), b = m.box([516, 0, 0], [532, 896, 256]);
    const { moved } = optimize(m.data()).report;
    expect(moved.includes(a.id) && moved.includes(b.id)).toBe(false);
  });
  test('keep, displacements, tools, glass, water and brush entities are respected', () => {
    const P: [Vec3, Vec3] = [[500, 500, 0], [532, 532, 200]];
    const asked = hall(), p = asked.box(...P);
    expect(optimize(asked.data(), { keep: new Set([p.id]) }).report).toMatchObject({ moved: [], kept: { asked: 1 } });
    for (const mat of ['TOOLS/TOOLSPLAYERCLIP', 'TOOLS/TOOLSHINT', 'TOOLS/TOOLSSKYBOX', 'TOOLS\\TOOLSINVISIBLELADDER', 'glass/glasswindow01', 'nature/water_canals']) {
      const m = hall(); m.box(...P, mat); expect(optimize(m.data()).report.moved, mat).toEqual([]);
    }
    const seen = hall(); seen.box(...P, 'my/odd'); expect(optimize(seen.data(), { material: () => 'clear' }).report.moved).toEqual([]);
    const mixed = hall(), x = mixed.box(...P); x.sides[2] = { ...x.sides[2], material: 'TOOLS/TOOLSCLIP' }; expect(optimize(mixed.data()).report.moved).toEqual([]);
    const door = hall(), e = door.ent('func_brush'); door.box(...P, BRICK, e.uid); expect(optimize(door.data()).report.moved).toEqual([]);
    const pool = hall(); pool.box([400, 400, 0], [600, 600, 32], 'nature/water_canals'); pool.box(...P); expect(optimize(pool.data()).report).toMatchObject({ moved: [], kept: { 'touches water': 1 } });
  });
  test('brushes sunk into each other with level faces stay, since a move would change which texture shows', () => {
    const P: [Vec3, Vec3] = [[400, 400, 0], [600, 600, 100]], Q: [Vec3, Vec3] = [[450, 380, 0], [480, 600, 100]];
    const cross = hall(); cross.box(...P); cross.box(...Q, 'METAL/B');
    expect(optimize(cross.data()).report).toMatchObject({ moved: [], kept: { 'overlaps another': 2 } });
    // Sunk into the outer wall, level with its inside.
    const wall = hall(); wall.box([1024, 300, 40], [1036, 700, 200], 'METAL/B'); expect(optimize(wall.data(), { least: 0 }).report.moved).toEqual([]);
    // Level only underneath, where the floor hides it.
    const under = hall(), a = under.box([400, 400, 0], [600, 600, 20]), b = under.box([450, 380, 0], [480, 620, 16], 'METAL/B');
    expect(optimize(under.data(), { slack: 1e9 }).report.moved).toEqual([a.id, b.id]);
    // A brush that only overlaps such a pair is cut in one go with it.
    const three = hall(); three.box(...P); three.box(...Q, 'METAL/B'); three.box([590, 500, 0], [700, 520, 60]); expect(optimize(three.data()).report.moved).toEqual([]);
    // A brush already in func_detail counts too.
    const mixed = hall(), e = mixed.ent('func_detail'); mixed.box(...P, BRICK, e.uid); mixed.box(...Q, 'METAL/B'); expect(optimize(mixed.data()).report.moved).toEqual([]);
  });
  test('a clip in func_detail holds back what is sunk into it once two others there cross, since every cut turns the list around', () => {
    const run = (cross: boolean) => {
      const m = hall(), e = m.ent('func_detail');
      m.box([200, 300, 0], [400, 320, 60], BRICK, e.uid); if (cross) m.box([290, 200, 0], [310, 400, 60], 'METAL/B', e.uid);
      m.box([700, 700, 0], [800, 800, 200], 'TOOLS/TOOLSPLAYERCLIP', e.uid);
      const a = m.box([780, 740, 0], [820, 760, 256]), b = m.box([600, 300, 0], [620, 320, 256]);
      return { moved: optimize(m.data(), { slack: 1e9, least: 0 }).report.moved, a: a.id, b: b.id };
    };
    const no = run(false), yes = run(true);
    expect(no.moved).toEqual([no.a, no.b]); expect(yes.moved).toEqual([yes.b]);
  });
  test('brushes that cross hold back their whole column, as wide as the compiler makes it', () => {
    const m = make(); m.room([0, 0, 0], [3000, 1024, 256]); m.ent('info_player_start', [100, 100, 8]);
    m.box([200, 300, 0], [400, 320, 60]); m.box([290, 200, 0], [310, 400, 60], 'METAL/B');
    const a = m.box([600, 600, 0], [620, 620, 256]), b = m.box([2500, 600, 0], [2520, 620, 256]), run = (column?: number) => optimize(m.data(), { slack: 1e9, least: 0, column }).report.moved;
    expect(run(1024)).toEqual([b.id]); expect(run(4096)).toEqual([]); expect(run()).toEqual([]); expect(a.id).toBeLessThan(b.id);
  });
  test('hidden things are not compiled, so they neither move nor seal', () => {
    const m = hall(), p = m.box([500, 500, 0], [532, 532, 256]);
    const hide = (id: number) => ({ ...m.data(), objects: m.objects.map((o) => o.id === id ? { ...o, ed: { ...o.ed, shown: false } } as Obj : o) });
    expect(optimize(hide(p.id)).report.moved).toEqual([]);
    expect(optimize(hide(10)).report.message).toMatch(/leaks/);
  });
  test('groups and visgroups stay on what moved', () => {
    const m = hall(), a = m.box([300, 300, 0], [316, 316, 100]), b = m.box([600, 600, 0], [616, 616, 100]);
    a.ed = { ...a.ed, group: 900, visgroups: [7] };
    const d = m.data(); d.meta.groups = [{ id: 900, ed: { visgroups: [], shown: true, extra: [] } }];
    const { data, report } = optimize(d);
    expect(report.moved).toEqual([a.id, b.id]);
    const up = (id: number) => { const s = data.objects.find((o) => o.id === id) as Solid; return { s, e: data.objects.find((o) => o.uid === s.parent) as Entity }; };
    expect(up(a.id).e.ed).toMatchObject({ group: 900, visgroups: [7] }); expect(up(a.id).s.ed).toMatchObject({ group: undefined, visgroups: [7] });
    expect(up(b.id).e.ed.group).toBe(undefined); expect(up(b.id).e.id).toBeGreaterThan(900);
  });
});

describe('what must never happen', () => {
  test('a plug in the outer wall stays, even behind a crack', () => {
    const m = make(); m.room([0, 0, 0], [512, 512, 256], ['0+']); m.ent('light', [64, 64, 64]);
    // The wall is two slabs with a gap half a unit wide, covered by a strip on the inside.
    m.box([512, -16, -16], [528, 256, 272]); m.box([512, 256.5, -16], [528, 528, 272]);
    const strip = m.box([504, 240, 0], [512, 272, 256]), { report } = optimize(m.data());
    expect(report.moved).not.toContain(strip.id); expect(report.kept['seals the map']).toBe(8);
  });
  test('a leaking map, an entity in the void and a cordon change nothing', () => {
    const leak = make(); leak.room([0, 0, 0], [512, 512, 256], ['2+']); leak.ent('light', [64, 64, 64]); leak.box([200, 200, 0], [216, 216, 64]);
    const r = optimize(leak.data()); expect(r.report.moved).toEqual([]); expect(r.report.message).toMatch(/leaks/); expect(r.data.objects).toEqual(leak.objects);
    const lost = hall(); lost.box([500, 500, 0], [532, 532, 256]); lost.ent('light', [5000, 0, 0]); expect(optimize(lost.data()).report.moved).toEqual([]);
    const cord = hall(); cord.box([500, 500, 0], [532, 532, 256]); const d = cord.data(); d.meta.tail = [{ key: 'cordon', kids: [{ key: 'active', value: '1' }] }]; expect(optimize(d).report.message).toMatch(/cordon/);
  });
  test('areas on both sides of an areaportal stay apart, also through a chain of brushes', () => {
    const m = make(); m.room([0, 0, 0], [1024, 512, 256]); m.ent('light', [64, 64, 64]); m.ent('light', [900, 64, 64]);
    m.box([504, 128, 0], [520, 192, 256]); m.box([504, 320, 0], [520, 512, 256]); m.box([504, 192, 128], [520, 320, 256]);
    // Away from the door, part of the wall is two half-deep bricks. Neither touches both areas or the areaportal.
    const near = m.box([504, 0, 0], [512, 128, 256]), far = m.box([512, 0, 0], [520, 128, 256]);
    const e = m.ent('func_areaportal'); m.box([508, 192, 0], [516, 320, 128], 'TOOLS/TOOLSAREAPORTAL', e.uid);
    const { moved } = optimize(m.data(), { slack: 1e9 }).report;
    expect(moved.length).toBeLessThan(2); expect(moved.includes(near.id) && moved.includes(far.id)).toBe(false);
  });
});

describe('instances', () => {
  const at = (m: ReturnType<typeof make>, file: string, origin = '0 0 0', angles = '0 0 0') => { const e = m.ent('func_instance'); e.keys.push(['file', file], ['origin', origin], ['angles', angles]); return e; };
  /** Half a room. The far end is in an instance, turned round. */
  const half = () => {
    const m = make(), i = make(); m.room([0, 0, 0], [512, 512, 256], ['0+']); m.ent('light', [64, 64, 64]);
    i.room([-512, -512, 0], [0, 0, 256], ['0+']); i.ent('light', [-64, -64, 64]);
    at(m, 'instances/end.vmf', '512 0 0', '0 180 0'); return { m, i };
  };
  test('one that closes the map lets it be optimized, and is left as it is', () => {
    const { m, i } = half(), p = m.box([300, 300, 0], [308, 308, 256]), inner = i.data(), before = writeVMF(inner), asked: string[] = [];
    const { data, report } = optimize(m.data(), { instance: (f) => { asked.push(f); return inner; } });
    expect(report.moved).toEqual([p.id]); expect(asked).toEqual(['instances/end.vmf']); expect(writeVMF(inner)).toBe(before);
    expect(report.kept).toEqual({ 'seals the map': 5 });
    const same = data.objects.filter((o) => o.kind === 'entity' && classOf(o) === 'func_instance'); expect(same).toHaveLength(1); expect(m.objects).toContain(same[0]);
    // Turned the wrong way, it closes nothing.
    const off = half(); off.m.box([300, 300, 0], [308, 308, 256]); (off.m.objects.find((o) => o.kind === 'entity' && classOf(o) === 'func_instance') as Entity).keys.pop();
    expect(optimize(off.m.data(), { instance: () => off.i.data() }).report.message).toMatch(/leaks/);
  });
  test('one that is missing, unknown, filled in elsewhere or inside itself stops everything', () => {
    const m = hall(); m.box([500, 500, 0], [508, 508, 256]); at(m, 'instances/a.vmf');
    expect(optimize(m.data()).report).toMatchObject({ moved: [], message: expect.stringMatching(/instances\/a\.vmf/) });
    expect(optimize(m.data(), { instance: () => undefined }).report.moved).toEqual([]);
    const loop = make(); at(loop, 'instances/a.vmf'); expect(optimize(m.data(), { instance: () => loop.data() }).report.moved).toEqual([]);
    const param = make(); at(param, 'instances/b.vmf', '$where'); expect(optimize(m.data(), { instance: (f) => f.includes('/a') ? param.data() : make().data() }).report.moved).toEqual([]);
    // Nested ones are fine, and one without a file does nothing.
    const nest = make(); at(nest, 'instances/b.vmf'); at(nest, ''); expect(optimize(m.data(), { instance: (f) => f.includes('/a') ? nest.data() : make().data() }).report.moved).toHaveLength(1);
  });
  test('what is in them holds back what it touches', () => {
    const run = (fill: (i: ReturnType<typeof make>) => void) => { const m = hall(), i = make(); m.box([400, 400, 0], [600, 600, 20]); at(m, 'a'); fill(i); return optimize(m.data(), { instance: () => i.data(), slack: 1e9 }).report; };
    expect(run(() => {}).moved).toHaveLength(1);
    expect(run((i) => i.box([450, 380, 0], [480, 620, 20], 'METAL/B')).kept).toMatchObject({ 'overlaps another': 1 });
    expect(run((i) => i.box([450, 450, 0], [550, 550, 60], 'nature/water_canals')).kept).toMatchObject({ 'touches water': 1 });
    expect(run((i) => { const e = i.ent('func_areaportal'); i.box([600, 400, 0], [608, 600, 20], 'TOOLS/TOOLSAREAPORTAL', e.uid); }).kept).toMatchObject({ 'separates areas': 1 });
  });
});
test('a map is read as vbsp reads it', () => {
  const m = hall(), text = writeVMF(m.data()), n = m.objects.length;
  expect(readCompiled(text).objects).toHaveLength(n);
  // A brush in a hidden block is not there, although its editor block says it is shown. One marked as not shown outside of such a block is.
  const hid = text.replace(/(\tsolid\r?\n[\s\S]*?\n\t\})/, '\thidden\n\t{\n$1\n\t}'); expect(hid).not.toBe(text); expect(readCompiled(hid).objects).toHaveLength(n - 1);
  const odd = readCompiled(text.replaceAll('"visgroupshown" "1"', '"visgroupshown" "0"')).objects; expect(odd).toHaveLength(n); expect(odd.every((o) => o.ed.shown)).toBe(true);
});

test('materials are sorted by what vbsp does with them', async () => {
  const kind = async (t: string) => materialKind(await readVMT(t, async () => null), t);
  expect(await kind('LightmappedGeneric { $basetexture a }')).toBe('solid');
  expect(await kind('LightmappedGeneric { $basetexture a $translucent 1 }')).toBe('clear');
  expect(await kind('LightmappedGeneric { $basetexture a %compileslime 1 }')).toBe('special');
  expect(await kind('Water { $abovewater 1 }')).toBe('special');
});
test('the answer is the same every time and does not depend on edits elsewhere', () => {
  const build = (extra: boolean) => {
    const m = hall(); for (let i = 0; i < 12; i++) m.box([80 + i * 70, 300 + (i % 3) * 90, 0], [96 + i * 70, 340 + (i % 3) * 200, 100 + (i % 4) * 50]);
    if (extra) { m.room([9000, 9000, 0], [9500, 9500, 256]); m.ent('light', [9100, 9100, 64]); for (let y = 9000; y < 9400; y += 50) m.box([9240, y, 0], [9260, y + 50, 256]); }
    return optimize(m.data()).report.moved;
  };
  const a = build(false); expect(a.length).toBeGreaterThan(0); expect(build(false)).toEqual(a);
  expect(build(true).filter((id) => id < 30)).toEqual(a);
});
test('real maps: only world brushes move, and nothing else changes', () => {
  let n = 0;
  for (const f of maps()) {
    const d = readVMF(read(f)), root = path.dirname(f), inst = (x: string) => { const p = path.join(root, x.replace(/(\.vmf)?$/i, '.vmf')); return existsSync(p) ? readCompiled(read(p)) : undefined; };
    const { data, report } = optimize(d, { instance: inst }), moved = new Set(report.moved), was = new Map(d.objects.map((o) => [o.uid, o]));
    for (const o of data.objects) {
      const b = was.get(o.uid);
      if (!b) { expect(classOf(o as Entity)).toBe('func_detail'); continue; }
      if (o === b) continue;
      expect(o.kind === 'solid' && b.kind === 'solid' && b.parent === WORLD && moved.has(o.id) && o.sides === b.sides && geoOf(o).valid).toBe(true); n++;
    }
    expect(data.objects.length).toBeGreaterThanOrEqual(d.objects.length);
  }
  console.log(n, 'brushes moved in all');
}, 120000);
test('the sight check gives the same answer when threads share it, and when they fail', () => {
  const m = make(); m.room([0, 0, 0], [2048, 2048, 256]); m.ent('info_player_start', [40, 40, 8]);
  for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) m.box([200 + x * 300, 200 + y * 300, 0], [200 + x * 300 + (x + y & 1 ? 32 : 220), 232 + y * 300, 256]);
  const data = m.data(), alone = optimize(data).report; let used = 0;
  const ways: Crew[] = [
    // Two parts, the second one first.
    (s, mine) => { used++; const half = s.from.length >> 1; s.next[0] = half; const late = mine(); s.next[0] = 0; return [late, trace({ ...s, from: s.from.subarray(0, half) })]; },
    () => { used++; return null; },
    (_, mine) => { used++; return [{ ...mine(), odd: true }]; }];
  for (const crew of ways) expect(optimize(data, { crew }).report).toEqual(alone);
  expect(used).toBe(3); expect(alone.kept['blocks sight']).toBeGreaterThan(0);
});
