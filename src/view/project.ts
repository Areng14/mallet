import type { OpenProject, PackageFile, Project, ProjectFile } from '../api';
import { type Letters, readText, textBytes } from '../core/textfile';
import type { Editor } from './editor';
import type { Entity } from '../core/model';
import { Doc } from '../core/doc';
import { readVMF } from '../core/vmf';
import type { Problem } from '../core/check';
import { check, checkCalls, mapInfo, type MapInfo, namesIn, NO_MAP, scriptKey } from '../script/check';

const PICTURE = /\.(png|jpe?g|webp|bmp|gif)$/i;
/** Said when copied files may include some that come with the game. */
export const UNSURE = " Steam's file list could not be read, so some of them may be the game's own.";
/** A file of a kind the game reads, by its path in the game. Most have a page of their own. */
export const isAsset = (p: string) => /^(materials\/.+\.(vmt|vtf)|models\/.+\.mdl|sound\/.+\.(wav|mp3)|particles\/.+\.pcf|(scripts|resource)\/.+\.(txt|res))$/i.test(p);
export const isPackage = (p: string) => /\.vpk$/i.test(p);
const isText = (p: string) => /\.(vmt|txt|res)$/i.test(p);
const plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
/** A script or other file open in a tab. */
export interface OpenFile { path: string; /** Null while it is read, and for files without text. */ text: string | null; /** Where to put the cursor. */ spot?: number; /** Goes up each time it is asked to go there. */ turn: number; unsaved: boolean; timer: number; /** It belongs to no project, so its path is its place on this computer. */ loose?: boolean; /** It came with the game, so it is only shown. */ locked?: boolean; /** How its letters are stored. */ as?: Letters; /** Which effect of the file to show. */ pick?: string; /** What a package holds. */ files?: PackageFile[] }
/** The folder of files that belongs to the open map, and the scripts being written in it. */
export class MapProject {
  info: Project | null = null; files: ProjectFile[] = []; maps: ProjectFile[] = [];
  /** The file in front of the map, if one is. */
  at: string | null = null; /** The files open in tabs. */ tabs = new Map<string, OpenFile>();
  /** Open scripts that belong to no project. They stay while other maps come and go. */ readonly loose = new Map<string, OpenFile>();
  private sets = new Map<string, Map<string, OpenFile>>();
  /** Scripts by path, for checking them against the map. */
  readonly scripts = new Map<string, { time: number; text: string }>();
  /** Files nothing in the map uses. */
  unused = new Set<string>();
  /** What scripts can use in the map as it is now. */
  map: MapInfo = NO_MAP; /** The same for all of the project's maps together, since they share scripts. */ all: MapInfo = NO_MAP;
  private others = new Map<string, { time: number; entities: Entity[] | null }>(); private shipped = new Map<string, string | null>(); private waiting = new Set<string>();
  /** What the file list is narrowed to. */
  query = '';
  private writing: Promise<void> = Promise.resolve(); private asked = 0;
  constructor(private ed: Editor) { window.addEventListener('focus', () => void this.relook()); window.api.onGameFiles((l) => { ed.lib.changed(l); if (l.some((f) => /\.pcf$/.test(f.path))) ed.particles.forget(); if (l.some((f) => /^(materials|models)\//.test(f.path))) ed.scene.forgetGame(); ed.check(); ed.redraw(); ed.notify(); }); window.api.onProject((l) => { void this.take(l).then(() => this.reread()); }); }

  async open(map: string | null) {
    await this.flush(); const was = this.info?.root;
    const o: OpenProject | null = await window.api.openProject(map).catch(() => null);
    this.info = o?.project ?? null; this.at = null; this.maps = []; const root = this.info?.root;
    if (root !== was || !root) { this.scripts.clear(); this.unused.clear(); this.others.clear(); this.tabs = (root && this.sets.get(root)) || new Map(); if (root) this.sets.set(root, this.tabs); }
    await this.take(o?.files ?? [], true); this.reread();
  }
  /** The files open in tabs for a project, also while another one is in front. */
  filesIn(root: string | null) { return root ? [...this.sets.get(root)?.keys() ?? []] : []; }
  forget(root: string) { this.sets.delete(root); }
  /** Goes back to the map. */
  leave() { if (!this.ed.away) return; this.ed.prefsTab.front = false; this.at = null; this.ed.notify(); }
  closeFile(root: string, path: string) {
    if (root === this.info?.root) { void this.flush(); if (this.at === path) this.at = null; } this.sets.get(root)?.delete(path); this.ed.notify();
  }
  /** An open file, in the project or not. */
  tab(path: string | null) { return path === null ? undefined : this.tabs.get(path) ?? this.loose.get(path); }
  closeTab(path: string) {
    if (this.loose.has(path)) { void this.flush(); if (this.at === path) this.at = null; this.loose.delete(path); if (isPackage(path)) void window.api.closePackage(path); this.ed.notify(); } else if (this.info) this.closeFile(this.info.root, path);
  }
  /** Opens a script in a tab, by its name in the map or its place on this computer. */
  async openScript(name: string, spot?: number) {
    const disk = /^([a-z]:[\\/]|\\\\)/i.test(name), k = scriptKey(name), root = this.info && this.info.root.toLowerCase() + '\\';
    const own = !disk ? this.files.find((f) => /\.nut$/i.test(f.path) && scriptKey(f.path) === k)?.path : root && name.replace(/\//g, '\\').toLowerCase().startsWith(root) ? this.files.find((f) => this.placeOf(f.path).toLowerCase() === name.replace(/\//g, '\\').toLowerCase())?.path : undefined; if (own) return this.show(own, spot);
    let s; try { s = await window.api.readScript(disk ? name : k); } catch (e) { this.ed.say(`${name.split(/[\\/]/).pop()} was not opened: ${plain(e)}`, true); return; }
    if (!s) { this.ed.say(`There is no script named ${k}.nut.`, true, this.info ? { name: 'Make it', run: () => void this.newScript(k) } : undefined); return; }
    const same = [...this.loose.keys()].find((p) => p.toLowerCase() === s.path.toLowerCase()), f = same === undefined ? { path: s.path, text: s.text, turn: 0, unsaved: false, timer: 0, loose: true, locked: s.locked } as OpenFile : this.loose.get(same)!;
    if (!f.unsaved) { f.text = s.text; f.locked = s.locked; } this.loose.set(f.path, f); f.spot = spot; f.turn++; this.at = f.path; this.ed.prefsTab.front = false; this.ed.notify();
  }
  /** Opens a package in a tab. Its files can be looked at while it is open. */
  async openPackage(file: string) {
    let r; try { r = await window.api.openPackage(file); } catch (e) { this.ed.say(`${file.split(/[\\/]/).pop()} was not opened: ${plain(e)}`, true); return; }
    const same = [...this.loose.keys()].find((p) => p.toLowerCase() === r.path.toLowerCase()), f = same === undefined ? { path: r.path, text: null, turn: 0, unsaved: false, timer: 0, loose: true } as OpenFile : this.loose.get(same)!; f.files = r.files; f.turn++; this.loose.set(f.path, f); this.at = f.path; this.ed.prefsTab.front = false; this.ed.notify();
  }
  /** Opens a text file, which the game may know by name. */
  async openText(file: string) { const k = /[\\/]((?:scripts|resource)[\\/].+\.(?:txt|res))$/i.exec(file)?.[1]; if (k && await window.api.asset(file).then((a) => !!a, () => false)) return this.openAsset(file); return this.openScript(file); }
  /** Opens a material, texture, model, sound, effect file or list in a tab, by its path in the game or its place on this computer. */
  async openAsset(name: string) {
    let a; try { a = await window.api.asset(name); } catch (e) { this.ed.say(`${name.split(/[\\/]/).pop()} was not opened: ${plain(e)}`, true); return; }
    if (!a) { this.ed.say(`There is no ${name.replace(/^(materials|models|sound|particles)\//, '')} in the game or the project.`, true); return; }
    if (a.project) { if (!this.files.some((f) => f.path === a.path)) await this.again(); return this.show(this.files.find((f) => f.path.toLowerCase() === a.path.toLowerCase())?.path ?? a.path); }
    const t = isText(a.path) ? readText(a.data) : null, text = t && t.text, f = this.loose.get(a.path) ?? { path: a.path, text, turn: 0, unsaved: false, timer: 0, loose: true, locked: a.locked } as OpenFile;
    if (!f.unsaved) { f.text = text; f.as = t?.as; f.locked = a.locked; } this.loose.set(f.path, f); f.turn++; this.at = f.path; this.ed.prefsTab.front = false; this.ed.notify();
  }
  /** Brings a file that is open outside of the project to the front. */
  front(f: OpenFile) { if (isPackage(f.path)) { f.turn++; this.at = f.path; this.ed.prefsTab.front = false; this.ed.notify(); return; } void (isAsset(f.path) ? this.openAsset(f.path) : this.openScript(f.path.replace(/^game:/, ''))); }
  /** Another program may have changed an open script while Mallet was behind it. */
  private async relook() { for (const f of [...this.loose.values()]) if (!f.locked && !f.unsaved && !isAsset(f.path) && !isPackage(f.path)) { const was = f.text, s = await window.api.readScript(f.path).catch(() => null); if (s && !f.unsaved && f.text === was && s.text !== was) { f.text = s.text; this.ed.notify(); } } }
  isMap(path: string) { return !path.includes('/') && /\.vmf$/i.test(path); }
  isOpen(path: string) { return !!this.ed.path && this.ed.path.toLowerCase() === this.placeOf(path).toLowerCase(); }
  placeOf(path: string) { return `${this.info?.root ?? ''}\\${path.replace(/\//g, '\\')}`; }
  /** Reads what the project's other maps hold, for the scripts they share. */
  private async readMaps() {
    const now = this.info; let news = false;
    for (const k of [...this.others.keys()]) if (!this.maps.some((m) => m.path === k)) { this.others.delete(k); news = true; }
    await Promise.all(this.maps.map(async (m) => {
      if (this.others.get(m.path)?.time === m.time || m.path.toLowerCase() === now?.map.split(/[\\/]/).pop()!.toLowerCase()) return;
      const e = await window.api.readMap(this.placeOf(m.path)).then((f) => readVMF(f.text).objects.filter((o): o is Entity => o.kind === 'entity')).catch(() => null);
      if (this.info === now) { this.others.set(m.path, { time: m.time, entities: e }); news = true; }
    }));
    if (news && this.info === now) { this.ed.check(); void this.sweep(); }
  }
  private async take(l: ProjectFile[], first = false) {
    const maps = l.filter((f) => this.isMap(f.path)); l = l.filter((f) => !this.isMap(f.path));
    if (maps.length !== this.maps.length || maps.some((m, i) => m.path !== this.maps[i].path || m.time !== this.maps[i].time)) { this.maps = maps; this.ed.notify(); void this.readMaps(); }
    const old = new Map(this.files.map((f) => [f.path, f.time])), same = !first && l.length === old.size && l.every((f) => old.get(f.path) === f.time);
    if (same) return;
    const changed = [...l.filter((f) => old.get(f.path) !== f.time).map((f) => f.path), ...[...old.keys()].filter((p) => !l.some((f) => f.path === p))];
    this.files = l;
    this.ed.lib.setProject(l.map((f) => f.path.toLowerCase()), changed.map((p) => p.toLowerCase()));
    for (const k of [...this.scripts.keys()]) if (!l.some((f) => f.path === k)) this.scripts.delete(k);
    await Promise.all(l.filter((f) => f.path.toLowerCase().endsWith('.nut') && this.scripts.get(f.path)?.time !== f.time).map(async (f) => { const text = await window.api.readProject(f.path).catch(() => null); if (text !== null) this.scripts.set(f.path, { time: f.time, text }); }));
    if (changed.some((p) => /\.pcf$/i.test(p))) this.ed.particles.forget();
    if (!first) { if (changed.some((p) => /^(materials|models)\//i.test(p))) this.ed.scene.forgetGame(); if (changed.some((p) => /\.vmf$/i.test(p))) { this.ed.lib.forgetInstances(); this.ed.scene.rebuildAll(); } this.ed.check(); }
    this.ed.redraw(); this.ed.notify(); void this.sweep();
  }
  /** A script's text by its name in the map. Ones that come with the game are fetched once. */
  private read(name: string): string | null {
    const k = scriptKey(name); for (const [p, s] of this.scripts) if (scriptKey(p) === k) return s.text;
    const o = this.shipped.get(k); if (o !== undefined) return o;
    if (!this.waiting.has(k)) { this.waiting.add(k); void window.api.read(`scripts/vscripts/${k}.nut`).then((b) => (b ? new TextDecoder('latin1').decode(b) : null), () => null).then((t) => { this.waiting.delete(k); this.shipped.set(k, t); if (t !== null && !this.waiting.size) this.ed.check(); }); }
    return null;
  }
  forgetGame() { this.shipped.clear(); }
  /** What a map of the project holds: as it is in its tab, or else as it was saved. */
  private inMap(path: string) { return this.ed.openDoc(this.placeOf(path))?.entities() ?? this.others.get(path)?.entities ?? null; }
  /** Compares the map's scripts with what is in the map. */
  problems(): Problem[] {
    const { doc, lib, path } = this.ed, how = { path, read: (n: string) => this.read(n), instance: (f: string) => { const m = lib.instance(path, f); return m ? { entities: () => m.objects.filter((o): o is Entity => o.kind === 'entity') } : null; } };
    this.map = mapInfo(doc, lib.fgd, how); const rest = this.maps.filter((m) => !this.isOpen(m.path));
    this.all = rest.length ? mapInfo({ entities: () => [...doc.entities(), ...rest.flatMap((m) => this.inMap(m.path) ?? [])] }, lib.fgd, { ...how, partial: rest.some((m) => !this.inMap(m.path)) }) : this.map;
    const out: Problem[] = checkCalls(this.map);
    for (const [p, s] of this.scripts) for (const x of check(s.text, this.all, scriptKey(p))) if (x.uid === undefined || !out.some((o) => o.uids.includes(x.uid!) && o.text === x.text)) out.push({ level: x.level, text: `${scriptKey(p)}.nut, line ${s.text.slice(0, x.from).split('\n').length}: ${x.text}`, uids: [], open: { path: p, at: x.from } });
    return out;
  }
  /** Shows the files that mention a name, and opens the first at the place. */
  async find(name: string) {
    this.query = name; this.ed.set('panel', 'files');
    for (const [p, s] of this.scripts) { const at = s.text.toLowerCase().indexOf(name.toLowerCase()); if (at >= 0) { await this.show(p, at); return; } }
    this.ed.say(`No script mentions ${name}.`);
  }
  /** Scripts that still use a name an entity had before. */
  using(name: string) { const w = name.toLowerCase(), out: { path: string; at: [number, number][] }[] = []; for (const [path, s] of this.scripts) { const at = namesIn(s.text).filter((n) => n.sure && n.name.toLowerCase() === w).map((n) => [n.from, n.to] as [number, number]); if (at.length) out.push({ path, at }); } return out; }
  /** Offers to put an entity's new name in the scripts that use the old one. */
  renamed(pairs: [string, string][], note: string) {
    // Where another map still has the old name, the script is right as it is.
    const old = pairs.filter(([was]) => !this.elsewhere(was) && this.using(was).some((x) => x.at.length)); if (!old.length) return false;
    const l = [...new Map(old.flatMap(([was]) => this.using(was)).map((x) => [x.path, x])).values()];
    this.ed.say(`${note}${note ? ' ' : ''}${l.length === 1 ? scriptKey(l[0].path) + '.nut' : `${l.length} scripts`} still ${l.length === 1 ? 'uses' : 'use'} ${old.length === 1 ? old[0][0] : `${old.length} old names`}.`, false, { name: l.length === 1 ? 'Update script' : 'Update scripts', run: () => void this.replace(old) });
    return true;
  }
  async replace(pairs: [string, string][]) {
    let n = 0;
    for (const [was, now] of pairs) for (const { path, at } of this.using(was)) {
      let t = this.scripts.get(path)!.text; for (const [a, b] of [...at].sort((x, y) => y[0] - x[0])) { t = t.slice(0, a) + now + t.slice(b); n++; }
      if (this.tabs.has(path)) this.type(path, t); else { this.scripts.get(path)!.text = t; await window.api.writeProject(path, t).catch((e) => this.ed.say(plain(e), true)); }
    }
    await this.flush(); this.ed.check(); this.ed.say(n === 1 ? 'Updated 1 place.' : `Updated ${n} places.`);
  }
  /** Another map of the project that has an entity with this name. */
  elsewhere(name: string) { const w = name.toLowerCase(); return this.maps.find((m) => !this.isOpen(m.path) && this.inMap(m.path)?.some((e) => e.keys.some(([k, v]) => k.toLowerCase() === 'targetname' && v.toLowerCase() === w))); }
  /** Shows an entity by name, in whichever of the project's maps has it. */
  async goTo(name: string) {
    const l = this.ed.doc.named(name); if (l.length) { this.ed.goTo(l.map((e) => e.uid)); return; }
    const m = this.elsewhere(name); if (!m) return;
    await this.ed.open(this.placeOf(m.path)); this.ed.goTo(this.ed.doc.named(name).map((e) => e.uid));
  }
  /** Makes an empty map in the project. */
  async newMap(name: string) { const d = new Doc(); await window.api.addMap(name, d.text(), null).then((r) => this.ed.open(r.map), (e) => this.ed.say(plain(e), true)); }
  /** Copies a map from somewhere else into the project, with the files it uses. */
  async bringMap(file: string) {
    try {
      const f = await window.api.readMap(file), r = await window.api.addMap(file.split(/[\\/]/).pop()!.replace(/\.\w+$/, ''), f.text, file), n = r.map.split(/[\\/]/).pop()!;
      await this.ed.open(r.map);
      this.ed.say(r.kept.length ? `Added ${n}. The project's own ${r.kept.slice(0, 3).join(', ')}${r.kept.length > 3 ? ` and ${r.kept.length - 3} more` : ''} stayed, and ${r.kept.length > 1 ? 'differ' : 'differs'} from the one this map used.` : r.copied ? `Added ${n} and ${r.copied === 1 ? '1 file' : `${r.copied} files`} it uses.${r.unsure ? UNSURE : ''}` : `Added ${n}.`, r.kept.length > 0 || !!r.unsure && r.copied > 0);
    } catch (e) { this.ed.say(plain(e), true); }
  }
  /** Finds the files the map has no use for. */
  async sweep() {
    if (!this.info || !this.files.length) return;
    const n = ++this.asked, used = await window.api.projectUsed(this.ed.doc.text()).catch(() => null);
    if (!used || n !== this.asked) return;
    const u = new Set(used); this.unused = new Set(this.files.filter((f) => !u.has(f.path.toLowerCase()) && !/^resource\//i.test(f.path)).map((f) => f.path)); this.ed.notify();
  }
  /** Another program saved a file that is open here. What is being typed wins. */
  private reread() {
    for (const f of [...this.tabs.values()]) {
      if (!this.files.some((x) => x.path === f.path)) { clearTimeout(f.timer); this.tabs.delete(f.path); if (this.at === f.path) this.at = null; this.ed.notify(); continue; }
      const s = this.scripts.get(f.path); if (s) { if (!f.unsaved && s.text !== f.text) { f.text = s.text; this.ed.notify(); } } else void this.load(f);
    }
  }
  private async load(f: OpenFile) {
    if (!/\.(nut|vmt|txt|cfg|res)$/i.test(f.path) || f.unsaved) return; const was = f.text;
    const t = await (isAsset(f.path) ? window.api.asset(f.path).then((a) => { if (!a) throw new Error('The file is missing.'); const t = readText(a.data); f.as = t.as; return t.text; }) : window.api.readProject(f.path)).catch((e) => { if (was === null) this.ed.say(plain(e), true); return null; });
    if (t !== null && !f.unsaved && f.text === was && t !== was) { f.text = t; this.ed.notify(); }
  }
  async show(path: string, spot?: number) {
    if (/\.vmf$/i.test(path)) { await this.ed.open(this.placeOf(path)); return; }
    const f = this.tabs.get(path) ?? { path, text: this.scripts.get(path)?.text ?? null, turn: 0, unsaved: false, timer: 0 };
    this.tabs.set(path, f); f.spot = spot; f.turn++; this.at = path; this.ed.prefsTab.front = false; this.ed.notify();
    if (f.text === null) await this.load(f);
  }
  type(path: string, text: string) {
    const f = this.tab(path); if (!f || f.locked || text === f.text) return;
    f.text = text; f.unsaved = true; const s = this.scripts.get(path); if (s) s.text = text; if (f.loose && this.shipped.has(scriptKey(path))) this.shipped.set(scriptKey(path), text);
    clearTimeout(f.timer); f.timer = window.setTimeout(() => { void this.flush(); this.ed.check(); }, 500); this.ed.notify();
  }
  /** Writes what was typed. The file is always up to date half a second after the last key. */
  async flush() {
    for (const f of [...this.tabs.values(), ...this.loose.values()]) {
      clearTimeout(f.timer); if (!f.unsaved || f.text === null) continue; const text = f.text; f.unsaved = false;
      this.writing = this.writing.then(() => (isAsset(f.path) ? window.api.writeAsset(f.path, textBytes(text, f.as)) : f.loose ? window.api.writeScript(f.path, text) : window.api.writeProject(f.path, text))).catch((e) => { f.unsaved = true; this.ed.say(`${f.path} was not saved: ${plain(e)}`, true); });
    }
    return this.writing;
  }
  /** Makes a script in the project and shows it. Gives the name an entity uses for it, or null when it could not be made. */
  async newScript(name: string): Promise<string | null> {
    const n = name.trim().toLowerCase().replace(/\\/g, '/').replace(/\.nut$/, '').replace(/[^a-z0-9_/-]+/g, '_').replace(/^\/+|\/+$/g, ''); if (!n) return null;
    const path = `scripts/vscripts/${n}.nut`;
    if (!this.files.some((f) => f.path.toLowerCase() === path)) { try { await window.api.writeProject(path, ''); } catch (e) { this.ed.say(plain(e), true); return null; } await this.again(); }
    await this.show(path); return n + '.nut';
  }
  private async again() { const o = await window.api.openProject(this.ed.path).catch(() => null); if (o) await this.take(o.files); }
  /** Pictures become textures. Other files are copied to the folder for their kind. */
  async add(list: File[]) {
    if (!this.info) { this.ed.say('Turn this map into a project first, so the files have a place to go.', true); return; }
    const made: string[] = [], left: string[] = [], rest = list.filter((f) => !PICTURE.test(f.name));
    for (const f of list) if (PICTURE.test(f.name)) try { const b = await createImageBitmap(f), [w, h] = [b.width, b.height].map((n) => Math.min(2048, 2 ** Math.max(2, Math.round(Math.log2(n))))), c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, w, h); b.close(); made.push(await window.api.addTexture(f.name, new Uint8Array(x.getImageData(0, 0, w, h).data.buffer), w, h)); } catch { left.push(f.name); }
    if (rest.length) left.push(...await window.api.addFiles(rest.map((f) => window.api.pathOf(f))).catch((e) => { this.ed.say(plain(e), true); return rest.map((f) => f.name); }));
    await this.again(); if (made.length) this.ed.useMaterial(made[0]); this.ed.notify();
    const n = list.length - left.length;
    this.ed.say(left.length ? `Not added: ${left.join(', ')}. ${left.length > 1 ? 'They are' : 'It is'} there already, or not a kind of file a map uses.` : `Added ${n === 1 ? list[0].name : `${n} files`}.`, left.length > 0);
  }
  async remove(path: string) { clearTimeout(this.tabs.get(path)?.timer); this.tabs.delete(path); if (path === this.at) this.at = null; await window.api.dropProject(path).then(() => this.ed.say(`${path.split('/').pop()} is in the Recycle Bin.`), (e) => this.ed.say(plain(e), true)); await this.again(); }
}
