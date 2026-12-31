import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Doc, originOf } from '../src/core/doc';
import { dist, type Vec3 } from '../src/core/math';
import { type Entity, keyOf, type Solid } from '../src/core/model';
import { geoOf } from '../src/core/solid';
import { sew } from '../src/core/terrain';
import { dice, facesOf, heights, looker, noise, resample, stroke } from '../src/mcp/more/land';
import { ground } from '../src/core/terrain';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const land = () => ground([0, 0, 0], [1024, 512, 0], 0, 'x/y', 0.25).map((s, i) => ({ ...s, uid: i + 1 }));
test('strokes, noise and resampling keep to their numbers', () => {
  const f = land().flatMap(facesOf); expect(stroke(f, { mode: 'raise', path: [[200, 256], [800, 256]], radius: 128, amount: 50, hard: 0, seed: 1 })).toBeGreaterThan(20);
  const see = looker(f); for (const x of [256, 512, 768]) expect(see(x, 256)!.z).toBeCloseTo(50, 3); expect(see(512, 450)!.z).toBeCloseTo(0, 6); expect(see(2000, 0)).toBeNull();
  const g = land().flatMap(facesOf); heights(g, { noise: { height: 100, size: 300, seed: 4 } }, undefined, 0);
  const a = looker(g), s = g[0], d = resample({ ...s.s.sides[s.i].disp!, ...{} }, s.poly, s.n, 2); expect(d.distances).toHaveLength(25); expect(a(100, 100)!.z).not.toBeCloseTo(0, 1);
  expect(noise(10, 20, 300, 4)).toBe(noise(10, 20, 300, 4)); expect(noise(10, 20, 300, 5)).not.toBe(noise(10, 20, 300, 4)); const r = dice(3), q = dice(3); for (let i = 0; i < 1000; i++) { const v = r(); expect(v).toBe(q()); expect(v >= 0 && v < 1).toBe(true); expect(Math.abs(noise(i * 7.3, -i * 3.1, 64, i))).toBeLessThanOrEqual(1); }
});

const box = (id: number, a: Vec3, b: Vec3, mat = 'tools/toolsnodraw') => {
  const [x, y, z] = a, [X, Y, Z] = b, p = [[[x, Y, Z], [X, Y, Z], [X, y, Z]], [[x, y, z], [X, y, z], [X, Y, z]], [[x, Y, Z], [x, y, Z], [x, y, z]], [[X, Y, z], [X, y, z], [X, y, Z]], [[X, Y, Z], [x, Y, Z], [x, Y, z]], [[X, y, z], [x, y, z], [x, y, Z]]];
  return `solid\n{\n"id" "${id}"\n${p.map((q, i) => `side\n{\n"id" "${id * 10 + i}"\n"plane" "${q.map((v) => `(${v.join(' ')})`).join(' ')}"\n"material" "${mat}"\n"uaxis" "[${i > 1 && i < 4 ? '0 1 0' : '1 0 0'} 0] 0.25"\n"vaxis" "[${i < 2 ? '0 -1 0' : '0 0 -1'} 0] 0.25"\n"lightmapscale" "16"\n}\n`).join('')}}\n`;
};
const ent = (id: number, k: Record<string, string>) => `entity\n{\n"id" "${id}"\n${Object.entries(k).map(([a, b]) => `"${a}" "${b}"`).join('\n')}\n}\n`;
// A room, 1024 wide, with a slot 8 units wide in its west wall.
const map = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n' + box(2, [-16, -16, -16], [1040, 1040, 0], 'dev/dev_measuregeneric01b') + box(3, [-16, -16, 512], [1040, 1040, 528]) + box(4, [-16, 0, 0], [0, 500, 512]) + box(5, [-16, 508, 0], [0, 1024, 512]) + box(6, [1024, 0, 0], [1040, 1024, 512]) + box(7, [-16, -16, 0], [1040, 0, 512]) + box(8, [-16, 1024, 0], [1040, 1040, 512])
  + box(9, [400, 2000, 0], [656, 2256, 64], 'dev/dev_measuregeneric01b') + '}\n'
  + ent(20, { classname: 'info_player_start', origin: '900 900 1' }) + ent(21, { classname: 'move_rope', targetname: 'r1', NextKey: 'r2', Slack: '200', origin: '100 100 400' }) + ent(22, { classname: 'keyframe_rope', targetname: 'r2', origin: '500 100 400' })
  + ent(23, { classname: 'path_track', targetname: 'p1', target: 'p2', origin: '0 800 64' }) + ent(24, { classname: 'path_track', targetname: 'p2', target: 'p3', origin: '100 800 64' }) + ent(25, { classname: 'path_track', targetname: 'p3', target: 'p1', origin: '100 900 64' }) + ent(26, { classname: 'path_track', targetname: 'p9', target: 'nope', origin: '0 0 64' });

describe.skipIf(!GAME)('Terrain tools in a running Mallet', () => {
  let r: Rig, dir = '';
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, x.text).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, x.text).toBe(true); return x.text; };
  /** The map as it is now, by way of a saved copy. */
  const now = async () => Doc.load(readFileSync((await ok('save')).file, 'latin1'));
  const solids = (d: Doc) => [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid'), lands = (d: Doc) => solids(d).filter((s) => s.sides.some((x) => x.disp));
  const z = (d: Doc, x: number, y: number) => looker(lands(d).flatMap(facesOf))(x, y)!;
  const history = async () => (await ok('map_info')).recent_changes as string[];
  beforeAll(async () => { dir = mkdtempSync(path.join(tmpdir(), 'mallet-land-')); const f = path.join(dir, 'land.vmf'); writeFileSync(f, map); r = await rig(f); writeFileSync(path.join(dir, 'plate.vmf'), 'world\n{\n"id" "1"\n"classname" "worldspawn"\n' + box(2, [-32, 480, -16], [-16, 520, 528]) + '}\n'); await letIn(r); await r.page.keyboard.press('Escape'); }, 120000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 60000);

  test('finds leaks and closes them', async () => {
    const a = await ok('find_leaks'); expect(a).toMatchObject({ sealed: false, small_gaps: [expect.objectContaining({ brush: 'tools/toolsnodraw' })] }); expect(a.message).toMatch(/one small gap. One brush would/); expect(await history()).toHaveLength(0);
    const w = await ok('find_leaks', { limit: 2 }); expect(w.sealed).toBe(false); expect(w.holes[0].at[0]).toBeLessThan(20); expect(w.holes[0].way_out.length).toBeGreaterThan(1);
    const n = await ok('find_leaks', { limit: 2, add_brushes: true }); expect(n.added).toBeUndefined(); expect(n.note).toMatch(/No brushes/);
    const b = await ok('find_leaks', { add_brushes: true }); expect(b.added).toHaveLength(1); expect(await history()).toHaveLength(1);
    expect(await ok('find_leaks', { thin: true })).toMatchObject({ sealed: true }); await ok('undo'); expect((await ok('find_leaks')).sealed).toBe(false); await ok('undo', { redo: true });
    await ok('create', { items: [{ class: 'info_target', at: [3000, 0, 0] }] }); const o = await ok('find_leaks'); expect(o.outside[0].entity).toMatch(/info_target/); await ok('undo', { steps: 2 });
    // An instance counts with what is in it.
    await ok('create', { items: [{ class: 'func_instance', at: [0, 0, 0], keys: { file: 'plate.vmf' } }] }); expect((await ok('find_leaks')).sealed).toBe(true); await ok('undo'); expect((await ok('find_leaks')).sealed).toBe(false);
  }, 60000);

  test('makes ground and shapes it', async () => {
    expect(await bad('terrain', { action: 'sculpt', strokes: [{ mode: 'raise', at: [0, 0] }] })).toMatch(/no terrain/); expect(await bad('terrain_info')).toMatch(/no terrain/);
    expect(await bad('terrain', { action: 'ground', area: { min: [0, 0], max: [10, 10] }, z: 0 })).toMatch(/32 units/); expect(await bad('terrain', { action: 'ground', area: { min: [0, 0], max: [64, 64] } })).toMatch(/needs z/); expect(await bad('terrain', { action: 'ground', area: { min: [0, 0], max: [64, 64] }, z: 0, seed: 3 })).toMatch(/does not use seed/);
    const g = await ok('terrain', { action: 'ground', area: { min: [0, 0], max: [1024, 1024] }, z: 32, material: 'dev/dev_measuregeneric01b', texture_scale: 0.5, thickness: 16 }); expect(g.pieces).toHaveLength(4); expect(g.height).toEqual({ min: 32, max: 32 });
    let d = await now(); expect(lands(d)).toHaveLength(4); expect(new Set(lands(d).map((s) => s.ed.group)).size).toBe(1); expect(lands(d)[0].ed.group).toBeDefined(); expect(lands(d)[0].sides.find((s) => s.disp)!.u.scale).toBe(0.5);
    const steps = (await history()).length;
    await ok('terrain', { action: 'sculpt', strokes: [{ mode: 'raise', at: [512, 512], radius: 300, amount: 100 }, { mode: 'lower', path: [[128, 100], [128, 900]], radius: 96, amount: 20, hard: 0.5 }] });
    d = await now(); expect(z(d, 512, 512).z).toBeCloseTo(132, 1); expect(z(d, 128, 500).z).toBeCloseTo(12, 1); expect(sew(lands(d))).toHaveLength(0); expect(await history()).toHaveLength(steps + 1);
    await ok('terrain', { action: 'sculpt', strokes: [{ mode: 'flatten', at: [512, 512], radius: 200, hard: 0.6, level: 60 }, { mode: 'smooth', at: [800, 800], radius: 200, amount: 5 }, { mode: 'rough', at: [800, 300], radius: 150, amount: 24 }], seed: 5 });
    d = await now(); expect(z(d, 540, 540).z).toBeCloseTo(60, 1); expect(sew(lands(d))).toHaveLength(0);
    const shot = await r.call('screenshot', { shots: [{ from: [-300, -300, 480], at: [512, 512, 40] }], bright: true }); if (process.env.SHOTS) writeFileSync(path.join(process.env.SHOTS, 'shape.jpg'), Buffer.from(shot.images[0], 'base64'));
    expect(await bad('terrain', { action: 'sculpt', strokes: [{ mode: 'raise', at: [512, 512] }, { mode: 'raise', at: [9000, 0] }] })).toMatch(/Stroke 2.*reaches no point.*spans x 0 to 1024/); expect(await history()).toHaveLength(steps + 2);
    for (const [a, m] of [[{ mode: 'raise' }, /at or path/], [{ mode: 'paint', at: [1, 1] }, /no second texture/], [{ mode: 'raise', at: [1, 1], level: 3 }, /only for flatten/], [{ mode: 'raise', at: [512, 512], amount: 16384, radius: 500 }, /outside the map/]] as const) expect(await bad('terrain', { action: 'sculpt', strokes: [a] })).toMatch(m);
    await ok('undo', { steps: 2 }); expect(z(await now(), 512, 512).z).toBeCloseTo(32, 3);
  }, 60000);

  test('sets exact heights and reads them back', async () => {
    const at = { min: [0, 0], max: [1024, 1024] };
    await ok('terrain', { action: 'heights', area: at, heights: { grid: [[100, 100, 100], [50, 60, 70], [0, 0, 0]] } });
    const i = await ok('terrain_info', { grid: 3, show: ['slope', 'paint'], points: [[512, 512], [5000, 0]] }); expect(i.grid.heights).toEqual([[100, 100, 100], [50, 60, 70], [0, 0, 0]]); expect(i.grid.paint[0][0]).toBe(0); expect(i.open_seams).toBe('none'); expect(i.points).toEqual([expect.objectContaining({ height: 60, paint: 0 }), { at: [5000, 0], height: null }]); expect(i.pieces).toHaveLength(4); expect(z(await now(), 1024, 512).z).toBeCloseTo(70, 3);
    await ok('terrain', { action: 'heights', heights: { set: 32 } }); await ok('terrain', { action: 'heights', heights: { slope: { from: [200, 512, 32], to: [800, 512, 152], width: 128 }, fade: 64 } });
    let d = await now(); expect(z(d, 512, 512).z).toBeCloseTo(94.4, 0); expect(z(d, 512, 800).z).toBeCloseTo(32, 3); expect(sew(lands(d))).toHaveLength(0);
    await ok('terrain', { action: 'heights', heights: { set: 32 } });
    const hills = async (seed: number) => { await ok('terrain', { action: 'heights', heights: { noise: { height: 60, size: 400 } }, seed }); const h = (await ok('terrain_info', { grid: 9 })).grid.heights; await ok('undo'); return h; };
    const a = await hills(7); expect(await hills(7)).toEqual(a); expect(await hills(8)).not.toEqual(a);
    await ok('terrain', { action: 'heights', area: { min: [256, 256], max: [768, 768] }, heights: { add: 40, fade: 128 } }); d = await now(); expect(z(d, 512, 512).z).toBeCloseTo(72, 3); expect(z(d, 256, 512).z).toBeCloseTo(32, 3); await ok('undo');
    for (const [h, m] of [[{ set: 1, slope: { from: [0, 0, 0], to: [1, 1, 1] } }, /one of/], [{}, /needs set/], [{ grid: [[1, 2], [3, 4]] }, /needs area/], [{ set: 3, fade: 5 }, /fade needs/]] as const) expect(await bad('terrain', { action: 'heights', heights: h })).toMatch(m);
    expect(await bad('terrain', { action: 'heights', area: { min: [3000, 0], max: [4000, 9] }, heights: { set: 1 } })).toMatch(/No point/);
    expect((await ok('terrain', { action: 'heights', heights: { set: 32 } })).done).toMatch(/already/);
  }, 60000);

  test('makes, resamples, sews and removes terrain on a face', async () => {
    expect(await bad('terrain', { action: 'make', target: 9 })).toMatch(/needs faces/); expect(await bad('terrain', { action: 'make', target: 3, faces: ['bottom'] })).toMatch(/tool texture/); expect(await bad('terrain', { action: 'make', target: 9, faces: ['roof'] })).toMatch(/no face "roof"/); expect(await bad('terrain', { action: 'resample', target: 9, power: 3 })).toMatch(/No terrain on #9/);
    await ok('terrain', { action: 'make', target: 9, faces: ['top', 'south'], power: 2 }); let d = await now(), s = solids(d).find((x) => x.id === 9)!; expect(s.sides.filter((x) => x.disp).map((x) => x.disp!.power)).toEqual([2, 2]);
    expect(await bad('terrain', { action: 'make', target: 9, faces: ['top'] })).toMatch(/already/);
    // A wall is pulled out by a point in space, and only it.
    await ok('terrain', { action: 'sculpt', target: 9, strokes: [{ mode: 'raise', at: [528, 2000, 32], radius: 60, amount: 30 }], sew: false }); s = solids(await now()).find((x) => x.id === 9)!; expect(Math.min(...facesOf(s).find((f) => !f.up)!.pts.map((p) => p[1]))).toBeCloseTo(1970, 1);
    await ok('undo'); await ok('terrain', { action: 'heights', target: 9, heights: { noise: { height: 40, size: 200 } } }); const was = z(await now(), 500, 2100).z;
    expect((await ok('terrain', { action: 'resample', target: 9, faces: ['top'], power: 4 })).done).toMatch(/16 squares/); d = await now(); s = solids(d).find((x) => x.id === 9)!; const f = facesOf(s).find((x) => x.up)!; expect(f.w).toBe(17); expect(f.s.sides[f.i].disp!.alphas).toHaveLength(289); expect(z(d, 500, 2100).z).toBeCloseTo(was, 1); expect(z(d, 431, 2207).z).toBeCloseTo(z(d, 431, 2207).z, 1);
    const i = await ok('inspect', { target: 9 }); expect(i.terrain).toHaveLength(2); expect(i.terrain.find((x: any) => x.faces === 'top')).toMatchObject({ power: 4, painted: { min: 0, max: 0, average: 0 } });
    // Open a seam by hand, see it, and sew it.
    const one = (await ok('terrain_info', { area: { min: [10, 10], max: [20, 20] } })).pieces[0].id; const o = await ok('terrain', { action: 'heights', target: one, heights: { add: 30 }, sew: false }); expect(o.notes.join()).toMatch(/open now/); expect((await ok('terrain_info')).open_seams.brushes).toContain(one);
    await ok('terrain', { action: 'sew' }); expect((await ok('terrain_info')).open_seams).toBe('none'); expect((await ok('terrain', { action: 'sew' })).done).toMatch(/No open edges/); await ok('undo', { steps: 2 });
    expect((await ok('map_info')).terrain_pieces).toBe(6); await ok('terrain', { action: 'remove', target: 9, faces: ['south'] }); expect(solids(await now()).find((x) => x.id === 9)!.sides.filter((x) => x.disp)).toHaveLength(1); await ok('terrain', { action: 'remove', target: 9 }); expect(await bad('terrain', { action: 'remove', target: 9 })).toMatch(/No terrain/);
  }, 60000);

  let blend = '';
  test('paints', async () => {
    for (const m of (await ok('search_assets', { kind: 'material', query: 'blend', limit: 60 })).materials) if (!(await r.call('terrain', { action: 'paint', material: m, strokes: [{ mode: 'paint', at: [300, 300], radius: 150 }] })).error) { blend = m; break; }
    expect(blend).not.toBe(''); let d = await now(); expect(z(d, 256, 256).a).toBeGreaterThan(100); expect(z(d, 256, 256).f.s.sides[z(d, 256, 256).f.i].material.toLowerCase()).toBe(blend); await ok('undo');
    await ok('edit', { items: (await ok('terrain_info')).pieces.map((p: any) => ({ target: p.id, faces: ['top'], material: blend })) });
    await ok('terrain', { action: 'heights', area: { min: [0, 0], max: [500, 1024] }, heights: { slope: { from: [0, 0, 300], to: [500, 0, 32] } } });
    await ok('terrain', { action: 'paint', fill: { amount: 200, min_slope: 20 } }); d = await now(); expect(z(d, 200, 500).a).toBeCloseTo(200, 0); expect(z(d, 800, 500).a).toBeCloseTo(0, 0);
    await ok('terrain', { action: 'paint', strokes: [{ mode: 'erase', at: [256, 512], radius: 100, amount: 100 }] }); expect(z(await now(), 256, 512).a).toBeCloseTo(100, 0);
    expect(await bad('terrain', { action: 'paint' })).toMatch(/strokes or fill/); expect(await bad('terrain', { action: 'paint', fill: { amount: 5, min_z: 9999 } })).toMatch(/No point/); expect(await bad('terrain', { action: 'paint', strokes: [{ mode: 'raise', at: [1, 1] }] })).toMatch(/belongs to action sculpt/);
    await ok('terrain', { action: 'paint', fill: { amount: 0, max_z: 400 }, area: { min: [0, 0], max: [1024, 200] } }); expect(z(await now(), 200, 100).a).toBeCloseTo(0, 0);
  }, 60000);

  test('scatters and erases', async () => {
    let model = ''; for (const m of [...(await ok('search_assets', { kind: 'model', query: 'props_foliage', limit: 60 })).models, ...(await ok('search_assets', { kind: 'model', query: 'props rock', limit: 20 }).catch(() => ({ models: [] }))).models]) { const x = await r.call('scatter', { items: [m], area: { min: [0, 0], max: [1024, 1024] }, count: 2 }); if (!x.error) { model = m; await ok('undo'); break; } }
    expect(model).not.toBe(''); const area = { min: [0, 0], max: [1024, 1024] };
    const props = (d: Doc) => d.entities().filter((e) => /^prop_/.test(keyOf(e, 'classname')!)), where = (d: Doc) => props(d).map((e: Entity) => keyOf(e, 'origin') + '|' + keyOf(e, 'angles'));
    const s = await ok('scatter', { items: [model], area, count: 30, gap: 80, seed: 3, keys: { skin: 0 } }); expect(s.done).toBe('Placed 30.'); expect(s.ids).toHaveLength(30); let d = await now(); const a = where(d), pts = props(d).map(originOf); expect(a).toHaveLength(30); pts.forEach((p, i) => pts.forEach((q, j) => { if (i < j) expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])).toBeGreaterThan(79); }));
    const low = pts.map((p) => p[2] - z(d, p[0], p[1]).z); expect(Math.max(...low) - Math.min(...low)).toBeLessThan(0.1);
    if (process.env.SHOTS) writeFileSync(path.join(process.env.SHOTS, 'scatter.jpg'), Buffer.from((await r.call('screenshot', { shots: [{ from: [1000, 20, 400], at: [350, 600, 60] }], bright: true })).images[0], 'base64'));
    await ok('undo'); await ok('scatter', { items: [model], area, count: 30, gap: 80, seed: 3, keys: { skin: 0 } }); expect(where(await now())).toEqual(a); await ok('undo');
    // Leaning, limits, a circle and only painted ground.
    await ok('scatter', { items: [model], around: { at: [256, 512, 150], radius: 200 }, count: 20, gap: 20, follow_slope: true, random_turn: false, paint: { min: 150 }, class: 'prop_static' }); d = await now(); for (const e of props(d)) { const p = originOf(e); expect(dist([p[0], p[1], 0], [256, 512, 0])).toBeLessThan(240); expect(keyOf(e, 'angles')).not.toBe('0 0 0'); } await ok('undo');
    const flat = await ok('scatter', { items: [model], area, count: 40, gap: 10, max_slope: 5, max_z: 40, avoid: 'info_player_start' }); expect(flat.height.max - flat.height.min).toBeLessThan(1); for (const e of props(await now())) expect(originOf(e)[0]).toBeGreaterThan(440);
    expect((await ok('scatter', { action: 'erase', area, items: [model] })).done).toBe('Erased 40.'); expect(props(await now())).toHaveLength(0); await ok('undo'); expect(props(await now())).toHaveLength(40); await ok('undo', { steps: 1 }).catch(() => {});
    // Copies of a brush each get a marked group, stay on whole numbers, and go again with erase.
    const [bid] = (await ok('create', { items: [{ min: [2000, 0, 0], max: [2016, 16, 32], material: 'dev/dev_measuregeneric01b' }] })).objects.map((o: any) => o.id), n = solids(await now()).length;
    const c = await ok('scatter', { items: [bid], area, count: 5, on: (await ok('terrain_info', { area: { min: [600, 600], max: [700, 700] } })).pieces[0].id }); expect(c.done).toMatch(/Placed 5/); d = await now(); const made = solids(d).filter((x) => c.ids.includes(x.id)); expect(solids(d)).toHaveLength(n + 5); expect(new Set(made.map((x) => x.ed.group)).size).toBe(5); for (const m of made) { const b = geoOf(m).box; expect([...b.min, ...b.max].every(Number.isInteger)).toBe(true); expect(b.min[0]).toBeGreaterThan(500); }
    expect((await ok('scatter', { action: 'erase', area })).done).toBe('Erased 5.'); d = await now(); expect(solids(d)).toHaveLength(n);
    expect(await bad('scatter', { items: ['models/no/such.mdl'], area })).toMatch(/no model/); expect(await bad('scatter', { items: ['models/props/portal_button.mdl'], area })).toMatch(/not made for prop_static/); expect(await bad('scatter', { items: [model] })).toMatch(/Say where/); expect(await bad('scatter', { area })).toMatch(/what to place/); expect(await bad('scatter', { items: [model], area: { min: [8000, 8000], max: [8100, 8100] } })).toMatch(/no ground/); expect(await bad('scatter', { action: 'erase', area, gap: 3 })).toMatch(/only for placing/); expect(await bad('scatter', { items: [model], area, class: 'func_door' })).toMatch(/made of brushes/);
  }, 90000);

  test('sewing keeps to the seams beside the work, and paint moves nothing', async () => {
    const at = 6000, ids = (await ok('create', { items: [[0, 0], [256, 0], [0, 256], [256, 256]].map(([x, y]) => ({ min: [at + x, y, 0], max: [at + x + 256, y + 256, 16], material: 'dev/dev_measuregeneric01b' })) })).objects.map((o: any) => o.id) as number[], h = async (x: number, y: number, id: number) => looker(solids(await now()).filter((s) => s.id === id).flatMap(facesOf))(at + x, y)!.z;
    await ok('terrain', { action: 'make', target: ids, faces: ['top'], power: 2 }); await ok('terrain', { action: 'resample', target: ids[3], power: 4 }); await ok('terrain', { action: 'heights', target: ids[3], heights: { set: 100 }, sew: false });
    const x = await ok('terrain', { action: 'sculpt', target: ids[0], strokes: [{ mode: 'raise', at: [at + 60, 60], radius: 50, amount: 20 }] }); expect(x.notes.join()).toMatch(/were open before/); expect(await h(512, 256, ids[1]), 'a seam elsewhere').toBeCloseTo(16, 3); expect(await h(512, 256, ids[3])).toBeCloseTo(100, 3); await ok('undo');
    const t = await now(); await ok('terrain', { action: 'paint', target: ids[1], material: blend, strokes: [{ mode: 'paint', at: [at + 400, 200], radius: 90 }] }); const d = await now(); for (const id of ids) { const pts = (q: Doc) => solids(q).filter((s) => s.id === id).flatMap(facesOf).flatMap((f) => f.pts.flat()); const a = pts(t), b = pts(d); expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]))), 'paint moves no point').toBeLessThan(0.01); }
    await ok('undo'); await ok('terrain', { action: 'heights', target: ids[3], heights: { set: 16 } }); await ok('terrain', { action: 'sew' }); await ok('terrain', { action: 'sculpt', target: ids[0], strokes: [{ mode: 'raise', at: [at + 256, 256], radius: 200, amount: 60 }] }); expect(sew(lands(await now()).filter((s) => ids.includes(s.id))), 'closed seams stay closed, also between fine and coarse').toHaveLength(0); await ok('undo', { steps: 6 });
  }, 60000);

  test('scatter stands plants on their origin, not on the tip of a hanging leaf', async () => {
    const fern = 'models/props_foliage/ferns01.mdl', i = await r.call('asset_info', { kind: 'model', name: fern }); if (i.error || !JSON.stringify(i.json).includes('"min"') || [i.json].flat()[0].min[2] > -20) return;
    await ok('create', { items: [{ min: [6000, 0, -16], max: [6512, 512, 0], material: 'dev/dev_measuregeneric01b' }] });
    expect((await ok('scatter', { items: [fern], area: { min: [6100, 100], max: [6400, 400] }, count: 2 })).height).toEqual({ min: 0, max: 0 }); await ok('undo', { steps: 2 });
  }, 30000);

  test('scatter counts ground right at max_z, and erase finds it again', async () => {
    await ok('create', { items: [{ min: [6000, 0, -16], max: [6512, 512, 0], material: 'dev/dev_measuregeneric01b' }, { class: 'prop_weighted_cube', name: 'dice', at: [7000, 0, 0] }] }); const area = { min: [6000, 0], max: [6512, 512] };
    expect((await ok('scatter', { items: ['dice'], area, count: 5, max_z: 0 })).done).toBe('Placed 5.'); expect((await ok('scatter', { action: 'erase', items: ['dice'], area, max_z: 0 })).done).toBe('Erased 5.'); await ok('undo', { steps: 3 });
  }, 30000);

  test('tells about ropes and paths, and leaves locked terrain alone', async () => {
    const p = await ok('inspect', { target: 'r1' }); expect(p.rope.to).toMatch(/r2/); expect(p.rope.length).toBeCloseTo(500, 0); expect(p.rope.lowest_point[2]).toBeLessThan(300); expect(p.rope.above_ground).toBeGreaterThan(0);
    expect((await ok('inspect', { target: 'p1' })).path).toMatchObject({ closed: true, from_here: [expect.stringMatching(/p1/), expect.stringMatching(/p2/), expect.stringMatching(/p3/)] }); expect((await ok('inspect', { target: 'p9' })).path.broken).toMatch(/nope/);
    const l = (await ok('terrain_info')).pieces, area = { min: [0, 0], max: [1024, 1024] }; await ok('select', { target: l[0].id }); await r.page.keyboard.press('Escape'); await ok('select', { target: l[0].id }); await r.page.keyboard.press('k'); await expect.poll(() => r.page.locator('body').innerText()).toMatch(/Locked 1/);
    expect(await bad('terrain', { action: 'remove', target: l[0].id })).toMatch(/locked/); const was = z(await now(), 100, 100).z, x = await ok('terrain', { action: 'heights', area, heights: { set: 200 } }); expect(x.notes.join()).toMatch(/1 terrain brush hidden or locked/); expect(x.notes.join()).toMatch(/locked or hidden is still open/); const d = await now(); expect(z(d, 100, 100).z).toBeCloseTo(was, 3); expect(z(d, 900, 900).z).toBeCloseTo(200, 3); await r.page.keyboard.press('Alt+k');
  }, 30000);
});
