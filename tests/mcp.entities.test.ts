import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const E = '\x1b', ent = (id: number, keys: Record<string, string>, out: string[][] = []) => `entity\n{\n"id" "${id}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n${out.length ? `connections\n{\n${out.map(([n, ...r]) => `"${n}" "${r.join(E)}"`).join('\n')}\n}\n` : ''}}\n`;
const start = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'
  + ent(2, { classname: 'prop_floor_button', targetname: 'btn', origin: '100 100 0', angles: '0 0 0' }, [['OnPressed', 'door', 'Open', '', '0', '-1'], ['OnPressed', 'door', 'Open', '', '2', '-1'], ['OnUnPressed', 'door', 'Close', '', '0', '-1'], ['OnPressed', 'gone', 'Trigger', '', '0', '1']])
  + ent(3, { classname: 'prop_testchamber_door', targetname: 'door', origin: '300 100 0', angles: '0 0 0' })
  + ent(4, { classname: 'func_instance', targetname: 'inst', file: 'instances/part.vmf', origin: '0 500 0', angles: '0 0 0', replace01: '$door_name old' })
  + ent(5, { classname: 'light_spot', targetname: 'spot', origin: '0 0 256', angles: '0 0 0', pitch: '0', _light: '255 0 0 500' })
  + ent(6, { classname: 'light_spot', targetname: 'spot2', origin: '64 0 256', angles: '0 0 0', _light: '1 2 3 4' })
  + ent(7, { classname: 'prop_floor_button', targetname: 'btn2', origin: '100 300 0', angles: '0 0 0' });
const part = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n' + ent(2, { classname: 'func_instance_parms', parm1: '$door_name target_destination exit', parm2: '$speed integer 100' }) + ent(3, { classname: 'logic_relay', targetname: '$door_name', message: '$extra' });

describe.skipIf(!GAME)('entity tools for AI apps', () => {
  let r: Rig, dir: string; const nut = () => readFileSync(path.join(dir, 'scripts/vscripts/room.nut'), 'utf8');
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t}: ${x.text}`).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} should have failed: ${x.text}`).toBe(true); return x.text; };
  const hist = async () => (await ok('map_info')).recent_changes as string[];
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')); for (const d of ['instances', 'scripts/vscripts']) mkdirSync(path.join(dir, d), { recursive: true });
    writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ mallet: 1, name: 'Test', game: '' })); writeFileSync(path.join(dir, 'test.vmf'), start); writeFileSync(path.join(dir, 'instances/part.vmf'), part); writeFileSync(path.join(dir, 'scripts/vscripts/room.nut'), 'EntFire("btn2", "PressIn");\r\n');
    r = await rig(path.join(dir, 'test.vmf')); await letIn(r); await r.page.keyboard.press('Escape');
  }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 30000);

  test('gates are made, wired, read and changed as one thing', async () => {
    const g = await ok('gate', { action: 'create', kind: 'AND', name: 'both', at: [0, 0, 64], inputs: 3 });
    expect(g.inputs.map((x: any) => x.input)).toEqual(['A', 'B', 'C']); expect(g.kind).toBe('AND'); expect((await hist()).at(-1)).toBe('Add AND gate (Claude)');
    const c = await ok('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'both', input: 'A' }, { from: 'btn2', output: 'OnPressed', to: 'both', input: 'input b', parameter: 'true' }, { from: 'btn2', output: 'OnUnPressed', to: 'both', input: 'B' }, { from: 'both', output: 'true', to: 'door', input: 'Open' }] });
    expect(JSON.stringify(c.notes)).toMatch(/turns input A of both.* on\. Connect OnUnPressed too/); expect(JSON.stringify(c.notes)).not.toMatch(/OnUnPressed turns input B.*Connect/);
    const i = await ok('inspect', { target: 'both' }); expect(i.gate).toMatchObject({ kind: 'AND', inputs: [{ input: 'A', set_by: [expect.stringMatching(/btn .*OnPressed: on/)] }, { set_by: [expect.stringMatching(/: on/), expect.stringMatching(/: off/)] }, { set_by: [] }] }); expect(i.outputs[0]).toMatchObject({ number: 1, output: 'OnAllTrue', to: 'door' });
    const f = await ok('find', { name: 'both_*' }); expect(f.objects.length).toBe(5); expect(f.objects[0].part_of_gate).toMatch(/both/);
    expect(await bad('edit', { items: [{ target: 'both_a', keys: { targetname: 'x' } }] })).toMatch(/hidden part of the AND gate/);
    expect(await bad('delete', { target: 'both_result' })).toMatch(/hidden part/); expect(await bad('connect', { items: [{ from: 'both_test', remove: true }] })).toMatch(/hidden part/); expect(await bad('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'both_result', input: 'SetValue', parameter: '1' }] })).toMatch(/hidden part/);
    expect(await bad('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'both', input: 'F' }] })).toMatch(/no input F.*A, B, C/); expect(await bad('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'both', input: 'Nope' }] })).toMatch(/is a gate/); expect(await bad('edit', { items: [{ target: 'both', class: 'logic_relay' }] })).toMatch(/gate/); expect(await bad('edit', { items: [{ target: 'both', keys: { Branch01: 'x' } }] })).toMatch(/gate tool/);
    const got = async (...e: string[]) => Object.values((await ok('test_logic', { events: e.map((x) => ({ entity: x, output: 'OnPressed' })), watch: 'both' })).last_input_each_got).length; expect(await got('btn')).toBe(0);
    await ok('gate', { action: 'set_start', target: 'both', input: 'C', on: true }); expect((await ok('inspect', { target: 'both' })).gate.inputs[2].on_at_start).toBe(true);
    expect(await bad('gate', { action: 'set_kind', target: 'both', kind: 'XOR' })).toMatch(/It can be: AND, OR/); expect((await ok('gate', { action: 'set_kind', target: 'both', kind: 'NOR' })).kind).toBe('NOR');
    const d = await ok('gate', { action: 'remove_input', target: 'both', input: 'B' }); expect(d.inputs.length).toBe(2); expect((await ok('connections', { from: 'btn2' })).found).toBe(0);
    expect((await ok('gate', { action: 'add_input', target: 'both' })).inputs.length).toBe(3);
    await ok('edit', { items: [{ target: 'both', keys: { origin: '8 8 8' } }] }); expect((await ok('inspect', { target: 'both_a' })).at).toEqual([8, 8, 8]);
    expect((await ok('map_info')).logic_gates).toEqual({ NOR: 1 }); expect(await bad('gate', { action: 'create', kind: 'XOR', at: [0, 0, 0], inputs: 3 })).toMatch(/2 inputs/); expect(await bad('gate', { action: 'create', kind: 'OR', at: [0, 0, 0], name: 'door' })).toMatch(/already named/);
    expect((await ok('graph')).gate_inputs_nothing_sets[0]).toMatch(/both.*B, C/);
    await ok('set_logic', { logic: 'door = both', replace: true }); expect((await ok('connections', { from: 'both' })).connections.map((x: any) => x.output)).toEqual(['OnAllTrue', 'OnAllFalse']);
    await ok('undo', { steps: 8 }); expect((await ok('find', { name: 'both*' })).found).toBe(0); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('connections are searched, changed, copied and removed exactly', async () => {
    expect((await ok('connections')).found).toBe(4); expect((await ok('connections', { broken: true })).connections).toMatchObject([{ number: 4, to: 'gone', broken: true }]); expect((await ok('connections', { delayed: true, to: 'door' })).connections).toMatchObject([{ number: 2, delay: 2 }]); expect((await ok('connections', { text: 'close', output: 'on*' })).found).toBe(1); expect((await ok('connections', { to: 'gone' })).found).toBe(1);
    const outs = async (t = 'btn') => (await ok('inspect', { target: t })).outputs;
    await ok('connect', { items: [{ from: 'btn', number: 2, change: { delay: 5, times: 3, input: 'Close' } }, { from: 'btn', to: 'gone', change: { to: 'btn2', input: 'PressIn' } }] });
    expect(await outs()).toMatchObject([{ delay: undefined }, { delay: 5, times: 3, input: 'Close' }, {}, { to: 'btn2', input: 'PressIn', once: true }].map((x) => JSON.parse(JSON.stringify(x))));
    await ok('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'door', delay: 5, remove: true }, { from: 'btn', number: 4, remove: true }] }); expect((await outs()).length).toBe(2);
    expect(await bad('connect', { items: [{ from: 'btn', number: 1, remove: true }, { from: 'btn', number: 1, remove: true }] })).toMatch(/Item 2.*already removed/); expect((await outs()).length).toBe(2); expect(await bad('connect', { items: [{ from: 'btn', number: 9, remove: true }] })).toMatch(/no connection number 9/);
    expect(await bad('connect', { items: [{ from: 'btn', number: 1, change: { output: 'OnPresed' } }] })).toMatch(/no output/);
    await ok('connect', { items: [{ copy_from: 'btn', from: 'btn2' }] }); expect((await outs('btn2')).length).toBe(2);
    await ok('connect', { items: [{ to: 'door', input: 'Close', remove: true }] }); expect((await ok('connections', { to: 'door' })).connections.map((x: any) => x.input)).toEqual(['Open', 'Open']);
    await ok('connect', { items: [{ copy_from: 'btn', from: 'btn2', move: true }] }); expect((await outs()).length).toBe(0); expect(await bad('connect', { items: [{ copy_from: 'btn2', from: 'spot' }] })).toMatch(/none of them can fire/); expect(await bad('connect', { items: [{ output: 'OnPressed', to: 'door', input: 'Open' }] })).toMatch(/from is needed/);
    await ok('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'door', input: 'Open', times: 2 }] }); expect(await outs()).toMatchObject([{ times: 2 }]);
    const x = await ok('delete', { target: 'door', connections: true }); expect(x.done).toMatch(/3 connections/); expect((await ok('connections')).found).toBe(0); await ok('undo'); expect((await ok('connections')).found).toBe(3);
    await ok('undo', { steps: 6 }); expect((await outs()).length).toBe(4);
  }, 60000);

  test('edit knows flags, directions, copying and instance parameters', async () => {
    const see = (t: string) => ok('inspect', { target: t });
    await ok('edit', { items: [{ target: 'btn', face: { toward: 'btn2' } }, { target: 'spot', face: { toward: 'down' } }, { target: 'spot2', copy_from: 'spot', only: ['_light'] }] });
    expect(await see('btn')).toMatchObject({ keys: { angles: '0 90 0' }, points: { angles: 'North' } }); expect(await see('spot')).toMatchObject({ keys: { angles: '90 0 0', pitch: '-90' }, points: { angles: 'Down' } }); expect((await see('spot2')).keys).toMatchObject({ _light: '255 0 0 500', targetname: 'spot2', angles: '0 0 0' });
    expect(await bad('edit', { items: [{ target: 'btn', face: { toward: 'north', key: 'movedir' } }] })).toMatch(/no direction key/);
    await ok('create', { items: [{ class: 'func_door', min: [0, 0, 0], max: [64, 16, 64], name: 'slab' }] }); await ok('edit', { items: [{ target: 'slab', flags: { 'Touch Opens': true, 32: true }, face: { toward: 'up', key: 'movedir' } }] });
    const s = await see('slab'); expect(Number(s.keys.spawnflags) & (1024 | 32)).toBe(1024 | 32); expect(s.points.movedir).toBe('Up'); expect(s.flags_on).toContain('Touch Opens'); await ok('edit', { items: [{ target: 'slab', flags: { 'touch opens': false } }] }); expect((await see('slab')).flags_on).not.toContain('Touch Opens');
    expect(await bad('edit', { items: [{ target: 'slab', flags: { Wobble: true } }] })).toMatch(/no flag "Wobble".*Touch Opens/); expect(JSON.stringify(s.means)).toMatch(/: /);
    const i = await see('inst'); expect(i.parameters).toEqual([{ name: '$door_name', type: 'target_destination', default: 'exit', set_to: 'old', key: 'replace01' }, { name: '$speed', type: 'integer', default: '100' }, { name: '$extra', note: 'Not declared in the file.' }]);
    const e = await ok('edit', { items: [{ target: 'inst', fixups: { door_name: 'way out', $speed: 5, $nope: 'x' }, fixup_style: 'none' }] }); expect(JSON.stringify(e.notes)).toMatch(/does not use \$nope/);
    expect((await see('inst')).keys).toMatchObject({ replace01: '$door_name way out', replace02: '$speed 5', replace03: '$nope x', fixup_style: '2' }); await ok('edit', { items: [{ target: 'inst', fixups: { $speed: null } }] }); expect((await see('inst')).keys.replace02).toBeUndefined(); expect(await bad('edit', { items: [{ target: 'btn', fixups: { a: 1 } }] })).toMatch(/not a func_instance/);
    await ok('undo', { steps: 6 }); expect((await see('inst')).keys.replace01).toBe('$door_name old');
  }, 60000);

  test('scripts follow a new name only after a yes', async () => {
    await expect.poll(async () => { const e = await ok('edit', { items: [{ target: 'btn2', keys: { targetname: 'btn9' } }] }); await ok('undo'); return JSON.stringify(e.notes ?? ''); }, { timeout: 8000 }).toMatch(/room\.nut/); expect(nut()).toMatch(/btn2/);
    const a = { items: [{ target: 'btn2', keys: { targetname: 'btn9' } }], update_scripts: true };
    let p = r.call('edit', a); await r.page.getByRole('dialog').waitFor(); await r.page.keyboard.press('Escape'); expect((await p).error).toBe(true); expect((await ok('find', { name: 'btn2' })).found).toBe(1);
    p = r.call('edit', a); await r.page.getByRole('dialog').getByRole('button', { name: 'Change', exact: true }).click(); const x = await p; expect(x.error, x.text).toBe(false); expect(x.json.scripts_updated).toEqual(['scripts/vscripts/room.nut']); expect(nut()).toBe('EntFire("btn9", "PressIn");\r\n'); await ok('undo');
  }, 30000);

  test('visgroups, groups, hiding and locks', async () => {
    const v = await ok('visgroup', { action: 'create', name: 'Lights', target: ['spot', 'spot2'], color: '10 20 30' }); expect(v.visgroup).toMatchObject({ name: 'Lights', objects: 2, shown: true, color: '10 20 30' });
    await ok('visgroup', { action: 'create', name: 'Deep', inside: 'Lights', target: 'btn' }); await ok('visgroup', { action: 'hide', name: 'lights' });
    expect((await ok('find', { class: 'light_spot' })).objects[0].hidden).toBe('visgroup Lights'); expect((await ok('inspect', { target: 'btn' })).visgroups).toEqual(['Deep']); expect((await ok('map_info')).visgroups).toMatchObject([{ name: 'Lights', objects: 3, shown: false }, { name: 'Deep', inside: 'Lights', shown: false }]);
    await ok('visgroup', { action: 'delete', name: 'Lights' }); expect((await ok('find', { class: 'light_spot' })).objects[0].hidden).toBeUndefined(); expect((await ok('visgroup', { action: 'list' })).visgroups).toMatchObject([{ name: 'Deep', shown: false }]);
    await ok('visgroup', { action: 'show', name: 'Deep' }); await ok('visgroup', { action: 'rename', name: 'Deep', new_name: 'Buttons' }); await ok('visgroup', { action: 'add', name: 'Buttons', target: 'btn2' }); await ok('visgroup', { action: 'remove', name: 'Buttons', target: 'btn' }); await ok('visgroup', { action: 'color', name: 'Buttons', color: '1 2 3' }); expect((await ok('visgroup', { action: 'list' })).visgroups).toMatchObject([{ name: 'Buttons', objects: 1, color: '1 2 3' }]);
    expect(await bad('visgroup', { action: 'hide', name: 'Nope' })).toMatch(/It has: Buttons/); await ok('undo', { steps: 9 });
    const g = await ok('group', { target: ['btn', 'btn2'] }); expect((await ok('select', { target: `group:${g.group}` })).selected.length).toBe(2); await ok('transform', { target: `group:${g.group}`, move: [0, 0, 8] }); expect((await ok('inspect', { target: 'btn2' }))).toMatchObject({ at: [100, 300, 8], group: g.group, group_size: 2 });
    await ok('group', { target: 'btn', ungroup: true }); expect((await ok('inspect', { target: 'btn' })).group).toBeUndefined(); expect(await bad('group', { target: 'btn' })).toMatch(/at least two/); await ok('undo', { steps: 3 }); expect((await ok('select', { target: 'like:btn' })).selected.length).toBe(2);
    await ok('visibility', { action: 'only', target: 'door' }); expect((await ok('find', { name: 'btn' })).objects[0].hidden).toMatch(/window/); expect((await ok('find', { name: 'door' })).objects[0].hidden).toBeUndefined(); await ok('visibility', { action: 'show', target: 'btn' }); expect((await ok('find', { name: 'btn' })).objects[0].hidden).toBeUndefined(); await ok('visibility', { action: 'show_all' }); expect((await ok('map_info')).hidden_objects).toBeUndefined(); await ok('visibility', { action: 'hide', target: 'spot' }); expect((await ok('select', { target: 'spot' })).note).toMatch(/does not see/); await ok('visibility', { action: 'show_all' });
    await ok('visibility', { action: 'lock', target: 'door' }); for (const [t, a] of [['delete', { target: 'door' }], ['edit', { items: [{ target: 'door', keys: { skin: 1 } }] }], ['group', { target: ['door', 'btn'] }]] as const) expect(await bad(t, a)).toMatch(/locked in Mallet/);
    expect((await ok('inspect', { target: 'door' })).locked).toBe(true); expect((await ok('map_info')).locked_objects).toBe(1); await ok('visibility', { action: 'unlock' }); await ok('edit', { items: [{ target: 'door', keys: { skin: 1 } }] }); await ok('undo'); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('prefabs are saved, listed and placed', async () => {
    expect(await bad('prefab', { action: 'place', name: 'pair', at: [0, 0, 0] })).toMatch(/There is no prefab "pair"/); await ok('prefab', { action: 'save', name: 'pair', target: ['btn', 'door'] }); expect(existsSync(path.join(r.data, 'prefabs/pair.vmf'))).toBe(true); expect((await ok('map_info')).selected_count).toBeGreaterThanOrEqual(0);
    const l = await r.call('prefab', { action: 'list', pictures: true }); expect(l.json.prefabs.filter((n: string) => !n.startsWith('Portal 2: '))).toEqual(['pair']); expect(l.images.length).toBe(1);
    const x = await ok('prefab', { action: 'place', name: 'Pair', at: [1000, 1000, 32], on_floor: true, yaw: 90 }); expect(x.objects.map((o: any) => o.name).sort()).toEqual(['btn_2', 'door_2']); expect(x.bounds.min[2]).toBeCloseTo(32, 0); expect((await ok('connections', { from: 'btn_2', to: 'door_2' })).found).toBe(3); expect(x.objects[0].group).toBe(x.objects[1].group);
    const [p, q] = x.objects.map((o: any) => o.at); expect(Math.abs(p[1] - q[1])).toBeCloseTo(200, 0); await ok('undo');
    expect(await bad('prefab', { action: 'save', name: 'pair', target: 'btn' })).toMatch(/already a prefab/); expect(await bad('prefab', { action: 'save', name: '../x', target: 'btn' })).toMatch(/cannot be used/); const was = readFileSync(path.join(r.data, 'prefabs/pair.vmf'), 'utf8');
    let w = r.call('prefab', { action: 'save', name: 'pair', target: 'btn', replace: true }); await r.page.getByRole('dialog').waitFor(); await r.page.keyboard.press('Escape'); expect((await w).error).toBe(true); expect(readFileSync(path.join(r.data, 'prefabs/pair.vmf'), 'utf8')).toBe(was);
    w = r.call('prefab', { action: 'save', name: 'pair', target: 'btn', replace: true }); await r.page.getByRole('dialog').getByRole('button', { name: 'Replace', exact: true }).click(); expect((await w).error).toBe(false); expect(readFileSync(path.join(r.data, 'prefabs/pair.vmf'), 'utf8')).not.toBe(was);
  }, 60000);

  test('the graph, showing things and fixing all', async () => {
    const g = await ok('graph'); expect(g.clusters).toBe(1); expect(JSON.stringify(g)).toMatch(/btn .*OnPressed > door .*Open after 2 s/); expect(JSON.stringify(g)).toMatch(/gone \[BROKEN/); expect((await ok('graph', { target: 'door', steps: 1 })).graph[0].entities).toBe(2);
    await ok('create', { items: [{ min: [0, 0, 0], max: [64, 64, 64], material: 'tools/toolsnodraw' }] }); const id = (await ok('find', { kind: 'brush' })).objects[0].id;
    expect((await ok('select', { target: id, faces: ['top', 'north'] })).faces.length).toBe(2); expect(await bad('select', { target: id, faces: ['999999'] })).toMatch(/no face/); expect(await bad('select', { target: 'btn', faces: ['top'] })).toMatch(/no brushes/);
    await ok('select', { target: 'btn', connection: 2 }); await expect.poll(async () => { for (const w of r.app.windows()) { const f = w.getByLabel('Delay', { exact: true }); if (await f.count()) return f.first().inputValue(); } return 'no panel'; }, { timeout: 8000 }).toBe('2'); expect(await bad('select', { target: 'btn', connection: 12 })).toMatch(/no number 12/); await ok('select', { target: 'btn', show: 'properties' }); await ok('undo');
    const n = (await ok('problems')).problems.filter((p: any) => p.fix).length, steps = (await ok('map_info')).recent_changes.length;
    if (n) { const x = await ok('problems', { fix_all: true }); expect(x.fixed.length).toBeGreaterThan(0); expect((await ok('map_info')).recent_changes.length).toBe(steps + 1); await ok('undo'); expect((await ok('map_info')).unsaved_changes).toBe(false); } else expect(await bad('problems', { fix_all: true })).toMatch(/fix/);
    await ok('select', { target: 'btn', show: 'graph' }); await expect.poll(async () => Promise.all(r.app.windows().map((w) => w.title())), { timeout: 5000 }).toContain('Connections'); await ok('select', { target: [] });
  }, 60000);

  test('names, visgroups and gates keep together', async () => {
    const lines = async () => (await ok('connections', { from: 'spot' })).connections.map((x: any) => x.to), steps = (await ok('history')).now_at_step;
    await ok('connect', { items: [{ from: 'spot', output: 'OnUser1', to: 'btn', input: 'PressIn' }, { from: 'spot', output: 'OnUser2', to: 'btn2', input: 'PressIn' }] }); await ok('edit', { items: [{ target: 2, keys: { targetname: 'btn2' } }, { target: 7, keys: { targetname: 'btn' } }] }); expect(await lines()).toEqual(['btn2', 'btn']); await ok('undo');
    await ok('edit', { items: [{ target: 2, keys: { targetname: 'q' } }, { target: 2, keys: { targetname: 'z' } }] }); expect(await lines()).toEqual(['z', 'btn2']); await ok('undo');
    await ok('gate', { action: 'create', kind: 'XOR', name: 'odd', at: [0, 0, 64] }); expect(await bad('edit', { items: [{ target: 'btn', keys: { targetname: 'odd_a' } }] })).toMatch(/hidden part of the gate odd/); expect(await bad('create', { items: [{ class: 'light', at: [0, 0, 0], name: 'odd_b' }] })).toMatch(/hidden part/); expect(JSON.stringify((await ok('gate', { action: 'remove_input', target: 'odd', input: 'B' })).notes)).toMatch(/never true/);
    await ok('visgroup', { action: 'create', name: 'V', target: ['spot', 'spot2'] }); await ok('visgroup', { action: 'hide', name: 'V' }); expect((await ok('visgroup', { action: 'remove', name: 'V', target: 'spot' })).note).toMatch(/shown now/); expect((await ok('inspect', { target: 'spot' })).hidden).toBeUndefined(); expect(await bad('delete', { target: { inside: { min: [50, -20, 200], max: [80, 20, 300] } } })).toMatch(/1 in it is hidden/);
    await ok('connect', { items: [{ from: 'btn2', output: 'OnPressed', to: 'door', input: 'Open', times: 2 }] }); expect((await ok('test_logic', { events: [1, 2, 3].map(() => ({ entity: 'btn2', output: 'OnPressed' })) })).what_happens.length).toBe(2);
    await ok('connect', { items: [{ from: 'btn2', output: 'OnUnPressed', to: '!caller', input: 'FireUser1' }, { from: 'btn2', output: 'OnUser1', to: 'door', input: 'Close' }] }); expect((await ok('test_logic', { events: [{ entity: 'btn2', output: 'OnUnPressed' }] })).what_happens.join()).toMatch(/btn2 .*FireUser1.*door .*Close/);
    await ok('undo', { to_step: steps }); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 60000);

  test('gates go whole, and the camera way and several objects work', async () => {
    const total = (await ok('find', { kind: 'any' })).found; await ok('gate', { action: 'create', kind: 'XOR', name: 'odd', at: [0, 0, 64] }); await ok('connect', { items: [{ from: 'btn', output: 'OnPressed', to: 'odd', input: 'A' }] });
    expect(await bad('gate', { action: 'add_input', target: 'odd' })).toMatch(/at most 2/); const x = await ok('delete', { target: 'odd', connections: true }); expect(x.done).toMatch(/1 connection that only/); expect((await ok('find', { kind: 'any' })).found).toBe(total); expect((await ok('inspect', { target: 'btn' })).outputs.length).toBe(4);
    await ok('edit', { items: [{ target: ['btn', 'btn2'], face: { toward: 'camera' } }] }); const [a, b] = (await ok('inspect', { target: ['btn', 'btn2'] })).objects ?? []; if (a) expect(a.keys.angles).toBe(b.keys.angles); expect((await ok('inspect', { target: 'btn' })).keys.angles).not.toBe('0 0 0');
    expect(await bad('edit', { items: [{ target: 'btn', keys: { skin: 1 } }, { target: 'btn2', flags: { Nope: true } }] })).toMatch(/Item 2/); expect((await ok('inspect', { target: 'btn' })).keys.skin).toBeUndefined();
    expect(await bad('edit', { items: [{ target: 'btn2', copy_from: 'btn' }] })).toMatch(/nothing that fits/); await ok('edit', { items: [{ target: 'btn', keys: { skin: 1 } }, { target: 'btn2', copy_from: 'btn' }] }); expect((await ok('inspect', { target: 'btn2' })).keys).toMatchObject({ targetname: 'btn2', origin: '100 300 0', skin: '1' });
    await ok('undo', { steps: 5 }); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 30000);
});
