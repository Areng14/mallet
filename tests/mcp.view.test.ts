import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const PICS = process.env.MALLET_PICS, G = GAME ? path.dirname(GAME) : '';
let side = 100;
/** One box as a map file has it. */
const box = (id: number, [a, b, c]: number[], [x, y, z]: number[], m = 'dev/dev_measuregeneric01b', more = '') => {
  const f = (p: string, u: string, v: string) => `side\n{\n"id" "${side++}"\n"plane" "${p}"\n"material" "${m}"\n"uaxis" "[${u} 0] 0.25"\n"vaxis" "[${v} 0] 0.25"\n"rotation" "0"\n"lightmapscale" "16"\n"smoothing_groups" "0"\n}\n`;
  return `solid\n{\n"id" "${id}"\n${f(`(${a} ${y} ${z}) (${x} ${y} ${z}) (${x} ${b} ${z})`, '1 0 0', '0 -1 0')}${f(`(${a} ${b} ${c}) (${x} ${b} ${c}) (${x} ${y} ${c})`, '1 0 0', '0 -1 0')}${f(`(${a} ${y} ${z}) (${a} ${b} ${z}) (${a} ${b} ${c})`, '0 1 0', '0 0 -1')}${f(`(${x} ${y} ${c}) (${x} ${b} ${c}) (${x} ${b} ${z})`, '0 1 0', '0 0 -1')}${f(`(${x} ${y} ${z}) (${a} ${y} ${z}) (${a} ${y} ${c})`, '1 0 0', '0 0 -1')}${f(`(${x} ${b} ${c}) (${a} ${b} ${c}) (${a} ${b} ${z})`, '1 0 0', '0 0 -1')}${more}}\n`;
};
const world = (s: string) => `world\n{\n"id" "1"\n"classname" "worldspawn"\n${s}}\n`, ent = (id: number, k: Record<string, string>, s = '') => `entity\n{\n"id" "${id}"\n${Object.entries(k).map(([a, b]) => `"${a}" "${b}"`).join('\n')}\n${s}}\n`;
const MAP = world(box(2, [0, 0, -16], [512, 512, 0]) + box(3, [512, 0, 0], [528, 512, 128]) + box(4, [96, 0, 0], [112, 512, 128], 'dev/dev_measurewall01a') + box(5, [-300, 0, 0], [-280, 20, 20], 'nope/missing'))
  + ent(10, { classname: 'info_player_start', targetname: 'start', origin: '300 200 8' }) + ent(11, { classname: 'func_instance', targetname: 'inst', file: 'inner.vmf', origin: '256 256 0', angles: '0 90 0' })
  + ent(12, { classname: 'func_door', targetname: 'empty1' }) + ent(13, { classname: 'func_door', targetname: 'empty2' }) + ent(14, { classname: 'trigger_once', targetname: 'trig' }, box(15, [200, 100, 0], [260, 160, 64], 'tools/toolstrigger'));

describe.skipIf(!GAME)('Looking, history, settings and compiling for AI apps', () => {
  let r: Rig, dir: string, map: string;
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} ${JSON.stringify(a)}: ${x.text}`).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} ${JSON.stringify(a)} should have failed: ${x.text}`).toBe(true); return x.text; };
  const shot = async (name: string, a: object) => { const x = await r.call('screenshot', a); expect(x.error, x.text).toBe(false); expect(x.images.length).toBeGreaterThan(0); if (PICS) x.images.forEach((d, i) => writeFileSync(path.join(PICS, `${name}${i}.jpg`), Buffer.from(d, 'base64'))); return x; };
  const send = (ch: string, e: object) => r.app.evaluate(({ BrowserWindow }, [c, v]) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))!.webContents.send(c as string, v), [ch, e] as [string, object]);
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mallet-view-')); map = path.join(dir, 'look.vmf'); writeFileSync(map, MAP); writeFileSync(path.join(dir, 'inner.vmf'), world(box(2, [64, -8, 0], [72, 8, 100], 'dev/dev_measuregeneric01')));
    r = await rig(map); await r.page.waitForSelector('.status'); await letIn(r); await r.page.keyboard.press('Escape');
  }, 90000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 30000);

  test('map_info knows limits, views and what is hidden', async () => {
    const m = await ok('map_info'); expect(m.limits.Brushes).toMatch(/^\d+ of 8192$/); expect(m.snap_to_grid).toBe(true); expect(m.hidden).toBeUndefined(); expect(m.leak_line_shown).toBeUndefined();
  }, 30000);

  test('measure sees faces, walls inside instances and the user\'s view', async () => {
    const h = await ok('measure', { from: [300, 100, 64], direction: [1, 0, 0] }); expect(h.hit).toMatchObject({ object: 'brush #3', distance: 212, at: [512, 100, 64], faces: 'west', material: 'dev/dev_measuregeneric01b' }); expect(h.hit.side).toBeGreaterThan(99);
    // The wall in the instance stands 64 to 72 along its own x, which is north here.
    const i = await ok('measure', { from: [256, 200, 50], direction: [0, 1, 0] }); expect(i.hit).toMatchObject({ distance: 120, at: [256, 320, 50], faces: 'south', material: 'dev/dev_measuregeneric01' }); expect(i.hit.object).toMatch(/inst/);
    expect((await ok('measure', { from: [256, 200, 50], to: [256, 500, 50] })).in_the_way).toHaveLength(1);
    expect((await ok('measure', { from: [256, 200, 50] })).free_space.north.units).toBe(120);
    await ok('show', { from: [300, 100, 64], yaw: 0 }); expect((await ok('measure', { from: 'user_camera' })).hit.object).toBe('brush #3');
    expect(await bad('measure', { from: [0, 0, 0], direction: [0, 0, 0] })).toMatch(/cannot be/); expect(await bad('measure', { from: [0, 0, 0], to: 'user_camera' })).toMatch(/only works as from/);
  }, 30000);

  test('screenshot styles and filters leave the window as it was', async () => {
    const at = { shots: [{ from: [300, 60, 200], at: [300, 300, 20] }] }, base = (await shot('base', at)).images[0], was = await r.page.evaluate(() => localStorage.length);
    for (const [n, a] of Object.entries({ wire: { style: 'wireframe' }, plain: { style: 'unshaded' }, noworld: { without: ['world'] }, only: { only: 'start' }, leave: { leave_out: 3 }, fov: { fov: 30 } })) expect((await shot(n, { ...at, ...a })).images[0], n).not.toBe(base);
    await shot('sky', { ...at, sky: false, fog: false, effects: false }); await shot('trig', { ...at, game_look: false, without: ['triggers'] });
    const again = (await shot('again', at)).images[0]; expect(Math.abs(again.length - base.length)).toBeLessThan(base.length * 0.03); expect(await r.page.evaluate(() => localStorage.length)).toBe(was);
    await ok('visibility', { action: 'hide', target: 3 }); expect((await ok('map_info')).hidden.by_user).toBeGreaterThan(0); const x = await shot('hidden', at); expect(x.text).toMatch(/hidden/); const y = await shot('shown', { ...at, include_hidden: true }); expect(y.text).not.toMatch(/Missing/); expect(y.images[0]).not.toBe(x.images[0]);
    expect((await ok('measure', { from: [300, 100, 64], direction: [1, 0, 0] })).note).toMatch(/hidden/); await ok('visibility', { action: 'show_all' });
    expect(await bad('screenshot', { bright: true, style: 'wireframe' })).toMatch(/only one/); expect(await bad('screenshot', { shots: [{ camera: 9 }] })).toMatch(/numbered from 1/); expect(await bad('screenshot', { shots: [{ kept_view: 4 }] })).toMatch(/kept no view/); expect(await bad('screenshot', { without: ['cats'] })).toMatch(/must be one of/);
  }, 90000);

  test('show moves the view and brings it back', async () => {
    const cam = async () => (await ok('map_info')).user_camera, first = await cam();
    await ok('show', { back: true }); const orig = await cam(); expect(orig).not.toEqual(first);
    await ok('show', { from: [10, 20, 300], at: 'start' }); expect((await cam()).at).toEqual([10, 20, 300]); await ok('show', { target: 'start', side: 'north' }); expect((await cam()).at[1]).toBeGreaterThan(200);
    await ok('show', { back: true }); expect(await cam()).toEqual(orig); expect(await bad('show', { back: true })).toMatch(/nothing to go back/);
    expect((await ok('show', { from: [1, 2, 3], yaw: 90, pitch: 10, add_camera: true })).camera).toBe(2); expect((await ok('map_info')).cameras).toHaveLength(2); await ok('show', { camera: 1 }); await shot('cam', { shots: [{ camera: 2 }] });
    await ok('show', { panel: 'history' }); await expect.poll(() => r.page.locator('[role=tab][aria-selected=true]').allInnerTexts()).toContain('History');
    expect(await bad('show', {})).toMatch(/Say what/); expect(await bad('show', { yaw: 4 })).toMatch(/goes with from/); expect(await bad('show', { script: 'x.nut' })).toMatch(/no script/); expect((await ok('map_info')).selected_count).toBe(0);
  }, 30000);

  test('history, undo to a step and compare', async () => {
    expect((await ok('history')).now_at_step).toBe(0); expect((await ok('compare')).same).toBeTruthy(); expect(await bad('compare', { with: 'previous' })).toMatch(/no earlier version/);
    await ok('create', { items: [{ class: 'light', name: 'lamp', at: [300, 300, 100] }] }); await ok('edit', { items: [{ target: 'lamp', keys: { _light: '255 0 0 300' } }] }); await ok('delete', { target: 5 });
    const h = await ok('history'); expect(h.steps.map((s: any) => s.by)).toEqual(['AI', 'AI', 'AI']); expect(h).toMatchObject({ now_at_step: 3, saved_at_step: 0, unsaved_changes: true }); expect(JSON.stringify(await ok('history', { step: 2 }))).toMatch(/_light.*255 0 0 300/);
    expect((await ok('history', { since: 'last_look' })).steps).toHaveLength(0); expect(await bad('history', { step: 9 })).toMatch(/no step 9/);
    const c = await ok('compare'); expect(c.from_there_to_now).toEqual({ added: 1, removed: 1, changed: 0 }); expect(c.removed).toEqual(['brush #5']);
    expect((await ok('undo', { to_step: 0 })).undone).toHaveLength(3); expect((await ok('compare')).same).toBeTruthy(); expect((await ok('undo', { to_step: 2 })).now_at_step).toBe(2);
    // A step of the user is not passed over by accident.
    await r.page.locator('.views').click({ position: { x: 5, y: 5 } }).catch(() => {}); await ok('select', { target: 'lamp' }); await r.page.keyboard.press('Delete');
    await expect.poll(async () => (await ok('history')).now_at_step).toBe(3); expect((await ok('history')).steps[2].by).toBe('user'); expect(await bad('undo', { to_step: 0 })).toMatch(/made by the user/); expect((await ok('history')).now_at_step).toBe(3);
    await ok('undo', { to_step: 0, include_user: true }); copyFileSync(map, map.replace('.vmf', '.vmx')); writeFileSync(map.replace('.vmf', '.vmx'), MAP.replace('"targetname" "start"', '"targetname" "begin"')); expect(JSON.stringify((await ok('compare', { with: 'previous' })).changed)).toMatch(/begin.*to.*start/);
  }, 60000);

  test('problems can be narrowed and fixed together', async () => {
    const all = await ok('problems'), dead = all.problems.filter((p: any) => /has no brushes/.test(p.text)); expect(dead).toHaveLength(2);
    expect((await ok('problems', { level: 'error', text: 'no brushes' })).problems).toHaveLength(2); expect((await ok('problems', { target: 'empty1' })).problems.every((p: any) => p.objects.includes(12))).toBe(true); expect((await ok('problems', { limit: 1, offset: 1 })).problems[0].text).toBe(all.problems[1].text);
    expect(await bad('problems', { fix_kind: 'Turn around' })).toMatch(/nothing with/); expect(await bad('problems', { object: 3 })).toMatch(/goes with fix/); expect(await bad('problems', { fix_all: true, fix: 'x' })).toMatch(/only one/);
    const at = (await ok('history')).now_at_step; expect((await ok('problems', { fix_kind: 'Delete' })).fixed).toHaveLength(2); expect((await ok('history')).now_at_step).toBe(at + 1); expect((await ok('find', { name: 'empty*' })).found).toBe(0);
    await ok('undo'); expect((await ok('find', { name: 'empty*' })).found).toBe(2);
    await ok('visibility', { action: 'lock', target: 'empty1' }); const f = await ok('problems', { fix_all: true }); expect(f.notes.join()).toMatch(/locked/); expect((await ok('find', { name: 'empty*' })).found).toBe(1); await ok('visibility', { action: 'unlock' }); await ok('undo');
  }, 30000);

  test('editor settings', async () => {
    const s = await ok('editor_settings'); expect(s.settings).toMatchObject({ grid: 16, snap: true, shading: 'lit', left_out_of_view: [] }); expect(s.installed_games.length).toBeGreaterThan(0);
    const n = await ok('editor_settings', { set: { grid: 32, snap: false, shading: 'wireframe', left_out_of_view: ['triggers'], fog: false, fly_speed: 500, field_of_view: 90, lock_textures: false } }); expect(n.settings).toMatchObject({ grid: 32, snap: false, shading: 'wireframe', left_out_of_view: ['triggers'], fog: false, sky: true, fly_speed: 500, field_of_view: 90, lock_textures: false });
    await ok('editor_settings', { set: { grid: 16, snap: true, shading: 'lit', left_out_of_view: [], fog: true, lock_textures: true } }); expect(await bad('editor_settings', { set: { grid: 20 } })).toMatch(/grid must be/); expect(await bad('editor_settings', { set: { theme: 'dark' } })).toMatch(/has no "theme"/);
    expect(JSON.stringify((await ok('editor_settings', { find_command: 'compile' })).commands)).toMatch(/F9/); expect(await bad('editor_settings', { game: 'Half-Life 9' })).toMatch(/There are/);
    const other = s.installed_games.find((g: any) => g.name !== s.game); if (other) { const p = r.call('editor_settings', { game: other.id }); await r.page.getByRole('dialog').getByRole('button', { name: /^(Cancel|No|Don't)/ }).click(); expect((await p).text).toMatch(/said no/); expect((await ok('editor_settings')).game).toBe(s.game); }
  }, 60000);

  test('advice comes without touching anything', async () => {
    const was = readdirSync(dir).sort(), a = await ok('advise', { what: 'func_detail' }); expect(a.note).toMatch(/Nothing/); const c = await ok('advise', { what: 'cubemaps' }); expect(c.note).toMatch(/Nothing/);
    expect(a.next).toMatch(/find_leaks/);
    // A closed room with a post in it, and no cubemap.
    await ok('delete', { target: [2, 3, 4, 5, 'inst', 'empty1', 'empty2', 'trig', 'start'] }); const at = (await ok('history')).now_at_step; await ok('build_room', { min: [0, 0, 0], max: [512, 512, 256], light: true, player_start: true }); const n = await ok('create', { items: [{ min: [200, 200, 0], max: [216, 216, 64] }] });
    const f = await ok('advise', { what: 'func_detail' }), q = await ok('advise', { what: 'cubemaps' }); if (PICS) console.log(JSON.stringify([n, f, q])); expect(f.better_as_func_detail).toHaveLength(1); expect(f.better_as_func_detail[0].size).toEqual([16, 16, 64]); expect(q.cubemaps_missing_at.length).toBeGreaterThan(0); await ok('undo', { to_step: at - 1 });
    expect(readdirSync(dir).sort()).toEqual(was);
  }, 100000);

  test('pictures leave out overlays and ropes too, and never show another map', async () => {
    const at = (await ok('history')).now_at_step, WALL = 'dev/dev_measuregeneric01', see = async (a: object = {}) => (await shot('left', { shots: [{ from: [256, 60, 2128], at: [256, 500, 2128] }], bright: true, ...a })).images[0];
    await ok('build_room', { min: [0, 0, 2000], max: [512, 512, 2256], material: WALL }); await ok('create', { items: [{ class: 'move_rope', at: [100, 480, 2200], name: 'ra', keys: { NextKey: 'rb', Width: '16' } }, { class: 'keyframe_rope', at: [400, 480, 2200], name: 'rb' }, { min: [200, 300, 2000], max: [260, 360, 2060], material: WALL }] });
    const sign = (await ok('place_picture', { items: [{ material: 'signage/signage_exit', at: [256, 256, 2100], toward: 'north', size: [64, 64] }] })).pictures[0].id;
    const base = await see(), rope = await see({ effects: false }), none = await see({ effects: false, leave_out: sign }); expect(await see()).toBe(base); expect(new Set([base, rope, none]).size).toBe(3);
    await ok('delete', { target: ['ra', 'rb'] }); expect(await see()).toBe(rope); await ok('delete', { target: sign }); expect(await see()).toBe(none);
    // Another tab comes to the front half way.
    await ok('open_map', { file: path.join(dir, 'inner.vmf') }); await ok('open_map', { file: map });
    await r.page.evaluate(() => { const ed = (window as any).ed, s = ed.scene, f = s.update; s.update = function () { s.update = f; void ed.go(ed.sheets.find((x: any) => x !== ed.sheet)); return f.call(this); }; });
    expect(await bad('screenshot', { leave_out: 3, shots: Array.from({ length: 6 }, () => ({ from: [256, 60, 2128], at: [256, 500, 2128] })) })).toMatch(/switched to another map/);
    await ok('open_map', { file: map }); await ok('undo', { to_step: at });
  }, 60000);

  test('compile: setups, area, questions and the user\'s own compile', async () => {
    const s = await ok('compile', { action: 'setups' }); expect(s.presets.map((p: any) => p.name)).toEqual(expect.arrayContaining(['current', 'Fast', 'Full']));
    await ok('compile', { action: 'set_area', area: { min: [0, 0, -16], max: [128, 128, 128] } }); expect((await ok('map_info')).chosen_compile_area).toEqual({ min: [0, 0, -16], max: [128, 128, 128] }); await ok('undo'); expect((await ok('map_info')).chosen_compile_area).toBeUndefined();
    await ok('compile', { action: 'set_area', area_around: 'start' }); await ok('compile', { action: 'set_area' }); expect((await ok('map_info')).chosen_compile_area).toBeUndefined();
    for (const [a, m] of [[{ preset: 'Nope' }, /no preset/], [{ preset: 'Fast', quality: 'fast' }, /not both/], [{ area: 'chosen' }, /not chosen/], [{ area: { min: [9000, 9000, 9000], max: [9100, 9100, 9100] } }, /nothing in that area/], [{ area: { min: [1, 1, 1], max: [0, 5, 5] } }, /below max/], [{ only_entities: true }, /whole map once/], [{ lighting: 'ultra', valve_tools: ['lighting'] }, /Ultra/], [{ action: 'status' }, /not compiled/], [{ action: 'stop' }, /Nothing you started/], [{ action: 'users_last' }, /has not compiled/], [{ action: 'hide_leak' }, /No leak/], [{ own_tool: 'x' }, /has no "own_tool"/]] as [object, RegExp][]) expect(await bad('compile', a)).toMatch(m);
    // Playing is asked for, and a no starts nothing.
    const p = r.call('compile', { play: true, start_at: 'user_camera' }); const d = r.page.getByRole('dialog'); await d.waitFor(); expect(await d.innerText()).toMatch(/start .*\?/i); await d.getByRole('button', { name: /^(Cancel|No|Don't)/ }).click(); expect((await p).text).toMatch(/said no/); expect(await bad('compile', { action: 'status' })).toMatch(/not compiled/); expect(readdirSync(dir).some((f) => /_ai/.test(f))).toBe(false);
    // What the window hears of the user's own compile.
    for (const e of [{ type: 'stage', name: 'Geometry' }, { type: 'line', text: 'Error: Brush 3, side 4: bad thing at (10 20 30)' }, { type: 'line', text: 'mseal: closed a gap at (1 2 3) with a nodraw brush, 4 by 5 by 6 units' }, { type: 'line', text: 'mseal: the map is open at (7 8 9)' }]) await send('compile', e);
    expect(await ok('compile', { action: 'users_last' })).toMatchObject({ running: true, stage: 'Geometry' }); await send('compile', { type: 'done', ok: false, message: 'It leaks.', leak: [[0, 0, 0], [9, 9, 9]] });
    const u = await ok('compile', { action: 'users_last', log: { find: 'brush', lines: 1 } }); expect(u).toMatchObject({ ok: false, leaks: true, message: 'It leaks.', closed_gaps: [{ at: [1, 2, 3], size: [4, 5, 6], with: 'nodraw' }], open_gaps: [{ at: [7, 8, 9] }] }); expect(u.errors[0]).toMatchObject({ at: [10, 20, 30], objects: [{ id: 3, what: 'brush #3' }] }); expect(u.log).toMatchObject({ total_lines: 3, matching: 2 }); expect(u.log.more).toMatch(/"from": 2/);
    expect((await ok('map_info')).users_last_compile).toMatchObject({ ok: false });
    // While the user compiles, asking for one clears nothing of theirs.
    await r.page.evaluate(() => (window as any).ed.setLeak([[1, 1, 1], [2, 2, 2]])); await send('compile', { type: 'stage', name: 'Geometry' }); expect(await bad('compile')).toMatch(/user is compiling right now/); expect((await ok('map_info')).leak_line_shown).toBe(true); expect(await bad('compile', { action: 'status' })).toMatch(/not compiled/);
    await send('compile', { type: 'done', ok: true, message: 'Done.' }); await r.page.waitForFunction(() => !(window as any).ed.leak); await r.page.evaluate(() => (window as any).ed.setLeak([[1, 1, 1], [2, 2, 2]])); await ok('compile', { action: 'hide_leak' });
  }, 60000);

  // Writes into the game's own folder, so only when asked for.
  test.skipIf(!process.env.MALLET_COMPILE)('compile for real: an area and a start', async () => {
    const maps = path.join(G, 'maps'), was = readdirSync(maps); expect(was.filter((f) => /^look_ai/.test(f))).toEqual([]);
    const run = async (a: object) => { let x = await ok('compile', a); while (x.running) x = await ok('compile', { action: 'status' }); return x; };
    try {
      const mine = readdirSync(dir).sort(); writeFileSync(path.join(maps, 'look_ai.bsp'), 'the user made this');
      await ok('build_room', { min: [2000, 0, 0], max: [2512, 512, 256], light: true, player_start: true });
      const a = await run({ quality: 'fast', area: { min: [1984, -16, -16], max: [2528, 528, 272] }, start_at: { at: [2100, 100, 16], yaw: 90 } }); expect(a.ok, JSON.stringify(a)).toBe(true); expect(a.play_with).toMatch(/look_ai2_(part|here)$/); expect(a.compiled_limits.Faces).toMatch(/of 65536/); expect(readFileSync(path.join(maps, 'look_ai.bsp'), 'utf8')).toBe('the user made this');
      rmSync(path.join(maps, 'look_ai.bsp'));
      const w = await run({ preset: 'Fast', lighting: 'off' }); expect(w.message).toBeTruthy(); if (PICS) console.log(JSON.stringify(w).slice(0, 3000));
      expect(w).toMatchObject({ ok: true, leaks: true }); expect(w.open_gaps[0].at).toHaveLength(3); expect((await ok('map_info')).leak_line_shown).toBe(true); await ok('compile', { action: 'hide_leak' });
      expect(readdirSync(dir).sort()).toEqual(mine);
    } finally { for (const f of readdirSync(maps)) if (!was.includes(f) && /^look_ai/.test(f)) rmSync(path.join(maps, f)); }
    expect(readdirSync(maps).sort()).toEqual(was.sort());
  }, 300000);

  // Stands in for the real compile, so this comes last.
  test('a leak shows in the map it was compiled from', async () => {
    await r.app.evaluate(({ ipcMain }) => { const g = globalThis as any; ipcMain.removeHandler('mcpCompile'); ipcMain.handle('mcpCompile', () => { g.asked = true; return new Promise((d) => { g.done = d; }); }); });
    const p = r.call('compile', { quality: 'check' }); await expect.poll(() => r.app.evaluate(() => (globalThis as any).asked)).toBe(true); await ok('open_map', { file: path.join(dir, 'inner.vmf') });
    await send('mcp-compile', { type: 'done', ok: true, message: 'It leaks.', leak: [[0, 0, 0], [9, 9, 9]] }); await r.app.evaluate(() => { (globalThis as any).done({ name: 'look_ai', head: null }); });
    expect((await p).json).toMatchObject({ ok: true, leaks: true }); expect((await ok('map_info')).leak_line_shown).toBeUndefined(); await ok('open_map', { file: map }); expect((await ok('map_info')).leak_line_shown).toBe(true); await ok('compile', { action: 'hide_leak' });
  }, 30000);
});
