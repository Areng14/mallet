import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parse } from 'smol-toml';
import { expect, test } from 'vitest';
import { GAME, letIn, rig } from './mcp.util';

const real = path.join(homedir(), '.local', 'bin', 'claude.exe'), mine = path.join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
const entry = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')).mcpServers ?? {}; } catch { return {}; } };
// Uses the real Claude Code with a settings folder of its own, so the user's settings stay as they are.
test.skipIf(!GAME || !existsSync(real))('one click adds Mallet to Claude Code', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')), map = path.join(dir, 'a.vmf'), was = entry(mine).mallet; writeFileSync(map, 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n');
  const r = await rig(map, GAME!, { PATH: path.dirname(real) + ';' + process.env.PATH }), cfg = path.join(r.dir, 'claude', '.claude.json');
  try {
    mkdirSync(path.dirname(cfg)); writeFileSync(cfg, JSON.stringify({ mcpServers: { other: { type: 'stdio', command: 'x', args: [] }, mallet: { type: 'stdio', command: 'node', args: ['C:\\old\\mcp.cjs'] } } }));
    await letIn(r); await r.page.getByLabel('Let AI apps connect').uncheck();
    await r.page.getByRole('button', { name: 'Claude Code' }).click(); await r.page.getByText('Claude Code is set up. Start a new session to use it.').waitFor({ timeout: 40000 });
    const s = entry(cfg); expect(s.mallet).toMatchObject({ command: 'node', args: [path.join(r.out, 'mcp.cjs')] }); expect(s.other).toBeTruthy(); expect(entry(mine).mallet).toEqual(was);
    await expect.poll(() => r.page.getByLabel('Let AI apps connect').isChecked()).toBe(true);
    if (process.env.SHOTS) await r.page.screenshot({ path: process.env.SHOTS + '/ok.png' });
  } finally { await r.close(); for (const d of [dir, r.dir]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}, 80000);
test.skipIf(!GAME)('without Claude Code it says so and offers the command', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')), map = path.join(dir, 'a.vmf'); writeFileSync(map, 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n');
  const r = await rig(map, GAME!, { PATH: 'C:\\Windows\\System32', Path: 'C:\\Windows\\System32', USERPROFILE: dir });
  try {
    await letIn(r); if (process.env.SHOTS) { await r.page.emulateMedia({ colorScheme: 'dark' }); await r.page.waitForTimeout(250); await r.page.screenshot({ path: process.env.SHOTS + '/before.png' }); }
    await r.page.getByRole('button', { name: 'Claude Code' }).click(); await r.page.getByText('Claude Code was not found').waitFor();
    expect(await r.page.getByLabel('Setup command').inputValue()).toMatch(/^claude mcp add --scope user mallet -- node "/);
    await r.page.getByRole('button', { name: 'Claude Desktop' }).click(); await r.page.getByText('Claude Desktop was not found').waitFor();
    if (process.env.SHOTS) { await r.page.emulateMedia({ colorScheme: 'light' }); await r.page.waitForTimeout(250); await r.page.screenshot({ path: process.env.SHOTS + '/fail.png' }); }
  } finally { await r.close(); for (const d of [dir, r.dir]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}, 60000);
test.skipIf(!GAME)('one click adds Mallet to Claude Desktop and keeps the rest of its settings', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')), map = path.join(dir, 'a.vmf'); writeFileSync(map, 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n');
  const r = await rig(map), a = path.join(r.dir, 'roaming', 'Claude'), b = path.join(r.dir, 'local', 'Packages', 'Claude_x', 'LocalCache', 'Roaming', 'Claude'), f = path.join(a, 'claude_desktop_config.json'), g = path.join(b, 'claude_desktop_config.json');
  const other = { globalShortcut: 'Ctrl+É', preferences: { deep: [1, { x: null }] }, mcpServers: { other: { command: 'x', args: ['y'], env: { K: 'v' } }, mallet: { command: 'node', args: ['C:\\old\\mcp.cjs'] } } };
  const click = () => r.page.getByRole('button', { name: 'Claude Desktop' }).click();
  try {
    await letIn(r); for (const d of [a, b]) mkdirSync(d, { recursive: true });
    writeFileSync(f, '\uFEFF' + JSON.stringify(other)); writeFileSync(g, '{ "mcpServers": { oops');
    await click(); await r.page.getByText('so they were left alone').waitFor();
    expect(readFileSync(g, 'utf8')).toBe('{ "mcpServers": { oops'); expect(readFileSync(f, 'utf8')).toBe('\uFEFF' + JSON.stringify(other));
    rmSync(g); await click(); await r.page.getByText('Claude Desktop is set up. Quit it and open it again to use it.').waitFor();
    const s = JSON.parse(readFileSync(f, 'utf8')), m = s.mcpServers.mallet; expect({ ...s, mcpServers: { ...s.mcpServers, mallet: other.mcpServers.mallet } }).toEqual(other);
    expect(m.args).toEqual([path.join(r.out, 'mcp.cjs')]); expect(existsSync(m.command)).toBe(true); expect(JSON.parse(readFileSync(g, 'utf8')).mcpServers.mallet).toEqual(m);
    // Starts the way Claude Desktop starts it, from exactly what was saved.
    const c = new Client({ name: 'desktop', version: '1' }); await c.connect(new StdioClientTransport({ ...m, env: { SystemRoot: process.env.SystemRoot!, MALLET_DATA: r.data } }));
    expect((await c.callTool({ name: 'map_info', arguments: {} })).isError).toBeFalsy(); await c.close();
    if (process.env.SHOTS) await r.page.screenshot({ path: process.env.SHOTS + '/desk.png' });
  } finally { await r.close(); for (const d of [dir, r.dir]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}, 60000);
const codex = (() => { const d = path.join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin'); try { return readdirSync(d).map((v) => path.join(d, v, 'codex.exe')).find((f) => existsSync(f)); } catch { return undefined; } })();
test.skipIf(!GAME)('one click each for ChatGPT, Cursor, Copilot and Gemini', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-map-')), map = path.join(dir, 'a.vmf'); writeFileSync(map, 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n');
  const r = await rig(map), home = path.join(r.dir, 'home'), at = (...p: string[]) => path.join(home, ...p), json = (...p: string[]) => JSON.parse(readFileSync(path.join(...p), 'utf8')), args = [path.join(r.out, 'mcp.cjs')];
  const click = async (name: string) => { await r.page.getByRole('button', { name }).click(); await r.page.getByText(`${name} is set up. Quit it and open it again to use it.`).waitFor(); };
  try {
    for (const d of ['.codex', '.cursor', '.gemini']) mkdirSync(at(d)); const code = path.join(r.dir, 'roaming', 'Code', 'User'); mkdirSync(code, { recursive: true });
    const top = '# mine\nmodel = "x"  # keep\nbig = 9007199254740993\n', rest = "[mcp_servers.other]\ncommand = 'y'\nargs = []\n\n[projects.'c:\\a b']\ntrust_level = \"trusted\"\n";
    writeFileSync(at('.codex', 'config.toml'), `${top}\n[mcp_servers.mallet]\ncommand = "node"\nargs = ["C:\\\\old\\\\mcp.cjs"]\n\n[mcp_servers.mallet.env]\nA = "b"\n\n${rest}`);
    writeFileSync(at('.gemini', 'settings.json'), JSON.stringify({ theme: 'x', mcpServers: { other: { command: 'y' } } })); writeFileSync(path.join(code, 'mcp.json'), JSON.stringify({ inputs: [], servers: { other: { type: 'stdio', command: 'y' } } }));
    await letIn(r); await click('ChatGPT');
    const t = readFileSync(at('.codex', 'config.toml'), 'utf8'); expect(t.startsWith(`${top}\n${rest}\n[mcp_servers.mallet]\n`)).toBe(true); expect(t).not.toContain('old');
    expect((parse(t, { integersAsBigInt: true }).mcp_servers as any).mallet.args).toEqual(args);
    if (codex) { const s = spawnSync(codex, ['mcp', 'list', '--json'], { env: { ...process.env, CODEX_HOME: at('.codex') }, encoding: 'utf8' }); expect(s.stdout, s.stderr).toContain('mallet'); }
    await click('Cursor'); expect(json(at('.cursor', 'mcp.json')).mcpServers.mallet.args).toEqual(args);
    await click('Copilot'); expect(json(at('.copilot', 'mcp-config.json')).mcpServers.mallet).toMatchObject({ type: 'stdio', args, tools: ['*'] });
    expect(json(code, 'mcp.json')).toMatchObject({ inputs: [], servers: { other: { command: 'y' }, mallet: { type: 'stdio', args } } });
    await click('Gemini'); expect(json(at('.gemini', 'settings.json'))).toMatchObject({ theme: 'x', mcpServers: { other: { command: 'y' }, mallet: { args } } }); expect(json(at('.gemini', 'config', 'mcp_config.json')).mcpServers.mallet.args).toEqual(args);
    if (process.env.SHOTS) await r.page.screenshot({ path: process.env.SHOTS + '/four.png' });
    // A settings file Mallet cannot change without touching other things stays as it is.
    const odd = 'mcp_servers = { mallet = { command = "x", args = [] } }\n'; writeFileSync(at('.codex', 'config.toml'), odd); await r.page.getByRole('button', { name: 'ChatGPT' }).click(); await r.page.getByText('so they were left alone').waitFor(); expect(readFileSync(at('.codex', 'config.toml'), 'utf8')).toBe(odd);
    await r.page.keyboard.press('Control+F4');
    const gpt = await r.client('codex-mcp-client'); await expect.poll(() => r.page.locator('.status').innerText()).toMatch(/ChatGPT connected/);
    await r.client('cursor-vscode'); await expect.poll(() => r.page.locator('.status').innerText()).toMatch(/ChatGPT and Cursor connected/); expect((await gpt.callTool({ name: 'map_info', arguments: {} })).isError).toBeFalsy();
  } finally { await r.close(); for (const d of [dir, r.dir]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}, 60000);
