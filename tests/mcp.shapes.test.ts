import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const WALL = 'concrete/concrete_modular_wall001a';
const start = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n';
type V = [number, number, number];

describe.skipIf(!GAME)('shapes for AI apps', () => {
  let r: Rig, dir: string, W = WALL;
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} ${JSON.stringify(a).slice(0, 200)}: ${x.text}`).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} should have failed: ${x.text}`).toBe(true); return x.text; };
  const box = async (min: V, max: V, more: object = {}): Promise<number> => (await ok('create', { items: [{ min, max, material: W, ...more }] })).objects[0].id;
  const look = (id: number | string) => ok('inspect', { target: id });
  const steps = async () => (await ok('map_info')).recent_changes.length as number;
  const total = async (ids: number[]) => { let n = 0; for (const i of ids) n += (await look(i)).volume; return n; };
  /** An overlay flat on the top (z) or the south side (y) of something. */
  const overlay = async (at: V, side: number, up = true) => (await ok('create', { items: [{ class: 'info_overlay', at, keys: { material: 'signage/signage_exit', sides: String(side), BasisOrigin: at.join(' '), BasisU: '1 0 0', BasisV: up ? '0 1 0' : '0 0 1', BasisNormal: up ? '0 0 1' : '0 -1 0', StartU: '0', EndU: '1', StartV: '0', EndV: '1', uv0: '-8 -8 0', uv1: '-8 8 0', uv2: '8 8 0', uv3: '8 -8 0', RenderOrder: '0' } }] })).objects[0].id as number;
  const sideOf = (o: any, f: string) => o.faces.find((x: any) => x.faces === f).side as number;
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')); writeFileSync(path.join(dir, 'shapes.vmf'), start); r = await rig(path.join(dir, 'shapes.vmf')); await letIn(r); await r.page.keyboard.press('Escape');
    const m = (await ok('search_assets', { kind: 'material', query: 'concrete wall' })).materials; if (!m.includes(WALL)) W = m[0];
  }, 90000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 30000);

  afterEach(async () => { let n = 0; while (n++ < 30 && !(await r.call('undo')).error); });

  test('inspect tells the real shape', async () => {
    const a = await look(await box([0, 0, 0], [64, 64, 32])); expect(a.volume).toBe(64 * 64 * 32); expect(a.corners.length).toBe(8); expect(a.shape).toBeUndefined();
    expect(a.face_corners[sideOf(a, 'top')].map((i: number) => a.corners[i][2])).toEqual([32, 32, 32, 32]);
    const w = await look(await box([100, 0, 0], [164, 64, 32], { shape: 'wedge' })); expect(w).toMatchObject({ shape: 'not a box', volume: 64 * 64 * 16 }); await ok('undo', { steps: 2 });
  });

  test('create takes corners, floor plans, arches and scales', async () => {
    const p = await ok('create', { items: [{ points: [[0, 0, 0], [64, 0, 0], [64, 64, 0], [0, 64, 0], [16, 16, 64], [48, 16, 64], [48, 48, 64], [16, 48, 64]], material: W, texture_scale: 0.5 }] });
    const o = await look(p.objects[0].id); expect(o.corners.length).toBe(8); expect(o.faces.length).toBe(6); expect(o.faces[0].texture_scale).toEqual([0.5, 0.5]);
    expect(await bad('create', { items: [{ points: [[0, 0, 0], [64, 0, 0], [0, 64, 0], [0, 0, 64], [8, 8, 8]] }] })).toMatch(/\[8, 8, 8\] is not a corner/);
    expect(await bad('create', { items: [{ points: [[0, 0, 0], [64, 0, 0], [0, 64, 0], [64, 64, 0]] }] })).toMatch(/solid shape/);
    const L = [[0, 0], [256, 0], [256, 64], [64, 64], [64, 256], [0, 256]], f = await ok('create', { items: [{ outline: L, from: 200, to: 216, material: W, faces: { bottom: 'tools/toolsnodraw' } }] });
    const ids = f.objects.map((x: any) => x.id); expect(ids.length).toBe(2); expect(await total(ids)).toBe((256 * 64 + 64 * 192) * 16); const g = await Promise.all(ids.map(look)); expect(g[0].group).toBeGreaterThan(0); expect(g[1].group).toBe(g[0].group);
    const side = await ok('create', { items: [{ outline: [[0, 0], [64, 0], [0, 64]], from: 0, to: 16, axis: 'y', material: W }] }); expect(side.objects[0]).toMatchObject({ min: [0, 0, 0], max: [64, 16, 64] });
    expect(await bad('create', { items: [{ outline: [[0, 0], [64, 64], [64, 0], [0, 64]], from: 0, to: 16 }] })).toMatch(/crosses/);
    expect(await bad('create', { items: [{ outline: L, from: 0, to: 0 }] })).toMatch(/at least 1 unit/);
    for (const axis of ['x', 'y']) {
      const a = await ok('create', { items: [{ min: [1000, 0, 0], max: axis === 'x' ? [1016, 256, 256] : [1256, 16, 256], shape: 'arch', axis, sides: 6, wall: 32, material: W }] }); expect(a.objects.length).toBe(6);
      for (const x of a.objects) { expect(x.min[2], 'the bend is on top').toBeGreaterThanOrEqual(127.9); expect(x.max[2]).toBeLessThanOrEqual(256.01); expect(x.max[axis === 'x' ? 0 : 1] - x.min[axis === 'x' ? 0 : 1]).toBeCloseTo(16, 2); }
      const cone = await ok('create', { items: [{ min: [0, 0, 900], max: [100, 100, 1000], shape: 'spike', axis, material: W }] }), c = await look(cone.objects[0].id), k = axis === 'x' ? 0 : 1; expect(c.corners.filter((v: V) => Math.abs(v[k] - 100) < 0.01).length).toBe(1); await ok('undo', { steps: 2 });
    }
    expect((await ok('create', { items: [{ min: [0, 0, 0], max: [128, 128, 16], shape: 'arch', degrees: 360, sides: 12, material: W }] })).objects.length).toBe(12);
    expect(await bad('create', { items: [{ min: [0, 0, 0], max: [64, 64, 64], shape: 'wedge', axis: 'x' }] })).toMatch(/facing/);
    await ok('undo', { steps: 4 }); expect((await ok('map_info')).world_brushes).toBe(0);
  }, 30000);

  test('entities stand on surfaces, and paths link up', async () => {
    await box([0, 0, -16], [512, 512, 0]); await box([0, 512, 0], [512, 528, 256]); const n = await steps();
    const l = await ok('create', { items: [{ class: 'prop_weighted_cube', name: 'cube', at: [100, 100, 100], against: 'floor' }, { class: 'prop_floor_button', at: [300, 100, 64], against: 'floor' }, { class: 'prop_indicator_panel', name: 'panel', at: [100, 300, 100], against: 'north', face_out: true }, { class: 'light', name: 'mark', at: [200, 200, 50], against: 'floor' }] });
    const at = Object.fromEntries(l.objects.map((o: any) => [o.name ?? o.class, o.at])); expect(at.cube[2], 'the cube is not half in the floor').toBeGreaterThan(10); expect(at.prop_floor_button).toEqual([300, 100, 0]); expect(at.panel, 'its model lies behind its origin, and must not end up in the wall').toEqual([100, 510, 100]); { const b = (await look('panel')).bounds; expect(b.max[1]).toBeLessThanOrEqual(512.05); } expect(at.mark[2]).toBeGreaterThan(0);
    expect((await look('panel')).keys.angles).toBe('0 270 0'); expect(await steps()).toBe(n + 1);
    expect(await bad('create', { items: [{ class: 'info_target', at: [100, 100, 100], against: 'ceiling' }] })).toMatch(/nothing above/);
    expect(await bad('create', { items: [{ min: [0, 0, 0], max: [8, 8, 8], against: 'floor' }] })).toMatch(/point entities/);
    const p = await ok('create', { items: [{ class: 'path_track', name: 'train', points: [[0, 0, 64], [128, 0, 64], [128, 128, 64]], closed: true }, { class: 'move_rope', points: [[0, 0, 200], [100, 0, 200], [200, 0, 200]] }] });
    expect(p.objects.map((o: any) => `${o.class} ${o.name}`)).toEqual(['path_track train_1', 'path_track train_2', 'path_track train_3', 'move_rope rope_1', 'keyframe_rope rope_2', 'keyframe_rope rope_3']);
    expect((await look('train_3')).keys.target).toBe('train_1'); expect((await look('rope_1')).keys.NextKey).toBe('rope_2'); expect((await look('rope_3')).keys.NextKey || '').toBe('');
    expect((await ok('create', { items: [{ class: 'path_track', name: 'train', points: [[0, 0, 0], [9, 0, 0]] }] })).objects.map((o: any) => o.name)).toEqual(['train_4', 'train_5']);
    await ok('undo', { steps: 5 });
  }, 40000);

  test('cut makes halves, slices and tilted ends', async () => {
    const id = await box([0, 0, 0], [128, 64, 64]), a = await ok('cut', { target: id, axis: 'x', at: 32 }); expect(a.objects.length).toBe(2); expect(a.objects[0]).toMatchObject({ id, min: [32, 0, 0], max: [128, 64, 64] }); expect(a.objects[1]).toMatchObject({ min: [0, 0, 0], max: [32, 64, 64] }); await ok('undo');
    expect((await ok('cut', { target: id, axis: 'x', keep: 'lower' })).objects).toMatchObject([{ id, min: [0, 0, 0], max: [64, 64, 64] }]); await ok('undo');
    expect((await ok('cut', { target: id, axis: 'x', keep: 'higher', at: 100 })).objects).toMatchObject([{ min: [100, 0, 0], max: [128, 64, 64] }]); await ok('undo');
    const s = await ok('cut', { target: id, axis: 'x', pieces: 4, material: 'tools/toolsnodraw' }); expect(s.objects.map((o: any) => o.max[0]).sort((p: number, q: number) => p - q)).toEqual([32, 64, 96, 128]); expect(s.objects[0].materials).toContain('tools/toolsnodraw'); await ok('undo');
    for (const how of [{ points: [[64, 0, 64], [128, 0, 0], [64, 64, 64]] }, { normal: [1, 0, 1], through: [64, 0, 64] }]) { const t = await ok('cut', { target: id, ...how, keep: 'lower' }), o = await look(id); expect(t.objects.length).toBe(1); expect(o.volume).toBe(64 * 64 * 96); expect(o.corners).toContainEqual([128, 0, 0]); await ok('undo'); }
    expect(await bad('cut', { target: id, axis: 'x', at: 500 })).toMatch(/does not pass/); expect(await bad('cut', { target: id })).toMatch(/Give one of these/); expect(await bad('cut', { target: id, points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]] })).toMatch(/one line/);
    expect(await look(id)).toMatchObject({ min: [0, 0, 0], max: [128, 64, 64] }); await ok('undo');
  }, 30000);

  test('cut_hole opens a wall and keeps what is on it', async () => {
    const id = await box([0, 0, 0], [256, 16, 128]), o = await look(id), right = await overlay([224, 0, 64], sideOf(o, 'south'), false), mid = await overlay([128, 0, 100], sideOf(o, 'south'), false), n = await steps();
    const h = await ok('cut_hole', { target: id, min: [96, -8, 0], max: [160, 24, 112] }), ids = h.objects.map((x: any) => x.id); expect(ids).toContain(id); expect(ids.length).toBe(3); expect(await total(ids)).toBe((256 * 128 - 64 * 112) * 16); expect(await steps()).toBe(n + 1);
    const on = async (i: number) => String((await look(i)).keys.sides).split(' ').filter(Boolean), all = (await Promise.all(ids.map(look))).flatMap((x: any) => x.faces.map((f: any) => String(f.side)));
    for (const x of await on(right)) expect(all).toContain(x); expect((await on(right)).length).toBeGreaterThan(0); expect([...new Set(h.objects.flatMap((x: any) => x.materials))]).toEqual([W.toLowerCase()]);
    void mid; await ok('undo'); expect(await look(id)).toMatchObject({ max: [256, 16, 128] });
    expect(await bad('cut_hole', { target: id, min: [96, 100, 0], max: [160, 200, 112] })).toMatch(/nothing to cut/); expect(await bad('cut_hole', { target: id })).toMatch(/where the hole goes/);
    const round1 = await ok('cut_hole', { target: id, min: [96, 0, 32], max: [160, 16, 96], shape: 'cylinder', axis: 'y', sides: 8, material: 'tools/toolsblack' }); expect(await total(round1.objects.map((x: any) => x.id))).toBeLessThan(256 * 128 * 16); expect(round1.objects.some((x: any) => x.materials.includes('tools/toolsblack'))).toBe(true); await ok('undo');
    const by = await box([200, -16, 0], [300, 32, 64]), b = await ok('cut_hole', { target: id, by, delete_cutter: true }); expect(await total(b.objects.map((x: any) => x.id))).toBe((256 * 128 - 56 * 64) * 16); expect(await bad('inspect', { target: by })).toMatch(/numbered/); await ok('undo', { steps: 5 });
  }, 30000);

  test('reshape moves corners, pushes faces, hollows and merges', async () => {
    const a = await box([0, 0, 0], [64, 64, 64]), b = await box([64, 0, 0], [128, 64, 64]);
    await ok('reshape', { target: [a, b], action: 'corners', moves: [{ from: [64, 0, 64], by: [0, 0, 32] }, { from: [64, 64, 64], to: [64, 64, 96] }] }); expect((await look(a)).volume + (await look(b)).volume).toBe(128 * 64 * 80); expect((await look(a)).max[2]).toBe(96); await ok('undo');
    expect(await bad('reshape', { target: a, action: 'corners', moves: [{ from: [0, 0, 64], to: [48, 48, 16] }] })).toMatch(/dents|flat/); expect(await bad('reshape', { target: a, action: 'corners', moves: [{ from: [1, 2, 3], by: [0, 0, 8] }] })).toMatch(/No corner is at \[1, 2, 3\].*\[0, 0, 0\]/);
    await ok('reshape', { target: a, action: 'corners', add: [[32, 32, 96]] }); expect((await look(a)).corners.length).toBe(9); await ok('undo');
    const top = await overlay([32, 32, 64], sideOf(await look(a), 'top')); await ok('reshape', { target: [a, b], action: 'push_face', face: 'top', by: -16 }); expect((await look(a)).max[2]).toBe(48); expect((await look(top)).keys.origin, 'the overlay stays on the face').toBe('32 32 48'); await ok('undo');
    expect((await ok('reshape', { target: a, action: 'push_face', face: sideOf(await look(a), 'west'), to: -36 })).objects[0].min[0]).toBe(-36); await ok('undo');
    expect((await ok('reshape', { target: a, action: 'push_face', face: 'east', by: 8 })).notes.join()).toMatch(/overlaps brush/); await ok('undo'); expect(await bad('reshape', { target: a, action: 'push_face', face: 'east', by: -64 })).toMatch(/vanish/); expect(await bad('reshape', { target: a, action: 'push_face', face: 'east', by: 8, wall: 4 })).toMatch(/goes with action hollow/);
    expect((await ok('reshape', { target: [a, b], action: 'merge' })).objects).toMatchObject([{ id: a, max: [128, 64, 64] }]); expect((await look(top)).keys.sides, 'the overlay follows the merge').toBe(String(sideOf(await look(a), 'top'))); await ok('undo');
    await ok('edit', { items: [{ target: b, material: 'tools/toolsblack' }] }); expect(await bad('reshape', { target: [a, b], action: 'merge' })).toMatch(/lose one of its materials/); expect(await bad('reshape', { target: [a, b], action: 'merge', any_that_fit: true })).toMatch(/look the same/); await ok('reshape', { target: [a, b], action: 'merge', ignore_materials: true }); await ok('undo', { steps: 2 });
    const c = await box([400, 0, 0], [464, 64, 64]); expect(await bad('reshape', { target: [a, b, c], action: 'merge' })).toMatch(/any_that_fit/); expect((await ok('reshape', { target: [a, b, c], action: 'merge', any_that_fit: true })).objects).toMatchObject([{ id: a, max: [128, 64, 64] }]); expect((await look(c)).id).toBe(c); await ok('undo');
    const h = await ok('reshape', { target: c, action: 'hollow', wall: 8 }), ids = h.objects.map((x: any) => x.id); expect(ids).toContain(c); expect(ids.length).toBe(6); expect(await total(ids)).toBe(64 ** 3 - 48 ** 3); expect((await look(ids[0])).group).toBeGreaterThan(0); await ok('undo');
    const o = await ok('reshape', { target: c, action: 'hollow', wall: 8, outside: true }); expect(await total(o.objects.map((x: any) => x.id))).toBe(80 ** 3 - 64 ** 3); await ok('undo'); expect(await bad('reshape', { target: c, action: 'hollow', wall: 40 })).toMatch(/do not fit/);
    const pipe = await box([600, 0, 0], [728, 128, 256], { shape: 'cylinder', sides: 8 }), v = (await look(pipe)).volume, w = await ok('reshape', { target: pipe, action: 'hollow', wall: 16, open: ['top', 'bottom'] }); expect(w.objects.length).toBe(8); for (const x of w.objects) expect([x.min[2], x.max[2]]).toEqual([0, 256]); expect(await total(w.objects.map((x: any) => x.id))).toBeLessThan(v * 0.5);
    await ok('undo', { steps: 6 }); expect((await ok('map_info')).world_brushes).toBe(0);
  }, 60000);

  test('transform takes overlays along and gives exact sizes', async () => {
    const id = await box([0, 0, 0], [64, 64, 64]), lay = await overlay([32, 32, 64], sideOf(await look(id), 'top')), at = async () => (await look(lay)).keys;
    const m = await ok('transform', { target: id, move: [128, 0, 32] }); expect(m.notes.join()).toMatch(/overlay.*went along/); expect(await at()).toMatchObject({ origin: '160 32 96' }); await ok('undo'); expect((await at()).origin).toBe('32 32 64');
    const c = await ok('transform', { target: id, move: [0, 0, 100], copies: 1 }), twin = c.objects.find((o: any) => o.brush), lay2 = c.objects.find((o: any) => o.class === 'info_overlay'); expect((await look(lay2.id)).keys.sides).toBe(String(sideOf(await look(twin.id), 'top'))); await ok('undo');
    const other = await box([64, 0, 0], [128, 64, 64]); await ok('transform', { target: lay, move: [64, 0, 0] }); expect((await at()).sides, 'put on the brush under it').toBe(String(sideOf(await look(other), 'top'))); expect((await ok('transform', { target: lay, move: [0, 0, 50] })).notes.join()).toMatch(/No surface/); await ok('undo', { steps: 4 });
    const e = await box([8, 8, 8], [72, 40, 40]), size = async (a: object) => { const o = (await ok('transform', { target: e, ...a })).objects[0]; await ok('undo'); return [o.min, o.max]; };
    expect(await size({ size: [100, null, 16] })).toEqual([[8, 8, 8], [108, 40, 24]]); expect(await size({ size: [100, null, null], hold: 'high' })).toEqual([[-28, 8, 8], [72, 40, 40]]); expect(await size({ bounds: { min: [0, 0, 0], max: [48, 24, 12] } })).toEqual([[0, 0, 0], [48, 24, 12]]);
    expect(await size({ snap: 'each', grid: 16 })).toEqual([[16, 16, 16], [80, 48, 48]]); expect(await size({ snap: 'corners', grid: 16 })).toEqual([[16, 16, 16], [80, 48, 48]]); expect(await size({ size: [10, 10, 10], to: [0, 0, 0] })).toEqual([[-5, -5, -5], [5, 5, 5]]);
    await ok('transform', { target: e, lean: { side: 'top', by: [32, 0, 0] } }); const l = await look(e); expect(l.volume).toBe(64 * 32 * 32); expect(l.corners).toContainEqual([40, 8, 40]); expect(l.corners).toContainEqual([8, 8, 8]); await ok('undo');
    expect(await bad('transform', { target: e, lean: { side: 'top', by: [0, 0, 8] } })).toMatch(/must be 0 on z/); expect(await bad('transform', { target: e, size: [1, 1, 1], copies: 2 })).toMatch(/does not work with copies/); expect(await bad('transform', { target: e })).toMatch(/Say what to do/); expect(await bad('transform', { target: e, snap: 'corners', grid: 512 })).toMatch(/smaller grid/);
    expect((await ok('transform', { target: e, rotate: { degrees: 30 } })).notes.join()).toMatch(/whole numbers/); await ok('undo');
    const wedge = await box([200, 0, 0], [264, 64, 64], { shape: 'wedge', facing: 'east' }); expect((await ok('transform', { target: e, to: [180, 24, 60] })).notes ?? [], 'above the slope is no overlap').toEqual([]); await ok('undo'); expect((await ok('transform', { target: e, to: [250, 24, 20] })).notes.join()).toMatch(new RegExp(`overlaps brush #${wedge}`)); 
  }, 60000);

  test('things rest on what is below or beside them', async () => {
    await box([0, 0, -16], [512, 512, 0]); const a = await box([0, 0, 40], [64, 64, 72]), b = await box([16, 16, 100], [48, 48, 132]); await ok('create', { items: [{ class: 'info_target', name: 'lost', at: [2000, 0, 0] }] });
    const x = await ok('transform', { target: [b, a, 'lost'], rest_on: 'floor' }); expect(await look(a)).toMatchObject({ min: [0, 0, 0] }); expect((await look(b)).min[2], 'on the other one').toBe(32); expect(x.notes.join()).toMatch(/Nothing is under lost/); expect(x.rested[1]).toMatchObject({ moved: 68, on: `brush #${a}` }); await ok('undo'); expect((await look(a)).min[2]).toBe(40);
    expect(await bad('transform', { target: 'lost', rest_on: 'floor' })).toMatch(/nothing under/); await box([300, 0, 0], [316, 512, 128]); expect((await ok('transform', { target: a, rest_on: 'east' })).objects[0].max[0]).toBe(300); await ok('undo', { steps: 6 });
  }, 30000);

  test('copies get their own names, and groups move whole', async () => {
    await ok('create', { items: [{ class: 'logic_relay', name: 'r', at: [0, 0, 0] }, { class: 'func_door', name: 'd', min: [0, 0, 0], max: [64, 16, 64], material: W }] }); await ok('connect', { items: [{ from: 'r', output: 'OnTrigger', to: 'd', input: 'Open' }] });
    await ok('transform', { target: ['r', 'd'], move: [0, 100, 0], copies: 3, new_names: true, group_copies: true }); expect((await ok('find', { name: 'd*' })).objects.map((o: any) => o.name).sort()).toEqual(['d', 'd_2', 'd_3', 'd_4']); expect((await look('r_3')).outputs[0].to).toBe('d_3');
    const g = (await look('r')).group; expect(g).toBeGreaterThan(0); expect((await look('r_3')).group).toBe(g); await ok('transform', { target: 'r', whole_groups: true, move: [0, 0, 8] }); expect((await look('d_4')).bounds.min).toEqual([0, 300, 8]); expect((await look('r')).at).toEqual([0, 0, 8]); await ok('undo', { steps: 2 });
    expect((await ok('transform', { target: ['r', 'd'], move: [0, 100, 0], copies: 1 })).notes.join()).toMatch(/new_names/); await ok('undo');
    const t = await ok('transform', { target: 'd', move: [100, 0, 0], rotate: { degrees: 45 }, copies: 2, turn_in_place: true }), mid = t.objects.map((o: any) => [0, 1].map((i) => Math.round((o.min[i] + o.max[i]) / 2))); expect(mid).toEqual([[132, 8], [232, 8]]); await ok('undo', { steps: 3 });
  }, 30000);

  test('arrange lines up and spaces out', async () => {
    const l = [await box([0, 0, 0], [16, 16, 16]), await box([40, 5, 8], [72, 21, 40]), await box([200, 9, 0], [216, 25, 16])], mins = (x: any, i: number) => Object.fromEntries(x.objects.map((o: any) => [o.id, o.min[i]]));
    expect(mins(await ok('arrange', { target: l, axis: 'y', line_up: 'low' }), 1)).toEqual({ [l[0]]: 0, [l[1]]: 0, [l[2]]: 0 }); await ok('undo'); const h = await ok('arrange', { target: l, axis: 'z', line_up: 'high', to: l[1] }); expect(h.objects.map((o: any) => o.max[2])).toEqual([40, 40]); await ok('undo');
    expect(mins(await ok('arrange', { target: l, axis: 'x', even_gaps: true }), 0)).toEqual({ [l[0]]: 0, [l[1]]: 92, [l[2]]: 200 }); await ok('undo'); expect(mins(await ok('arrange', { target: l, axis: 'x', gap: 4 }), 0)).toEqual({ [l[0]]: 0, [l[1]]: 20, [l[2]]: 56 }); await ok('undo');
    expect(await bad('arrange', { target: l[0], axis: 'x', line_up: 'low' })).toMatch(/two or more/); expect(await bad('arrange', { target: l, axis: 'x' })).toMatch(/Say how/); await ok('undo', { steps: 3 });
  }, 30000);

  test('things fall for real, in one step of the AI', async () => {
    await box([-256, -256, -16], [256, 256, 0]); await ok('create', { items: [{ class: 'prop_weighted_cube', name: 'cube', at: [0, 0, 120], angles: '20 10 5' }, { class: 'logic_relay', name: 'still', at: [0, 0, 50] }] }); const n = await steps();
    const f = await ok('let_fall', { target: ['cube', 'still'] }); expect(f.objects.length).toBe(1); expect(f.objects[0].at[2]).toBeLessThan(40); expect(f.objects[0].at[2]).toBeGreaterThan(10); expect(f.notes.join()).toMatch(/still.*did not move/);
    const h = (await ok('map_info')).recent_changes; expect(h.length).toBe(Math.min(8, n + 1)); expect(h.at(-1)).toMatch(/^Drop with physics \(Claude\)$/); await ok('undo'); expect((await look('cube')).at).toEqual([0, 0, 120]); expect(await bad('let_fall', { target: 'still' })).toMatch(/can fall/); await ok('undo', { steps: 2 });
  }, 60000);

  test('brush entities, gates, terrain and overlays over a hole', async () => {
    const door = (await ok('create', { items: [{ class: 'func_door', name: 'door', min: [0, 0, 0], max: [128, 16, 128], material: W }] })).objects[0].id; await ok('cut', { target: 'door', axis: 'x' }); expect((await look(door)).brushes.length).toBe(2); await ok('undo');
    await ok('cut_hole', { target: 'door', min: [32, 0, 32], max: [96, 16, 96] }); expect((await look('door')).brushes.length).toBe(4); expect((await ok('map_info')).world_brushes).toBe(0);
    const w = await box([0, 100, 0], [256, 116, 128]), lay = await overlay([128, 100, 64], sideOf(await look(w), 'south'), false), h = await ok('cut_hole', { target: w, min: [64, 90, 0], max: [192, 130, 128] }); expect(h.notes.join()).toMatch(/No surface is under/);
    await ok('undo'); const c = await ok('cut', { target: w, axis: 'x' }), tops = (await Promise.all(c.objects.map((o: any) => look(o.id)))).map((o: any) => String(sideOf(o, 'south'))); expect((await look(lay)).keys.sides.split(' ').sort(), 'half on each').toEqual(tops.sort());
    expect(await bad('cut', { target: 'nobody', axis: 'x' })).toMatch(/named "nobody"/); await ok('create', { items: [{ class: 'light', name: 'lamp', at: [0, 0, 300] }] }); expect(await bad('cut', { target: 'lamp', axis: 'x' })).toMatch(/not made of brushes/);
    await ok('create', { items: [{ class: 'logic_branch', name: 'g_a', at: [0, 0, 500] }, { class: 'logic_branch', name: 'g_b', at: [0, 0, 500] }, { class: 'logic_branch_listener', name: 'g', at: [0, 0, 500], keys: { Branch01: 'g_a', Branch02: 'g_b' } }] });
    expect(await bad('transform', { target: 'g_a', move: [8, 0, 0] })).toMatch(/hidden part of the logic gate g /); await ok('transform', { target: 'g', move: [8, 0, 0] }); expect((await look('g_a')).keys.origin, 'its parts go along').toBe('8 0 500');
    const land = await box([1000, 0, 0], [1128, 128, 16]); await ok('terrain', { target: land, action: 'make', faces: ['top'], power: 2 }); expect((await ok('cut', { target: land, axis: 'x' })).notes.join()).toMatch(/Terrain/); await ok('undo'); expect(await bad('cut_hole', { target: land, min: [1032, 32, 0], max: [1064, 64, 16] })).toMatch(/terrain on it/);
  }, 30000);

  test('pictures of the shapes', async () => {
    const a = await box([0, 0, 0], [384, 16, 256]); const w = (await ok('cut_hole', { target: a, min: [32, 0, 0], max: [96, 16, 112] })).objects.map((o: any) => o.id); await ok('cut_hole', { target: w, min: [160, 0, 96], max: [256, 16, 192], shape: 'cylinder', axis: 'y', sides: 12, material: 'tools/toolsblack' });
    await ok('create', { items: [{ min: [0, 200, 0], max: [192, 232, 192], shape: 'arch', axis: 'y', sides: 10, material: W }, { min: [250, 200, 0], max: [378, 328, 160], shape: 'cylinder', sides: 12, material: W }, { outline: [[450, 0], [700, 0], [700, 60], [510, 60], [510, 250], [450, 250]], from: 0, to: 40, material: W }] });
    const cyl = (await ok('find', { near: [314, 264, 80], radius: 10, kind: 'brush' })).objects[0].id; await ok('reshape', { target: cyl, action: 'hollow', wall: 12, open: ['top', 'bottom'] });
    await ok('select', { target: [] }); const p = await r.call('screenshot', { shots: [{ from: [350, -420, 260], at: [340, 60, 90] }, { from: [320, 700, 420], at: [320, 120, 60] }], bright: true, game_look: false }); expect(p.error, p.text).toBe(false); if (process.env.SHOT) p.images.forEach((x, i) => writeFileSync(process.env.SHOT! + i + '.jpg', Buffer.from(x, 'base64')));
  }, 40000);

  test('overlays follow pushed and falling brushes', async () => {
    await box([-512, -512, -16], [512, 512, 0]); const a = await box([0, 0, 100], [64, 64, 164]), b = await box([64, 0, 100], [128, 64, 164]), one = await overlay([20, 32, 164], sideOf(await look(a), 'top')), two = await overlay([64, 32, 164], sideOf(await look(a), 'top')), keys = async (i: number) => (await look(i)).keys;
    await ok('edit', { items: [{ target: two, keys: { sides: `${sideOf(await look(a), 'top')} ${sideOf(await look(b), 'top')}` } }] });
    const p = await ok('reshape', { target: [a, b], action: 'push_face', face: 'top', by: 16 }); expect(p.notes).toBeUndefined(); expect((await keys(two)).origin, 'lies on both faces').toBe('64 32 180'); await ok('undo'); expect((await keys(two)).origin).toBe('64 32 164');
    const n = await steps(), f = await ok('let_fall', { target: a }); expect(f.notes.join()).toMatch(/went along/); const t = await look(a); expect(t.max[2]).toBeLessThan(65); expect(Number((await keys(one)).origin.split(' ')[2])).toBeCloseTo(t.max[2], 1); expect(await steps()).toBe(Math.min(8, n + 1)); await ok('undo'); expect((await keys(one)).origin).toBe('20 32 164'); expect((await look(a)).min[2]).toBe(100);
    await ok('undo', { redo: true }); expect(Number((await keys(one)).origin.split(' ')[2])).toBeLessThan(65);
  }, 40000);

  test('the selection stays, a drag is left alone, and errors tell why', async () => {
    const floor = await box([-512, -512, -16], [512, 512, 0]), a = await box([0, 0, 0], [64, 64, 64]), sel = async () => (await ok('find', { in: 'selected' })).objects.map((o: any) => o.id); await ok('select', { target: a, move_view: false });
    await box([200, 0, 0], [264, 64, 64]); expect(await sel()).toEqual([a]); await ok('transform', { target: floor, copies: 1, move: [0, 0, 600] }); expect(await sel()).toEqual([a]); await ok('build_room', { min: [1000, 0, 0], max: [1128, 128, 128] }); expect(await sel()).toEqual([a]);
    expect(await bad('cut', { target: await box([0, 300, 0], [1, 301, 1]), axis: 'x', pieces: 64 })).toMatch(/fewer pieces/);
    const door = (await ok('create', { items: [{ class: 'func_door', name: 'door', min: [0, 100, 0], max: [64, 116, 64], material: W }] })).objects[0].id, leaf = (await look(door)).brushes[0]; expect((await ok('transform', { target: leaf.id ?? leaf, copies: 1, move: [0, 50, 0] })).notes.join()).toMatch(/world brushes/);
    // A pile that takes a while to settle, and the user grabs the box meanwhile.
    await ok('create', { items: Array.from({ length: 120 }, (_, i) => ({ class: 'prop_weighted_cube', name: 'c' + i, at: [-300 + (i % 3) * 20, -300 + (i % 2) * 20, 100 + i * 40], angles: `${i * 7} 20 30` })) }); await ok('select', { target: a }); await r.page.waitForTimeout(300); const m = r.page.mouse, done = r.call('let_fall', { target: 'c*' });
    await r.page.waitForTimeout(300); await m.move(842, 314); await m.down(); await m.move(842, 330, { steps: 3 }); await m.move(970, 314, { steps: 5 }); await r.page.waitForTimeout(6000); await m.up(); const x = await done; expect(x.error, 'nothing lands during a drag').toBe(true); expect(x.text).toMatch(/nothing moved/); expect((await look(a)).min[0]).toBeGreaterThan(0); expect((await look('c5')).at[2]).toBe(300); await ok('undo', { include_user: true });
  }, 60000);

  test('what the user locked stays as it is', async () => {
    const id = await box([0, 0, 0], [64, 64, 64]); await ok('select', { target: id }); await r.page.keyboard.press('k'); await expect.poll(async () => (await look(id)).locked).toBe(true);
    for (const [t, a] of [['transform', { target: id, move: [8, 0, 0] }], ['cut', { target: id, axis: 'x' }], ['cut_hole', { target: id, min: [0, 0, 0], max: [8, 8, 8] }], ['reshape', { target: id, action: 'push_face', face: 'top', by: 8 }], ['let_fall', { target: id }]] as const) expect(await bad(t, a)).toMatch(/locked/);
  }, 30000);
});
