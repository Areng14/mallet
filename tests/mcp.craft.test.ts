import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

describe.skipIf(!GAME)('Curves, tiles, replacing and more for AI apps', () => {
  let r: Rig, dir = ''; const M = 'dev/dev_measuregeneric01', N = 'dev/dev_measuregeneric01b';
  beforeAll(async () => { dir = mkdtempSync(path.join(tmpdir(), 'mallet-craft-')); writeFileSync(path.join(dir, 'n.vmf'), 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'); r = await rig(path.join(dir, 'n.vmf')); await letIn(r); await r.page.keyboard.press('Escape'); }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t}: ${x.text}`).toBe(false); return x.json; }, bad = async (t: string, a: object) => { const x = await r.call(t, a); expect(x.error, x.text).toBe(true); return x.text; };
  const make = async (...items: object[]) => (await ok('create', { items: items.map((x: any) => (x.at ? x : { material: M, ...x })) })).objects.map((o: any) => o.id) as number[];
  const count = () => r.page.evaluate(() => (window as any).ed.doc.objects.size) as Promise<number>, step = () => r.page.evaluate(() => (window as any).ed.doc.undoSteps.length) as Promise<number>;
  const box = (ids: number[]) => r.page.evaluate((ids) => { const ed = (window as any).ed; return ed.bounds([...ed.doc.objects.values()].filter((o: any) => ids.includes(o.id)).map((o: any) => o.uid)); }, ids);
  beforeEach(() => r.page.evaluate(() => { const d = (window as any).ed.doc; d.edit('Clear', (t: any) => { for (const u of [...d.objects.keys()]) t.remove(u); }); }));

  test('bevel, grow, tiles, opening', async () => {
    const [a] = await make({ min: [0, 0, 0], max: [128, 128, 64] }); await ok('craft', { action: 'bevel', target: a, size: 16, steps: 2 }); expect((await ok('inspect', { target: a })).faces).toHaveLength(14); await ok('undo');
    await ok('craft', { action: 'bevel', target: a, corners: [[0, 0, 0], [0, 0, 64]] }); expect((await ok('inspect', { target: a })).faces).toHaveLength(7); expect(await bad('craft', { action: 'bevel', target: a, by: 4 })).toMatch(/does not use by/); await ok('undo');
    const g = await ok('craft', { action: 'grow', target: a, face: 'top', by: 32 }); expect(await box([g.objects[0].id])).toEqual({ min: [0, 0, 64], max: [128, 128, 96] }); await ok('undo');
    const s = await step(), t = await ok('craft', { action: 'tiles', target: a, tile: [64, 32, 0] }); expect(t.objects).toHaveLength(8); expect(await step()).toBe(s + 1); await ok('undo'); expect(await count()).toBe(1); expect(await bad('craft', { action: 'tiles', target: a, tile: [256, 256, 0] })).toMatch(/no bigger/); expect(await count()).toBe(1);
    const [w, door] = await make({ min: [500, 0, 0], max: [516, 256, 128] }, { class: 'func_door', min: [504, 96, 0], max: [512, 160, 112] }); const o = await ok('craft', { action: 'opening', target: door }); expect(o.done).toMatch(/1 brush/); expect(await count()).toBe(1 + 2 + 3); expect(w).toBeTruthy();
    expect(await bad('craft', { action: 'opening', target: a })).toMatch(/does not stand in a wall/);
  }, 60000);
  test('shapes can be changed later', async () => {
    const l = await make({ shape: 'arch', min: [0, 0, 0], max: [256, 256, 16], sides: 6, wall: 32 }), c = await ok('craft', { action: 'change_shape', target: `group:${(await ok('inspect', { target: l[0] })).group}`, sides: 12, degrees: 360, rise: 8 }); expect(c.done).toMatch(/12 brushes/); expect((await box(c.objects.map((o: any) => o.id))).max[2]).toBe(16 + 11 * 8);
    expect(await bad('craft', { action: 'change_shape', target: l[0], sides: 5 })).toMatch(/not one whole shape/); const [k] = await make({ min: [900, 0, 0], max: [964, 64, 64] }); expect(await bad('craft', { action: 'change_shape', target: k, sides: 5 })).toMatch(/not one whole/);
    const surf = await make({ shape: 'surf', min: [0, 1000, 0], max: [512, 1256, 256] }); expect((await ok('inspect', { target: surf[0] })).faces).toHaveLength(5);
  }, 60000);
  test('bends along a curve and copies along a path, without touching the user\'s tool or settings', async () => {
    await r.page.evaluate(() => { const ed = (window as any).ed; ed.setTool('brush'); ed.doc.select([]); }); const was = await r.page.evaluate(() => JSON.stringify((window as any).ed.prefs));
    const [a] = await make({ min: [0, 0, 0], max: [512, 16, 128] }), s = await step(), b = await ok('follow_path', { action: 'bend', target: a, points: [[0, 0, 64], [256, 128, 64], [512, 0, 64]], pieces: 8 }); expect(b.objects).toHaveLength(8); expect(await step()).toBe(s + 1);
    const x = await box(b.objects.map((o: any) => o.id)); expect(x.max[1]).toBeGreaterThan(120); expect(x.max[1]).toBeLessThan(150); expect(x.min[2]).toBeCloseTo(0, 1); expect(x.max[2]).toBeCloseTo(128, 1);
    const st = await step(); await ok('undo'); expect(await count()).toBe(1); expect(await step()).toBe(st - 1); expect(await bad('follow_path', { action: 'bend', target: a, points: [[0, 0, 64], [6, 12, 64], [12, 0, 64]] })).toMatch(/too tight/); expect(await count()).toBe(1);
    const [p] = await make({ class: 'light', at: [0, 500, 64] }); const q = await ok('follow_path', { action: 'copies', target: p, points: [[512, 500, 64]], every: 128 }); expect(q.objects).toHaveLength(4); expect(q.objects.map((o: any) => o.at[0]).sort((m: number, n: number) => m - n)).toEqual([128, 256, 384, 512]);
    expect(await r.page.evaluate(() => { const ed = (window as any).ed; return [ed.tool.id, JSON.stringify(ed.prefs)]; })).toEqual(['brush', was]);
  }, 60000);
  test('fills a gap with a fizzler or laser field, and places the game\'s own pieces', async () => {
    await make({ min: [-16, -256, 0], max: [0, 256, 256] }, { min: [384, -256, 0], max: [400, 256, 256] }, { min: [-16, -256, -16], max: [400, 256, 0] }); const s = await step(), f = await ok('barrier', { kind: 'fizzler', at: [200, 0, 60], along: 'x' });
    expect(await step()).toBe(s + 1); expect(f.done).toMatch(/fizzler, 384 wide/); expect(f.objects.map((o: any) => o.class).filter(Boolean).sort()).toEqual(['prop_dynamic', 'prop_dynamic', 'trigger_portal_cleanser']);
    const l = await ok('barrier', { kind: 'laser_field', at: [200, 100, 60], along: 'x', height: 256 }), b = await box(l.objects.map((o: any) => o.id)); expect([b.min[2], b.max[2]].map(Math.round)).toEqual([0, 256]); expect(l.objects.map((o: any) => o.name)).toContain('laser_field_hurt');
    expect(await bad('barrier', { kind: 'fizzler', at: [200, 0, 60], along: 'y' })).toMatch(/no two walls along y/);
    const p = (await ok('prefab', { action: 'list', name: 'Entry door, white' })).prefabs; expect(p[0]).toBe('Portal 2: doors/Entry door, white'); const d = await ok('prefab', { action: 'place', name: p[0], at: [200, 0, 0] }); expect(d.objects).toHaveLength(1);
    expect(await r.page.evaluate(() => (window as any).ed.doc.entities().filter((e: any) => e.keys.some((k: string[]) => k[1] === 'func_instance')).map((e: any) => e.keys.find((k: string[]) => k[0] === 'file')[1]))).toEqual(['instances/door/portal_entry_door_white.vmf']);
  }, 60000);
  test('random changes repeat with the same seed', async () => {
    const l = await make(...[0, 1, 2].map((i) => ({ class: 'light', at: [i * 100, 0, 0] }))); const go = async (seed: number) => { const x = await ok('craft', { action: 'random', target: l, shift: 20, seed }); await ok('undo'); return x.objects.map((o: any) => o.at); };
    const a = await go(3); expect(await go(3)).toEqual(a); expect(await go(4)).not.toEqual(a); a.forEach((p: number[], i: number) => { expect(Math.abs(p[0] - i * 100)).toBeLessThanOrEqual(20); expect(p[2]).toBe(0); });
  }, 60000);
  test('replaces materials, text and models', async () => {
    const [a] = await make({ min: [0, 0, 0], max: [64, 64, 64] }, { class: 'logic_relay', name: 'old_one', at: [0, 0, 200] }, { class: 'logic_auto', at: [0, 0, 300] }); await ok('connect', { items: [{ from: 'logic_auto', output: 'OnMapSpawn', to: 'old_one', input: 'Trigger' }] });
    expect((await ok('replace', { kind: 'material', find: M, to: N, only_count: true })).found).toBe(6); expect((await ok('inspect', { target: a })).faces[0].material.toLowerCase()).toBe(M); await ok('replace', { kind: 'material', find: M, to: N }); expect((await ok('inspect', { target: a })).faces[0].material.toLowerCase()).toBe(N);
    expect(await bad('replace', { kind: 'material', find: N, to: 'no/such' })).toMatch(/no material/); expect(await bad('replace', { kind: 'text', find: 'old', to: 'new' })).toMatch(/part/); const t = await ok('replace', { kind: 'text', find: 'old', to: 'new', part: true }); expect(t.done).toMatch(/2 times/); expect((await ok('inspect', { target: 'new_one' })).id).toBeTruthy();
    await make({ class: 'prop_static', at: [0, 0, 400], keys: { model: 'models/props/metal_box.mdl' } }); expect(await bad('replace', { kind: 'model', find: 'metal_box', to: 'nothing', part: true })).toMatch(/no model/); await ok('replace', { kind: 'model', find: 'models/props/metal_box.mdl', to: 'models/props/reflection_cube.mdl' });
  }, 60000);
  test('targets by what touches, lies inside, is connected or attached, and attached things ride along', async () => {
    const [a, b, far, small] = await make({ min: [0, 0, 0], max: [64, 64, 64] }, { min: [64, 0, 0], max: [128, 64, 64] }, { min: [500, 0, 0], max: [564, 64, 64] }, { min: [16, 16, 16], max: [32, 32, 32] }); const ids = async (t: string) => (await ok('find', { kind: 'any' })) && (await ok('select', { target: t })).selected.map((o: any) => o.id ?? o).sort();
    const touch = JSON.stringify(await ids(`touching:${a}`)); expect(touch).toContain(String(b)); expect(touch).not.toContain(String(far)); expect(JSON.stringify(await ids(`inside:${a}`))).toContain(String(small)); expect(await bad('select', { target: `touching:${far}` })).toMatch(/Nothing is touching/);
    await make({ class: 'func_movelinear', name: 'mover', min: [0, 500, 0], max: [64, 564, 16] }, { class: 'prop_dynamic', name: 'rider', at: [32, 532, 16], keys: { parentname: 'mover', model: 'models/props/metal_box.mdl' } });
    expect((await ok('select', { target: 'attached:mover' })).selected).toHaveLength(1); expect((await ok('select', { target: 'connected:rider' })).selected).toHaveLength(1); const m = await ok('transform', { target: 'mover', move: [0, 0, 100] }); expect(JSON.stringify(m.notes)).toMatch(/Attached/); expect((await ok('inspect', { target: 'rider' })).at).toEqual([32, 532, 116]);
    await ok('transform', { target: 'mover', move: [0, 0, 100], with_attached: false }); expect((await ok('inspect', { target: 'rider' })).at[2]).toBe(116);
    await make({ min: [-64, 436, -64], max: [128, 628, 0] }); await ok('transform', { target: 'mover', rest_on: 'floor' }); expect((await ok('inspect', { target: 'rider' })).at[2]).toBeCloseTo(-84, 0);
  }, 60000);
  test('launch paths, notes, saved areas, kinds of material and settings', async () => {
    await make({ min: [-512, -512, -16], max: [2048, 512, 0] }, { class: 'trigger_catapult', name: 'fling', min: [0, -32, 0], max: [64, 32, 16], keys: { launchtarget: 'goal', playerspeed: 600, physicsspeed: 600, spawnflags: 1 } }, { class: 'info_target', name: 'goal', at: [800, 0, 0] });
    const p = (await ok('launch_paths')).launches[0]; expect(p.target.name).toBe('goal'); expect(p.paths.length).toBeGreaterThan(0); expect(p.paths.find((x: any) => x.who === 'player').lands_at[0]).toBeGreaterThan(300);
    const n = await ok('note', { action: 'add', at: [0, 0, 64], text: 'Fix "this"' }); await ok('note', { action: 'change', target: n.note.id, text: 'Done' }); expect((await ok('note')).notes).toEqual([{ id: n.note.id, at: [0, 0, 64], text: 'Done' }]);
    const b = { min: [0, 0, 0], max: [256, 256, 256] }; await ok('compile', { action: 'set_area', area: b, area_name: 'Start' }); expect(JSON.stringify((await ok('compile', { action: 'setups' })).users_window.areas)).toContain('Start'); expect(await bad('compile', { area: 'nowhere' })).toMatch(/There are: Start/);
    const lim = (await ok('advise', { what: 'limits' })).limits; expect(lim.length).toBeGreaterThan(3); expect(lim.find((x: any) => /brush/i.test(x.name)).used).toBeGreaterThan(1);
    const g = await ok('search_assets', { kind: 'material', made_of: 'glass', query: '', limit: 5 }); expect(g.found).toBeGreaterThan(5);
    const s = await ok('editor_settings', { set: { shading: 'slopes', move_attached: false, launch_paths: false } }); expect(JSON.stringify(s)).toContain('slopes'); expect(await r.page.evaluate(() => { const q = (window as any).ed.prefs; return [q.shade, q.children, q.previews.launch]; })).toEqual(['slopes', false, false]); await ok('editor_settings', { set: { shading: 'lit', move_attached: true, launch_paths: true } });
  }, 60000);
  test('brushes become a prop and come back', async () => {
    // A stand-in keeps the model out of the game's folder. tests/propper.test.ts makes real ones.
    await r.app.evaluate(({ ipcMain }) => { const kept = new Map<string, string>(); (globalThis as any).kept = kept; for (const n of ['makeProp', 'propSource']) ipcMain.removeHandler(n); ipcMain.handle('makeProp', (_e, j) => { kept.set(j.name, j.source); }); ipcMain.handle('propSource', (_e, m: string) => kept.get(m.replace(/^models\/|\.mdl$/g, '')) ?? null); });
    const l = await make({ min: [0, 0, 0], max: [64, 64, 64] }, { min: [64, 0, 0], max: [128, 64, 32] }), s = await step(), p = await ok('craft', { action: 'to_prop', target: l, name: 'Mallet Test/Pipe', kind: 'dynamic' }); expect(p.done).toMatch(/models\/mallet_test\/pipe\.mdl out of 2/); expect(await count()).toBe(1); expect(await step()).toBe(s + 1);
    const [q] = p.objects, i = await ok('inspect', { target: q.id }); expect(JSON.stringify(i)).toMatch(/prop_dynamic/); expect(i.at).toEqual([64, 32, 0]); await ok('transform', { target: q.id, move: [0, 0, 100] });
    const back = await ok('craft', { action: 'from_prop', target: q.id }); expect(back.objects).toHaveLength(2); expect(await box(back.objects.map((o: any) => o.id))).toEqual({ min: [0, 0, 100], max: [128, 64, 164] });
    expect(await bad('craft', { action: 'to_prop', target: back.objects[0].id, name: 'mallet_test/pipe' })).toMatch(/already/); expect(await bad('craft', { action: 'from_prop', target: back.objects[0].id })).toMatch(/no props/); expect(await bad('craft', { action: 'to_prop', target: back.objects[0].id, by: 3 })).toMatch(/does not use by/);
  }, 60000);
  test('nodraw on what only the void sees', async () => {
    expect(await bad('craft', { action: 'nodraw_outside' })).toBeTruthy(); await ok('build_room', { min: [0, 0, 0], max: [256, 256, 128] }); await ok('replace', { kind: 'material', find: 'tools/toolsnodraw', to: M }); await make({ class: 'info_player_start', at: [128, 128, 1] }); const s = await step(), x = await ok('craft', { action: 'nodraw_outside' }); expect(x.done).toMatch(/faces are nodraw/); expect(await step()).toBe(s + 1); await ok('undo'); expect(await step()).toBe(s);
  }, 60000);
});
