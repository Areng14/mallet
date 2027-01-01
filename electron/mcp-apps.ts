/** Adds Mallet to the AI apps on this computer. Each one keeps its list of tools in a settings file of its own. */
import { app } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse as toml } from 'smol-toml';
import type { AiApp, AiState } from '../src/api';

const PROGRAM = path.join(__dirname, 'mcp.cjs');
/** Packed, Mallet brings its own Node. */
const OWN = app.isPackaged ? path.join(__dirname, 'mnode.exe') : null;
export const COMMAND = `claude mcp add --scope user mallet -- ${OWN ? `"${OWN}"` : 'node'} "${PROGRAM}"`;
type Obj = Record<string, any>;
const plain = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const ours = (e: any) => plain(e) && Array.isArray(e.args) && e.args.some((a: unknown) => path.resolve(String(a)).toLowerCase() === PROGRAM.toLowerCase());
const onPath = (names: string[], more: string[] = []) => [...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).flatMap((d) => names.map((n) => path.join(d.replace(/"/g, ''), n))), ...more].find((f) => existsSync(f));
const home = (...p: string[]) => path.join(homedir(), ...p), roaming = (...p: string[]) => path.join(process.env.APPDATA || home('AppData', 'Roaming'), ...p), local = (...p: string[]) => path.join(process.env.LOCALAPPDATA || home('AppData', 'Local'), ...p);
const node = () => { const n = OWN ?? onPath(['node.exe']); if (!n) throw new Error('Node was not found on this computer. Install it from nodejs.org, then try again.'); return n; };

/** One settings file: where it is, the list in it, and anything our entry needs besides the command. */
interface Place { file: string; list: string; extra?: Obj }
interface App { name: string; places(): Place[] }
const APPS: Record<Exclude<AiApp, 'code'>, App> = {
  // The Windows Store kind can keep its own copy in its package folder.
  desktop: { name: 'Claude Desktop', places: () => {
    let p: string[] = []; try { p = readdirSync(local('Packages')).filter((d) => /^Claude_/i.test(d)).map((d) => local('Packages', d, 'LocalCache', 'Roaming', 'Claude')); } catch { /* no packages */ }
    return [roaming('Claude'), ...p].filter((d) => existsSync(d)).map((d) => ({ file: path.join(d, 'claude_desktop_config.json'), list: 'mcpServers' }));
  } },
  chatgpt: { name: 'ChatGPT', places: () => { const d = process.env.CODEX_HOME || home('.codex'); return existsSync(d) ? [{ file: path.join(d, 'config.toml'), list: 'mcp_servers' }] : []; } },
  cursor: { name: 'Cursor', places: () => (existsSync(home('.cursor')) || existsSync(roaming('Cursor')) ? [{ file: home('.cursor', 'mcp.json'), list: 'mcpServers' }] : []) },
  // VS Code reads Copilot's file, and its own older one in local chats.
  copilot: { name: 'Copilot', places: () => {
    const d = process.env.COPILOT_HOME || home('.copilot'), code = roaming('Code', 'User'), vs = existsSync(code);
    return [...(vs || existsSync(d) ? [{ file: path.join(d, 'mcp-config.json'), list: 'mcpServers', extra: { type: 'stdio', tools: ['*'] } }] : []), ...(vs ? [{ file: path.join(code, 'mcp.json'), list: 'servers', extra: { type: 'stdio' } }] : [])];
  } },
  // Gemini CLI, and Antigravity, which has a list of its own.
  gemini: { name: 'Gemini', places: () => (existsSync(home('.gemini')) ? [{ file: home('.gemini', 'settings.json'), list: 'mcpServers' }, { file: home('.gemini', 'config', 'mcp_config.json'), list: 'mcpServers' }] : []) },
};

function read(app: App, { file, list }: Place): { text: string; data: Obj } {
  if (!existsSync(file)) return { text: '', data: {} };
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let data: unknown; try { data = file.endsWith('.toml') ? toml(text, { integersAsBigInt: true }) : text.trim() ? JSON.parse(text) : {}; } catch { data = null; }
  if (!plain(data) || (data[list] !== undefined && !plain(data[list]))) throw new Error(`Mallet could not read ${app.name}'s settings, so they were left alone. Look for a mistake or a comment in ${file}`);
  return { text, data };
}
/** Only our own table is replaced. The rest of the file keeps its comments and its order. */
function tomlWith(text: string, entry: Obj) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n', kept: string[] = []; let skip = false;
  for (const l of text.split(/\r?\n/)) { if (/^\s*\[/.test(l)) skip = /^\s*\[\s*mcp_servers\s*\.\s*(mallet|"mallet"|'mallet')\s*[.\]]/.test(l); if (!skip) kept.push(l); }
  const s = (v: string) => JSON.stringify(v);
  return [...`${kept.join('\n').trimEnd()}\n`.trimStart().split('\n'), '[mcp_servers.mallet]', `command = ${s(entry.command)}`, `args = [${entry.args.map(s).join(', ')}]`, ''].join(eol);
}
function add(app: App, places: Place[]) {
  if (!places.length) throw new Error(`${app.name} was not found on this computer. Install it and open it once, then try again.`);
  const command = node();
  // Everything is worked out before anything is written.
  const jobs = places.map((p) => {
    const { text, data } = read(app, p), entry = { ...p.extra, command, args: [PROGRAM] }; if (ours(data[p.list]?.mallet)) return null;
    const want = { ...data, [p.list]: { ...data[p.list], mallet: entry } };
    if (!p.file.endsWith('.toml')) return { file: p.file, out: JSON.stringify(want, null, 2) };
    const out = tomlWith(text, entry); let same = false; try { same = isDeepStrictEqual(JSON.parse(flat(toml(out, { integersAsBigInt: true }))), JSON.parse(flat(want))); } catch { /* not the same */ }
    if (!same) throw new Error(`Mallet could not change ${app.name}'s settings safely, so they were left alone. The file is ${p.file}`);
    return { file: p.file, out };
  });
  for (const j of jobs) if (j) {
    let to = j.file; const tmp = `${j.file}.${process.pid}.tmp`;
    try { mkdirSync(path.dirname(to), { recursive: true }); if (existsSync(to)) to = realpathSync(to); writeFileSync(tmp, j.out); renameSync(tmp, to); } catch { rmSync(tmp, { force: true }); throw new Error(`${app.name}'s settings could not be changed. Close ${app.name}, then try again.`); }
  }
}
/** Text that two settings share only when they hold the same values, whatever order they are in. */
const flat = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : typeof x === 'number' && !Number.isFinite(x) ? String(x) : plain(x) && !(x instanceof Date) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** What Claude Code has saved under the name mallet. Only read here; Claude Code changes its own settings. */
function saved(): Obj | null { try { return JSON.parse(readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'), 'utf8')).mcpServers?.mallet ?? null; } catch { return null; } }
const claude = () => onPath(['claude.exe', 'claude.cmd'], [home('.local', 'bin', 'claude.exe'), roaming('npm', 'claude.cmd')]);
/** Claude Code has a command for this, which also replaces an entry left by a Mallet in another folder. */
async function addToCode() {
  const exe = claude();
  if (!exe) throw new Error('Claude Code was not found on this computer. Install it, then try again.');
  node();
  const run = (args: string[]) => new Promise<void>((done, fail) => {
    // A .cmd file only runs through the shell, which needs its own quotes.
    const cmd = /\.cmd$/i.test(exe), q = (s: string) => (cmd ? `"${s}"` : s), p = spawn(q(exe), args.map(q), { shell: cmd, windowsHide: true, cwd: homedir(), timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = ''; p.stdout.on('data', (d) => { said += d; }); p.stderr.on('data', (d) => { said += d; });
    p.on('error', (e) => fail(e)); p.on('close', (c) => (c === 0 ? done() : fail(new Error(`Claude Code could not add Mallet${said.trim() ? `: ${said.trim().slice(0, 300)}` : '.'}`))));
  });
  if (saved()) await run(['mcp', 'remove', '--scope', 'user', 'mallet']);
  await run(['mcp', 'add', '--scope', 'user', 'mallet', '--', OWN ?? 'node', PROGRAM]);
  if (!ours(saved())) throw new Error('Claude Code did not keep the setting.');
}

export function aiApps(): Record<AiApp, AiState> {
  const one = (a: App): AiState => { const l = a.places(); if (!l.length) return 'missing'; try { return l.every((p) => ours(read(a, p).data[p.list]?.mallet)) ? 'ready' : 'found'; } catch { return 'found'; } };
  return { code: ours(saved()) ? 'ready' : claude() ? 'found' : 'missing', desktop: one(APPS.desktop), chatgpt: one(APPS.chatgpt), cursor: one(APPS.cursor), copilot: one(APPS.copilot), gemini: one(APPS.gemini) };
}
export async function setUpAi(app: AiApp) {
  if (app === 'code') { if (!ours(saved())) await addToCode(); } else if (Object.hasOwn(APPS, app)) add(APPS[app], APPS[app].places());
}
/** The short name shown to the user for what an app calls itself. */
export function aiName(said: unknown) {
  const s = String(said ?? '');
  for (const [is, name] of [[/claude|local-agent-mode/i, 'Claude'], [/codex|chatgpt|openai/i, 'ChatGPT'], [/cursor/i, 'Cursor'], [/copilot|vs ?code|visual studio code/i, 'Copilot'], [/gemini|antigravity/i, 'Gemini']] as const) if (is.test(s)) return name;
  return s.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 30) || 'AI app';
}
