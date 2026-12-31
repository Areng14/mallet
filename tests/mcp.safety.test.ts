import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
vi.mock('electron', async (real) => ({ ...await real<object>(), app: { getPath: () => tmpdir() } }));
import { startMcp } from '../electron/mcp';
import { startFiles } from '../electron/mcp-files';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const world = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n', ent = (id: number, k: Record<string, string>) => `entity\n{\n"id" "${id}"\n${Object.entries(k).map(([a, b]) => `"${a}" "${b}"`).join('\n')}\n}\n`;
const gone = (d: string) => rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

describe('the desktop side checks for itself', () => {
  const top = mkdtempSync(path.join(tmpdir(), 'mallet-safe-')), dir = path.join(top, 'mine'), away = path.join(top, 'other'), map = path.join(dir, 'room.vmf'), at = (f: string) => path.join(dir, f), MINE = 'the user made this';
  const h: Record<string, (...a: any[]) => Promise<any>> = {}, ipc: any = { handle: (k: string, f: any) => { h[k] = async (...a) => f({}, ...a); } };
  const g: any = { id: 'x', name: 'Fake', dir: path.join(top, 'game', 'portal2'), root: path.join(top, 'game'), bin: path.join(top, 'game', 'bin'), mapDir: path.join(top, 'gm'), fgd: path.join(top, 'x.fgd'), exe: null };
  const job = { vis: 'off', light: 'off', hdr: false, onlyEnts: false, run: false };
  beforeAll(() => {
    for (const d of [dir, away, path.join(g.dir, 'maps'), g.bin, g.mapDir]) mkdirSync(d, { recursive: true }); writeFileSync(path.join(g.dir, 'gameinfo.txt'), '"GameInfo"\n{\n}\n'); writeFileSync(g.fgd, ''); writeFileSync(map, world); writeFileSync(at('project.json'), '{}');
    startFiles(ipc, { game: () => g, project: () => ({ root: dir, name: 'p', map, game: '' }) }); startMcp(ipc, { win: () => null, data: path.join(top, 'data'), game: () => g, instance: async () => null });
  });
  afterAll(() => gone(top));

  test('new files stay in the folder, and nothing is made through a link', async () => {
    symlinkSync(away, at('link'), 'junction'); await expect(h.mcpCreate(map, 'link/new/a.vmf', 'x')).rejects.toThrow(/leads out/); expect(readdirSync(away)).toEqual([]);
    for (const n of ['../x.vmf', '..\\x.vmf', 'C:x.vmf', 'C:/x.vmf', '\\\\?\\C:\\x.vmf', '//pc/share/x.vmf', 'a.vmf ', 'a.vmf.', 'a.vmf:b.vmf', 'con.vmf', 'a /b.vmf', 'x.exe', 'room.vmf', 'ROOM.VMF', 'scripts/../x.nut']) await expect(h.mcpCreate(map, n, 'x'), n).rejects.toThrow();
    expect(readFileSync(await h.mcpCreate(map, 'new/deep/a.vmf', 'x'), 'utf8')).toBe('x');
  });
  test('a project is only packed into a real new file', async () => {
    const f = path.join(away, 'mine.txt'); writeFileSync(f, MINE); for (const t of [f + ':x.mallet', '\\\\?\\' + away + '\\f.mallet', '\\x.mallet', 'C:x.mallet', f]) await expect(h.mcpExport(t), t).rejects.toThrow(/full path/); expect(await h.mcpExport(path.join(away, 'ok.mallet'))).toMatch(/ok\.mallet$/); await expect(h.mcpExport(path.join(away, 'ok.mallet'))).rejects.toThrow(/already/);
  });
  test('saving a copy leaves every file of the user alone', async () => {
    writeFileSync(at('room_claude.vmf.tmp'), MINE); writeFileSync(at('room_claude.vmf'), MINE); const to = await h.mcpCopy('Claude', map, null, [], 'one'); expect(to).toBe(at('room_claude_2.vmf')); expect(await h.mcpCopy('Claude', map, to, [], 'two')).toBe(to); expect(readFileSync(to, 'utf8')).toBe('two');
    writeFileSync(to, MINE); expect(await h.mcpCopy('Claude', map, to, [], 'three')).toBe(at('room_claude_3.vmf')); for (const f of ['room_claude.vmf.tmp', 'room_claude.vmf', 'room_claude_2.vmf']) expect(readFileSync(at(f), 'utf8')).toBe(MINE); expect(readdirSync(dir).filter((f) => /\.tmp$/.test(f))).toEqual(['room_claude.vmf.tmp']);
  });
  test('the copies for a compile clean up after themselves only', async () => {
    const own = ['room_ai.log', 'room_ai.prt', 'room_ai.lin', 'room_ai2_part.log']; for (const f of own) writeFileSync(at(f), MINE); const eye = { at: [0, 0, 0], yaw: 0 }, was = readdirSync(dir);
    const r = await h.mcpCompile(map, world, { ...job, part: { min: [0, 0, 0], max: [1, 1, 1], eye }, tools: { vbsp: 'C:/x.exe' }, own: [{ name: 'x', exe: 'C:/x.exe', on: true, at: 'start' }] }); expect(r.name).toBe('room_ai3_part'); expect(readdirSync(dir)).toEqual(was); for (const f of own) expect(readFileSync(at(f), 'utf8')).toBe(MINE);
    // The file turns up between the look and the write.
    const p = h.mcpAdvise(map, world, 'func_detail').catch(String); try { writeFileSync(at('room_ai_look.vmf'), MINE, { flag: 'wx' }); } catch { /* ours was first */ } const e = await p; if (/EEXIST/.test(String(e))) expect(readFileSync(at('room_ai_look.vmf'), 'utf8')).toBe(MINE);
    writeFileSync(at('a;quit.vmf'), world); await expect(h.mcpCompile(at('a;quit.vmf'), world, { ...job, run: true })).rejects.toThrow(/has a ;/);
  });
});

describe.skipIf(!GAME)('what a yes covers', () => {
  let r: Rig, top: string, dir: string, away: string, cu: Awaited<ReturnType<Rig['client']>>;
  const far = (f: string) => path.join(away, f + '.vmf'), t = async (tool: string, a: object = {}) => (await r.call(tool, a)).text, cursor = async (name: string, args: object = {}) => ((await cu.callTool({ name, arguments: args as Record<string, unknown> })).content as { text: string }[])[0].text;
  const box = () => r.page.getByRole('dialog'), yes = async (n: string) => { await box().getByRole('button', { name: n, exact: true }).click(); await r.page.waitForTimeout(300); }, no = async () => { await box().waitFor({ timeout: 5000 }); await r.page.keyboard.press('Escape'); };
  beforeAll(async () => {
    top = mkdtempSync(path.join(tmpdir(), 'mallet-yes-')); dir = path.join(top, 'mine'); away = path.join(top, 'other'); for (const d of [dir, away, path.join(top, 'instances')]) mkdirSync(d);
    writeFileSync(path.join(dir, 'a.vmf'), world + ent(2, { classname: 'light', targetname: 'lamp', origin: '0 0 0' })); for (const f of ['one', 'two', 'three', 'four']) writeFileSync(far(f), world + ent(9, { classname: 'light', targetname: 'secret_' + f, origin: '0 0 0' })); writeFileSync(path.join(top, 'instances', 'near.vmf'), world + ent(9, { classname: 'light', targetname: 'near', origin: '0 0 0' }));
    r = await rig(path.join(dir, 'a.vmf')); await letIn(r); await r.page.keyboard.press('Escape'); cu = await r.client('cursor');
    // The long waits for the user are made short.
    await r.page.evaluate(() => { const s = window.setTimeout as any; (window as any).setTimeout = (f: any, ms: number, ...a: any[]) => s(f, ms === 40000 || ms === 45000 ? 1500 : ms, ...a); });
  }, 60000);
  afterAll(async () => { await r?.close(); for (const d of [top, r?.dir]) if (d) gone(d); }, 30000);

  test('an instance cannot be used to look into other folders', async () => {
    await t('create', { items: [{ class: 'func_instance', name: 'out', at: [0, 0, 0], keys: { file: '../other/two.vmf' } }, { class: 'func_instance', name: 'by', at: [0, 0, 0], keys: { file: 'other/two.vmf' } }, { class: 'func_instance', name: 'ok', at: [0, 0, 0], keys: { file: 'instances/near.vmf' } }] });
    const l = await t('find', { class: 'light', inside_instances: true }); expect(l).not.toMatch(/secret/); expect(l).toMatch(/near/); expect(l).toMatch(/outside the folders.*open_map/); expect(await t('instance', { action: 'collapse', target: 'out' })).toMatch(/cannot be taken apart/); expect(await t('find', { in: 'by' })).not.toMatch(/secret/);
    const o = t('open_map', { instance: 'out' }); await no(); expect(await o).toMatch(/said no/); await t('undo');
  }, 40000);
  test('a yes is for one app, one use and one file, and Enter is no yes', async () => {
    let p = t('find', { map: far('one') }); await box().waitFor(); await r.page.keyboard.press('Enter'); await r.page.keyboard.press('Space'); expect(await p).toMatch(/waiting/); await cursor('map_info');
    expect(await cursor('find', { map: far('one') })).toMatch(/already asking/); expect(await t('open_map', { file: far('one') })).toMatch(/already asking/); expect(await t('save', { original: true, reason: 'x' })).toMatch(/already asking|nothing new/); await yes('Let it'); expect(await t('find', { map: far('one') })).toMatch(/secret_one/);
    const q = cursor('find', { map: far('one') }); await no(); expect(await q).toMatch(/said no/); p = t('open_map', { file: far('three') }); await box().waitFor(); await yes('Let it'); expect(await p).toMatch(/three/); p = t('find', { map: far('four') }); await no(); expect(await p).toMatch(/said no/); await t('open_map', { tab: 'a' });
  }, 40000);
  test('an answer nobody came back for does not block the next question', async () => {
    expect(await t('find', { map: far('two') })).toMatch(/waiting/); await yes('Let it'); const p = t('find', { map: far('four') }); await no(); expect(await p).toMatch(/said no/);
  }, 40000);
  test('a late yes to saving does not count for later changes', async () => {
    const style = (n: string) => t('edit', { items: [{ target: 'lamp', keys: { style: n } }] }), file = () => readFileSync(path.join(dir, 'a.vmf'), 'utf8'); await style('1'); expect(await t('save', { original: true })).toMatch(/waiting/); await yes('Save'); expect(file()).toMatch(/"style" "1"/);
    await style('7'); const p = t('save', { original: true }); await no(); expect(await p).toMatch(/chose not to save/); expect(file()).toMatch(/"style" "1"/);
  }, 40000);
  test('a call that is far too big is refused without losing the connection', async () => { expect(await t('paste', { vmf: 'x'.repeat(17e6) })).toMatch(/too much for one call/); expect(await t('map_info')).toMatch(/a\.vmf/); }, 40000);
});
