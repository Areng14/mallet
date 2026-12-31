import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const E = '\x1b', ent = (id: number, keys: Record<string, string>, out: string[][] = [], more = '') => `entity\n{\n"id" "${id}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n${out.length ? `connections\n{\n${out.map(([n, ...r]) => `"${n}" "${r.join(E)}"`).join('\n')}\n}\n` : ''}${more}}\n`;
const box = (id: number, [x, y, z]: number[], [X, Y, Z]: number[], m = 'DEV/DEV_MEASUREWALL01A') => {
  const f = [[[x, Y, Z], [X, Y, Z], [X, y, Z]], [[x, y, z], [X, y, z], [X, Y, z]], [[x, Y, Z], [x, y, Z], [x, y, z]], [[X, Y, z], [X, y, z], [X, y, Z]], [[X, Y, Z], [x, Y, Z], [x, Y, z]], [[X, y, z], [x, y, z], [x, y, Z]]];
  return `solid\n{\n"id" "${id}"\n${f.map((p, i) => `side\n{\n"id" "${id * 10 + i}"\n"plane" "${p.map((q) => `(${q.join(' ')})`).join(' ')}"\n"material" "${m}"\n"uaxis" "[1 0 0 0] 0.25"\n"vaxis" "[0 -1 0 0] 0.25"\n}\n`).join('')}}\n`;
};
const world = (...solids: string[]) => `world\n{\n"id" "1"\n"classname" "worldspawn"\n${solids.join('')}}\n`;
const deep = world(box(9, [0, 0, 0], [16, 16, 16])) + ent(3, { classname: 'logic_relay', targetname: 'deep', origin: '8 0 0' });
const part = world(box(20, [100, 0, 0], [200, 64, 64], 'METAL/BLACK_WALL_METAL_002A')) + ent(3, { classname: 'logic_relay', targetname: 'relay', origin: '64 0 0', message: '$msg' }, [['OnTrigger', 'sub', 'instance:deep;Trigger', '', '1', '-1'], ['OnTrigger', 'proxy', 'ProxyRelay', '', '0', '-1']])
  + ent(6, { classname: 'func_instance_io_proxy', targetname: 'proxy', origin: '0 0 0' }) + ent(7, { classname: 'func_instance', targetname: 'sub', file: 'instances/deep.vmf', origin: '0 0 128', angles: '0 0 0' })
  + ent(8, { classname: 'trigger_once', targetname: 'zone' }, [['OnTrigger', 'relay', 'Trigger', '', '0', '1']], box(21, [0, 100, 0], [64, 164, 64], 'TOOLS/TOOLSTRIGGER'));
const start = world(box(10, [-512, -512, -16], [512, 512, 0])) + ent(2, { classname: 'logic_relay', targetname: 'btn', origin: '0 0 32' }, [['OnTrigger', 'inst', 'instance:relay;Trigger', '', '0', '-1']])
  + ent(4, { classname: 'func_instance', targetname: 'inst', file: 'instances/part.vmf', origin: '0 1000 0', angles: '0 90 0', fixup_style: '0', replace01: '$msg hello' }, [['instance:relay;OnTrigger', 'lamp', 'TurnOn', '', '0', '-1']])
  + ent(5, { classname: 'light', targetname: 'lamp', origin: '200 0 64', _light: '255 255 255 200' }) + ent(11, { classname: 'func_instance', targetname: 'two', file: 'instances/deep.vmf', origin: '2000 0 0', angles: '0 0 0', fixup_style: '0' });
const other = world(box(30, [0, 0, 0], [64, 64, 64])) + ent(31, { classname: 'logic_relay', targetname: 'btn', origin: '32 32 96' }, [['OnTrigger', 'lamp2', 'TurnOn', '', '0', '-1']]) + ent(32, { classname: 'light', targetname: 'lamp2', origin: '500 0 0' });

describe.skipIf(!GAME)('maps, instances and files for AI apps', () => {
  let r: Rig, dir: string, away: string, maps: string; const file = (f: string) => path.join(dir, f), text = (f: string) => readFileSync(file(f), 'utf8');
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t}: ${x.text}`).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} should have failed: ${x.text}`).toBe(true); return x.text; };
  const asked = async (yes: string | null, t: string, a: object = {}) => { const p = r.call(t, a); await r.page.getByRole('dialog').waitFor({ timeout: 10000 }); if (yes) await r.page.getByRole('dialog').getByRole('button', { name: yes, exact: true }).click(); else await r.page.keyboard.press('Escape'); const x = await p; expect(x.error, `${t}: ${x.text}`).toBe(!yes); return yes ? x.json : x.text; };
  const ids = (x: any) => x.objects.map((o: any) => o.id);
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')); away = mkdtempSync(path.join(tmpdir(), 'mallet-other-')); maps = path.join(away, 'gamemaps');
    for (const d of ['instances', 'scripts/vscripts', 'sound/test']) mkdirSync(file(d), { recursive: true }); mkdirSync(maps);
    writeFileSync(file('project.json'), JSON.stringify({ mallet: 1, name: 'Test', game: '' })); writeFileSync(file('test.vmf'), start); writeFileSync(file('instances/part.vmf'), part); writeFileSync(file('instances/deep.vmf'), deep); writeFileSync(file('scripts/vscripts/room.nut'), 'function Go()\r\n{\r\n  EntFire("btn", "Trigger")\r\n}\r\n'); writeFileSync(path.join(away, 'far.vmf'), other); writeFileSync(path.join(away, 'extra.nut'), 'x <- 1\n');
    r = await rig(file('test.vmf'));
    // Nothing here may reach the real game folder, clipboard or Recycle Bin.
    await r.app.evaluate(async ({ ipcMain, clipboard, shell }, m) => {
      const g = globalThis as any; (clipboard as any).writeText = (t: string) => { g.clip = t; }; clipboard.readText = () => g.clip ?? ''; shell.trashItem = async (f: string) => { (g.binned ??= []).push(f); process.getBuiltinModule('node:fs').rmSync(f); };
      const h = (ipcMain as any)._invokeHandlers.get('games'), l: any = await new Promise((done) => { const say = (x: any) => done(x?.result ?? x); const p = h({ _reply: say, _replyChannel: { sendReply: say } }); void p?.then?.((x: any) => x && say(x)); }); for (const q of l) q.mapDir = m;
    }, maps);
    await r.page.reload(); await r.page.waitForSelector('.status');
    expect(await r.page.evaluate((id) => (window as any).api.openGame(id).then((g: any) => g.game.mapDir), path.win32.normalize(GAME!))).toBe(maps);
    await letIn(r); await r.page.keyboard.press('Escape');
  }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [dir, away, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 30000);

  test('things in instances are found and read as placed', async () => {
    const m = await ok('map_info'); expect(m.instances).toMatchObject({ placed: 2, inside_those: 1 }); expect(m.instances.not_found).toBeUndefined(); expect(m.project.name).toBe('Test');
    expect((await ok('find', { class: 'logic_relay' })).found).toBe(1);
    const f = await ok('find', { class: 'logic_relay', inside_instances: true }); expect(ids(f).sort()).toEqual([2, '4/3', '4/7/3', '11/3'].sort());
    const by = Object.fromEntries(f.objects.map((o: any) => [o.id, o])); expect(by['4/3']).toMatchObject({ name: 'inst-relay', at: [0, 1064, 0] }); expect(by['4/7/3']).toMatchObject({ name: 'inst-sub-deep', at: [0, 1008, 128] }); expect(by['11/3']).toMatchObject({ name: 'two-deep', at: [2008, 0, 0] });
    expect(ids(await ok('find', { in: 4, kind: 'brush' }))).toEqual(expect.arrayContaining(['4/20', '4/21', '4/7/9'])); expect(ids(await ok('find', { material: 'black_wall', inside_instances: true }))).toContain('4/20');
    const b = await ok('inspect', { target: '4/20' }); expect(b).toMatchObject({ min: [-64, 1100, 0], max: [0, 1200, 64] }); expect(b.faces.length).toBe(6); expect(await ok('inspect', { target: '4/20', raw: true })).toMatchObject({ min: [100, 0, 0], max: [200, 64, 64] });
    const e = await ok('inspect', { target: 'inst-relay' }); expect(e.id).toBe('4/3'); expect(e.keys.message).toBe('hello'); expect(e.outputs[0].reaches[0]).toMatch(/inst-sub-deep/); expect(JSON.stringify(e.outputs)).toMatch(/lamp/); expect(JSON.stringify(e.triggered_by)).toMatch(/btn.*Trigger/);
    expect((await ok('inspect', { target: '4/3', raw: true })).keys).toMatchObject({ message: '$msg', targetname: 'relay' }); expect((await ok('inspect', { target: 'inst/relay' })).id).toBe('4/3');
    const i = await ok('inspect', { target: 4 }); expect(i.instance.holds).toEqual({ entities: 3, brushes: 2, instances: 1 }); expect(i.instance.passes_in.length + i.instance.passes_out.length).toBeGreaterThanOrEqual(0);
    expect(await bad('inspect', { target: '4/99' })).toMatch(/numbered 99/); expect(await bad('edit', { items: [{ target: '4/3', keys: { message: 'x' } }] })).toMatch(/inside an instance.*open_map/); expect(await bad('delete', { target: '4/7/3' })).toMatch(/open_map/);
    expect(ids(await ok('find', { within: { min: [-70, 1090, -10], max: [10, 1210, 70] }, inside_instances: true }))).toEqual(['4/20']);
    const c = await ok('find', { count_by: 'classname', inside_instances: true }); expect(c.classname.find((x: any) => x.value === 'logic_relay').count).toBe(4);
    expect((await ok('find', { class: 'light', show: ['_light', 'style'] })).objects[0].keys._light).toBe('255 255 255 200'); expect((await ok('find', { in: 4, full: true, class: 'logic_relay' })).objects[0].keys).toBeTruthy();
    expect((await ok('measure', { from: '4/20' })).size).toEqual([64, 100, 64]); expect(JSON.stringify(await ok('measure', { from: [-32, 900, 32], direction: [0, 1, 0] }))).toMatch(/4\/20/);
  }, 60000);

  test('the selection is listed, pictures and new brushes know instances', async () => {
    await ok('select', { target: ['lamp', 'btn'], move_view: false }); expect(ids(await ok('find', { in: 'selected' })).sort()).toEqual([2, 5]); await ok('select', { target: 'lamp', move_view: false }); expect(ids(await ok('find', { in: 'selected' }))).toEqual([5]);
    const c = await ok('create', { items: [{ min: [-32, 1150, 0], max: [32, 1250, 64], material: 'dev/dev_measurewall01a' }] }); expect(JSON.stringify(c.notes)).toMatch(/inside .*inst/); await ok('undo');
    const s = await r.call('screenshot', { shots: [{ target: '4/20' }], size: 512, bright: true }); expect(s.error, s.text).toBe(false); expect(s.images.length).toBe(1); if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from(s.images[0], 'base64'));
  }, 60000);

  test('signals are followed through instances', async () => {
    const t = JSON.stringify(await ok('trace', { target: 'lamp' })); expect(t).toMatch(/inst-relay/); expect(t).toMatch(/btn/); expect(t).toMatch(/inst-zone/);
    expect(JSON.stringify(await ok('trace', { target: 'btn', direction: 'forward' }))).toMatch(/inst-sub-deep/);
    const l = await ok('test_logic', { events: [{ entity: 'btn', output: 'OnTrigger' }] }); expect(JSON.stringify(l.last_input_each_got)).toMatch(/lamp.*TurnOn/); expect(l.what_happens.join('\n')).toMatch(/1 s: inst-relay .*inst-sub-deep/);
    expect(JSON.stringify((await ok('test_logic', { events: [{ entity: 'inst', output: 'instance:zone;OnTrigger' }], watch: 'lamp' })).last_input_each_got)).toMatch(/lamp/); expect(await bad('test_logic', { events: [{ entity: 'inst', output: 'OnTrigger' }] })).toMatch(/is an instance/);
  }, 60000);

  test('a box stands for what is in it', async () => {
    await ok('edit', { items: [{ target: { inside: { min: [100, -100, 0], max: [300, 100, 100] } }, keys: { style: '1' } }] }); expect((await ok('inspect', { target: 'lamp' })).keys.style).toBe('1'); await ok('undo');
    expect(await bad('delete', { target: { inside: { min: [0, 0, -20], max: [10, 10, 10] } } })).toMatch(/1 object reaches/); expect(await bad('delete', { target: { inside: { min: [0, 0, 0] } } })).toMatch(/inside/); expect(await bad('delete', { target: [{ x: 1 }] })).toMatch(/Name objects/);
    // Both places people put touching.
    for (const b of [{ inside: { min: [0, 0, -20], max: [10, 10, 10], touching: true } }, { inside: { min: [0, 0, -20], max: [10, 10, 10] }, touching: true }]) expect(ids(await ok('find', { in: b, kind: 'brush' }))).toEqual([10]);
    expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('connect says when an instance does not pass something on', async () => {
    const x = await ok('connect', { items: [{ from: 'two', output: 'instance:deep;OnTrigger', to: 'lamp', input: 'TurnOff' }] }); expect(x.notes.join()).toMatch(/does not pass out instance:deep;OnTrigger.*ProxyRelay/); await ok('undo');
    expect((await ok('connect', { items: [{ from: 'inst', output: 'instance:relay;OnTrigger', to: 'lamp', input: 'TurnOff' }] })).notes).toBeUndefined(); await ok('undo'); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 30000);

  test('an instance is entered, changed as a copy, and used', async () => {
    const o = await ok('open_map', { instance: 'inst' }); expect(o.map.entered_from.placed_at).toEqual([0, 1000, 0]); expect(o.map.file).toMatch(/part\.vmf$/); expect((await ok('inspect', { target: 3 })).keys.message).toBe('$msg');
    expect(ids(await ok('find', { around: true, class: 'light' }))).toEqual(['around 5']); expect(JSON.stringify(await ok('measure', { from: [-900, 0, 8], direction: [0, 0, -1], around: true }))).toMatch(/around 10/);
    await ok('edit', { items: [{ target: 'relay', keys: { message: 'copied' } }] }); const s = await ok('save'); expect(s.instance).toMatch(/test\.vmf.*use_copy/); expect(text('instances/part.vmf')).toBe(part);
    const b = await ok('open_map', { back: true }); expect(b.map.file).toMatch(/test\.vmf$/); expect(b.unsaved).toBeTruthy(); expect((await ok('inspect', { target: '4/3' })).keys.message).toBe('hello');
    const u = await ok('instance', { action: 'use_copy', target: 'inst' }); expect(u.done).toMatch(/part_claude/); expect((await ok('inspect', { target: '4/3' })).keys.message).toBe('copied'); await ok('undo'); expect((await ok('inspect', { target: '4/3' })).keys.message).toBe('hello');
    const tabs = (await ok('map_info')).tabs; expect(tabs.length).toBe(2); expect(await bad('open_map', { close: 'part' })).toMatch(/unsaved/); expect(await bad('open_map', { close: 'test' })).toMatch(/not opened by an AI/); expect(await bad('open_map', { tab: 1, back: true })).toMatch(/exactly one/);
    await ok('open_map', { tab: 'part' }); await ok('undo'); await ok('open_map', { tab: 'test' }); await ok('open_map', { close: 'part' }); expect((await ok('map_info')).tabs).toBeUndefined();
    const f = await ok('open_map', { file: 'instances/deep' }); expect(f.map.entities).toBe(1); await ok('open_map', { close: 'deep' }); expect((await ok('map_info')).file).toMatch(/test\.vmf$/);
  }, 60000);

  test('instances are made and taken apart', async () => {
    const before = (await ok('map_info')).entities, m = await ok('instance', { action: 'make', target: ['btn', 10], file: 'fresh', name: 'made', origin: [0, 0, 0] });
    expect(m.broken_connections[0]).toMatch(/btn.*OnTrigger/); expect(existsSync(file('instances/fresh.vmf'))).toBe(true); expect((await ok('inspect', { target: 'made-btn' })).at).toEqual([0, 0, 32]); expect((await ok('find', { name: 'btn' })).found).toBe(0);
    expect(await bad('instance', { action: 'make', target: 'lamp', file: 'fresh' })).toMatch(/already a file/); await ok('undo'); expect((await ok('map_info')).entities).toBe(before); expect((await ok('find', { name: 'btn' })).found).toBe(1);
    const c = await ok('instance', { action: 'collapse', target: 'inst' }); expect(c.done).toMatch(/Replaced the instance/); const f = await ok('find', { name: 'inst*' }); expect(f.objects.map((x: any) => x.name).sort()).toEqual(['inst-relay', 'inst-sub-deep', 'inst-zone']); expect(f.objects.find((x: any) => x.name === 'inst-relay').at).toEqual([0, 1064, 0]);
    const outs = (await ok('inspect', { target: 'inst-relay' })).outputs; expect(outs.map((x: any) => x.to).sort()).toEqual(['inst-sub-deep', 'lamp']); expect((await ok('inspect', { target: 'btn' })).outputs[0]).toMatchObject({ to: 'inst-relay', input: 'Trigger' });
    expect((await ok('find', { class: 'func_instance' })).found).toBe(1); expect(ids(await ok('find', { kind: 'brush', within: { min: [-70, 1090, -10], max: [10, 1210, 70] } })).length).toBe(1); expect((await ok('problems')).problems.filter((x: any) => x.level === 'error')).toEqual([]);
    await ok('undo'); expect((await ok('find', { class: 'func_instance' })).found).toBe(2); expect((await ok('inspect', { target: 'btn' })).outputs[0]).toMatchObject({ to: 'inst' }); expect((await ok('map_info')).unsaved_changes).toBe(false); expect(await bad('instance', { action: 'collapse', target: 'lamp' })).toMatch(/not a func_instance/);
  }, 60000);

  test('instances that loop, hide or share numbers are taken apart rightly', async () => {
    const vis = (name: string) => `visgroups\n{\nvisgroup\n{\n"name" "${name}"\n"visgroupid" "1"\n"color" "1 2 3"\n}\n}\n`, ed = 'editor\n{\n"visgroupid" "1"\n"visgroupshown" "1"\n}\n';
    writeFileSync(file('instances/loop.vmf'), world() + ent(3, { classname: 'func_instance', targetname: 'me', file: 'instances\\loop.vmf', origin: '32 0 0' }));
    writeFileSync(file('instances/holder.vmf'), vis('Theirs') + world() + ent(3, { classname: 'func_instance', file: 'instances/deep.vmf', origin: '64 0 0', angles: '0 0 0' }) + ent(4, { classname: 'light', targetname: 'l', origin: '0 0 0' }, [], ed) + `hidden\n{\n${ent(5, { classname: 'light', targetname: 'dark', origin: '0 0 9' })}}\n`);
    const at = (await ok('history')).now_at_step, inst = (name: string, f: string, y: number) => ({ class: 'func_instance', name, at: [0, y, 0], keys: { file: `instances/${f}.vmf` } });
    await ok('visgroup', { action: 'create', name: 'Mine', target: 'lamp' }); await ok('create', { items: [inst('lp', 'loop', -2000), inst('h1', 'holder', -3000), inst('h2', 'holder', -4000)] });
    const m = (await ok('map_info')).instances; expect(m.not_found).toBeUndefined(); expect(m.note).toMatch(/holds itself/); expect(await bad('instance', { action: 'collapse', target: 'lp' })).toMatch(/holds itself/);
    for (const t of ['h1', 'h2']) await ok('instance', { action: 'collapse', target: t }); expect((await ok('find', { name: '*InstanceAuto*' })).objects.map((x: any) => x.name)).toEqual(['h1-InstanceAuto0-deep', 'h2-InstanceAuto1-deep']);
    expect((await ok('inspect', { target: 'h1-dark' })).hidden).toBeTruthy(); expect((await ok('visgroup', { action: 'list' })).visgroups).toMatchObject([{ name: 'Mine', objects: 1 }]);
    await ok('paste', { vmf: vis('Other') + world() + ent(1, { classname: 'light', targetname: 'pasted' }, [], ed), at: [8, 8, 8] }); expect(await ok('inspect', { target: 'pasted' })).toMatchObject({ at: [8, 8, 8] }); expect((await ok('inspect', { target: 'pasted' })).visgroups).toBeUndefined();
    expect(await bad('connect', { items: [{ from: 'btn', output: 'OnTrigger', to: 'inst-relay', input: 'Trigger' }] })).toMatch(/instance:relay;Trigger/);
    await ok('undo', { to_step: at }); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('making and taking apart keeps groups, visgroups and hiding', async () => {
    const at = (await ok('history')).now_at_step; await ok('create', { items: [{ class: 'light', name: 'p', at: [0, 0, 64], keys: { parentname: 'lamp' } }, { class: 'light', name: 'q', at: [0, 64, 64] }] }); await ok('group', { target: ['p', 'q'] }); await ok('visgroup', { action: 'create', name: 'In', target: 'q' }); await ok('visgroup', { action: 'hide', name: 'In' });
    const g = (await ok('inspect', { target: 'p' })).group; expect(JSON.stringify((await ok('instance', { action: 'make', target: `group:${g}`, file: 'kept', name: 'k', origin: [0, 0, 0] })).notes)).toMatch(/parentname = lamp/); await ok('instance', { action: 'collapse', target: 'k' });
    const p = await ok('inspect', { target: 'k-p' }), q = await ok('inspect', { target: 'k-q' }); expect(p.group).toBe(q.group); expect(p.group_size).toBe(2); expect(q).toMatchObject({ visgroups: ['In'], at: [0, 64, 64], hidden: 'visgroup In' }); expect(p.hidden).toBeUndefined(); await ok('visgroup', { action: 'show', name: 'In' }); expect((await ok('inspect', { target: 'k-q' })).hidden).toBeUndefined();
    await ok('undo', { to_step: at }); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('pieces come from other maps, text and the clipboard', async () => {
    const far = path.join(away, 'far.vmf'); expect(await asked(null, 'find', { map: far, kind: 'any' })).toMatch(/said no/); expect((await asked('Let it', 'find', { map: far, kind: 'any' })).found).toBe(3); expect((await ok('inspect', { map: far, target: 'btn' })).objects[0].id).toBe(31);
    const p = await ok('paste', { from_map: far, target: { inside: { min: [0, 0, 0], max: [64, 64, 100] } }, at: [300, 300, 0] }); expect(p.objects.length).toBe(2); const b = p.objects.find((x: any) => x.brush); expect(b).toMatchObject({ min: [268, 268, 0], max: [332, 332, 64] }); expect(p.objects.find((x: any) => x.class).name).not.toBe('btn'); expect(JSON.stringify(p.notes)).toMatch(/number added/); await ok('undo');
    const v = await ok('paste', { vmf: ent(1, { classname: 'info_nonsense', targetname: 'n', origin: '1 2 3' }), at: [8, 8, 8], yaw: 90 }); expect(v.objects[0].at).toEqual([8, 8, 8]); expect(JSON.stringify(v.notes)).toMatch(/no class info_nonsense/); await ok('undo');
    expect(await bad('paste', { vmf: 'hello' })).toMatch(/no solid or entity/); expect(await bad('paste', { vmf: 'x', from_clipboard: true })).toMatch(/exactly one/); await r.app.evaluate(() => { (globalThis as any).clip = 'secret { words'; }); expect(await bad('paste', { from_clipboard: true })).not.toMatch(/secret/);
    await ok('paste', { copy: 'lamp' }); const k = await ok('paste', { from_clipboard: true, move: [0, 0, 64], keep_names: true }); expect(k.objects[0]).toMatchObject({ name: 'lamp', at: [200, 0, 128] }); await ok('undo'); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('project files are listed, read, written and checked', async () => {
    const l = await ok('files', { action: 'list' }); expect(l.files.map((x: any) => x.file)).toEqual(expect.arrayContaining(['test.vmf', 'instances/part.vmf', 'scripts/vscripts/room.nut'])); expect((await ok('files', { action: 'list', kind: 'script' })).found).toBe(1);
    const t = await ok('files', { action: 'read', path: 'room.nut' }); expect(t.text).toMatch(/EntFire/); expect(t.functions[0]).toBe('Go() line 1'); expect((await ok('files', { action: 'search', text: 'entfire' })).lines[0]).toMatchObject({ file: 'scripts/vscripts/room.nut', line: 3 });
    const v = await ok('files', { action: 'read', path: 'instances/part.vmf' }); expect(v).toMatchObject({ brushes: 2, use_as_instance: 'instances/part.vmf' }); expect((await ok('files', { action: 'script_help', text: 'SetOrigin' })).functions[0].name).toBe('SetOrigin');
    for (const p of ['C:/Windows/win.ini', '../../x.txt', 'scripts/../../x.txt']) expect(await bad('files', { action: 'read', path: p })).toMatch(/Only files/); expect(await bad('files', { action: 'read', path: 'nothing.nut' })).toMatch(/Neither/);
    const w = await ok('write_file', { path: 'new.nut', text: 'function A()\n{\n  EntFire("btn", "Triger")\n}\n' }); expect(w.file).toBe('scripts/vscripts/new.nut'); expect(w.problems[0]).toMatchObject({ line: 3 }); expect((await ok('files', { action: 'check', path: 'new.nut' })).found).toBe(w.problems.length);
    const a = { path: 'room.nut', replace: [{ old: '"btn", "Trigger"', new: '"lamp", "TurnOn"' }] }; const was = text('scripts/vscripts/room.nut'); await asked(null, 'write_file', a); expect(text('scripts/vscripts/room.nut')).toBe(was); await asked('Change it', 'write_file', a); expect(text('scripts/vscripts/room.nut')).toBe(was.replace('"btn", "Trigger"', '"lamp", "TurnOn"'));
    expect(await bad('write_file', { path: 'room.nut', replace: [{ old: 'nope', new: '' }] })).toMatch(/not in the file/); for (const p of ['scripts/x.exe', 'project.json', 'scripts/../y.txt', 'test.vmf', '../z.nut']) expect(await bad('write_file', { path: p, text: 'x' })).toBeTruthy(); expect(existsSync(path.join(dir, '..', 'z.nut'))).toBe(false);
    const add = await asked('Add', 'project', { action: 'add', files: [path.join(away, 'extra.nut')] }); expect(add.added).toEqual(['scripts/vscripts/extra.nut']); expect(await bad('project', { action: 'add', files: ['C:/a.exe'] })).toMatch(/not a kind/);
    await asked('Delete', 'project', { action: 'delete', file: 'scripts/vscripts/extra.nut' }); expect(existsSync(file('scripts/vscripts/extra.nut'))).toBe(false); expect(await bad('project', { action: 'delete', file: 'test.vmf' })).toMatch(/open in a tab/);
    const n = await ok('save', { name: 'room_v2' }); expect(readFileSync(n.file, 'utf8')).toMatch(/lamp/); expect(await bad('save', { name: 'room_v2' })).toMatch(/already a file/); expect(await bad('save', { name: '../up' })).toMatch(/file name only/); expect(text('test.vmf')).toBe(start);
  }, 60000);

  test('maps and projects are made, packed and unpacked', async () => {
    const n = await ok('new_map', { name: 'second' }); expect(n.map.file).toBe(file('second.vmf')); expect(await bad('new_map', { name: 'second' })).toMatch(/already/); await ok('open_map', { close: 'second' });
    const x = await ok('project', { action: 'export' }); expect(x.file).toBe(file('Test.mallet')); expect((await asked('Export', 'project', { action: 'export', file: path.join(away, 'out.mallet') })).file).toBe(path.join(away, 'out.mallet'));
    const im = await asked('Import', 'project', { action: 'import', file: path.join(away, 'out.mallet') }); expect(im.map.file.startsWith(maps)).toBe(true); expect(im.map.entities).toBe(4);
    const c = await ok('project', { action: 'create', name: 'blank' }); expect(c.map.file.startsWith(maps)).toBe(true); expect(c.map.entities).toBe(0);
    const e = await ok('new_map'); expect(e.map.file).toBe('Not saved yet'); expect(await bad('files', { action: 'search', text: 'x' })).toMatch(/not in one/); await ok('create', { items: [{ class: 'light', at: [0, 0, 0], name: 'one' }] });
    const o = await asked('Make project', 'project', { action: 'create', name: 'fromopen', from_open_map: true }); expect(o.map.project.name).toBe('fromopen'); expect(o.map.entities).toBe(1);
    await ok('open_map', { file: file('test.vmf') }); expect((await ok('map_info')).entities).toBe(4); expect(text('test.vmf')).toBe(start);
  }, 60000);

  test('odd cases', async () => {
    await ok('create', { items: [{ class: 'func_instance', at: [0, -2000, 0], keys: { file: 'instances/part.vmf', fixup_style: '0' } }, { class: 'func_instance', name: 'post', at: [0, -3000, 0], keys: { file: 'instances/deep.vmf', fixup_style: '1' } }, { class: 'func_instance', name: 'bare', at: [0, -4000, 0], keys: { file: 'instances/deep.vmf', fixup_style: '2' } }, { class: 'func_instance', name: 'lost', at: [0, -5000, 0], keys: { file: 'instances/none.vmf' } }] });
    const f = await ok('find', { class: 'logic_relay', inside_instances: true }), names = f.objects.map((x: any) => x.name); expect(names).toEqual(expect.arrayContaining([expect.stringMatching(/^InstanceAuto[1-9]\d*-relay$/), 'deep-post', 'deep'])); expect(f.files_not_found).toEqual(['instances/none.vmf']);
    expect(await bad('instance', { action: 'collapse', target: ['lost'] })).toMatch(/not found/); expect(await bad('open_map', { instance: 'lost' })).toMatch(/not found/); expect(await bad('open_map', { instance: '4/7' })).toMatch(/outer one/); expect(await bad('open_map', { instance: 'lamp' })).toMatch(/not a func_instance/);
    const c = await ok('instance', { action: 'collapse', target: { inside: { min: [-600, -2600, -600], max: [600, -1400, 600] } } }); expect(JSON.stringify(c.notes)).toMatch(/instance_1/); expect((await ok('find', { name: 'instance_1-*' })).found).toBeGreaterThan(1);
    const u = await ok('instance', { action: 'use_copy', target: 'lost', file: 'instances/deep.vmf' }); expect(u.done).toMatch(/instances\/deep\.vmf/); expect(await bad('instance', { action: 'use_copy', target: 'lost', file: 'test.vmf' })).toMatch(/cannot hold itself/); await ok('undo', { steps: 3 }); expect((await ok('map_info')).unsaved_changes).toBe(false);
    const n = await asked('Let it', 'open_map', { file: path.join(maps, 'none', '..', '..', 'far2.vmf') }).catch((e) => String(e)); expect(n).toMatch(/could not be opened|far2/);
    const w = await ok('new_map', { from: 'instances/part.vmf', name: 'copied' }); expect(w.map.file).toBe(file('copied.vmf')); expect(w.map.instances.not_found).toBeUndefined(); await ok('open_map', { close: 'copied' }); await ok('open_map', { tab: 'test' });
  }, 60000);

  test('kept work and locked things', async () => {
    const rec = path.join(r.data, 'recovery'); mkdirSync(rec, { recursive: true }); writeFileSync(path.join(rec, 'a9993e364706816a.vmf'), other); writeFileSync(path.join(rec, 'a9993e364706816a.json'), JSON.stringify({ id: 'abc', pid: 1, path: null, time: Date.now() }));
    expect((await ok('map_info')).unsaved_work_kept[0].recovery).toBe('abc'); expect(await bad('open_map', { recovery: 'zzz' })).toMatch(/no kept work/); const o = await asked('Open it', 'open_map', { recovery: 'abc' }); expect(o.map).toMatchObject({ file: 'Not saved yet', unsaved_changes: true, entities: 2 }); await ok('open_map', { tab: 'test' });
    await ok('visibility', { action: 'lock', target: 'inst' }); expect(await bad('instance', { action: 'collapse', target: 'inst' })).toMatch(/locked/); expect(await bad('instance', { action: 'make', target: 'inst', file: 'locky' })).toMatch(/locked/); expect(existsSync(file('instances/locky.vmf'))).toBe(false);
  }, 60000);
  // Takes over a minute, since a call waits 40 seconds for the user.
  test.runIf(process.env.SLOW)('a late yes is not done twice', async () => {
    const a = { path: 'room.nut', replace: [{ old: 'Go', new: 'Went' }] }, w = await ok('write_file', a); expect(w.waiting).toBe(true); await r.page.getByRole('dialog').getByRole('button', { name: 'Change it', exact: true }).click(); await r.page.waitForTimeout(300);
    expect((await ok('write_file', a)).done).toMatch(/Changed/); expect(text('scripts/vscripts/room.nut')).toMatch(/Went/);
    writeFileSync(path.join(away, 'sub.vmf'), other); const f = path.join(away, 'late'); mkdirSync(f); writeFileSync(path.join(f, 'late.vmf'), other); const o = { file: path.join(f, 'late.vmf') };
    expect((await ok('open_map', o)).waiting).toBe(true); await r.page.getByRole('dialog').getByRole('button', { name: 'Let it', exact: true }).click(); await r.page.waitForTimeout(1000); expect((await ok('open_map', o)).map.file).toMatch(/late\.vmf$/); expect((await ok('find', { map: path.join(f, 'late.vmf') })).found).toBe(2);
  }, 150000);
});
