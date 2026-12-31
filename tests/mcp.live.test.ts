import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { TOOLS } from '../src/mcp/tools';
import { door, GAME, letIn, type Rig, rig } from './mcp.util';

const E = '\x1b', ent = (id: number, keys: Record<string, string>, out: string[][] = []) => `entity\n{\n"id" "${id}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n${out.length ? `connections\n{\n${out.map(([n, ...r]) => `"${n}" "${r.join(E)}"`).join('\n')}\n}\n` : ''}}\n`;
const start = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'
  + ent(2, { classname: 'prop_floor_button', targetname: 'old_button', model: 'models/props/portal_button.mdl', origin: '100 100 0' }, [['OnPressed', 'old_relay', 'Trigger', '', '0', '-1']])
  + ent(3, { classname: 'logic_relay', targetname: 'old_relay', origin: '64 0 32' }, [['OnTrigger', 'old_door', 'Open', '', '0.5', '-1'], ['OnTrigger', 'gone', 'Open', '', '0', '-1']])
  + ent(4, { classname: 'prop_testchamber_door', targetname: 'old_door', origin: '200 400 0' });
/** Says something to the door and returns what comes back before it is shut. */
const knock = (port: number, text: string, host = '127.0.0.1') => new Promise<{ got: string; shut: boolean }>((done) => {
  let got = '', end = false; const s = net.connect({ port, host, timeout: 1500 }), stop = (shut: boolean) => { if (!end) { end = true; s.destroy(); done({ got, shut }); } };
  s.on('connect', () => s.write(text)); s.on('data', (d) => { got += d; }); s.on('close', () => stop(true)); s.on('error', () => stop(true)); s.on('timeout', () => stop(false));
});

describe.skipIf(!GAME)('Claude in a running Mallet', () => {
  let r: Rig, dir: string; const used = new Set<string>();
  const call = async (t: string, a: object = {}) => { used.add(t); return r.call(t, a); };
  const ok = async (t: string, a: object = {}) => { const x = await call(t, a); expect(x.error, `${t}: ${x.text}`).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await call(t, a); expect(x.error, `${t} should have failed: ${x.text}`).toBe(true); return x.text; };
  const count = async () => { const m = await ok('map_info'); return [m.world_brushes, m.entity_brushes, m.entities]; };
  beforeAll(async () => { dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')); writeFileSync(path.join(dir, 'test.vmf'), start); r = await rig(path.join(dir, 'test.vmf')); }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 30000);

  test('stays shut until the user turns it on', async () => {
    await r.page.waitForSelector('.status');
    expect(existsSync(path.join(r.data, 'mcp.json'))).toBe(false);
    expect(await bad('map_info')).toMatch(/Let AI apps connect/);
    await letIn(r); await r.page.keyboard.press('Escape');
    await expect.poll(() => r.page.locator('.status').innerText(), { timeout: 8000 }).toMatch(/Claude connected/);
  }, 60000);

  test('refuses anyone without the secret', async () => {
    const { port, secret } = door(r.data), ask = '\n' + JSON.stringify({ id: 1, tool: 'map_info', args: {} }) + '\n';
    for (const hello of ['{}', '{"secret":""}', `{"secret":"${'0'.repeat(64)}"}`, `{"secret":["${secret}x"]}`, 'GET / HTTP/1.1\r\nHost: 127.0.0.1', 'x'.repeat(5000)]) { const k = await knock(port, hello + ask); expect(k.shut, hello.slice(0, 30)).toBe(true); expect(k.got).not.toMatch(/result|world_brushes|"ok"/); }
    const lan = Object.values(networkInterfaces()).flat().find((n) => n && n.family === 'IPv4' && !n.internal)?.address;
    if (lan) expect((await knock(port, JSON.stringify({ secret }) + ask, lan)).got).toBe('');
    expect((await knock(port, JSON.stringify({ secret }) + '\n')).got).toMatch(/"ok":true/);
  }, 30000);

  test('lists every tool', async () => {
    const l = (await (await r.client()).listTools()).tools;
    expect(l.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const t of l) expect(t.description && t.inputSchema.type).toBe('object');
  });

  test('looks things up', async () => {
    expect(await ok('map_info')).toMatchObject({ entities: 3, unsaved_changes: false });
    expect((await ok('find', { name: 'old_*' })).found).toBe(3);
    expect(await ok('inspect', { target: 'old_door' })).toMatchObject({ class: 'prop_testchamber_door', triggered_by: [expect.stringMatching(/old_relay/)] });
    const t = JSON.stringify(await ok('trace', { target: 'old_door' })); expect(t).toMatch(/old_relay.*OnTrigger > old_door.*Open after 0.5 s/); expect(t).toMatch(/old_button.*OnPressed > old_relay/);
    expect(JSON.stringify(await ok('trace', { target: 'old_button', direction: 'forward' }))).toMatch(/gone \[BROKEN/);
    expect((await ok('measure', { from: 'old_button', to: 'old_door' })).distance).toBeCloseTo(316.23, 1);
    expect(Object.keys((await ok('entity_help', { class: 'prop_floor_button' })).outputs).join()).toMatch(/OnPressed/);
    expect((await ok('search_assets', { kind: 'material', query: 'nodraw' })).materials.join()).toMatch(/toolsnodraw/);
    expect((await ok('problems')).warnings).toBeGreaterThan(0);
  }, 30000);

  test('says what is special about a class first, and stays small', async () => {
    const x = await call('entity_help', { class: 'prop_floor_button' }); expect(x.text.length).toBeLessThan(6000); expect(x.json.also_has.keys).toContain('targetname'); expect(x.json.also_has.inputs).toContain('Kill'); expect(x.json.keys.map((k: any) => k.key)).not.toContain('targetname');
    const all = await ok('entity_help', { class: 'prop_floor_button', full: true }); expect(all.also_has).toBeUndefined(); expect(all.keys.map((k: any) => k.key)).toContain('targetname'); expect(Object.keys(all.inputs)).toContain('Kill');
  });

  test('takes pictures without moving the user\'s view or changing anything', async () => {
    const see = () => r.page.screenshot({ clip: { x: 72, y: 88, width: 1026, height: 780 } }).then((b) => b.toString('base64')), info = await ok('map_info');
    await ok('select', { target: 'old_button', move_view: false }); await call('screenshot');
    let before = ''; await expect.poll(async () => { const was = before; before = await see(); return was === before; }, { timeout: 5000, interval: 300 }).toBe(true);
    const x = await call('screenshot', { shots: [{ target: 'old_button' }, { view: 'top' }, { from: [0, 0, 200], at: 'old_door' }], size: 512 });
    expect(x.error, x.text).toBe(false); expect(x.images.length).toBe(3); expect(new Set(x.images).size).toBe(3);
    for (const i of x.images) { const b = Buffer.from(i, 'base64'); expect(b.readUInt16BE(0)).toBe(0xffd8); expect(b.length).toBeGreaterThan(3000); }
    await expect.poll(async () => await see() === before, { timeout: 5000, message: 'the views look the same' }).toBe(true);
    const now = await ok('map_info'); expect(now.user_camera).toEqual(info.user_camera); expect(now.unsaved_changes).toBe(false); expect(now.selected_count).toBe(1);
  }, 60000);

  test('each changing call is one undo step', async () => {
    const zero = await count();
    await ok('build_room', { min: [0, 0, 0], max: [512, 512, 256], light: true, player_start: true });
    await ok('create', { items: [{ class: 'prop_floor_button', at: [128, 128, 0], name: 'b1' }, { class: 'prop_floor_button', at: [384, 128, 0], name: 'b2' }, { class: 'prop_testchamber_door', at: [256, 400, 0], name: 'exit' }, { class: 'trigger_multiple', min: [200, 200, 0], max: [300, 300, 64], name: 'zone' }] });
    await ok('connect', { items: [{ from: 'b1', output: 'onpressed', to: 'exit', input: 'open' }] });
    await ok('edit', { items: [{ target: 'exit', keys: { targetname: 'way_out' } }, { target: 'zone', material: 'tools/toolsclip' }] });
    expect((await ok('inspect', { target: 'b1' })).outputs).toMatchObject([{ output: 'OnPressed', to: 'way_out', input: 'Open' }]);
    await ok('transform', { target: 'zone', move: [0, 0, 16] }); expect(await ok('inspect', { target: 'zone' })).toMatchObject({ bounds: { min: [200, 200, 16] } });
    await ok('set_logic', { logic: 'way_out = b1 AND b2', replace: true });
    await ok('delete', { target: 'zone' });
    const full = await count(), hist = (await ok('map_info')).recent_changes as string[];
    expect(hist).toEqual(['Build room', 'Create 4 objects', 'Connect', '2 edits', 'Move', 'Set logic of way_out', 'Delete object'].map((n) => n + ' (Claude)'));
    expect((await ok('undo', { steps: 7 })).undone.length).toBe(7); expect(await count()).toEqual(zero); expect((await ok('map_info')).unsaved_changes).toBe(false);
    expect((await ok('undo', { steps: 7, redo: true })).put_back.length).toBe(7); expect(await count()).toEqual(full);
  }, 30000);

  test('works out logic', async () => {
    const last = async (...e: [string, string][]) => (await ok('test_logic', { events: e.map(([entity, output]) => ({ entity, output })), watch: 'way_out' })).last_input_each_got, one = (o: object) => String(Object.values(o)[0] ?? '');
    expect(one(await last(['b1', 'OnPressed']))).toMatch(/^Close/);
    expect(one(await last(['b1', 'OnPressed'], ['b2', 'OnPressed']))).toMatch(/^Open/);
    expect(one(await last(['b1', 'OnPressed'], ['b2', 'OnPressed'], ['b1', 'OnUnPressed']))).toMatch(/^Close/);
  });

  test('a mistake changes nothing and says what would work', async () => {
    const was = await count(), hist = (await ok('map_info')).recent_changes;
    expect(await bad('connect', { items: [{ from: 'b1', output: 'OnPresed', to: 'way_out', input: 'Open' }] })).toMatch(/no output "OnPresed".*OnPressed/);
    expect(await bad('connect', { items: [{ from: 'b1', output: 'OnPressed', to: 'way_out', input: 'Opn' }] })).toMatch(/no input "Opn".*Open/);
    expect(await bad('create', { items: [{ class: 'light', at: [9, 9, 9] }, { class: 'prop_flor_button', at: [0, 0, 0] }] })).toMatch(/Item 2.*prop_floor_button/);
    expect(await bad('create', { items: [{ min: [0, 0, 0], max: [0, 64, 64] }] })).toMatch(/at least 1 unit/);
    expect(await bad('create', { items: [{ min: [0, 0, 0], max: [64, 64, 64], material: 'no/such_thing' }] })).toMatch(/no material/);
    expect(await bad('create', { items: [{ class: 'light', at: [0, 0] }] })).toMatch(/exactly 3/);
    expect(await bad('edit', { items: [{ target: 'b1', keys: { skin: '1' } }, { target: 'way_uot', keys: { skin: '1' } }] })).toMatch(/way_out/);
    expect(await bad('delete', { target: 'prop_floor_button' })).toMatch(/is a class.*entities have it/);
    expect(await bad('edit', { items: [{ target: 'b1', keys: { targetname: 'a"\n}' } }] })).toMatch(/line breaks/);
    expect(await bad('edit', { items: [{ target: 'b1', keys: { targetname: 'a"b' } }] })).toMatch(/quotes/);
    expect(await bad('set_logic', { logic: 'way_out = b1 AND' })).toMatch(/Write it like/);
    expect(await bad('no_such_tool')).toMatch(/no tool/); used.delete('no_such_tool');
    expect(await count()).toEqual(was); expect((await ok('map_info')).recent_changes).toEqual(hist);
  }, 30000);

  test('undo leaves the user\'s own changes alone', async () => {
    await ok('select', { target: 'b2' }); await r.page.locator('canvas').last().click({ position: { x: 5, y: 300 }, button: 'middle' }).catch(() => {});
    await r.page.keyboard.press('Delete');
    await expect.poll(async () => (await ok('find', { name: 'b2' })).found).toBe(0);
    expect(await bad('undo')).toMatch(/made by the user/);
    await ok('undo', { include_user: true }); expect((await ok('find', { name: 'b2' })).found).toBe(1);
  }, 30000);

  test('an app saves to its own copy without asking', async () => {
    const mine = path.join(dir, 'test_claude.vmf'), second = path.join(dir, 'test_claude_2.vmf'), user = readFileSync(r.map, 'utf8'); expect(existsSync(mine)).toBe(false);
    expect((await ok('save')).file).toBe(mine); expect(readFileSync(mine, 'utf8')).toMatch(/way_out/); expect(await r.page.getByRole('dialog').count()).toBe(0);
    expect((await ok('save')).file, 'the same copy again').toBe(mine); expect(readFileSync(r.map, 'utf8')).toBe(user); expect((await ok('map_info')).unsaved_changes).toBe(true);
    writeFileSync(mine, start); expect((await ok('save')).file, 'a copy the user changed is kept').toBe(second); expect(readFileSync(mine, 'utf8')).toBe(start); expect(readFileSync(r.map, 'utf8')).toBe(user);
    rmSync(mine); rmSync(second);
  }, 30000);

  test('saving over the user\'s file is their decision', async () => {
    const file = r.map, text = () => readFileSync(file, 'utf8'); expect((await ok('map_info')).unsaved_changes).toBe(true);
    let p = call('save', { original: true, reason: 'The room is finished.' });
    await r.page.getByText('Claude says: The room is finished.').waitFor(); expect(text()).toBe(start);
    await r.page.getByRole('button', { name: "Don't save" }).click(); expect((await p).error).toBe(true); expect(text()).toBe(start);
    p = call('save', { original: true }); await r.page.getByRole('dialog').waitFor(); await r.page.keyboard.press('Enter'); await r.page.keyboard.press('Space'); await r.page.waitForTimeout(300); expect(await r.page.getByRole('dialog').isVisible(), 'a stray key answers nothing').toBe(true); expect(text()).toBe(start);
    await r.page.keyboard.press('Escape'); expect((await p).error).toBe(true); expect(text()).toBe(start);
    p = call('save', { original: true }); await r.page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    const s = await p; expect(s.json, s.text).toMatchObject({ saved: true }); expect(text()).toMatch(/way_out/); expect((await ok('map_info')).unsaved_changes).toBe(false);
  }, 30000);

  test('compiling leaves the user\'s files alone', async () => {
    const was = readFileSync(r.map, 'utf8'), g = path.dirname(GAME!), maps = path.join(g, 'maps'), had = readdirSync(maps), files = readdirSync(dir);
    let x = await call('compile'); while (x.json?.running) x = await call('compile', { action: 'status' });
    expect(typeof x.json.ok).toBe('boolean'); expect(readFileSync(r.map, 'utf8')).toBe(was);
    expect(readdirSync(dir)).toEqual(files); for (const f of readdirSync(maps)) if (!had.includes(f) && /^test_ai\d*\.bsp$/.test(f)) rmSync(path.join(maps, f), { force: true });
  }, 120000);

  test('switching tabs does not send work to the wrong map', async () => {
    const other = path.join(dir, 'other.vmf'); writeFileSync(other, start);
    const was = await count(); await ok('find', { name: 'old_relay' });
    await r.app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))!.webContents.send('open-file', f), other);
    await r.page.locator('.filetabs').getByText('other.vmf').first().waitFor(); await r.page.waitForFunction(() => !document.querySelector('.loading'));
    for (const [t, a] of [['delete', { target: 3 }], ['delete', { target: 3 }], ['compile', {}], ['save', {}]] as const) expect(await bad(t, a)).toMatch(/switched to another map: .*other\.vmf/);
    expect((await ok('map_info')).file).toMatch(/other\.vmf$/); expect(await count()).toEqual([0, 0, 3]);
    await ok('delete', { target: 3 }); expect(await count()).toEqual([0, 0, 2]);
    await r.page.locator('.filetabs').getByText('test.vmf').first().click();
    await expect.poll(async () => bad('find', { name: 'old_relay' })).toMatch(/test\.vmf/);
    expect(await count()).toEqual(was); expect(readFileSync(other, 'utf8')).toBe(start);
  }, 60000);

  test('pictures can show tool textures without bringing them back in the views', async () => {
    const shot = async (game_look: boolean) => (await call('screenshot', { shots: [{ from: [4400, 3700, 250], at: [4064, 4064, 64] }], size: 512, bright: true, game_look })).images[0], see = () => r.page.screenshot({ clip: { x: 72, y: 88, width: 1026, height: 780 } }).then((b) => b.toString('base64'));
    await ok('create', { items: [{ min: [4000, 4000, 0], max: [4128, 4128, 128], material: 'tools/toolsnodraw' }] }); await ok('select', { target: [] });
    // The message of an earlier save lies over the views and fades on its own.
    await r.page.locator('.toast').waitFor({ state: 'detached', timeout: 12000 });
    const game = await shot(true); let before = ''; await expect.poll(async () => { const was = before; before = await see(); return was === before; }, { timeout: 8000, interval: 500 }).toBe(true); const all = await shot(false);
    expect(all.length).toBeGreaterThan(game.length * 1.3);
    await expect.poll(async () => await see() === before, { timeout: 5000 }).toBe(true);
    await ok('undo');
  }, 60000);

  test('quotes in script code are kept', async () => {
    await ok('create', { items: [{ class: 'logic_script', at: [32, 32, 32], name: 'code' }] });
    await ok('connect', { items: [{ from: 'b1', output: 'OnPressed', to: 'code', input: 'RunScriptCode', parameter: 'printl("hi")' }] });
    expect(JSON.stringify((await ok('inspect', { target: 'b1' })).outputs)).toContain('printl(\\"hi\\")');
    expect(readFileSync((await ok('save')).file, 'utf8')).toContain('printl(`hi`)');
  }, 30000);

  test('every tool is used by some test', () => {
    const here = import.meta.dirname, text = readdirSync(here).filter((f) => /^mcp\..*test\.ts$/.test(f)).map((f) => readFileSync(path.join(here, f), 'utf8')).join('\n');
    expect(TOOLS.map((t) => t.name).filter((n) => !used.has(n) && !new RegExp(`\\((r, )?'${n}'`).test(text))).toEqual([]);
  });

  test('turning it off shuts everyone out', async () => {
    const was = door(r.data);
    await r.page.getByRole('button', { name: /Claude connected/ }).click(); await r.page.getByLabel('Let AI apps connect').uncheck();
    await expect.poll(() => existsSync(path.join(r.data, 'mcp.json'))).toBe(false);
    expect((await knock(was.port, JSON.stringify({ secret: was.secret }) + '\n')).got).toBe('');
    expect(await bad('map_info')).toMatch(/Let AI apps connect/);
    await r.page.getByLabel('Let AI apps connect').check(); await expect.poll(() => existsSync(path.join(r.data, 'mcp.json'))).toBe(true);
    expect(door(r.data).secret).not.toBe(was.secret);
  }, 30000);
});
