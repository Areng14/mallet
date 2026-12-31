/** The script language server. It speaks the Language Server Protocol over stdio and answers with the same functions Mallet's own editor uses. */
import { existsSync, promises as fs, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Game } from '../src/api';
import { Doc } from '../src/core/doc';
import { type Fgd, parseFGD } from '../src/core/fgd';
import { check, complete, definition, hover, type ItemKind, mapInfo, type MapInfo, NO_MAP } from '../src/script/check';
import { findGames, mountsOf } from './games';

interface Open { uri: string; file: string | null; text: string; version: number; lines: number[]; timer?: NodeJS.Timeout }
interface Pos { line: number; character: number }
const docs = new Map<string, Open>(), KIND: Record<ItemKind, number> = { entity: 21, input: 2, output: 23, function: 3, class: 7, variable: 6, constant: 21, word: 14, script: 17, property: 10 };

// ---- Positions ----
const starts = (s: string) => { const l = [0]; for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) l.push(i + 1); return l; };
function posOf(l: number[], at: number): Pos { let lo = 0, hi = l.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l[m] <= at) lo = m; else hi = m - 1; } return { line: lo, character: at - l[lo] }; }
function offsetOf(d: Open, p: Pos): number { if (p.line >= d.lines.length) return d.text.length; const end = (d.lines[p.line + 1] ?? d.text.length + 1) - 1; return Math.min(d.lines[p.line] + p.character, end); }
const range = (l: number[], from: number, to: number) => ({ start: posOf(l, from), end: posOf(l, to) });

// ---- Files ----
const low = (p: string) => path.resolve(p).toLowerCase();
/** Changes whenever the file does. Text that is open in the editor comes before the file on disk. */
const stamp = (p: string) => { const d = [...docs.values()].find((x) => x.file && low(x.file) === low(p)); if (d) return 'open ' + d.version; try { const s = statSync(p); return s.isFile() ? `${s.mtimeMs} ${s.size}` : ''; } catch { return ''; } };
function text(p: string): string { const d = [...docs.values()].find((x) => x.file && low(x.file) === low(p)); if (d) return d.text; const b = readFileSync(p); try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return b.toString('latin1'); } }
/** A file named by a script or a map, but only if it really is inside the folder. */
const within = (dir: string, f: string) => { const p = path.resolve(dir, f.replace(/\\/g, '/').replace(/^\/+/, '')); return low(p).startsWith(low(dir) + path.sep) ? p : null; };
const vmfs = new Map<string, { stamp: string; doc: Doc | null }>();
function vmf(p: string): Doc | null {
  const s = stamp(p), had = vmfs.get(low(p)); if (had?.stamp === s) return had.doc;
  let doc: Doc | null = null; try { if (s) doc = Doc.load(text(p)); } catch { /* the map is being saved or is damaged */ }
  vmfs.set(low(p), { stamp: s, doc }); return doc;
}

// ---- Games ----
let games: Promise<Game[]> | null = null; const fgds = new Map<string, Promise<Fgd | null>>(), folders = new Map<string, string[]>();
async function gameFor(name: string, file: string): Promise<Game | null> {
  const all = await (games ??= findGames().catch(() => []));
  return all.find((g) => g.name === name) ?? all.find((g) => low(file).startsWith(low(g.root) + path.sep)) ?? all.find((g) => /[\\/]portal 2$/i.test(g.root)) ?? all[0] ?? null;
}
const fgdOf = (g: Game) => { let f = fgds.get(g.id); if (!f) fgds.set(g.id, f = loadFgd(g)); return f; };
async function loadFgd(g: Game): Promise<Fgd | null> {
  const inc: Record<string, string> = {};
  for (const d of [g.bin, path.join(g.root, 'bin'), path.dirname(g.fgd)]) for (const f of await fs.readdir(d).catch(() => [])) if (/\.fgd$/i.test(f)) inc[f.toLowerCase()] = await fs.readFile(path.join(d, f), 'latin1');
  try { return parseFGD(await fs.readFile(g.fgd, 'latin1'), (n) => inc[n.toLowerCase()] ?? null); } catch { return null; }
}
/** The game's folders that can hold loose scripts. */
const foldersOf = (g: Game | null) => { if (!g) return []; let l = folders.get(g.id); if (!l) { try { l = mountsOf(g).filter((m) => m.kind === 'dir').map((m) => m.path); } catch { l = [g.dir]; } folders.set(g.id, l); } return l; };

// ---- Projects ----
/** The project a script belongs to: the nearest folder above it with a project file. */
function projectOf(file: string): { root: string; map: string; maps: string[]; game: string } | null {
  for (let d = path.dirname(file); ; d = path.dirname(d)) {
    try { const j = JSON.parse(readFileSync(path.join(d, 'project.json'), 'utf8')) as { mallet?: number; map?: string; game?: string }; if (j.mallet && typeof j.map === 'string') return { root: d, map: path.join(d, path.basename(j.map)), maps: readdirSync(d).filter((f) => /\.vmf$/i.test(f) && !/_here\.vmf$/i.test(f)).map((f) => path.join(d, f)), game: String(j.game ?? '') }; } catch { /* no project here */ }
    if (path.dirname(d) === d) return null;
  }
}
interface Known { info: MapInfo; maps: string[]; used: Map<string, string>; looked: number }
const known = new Map<string, Known>(), making = new Map<string, Promise<Known>>();
const homeOf = (file: string) => { const m = /^(.*?)[\\/]scripts[\\/]vscripts[\\/]/i.exec(file); return m ? m[1] : path.dirname(file); };
/** What is known about the map a script runs in. It is read again when the map or any script or instance in it changes. */
async function knownFor(file: string | null): Promise<Known> {
  if (!file) return { info: NO_MAP, maps: [], used: new Map(), looked: 0 };
  const p = projectOf(file), key = low(p ? p.map : homeOf(file)), had = known.get(key), now = Date.now();
  if (had && now - had.looked < 400) return had;
  if (had && (p?.maps ?? []).join() === had.maps.join() && [...had.used].every(([f, s]) => stamp(f) === s)) { had.looked = now; return had; }
  let m = making.get(key); if (!m) making.set(key, m = learn(p, file).finally(() => making.delete(key)));
  const k = await m; known.set(key, k); return k;
}
async function learn(p: ReturnType<typeof projectOf>, file: string): Promise<Known> {
  const g = await gameFor(p?.game ?? '', file), fgd = g && await fgdOf(g), used = new Map<string, string>(), home = p?.root ?? homeOf(file), dirs = [home, ...foldersOf(g)];
  const first = (tries: (string | null)[]) => { for (const f of tries) if (f) { const s = stamp(f); used.set(f, s); if (s) return f; } return null; };
  const read = (s: string) => { const f = first(dirs.map((d) => within(path.join(d, 'scripts', 'vscripts'), /\.nut$/i.test(s) ? s : s + '.nut'))); try { return f && text(f); } catch { return null; } };
  const near: string[] = []; for (let d = home, i = 0; i < 6; i++) { near.push(d); const up = path.dirname(d); if (up === d) break; d = up; }
  const maps = [...near, ...(g ? [g.mapDir, path.join(g.root, 'sdk_content', 'maps'), path.join(g.dir, 'maps')] : [])];
  const instance = (s: string) => { const f = first(maps.map((d) => within(d, /\.vmf$/i.test(s) ? s : s + '.vmf'))); return f ? vmf(f) : null; };
  for (const m of p?.maps ?? []) used.set(m, stamp(m));
  // The project's maps share its scripts, so a name in any of them counts.
  const docs = (p?.maps ?? []).map(vmf), whole = docs.length > 0 && docs.every(Boolean); let info: MapInfo;
  try { info = mapInfo({ entities: () => docs.flatMap((d) => d?.entities() ?? []) }, fgd, { read, instance, path: p?.map, partial: !whole }); } catch (e) { note(e); info = NO_MAP; }
  return { info, maps: p?.maps ?? [], used, looked: Date.now() };
}

// ---- Messages ----
const note = (e: unknown) => process.stderr.write(`Mallet scripts: ${(e as Error)?.message ?? e}\n`);
const send = (m: object) => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b])); };
async function report(d: Open) {
  const v = d.version, k = await knownFor(d.file); if (docs.get(d.uri) !== d || d.version !== v) return;
  send({ method: 'textDocument/publishDiagnostics', params: { uri: d.uri, version: v, diagnostics: check(d.text, k.info, d.file ?? d.uri).map((p) => ({ range: range(d.lines, p.from, p.to), severity: p.level === 'error' ? 1 : 2, source: 'Mallet', message: p.text })) } });
}
const soon = (d: Open, ms = 200) => { clearTimeout(d.timer); d.timer = setTimeout(() => void report(d).catch(note), ms); };
function put(uri: string, version: number, t: string) {
  let file: string | null = null; try { if (/^file:/i.test(uri)) file = fileURLToPath(uri); } catch { /* a file on another system */ }
  const old = docs.get(uri), d: Open = { uri, file, version, text: t, lines: starts(t) }; clearTimeout(old?.timer); docs.set(uri, d); soon(d, old ? 200 : 0);
}
/** The line of the map file that names an entity. */
function placeOf(map: string, name: string) {
  const t = text(map), m = new RegExp(`"targetname"[ \\t]+"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'i').exec(t); if (!m) return null;
  const at = m.index + m[0].length - 1 - name.length; return { uri: pathToFileURL(map).href, range: range(starts(t), at, at + name.length) };
}
const scriptAt = (file: string, s: string) => { for (const d of [homeOf(file), projectOf(file)?.root]) { const f = d && within(path.join(d, 'scripts', 'vscripts'), /\.nut$/i.test(s) ? s : s + '.nut'); if (f && existsSync(f)) return f; } return null; };

const ANSWERS: Record<string, (p: any) => unknown> = {
  initialize: () => ({ serverInfo: { name: 'Mallet scripts' }, capabilities: { positionEncoding: 'utf-16', textDocumentSync: { openClose: true, change: 1 }, completionProvider: { triggerCharacters: ['"', '.', '!', '@'] }, hoverProvider: true, definitionProvider: true } }),
  shutdown: () => { over = true; return null; },
  'textDocument/completion': async (p) => {
    const d = docs.get(p.textDocument.uri); if (!d) return null;
    const c = complete(d.text, offsetOf(d, p.position), (await knownFor(d.file)).info, d.file ?? d.uri), r = c && range(d.lines, c.from, c.to);
    return c && { isIncomplete: true, items: c.items.map((x, i) => ({ label: x.name, kind: KIND[x.kind], detail: x.detail, documentation: x.help || undefined, sortText: String(i).padStart(5, '0'), filterText: x.name, textEdit: { range: r, newText: x.name } })) };
  },
  'textDocument/hover': async (p) => {
    const d = docs.get(p.textDocument.uri), h = d && hover(d.text, offsetOf(d, p.position), (await knownFor(d.file)).info, d.file ?? d.uri);
    return h ? { range: range(d!.lines, h.from, h.to), contents: [{ language: 'squirrel', value: h.code }, ...(h.text ? [h.text.replace(/[\\`*_{}[\]<>]/g, '\\$&')] : [])] } : null;
  },
  'textDocument/definition': async (p) => {
    const d = docs.get(p.textDocument.uri); if (!d) return null;
    const k = await knownFor(d.file), own = d.file ?? d.uri, x = definition(d.text, offsetOf(d, p.position), k.info, own); if (!x) return null;
    if (x.kind === 'entity') { for (const m of k.maps) { const at = placeOf(m, x.name); if (at) return at; } return null; }
    if (x.kind === 'script' && x.path === own) return { uri: d.uri, range: range(d.lines, x.offset, x.offset) };
    const f = d.file && scriptAt(d.file, x.path); if (!f) return null;
    const l = starts(text(f)), at = x.kind === 'script' ? x.offset : 0; return { uri: pathToFileURL(f).href, range: range(l, at, at) };
  },
  // Nothing can be renamed yet.
  'textDocument/rename': () => null,
};
const NOTES: Record<string, (p: any) => void> = {
  'textDocument/didOpen': (p) => put(p.textDocument.uri, p.textDocument.version, p.textDocument.text),
  'textDocument/didChange': (p) => put(p.textDocument.uri, p.textDocument.version, p.contentChanges.at(-1).text),
  'textDocument/didClose': (p) => { const d = docs.get(p.textDocument.uri); clearTimeout(d?.timer); docs.delete(p.textDocument.uri); send({ method: 'textDocument/publishDiagnostics', params: { uri: p.textDocument.uri, diagnostics: [] } }); },
  exit: () => process.exit(over ? 0 : 1),
};
let over = false;
async function take(m: { id?: number | string; method?: string; params?: unknown }) {
  if (!m.method) return;
  if (m.id === undefined) { try { NOTES[m.method]?.(m.params); } catch (e) { note(e); } return; }
  const f = Object.hasOwn(ANSWERS, m.method) ? ANSWERS[m.method] : null; if (!f) return send({ id: m.id, error: { code: -32601, message: `${m.method} is not supported.` } });
  try { send({ id: m.id, result: await f(m.params) ?? null }); } catch (e) { note(e); send({ id: m.id, error: { code: -32603, message: (e as Error).message } }); }
}
let held: Buffer = Buffer.alloc(0);
process.stdin.on('data', (b: Buffer) => {
  held = held.length ? Buffer.concat([held, b]) : b;
  for (;;) {
    const h = held.indexOf('\r\n\r\n'); if (h < 0) return;
    const n = /content-length:\s*(\d+)/i.exec(held.toString('latin1', 0, h)); if (!n) { held = held.subarray(h + 4); continue; }
    const end = h + 4 + +n[1]; if (held.length < end) return;
    const body = held.toString('utf8', h + 4, end); held = held.subarray(end);
    try { void take(JSON.parse(body)); } catch (e) { note(e); }
  }
});
process.stdin.on('end', () => process.exit(0));
// Notices when Mallet saves the map, and checks the open scripts again.
setInterval(() => { void (async () => { for (const d of [...docs.values()]) if (d.file) { const p = projectOf(d.file), k = known.get(low(p ? p.map : homeOf(d.file))); if (k && await knownFor(d.file) !== k) for (const o of docs.values()) soon(o, 0); } })().catch(note); }, 1500).unref();
