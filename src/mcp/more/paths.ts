import { Doc } from '../../core/doc';
import type { Editor, Sheet } from '../../view/editor';
import type { Claude } from '../host';
import { near, wait } from '../host';
import { Say } from '../say';
import { fileView, openView, type View } from './inside';

// Which files on the disk an AI may read, and how to say where they are.

export const plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
/** A path written one way, with its .. worked out. Null for one that is not a full path to a place on a drive or share. */
export function whole(p: string): string | null {
  const s = p.trim().replace(/\//g, '\\'), m = /^([a-z]:)\\|^(\\\\[^\\?.]+\\[^\\]+)(?:\\|$)/i.exec(s); if (!m || /[\0\r\n"<>|?*]/.test(s) || s.slice(2).includes(':')) return null;
  const root = m[1] ?? m[2], out: string[] = []; for (const x of s.slice(root.length).split('\\')) { if (!x || x === '.') continue; if (x === '..') { if (!out.pop()) return null; } else out.push(x); }
  return root + '\\' + out.join('\\');
}
export const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, ''), nameIn = (p: string) => p.split(/[\\/]/).pop()!;
export const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase();
/** The path of `p` as seen from a folder, with forward slashes, or null when it is not in there. */
export const under = (dir: string, p: string) => { const a = whole(dir), b = whole(p); return a && b && b.toLowerCase().startsWith(a.toLowerCase().replace(/\\$/, '') + '\\') ? b.slice(a.replace(/\\$/, '').length + 1).replace(/\\/g, '/') : null; };
/** Folders an AI may read from without asking: where the open maps are, the project, and the game's own. A map opened by a yes to that one file does not open its folder. */
export function homes(ed: Editor): string[] { const g = ed.game; return [...ed.sheets.flatMap((s) => (s.path && !agreed.has(s.path.toLowerCase()) ? [dirOf(s.path)] : [])), ed.project.info?.root, g?.mapDir, g?.dir, g?.root].filter((x): x is string => !!x && !/^[a-z]:\\?$/i.test(x)); }
/** Files the user has agreed to this time Mallet is open, with the apps they agreed for. */
const agreed = new Map<string, Set<string>>();
/** The user's yes to one path, remembered until Mallet closes. */
export const allow = (p: string, who: string) => { const k = p.toLowerCase(); (agreed.get(k) ?? agreed.set(k, new Set()).get(k)!).add(who); };
/** Without `who`, a yes for any app counts. */
export const free = (ed: Editor, p: string, who?: string) => (who === undefined ? agreed.has(p.toLowerCase()) : !!agreed.get(p.toLowerCase())?.has(who)) || homes(ed).some((h) => under(h, p) !== null) || ed.sheets.some((s) => same(s.path, p));
/** Reads something, asking the user first when it is outside the folders of the map, the project and the game. */
export async function reading<T>(c: Claude, path: string, what: string, act: () => Promise<T>): Promise<T | { waiting: true }> {
  const key = `read ${what} ${path.toLowerCase()}`, who = c.who; if (free(c.ed, path, who) && c.wish?.key !== key) return act();
  return await c.permit(key, { title: `Let ${c.who} read a file?`, text: [path, `${c.who} wants to ${what}. It is outside the folders of your map, project and game.`], yes: 'Let it' }, () => { allow(path, who); return act(); }) as T | { waiting: true };
}
const instAt = new Map<string, { path: string | null | undefined; at: number }>();
/** Whether an AI may look into the file an instance uses, which can point anywhere on the disk. Undefined until the file is found. */
export function mayLook(ed: Editor, map: string | null, file: string): boolean | undefined {
  const f = file.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase(); if (/^instances\//.test(f) && !f.split('/').includes('..')) return true;
  const k = `${(map ?? '').toLowerCase()}|${f}`; let r = instAt.get(k); const ok = !!r?.path && free(ed, r.path);
  if (!r || r.path !== undefined && !ok && performance.now() - r.at > 3000) { const now = r = { path: undefined as string | null | undefined, at: 0 }; instAt.set(k, now); const end = (p: string | null) => { now.path = p; now.at = performance.now(); }; void window.api.readInstance(map, file).then((x) => end(x && (whole(x.path) ?? x.path)), () => end(null)); }
  return r.path === undefined ? undefined : ok;
}
/** The same, once it is known. */
export async function maySoon(ed: Editor, map: string | null, file: string) { let ok = mayLook(ed, map, file); for (let i = 0; ok === undefined && i < 200; i++) { await wait(25); ok = mayLook(ed, map, file); } return !!ok; }
/** True for an instance file that is there, but where an AI may not look yet. */
export const shutOut = (ed: Editor, map: string | null, file: string) => { const p = instAt.get(`${(map ?? '').toLowerCase()}|${file.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()}`)?.path; return !!p && !free(ed, p); };
/** Finds an open tab by its number or its file. */
export function tabOf(ed: Editor, t: unknown): Sheet | null {
  if (typeof t === 'number' || /^\d+$/.test(String(t).trim())) { const s = ed.sheets[Number(t) - 1]; if (!s) throw new Say(`There is no tab ${t}. ${ed.sheets.length === 1 ? 'One map is open.' : `Tabs 1 to ${ed.sheets.length} are open.`}`); return s; }
  const s = String(t).trim(), full = whole(s); if (full) return ed.sheets.find((x) => same(x.path, full)) ?? null;
  const l = ed.sheets.filter((x) => x.path && nameIn(x.path).replace(/\.vm[fx]$/i, '').toLowerCase() === nameIn(s).replace(/\.vm[fx]$/i, '').toLowerCase() && (!/[\\/]/.test(s) || x.path.replace(/\\/g, '/').toLowerCase().endsWith('/' + s.replace(/\\/g, '/').toLowerCase())));
  if (l.length > 1) throw new Say(`${l.length} open maps are called ${s}. Give the tab number from map_info.`); return l[0] ?? null;
}
/** The full path of a map file, from a full path or one as seen from the map's folder, the project or the game's maps. */
export async function findMap(ed: Editor, file: string): Promise<string> {
  const f = file.trim(), ext = /\.vm[fx]$/i.test(f) ? f : f + '.vmf', full = whole(ext); if (full) return full;
  if (/^[\\/]|^[a-z]:/i.test(f) || f.split(/[\\/]/).includes('..')) throw new Say('Give a full path, or one inside the folder of the open map, without "..".');
  const l = await window.api.mcpMaps(ed.path), k = ext.replace(/\\/g, '/').toLowerCase();
  const hit = l.find((x) => x.file.toLowerCase() === k) ?? l.find((x) => x.path.replace(/\\/g, '/').toLowerCase().endsWith('/' + k)); if (hit) return hit.path;
  throw new Say(`No map file "${file}" was found near the open map, in the project or in the game's maps.${near(nameIn(ext), l.map((x) => x.file), nameIn)} files with action list and kind map shows them.`);
}
/** Another map to look into: an open tab, or a file read without opening it. */
export async function askedView(c: Claude, map: unknown): Promise<View | { waiting: true }> {
  const ed = c.ed, t = tabOf(ed, map); if (t) return t === ed.sheet ? openView(ed) : fileView(ed, t.path ?? '', t.doc);
  const path = await findMap(ed, String(map)), r = await reading(c, path, 'look into this map', async () => { try { return fileView(ed, path, Doc.load((await window.api.readMap(path)).text)); } catch (e) { throw new Say(`${path} could not be read: ${/ENOENT/.test(String(e)) ? 'there is no such file.' : plain(e)}`); } });
  return r;
}
