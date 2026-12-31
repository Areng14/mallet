import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import electron from 'electron';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { P2CE } from './util';

const P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2';
export const GAME = [P2 + '/portal2/gameinfo.txt', P2CE + '/p2ce/gameinfo.txt'].find((f) => existsSync(f));
const env = (more: Record<string, string>) => { const e = { ...process.env, ...more } as Record<string, string>; delete e.ELECTRON_RUN_AS_NODE; return e; };

export interface Answer { error: boolean; text: string; json: any; images: string[] }
export interface Rig { app: ElectronApplication; page: Page; dir: string; data: string; out: string; map: string; client(name?: string): Promise<Client>; call(tool: string, args?: object): Promise<Answer>; close(): Promise<void> }

/** Starts a Mallet of our own: built apart from dist, with its own settings, and its window off the screen. */
export async function rig(map: string, game = GAME!, more: Record<string, string> = {}): Promise<Rig> {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-mcp-')), out = path.join(dir, 'app'), data = path.join(dir, 'data');
  const b = spawnSync('node', ['build.mjs'], { env: env({ MALLET_OUT: out }), encoding: 'utf8' });
  if (b.status) throw new Error(b.stdout + b.stderr);
  for (const d of [data, path.join(dir, 'home')]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ game: path.win32.normalize(game), recent: [] }));
  const away = path.join(dir, 'away.cjs');
  writeFileSync(away, `const { BrowserWindow: W } = require('electron'); const show = W.prototype.showInactive; W.prototype.show = W.prototype.showInactive = function () { this.setPosition(-6000, 0); show.call(this); };`);
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: ['-r', away, path.join(out, 'main.cjs')], env: env({ MALLET_DATA: data, MALLET_TEST: '1', CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), APPDATA: path.join(dir, 'roaming'), LOCALAPPDATA: path.join(dir, 'local'), USERPROFILE: path.join(dir, 'home'), CODEX_HOME: '', COPILOT_HOME: '', ...more }) });
  const page = await app.firstWindow(), clients: Client[] = [];
  page.on('pageerror', (e) => console.error('page:', e)); page.on('console', (m) => { if (m.type() === 'error') console.error('page:', m.text()); });
  const client = async (name = 'claude-code') => {
    const c = new Client({ name, version: '1' });
    await c.connect(new StdioClientTransport({ command: 'node', args: [path.join(out, 'mcp.cjs')], env: env({ MALLET_DATA: data }) }));
    clients.push(c); return c;
  };
  let one: Client | null = null;
  return { app, page, dir, data, out, map, client,
    async call(tool, args = {}) {
      one ??= await client();
      const r = await one.callTool({ name: tool, arguments: args as Record<string, unknown> }, undefined, { timeout: 120000 }), c = r.content as { type: string; text?: string; data?: string }[];
      const text = c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'); let json: any; try { json = JSON.parse(c[0]?.text ?? ''); } catch { json = undefined; }
      return { error: !!r.isError, text, json, images: c.filter((x) => x.type === 'image').map((x) => x.data!) };
    },
    async close() { for (const c of clients) await c.close().catch(() => {}); await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {}); await app.close().catch(() => {}); } };
}
const settled = (page: Page) => page.waitForFunction(() => document.querySelector('.status') && !document.querySelector('.loading'), undefined, { timeout: 30000 });
/** Opens the map and turns the connection on, the way a user does. */
export async function letIn({ app, page, map }: Rig) {
  await settled(page);
  // A message sent before the window listens is lost, so it is sent again until the map is there.
  const there = () => page.evaluate((f) => document.title.includes(f) || !!document.querySelector('.filetabs')?.textContent?.includes(f), path.basename(map));
  for (let i = 0; i < 7 && !await there(); i++) {
    if (i) console.log('open-file sent again', i);
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))!.webContents.send('open-file', f), map);
    for (let k = 0; k < 30 && !await there(); k++) await page.waitForTimeout(100);
  }
  if (!await there()) throw new Error('The map did not open: ' + await page.evaluate(() => document.body.innerText.slice(0, 600)));
  await settled(page);
  await page.getByRole('button', { name: 'File', exact: true }).click(); await page.getByRole('menuitem', { name: /^Settings/ }).click(); await page.getByRole('tab', { name: 'AI apps' }).click();
  await page.getByLabel('Let AI apps connect').check(); await page.waitForTimeout(300);
}
export const door = (data: string) => JSON.parse(readFileSync(path.join(data, 'mcp.json'), 'utf8')) as { port: number; secret: string; pid: number };
