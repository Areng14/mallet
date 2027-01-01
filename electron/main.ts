import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, screen, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, type FSWatcher, promises as fs, readFileSync, watch } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { keepVersion, readVersion, versions } from './versions';
import type { Asset, CompileEvent, CompileJob, Game, MapFile, OpenedGame, OpenProject, Project, ProjectFile, Recovery, Settings, Voices } from '../src/api';
import { readCaptions } from '../src/core/captions';
import { readScene } from '../src/core/scene';
import { readText } from '../src/core/textfile';
import { addonsOf, stopCompile } from './compile';
import { make } from './play';
import { canPublish, compiledOf, publish, stopPublish, workshopItems } from './publish';
import { STOCK, type Stock, stockOf, stockText } from '../src/core/stock';
import type { PublishJob } from '../src/core/workshop';
import { materialTypes } from './mattypes';
import { Content } from './content';
import { cleanName, type PropJob } from '../src/core/propper';
import type { ModelJob } from '../src/core/tomdl';
import { buildModel, makeModel, makeProp } from './propper';
import { findGames } from './games';
import { radFiles } from './light';
import { startMcp, turn } from './mcp';
import { startFiles } from './mcp-files';
import { startUpdates } from './updates';
import { shippedIn } from './pack';
import { canShoot } from './ingame';
import { notePicture, playtest, walkOf } from './playtest';
import { PLAY, splitArgs } from '../src/core/args';
import { openWithBefore, openWithMallet, opensWith } from './assoc';
import { readScript, scriptBytes } from './scripts';
import { bundle, unbundle } from './bundle';
import { closePackage, fromPackages, makePackage, openPackage, unpack } from './packages';
import { openCompiled } from './opened';
import { addMap, addTexture, filesOf, inside, KINDS, makeProject, mapsOf, projectOf, usedBy, usesOf } from './project';

if (process.env.MALLET_DATA) app.setPath('userData', process.env.MALLET_DATA);
/** How many of a map's newest saves the user wants kept. */
const keptNow = async () => { const n = Number(((await handlers.settings()) as { prefs?: { kept?: number } }).prefs?.kept); return n >= 1 ? n : undefined; };
const data = () => app.getPath('userData'), settingsFile = () => path.join(data(), 'settings.json'), recoverDir = () => path.join(data(), 'recovery'), versionDir = () => path.join(data(), 'versions');
let win: BrowserWindow | null = null, games: Promise<Game[]> | null = null, game: Game | null = null, content: Content | null = null, closing = false;

/** Writes beside the target, then swaps it in, so a crash can never leave half a file. */
async function writeSafe(file: string, body: string | Buffer) {
  const tmp = `${file}.${process.pid}.tmp`, h = await fs.open(tmp, 'w');
  try { await h.writeFile(body); await h.sync(); } finally { await h.close(); }
  await fs.rename(tmp, file);
}
const latin = new Set<string>();
async function readMap(file: string): Promise<MapFile> {
  const b = await fs.readFile(file);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); latin.delete(file); } catch { text = b.toString('latin1'); latin.add(file); }
  return { path: file, text };
}
const packed = new Map<string, string>(); /** What was written into the game's folder this time, for when Steam's list of files is missing. */ const written = new Set<string>();
let project: Project | null = null, eyes: FSWatcher | null = null, look: NodeJS.Timeout | undefined;
async function projectFiles(): Promise<ProjectFile[]> {
  const p = project, files = p ? await filesOf(p.root) : [];
  if (p === project) content?.overlay(files.filter((f) => KINDS.includes(f.path.split('/')[0].toLowerCase())).map((f) => [f.path, path.join(p!.root, f.path)]));
  return p ? [...await mapsOf(p.root), ...files] : files;
}
async function openProject(map: string | null): Promise<OpenProject | null> {
  const p = await projectOf(map);
  eyes?.close(); eyes = null; clearTimeout(look); project = p;
  const files = await projectFiles();
  if (!p) return null;
  // Files changed in other programs show up without opening the map again.
  try { eyes = watch(p.root, { recursive: true }, (_e, f) => { if (f && /\.tmp$|\.mallet-staged/i.test(f)) return; clearTimeout(look); look = setTimeout(() => void projectFiles().then((l) => { if (project === p) win?.webContents.send('project', l); }).catch(() => {}), 250); }); eyes.on('error', () => { eyes?.close(); eyes = null; }); } catch { /* the folder cannot be watched */ }
  return { project: p, files };
}
const mine = () => { if (!project) throw new Error('This map is not in a project.'); return project; };
const FOLDER: Record<string, string> = { wav: 'sound', mp3: 'sound', nut: 'scripts/vscripts', vmt: 'materials', vtf: 'materials', mdl: 'models', vvd: 'models', vtx: 'models', phy: 'models', ani: 'models', pcf: 'particles', txt: 'scripts', res: 'resource', vmf: 'instances' };
const SOUNDS = ['wav', 'mp3', 'ogg', 'flac', 'm4a'];
const isMap = (p: string) => /\.(vmf|vmx)$/i.test(p), isBundle = (p: string) => /\.(mallet|zip)$/i.test(p);

/** The folder a model is being taken apart into. */ let exported: string | null = null;
const SHAPES = ['glb', 'fbx', 'obj', 'smd'];
const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];
const handlers: Record<string, (...a: any[]) => unknown> = {
  settings: async (): Promise<Settings> => { try { return { recent: [], ...JSON.parse(await fs.readFile(settingsFile(), 'utf8')) }; } catch { return { recent: [] }; } },
  saveSettings: async (s: Settings) => { await fs.mkdir(data(), { recursive: true }); await writeSafe(settingsFile(), JSON.stringify(s, null, 2)); },
  games: () => games ??= findGames(),
  openGame: async (id: string): Promise<OpenedGame> => {
    const g = (await (games ??= findGames())).find((x) => x.id === id);
    if (!g) throw new Error('That game is no longer installed.');
    const next = await Content.open(g); next.packed = packed;
    await content?.close();
    content = next; game = g; await projectFiles(); next.watch((l) => { if (content === next) win?.webContents.send('game-files', l); });
    const includes: Record<string, string> = {}, dir = path.dirname(g.fgd);
    for (const d of [g.bin, path.join(g.root, 'bin'), dir]) for (const f of await fs.readdir(d).catch(() => [])) if (/\.fgd$/i.test(f)) includes[f.toLowerCase()] = await fs.readFile(path.join(d, f), 'latin1');
    return { game: g, addons: !!addonsOf(g), rad: await radFiles(g, '', [], undefined, next), fgd: await fs.readFile(g.fgd, 'latin1'), includes, materials: next.list('materials/', '.vmt'), models: next.list('models/', '.mdl'), particles: next.list('particles/', '.pcf'), scripts: next.list('scripts/vscripts/', '.nut'), scenes: next.list('scenes/', '.vcd').map((x) => (x.startsWith('scenes/') ? x : 'scenes/' + x + (x.endsWith('.vcd') ? '' : '.vcd'))), sounds: [...next.list('sound/', '.wav').map((s) => s + '.wav'), ...next.list('sound/', '.mp3').map((s) => s + '.mp3')], soundScripts: next.list('scripts/', '.txt').filter((s) => /^(game_sounds|level_sounds|npc_sounds|vo_|.*_sounds)/.test(s) && !/manifest$/.test(s)).map((s) => `scripts/${s}.txt`) };
  },
  voices: async (): Promise<Voices> => {
    const c = content; if (!c) return { captions: [], scenes: [] }; const words = new Map<string, string>(), names = c.list('scenes/', '.vcd'), scenes: Voices['scenes'] = [];
    for (const f of ['resource/subtitles_english.txt', 'resource/closecaption_english.txt']) for (const b of await c.copies(f)) try { for (const [k, v] of readCaptions(readText(b).text)) if (!words.has(k.toLowerCase())) words.set(k.toLowerCase(), v); } catch { /* not a list of captions */ }
    for (let i = 0; i < names.length; i += 64) for (const [f, b] of await Promise.all(names.slice(i, i + 64).map(async (n) => [`scenes/${n}.vcd`, await c.read(`scenes/${n}.vcd`)] as const))) if (b) scenes.push([f, readScene(b.toString('latin1'))]);
    return { captions: [...words], scenes };
  },
  // Compiled maps come and go while Mallet runs, so they are not in the list of the game's files.
  read: async (p: string) => (game && /^maps\/[^\\/:]+\.bsp$/i.test(p) ? await fs.readFile(path.join(game.dir, p)).catch(() => null) : null) ?? await content?.read(p) ?? await fromPackages(p.toLowerCase().replace(/\\/g, '/')),
  inflate: (d: Uint8Array, m: number) => m === 93 ? (zlib as any).zstdDecompressSync(d) : zlib.inflateSync(d),
  pickPicture: async () => (await dialog.showOpenDialog(win!, { filters: [{ name: 'Pictures', extensions: PICTURES }], properties: ['openFile'] })).filePaths[0] ?? null,
  makeProp: async (j: PropJob) => {
    if (!game || !content) throw new Error('Choose a game first.'); const p = project, c = content, to = p?.root ?? game.dir, files = await makeProp(game, c, to, j); if (c !== content) return;
    if (p && p === project) win?.webContents.send('project', await projectFiles()); else c.put(to, files); win?.webContents.send('game-files', files.filter((f) => !f.startsWith('modelsrc/')).map((path) => ({ path, there: true })));
  },
  makeModel: async (j: ModelJob) => {
    if (!game || !content) throw new Error('Choose a game first.'); const p = project, c = content, to = p?.root ?? game.dir, files = await makeModel(game, c, to, j); if (c !== content) return;
    if (p && p === project) win?.webContents.send('project', await projectFiles()); else c.put(to, files); win?.webContents.send('game-files', files.map((path) => ({ path, there: true })));
  },
  pickShape: async () => (await dialog.showOpenDialog(win!, { filters: [{ name: '3D models', extensions: SHAPES }], properties: ['openFile'] })).filePaths[0] ?? null,
  readShape: async (f: string) => { if (!SHAPES.includes(path.extname(f).slice(1).toLowerCase())) return null; const s = await fs.stat(f).catch(() => null); if (s && s.size > 256 * 1024 * 1024) throw new Error('This file is too large.'); return fs.readFile(f).catch(() => null); },
  exportTo: async (name: string) => {
    const dir = (await dialog.showOpenDialog(win!, { title: 'Choose where to put the files', buttonLabel: 'Save here', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] })).filePaths[0]; if (!dir) return null;
    const base = path.join(dir, cleanName(name).split('/').pop() || 'model'); let to = base; for (let i = 2; existsSync(to); i++) to = `${base}_${i}`; await fs.mkdir(to); return exported = to;
  },
  exportFile: async (file: string, body: string | Uint8Array) => { if (!exported) throw new Error('No folder was chosen.'); const at = path.resolve(exported, file); if (!at.startsWith(exported + path.sep)) throw new Error('That name cannot be used for a file.'); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, typeof body === 'string' ? body : Buffer.from(body)); },
  propSource: async (model: string) => { const f = `modelsrc/${cleanName(model)}.vmf`; for (const d of [project?.root, game?.dir]) { const t = d && await fs.readFile(path.join(d, f), 'latin1').catch(() => null); if (t) return t; } return null; },
  readPicture: async (f: string) => (PICTURES.includes(path.extname(f).slice(1).toLowerCase()) ? await fs.readFile(f).catch(() => null) : null),
  savePicture: async (name: string, data: string) => { const r = await dialog.showSaveDialog(win!, { filters: [{ name: 'Picture', extensions: ['jpg'] }], defaultPath: path.join(app.getPath('pictures'), path.basename(name)) }); if (!r.filePath) return null; await fs.writeFile(r.filePath, Buffer.from(data, 'base64')); return r.filePath; },
  pickOpen: async (mapsOnly?: boolean, dir?: string) => { const r = await dialog.showOpenDialog(win!, { filters: [mapsOnly ? { name: 'Maps', extensions: ['vmf'] } : { name: 'Everything Mallet opens', extensions: ['vmf', 'vmx', 'bsp', 'mallet', 'nut', 'vmt', 'vtf', 'mdl', 'wav', 'mp3', 'ogg', 'flac', 'pcf', 'vpk', 'qc', 'qci', 'txt', 'res', 'cfg', 'vdf', 'fgd', 'rad', 'glb', 'fbx', 'obj', 'smd'] }], defaultPath: dir ?? game?.mapDir, properties: ['openFile'] }); return r.filePaths[0] ?? null; },
  pickSave: async (suggest: string) => { const r = await dialog.showSaveDialog(win!, { filters: [{ name: 'Map', extensions: ['vmf'] }], defaultPath: path.isAbsolute(suggest) ? suggest : path.join(game?.mapDir ?? '', suggest) }); return r.filePath || null; },
  openCompiled: async (f: string) => {
    if (!/\.bsp$/i.test(f)) throw new Error('Not a compiled map.');
    const all = path.join(data(), 'opened'), to = path.join(all, key(f.toLowerCase())), r = await openCompiled(f, to);
    // What earlier maps left here goes away after a month.
    for (const d of await fs.readdir(all).catch(() => [] as string[])) { const at = path.join(all, d), s = await fs.stat(at).catch(() => null); if (s && at !== to && Date.now() - s.mtimeMs > 30 * 864e5 && ![...packed.values()].some((x) => x.startsWith(at + path.sep))) await fs.rm(at, { recursive: true, force: true }).catch(() => {}); }
    for (const [k, at] of r.files) packed.set(k, at); win?.webContents.send('game-files', r.files.map(([p]) => ({ path: p, there: true })));
    return { text: r.text, lost: r.lost, files: r.files.length };
  },
  readMap: (p: string) => { if (!isMap(p)) throw new Error('Not a map file.'); return readMap(p); },
  saveMap: async (p: string, text: string) => {
    if (!/\.vmf$/i.test(p)) throw new Error('Maps are saved as .vmf files.');
    // The previous version stays next to the map as .vmx, as Hammer does.
    if (existsSync(p)) { await fs.copyFile(p, p.replace(/\.vmf$/i, '.vmx')); await keepVersion(versionDir(), p, await keptNow()).catch((e) => console.warn('The old version was not kept', e)); }
    await writeSafe(p, latin.has(p) ? Buffer.from(text, 'latin1') : text);
  },
  readBeside: async (p: string, ext: string) => (/^\.(lin|prt)$/.test(ext) && /\.vmf$/i.test(p) ? fs.readFile(p.replace(/\.vmf$/i, ext), 'latin1').catch(() => null) : null),
  versions: (p: string) => versions(versionDir(), p),
  readVersion: async (p: string, id: string) => { const b = await readVersion(versionDir(), p, id); try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return b.toString('latin1'); } },
  readInstance: async (map: string | null, file: string): Promise<MapFile | null> => {
    const f = file.replace(/\\/g, '/').replace(/^\/+/, '') + (/\.vmf$/i.test(file) ? '' : '.vmf'), tries: string[] = [];
    if (map) { let d = path.dirname(map); for (let i = 0; i < 6; i++) { tries.push(d); const up = path.dirname(d); if (up === d) break; d = up; } }
    if (game) tries.push(game.mapDir, path.join(game.root, 'sdk_content', 'maps'), path.join(game.dir, 'maps'));
    for (const d of tries) { const p = path.join(d, f); if (isMap(p) && existsSync(p)) return readMap(p); }
    return null;
  },
  autosave: async (id: string, p: string | null, text: string) => {
    await fs.mkdir(recoverDir(), { recursive: true });
    const f = path.join(recoverDir(), key(id));
    await writeSafe(f + '.vmf', text);
    await writeSafe(f + '.json', JSON.stringify({ id, path: p, time: Date.now(), pid: process.pid }));
  },
  dropRecovery: async (id: string) => { for (const e of ['.vmf', '.json']) await fs.rm(path.join(recoverDir(), key(id) + e), { force: true }); },
  recoveries: async (): Promise<Recovery[]> => {
    const out: Recovery[] = [];
    for (const f of await fs.readdir(recoverDir()).catch(() => [])) if (f.endsWith('.json')) try { const r = JSON.parse(await fs.readFile(path.join(recoverDir(), f), 'utf8')); if (r.pid !== process.pid) out.push(r); } catch { /* unreadable entry */ }
    return out.sort((a, b) => b.time - a.time);
  },
  readRecovery: async (id: string) => fs.readFile(path.join(recoverDir(), key(id) + '.vmf'), 'utf8'),
  compile: async (job: CompileJob) => {
    if (!game) throw new Error('Choose a game first.');
    const say = (e: CompileEvent) => win?.webContents.send('compile', e);
    if (turn.taken) { say({ type: 'done', ok: false, message: 'A compile is already running.' }); return; }
    turn.taken = true; const g = game, notes = job.run && job.notes && canShoot(g); let ok = false;
    try { await make(game, notes ? { ...job, run: false } : job, notes ? (e) => { if (e.type === 'done') ok = e.ok; say(e); } : say, (m, f) => handlers.readInstance(m, f) as Promise<MapFile | null>); } finally { turn.taken = false; }
    if (ok) void playNow(job.tools?.game ? { ...g, exe: job.tools.game } : g, job.map, path.basename(job.map).replace(/\.vmf$/i, '') + (job.part ? '_part' : job.here ? '_here' : ''), splitArgs(job.more?.game ?? PLAY));
  },
  stopCompile,
  playtest: async (map: string) => { if (!game || !canShoot(game)) throw new Error('This works with Portal 2 only.'); void playNow(game, map, path.basename(map).replace(/\.vmf$/i, ''), splitArgs(PLAY)); },
  walkOf: async (map: string) => walkOf(playDir(), key(map.toLowerCase())),
  notePicture: async (id: string) => notePicture(playDir(), id),
  compiledMap: async (map: string) => (game && canPublish(game) ? compiledOf(game, map) : null),
  workshopItems: async () => { if (!game) throw new Error('Choose a game first.'); return workshopItems(game); },
  publishMap: async (map: string, job: PublishJob) => { if (!game) throw new Error('Choose a game first.'); return publish(game, map, job, (e) => win?.webContents.send('publish', e)); },
  stopPublish: async () => stopPublish(),
  workshopPage: async (id: string | null) => { if (id === null) await shell.openExternal('https://steamcommunity.com/sharedfiles/workshoplegalagreement'); else if (/^\d+$/.test(id)) await shell.openExternal(`steam://url/CommunityFilePage/${id}`); },
  openProject,
  makeProject: async (parent: string, name: string, text: string, from: string | null) => {
    if (!game || !content) throw new Error('Choose a game first.');
    const c = content, own = shippedIn(game.dir), used = await usedBy(text, (p) => { const f = c.loose(p); return f && own?.(f) ? null : f; }, (f) => handlers.readInstance(from, f) as Promise<MapFile | null>);
    return { ...await makeProject({ parent, name, text, game, used: [...used.files, ...used.maps] }), unsure: !own };
  },
  addMap: async (name: string, text: string, from: string | null) => {
    const p = mine(); if (!from || !game || !content) return addMap(p, { name, text });
    // The project's own files count as loose too, so its copies are the ones found and left alone.
    const c = content, own = shippedIn(game.dir), used = await usedBy(text, (f) => { const at = c.loose(f); return at && own?.(at) ? null : at; }, (f) => handlers.readInstance(from, f) as Promise<MapFile | null>);
    return { ...await addMap(p, { name, text, used: [...used.files, ...used.maps] }), unsure: !own };
  },
  pickProgram: async (start?: string) => (await dialog.showOpenDialog(win!, { filters: [{ name: 'Programs', extensions: ['exe'] }], defaultPath: start || game?.bin, properties: ['openFile'] })).filePaths[0] ?? null,
  pickFolder: async (start: string) => (await dialog.showOpenDialog(win!, { defaultPath: start, properties: ['openDirectory', 'createDirectory'] })).filePaths[0] ?? null,
  readProject: (f: string) => fs.readFile(inside(mine().root, f), 'utf8'),
  writeProject: async (f: string, text: string) => { const to = inside(mine().root, f); await fs.mkdir(path.dirname(to), { recursive: true }); await writeSafe(to, text); },
  startFiles: () => { const l = waiting ?? []; waiting = null; return l; },
  readScript: (f: string) => readScript(f, { loose: (p) => content?.loose(p) ?? null, read: async (p) => await content?.read(p) ?? null, shipped: game ? shippedIn(game.dir) : null, root: game?.root ?? null }),
  writeScript: async (f: string, text: string) => writeSafe(f, scriptBytes(f, text)),
  opensWith: () => opensWith(),
  setOpensWith: async (on: boolean) => {
    if (on) await openWithMallet([process.execPath, ...(app.isPackaged ? [] : [app.getAppPath()])].map((x) => `"${x}"`).join(' '), path.join(__dirname, 'icon.ico')); else await openWithBefore();
    const now = await opensWith(); if (on && now === 'picked') await shell.openExternal('ms-settings:defaultapps?registeredAppUser=Mallet'); return now;
  },
  dropProject: (f: string) => shell.trashItem(inside(mine().root, f)),
  prefabs: async () => [...await Promise.all((await prefabFiles()).map(async (f) => { const name = f.slice(0, -4); return { name, picture: await pngOf(prefab(name, '.png')) }; })), ...await Promise.all(stockHere().map(async (x) => ({ name: x.name, picture: await pngOf(stockPicture(x)) })))],
  matTypes: (names: string[]) => (content ? materialTypes(content, names) : {}),
  readPrefab: (name: string) => { const x = stockOf(name); return x ? stockText(x) : fs.readFile(prefab(name, '.vmf'), 'utf8'); },
  savePrefab: async (name: string, text: string | null, picture: string | null, fresh?: boolean) => {
    const x = stockOf(name); if (x) { if (picture !== null) { await fs.mkdir(path.dirname(stockPicture(x)), { recursive: true }); await writeSafe(stockPicture(x), Buffer.from(picture.replace(/^data:image\/png;base64,/, ''), 'base64')); } return; }
    await fs.mkdir(path.dirname(prefab(name, '.vmf')), { recursive: true });
    if (text !== null) { if (fresh) await fs.writeFile(prefab(name, '.vmf'), text, { flag: 'wx' }); else await writeSafe(prefab(name, '.vmf'), text); await fs.rm(prefab(name, '.png'), { force: true }); }
    if (picture !== null) await writeSafe(prefab(name, '.png'), Buffer.from(picture.replace(/^data:image\/png;base64,/, ''), 'base64'));
  },
  dropPrefab: async (name: string) => { await shell.trashItem(prefab(name, '.vmf')); await fs.rm(prefab(name, '.png'), { force: true }); await emptied(name); },
  movePrefab: async (from: string, to: string) => {
    const a = prefab(from, '.vmf'), b = prefab(to, '.vmf'); if (a.toLowerCase() !== b.toLowerCase() && existsSync(b)) throw new Error('A prefab with this name exists there.');
    await fs.mkdir(path.dirname(b), { recursive: true }); await fs.rename(a, b); await fs.rm(prefab(to, '.png'), { force: true }).catch(() => {}); await fs.rename(prefab(from, '.png'), prefab(to, '.png')).catch(() => {}); await emptied(from);
  },
  asset: async (f: string): Promise<Asset | null> => {
    if (!content || !game) throw new Error('Choose a game first.'); let p = f.replace(/\\/g, '/');
    if (path.isAbsolute(f)) { const m = /\/((?:materials|models|sound|particles|scripts|resource)\/.+)$/i.exec(p), k = m?.[1].toLowerCase(), at = k && content.loose(k); if (!k || !at || path.resolve(at).toLowerCase() !== path.resolve(f).toLowerCase()) throw new Error('This file is outside of the game and the open project. Add it to a project first.'); p = k; }
    p = p.toLowerCase(); const data = await content.read(p) ?? await fromPackages(p); if (!data) return null; const at = content.loose(p), home = project && at ? path.relative(project.root, at) : null, own = shippedIn(game.dir), here = home !== null && !home.startsWith('..') && !path.isAbsolute(home);
    return { path: here ? home.replace(/\\/g, '/') : p, data, file: at, project: here, locked: !at || packed.get(p) === at || (!here && (own ? own(at) : true)) };
  },
  writeAsset: async (f: string, body: string | Uint8Array, fresh?: boolean) => {
    if (!content || !game) throw new Error('Choose a game first.'); const p = f.toLowerCase().replace(/\\/g, '/'), c = content, own = shippedIn(game.dir);
    if (!/^(materials\/[^:*?"<>|]+\.(vmt|vtf)|sound\/[^:*?"<>|]+\.wav|particles\/[^:*?"<>|]+\.pcf|scripts\/[^:*?"<>|]+\.txt|resource\/[^:*?"<>|]+\.(txt|res|dat))$/.test(p) || p.split('/').some((x) => !x || /^\.+$/.test(x))) throw new Error('That name cannot be used for a file.');
    const at = packed.get(p) === c.loose(p) ? null : c.loose(p), to = at && !fresh ? at : path.join(project?.root ?? game.dir, p);
    if (!project || !to.toLowerCase().startsWith(project.root.toLowerCase() + path.sep)) { if (existsSync(to) && (own ? own(to) : !written.has(to.toLowerCase()))) throw new Error('That file came with the game, so it stays as it is.'); written.add(to.toLowerCase()); }
    if (fresh && (existsSync(to) || c.has(p))) throw new Error('A file with that name exists already.');
    await fs.mkdir(path.dirname(to), { recursive: true }); await writeSafe(to, typeof body === 'string' ? body : Buffer.from(body));
    if (project && to.toLowerCase().startsWith(project.root.toLowerCase() + path.sep)) win?.webContents.send('project', await projectFiles()); else { c.put(to.slice(0, -p.length - 1), [p]); win?.webContents.send('game-files', [{ path: p, there: true }]); }
  },
  openPackage, closePackage,
  /** Puts files of a package in the project, or in a new folder in a place the user picks. */
  unpack: async (f: string, files: string[], mineToo: boolean) => {
    if (mineToo) { const p = mine(), ok = files.filter((x) => KINDS.includes(x.split('/')[0])), r = await unpack(f, ok, p.root); if (p === project) win?.webContents.send('project', await projectFiles()); return { dir: p.root, made: r.made.length, left: files.length - r.made.length }; }
    const dir = (await dialog.showOpenDialog(win!, { title: 'Choose where to put the files', buttonLabel: 'Save here', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] })).filePaths[0]; if (!dir) return null;
    const base = path.join(dir, path.basename(f).replace(/(_dir)?\.vpk$/i, '')); let to = base; for (let i = 2; existsSync(to); i++) to = `${base}_${i}`; await fs.mkdir(to); const r = await unpack(f, files, to); return { dir: to, made: r.made.length, left: r.left.length };
  },
  makePackage: async () => {
    const p = mine(), r = await dialog.showSaveDialog(win!, { filters: [{ name: 'Package', extensions: ['vpk'] }], defaultPath: path.join(app.getPath('documents'), p.name + '.vpk') }); if (!r.filePath) return null;
    const l = (await filesOf(p.root, KINDS)).filter((f) => !/\.(tmp|bak)$/i.test(f.path)); await writeSafe(r.filePath, Buffer.from(await makePackage(l.map((f) => ({ path: f.path, file: path.join(p.root, f.path) }))))); return r.filePath;
  },
  buildModel: async (f: string) => {
    if (!game || !content) throw new Error('Choose a game first.'); if (!path.isAbsolute(f) || !/\.qc$/i.test(f) || !existsSync(f)) throw new Error('Not a model script.');
    const p = project, c = content, to = p?.root ?? game.dir, own = shippedIn(game.dir), r = await buildModel(game, f, to, (x) => !p && existsSync(x) && (own ? own(x) : !written.has(x.toLowerCase()))); for (const x of r.files) written.add(path.join(to, x).toLowerCase());
    if (c === content && r.files.length) { if (p && p === project) win?.webContents.send('project', await projectFiles()); else c.put(to, r.files); win?.webContents.send('game-files', r.files.map((path) => ({ path, there: true }))); } return r;
  },
  pickSound: async () => (await dialog.showOpenDialog(win!, { filters: [{ name: 'Sounds', extensions: SOUNDS }], properties: ['openFile'] })).filePaths[0] ?? null,
  readSound: async (f: string) => { if (!SOUNDS.includes(path.extname(f).slice(1).toLowerCase())) return null; const s = await fs.stat(f).catch(() => null); if (s && s.size > 256 * 1024 * 1024) throw new Error('This file is too large.'); return fs.readFile(f).catch(() => null); },
  savePng: async (name: string, data: Uint8Array) => { const r = await dialog.showSaveDialog(win!, { filters: [{ name: 'Picture', extensions: ['png'] }], defaultPath: path.join(app.getPath('pictures'), path.basename(name)) }); if (!r.filePath) return null; await fs.writeFile(r.filePath, Buffer.from(data)); return r.filePath; },
  addTexture: (name: string, rgba: Uint8Array, w: number, h: number) => addTexture(mine(), name, rgba, w, h),
  addFiles: async (list: string[]) => {
    const p = mine(), left: string[] = [];
    for (const f of list) {
      const kind = FOLDER[path.extname(f).slice(1).toLowerCase()], home = /^(closecaption|subtitles)_/i.test(path.basename(f)) ? 'resource' : kind && /^(materials|models|sound)$/.test(kind) ? `${kind}/${p.name}` : kind, to = home && path.join(p.root, home, path.basename(f).toLowerCase());
      if (!to || existsSync(to)) { left.push(path.basename(f)); continue; }
      await fs.mkdir(path.dirname(to), { recursive: true });
      // Something may have put a file there since the check.
      try { await fs.copyFile(f, to, fs.constants.COPYFILE_EXCL); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; left.push(path.basename(f)); }
    }
    return left;
  },
  projectUsed: async (text: string) => {
    const u = await usesOf(mine(), text, (m, f) => handlers.readInstance(m, f) as Promise<MapFile | null>); return [...new Set([...u.here, ...u.others])];
  },
  exportProject: async () => {
    const p = mine(), r = await dialog.showSaveDialog(win!, { filters: [{ name: 'Mallet project', extensions: ['mallet'] }, { name: 'Zip', extensions: ['zip'] }], defaultPath: path.join(app.getPath('documents'), p.name + '.mallet') });
    if (!r.filePath) return null;
    await writeSafe(r.filePath, await bundle(p.root, p.name)); return r.filePath;
  },
  importProject: async (f?: string) => {
    if (!game) throw new Error('Choose a game first.');
    const from = f ?? (await dialog.showOpenDialog(win!, { filters: [{ name: 'Mallet projects', extensions: ['mallet', 'zip'] }], properties: ['openFile'] })).filePaths[0]; if (!from) return null; if (!isBundle(from)) throw new Error('This is not a Mallet project file.');
    await fs.mkdir(game.mapDir, { recursive: true }); return unbundle(await fs.readFile(from), game.mapDir);
  },
  copy: (t: string) => clipboard.writeText(t),
  paste: () => clipboard.readText(),
  reveal: (p: string) => shell.showItemInFolder(p),
};
const prefabDir = () => path.join(data(), 'prefabs'), prefab = (name: string, ext: string) => { const p = name.split('/'); if (p.length > 2 || p.some((x) => !x || /[\\/:*?"<>|]|^\.|\.$/.test(x))) throw new Error('That name cannot be used for a file.'); return path.join(prefabDir(), ...p) + ext; };
const pngOf = async (f: string) => { const b = await fs.readFile(f).catch(() => null); return b && 'data:image/png;base64,' + b.toString('base64'); };
/** Ready-made pieces that came with the open game's own tools. */
const stockHere = () => (game && /[\\/]portal2$/i.test(game.dir) ? STOCK.filter((x) => existsSync(path.join(game!.root, 'sdk_content', 'maps', x.file))) : []);
const stockPicture = (x: Stock) => path.join(data(), 'stock', x.file.replace(/^instances\//, '').replace(/\//g, '-').replace(/vmf$/, 'png'));
/** Prefabs lie in the prefab folder or one folder deeper, and are called "folder/name" there. */
const prefabFiles = async () => { const l = await fs.readdir(prefabDir(), { withFileTypes: true }).catch(() => []), deep = await Promise.all(l.filter((f) => f.isDirectory()).map(async (d) => (await fs.readdir(path.join(prefabDir(), d.name)).catch(() => [] as string[])).map((f) => `${d.name}/${f}`))); return [...l.filter((f) => f.isFile()).map((f) => f.name), ...deep.flat()].filter((f) => /\.vmf$/i.test(f)); };
/** A folder goes away with the last thing in it. */
const emptied = async (name: string) => { if (name.includes('/')) await fs.rmdir(path.dirname(prefab(name, '.vmf'))).catch(() => {}); };
const key = (id: string) => createHash('sha1').update(id).digest('hex').slice(0, 16);

const playDir = () => path.join(app.getPath('userData'), 'playtests');
const playNow = (g: Game, map: string, name: string, args: string[]) => playtest(g, playDir(), key(map.toLowerCase()), map, name, (e) => { if (win && !win.isDestroyed()) win.webContents.send('playtest', e); }, { args });
/** Files from outside that came before the window could open them, or null once it can. */
let waiting: string[] | null = [];
const openFile = (f?: string) => { if (!f) return; const p = path.resolve(f); if (waiting) waiting.push(p); else win?.webContents.send('open-file', p); };
const fileArgs = (argv: string[]) => argv.slice(1).filter((a) => (isMap(a) || /\.(bsp|mallet|nut)$/i.test(a)) && existsSync(a));
function bars(dark: boolean) { return { color: dark ? '#1b1c1f' : '#f4f4f5', symbolColor: dark ? '#c9cbd1' : '#3a3c42', height: Math.round(40 * zoom) }; }

/** The Properties window. The page draws into it directly; here it only gets its frame and place on screen. */
/** The smaller windows. The page opens them and draws in them; this side gives them a frame and a place. */
interface Pane { file: string; title: string; min: [number, number]; first(m: Electron.Rectangle): Electron.Rectangle; win: BrowserWindow | null; open: boolean }
const panes: Record<string, Pane> = {
  props: { file: 'properties-window.json', title: 'Properties', min: [360, 280], first: (m) => ({ x: Math.max(m.x + 80, m.x + m.width - 360 - 520), y: m.y + 104, width: 500, height: Math.min(720, m.height - 160) }), win: null, open: false },
  graph: { file: 'graph-window.json', title: 'Connections', min: [560, 360], first: (m) => ({ x: m.x + 96, y: m.y + 120, width: Math.min(1000, m.width - 160), height: Math.min(680, m.height - 180) }), win: null, open: false },
};
const alive = (p: Pane) => (p.win && !p.win.isDestroyed() ? p.win : null);
function showPane(name: string, open: boolean, focus: boolean) {
  const p = panes[name]; if (!p) return;
  p.open = open;
  const w = alive(p);
  if (!w || !win?.isVisible()) return;
  if (!open) { const had = w.isFocused(); w.hide(); if (had) win.focus(); } else if (focus) { w.show(); w.focus(); } else if (!w.isVisible()) w.showInactive();
}
/** How big text and buttons are, the same in every window. */
let zoom = 1, dark = nativeTheme.shouldUseDarkColors;
function setZoom(k: number) { if (!(k >= 0.5 && k <= 3)) return; zoom = k; win?.webContents.setZoomFactor(k); for (const p of Object.values(panes)) alive(p)?.webContents.setZoomFactor(k); win?.setTitleBarOverlay(bars(dark)); }
function paneWindows(w: BrowserWindow) {
  const want: Record<string, Electron.Rectangle> = {}, nameOf = (frame: string) => Object.keys(panes).find((k) => frame.startsWith(k));
  w.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const name = nameOf(frameName);
    if (url !== 'about:blank' || !name) return { action: 'deny' };
    const p = panes[name];
    let at: Electron.Rectangle | null = null;
    try { at = JSON.parse(readFileSync(path.join(data(), p.file), 'utf8')); } catch { /* first run */ }
    // A saved place is only good while its screen is still plugged in.
    if (!at || !screen.getAllDisplays().some(({ workArea: a }) => at!.x + at!.width > a.x + 80 && at!.x < a.x + a.width - 80 && at!.y >= a.y - 8 && at!.y < a.y + a.height - 60)) at = p.first(w.getBounds());
    want[name] = at;
    return { action: 'allow', overrideBrowserWindowOptions: { ...at, parent: w, show: false, frame: false, minWidth: p.min[0], minHeight: p.min[1], minimizable: false, maximizable: false, fullscreenable: false, title: p.title, icon: path.join(__dirname, 'icon.ico'), backgroundColor: nativeTheme.shouldUseDarkColors ? '#212226' : '#ffffff' } };
  });
  w.webContents.on('did-create-window', (c, { frameName }) => {
    const name = nameOf(frameName)!, p = panes[name];
    alive(p)?.destroy();
    p.win = c; c.webContents.setZoomFactor(zoom);
    c.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    c.webContents.on('will-navigate', (e) => e.preventDefault());
    // Screens scaled to 125% or 150% round sizes up, so a size read back is only saved after a real resize. Otherwise the window would grow at every start.
    let size = want[name] ?? c.getBounds(), read = c.getBounds();
    const place = () => {
      const b = c.getBounds();
      if (Math.abs(b.width - read.width) > 3 || Math.abs(b.height - read.height) > 3) { size = b; read = b; }
      return { x: b.x, y: b.y, width: size.width, height: size.height };
    };
    let t: NodeJS.Timeout;
    const keep = () => { clearTimeout(t); t = setTimeout(() => { if (!c.isDestroyed()) void writeSafe(path.join(data(), p.file), JSON.stringify(place())).catch(() => {}); }, 400); };
    c.on('move', keep); c.on('resize', keep);
    c.on('close', (e) => { if (!closing) { e.preventDefault(); w.webContents.send('pane-closed', name); } });
    showPane(name, p.open, name !== 'props');
  });
  w.on('show', () => { for (const [k, p] of Object.entries(panes)) showPane(k, p.open, false); });
}

function create() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 600, show: false, title: 'Mallet', icon: path.join(__dirname, 'icon.ico'), backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1c1f' : '#f4f4f5',
    titleBarStyle: 'hidden', titleBarOverlay: bars(nativeTheme.shouldUseDarkColors),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => { if (!process.env.MALLET_TEST) win?.maximize(); win?.show(); });
  win.on('close', (e) => { if (!closing) { e.preventDefault(); win?.webContents.send('close'); } });
  paneWindows(win);
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // If the window's process dies, the autosave brings the work back.
  win.webContents.on('render-process-gone', () => { waiting = []; for (const p of Object.values(panes)) { alive(p)?.destroy(); p.win = null; p.open = false; } win?.reload(); });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}
if (!process.env.MALLET_TEST && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => { win?.show(); fileArgs(argv).forEach((f) => openFile(f)); });
  fileArgs(process.argv).forEach((f) => openFile(f));
  app.setAppUserModelId('Mallet'); // so the taskbar shows Mallet's icon, not Electron's
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    for (const [k, f] of Object.entries(handlers)) ipcMain.handle(k, (_e, ...a) => f(...a));
    ipcMain.on('title', (_e, t: string) => win?.setTitle(t));
    ipcMain.on('theme', (_e, d: boolean) => { dark = d; win?.setTitleBarOverlay(bars(d)); });
    ipcMain.on('zoom', (_e, k: number) => setZoom(k));
    ipcMain.on('pane', (_e, name: string, open: boolean, focus: boolean) => showPane(name, open, focus));
    ipcMain.on('close-now', () => { closing = true; stopCompile(); win?.close(); });
    const mcp = startMcp(ipcMain, { win: () => win, data: data(), game: () => game, instance: (m, f) => handlers.readInstance(m, f) as Promise<MapFile | null> }); app.on('will-quit', () => { mcp.stop(); stopPublish(); updates.stop(); });
    const updates = startUpdates(ipcMain, { win: () => win, close: () => { closing = true; stopCompile(); win?.close(); }, wanted: () => { try { return JSON.parse(readFileSync(settingsFile(), 'utf8')).prefs?.updates !== false; } catch { return true; } } });
    startFiles(ipcMain, { game: () => game, project: () => project });
    create(); win!.on('session-end', () => updates.ending());
  });
  app.on('window-all-closed', () => app.quit());
}
