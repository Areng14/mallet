import { expect, test } from 'vitest';
import { areaOf, boxSolid, partOf, withArea } from '../src/core/area';
import { Doc, newEntity } from '../src/core/doc';
import { keyOf, classOf, type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import { blankMeta, type MapData } from '../src/core/vmf';
import { geoOf, volume, planeOf } from '../src/core/solid';
import type { Vec3 } from '../src/core/math';
import { layOut, mixWall, type Skin, suited, wallAt } from '../src/core/mix';
import { limitsOf } from '../src/core/limits';
import { buildShape } from '../src/core/shapes';
import { newDisp } from '../src/core/disp';

const block = (a: Vec3, b: Vec3, m = 'DEV/A') => boxSolid({ min: a, max: b }, () => m);
const room = (a: Vec3, b: Vec3): Solid[] => [0, 1, 2].flatMap((i) => [0, 1].map((k) => { const lo: Vec3 = a.map((x) => x - 16) as Vec3, hi: Vec3 = b.map((x) => x + 16) as Vec3; if (k) lo[i] = b[i]; else hi[i] = a[i]; return block(lo, hi); }));
const ent = (c: string, at?: string, more: [string, string][] = []) => newEntity([['classname', c], ...(at ? [['origin', at] as [string, string]] : []), ...more]);
function map(l: Obj[]): { d: Doc; data: () => MapData } { const d = new Doc(); d.edit('x', (t) => { for (const o of l) t.add(o); }); return { d, data: () => ({ objects: [...d.objects.values()], meta: d.meta, repairs: [] }) }; }
const ents = (r: MapData) => r.objects.filter((o): o is Entity => o.kind === 'entity'), solids = (r: MapData) => r.objects.filter((o): o is Solid => o.kind === 'solid');

test('box faces point outwards', () => { const g = geoOf(block([0, 0, 0], [64, 32, 16])); expect(g.valid).toBe(true); expect(volume(block([0, 0, 0], [64, 32, 16]))).toBeCloseTo(64 * 32 * 16); });
test('the area is kept in the map, and the one every new map has does not count', () => {
  const m = blankMeta(); expect(areaOf(m)).toBe(null); const b = { min: [-64, 0, 32] as Vec3, max: [128, 256, 512] as Vec3 };
  expect(areaOf(withArea(m, b))).toEqual(b); expect(areaOf(withArea(withArea(m, b), null))).toBe(null);
});
test('a part of a map is cut out, closed off, and gets a place to start', () => {
  const m = map([...room([0, 0, 0], [512, 512, 256]), ...room([528, 0, 0], [1024, 512, 256]), ent('light', '256 256 200'), ent('light', '700 256 200'), ent('info_player_start', '800 256 8'), ent('light_environment', '900 256 128'), ent('logic_relay', '950 100 100'), ent('prop_static', '700 20 10')]);
  const r = partOf(m.data(), { min: [-32, -32, -32], max: [512, 544, 288] }, undefined), l = ents(r.data).map(classOf).sort();
  expect(l).toEqual(['light', 'light_environment', 'logic_relay']); expect(r.start).not.toBe(null);
  const [x, y, z] = r.start!; expect(x > 0 && x < 512 && y > 0 && y < 512).toBe(true); expect(z).toBeLessThan(8);
  // Everything that has a place is in the room now, and no brush reaches past the closing walls.
  for (const e of ents(r.data)) { const o = keyOf(e, 'origin')!.split(' ').map(Number); expect(o[0] > 0 && o[0] < 512).toBe(true); }
  for (const s of solids(r.data)) { const b = geoOf(s).box; expect(b.max[0]).toBeLessThanOrEqual(528); expect(b.min[0]).toBeGreaterThanOrEqual(-48); }
  expect(solids(r.data).filter((s) => s.sides.some((q) => q.material === 'TOOLS/TOOLSBLACK'))).toHaveLength(6);
  const ids = solids(r.data).flatMap((s) => s.sides.map((q) => q.id)); expect(new Set(ids).size).toBe(ids.length); expect(ids.every(Boolean)).toBe(true);
});
test('instances come whole, and the area grows for the ones at its edge', () => {
  const inner = map([block([-64, -64, 0], [64, 64, 16]), ent('info_player_start', '0 0 32')]).data(), ask = (f: string) => (f === 'a.vmf' ? inner : undefined);
  const inst = (at: string) => ent('func_instance', at, [['file', 'a.vmf'], ['angles', '0 0 0']]), m = map([...room([0, 0, 0], [512, 512, 256]), inst('500 256 0'), inst('900 256 0')]);
  const r = partOf(m.data(), { min: [0, 0, -16], max: [512, 512, 256] }, ask);
  expect(ents(r.data)).toHaveLength(1); expect(r.grew).toBe(true); expect(r.box.max[0]).toBe(564); expect(r.start).toBe(null);
});
test('pictures and brush entities follow what is left', () => {
  const m = map([block([0, 0, 0], [512, 16, 256]), block([600, 0, 0], [700, 16, 256])]), [a, b] = [...m.d.objects.values()] as Solid[], disp = { ...block([0, 100, 0], [256, 356, 16]) }; disp.sides = disp.sides.map((s, i) => (i === 4 ? { ...s, disp: newDisp(geoOf(disp).faces[4], 2) } : s));
  m.d.edit('x', (t) => { t.add(ent('info_overlay', '100 16 100', [['sides', `${a.sides[2].id} ${b.sides[2].id}`]])); t.add(ent('info_overlay', '650 16 100', [['sides', String(b.sides[2].id)]])); const e = t.add(ent('func_door')); t.add({ ...block([200, 50, 0], [300, 60, 100]), parent: e.uid }); const f = t.add(ent('trigger_once')); t.add({ ...block([900, 50, 0], [950, 60, 100]), parent: f.uid }); t.add(disp); });
  const r = partOf(m.data(), { min: [0, -16, 0], max: [256, 512, 256] }, undefined);
  expect(ents(r.data).map(classOf)).toEqual(['info_overlay', 'func_door']); expect(keyOf(ents(r.data)[0], 'sides')).toBe(String(a.sides[2].id)); expect(solids(r.data).some((s) => s.sides.some((x) => x.disp))).toBe(true);
});

const skin = (material: string, w = 128, h = 128, busy = 1): Skin => ({ material, w, h, px: [w * 4, h * 4], busy });
const SET = ['a', 'b', 'c', 'd'].map((x) => skin('metal/' + x));
test('a layout covers everything once and neighbours differ', () => {
  for (let seed = 0; seed < 40; seed++) for (const set of [SET, [...SET, skin('tall', 128, 256), skin('half', 64, 64)]]) {
    const l = layOut(1000, 520, set, seed); expect(l.reduce((n, b) => n + b.w * b.h, 0)).toBeCloseTo(1000 * 520); expect(l.every((b) => b.w > 0 && b.h > 0)).toBe(true);
    let same = 0; for (const a of l) for (const b of l) if (a !== b && a.skin === b.skin && a.x + a.w === b.x && a.y < b.y + b.h && b.y < a.y + a.h) same++; expect(same / l.length).toBeLessThan(0.15);
  }
  expect(layOut(1000, 520, SET, 3)).toEqual(layOut(1000, 520, SET, 3)); expect(layOut(8192, 8192, [skin('x', 16, 16), skin('y', 16, 16)], 1).length).toBeLessThan(1300);
});
test('busy textures are rare, and names decide where a texture goes', () => {
  let odd = 0, all = 0; for (let i = 0; i < 60; i++) for (const b of layOut(1024, 512, [...SET, skin('vent', 128, 128, 9)], i)) { all += b.w * b.h; if (b.skin.material === 'vent') odd += b.w * b.h; } expect(odd / all).toBeLessThan(0.12); expect(odd).toBeGreaterThan(0);
  const l = [skin('x/metal_floor'), skin('x/metal_wall'), skin('x/metal')]; expect(suited(l, [0, 0, 1]).map((s) => s.material)).toEqual(['x/metal_floor', 'x/metal']); expect(suited(l, [1, 0, 0]).map((s) => s.material)).toEqual(['x/metal_wall', 'x/metal']); expect(suited([l[0]], [1, 0, 0])).toHaveLength(1);
  const rows = layOut(512, 384, [...SET, skin('w/wall_bottom')], 2); expect(rows.every((b) => (b.skin.material === 'w/wall_bottom') === (b.y === 0))).toBe(true);
});
test('a wall of several brushes is textured as one, and every piece lines up', () => {
  const m = map([block([0, 0, 0], [300, 16, 256]), block([300, 0, 0], [640, 16, 256]), block([640, 0, 300], [900, 16, 400])]), d = m.d, first = [...d.objects.values()][0] as Solid, side = first.sides.findIndex((s) => planeOf(s.plane).n[1] > 0.9), all = () => [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid');
  d.edit('o', (t) => { t.add(ent('info_overlay', '100 16 100', [['sides', String(first.sides[side].id)]])); });
  const before = all().reduce((n, s) => n + volume(s), 0), w = wallAt(all(), { uid: first.uid, side })!; expect(w.refs).toHaveLength(2); expect([w.max[0] - w.min[0], w.max[1] - w.min[1]]).toEqual([640, 256]);
  let more = 0; d.edit('Auto texture', (t) => { more = mixWall(t, w, SET, 5, true); }); expect(more).toBeGreaterThan(4); expect(all().reduce((n, s) => n + volume(s), 0)).toBeCloseTo(before, 0);
  const front = all().flatMap((s) => { const g = geoOf(s); expect(g.valid).toBe(true); return s.sides.map((x, i) => ({ x, f: g.faces[i], n: g.planes[i].n })); }).filter((q) => q.x.material.startsWith('metal/')); expect(front.length).toBe(all().length - 1); expect(front.every((q) => q.n[1] > 0.99)).toBe(true);
  // The corner of each picture falls on the 128 grid that starts at the bottom left of the wall.
  for (const { x } of front) for (const [t, o] of [[x.u, w.min[0]], [x.v, w.max[1]]] as const) { const at = (o / t.scale + t.shift) % 512; expect(Math.min(Math.abs(at), Math.abs(512 - Math.abs(at)))).toBeLessThan(0.01); }
  const ids = new Set(all().flatMap((s) => s.sides.map((x) => x.id))), on = keyOf([...d.objects.values()].find((o) => o.kind === 'entity') as Entity, 'sides')!.split(' ').map(Number); expect(on.length).toBeGreaterThan(1); expect(on.every((x) => ids.has(x))).toBe(true);
  const again = wallAt(all(), { uid: first.uid, side: (d.objects.get(first.uid) as Solid).sides.findIndex((s) => s.material.startsWith('metal/')) }, new Set(SET.map((s) => s.material)))!; expect(again.refs.length).toBe(front.length); d.undo(); expect(all()).toHaveLength(3);
  d.edit('Auto texture', (t) => { expect(mixWall(t, w, SET, 5, false)).toBe(0); }); expect(all()).toHaveLength(3);
});
test('slopes and odd walls keep their volume', () => {
  for (const id of ['wedge', 'cylinder', 'spike'] as const) {
  const m = map([buildShape(id, { min: [0, 0, 0], max: [512, 300, 512] }, { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, 'DEV/A')[0]]), d = m.d, s = [...d.objects.values()][0] as Solid;
  for (let i = 0; i < s.sides.length; i++) { if (!geoOf(s).faces[i].length) continue; const w = wallAt([d.objects.get(s.uid) as Solid], { uid: s.uid, side: i })!, v = volume(s); d.edit('a', (t) => { mixWall(t, w, SET, i, true); }); expect([...d.objects.values()].reduce((n, o) => n + volume(o as Solid), 0) / v, `${id} side ${i}`).toBeCloseTo(1, 3); d.undo(); }
  }
});
test('limits count what is inside instances, each time they are used', () => {
  const inner = map([block([0, 0, 0], [16, 16, 16], 'DEV/B'), ent('prop_dynamic', '0 0 0'), ent('info_overlay', '0 0 0')]).data(), at = (o: Obj[], n: string) => limitsOf(o, (f) => (f === 'i.vmf' ? inner : null)).find((x) => x.name === n)!.used;
  const l = [...map([block([0, 0, 0], [16, 16, 16]), ent('func_instance', '0 0 0', [['file', 'I.vmf']]), ent('func_instance', '9 0 0', [['file', 'i.vmf']]), ent('logic_relay', '0 0 0'), ent('light', '0 0 0')]).d.objects.values()];
  expect([at(l, 'Brushes'), at(l, 'Brush sides'), at(l, 'Entities'), at(l, 'Overlays'), at(l, 'Textures')]).toEqual([3, 18, 2, 2, 2]); expect(WORLD).toBe(0);
});
