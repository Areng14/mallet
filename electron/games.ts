import { existsSync, promises as fs, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { block, get, type KV, parseKV } from '../src/core/kv';
import type { Game } from '../src/api';

const exists = (p: string) => { try { return existsSync(p); } catch { return false; } };
const readKV = (p: string): KV[] | null => { try { return parseKV(readFileSync(p, 'latin1')); } catch { return null; } };

let libs: string[] | null = null;
export function steamLibraries(): string[] {
  if (libs) return libs;
  const roots = new Set<string>();
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true });
    const m = /SteamPath\s+REG_SZ\s+(.+)/.exec(out);
    if (m) roots.add(path.resolve(m[1].trim()));
  } catch { /* Steam is not installed */ }
  roots.add('C:\\Program Files (x86)\\Steam');
  const all = new Map<string, string>();
  for (const r of roots) {
    if (exists(r)) all.set(r.toLowerCase(), r);
    const kv = readKV(path.join(r, 'steamapps', 'libraryfolders.vdf'));
    for (const l of kv?.[0]?.kids ?? []) { const p = get(l.kids, 'path'); if (p) { const q = path.resolve(p.replace(/\\\\/g, '\\')); if (exists(q)) all.set(q.toLowerCase(), q); } }
  }
  return libs = [...all.values()];
}

/** Every installed game that has both a gameinfo.txt and the map compilers. */
export async function findGames(): Promise<Game[]> {
  const out: Game[] = [];
  await Promise.all(steamLibraries().map(async (lib) => {
    const common = path.join(lib, 'steamapps', 'common');
    for (const app of await fs.readdir(common).catch(() => [])) {
      const root = path.join(common, app);
      const bin = ['bin/win64', 'bin/x64', 'bin'].map((b) => path.join(root, b)).find((b) => exists(path.join(b, 'vbsp.exe')));
      if (!bin) continue;
      for (const mod of await fs.readdir(root).catch(() => [])) { const g = gameAt(root, bin, path.join(root, mod)); if (g) out.push(g); }
    }
  }));
  // Two games that share a name are told apart by their folder, and the same game on two drives by the drive.
  for (const g of out) if (out.some((x) => x !== g && x.name === g.name && x.root === g.root)) g.name += ` (${path.basename(g.dir)})`;
  for (const [g, d] of out.filter((g) => out.some((x) => x !== g && x.name === g.name)).map((g) => [g, path.parse(g.root).root.slice(0, 2)] as const)) g.name = g.name.endsWith(')') ? `${g.name.slice(0, -1)}, ${d})` : `${g.name} (${d})`;
  out.push(...await findMods(out));
  const rank = (g: Game) => g.modOf ? 3 : /\\portal 2$/i.test(g.root) ? 0 : /community edition/i.test(g.root) ? 1 : 2;
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
/** Mods in Steam's sourcemods folder. Each runs on an installed game, whose map tools and entity list it uses. */
async function findMods(games: Game[]): Promise<Game[]> {
  const out: Game[] = [], roots = new Map<string, string | null>();
  for (const lib of steamLibraries()) {
    const all = path.join(lib, 'steamapps', 'sourcemods');
    for (const f of await fs.readdir(all).catch(() => [])) {
      const dir = path.join(all, f), info = readKV(path.join(dir, 'gameinfo.txt'))?.find((k) => k.key.toLowerCase() === 'gameinfo')?.kids, app = get(block(info, 'FileSystem'), 'SteamAppId');
      if (!info || !app) continue; if (!roots.has(app)) roots.set(app, appRoot(app));
      const root = roots.get(app), host = root && games.find((g) => g.root.toLowerCase() === root.toLowerCase()); if (!host) continue;
      const g = gameAt(host.root, host.bin, dir); if (!g) continue;
      // Many mods keep the name of the game they started from.
      const title = get(info, 'game')?.trim() || get(info, 'title')?.trim() || f, plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ''), app0 = path.basename(host.root);
      out.push({ ...g, fgd: g.fgd, name: [app0, host.name].some((n) => plain(n) === plain(title)) ? f : title, modOf: app0 });
    }
  }
  for (const [g, n] of out.filter((g) => out.some((x) => x !== g && x.name === g.name)).map((g) => [g, `${g.name} (${path.basename(g.dir)})`] as const)) g.name = n;
  return out;
}
function gameAt(root: string, bin: string, dir: string): Game | null {
  // DLC, update and tool folders carry a gameinfo of their own but are not games to map for.
  if (/_dlc\d+$|^(update|hammer|platform|sourcetest|hl2_complete)$/i.test(path.basename(dir))) return null;
  const file = path.join(dir, 'gameinfo.txt');
  if (!exists(file)) return null;
  const info = readKV(file)?.find((k) => k.key.toLowerCase() === 'gameinfo')?.kids;
  if (!info) return null;
  const mod = path.basename(dir).toLowerCase(), want = get(info, 'GameData');
  const names = [want, `${mod}.fgd`, 'portal2.fgd', 'portal.fgd', 'halflife2.fgd'].filter((x): x is string => !!x);
  const fgd = names.flatMap((n) => [path.join(dir, n), path.join(bin, n), path.join(root, 'bin', n)]).find(exists);
  if (!fgd) return null;
  const app = path.basename(root), title = get(info, 'game') ?? mod;
  const exe = [mod, app.replace(/\s/g, ''), 'hl2', 'portal2', 'strata'].flatMap((n) => [path.join(root, n + '.exe'), path.join(bin, n + '.exe')]).find(exists);
  return { id: file, name: nameFor(app, title, mod), root, bin, dir, fgd, exe: exe ?? null, mapDir: [path.join(root, 'sdk_content', 'maps'), path.join(dir, 'mapsrc'), path.join(dir, 'maps')].find(exists) ?? dir };
}

const HL2: Record<string, string> = { hl2: 'Half-Life 2', episodic: 'Half-Life 2: Episode One', ep2: 'Half-Life 2: Episode Two', lostcoast: 'Half-Life 2: Lost Coast', hl1: 'Half-Life: Source' };
function nameFor(app: string, title: string, mod: string): string {
  if (HL2[mod]) return app === 'Half-Life 2' ? HL2[mod] : `${HL2[mod]} (${app})`;
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ''), a = flat(app), t = flat(title);
  if (/community/i.test(app) || t.includes(a) || a.includes(t) && mod !== 'portal' && mod !== 'portal2') return t.includes(a) && t !== a ? title : app;
  return title === title.toUpperCase() ? `${app} (${mod})` : a === mod ? app : `${title} (${app})`;
}

export interface Mount { kind: 'dir' | 'vpk'; path: string }
export function mountsOf(g: Game): Mount[] {
  const out: Mount[] = [], seen = new Set<string>();
  const put = (kind: Mount['kind'], p: string) => { const k = path.resolve(p).toLowerCase(); if (!seen.has(k) && exists(p)) { seen.add(k); out.push({ kind, path: path.resolve(p) }); } };
  const folder = (p: string) => {
    put('dir', p);
    if (exists(p)) for (const f of readdirSync(p)) if (/_dir\.vpk$/i.test(f) && !/sound_vo/i.test(f)) put('vpk', path.join(p, f));
  };
  const info = readKV(g.id)?.find((k) => k.key.toLowerCase() === 'gameinfo')?.kids;
  // Newer DLC folders sit on top of the base game and are not listed in gameinfo.
  const dlc = () => { const base = path.basename(g.dir); const l = readdirSync(g.root).filter((f) => f.toLowerCase().startsWith(base.toLowerCase() + '_dlc')).sort().reverse(); l.forEach((f) => folder(path.join(g.root, f))); if (l.length) folder(path.join(g.root, 'update')); };
  let first = true;
  for (const s of block(block(info, 'FileSystem'), 'SearchPaths') ?? []) {
    if (!s.value || !/game/i.test(s.key) || /gamebin/i.test(s.key)) continue;
    const p = path.resolve(g.root, s.value.replace(/\|gameinfo_path\|/i, g.dir + path.sep).replace(/\|all_source_engine_paths\|/i, g.root + path.sep));
    if (/[\\/]\*$/.test(p)) { const d = p.slice(0, -2); if (exists(d)) for (const f of readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) folder(path.join(d, f.name)); else if (/\.vpk$/i.test(f.name) && !/_\d{3}\.vpk$/i.test(f.name)) put('vpk', path.join(d, f.name)); } continue; }
    if (/\.vpk$/i.test(p)) { const q = [p.replace(/\.vpk$/i, '_dir.vpk'), p].find(exists); if (q) put('vpk', q); continue; }
    if (first && path.resolve(p) === path.resolve(g.dir)) { dlc(); first = false; }
    folder(p);
  }
  const addons = path.join(g.dir, 'addons');
  if (exists(addons)) for (const f of readdirSync(addons, { withFileTypes: true })) if (f.isDirectory()) folder(path.join(addons, f.name));
  for (const app of readKV(path.join(g.dir, 'cfg', 'mounts.kv'))?.find((k) => k.key.toLowerCase() === 'mounts')?.kids ?? []) {
    if (!app.kids || get(app.kids, 'enabled') === '0') continue;
    const root = appRoot(app.key);
    if (!root) continue;
    for (const m of app.kids) for (const e of m.kids ?? []) {
      const p = path.join(root, m.key, e.value ?? '');
      if (e.key.toLowerCase() === 'dir') folder(p);
      else if (e.key.toLowerCase() === 'vpk') { const q = [p + '.vpk', p + '_dir.vpk', p].find((x) => exists(x) && /\.vpk$/i.test(x)); if (q) put('vpk', q); }
    }
  }
  for (const h of ['hammer', 'platform', 'bin/hammerplusplus']) folder(path.join(g.root, h));
  return out;
}
function appRoot(id: string): string | null {
  for (const l of steamLibraries()) {
    const m = readKV(path.join(l, 'steamapps', `appmanifest_${id}.acf`)), d = get(m?.[0]?.kids, 'installdir');
    if (d) { const p = path.join(l, 'steamapps', 'common', d); if (exists(p)) return p; }
  }
  return null;
}
/** Where a map's instances may be, nearest first: beside it, in the folders above it, and where the game keeps maps. */
export function instanceDirs(g: Game | null, map: string | null): string[] {
  const l: string[] = []; if (map) for (let d = path.dirname(map), i = 0; i < 6; i++) { l.push(d); const up = path.dirname(d); if (up === d) break; d = up; }
  if (g) l.push(g.mapDir, path.join(g.root, 'sdk_content', 'maps'), path.join(g.dir, 'maps')); return l;
}
