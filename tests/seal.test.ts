import { describe, expect, test } from 'vitest';
import { seal, sealKind, type SealOpts, exitOf, voidFaces } from '../src/core/seal';
import { newEntity } from '../src/core/doc';
import { buildShape } from '../src/core/shapes';
import { geoOf, transformSolid } from '../src/core/solid';
import { newDisp } from '../src/core/disp';
import { blankMeta, type MapData, readVMF, writeVMF } from '../src/core/vmf';
import { type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import { about, rotation, type Vec3 } from '../src/core/math';
import { readVMT } from '../src/core/vmt';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, BRICK = 'BRICK/A', SKY = 'TOOLS/TOOLSSKYBOX';
const LO: Vec3 = [0, 0, 0], HI: Vec3 = [512, 512, 256];
/** A room 512 wide with 16 thick walls and a player. Walls lie side by side: -x +x -y +y floor ceiling. */
function make(mat: Partial<Record<number, string>> = {}) {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3, m = BRICK, parent = WORLD): Solid => { const s = { ...buildShape('box', { min: a, max: b }, O, m)[0], uid: n, id: n++, parent }; objects.push(s); return s; };
  const ent = (cls: string, at?: Vec3, keys: [string, string][] = []): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : []), ...keys]), uid: n, id: n++ }; objects.push(e); return e; };
  const walls = [[[-16, -16, -16], [0, 528, 272]], [[512, -16, -16], [528, 528, 272]], [[0, -16, -16], [512, 0, 272]], [[0, 512, -16], [512, 528, 272]], [[0, 0, -16], [512, 512, 0]], [[0, 0, 256], [512, 512, 272]]].map(([a, b], i) => box(a as Vec3, b as Vec3, mat[i]));
  ent('info_player_start', [256, 256, 32]);
  return { objects, box, ent, walls, data: (): MapData => ({ objects, meta: blankMeta() }) };
}
type Room = ReturnType<typeof make>;
/** Moves a brush without rounding. */
const shift = (m: Room, i: number, by: Vec3) => { const s = m.walls[i], k = m.objects.indexOf(s); m.objects[k] = m.walls[i] = { ...s, sides: s.sides.map((x) => ({ ...x, plane: x.plane.map((p) => p.map((v, a) => v + by[a])) as typeof x.plane })) }; };
/** Puts smaller boxes in the place of a wall. */
const swap = (m: Room, i: number, l: [Vec3, Vec3][], mat?: string) => { m.objects.splice(m.objects.indexOf(m.walls[i]), 1); return l.map(([a, b]) => m.box(a, b, mat)); };
const boxes = (d: MapData, ids: number[]) => d.objects.filter((o): o is Solid => o.kind === 'solid' && ids.includes(o.id)).map((s) => geoOf(s).box);
/** Seals, and checks what has to hold every time. */
function run(m: Room, opts: SealOpts = {}) {
  const data = m.data(), before = writeVMF(data), r = seal(data, { column: 1024, ...opts }), { patches } = r.report;
  expect(writeVMF(data)).toBe(before);
  if (!patches.length) expect(r.data).toBe(data);
  else {
    expect(r.data.objects.slice(0, data.objects.length)).toEqual(data.objects);
    for (const k of ['id', 'uid'] as const) expect(new Set(r.data.objects.map((o) => o[k])).size).toBe(r.data.objects.length);
    expect(readVMF(writeVMF(r.data)).objects).toHaveLength(r.data.objects.length);
    for (const b of boxes(r.data, patches.map((p) => p.id))) expect(b.min.every((x, a) => x < HI[a] - 0.01 && b.max[a] > LO[a] + 0.01), 'a patch reaches into the room').toBe(false);
    expect(seal(r.data, { column: 1024, ...opts }).report.message).toBe('The map does not leak.');
  }
  return r;
}

describe('a map that does not leak', () => {
  test('comes back as it is', () => {
    expect(run(make()).report).toEqual({ patches: [], holes: [], outside: [], message: 'The map does not leak.' });
  });
  test('so does one with a gap that vbsp ignores, unless vbsp found a leak', () => {
    const thin = make(); shift(thin, 1, [0.09, 0, 0]);
    expect(run(thin).report.patches).toEqual([]);
    const m = make(); swap(m, 1, [[[512, -16, -16], [528, 200, 272]], [[512, 200.19, -16], [528, 528, 272]], [[512, 200, -16], [528, 200.19, 100]], [[512, 200, 100.19], [528, 200.19, 272]]]);
    expect(run(m).report.patches).toEqual([]);
    expect(run(m, { leaks: true }).report.patches.length).toBeGreaterThan(0);
  });
  test('nothing marks the inside', () => {
    const m = make(); m.objects.pop(); shift(m, 1, [4, 0, 0]);
    expect(run(m).report.message).toMatch(/^Leaks were not looked for/);
  });
});

describe('small gaps are closed from outside', () => {
  test.each([0.25, 1, 8, 15])('a wall %d units off', (by) => {
    const m = make(); shift(m, 1, [by, 0, 0]);
    const { report } = run(m);
    expect(report.holes).toEqual([]);
    expect(report.patches.length).toBeGreaterThan(0);
    expect(report.patches.every((p) => !p.sky)).toBe(true);
  });
  test('a hole in a wall gets one nodraw brush right behind it', () => {
    const m = make(); swap(m, 1, [[[512, -16, -16], [528, 200, 272]], [[512, 208, -16], [528, 528, 272]], [[512, 200, -16], [528, 208, 100]], [[512, 200, 108], [528, 208, 272]]]);
    const { data, report } = run(m), s = data.objects[data.objects.length - 1] as Solid;
    expect(report.patches).toHaveLength(1);
    expect(s.sides.every((x) => x.material === 'TOOLS/TOOLSNODRAW')).toBe(true);
    expect(geoOf(s).box.min[0]).toBeCloseTo(528, 3);
  });
  test('a slanted crack', () => {
    const m = make(), [a] = swap(m, 1, [[[512, -16, -16], [528, 528, 272]]]);
    // The wall leans out by 6 units at the top.
    const k = m.objects.indexOf(a); m.objects[k] = { ...a, sides: a.sides.map((x) => ({ ...x, plane: x.plane.map(([x, y, z]) => [x + 6 * (z + 16) / 288, y, z]) as typeof x.plane })) };
    expect(run(m).report.patches.length).toBeGreaterThan(0);
  });
  test('in the sky it is a sky brush', () => {
    const m = make({ 5: SKY }); swap(m, 5, [[[0, 0, 256], [512, 200, 272]], [[0, 204, 256], [512, 512, 272]]], SKY);
    const { data, report } = run(m);
    expect(report.patches.map((p) => p.sky)).toEqual([true]);
    expect((data.objects[data.objects.length - 1] as Solid).sides.every((x) => x.material === SKY)).toBe(true);
  });
  test('a wall of func_detail gets something behind it, never in front', () => {
    const m = make(), e = m.ent('func_detail'), s = m.walls[1]; m.objects[m.objects.indexOf(s)] = { ...s, parent: e.uid };
    const { data, report } = run(m), all = boxes(data, report.patches.map((p) => p.id));
    expect(all.some((b) => b.min[0] >= 527.9 && b.max[1] - b.min[1] > 500 && b.max[2] - b.min[2] > 250)).toBe(true);
    expect(all.every((b) => b.max[0] > 512.01)).toBe(true);
  });
});

describe('walls that are awkward', () => {
  /** Turns a wall about its middle. */
  const lean = (m: Room, i: number, deg: number) => { const s = m.walls[i], { min, max } = geoOf(s).box, c = min.map((x, a) => (x + max[a]) / 2) as Vec3; m.objects[m.objects.indexOf(s)] = m.walls[i] = transformSolid(s, about(rotation(2, deg), c), { lock: true, scaleLock: true }); };
  test.each([false, true])('one that is turned a little, leaks: %s', (leaks) => {
    const m = make(); lean(m, 3, 1);
    const { report } = run(m, { leaks });
    expect(report.holes).toEqual([]); expect(report.patches.length).toBeGreaterThan(0);
  });
  test('one of terrain, and one that is a pane of glass', () => {
    const m = make(), s = m.walls[1], g = geoOf(s), k = g.planes.findIndex((p) => p.n[0] < -0.9);
    m.objects[m.objects.indexOf(s)] = { ...s, sides: s.sides.map((x, i) => i === k ? { ...x, disp: newDisp(g.faces[k], 3) } : x) };
    expect(run(m).report.patches.length).toBeGreaterThan(0);
    const w = make({ 1: 'X/PANE' }), r = run(w, { material: (n) => n === 'X/PANE' ? 'clear' : 'solid' }).report;
    expect(r.patches).toEqual([]); expect(r.holes).toHaveLength(1);
  });
});

describe('what is only reported', () => {
  test('a hole wider than the limit, with the way there', () => {
    const m = make(); swap(m, 1, [[[512, -16, -16], [528, 200, 272]], [[512, 264, -16], [528, 528, 272]], [[512, 200, -16], [528, 264, 64]], [[512, 200, 128], [528, 264, 272]]]);
    const { report } = run(m);
    expect(report.patches).toEqual([]); expect(report.holes).toHaveLength(1);
    const h = report.holes[0]; expect(Math.hypot(h.at[0] - 520, h.at[1] - 232, h.at[2] - 96)).toBeLessThan(32);
    expect(h.path!.length).toBeGreaterThan(1); expect(report.message).toMatch(/too wide to close/);
  });
  test('the limit is an option', () => {
    const m = make(); shift(m, 1, [6, 0, 0]);
    expect(run(m, { limit: 4 }).report.patches).toEqual([]);
    expect(run(m, { limit: 8 }).report.patches.length).toBeGreaterThan(0);
  });
  test('an entity outside', () => {
    const m = make(), e = m.ent('light', [900, 256, 64]);
    const { report } = run(m);
    expect(report.outside).toEqual([{ id: e.id, classname: 'light', at: [900, 256, 64] }]);
    expect(report.message).toContain(`light ${e.id} is outside the map`);
  });
});

describe('what counts as inside, measured with vbsp', () => {
  test('a static prop outside leaks, a cubemap does not', () => {
    for (const [cls, n] of [['prop_static', 1], ['env_cubemap', 0], ['info_overlay', 0]] as const) { const m = make(); m.ent(cls, [900, 256, 64]); expect(run(m).report.outside).toHaveLength(n); }
  });
  test('a player\'s start is looked for 16 units around it, even behind a thin wall', () => {
    const at = (x: number) => { const m = make(); m.objects.pop(); swap(m, 0, [[[-4, -16, -16], [0, 528, 272]]]); m.objects.push({ ...newEntity([['classname', 'info_player_start'], ['origin', `${x} 256 8`]]), uid: 99, id: 99 }); return run(m).report; };
    expect(at(24).message).toBe('The map does not leak.');
    expect(at(8).outside).toEqual([{ id: 99, classname: 'info_player_start', at: [8, 256, 8], wall: true }]); expect(at(8).message).toContain('too close to a thin wall');
  });
  test('nothing but walls with entities in them', () => {
    const m = make(); m.objects.pop(); m.ent('light', [-8, 256, 64]);
    expect(run(m).report.message).toMatch(/nothing marks the inside/);
  });
});

describe('instances', () => {
  const cracked = () => { const m = make(); swap(m, 1, [[[512, -16, -16], [528, 200, 272]], [[512, 208, -16], [528, 528, 272]]]); m.ent('func_instance', [520, 204, 128], [['file', 'plug.vmf'], ['angles', '0 0 0']]); return m; };
  test('one can be what fills a gap', () => {
    const p = make(); p.objects.length = 0; p.box([-8, -4, -144], [8, 4, 144]);
    expect(run(cracked(), { instance: () => p.data() }).report.message).toBe('The map does not leak.');
  });
  test('a missing one: gaps close to it are left alone and listed', () => {
    const { report } = run(cracked(), { instance: () => undefined });
    expect(report.patches).toEqual([]);
    expect(report.holes.length).toBeGreaterThan(0); expect(report.holes.every((h) => h.missing === 'plug.vmf')).toBe(true);
    expect(report.message).toContain('plug.vmf');
    const wide = make(); swap(wide, 1, [[[512, -16, -16], [528, 200, 272]], [[512, 264, -16], [528, 528, 272]]]); wide.ent('func_instance', [520, 232, 128], [['file', 'wall.vmf']]);
    const r = run(wide, { instance: () => undefined }).report;
    expect(r.holes[0].missing).toBe('wall.vmf'); expect(r.message).toContain('wall.vmf could not be read');
  });
});

describe('what vbsp takes for solid', () => {
  test('glass does not seal, a fence does, and so does a material the game lacks', async () => {
    const kind = async (t: string) => sealKind(await readVMT(t, async () => null), t);
    expect(await kind('LightmappedGeneric { $translucent 1 }')).toBe('clear');
    expect(await kind('LightmappedGeneric { $alphatest 1 }')).toBe('holey');
    expect(await kind('LightmappedGeneric { }')).toBe('solid');
    const glass = await readVMT('Refract { $refractamount .1 }', async () => null);
    expect(sealKind(glass, '')).toBe('solid'); expect(sealKind(glass, '', true)).toBe('clear');
    const m = make({ 1: 'X/PANE' }), of = (k?: ReturnType<typeof sealKind>) => run(m, { material: (n) => n === 'X/PANE' ? k : 'solid' }).report.message;
    expect(of('holey')).toBe('The map does not leak.'); expect(of(undefined)).toBe('The map does not leak.'); expect(of('clear')).not.toBe('The map does not leak.');
  });
  test('a gap that only leads into columns without a brush does not leak', () => {
    const m = make(); m.objects.length = 0;
    // The room ends right at the edge of a column.
    m.box([496, 0, 0], [512, 512, 256]); m.box([1008, 0, 0], [1024, 512, 100]); m.box([1008, 0, 104], [1024, 512, 256]);
    m.box([496, -16, -16], [1024, 0, 272]); m.box([496, 512, -16], [1024, 528, 272]); m.box([496, 0, -16], [1024, 512, 0]); m.box([496, 0, 256], [1024, 512, 272]);
    m.ent('info_player_start', [700, 256, 32]);
    expect(seal(m.data(), { column: 1024 }).report.message).toBe('The map does not leak.');
    expect(seal(m.data(), { column: 4096 }).report.patches).toHaveLength(1);
  });
  test('but around the world the columns are open', () => {
    // Nothing reaches below x = 0, so the column there is not between others.
    const m = make(); swap(m, 0, []); for (const i of [2, 3]) expect(geoOf(m.walls[i]).box.min[0]).toBe(0);
    expect(run(m).report.holes).toHaveLength(1);
    // A wall of func_detail there puts the column between others.
    const d = make(), e = d.ent('func_detail'); d.objects[d.objects.indexOf(d.walls[0])] = { ...d.walls[0], parent: e.uid };
    expect(run(d).report.message).toBe('The map does not leak.');
  });
});

describe('faces that only see the void', () => {
  /** Which way the found faces of a brush point, such as '-x +z'. */
  const ways = (m: Room, s: Solid, opts: SealOpts = {}) => { const r = voidFaces(m.data(), { column: 1024, ...opts }); expect(r.sealed).toBe(true); return (r.faces.get(s) ?? []).map((i) => { const n = geoOf(s).planes[i].n, a = n.findIndex((x) => Math.abs(x) > 0.9); return (n[a] > 0 ? '+' : '-') + 'xyz'[a]; }).sort().join(' '); };
  test('are the outer ones of a room, and never an inner one', () => {
    const m = make(); expect(ways(m, m.walls[0])).toBe('+z -x -y -z +y'.split(' ').sort().join(' ')); expect(ways(m, m.walls[4])).toBe('-z'); expect(ways(m, m.walls[5])).toBe('+z');
  });
  test('a face that is partly inside stays', () => {
    // The floor reaches under the wall and out, and the side of the pillar goes through the roof.
    const m = make(), [pillar] = [m.box([200, 200, 0], [232, 232, 400])]; m.objects.splice(m.objects.indexOf(m.walls[5]), 1);
    const roof = [[[0, 0, 256], [200, 512, 272]], [[232, 0, 256], [512, 512, 272]], [[200, 0, 256], [232, 200, 272]], [[200, 232, 256], [232, 512, 272]]].map(([a, b]) => m.box(a as Vec3, b as Vec3));
    expect(ways(m, pillar)).toBe('+z'); expect(ways(m, roof[0])).toBe('+z');
  });
  test('func_detail counts, other brush entities, tool textures, terrain and what stands against a wall do not', () => {
    const m = make({ 4: SKY }), d = m.ent('func_detail'), door = m.ent('func_door');
    const out = m.box([700, 0, 0], [716, 16, 16], BRICK, d.uid), far = m.box([800, 0, 0], [816, 16, 16], BRICK, door.uid), crate = m.box([10, 10, 0], [42, 42, 32]);
    expect(ways(m, out).split(' ')).toHaveLength(6); expect(ways(m, far)).toBe(''); expect(ways(m, crate)).toBe(''); expect(ways(m, m.walls[4])).toBe('');
    const land = make(); land.objects[land.objects.indexOf(land.walls[4])] = land.walls[4] = { ...land.walls[4], sides: land.walls[4].sides.map((x, i) => i ? x : { ...x, disp: newDisp(geoOf(land.walls[4]).faces[i], 2) }) } as Solid;
    land.box([-16, -16, -32], [528, 528, -16]); expect(ways(land, land.walls[4])).toBe('');
  });
  test('an empty closed room beside the map keeps its textures', () => {
    const m = make(); const side = m.box([528, -16, -16], [800, 528, 0]); m.box([528, -16, 256], [800, 528, 272]); m.box([784, -16, 0], [800, 528, 256]); m.box([528, -16, 0], [784, 0, 256]); m.box([528, 512, 0], [784, 528, 256]);
    expect(ways(m, side)).not.toContain('+z'); expect(ways(m, m.walls[1])).not.toContain('+x');
  });
  test('a map that leaks has none', () => {
    const m = make(); m.objects.splice(m.objects.indexOf(m.walls[5]), 1); const r = voidFaces(m.data(), { column: 1024 });
    expect(r.sealed).toBe(false); expect(r.faces.size).toBe(0); expect(r.report.holes.length).toBeGreaterThan(0);
  });
  test('the way out leaves a map where its wall is missing', () => {
    for (let i = 0; i < 6; i++) {
      const m = make(), b = geoOf(m.walls[i]).box; m.objects.splice(m.objects.indexOf(m.walls[i]), 1);
      const path = voidFaces(m.data(), { column: 1024 }).report.holes.find((h) => h.path)!.path!, e = exitOf(m.data(), path)!;
      for (let a = 0; a < 3; a++) { expect(e.at[a]).toBeGreaterThan(b.min[a] - 48); expect(e.at[a]).toBeLessThan(b.max[a] + 48); expect(e.eye[a]).toBeGreaterThan(LO[a] - 1); expect(e.eye[a]).toBeLessThan(HI[a] + 1); }
    }
  });
});
