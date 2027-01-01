import { expect, test } from 'vitest';
import { apart, areaOf, boxSolid, partOf, pickedOf, withArea, withAreas, withPicked } from '../src/core/area';
import { Doc, newEntity } from '../src/core/doc';
import { keyOf, classOf, type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import { blankMeta, type MapData } from '../src/core/vmf';
import { geoOf, volume, planeOf } from '../src/core/solid';
import type { Box, Vec3 } from '../src/core/math';
import { layOut, mixWall, type Skin, suited, wallAt } from '../src/core/mix';
import { limitsOf } from '../src/core/limits';
import { buildShape } from '../src/core/shapes';
import { newDisp } from '../src/core/disp';
import { mbsp } from '../src/core/mbsp';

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

const vol = (l: Solid[]) => l.reduce((n, s) => n + volume(s), 0), closing = (l: Solid[]) => l.filter((s) => s.sides.every((q) => /^TOOLS/.test(q.material)));
test('boxes that overlap are taken apart without losing or doubling any space', () => {
  const l: Box[] = [{ min: [0, 0, 0], max: [100, 100, 100] }, { min: [50, 50, 50], max: [150, 150, 150] }, { min: [100, 0, 0], max: [200, 100, 100] }, { min: [20, 20, 20], max: [30, 30, 30] }], r = apart(l), room = (b: Box) => b.max.reduce((n, x, i) => n * (x - b.min[i]), 1);
  let n = 0; for (let x = 5; x < 200; x += 10) for (let y = 5; y < 200; y += 10) for (let z = 5; z < 200; z += 10) { const has = (q: Box[]) => q.filter((b) => [x, y, z].every((v, i) => v > b.min[i] && v < b.max[i])).length; expect(has(r)).toBe(has(l) ? 1 : 0); if (has(l)) n += 1000; }
  expect(r.reduce((a, b) => a + room(b), 0)).toBeCloseTo(n);
});
test('areas that touch are one space, and areas apart are each closed off', () => {
  const floor = block([0, 0, -16], [1024, 512, 0]), m = map([floor, ent('light', '512 256 100'), ent('light', '900 256 100'), ent('info_player_start', '101 100 8')]);
  m.d.edit('x', (t) => { t.add(ent('info_overlay', '512 256 0', [['sides', String([...m.d.objects.values()].find((o): o is Solid => o.kind === 'solid')!.sides[4].id)]])); });
  const A: Box = { min: [100, 0, -16], max: [512, 512, 256] }, B: Box = { min: [512, 100, -16], max: [700, 400, 256] }, far: Box = { min: [800, 0, -16], max: [1000, 512, 256] };
  const one = partOf(m.data(), [A, B], undefined), l = solids(one.data), walls = closing(l), ground = l.filter((s) => !walls.includes(s));
  expect(ground).toHaveLength(2); expect(vol(ground)).toBeCloseTo((412 * 512 + 188 * 300) * 16);
  // Nothing stands in the opening between them, and a light right on the seam stays.
  for (const w of walls) { const b = geoOf(w).box; for (const q of [A, B]) expect(b.min.every((x, i) => x < q.max[i] - 0.01 && b.max[i] > q.min[i] + 0.01)).toBe(false); }
  expect(ents(one.data).filter((e) => classOf(e) === 'light').map((e) => keyOf(e, 'origin'))).toEqual(['512 256 100']);
  const ids = l.flatMap((s) => s.sides.map((q) => q.id)); expect(new Set(ids).size).toBe(ids.length); expect(new Set(l.map((s) => s.uid)).size).toBe(l.length);
  // The picture is on the seam, so it knows both halves of the floor.
  const on = keyOf(ents(one.data).find((e) => classOf(e) === 'info_overlay')!, 'sides')!.split(' ').map(Number); expect(on).toHaveLength(2); for (const s of ground) expect(s.sides.filter((q) => on.includes(q.id))).toHaveLength(1);
  // Every spot just outside the two is wall.
  const solidAt = (p: Vec3) => walls.some((w) => { const b = geoOf(w).box; return p.every((x, i) => x >= b.min[i] && x <= b.max[i]); }), isIn = (p: Vec3) => [A, B].some((b) => p.every((x, i) => x >= b.min[i] && x <= b.max[i]));
  for (let x = 90; x < 712; x += 7) for (let y = -9; y < 522; y += 7) for (const z of [-20, 100, 260]) { const p: Vec3 = [x, y, z]; if (isIn(p)) continue; const near = [A, B].some((b) => p.every((v, i) => v >= b.min[i] - 8 && v <= b.max[i] + 8)); if (near) expect(solidAt(p)).toBe(true); }
  const two = partOf(m.data(), [A, far], undefined); expect(two.boxes).toHaveLength(2); expect(ents(two.data).filter((e) => classOf(e) === 'light')).toHaveLength(1); expect(closing(solids(two.data)).filter((s) => s.sides.some((q) => q.material === 'TOOLS/TOOLSBLACK'))).toHaveLength(12);
});
test('picked areas are kept in the map', () => {
  const box = (n: number): Box => ({ min: [n, 0, 0], max: [n + 64, 64, 64] }); let m = withAreas(blankMeta(), [0, 100, 200].map((n, i) => ({ name: `Area ${i + 1}`, box: box(n) })), 1);
  expect(pickedOf(m)).toEqual([1]); m = withPicked(m, [1, 2]); expect(pickedOf(m)).toEqual([1, 2]); expect(areaOf(m)).toEqual(box(100));
  m = withPicked(m, [2, 0]); expect(pickedOf(m)).toEqual([2, 0]); m = withPicked(m, [0]); expect(pickedOf(m)).toEqual([0]); m = withPicked(m, []); expect(pickedOf(m)).toEqual([]);
});
test('joined areas build with no leak, and a player can walk from one to the other', () => {
  const m = map([...room([0, 0, 0], [2048, 512, 256]), ent('info_player_start', '100 256 8'), ent('light', '900 256 100')]), start = (l: Box[]) => { const r = partOf(m.data(), l, undefined); return mbsp({ ...r.data, objects: r.start ? [...r.data.objects, ent('info_player_start', r.start.join(' '))] : r.data.objects }, { material: () => ({ contents: 1, flags: 0, width: 128, height: 128, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' }), name: 't', prop: () => undefined }).report; };
  const A: Box = { min: [-16, -16, -16], max: [700, 528, 272] }, B: Box = { min: [600, 100, -16], max: [1200, 400, 200] }, C: Box = { min: [1200, 50, -16], max: [1500, 300, 272] };
  expect(start([A, B, C]).leak).toBeNull(); expect(start([B, A]).leak).toBeNull(); expect(start([A, { min: [1600, 0, -16], max: [1800, 512, 256] }]).leak).toBeNull();
});
