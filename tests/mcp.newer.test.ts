import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

describe.skipIf(!GAME)('Newer editor features for AI apps', () => {
  let r: Rig, dir = ''; const M = 'dev/dev_measuregeneric01';
  beforeAll(async () => { dir = mkdtempSync(path.join(tmpdir(), 'mallet-new-')); writeFileSync(path.join(dir, 'n.vmf'), 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'); r = await rig(path.join(dir, 'n.vmf')); await letIn(r); await r.page.keyboard.press('Escape'); }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, x.text).toBe(false); return x.json; }, make = async (x: object) => (await ok('create', { items: [{ material: M, ...x }] })).objects.map((o: any) => o.id) as number[];
  const corners = (ids: number[]) => r.page.evaluate((ids) => { const ed = (window as any).ed; return [...ed.doc.objects.values()].filter((o: any) => ids.includes(o.id)).flatMap((o: any) => o.sides.flatMap((s: any) => s.plane.flat())); }, ids) as Promise<number[]>;

  test('real pictures from the game come after the user says yes', async () => {
    // A stand-in, so that no game starts. tests/ingame.test.ts covers driving it.
    await r.app.evaluate(({ ipcMain }) => { const g = globalThis as any; g.shot = []; g.built = null; for (const n of ['mcpGame', 'compiledMap']) ipcMain.removeHandler(n); ipcMain.handle('compiledMap', () => g.built); ipcMain.handle('mcpGame', (_e, ...a) => { g.shot.push(a); return { pictures: a[1].map(() => 'QUJD'), held: a[1].map((_: unknown, i: number) => !i) }; }); });
    const args = { shots: [{ from: [0, 0, 64], yaw: 270, pitch: 10 }, { from: [0, 0, 64], at: [100, 0, 64] }], keep_open: true }; let x = await r.call('game_screenshot', args); expect(x.error).toBe(true); expect(x.text).toMatch(/Use compile first/);
    await r.app.evaluate(() => { (globalThis as any).built = { name: 'n', size: 1, time: Date.now() - 600000, old: false, tags: [] }; }); let p = r.call('game_screenshot', args); await r.page.getByText('Let Claude open Portal 2?').waitFor(); expect(await r.app.evaluate(() => (globalThis as any).shot.length)).toBe(0); await r.page.screenshot({ path: process.env.MALLET_SHOT ?? path.join(dir, 'ask.png') });
    await r.page.getByRole('dialog').getByRole('button', { name: 'Open Portal 2', exact: true }).click(); x = await p; expect(x.error, x.text).toBe(false); expect(x.images).toEqual(['QUJD', 'QUJD']); expect(x.text).toMatch(/the user's compile from 10 minutes ago[^]*still open[^]*2\. From \[0, 0, 64\][^]*did not keep the camera/);
    expect(await r.app.evaluate(() => (globalThis as any).shot)).toEqual([['n', [{ eye: [0, 0, 64], pitch: 10, yaw: -90 }, { eye: [0, 0, 64], pitch: 0, yaw: 0 }], true]]);
    p = r.call('game_screenshot', args); await r.page.getByText('Let Claude open Portal 2?').waitFor(); await r.page.getByRole('dialog').getByRole('button', { name: /^(No|Cancel|Don't)/ }).click(); expect((await p).text).toMatch(/said no/); expect((await r.call('game_screenshot', { build: 'yours' })).text).toMatch(/no compile of yours/);
  }, 60000);
  test('rings go around any axis and fill their box', async () => {
    for (const axis of ['x', 'y', 'z']) {
      const k = 'xyz'.indexOf(axis), max = [256, 256, 256]; max[k] = 32; const ids = await make({ shape: 'ring', axis, min: [0, 0, 0], max, sides: 12, wall: 32 }); expect(ids).toHaveLength(12);
      const b = await r.page.evaluate((ids) => { const ed = (window as any).ed, l = [...ed.doc.objects.values()].filter((o: any) => ids.includes(o.id)); return ed.bounds(l.map((o: any) => o.uid)); }, ids);
      for (let i = 0; i < 3; i++) { expect(Math.abs(b.min[i]), axis).toBeLessThan(i === k ? 1 : 6); expect(Math.abs(b.max[i] - max[i]), axis).toBeLessThan(i === k ? 1 : 6); } await ok('undo');
    }
    expect(await make({ shape: 'ring', min: [0, 0, 0], max: [256, 256, 32], sides: 6, degrees: 90 })).toHaveLength(6); await ok('undo');
  }, 60000);
  test('round shapes on whole units, when asked or when the user has it so', async () => {
    const at = { min: [0, 0, 0], max: [101, 101, 64] }, odd = (l: number[]) => l.some((v) => !Number.isInteger(v));
    expect(odd(await corners(await make({ shape: 'cylinder', ...at })))).toBe(true); for (const axis of ['x', 'y', 'z']) expect(odd(await corners(await make({ shape: 'cylinder', axis, whole: true, ...at }))), axis).toBe(false);
    await ok('editor_settings', { set: { whole_corners: true, lightmap_scale: 32, texture_scale: 0.5 } }); const id = (await make({ shape: 'spike', ...at }))[0]; expect(odd(await corners([id]))).toBe(false);
    expect((await r.page.evaluate((id) => ([...(window as any).ed.doc.objects.values()].find((o: any) => o.id === id) as any).sides.map((s: any) => [s.lightmap, s.u.scale]), id))[0]).toEqual([32, 0.5]);
    const s = await ok('editor_settings', { set: { whole_corners: false, lightmap_scale: 16, texture_scale: 0.25, show_names: true, grid_in_3d: true, own_axes: true, box_picks_inside: true, shading: 'lightmap_grid' } }); expect(JSON.stringify(s)).toMatch(/lightmap_grid/);
    expect(await r.page.evaluate(() => { const p = (window as any).ed.prefs; return [p.names, p.grid3, p.local, p.boxIn, p.shade]; })).toEqual([true, true, true, true, 'luxels']); const pic = await r.call('screenshot', { style: 'lightmap_grid' }); expect(pic.error, pic.text).toBe(false); expect(pic.images).toHaveLength(1);
  }, 60000);
  test('terrain becomes a curve in one step', async () => {
    const a = await make({ min: [0, 1000, 0], max: [256, 1256, 16] }), b = (await ok('create', { items: [{ material: M, points: [[256, 1000, 0], [512, 1000, 0], [256, 1256, 0], [512, 1256, 0], [256, 1000, 16], [512, 1000, 144], [256, 1256, 16], [512, 1256, 144]] }] })).objects[0].id;
    expect((await r.call('terrain', { action: 'curve', target: [a[0], b] })).error).toBe(true); const slope = (await ok('inspect', { target: b })).faces.find((f: any) => !/^(top|bottom|north|south|east|west)$/.test(f.faces)); await ok('terrain', { action: 'make', target: a[0], faces: ['top'], power: 3 }); await ok('terrain', { action: 'make', target: b, faces: [slope.side], power: 3 });
    const x = await ok('terrain', { action: 'curve', target: [a[0], b] }); expect(x.done).toMatch(/2 faces/); const i = await ok('terrain_info', { target: [a[0], b], points: [[256, 1128], [0, 1000], [512, 1000]] }); const z = JSON.stringify(i); expect(z, z).toMatch(/16/);
    const mid = await r.page.evaluate(() => 2000 - (window as any).ed.rayDown([256, 1128, 2000], new Set())); expect(mid).toBeGreaterThan(20); expect(mid).toBeLessThan(80);
    await ok('undo'); expect(await r.page.evaluate(() => 2000 - (window as any).ed.rayDown([250, 1128, 2000], new Set()))).toBeCloseTo(16, 0);
  }, 60000);
  test('groups inside groups stay together', async () => {
    await ok('create', { items: ['a', 'b', 'c', 'd'].map((name, i) => ({ class: 'light', name, at: [i * 64, -500, 0] })) });
    const g = (await ok('group', { target: ['a', 'b'] })).group, h = await ok('group', { target: ['a', 'b', 'c'] }); expect(JSON.stringify(h.notes)).toContain(`group:${g} is inside it`);
    const of = async (t: string) => (await ok('select', { target: t })).selected.length; expect(await of(`group:${g}`)).toBe(2); expect(await of(`group:${h.group}`)).toBe(3); expect(await ok('inspect', { target: 'a' })).toMatchObject({ group: g, outer_group: h.group, group_size: 3 });
    const outer = await ok('group', { target: [`group:${h.group}`, 'd'] }); expect(await of(`group:${outer.group}`)).toBe(4); await ok('group', { target: 'd', ungroup: true }); expect(await of(`group:${h.group}`)).toBe(3);
    await ok('group', { target: `group:${h.group}`, ungroup: true }); expect(await of(`group:${g}`)).toBe(2); expect((await ok('inspect', { target: 'c' })).group).toBeUndefined(); expect((await r.call('select', { target: `group:${h.group}` })).error).toBe(true);
    const n = await ok('group', { target: ['a', 'c'] }); expect(JSON.stringify(n.notes)).toMatch(/left the group/); expect(await of(`group:${n.group}`)).toBe(2); expect(await of(`group:${g}`)).toBe(1);
  }, 60000);
});
