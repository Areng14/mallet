import { MapProject } from './project';
import * as THREE from 'three';
import type { Game, Settings } from '../api';
import { findProblems, type Problem } from '../core/check';
import { gatesOf, hiddenIn } from '../core/gates';
import type { CompilePrefs, Preset } from '../core/expert';
import { allLinks, targetsOf } from '../core/io';
import type { Output } from '../core/model';
import { sceneFile } from '../core/scene';
import { boundsOf, Doc, type DocEvent, isPoint, originOf } from '../core/doc';
import { dispPoints, dispTris } from '../core/disp';
import { norm, add, applyInvT, applyPoint, dist, type Box, type Mat, mul, dot, sub, cross, len, parseVec, type Vec3, boxCenter, boxCorners, boxSize, aimOf, compass } from '../core/math';
import { autoGroups, autoKey } from '../core/autovis';
import { FacePick } from './facepick';
import { Compiling } from './compiling';
import { Playtest } from './playtest';
import { Publishing } from './publishing';
import { Ground } from './ground';
import { LuxGrid } from './luxgrid';
import { readLeak, readPortals } from '../core/portals';
import { classOf, type Entity, isTool, keyOf, type Solid, type Visgroup, WORLD } from '../core/model';
import { paints } from '../core/paintmap';
import type { Shape, ShapeOpts } from '../core/shapes';
import { geoOf, raySolid } from '../core/solid';
import { blankMeta, writeVMF } from '../core/vmf';
import { Effects } from './effects';
import { Attach } from './attach';
import { Falling } from './falling';
import { Hotspots } from './hotspots';
import type { Rect } from '../core/hotspot';
import { Overlays } from './overlays';
import { Bounce } from './bounce';
import { Panes } from './glass';
import { Pond, WATER } from './water';
import { type Exposure, Film, HDR } from './film';
import { Tone } from './tone';
import { LIGHT, Lighting } from './lights';
import { surface, GHOST, Library, SHADE, WIND } from './library';
import { inGame, LAYER_EDIT, MapScene } from './scene';
import { Mirrors } from './mirrors';
import { Monitors } from './monitors';
import type { Tool, TerrainMode, ToolId, Tools } from './tools';
import type { BarrierPrefs } from './barriertool';
import { Ghost } from './ghost';
import { drawNotes } from './notes';
import type { Along } from '../core/along';
import type { Bend } from '../core/bend';
import { type Trace, Tracing } from './tracing';
import { AIR, Particles } from './particles';
import { undone } from '../core/prefab';
import { label, labelsOn, makeTools } from './tools';
import { Launches } from './launch';
import { type Limit, limitsOf, part } from '../core/limits';
import { isOverlay } from '../core/overlay';
import { type ViewKind, Viewport } from './viewport';
import { DRAWN, drawAt, type Quality } from './quality';

export type Layout = 'single' | 'split' | 'four';
export type Preview = 'effects' | 'gel' | 'launch' | 'sky' | 'motion' | 'props' | 'fog' | 'flicker' | 'start' | 'screens' | 'drops';
/** The pages of Mallet's windows. Things move while one of them is in front. */
export const PAGES = new Set<Document>();
export const PREVIEWS: [Preview, string][] = [['effects', 'Particles, ropes, sprites and beams'], ['gel', 'Gel'], ['launch', 'Launch paths'], ['sky', 'Skybox'], ['motion', 'Moving textures'], ['props', 'Prop animations'], ['fog', 'Fog'], ['flicker', 'Flickering lights'], ['screens', 'Camera pictures on monitors'], ['drops', 'Shadows of moving props'], ['start', 'Changes made when the map starts']];
export type HideKind = 'tools' | 'triggers' | 'points' | 'brushEnts' | 'props' | 'world';
export interface Hit { uid: number; t: number; point: Vec3; face?: number; normal: Vec3; /** The way raised ground faces right there. */ lean?: Vec3 }
/** How the 3D view is drawn. */
export type Shade = 'lit' | 'game' | 'textured' | 'plain' | 'slopes' | 'wire' | 'luxels';
export const SHADES: [Shade, string][] = [['lit', 'Lighting'], ['game', 'Game view'], ['textured', 'Textured'], ['plain', 'Unshaded'], ['slopes', 'Slopes'], ['wire', 'Wireframe'], ['luxels', 'Lightmap grid']];
export type FavKind = 'mats' | 'models' | 'classes';
export type SettingsPage = 'keys' | 'general' | 'camera' | 'editing' | 'view' | 'ai';
export interface Prefs {
  /** Dragging a box in a flat view picks only what is fully inside it. */ boxIn: boolean; grid: number; snap: boolean; lock: boolean; scaleLock: boolean; /** Props grow by the same amount in every direction. */ keepShape: boolean; /** New round shapes get their corners on whole units. */ whole: boolean; groups: boolean; /** Moving something also moves what is attached to it. */ children: boolean; layout: Layout; version?: number; showGrid: boolean; /** The grid on the ground in the 3D view. */ grid3: boolean; /** Entity names in the flat views. */ names: boolean; /** Arrows and rings follow a single entity's own directions. */ local: boolean; showLinks: boolean; /** Ranges, cones and points around what is selected. */ helpers: boolean;
  previews: Record<Preview, boolean>; hide: HideKind[]; material: string; entClass: string; brushClass: string; shape: Shape; shapeOpts: ShapeOpts; theme: 'system' | 'light' | 'dark';
  /** Seconds between recovery copies, 0 for none. */ backup: number; /** How loud sounds are, from 0 to 1. */ volume: number; /** How far the 3D view draws, in units. 0 is no limit. */ far: number; /** What opens with Mallet. */ start: 'empty' | 'tabs' | 'last'; /** How big text and buttons are, 1 being normal. */ zoom: number; /** How many of a map's newest saves are kept. */ kept: number; /** New versions are downloaded, and put in place when Mallet closes. */ updates: boolean; look: { speed: number; invert: boolean; fov: number; /** Units the wheel moves the camera. */ wheel: number; /** How much faster Shift flies. */ boost: number; /** Flying starts gently. */ ease: boolean };
  /** Degrees between the stops when turning with snap on. */ turn: number; /** How well the 3D view is drawn. */ quality: Quality; /** How strong the lines of flat views are. */ gridInk: 'faint' | 'normal' | 'strong';
  /** Whether the map around an open instance shows. */ around: boolean;
  recentMats: string[]; speed: number; split: { x: number; y: number; two: number }; side: number; /** The prefabs along the bottom. */ tray: { open: boolean; high: number }; barrier: BarrierPrefs; shade: Shade; props: boolean; room: { on: boolean; wall: number }; place: { yaw: number; random: boolean; keep: boolean; /** Things placed tilt with the surface they land on. */ lean: boolean; /** Pieces made for a wall cut their own hole in it. */ cut?: boolean; recent: string[] }; /** How copies follow a path. */ along: Omit<Along, 'every'>; /** How the Curve tool bends things. */ bend: Bend; /** Whether notes are drawn in the views. */ showNotes: boolean; /** The picture behind a flat view, for each map. */ traces: Record<string, Trace>; /** The map's directions and the camera's place in the corner of 3D views. */ marker: boolean; /** The user accepted the Workshop agreement. */ terms: boolean; /** The toolbar's buttons in order, or null for the usual ones. */ rail: string[] | null; overlay: { material: string; tile: boolean; recent: string[]; decal?: boolean }; sculpt: { mode: TerrainMode; radius: number; strength: number; sew: boolean; make: boolean; /** Which way Pull and Push go. */ way: 'face' | 'x' | 'y' | 'z'; /** Works at full strength right up to the rim. */ hard: boolean; /** The height Flatten goes to, or null for where the stroke starts. */ to: number | null; /** Only touches what is selected. */ only: boolean }; hotspots: Record<string, Rect[]>; sprinkle: { models: string[]; radius: number; gap: number; turn: boolean; lean: boolean }; mix: { set: string[]; cut: boolean }; /** Starred in the browsers, so they come first. */ fav: Record<FavKind, string[]>; compile: CompilePrefs; /** Compile setups the user saved. */ presets: Preset[]; texScale: number; /** Lightmap scale of new brushes. */ lightScale: number; /** Shortcuts the user changed, by command. Empty means none. */ keys: Record<string, string>; /** How big pictures are in the material browser. */ tiles: 's' | 'm' | 'l'; panel: 'files' | 'outline' | 'links' | 'problems' | 'history';
}
export const DEFAULTS: Prefs = {
  boxIn: false, grid: 16, snap: true, lock: true, scaleLock: false, keepShape: true, whole: false, groups: true, children: true, layout: 'four', version: 5, showGrid: true, grid3: false, names: false, marker: false, terms: false, local: false, showLinks: true, helpers: true, previews: { effects: true, gel: true, launch: true, sky: true, motion: true, props: true, fog: true, flicker: true, start: true, screens: true, drops: true }, hide: [], material: 'dev/dev_measuregeneric01b', entClass: 'info_player_start', brushClass: 'func_detail',
  shape: 'box', shapeOpts: { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0, from: 0, rise: 0 }, theme: 'system', volume: 1, far: 0, backup: 15, start: 'empty', zoom: 1, kept: 20, updates: true, turn: 15, quality: 'high', gridInk: 'normal', look: { speed: 1, invert: false, fov: 75, wheel: 96, boost: 2.5, ease: true }, recentMats: [], speed: 300, split: { x: 0.5, y: 0.5, two: 0.58 }, side: 0, tray: { open: false, high: 208 }, barrier: { kind: 'fizzler', rows: 1, flat: false }, shade: 'lit', props: true, room: { on: false, wall: 16 }, place: { yaw: 0, random: false, keep: false, lean: false, recent: [] }, along: { curve: true, facing: 'turn', fit: false }, bend: { pieces: 0, repeat: false, upright: true }, traces: {}, showNotes: true, rail: null, overlay: { material: '', tile: false, recent: [] }, sculpt: { mode: 'raise', radius: 128, strength: 6, sew: true, make: true, way: 'face', hard: false, to: null, only: false }, hotspots: {}, around: true, sprinkle: { models: [], radius: 128, gap: 64, turn: true, lean: false }, mix: { set: [], cut: true }, fav: { mats: [], models: [], classes: [] },
  compile: { vis: 'fast', light: 'fast', hdr: true, run: true, onlyEnts: false }, presets: [], texScale: 0.25, lightScale: 16, keys: {}, tiles: 'm', panel: 'outline',
};
export interface Pointer { vp: Viewport; x: number; y: number; shift: boolean; ctrl: boolean; alt: boolean }

/** One open map. The one in front is what the rest of the editor works on; the others wait as they were left. */
export interface Sheet {
  readonly id: number; readonly doc: Doc; path: string | null; /** What it is called until it is saved. */ name?: string; /** Its project's folder. */ root: string | null; recoverId: string;
  hidden: Set<number>; /** Automatic visgroups that are not shown. */ autoOff: ReadonlySet<string>; locked: Set<number>; leak: Vec3[] | null; cams: { eye: Vec3; look: Vec3 }[]; cam: number;
  /** The maps this one was entered from as an instance, nearest last. */ trail: { path: string; name: string; at: Mat; file: string }[];
  /** Where each view was looking. Empty until the map has been in front once. */ eyes: { eye: Vec3; yaw: number; pitch: number; center: Vec3; zoom: number }[];
}
let made = 0;
const sheetOf = (doc: Doc, path: string | null = null): Sheet => ({ id: ++made, doc, path, root: null, recoverId: crypto.randomUUID(), hidden: new Set(), autoOff: new Set(), locked: new Set(), leak: null, cams: [], cam: 0, trail: [], eyes: [] });
const samePath = (a: string | null, b: string | null) => !!a && !!b && a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase();

/** Owns the open maps, their views and the active tool. The interface reads from here and calls in. */
export class Editor {
  sheet = sheetOf(new Doc()); sheets = [this.sheet]; doc = this.sheet.doc;
  get path() { return this.sheet.path; } set path(p) { this.sheet.path = p; }
  get hidden() { return this.sheet.hidden; } set hidden(s) { this.sheet.hidden = s; }
  get locked() { return this.sheet.locked; }
  get leak() { return this.sheet.leak; } set leak(l) { this.sheet.leak = l; }
  get recoverId() { return this.sheet.recoverId; }
  private get trail() { return this.sheet.trail; } private set trail(t) { this.sheet.trail = t; }
  private get cams() { return this.sheet.cams; } private set cams(c) { this.sheet.cams = c; }
  get cam() { return this.sheet.cam; } set cam(n) { this.sheet.cam = n; }
  readonly lib = new Library(); scene = new MapScene(this.doc, this.lib);
  views: Viewport[] = [new Viewport('3d'), new Viewport('top'), new Viewport('front'), new Viewport('side')];
  active = this.views[0]; hover: Pointer | null = null;
  tools: Tools; tool: Tool;
  prefs: Prefs = structuredClone(DEFAULTS); settings: Settings = { recent: [] };
  problems: Problem[] = [];
  /** Where a right click asked for a menu. */
  menuAt: { x: number; y: number; flat: boolean } | null = null;
  /** Waiting for a click on an entity, to use it as the end of a connection. */
  picking: ((e: Entity) => void) | null = null;
  readonly faces = new FacePick(this); readonly compiling = new Compiling(this); readonly playtest = new Playtest(this); readonly publishing = new Publishing(this);
  propTab: 'keys' | 'io' | 'vis' | 'raw' = 'keys';
  /** The entity a click would pick right now. */
  aim: Entity | null = null;
  /** The direction being typed in the Properties window, drawn as an arrow. */
  turning: string | null = null;
  /** Someone asked for the map's own properties. Without that, the Properties window stays away while nothing is selected. */
  mapProps = false;
  graph = false;
  /** What the graph was opened for, when it was opened from an entity rather than for the whole map. */
  graphOf: number[] | null = null;
  showGraph(on: boolean, of?: number[]) { this.graph = on; if (of) this.graphOf = [...of]; this.notify(); if (on) window.api.showPane('graph', true, true); }
  get propsShown() { return this.prefs.props && ((this.tool.id === 'face' && this.tools.face.mode !== 'auto') || this.doc.selection.size > 0 || this.mapProps || (this.tool.id === 'sculpt' && this.tools.sculpt.brought)); }
  showProps(on: boolean) {
    const empty = !this.doc.selection.size && this.tool.id !== 'face';
    this.mapProps = on && empty;
    // Closing the map's properties does not stop the window from coming back for the next selection.
    if (on || !empty) this.set('props', on); else this.notify();
  }
  /** The connections picked in the Properties window. Their lines stand out in the views. */
  marked: Output[] = []; wantOutput: { uid: number; i: number } | null = null;
  loading: string | null = null;
  toast: { text: string; error?: boolean; id: number; act?: { name: string; run: () => void } } | null = null;
  private subs = new Set<() => void>(); tick = 0;
  gl: THREE.WebGLRenderer | null = null; private gridC: HTMLCanvasElement | null = null; private overC: HTMLCanvasElement | null = null;
  private dirty = true; private last = 0; readonly keys = new Set<string>(); private flying = false; private walking = false;
  private checkTimer = 0; private saveTimer = 0; private prefTimer = 0; private unDoc: () => void = () => {};
  private nav: { kind: 'look' | 'pan' | 'orbit'; around?: Vec3; vp: Viewport; moved: number; button: number; held?: boolean; used?: boolean } | null = null;
  private capture = false;
  readonly launch = new Launches(this); readonly effects = new Effects(this.lib, this.scene); readonly overlays = new Overlays(this.lib, this.scene); readonly particles = new Particles(this.lib); private motionAt = 0; private motionGap = 33;
  readonly lighting = new Lighting(); readonly bounce = new Bounce(() => { this.redraw(); this.notify(); }); private lampAt = ''; private pace = 0;
  private grip: { x: boolean; y: boolean } | null = null;

  constructor() {
    this.tools = makeTools(this); this.tool = this.tools.select;
    this.lib.onSound = () => this.notify();
    this.lib.onStop = () => this.notify();
    this.lib.onReady = (k, n) => { if (k === 'instance' || k === 'model') { clearTimeout(this.checkTimer); this.checkTimer = window.setTimeout(() => this.check(), 500); } this.scene.onReady(k, n); this.around?.ghost.scene.onReady(k, n); this.tools.prefab.ghost?.scene.onReady(k, n); this.tools.path.ghost?.scene.onReady(k, n); this.tools.barrier.ghost?.scene.onReady(k, n); this.redraw(); };
    this.scene.visible = (u) => this.isVisible(u); this.particles.onReady = () => this.redraw();
    this.attach(this.doc);
  }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  notify() { this.tick++; for (const f of this.subs) f(); }
  redraw() { this.dirty = true; }
  say(text: string, error = false, act?: { name: string; run: () => void }) { const id = Date.now() + Math.random(); this.toast = { text, error, id, act }; this.notify(); setTimeout(() => { if (this.toast?.id === id) { this.toast = null; this.notify(); } }, error || act ? 9000 : 3500); }

  // ---- document
  private attach(d: Doc) {
    this.unDoc();
    this.doc = d; this.mapProps = false; this.sels = []; this.selNow = [...d.selection];
    const off = d.on((e) => this.onDoc(e));
    this.unDoc = off;
    this.scene.mapPath = this.path; this.bounce.clear(); this.film.reset(); this.tone.reset(); this.scene.setDoc(d);
  }
  /** What was selected before, the newest last, and what is selected now. */
  private sels: number[][] = []; private selNow: number[] = [];
  /** Whether there is an earlier selection that still has something in it. */
  get hadSelection() { return this.sels.some((l) => l.some((u) => this.doc.objects.has(u))); }
  /** Selects what was selected before. */
  lastSelection() { while (this.sels.length) { const l = this.sels.pop()!.filter((u) => this.doc.objects.has(u)); if (!l.length) continue; this.selNow = l; this.doc.select(l); return; } }
  private onDoc(e: DocEvent) {
    if (e.selection) { const now = [...this.doc.selection]; if (now.length !== this.selNow.length || now.some((u, i) => u !== this.selNow[i])) { if (this.selNow.length) this.sels = [...this.sels.slice(-49), this.selNow]; this.selNow = now; } }
    this.scene.onDoc(e);
    this.tool.docChanged?.();
    this.redraw(); this.notify(); this.title();
    if (e.changed.size || e.all || e.meta) { clearTimeout(this.checkTimer); this.checkTimer = window.setTimeout(() => this.check(), 500); }
    if ((e.changed.size || e.meta) && !e.all && this.doc.dirty && !this.saveTimer && this.prefs.backup) this.saveTimer = window.setTimeout(() => { this.saveTimer = 0; void this.autosave(); }, this.prefs.backup * 1000);
  }
  async autosave() { if (this.doc.dirty) await window.api.autosave(this.recoverId, this.path, this.doc.text()).catch((e) => this.say('Autosave failed: ' + e.message, true)); }
  get fileName() { return this.path ? this.path.split(/[\\/]/).pop()! : this.sheet.name ?? 'Untitled'; }
  title() { window.api.setTitle(`${this.doc.dirty ? '*' : ''}${this.fileName} - Mallet`, this.doc.dirty); }
  check() {
    this.problems = findProblems(this.doc, { fgd: this.lib.fgd, hasMaterial: (n) => this.lib.hasMaterial(n), hasModel: (n) => this.lib.hasModel(n), missingInstance: (f) => this.lib.instance(this.path, f) === null, paintsInside: (f) => !!f && !!this.lib.instance(this.path, f)?.objects.some(paints), madeFor: (m) => this.lib.model(m)?.made,
      scene: (f) => { const a = this.lib.audio; if (!a.heard) { const g = this.lib.game; void Promise.all([a.load(), a.voices()]).then(() => { if (a.heard && this.lib.game === g) this.check(); }); return undefined; } const s = a.scenes.get(sceneFile(f)); return s ? { actors: s.actors, lines: s.lines.length, heard: s.lines.filter((l) => a.cues.has(l.sound.toLowerCase())).length } : null; },
      namedInside: (n) => [...this.doc.entities()].some((e) => /^func_instance$/i.test(classOf(e)) && !!this.lib.instance(this.path, keyOf(e, 'file') ?? '')?.objects.some((o) => o.kind === 'entity' && keyOf(o, 'targetname')?.toLowerCase() === n.toLowerCase())) });
    this.limits = limitsOf(this.doc.objects.values(), (f) => this.lib.instance(this.path, f), this.strata);
    for (const l of this.limits) if (part(l) >= 0.9) this.problems.unshift({ level: part(l) > 1 ? 'error' : 'warning', text: `${part(l) > 1 ? 'Over' : 'Close to'} the limit for ${l.name.toLowerCase()}: ${l.used.toLocaleString()} of ${l.max.toLocaleString()}.`, uids: [] });
    try { this.problems = [...this.project.problems(), ...this.problems].sort((a, b) => +(b.level === 'error') - +(a.level === 'error')); } catch (e) { console.error('Scripts were not checked', e); }
    this.notify();
  }
  /** How much of what the game allows is used up. */
  limits: Limit[] = [];
  private warm: Promise<unknown> = Promise.resolve();
  readonly project = new MapProject(this);
  /** The map an open instance was entered from, drawn around it. */
  around: { path: string; name: string; ghost: Ghost } | null = null;
  get parent() { return this.trail[this.trail.length - 1] ?? null; }
  /** Opens an instance and keeps the map it sits in around it, seen from the same place. */
  async openInstance(uid: number) {
    const o = this.doc.objects.get(uid); if (o?.kind !== 'entity') return; const file = keyOf(o, 'file') ?? '', from = this.path, at = this.scene.visual(o).mat, m = file ? await window.api.readInstance(from, file) : null;
    if (!m) { this.say('That instance file was not found.', true); return; }
    const trail = from ? [...this.trail, { path: from, name: this.fileName, at, file }] : [], v = this.views[0], eye = v.eye, way = v.forward;
    await this.open(m.path); if (this.path !== m.path) return;
    this.trail = trail; if (from) { this.stand(undone(at), eye, way); await this.showAround(); }
  }
  /** Goes back to the map the open instance sits in. */
  async leaveInstance() {
    const p = this.parent; if (!p) return; const trail = this.trail.slice(0, -1), v = this.views[0], eye = v.eye, way = v.forward;
    await this.open(p.path); if (this.path !== p.path) return;
    this.trail = trail; this.stand(p.at, eye, way); if (trail.length) await this.showAround();
    const o = this.doc.entities().find((e) => this.isIt(e, p)); if (o) this.doc.select([o.uid]);
  }
  private isIt(e: Entity, p: { at: Mat; file: string }) { return classOf(e) === 'func_instance' && keyOf(e, 'file') === p.file && dist(originOf(e), [p.at[3], p.at[7], p.at[11]]) < 0.1; }
  private stand(m: Mat, eye: Vec3, way: Vec3) { this.setCamera({ eye: applyPoint(m, eye), look: applyPoint(m, add(eye, mul(way, 256))) }); this.centerFlat(applyPoint(m, add(eye, mul(way, 256)))); }
  async showAround() {
    const p = this.parent; if (!p || !this.prefs.around) { this.around?.ghost.drop(); this.around = null; this.redraw(); this.notify(); return; }
    try {
      const d = Doc.load(this.openDoc(p.path)?.text() ?? (await window.api.readMap(p.path)).text); if (this.parent !== p) return; const me = d.entities().find((e) => this.isIt(e, p))?.uid;
      const plain = (u: number): boolean => { const o = d.objects.get(u); return !!o && u !== me && o.ed.shown && (o.kind === 'solid' ? !o.sides.every((s) => /^tools[\\/]/i.test(s.material)) : true); };
      this.around?.ghost.drop(); const ghost = new Ghost(d, this.lib, p.path, plain); ghost.at = undone(p.at); this.around = { path: p.path, name: p.name, ghost };
    } catch (e) { this.say((e as Error).message, true); }
    this.redraw(); this.notify();
  }
  /** Changes to the open maps happen one after another, so quick clicks cannot mix two of them. */
  private line: Promise<unknown> = Promise.resolve();
  private next<T>(f: () => Promise<T>): Promise<T> { const p = this.line.then(f); this.line = p.catch(() => {}); return p; }
  /** Brings a map to the front. */
  private async enter(s: Sheet) {
    this.prefsTab.front = false;
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = 0; await this.autosave(); }
    await this.warm; await this.project.open(s.path); s.root = this.project.info?.root ?? null;
    if (this.falling.on) this.falling.stop(true);
    this.setTool('select'); this.sheet.eyes = this.views.map((v) => ({ eye: v.eye, yaw: v.yaw, pitch: v.pitch, center: v.center, zoom: v.zoom })); this.cameras();
    const was = this.sheet, blank = !was.path && !was.doc.dirty && !was.doc.objects.size && was !== s;
    if (!this.sheets.includes(s)) this.sheets.splice(this.sheets.indexOf(was) + 1, 0, s);
    // A new map nobody touched makes way for the one that is opened.
    if (blank) this.sheets.splice(this.sheets.indexOf(was), 1);
    this.picking = this.aim = this.faces.on = null; this.marked = []; this.wantOutput = null; this.graphOf = null; this.around?.ghost.drop(); this.around = null;
    this.sheet = s; this.scene.setLeak(s.leak); this.playtest.draw(); this.scene.setDrag(null); this.lib.forgetInstances(); this.attach(s.doc);
    if (s.eyes.length) this.views.forEach((v, i) => Object.assign(v, s.eyes[i])); else { if (s.doc.repairs.length) this.say(s.doc.repairs.join(' '), true); this.firstView(); }
    if (s.trail.length) void this.showAround();
    this.check(); this.title(); this.redraw(); this.notify(); this.keepTabs();
  }
  /** Shows an open map, in place of a script if one was in front. */
  go(s: Sheet) { return this.next(async () => { if (!this.sheets.includes(s)) return; if (s === this.sheet) this.project.leave(); else await this.enter(s); }); }
  /** Closes a map without saving it. There is always one map open. */
  close(s: Sheet) {
    return this.next(async () => {
      const i = this.sheets.indexOf(s); if (i < 0) return;
      if (s === this.sheet) await this.enter(this.sheets[i + 1] ?? this.sheets[i - 1] ?? this.blank());
      this.sheets = this.sheets.filter((x) => x !== s); await window.api.dropRecovery(s.recoverId).catch(() => {});
      if (s.root && !this.sheets.some((x) => x.root === s.root)) this.project.forget(s.root);
      this.notify(); this.keepTabs();
    });
  }
  /** The map open from this file, if it is. */
  openDoc(path: string) { return this.sheets.find((s) => samePath(s.path, path))?.doc ?? null; }
  /** Opens where the map was last looked at, else at the player start, else around everything. */
  private firstView() {
    this.frameAll();
    const v = this.views[0], cams = this.doc.meta.tail.find((k) => k.key === 'cameras')?.kids, at = Number(cams?.find((k) => k.key === 'activecamera')?.value ?? -1), all = cams?.filter((k) => k.key === 'camera') ?? [];
    const cam = all[at]?.kids, read = (l: typeof cam, k: string) => parseVec((l?.find((x) => x.key === k)?.value ?? '').replace(/[[\]]/g, ' ')), vec = (k: string) => read(cam, k);
    this.cams = all.map((k) => ({ eye: read(k.kids, 'position'), look: read(k.kids, 'look') })); this.cam = all[at] ? at : 0;
    const look = (eye: Vec3, d: Vec3) => { v.eye = eye; v.yaw = Math.atan2(d[1], d[0]) * 180 / Math.PI; v.pitch = -Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI; };
    if (cam && at >= 0) { const eye = vec('position'), to = vec('look'); if (eye.every(Number.isFinite) && to.every(Number.isFinite) && len(sub(to, eye)) > 0.01) { look(eye, sub(to, eye)); this.centerFlat(eye); return; } }
    const start = this.doc.entities().find((e) => /^info_(player|coop)_(start|spawn|deathmatch)/.test(classOf(e)));
    // The game's own maps often start in a dark box and move the player out of it, so a lit place shows more.
    const lamps = this.doc.entities().filter((e) => /^light(_spot)?$/i.test(classOf(e))).map(originOf), mid = mul(lamps.reduce(add, [0, 0, 0] as Vec3), 1 / (lamps.length || 1)), close = (p: Vec3) => lamps.reduce((a, q) => (len(sub(q, p)) < len(sub(a, p)) ? q : a), lamps[0]);
    if (start && lamps.length && len(sub(close(originOf(start)), originOf(start))) > 1024) { const q = close(mid), to = sub(mid, q); look(add(q, [0, 0, -32]), Math.hypot(to[0], to[1]) > 1 ? [to[0], to[1], 0] : [1, 0, 0]); this.centerFlat(q); return; }
    if (start) { const o = originOf(start), y = (Number((keyOf(start, 'angles') ?? '').split(/\s+/)[1]) || 0) * Math.PI / 180; look(add(o, [0, 0, 64]), [Math.cos(y), Math.sin(y), 0]); this.centerFlat(o); }
  }
  private centerFlat(p: Vec3) { for (const f of this.views.slice(1)) f.center = p; }
  /** The map text, with the current camera kept for next time. */
  private fileText() {
    const m = this.doc.meta, f = (p: Vec3) => `[${p.map((x) => Math.round(x * 1000) / 1000).join(' ')}]`;
    const block = { key: 'cameras', kids: [{ key: 'activecamera', value: String(this.cam) }, ...this.cameras().map((c) => ({ key: 'camera', kids: [{ key: 'position', value: f(c.eye) }, { key: 'look', value: f(c.look) }] }))] };
    const tail = m.tail.some((k) => k.key === 'cameras') ? m.tail.map((k) => (k.key === 'cameras' ? block : k)) : [block, ...m.tail];
    return writeVMF({ objects: this.doc.objects.values(), meta: { ...m, tail } });
  }
  // The map's saved cameras. The one in use follows the 3D view.
  get eyes() { return (this.active.flat ? undefined : this.active) ?? this.shown.find((v) => !v.flat) ?? this.views.find((v) => !v.flat) ?? this.views[0]; }
  cameras() { const v = this.eyes, c = this.cams[this.cam], far = c ? Math.max(32, len(sub(c.look, c.eye))) : 256; this.cams[this.cam] = { eye: v.eye, look: add(v.eye, mul(v.forward, Number.isFinite(far) ? far : 256)) }; return this.cams; }
  setCamera(c: { eye: Vec3; look: Vec3 }) { const v = this.eyes, d = sub(c.look, c.eye); this.cams[this.cam] = c; v.eye = c.eye; if (len(d) > 0.01) { v.yaw = Math.atan2(d[1], d[0]) * 180 / Math.PI; v.pitch = Math.max(-89, Math.min(89, -Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI)); } this.redraw(); }
  useCamera(i: number) { this.cameras(); if (i !== this.cam) { this.cam = i; this.setCamera(this.cams[i]); } }
  addCamera(c: { eye: Vec3; look: Vec3 }) { this.cameras(); this.cams.push(c); this.cam = this.cams.length - 1; this.setCamera(c); }
  dropCamera() { this.cams.splice(this.cam, 1); this.cam = Math.min(this.cam, this.cams.length - 1); this.setCamera(this.cams[this.cam]); }
  private blank() {
    const d = new Doc(); d.reset({ objects: [], meta: blankMeta() }); const s = sheetOf(d);
    s.eyes = this.views.map((_v, i) => ({ eye: [-384, -512, 384], yaw: 52, pitch: 28, center: [0, 0, 0], zoom: i ? 0.5 : _v.zoom })); return s;
  }
  newMap() { return this.next(() => this.enter(this.blank())); }
  open(path: string) { return this.next(() => this.openNow(path)); }
  private async openNow(path: string) {
    const had = this.sheets.find((s) => samePath(s.path, path)); if (had) { if (had === this.sheet) this.project.leave(); else await this.enter(had); return; }
    this.loading = 'Opening map'; this.notify();
    try {
      const f = await window.api.readMap(path);
      await this.enter(sheetOf(Doc.load(f.text), path));
      this.settings.recent = [path, ...this.settings.recent.filter((p) => p !== path)].slice(0, 12);
      this.saveSettings();
    } catch (e) {
      this.settings.recent = this.settings.recent.filter((p) => p !== path);
      this.say(`Could not open ${path.split(/[\\/]/).pop()}: ${(e as Error).message.replace(/^Error invoking.*?Error: /, '')}`, true);
    } finally { this.loading = null; this.notify(); }
  }
  /** Opens a compiled map as a new one that is not saved yet. */
  openCompiled(path: string, keep?: () => void) {
    return this.next(async () => {
      const file = path.split(/[\\/]/).pop()!; this.loading = 'Opening compiled map'; this.notify();
      try {
        const r = await window.api.openCompiled(path), d = Doc.load(r.text); await this.enter({ ...sheetOf(d), name: file.replace(/\.bsp$/i, '') });
        d.edit('Open compiled map', (t) => { t.meta = { ...t.meta }; }); void this.autosave();
        this.say([`Opened ${file} as a new map.`, ...r.lost.slice(0, 3), ...(r.files ? [`It brought ${r.files === 1 ? 'one file' : `${r.files} files`} of its own. A project keeps them with the map.`] : [])].join(' '), false, r.files && keep ? { name: 'Make project…', run: keep } : undefined);
      } catch (e) { this.say(`Could not open ${file}: ${(e as Error).message.replace(/^Error invoking.*?Error: /, '')}`, true); } finally { this.loading = null; this.notify(); }
    });
  }
  /** The map as text, for a copy. */
  mapText() { return this.fileText(); }
  /** The map now lives in another file, which already holds it as it is here. */
  async adopt(path: string) {
    await this.project.open(path); this.path = path; this.sheet.root = this.project.info?.root ?? null; this.scene.mapPath = path; this.doc.markSaved(this.doc.lastStep); this.lib.forgetInstances();
    await window.api.dropRecovery(this.recoverId).catch(() => {}); this.settings.recent = [path, ...this.settings.recent.filter((p) => p !== path)].slice(0, 12); this.saveSettings();
    this.scene.forgetGame(); this.title(); this.check(); this.redraw();
  }
  async recover(id: string, path: string | null) {
    try {
      const d = Doc.load(await window.api.readRecovery(id));
      await this.next(() => this.enter(sheetOf(d, path)));
      d.edit('Recover unsaved work', (t) => { t.meta = { ...t.meta }; });
      await this.autosave(); await window.api.dropRecovery(id);
    } catch (e) { this.say('That recovery file could not be read: ' + (e as Error).message, true); }
  }
  /** Puts an earlier save of this map in its place. The file stays as it is until the user saves. */
  async restore(v: { id: string; time: number }) {
    const path = this.path, sheet = this.sheet; if (!path) return;
    try {
      const d = Doc.load(await window.api.readVersion(path, v.id)); if (this.sheet !== sheet) return;
      this.doc.edit('Go back to an earlier version', (t) => { for (const u of this.doc.objects.keys()) t.remove(u); for (const o of d.objects.values()) t.set(o); this.doc.nextUid = Math.max(this.doc.nextUid, d.nextUid); this.doc.nextId = Math.max(this.doc.nextId, d.nextId); this.doc.nextSide = Math.max(this.doc.nextSide, d.nextSide); this.doc.nextGroup = Math.max(this.doc.nextGroup, d.nextGroup); t.meta = d.meta; t.sel = new Set(); });
      this.say(`Went back to ${new Date(v.time).toLocaleString()}.`, false, { name: 'Undo', run: () => this.doc.undo() });
    } catch (e) { this.say('That version could not be read: ' + (e as Error).message, true); }
  }
  async save(as = false): Promise<boolean> {
    const path = as || !this.path ? await window.api.pickSave(this.path ?? `${this.sheet.name ?? 'untitled'}.vmf`) : this.path;
    if (!path) return false;
    if (this.sheets.some((s) => s !== this.sheet && samePath(s.path, path))) { this.say(`${path.split(/[\\/]/).pop()} is open in another tab. Close it there first.`, true); return false; }
    try {
      await this.compiling.free(path);
      const step = this.doc.lastStep, text = this.fileText();
      await window.api.saveMap(path, text);
      await this.project.flush(); if (path !== this.path) { await this.project.open(path); this.sheet.root = this.project.info?.root ?? null; }
      this.path = path; this.scene.mapPath = path; this.doc.markSaved(step); void this.project.sweep();
      await window.api.dropRecovery(this.recoverId);
      this.settings.recent = [path, ...this.settings.recent.filter((p) => p !== path)].slice(0, 12);
      this.saveSettings(); this.say('Saved.');
      return true;
    } catch (e) { this.say('Not saved: ' + (e as Error).message, true); return false; }
  }

  // ---- settings and game
  async start() {
    this.settings = await window.api.settings();
    this.prefs = { ...structuredClone(DEFAULTS), ...(this.settings.prefs as Partial<Prefs> | undefined) };
    // Four views became the default; settings saved before that switch over once.
    if (!(this.settings.prefs as Partial<Prefs> | undefined)?.version) this.prefs.layout = 'four';
    // The fly camera used to start far too fast.
    if (((this.settings.prefs as Partial<Prefs> | undefined)?.version ?? 0) < 2) { this.prefs.speed = DEFAULTS.speed; this.prefs.version = 2; }
    if (this.prefs.version! < 3) { const old = this.settings.prefs as { lit?: boolean } | undefined; this.prefs.panel = 'outline'; this.prefs.shade = old?.lit === false ? 'textured' : 'lit'; this.prefs.version = 3; }
    // Lighting and the game look became one, so tool textures start out hidden and fog shown.
    if (this.prefs.version! < 4) { if ((this.prefs.shade as string) === 'game') this.prefs.shade = 'lit'; this.prefs.previews = { ...DEFAULTS.previews, ...this.prefs.previews, fog: true }; this.prefs.version = 5; }
    // Version 4 hid the tool textures without being asked to.
    if (this.prefs.version === 4) { this.prefs.hide = this.prefs.hide.filter((h) => h !== 'tools'); this.prefs.version = 5; }
    this.prefs.sculpt = { ...DEFAULTS.sculpt, ...this.prefs.sculpt }; this.prefs.sprinkle = { ...DEFAULTS.sprinkle, ...this.prefs.sprinkle }; this.prefs.mix = { ...DEFAULTS.mix, ...this.prefs.mix }; this.prefs.fav = { ...DEFAULTS.fav, ...this.prefs.fav };
    this.prefs.look = { ...DEFAULTS.look, ...this.prefs.look }; Viewport.fov = this.prefs.look.fov; Viewport.far = this.prefs.far || 60000; this.lib.audio.volume(this.prefs.volume); drawAt(this.prefs.quality); if (this.prefs.zoom !== 1) window.api.setZoom(this.prefs.zoom);
    this.prefs.previews = { ...DEFAULTS.previews, ...this.prefs.previews };
    this.prefs.split = { ...DEFAULTS.split, ...this.prefs.split };
    this.prefs.shapeOpts = { ...DEFAULTS.shapeOpts, ...this.prefs.shapeOpts };
    this.layout(); this.notify();
    if (this.settings.game) await this.openGame(this.settings.game);
  }
  saveSettings() { clearTimeout(this.prefTimer); this.prefTimer = window.setTimeout(() => void window.api.saveSettings({ ...this.settings, prefs: this.prefs }), 300); }
  /** Remembers which maps are open, for the next start. */
  private keepTabs() { const l = this.sheets.filter((s) => s.path && s !== this.sheet).map((s) => s.path!); if (this.sheet.path) l.push(this.sheet.path); if (l.join('|') !== (this.settings.tabs ?? []).join('|')) { this.settings.tabs = l; this.saveSettings(); } }
  set<K extends keyof Prefs>(k: K, v: Prefs[K]) {
    this.prefs = { ...this.prefs, [k]: v };
    if (k === 'hide') this.scene.rebuildAll();
    if (k === 'layout') this.layout();
    if (k === 'shade') for (const x of this.views) x.shade = null;
    if (k === 'look') Viewport.fov = this.prefs.look.fov;
    if (k === 'far') Viewport.far = this.prefs.far || 60000;
    if (k === 'volume') this.lib.audio.volume(this.prefs.volume);
    if (k === 'zoom') window.api.setZoom(this.prefs.zoom);
    if (k === 'quality') { drawAt(this.prefs.quality); this.lampAt = ''; this.resize(); }
    if (k === 'backup') { clearTimeout(this.saveTimer); this.saveTimer = this.prefs.backup && this.doc.dirty ? window.setTimeout(() => { this.saveTimer = 0; void this.autosave(); }, this.prefs.backup * 1000) : 0; }
    this.saveSettings(); this.redraw(); this.notify();
  }
  /** Stars something in a browser, or takes the star off. */
  star(kind: FavKind, name: string) { const f = this.prefs.fav, l = f[kind]; this.set('fav', { ...f, [kind]: l.includes(name) ? l.filter((x) => x !== name) : [...l, name] }); }
  /** The same list with the starred ones first. */
  starFirst(kind: FavKind, list: string[]): string[] { const f = new Set(this.prefs.fav[kind]); return f.size ? [...list.filter((x) => f.has(x)), ...list.filter((x) => !f.has(x))] : list; }
  /** Settings has a tab of its own beside the maps. */
  prefsTab: { open: boolean; front: boolean; page: SettingsPage } = { open: false, front: false, page: 'general' };
  showSettings(page = this.prefsTab.page) { this.prefsTab = { open: true, front: true, page }; this.notify(); }
  closeSettings() { this.prefsTab = { ...this.prefsTab, open: false, front: false }; this.redraw(); this.notify(); }
  /** Whether something other than the map is in front. */
  /** The tools of each open file that has some, by its path. */ readonly fileTools = new Map<string, import('../ui/filetools').FileTool[]>();
  get away() { return this.prefsTab.front || this.project.at !== null; }
  useMaterial(name: string) { const n = name.replace(/\\/g, '/'); this.prefs = { ...this.prefs, material: n, recentMats: [n, ...this.prefs.recentMats.filter((m) => m.toLowerCase() !== n.toLowerCase())].slice(0, 24) }; this.saveSettings(); this.notify(); }
  async openGame(id: string): Promise<boolean> {
    this.loading = 'Loading game files'; this.notify();
    try {
      const g = await window.api.openGame(id);
      this.lib.open(g); this.settings.game = id;
      if (!this.lib.hasMaterial(this.prefs.material)) this.prefs.material = this.lib.materials.find((m) => /^dev\/.*(measuregeneric|graygrid)/.test(m)) ?? this.lib.materials[0] ?? 'dev/dev_measuregeneric01b';
      this.scene.forgetGame(); this.effects.forget(); this.particles.forget(); this.overlays.forget(); this.project.forgetGame(); this.saveSettings(); this.check();
      return true;
    } catch (e) { this.settings.game = undefined; this.say('Could not load that game: ' + (e as Error).message, true); return false; } finally { this.loading = null; this.redraw(); this.notify(); }
  }
  get game(): Game | null { return this.lib.game; }

  // ---- visibility
  isVisible(u: number): boolean {
    if (this.hidden.has(u) || (this.sheet.autoOff.size && this.autoHidden().has(u))) return false;
    const o = this.doc.shown(u);
    if (!o || !o.ed.shown) return false;
    if (o.kind === 'entity' && hiddenIn(this.doc, u)) return false;
    const h = this.prefs.hide;
    if (o.kind === 'solid') {
      if (o.parent !== WORLD) { if (!this.isVisible(o.parent)) return false; }
      else if (h.includes('world')) return false;
      return !(h.includes('tools') && o.sides.every((s) => isTool(s.material)));
    }
    if (!h.length) return true;
    const c = classOf(o), brush = this.doc.kids.has(u);
    if (brush) return !(c.startsWith('trigger_') ? h.includes('triggers') : h.includes('brushEnts'));
    return !(/^prop_/.test(c) ? h.includes('props') : h.includes('points'));
  }
  private autoGone: { of: unknown[]; uids: Set<number> } | null = null;
  private autoHidden() { const of = [this.doc, this.doc.version, this.lib.fgd, this.sheet.autoOff], g = this.autoGone; if (g && g.of.every((x, i) => x === of[i])) return g.uids; const uids = new Set<number>(); for (const x of autoGroups(this.doc, this.lib.fgd)) if (this.sheet.autoOff.has(autoKey(x))) for (const u of x.uids) uids.add(u); this.autoGone = { of, uids }; return uids; }
  get autoOff() { return this.sheet.autoOff; }
  setAutoOff(s: ReadonlySet<string>) { this.sheet.autoOff = s; this.doc.select([...this.doc.selection].filter((u) => this.isVisible(u))); this.scene.rebuildAll(); this.redraw(); this.notify(); }
  hide(uids: Iterable<number>) { for (const u of uids) this.hidden.add(u); this.doc.select([]); this.scene.rebuildAll(); this.redraw(); this.notify(); }
  /** Objects the map file itself hides, and no visgroup can bring back. */
  buried(): number[] {
    const known = new Set<number>(), walk = (v: Visgroup[]) => v.forEach((g) => { known.add(g.id); walk(g.kids); }); walk(this.doc.meta.visgroups);
    const r: number[] = []; for (const o of this.doc.objects.values()) if (!o.ed.shown && (o.hidden || !o.ed.visgroups.some((v) => known.has(v)))) r.push(o.uid); return r;
  }
  showAll() {
    const l = this.buried(); if (l.length) this.doc.edit('Show all hidden', (t) => { for (const u of l) { const o = t.get(u)!; t.set({ ...o, hidden: false, ed: { ...o.ed, shown: true } }); } });
    this.hidden.clear(); this.sheet.autoOff = new Set(); this.scene.rebuildAll(); this.redraw(); this.notify(); }
  members(g: Visgroup): number[] { const ids = new Set<number>(), w = (v: Visgroup) => { ids.add(v.id); v.kids.forEach(w); }; w(g); const r: number[] = []; for (const o of this.doc.objects.values()) if (o.ed.visgroups.some((v) => ids.has(v))) r.push(o.uid); return r; }

  // ---- views
  layout() { this.big = null; const n = this.prefs.layout === 'single' ? 1 : this.prefs.layout === 'split' ? 2 : 4; if (!this.shown.includes(this.active)) this.active = this.views[0]; void n; this.resize(); }
  /** The one view filling the window for now, or null. */
  big: Viewport | null = null;
  toggleBig() { this.big = this.big ? null : this.hover?.vp ?? this.active; if (this.big) this.active = this.big; this.resize(); }
  /** The selected catapults, push triggers and paint sprayers, which can play in the 3D view. */
  get plays() {
    const throws = this.launch.picked(), sprays = this.doc.selectedEntities().filter((e) => /^info_paint_sprayer$/i.test(keyOf(e, 'classname') ?? '')); if (!throws.length && !sprays.length) return null;
    const p = this.prefs.previews;
    return { on: (p.launch && this.launch.playing(throws)) || (p.gel && sprays.some((e) => this.effects.going.has(e.uid))), seen: this.shown.some((v) => !v.flat && this.shadeOf(v) !== 'wire'), throws, sprays };
  }
  play(on: boolean) {
    const l = this.plays; if (!l) return; const p = this.prefs.previews; if (on && ((l.throws.length && !p.launch) || (l.sprays.length && !p.gel))) this.set('previews', { ...p, launch: p.launch || l.throws.length > 0, gel: p.gel || l.sprays.length > 0 });
    this.launch.play(l.throws, on); for (const e of l.sprays) if (on) this.effects.going.add(e.uid); else this.effects.going.delete(e.uid); this.redraw(); this.notify();
  }
  get shown(): Viewport[] { return this.big ? [this.big] : this.views.slice(0, this.prefs.layout === 'single' ? 1 : this.prefs.layout === 'split' ? 2 : 4); }
  shadeOf(v: Viewport): Shade { return (v.shade as Shade | null) ?? this.prefs.shade; }
  private isLit(v: Viewport) { return !v.flat && /^(lit|game)$/.test(this.shadeOf(v)); }
  /** With several 3D views, each keeps its own shading. */
  setShade(v: Viewport, s: Shade) { if (this.shown.some((x) => x !== v && !x.flat)) { v.shade = s; this.redraw(); this.notify(); } else this.set('shade', s); }
  setKind(v: Viewport, k: ViewKind) { v.kind = k; this.redraw(); this.notify(); }
  mount(gl: HTMLCanvasElement, grid: HTMLCanvasElement, over: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas: gl, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace; this.gl.autoClear = false;
    for (const x of ['WEBGL_compressed_texture_s3tc', 'EXT_texture_compression_bptc', 'EXT_texture_compression_rgtc']) this.gl.getContext().getExtension(x);
    gl.addEventListener('webglcontextlost', (e) => { e.preventDefault(); void this.autosave(); });
    gl.addEventListener('webglcontextrestored', () => { this.scene.rebuildAll(); this.redraw(); });
    this.gridC = grid; this.overC = over;
    new ResizeObserver(() => this.resize()).observe(over);
    over.addEventListener('pointerdown', this.pdown); over.addEventListener('pointermove', this.pmove); over.addEventListener('pointerup', this.pup);
    over.addEventListener('pointerleave', () => { this.hover = null; this.redraw(); this.notify(); });
    over.addEventListener('wheel', this.wheel, { passive: false }); over.addEventListener('contextmenu', (e) => e.preventDefault());
    over.addEventListener('dblclick', (e) => { const g = this.gripAt(e); if (g) { const d = DEFAULTS.split, s = this.prefs.split; this.set('split', { x: g.x && this.shown.length > 2 ? d.x : s.x, y: g.y ? d.y : s.y, two: g.x && this.shown.length === 2 ? d.two : s.two }); this.resize(); return; } const p = this.pointer(e); if (!p || this.picking) return; this.tool.dbl?.(p); if (this.tool.id === 'select' && this.doc.selection.size) { const s = this.doc.selectedEntities(); if (!s.some((x) => classOf(x) === 'func_instance')) this.set('props', true); } });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code)); window.addEventListener('blur', () => { this.keys.clear(); });
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) this.flying = false; });
    // Shaders take a while to build. Done here in the background, neither opening a map nor the loading bar has to wait on them.
    const warm = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    for (const m of [surface(0), this.lighting.depth]) warm.add(new THREE.Mesh(g, m));
    AIR.at = (p) => this.bounce.at(p);
    this.warm = this.gl.compileAsync(warm, cam).then(() => g.dispose(), () => {}); this.bounce.warm();
    this.resize(); requestAnimationFrame(this.frame);
  }
  private resize() {
    const c = this.overC;
    if (!c || !this.gl) return;
    const W = c.clientWidth, H = c.clientHeight, r = devicePixelRatio;
    this.gl.setPixelRatio(r * DRAWN.scale); this.gl.setSize(W, H, false);
    for (const k of [this.gridC!, c]) { k.width = Math.round(W * r); k.height = Math.round(H * r); }
    const s = this.shown, G = 2;
    const put = (v: Viewport, x: number, y: number, w: number, h: number) => { v.x = x; v.y = y; v.w = Math.max(1, w); v.h = Math.max(1, h); };
    if (s.length === 1) put(s[0], 0, 0, W, H);
    else if (s.length === 2) { const a = Math.round((W - G) * this.prefs.split.two); put(s[0], 0, 0, a, H); put(s[1], a + G, 0, W - a - G, H); }
    else { const a = Math.round((W - G) * this.prefs.split.x), b = Math.round((H - G) * this.prefs.split.y); s.forEach((v, i) => put(v, i % 2 ? a + G : 0, i > 1 ? b + G : 0, i % 2 ? W - a - G : a, i > 1 ? H - b - G : b)); }
    this.redraw(); this.notify();
  }
  bounds(uids: Iterable<number>): Box { return boundsOf(this.doc, uids, this.scene.entBox); }
  frameAll() { if (this.doc.objects.size) this.frameBox(this.bounds([...this.doc.objects.keys()])); }
  frameSelection() { if (this.doc.selection.size) this.frameBox(this.bounds(this.doc.selection)); else this.frameAll(); }
  /** Brings the selection to the middle of the flat views, and zooms out only when it would not fit. */
  centerFlats() { if (!this.doc.selection.size) { this.frameAll(); return; } const b = this.bounds(this.doc.selection), c = mul(add(b.min, b.max), 0.5), s = boxSize(b); for (const v of this.views) if (v.flat) { const [r, u] = v.axes; if (s[r] * v.zoom > v.w * 0.9 || s[u] * v.zoom > v.h * 0.9 || Math.max(s[r], s[u]) * v.zoom < 6) v.frame(b); else v.center = c; } this.redraw(); }
  center3D() { const b = this.doc.selection.size ? this.bounds(this.doc.selection) : null; if (b) { for (const v of this.views) if (!v.flat) v.frame(b); this.redraw(); } else this.frameAll(); }
  /** Zoom steps on the number keys, 1 being the farthest. */
  /** Places in the 3D view kept under the number keys, for each map. */
  private marks(): Record<string, number[]> { const all = (this.settings.marks ??= {}) as Record<string, Record<string, number[]>>, k = (this.path ?? '').toLowerCase(), l = Object.keys(all); if (!all[k] && l.length > 60) delete all[l[0]]; return (all[k] ??= {}); }
  setMark(n: number) { const v = this.eyes; this.marks()[n] = [...v.eye, v.yaw, v.pitch].map((x) => Math.round(x * 100) / 100); this.saveSettings(); this.say(`View kept. Press ${n} over the 3D view to return.`); }
  toMark(n: number) { const m = this.marks()[n], v = this.eyes; if (!m) return false; v.eye = [m[0], m[1], m[2]]; v.yaw = m[3]; v.pitch = m[4]; this.redraw(); this.notify(); return true; }
  /** Things that clicks pass through. */
  isLocked(u: number) { if (this.locked.has(u)) return true; const o = this.locked.size ? this.doc.objects.get(u) : null; return o?.kind === 'solid' && this.locked.has(o.parent); }
  zoomStep(n: number) { const v = this.hover?.vp.flat ? this.hover.vp : this.active; if (!v.flat) return false; v.zoom = 2 ** (n - 6); this.redraw(); this.notify(); return true; }
  frameBox(b: Box) { this.project.leave(); for (const v of this.views) v.frame(b); this.redraw(); }
  goTo(uids: number[]) { const u = uids.filter((x) => this.doc.objects.has(x)); if (!u.length) return; this.project.leave(); if (this.tool.id !== 'select') this.setTool('select'); this.doc.select(u.map((x) => { const o = this.doc.objects.get(x)!; return o.kind === 'solid' && o.parent !== WORLD && u.length === 1 ? x : x; })); this.frameSelection(); }

  readonly hotspots = new Hotspots(this);
  /** Selected things falling and coming to rest. */
  readonly falling = new Falling(this);
  /** Attaching things to other things, or to points on their models. */
  readonly ties = new Attach(this);
  /** A window that shows the map from its own camera. Meanwhile the views behind it are a still picture. */
  private inset: { v: Viewport; out: HTMLCanvasElement; still: HTMLCanvasElement } | null = null;
  private get drawn(): Viewport[] { return this.inset ? [this.inset.v] : this.shown; }
  private copyTo(out: HTMLCanvasElement, w: number, h: number, layers: HTMLCanvasElement[]) {
    const r = devicePixelRatio, c = out.getContext('2d')!; w = Math.round(w * r); h = Math.round(h * r); if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
    for (const l of layers) c.drawImage(l, 0, 0, l === this.gl!.domElement ? w * l.width / this.overC!.width : w, l === this.gl!.domElement ? h * l.height / this.overC!.height : h, 0, 0, w, h);
  }
  openInset(v: Viewport, out: HTMLCanvasElement): () => void {
    const over = this.overC!, still = document.createElement('canvas'); this.scene.update(); this.draw(); this.copyTo(still, over.clientWidth, over.clientHeight, [this.gridC!, this.gl!.domElement, over]); still.setAttribute('aria-hidden', 'true'); over.after(still);
    const own = this.inset = { v, out, still }; this.scene.calm = true; this.film.reset(); this.redraw();
    return () => { still.remove(); if (this.inset !== own) return; this.inset = null; this.scene.calm = false; this.film.reset(); this.redraw(); };
  }
  /** The computer is set to show less movement, so lights do not flicker. */
  private calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private frame = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.nav?.kind === 'look' || this.flying || this.walking) this.fly(dt);
    if (this.falling.on) this.falling.tick(dt);
    // Moving textures: up to 30 times a second, less when a map is slow to draw, and never in the background.
    if (this.gl && this.drawn.some((v) => !v.flat && this.shadeOf(v) !== 'wire') && now - this.motionAt > this.motionGap && (document.hasFocus() || [...PAGES].some((d) => d.hasFocus())) && this.drawn.some((v) => !v.flat)) { this.motionAt = now; const a = this.prefs.previews.motion && this.lib.tick(now / 1000), q = this.lib.playAll(this.scene.animated(), now / 1000, this.prefs.previews.props), b = (this.particles.carry((u) => this.scene.rides(u), (u) => this.scene.ride(u)), this.particles).tick(now / 1000, this.drawn.find((v) => !v.flat)!.eye); if (q) this.poses++; if (a || b || q || (this.effects.moving && this.prefs.previews.effects && this.prefs.previews.motion) || this.effects.gel.moving || this.launch.moving) this.dirty = true; if (this.lighting.flicker(this.prefs.previews.flicker && !this.calmMotion.matches ? now / 1000 : null) && this.drawn.some((v) => this.isLit(v))) this.dirty = true; }
    if (this.dirty && this.gl) {
      this.dirty = false;
      const t0 = performance.now();
      try { this.scene.early = this.prefs.previews.start; if (this.scene.update()) this.lighting.touched(); { const w = this.scene.air().wind; WIND.value.x = w[0]; WIND.value.y = w[1]; } this.effects.update(this.doc, this.prefs.previews.effects); this.effects.gelNow(this.doc, this.prefs.previews.gel); this.launch.update(this.prefs.previews.launch); this.launch.carry(); this.scene.carry(); this.effects.carry(); this.playParticles(); this.overlays.update(this.doc); this.overlays.show(this.tools.overlay.ghost = this.tools.overlay.aim(), this.doc); const more = this.light(now); this.draw(); this.motionGap = Math.max(33, (performance.now() - t0) * 4); if (more) this.dirty = true; } catch (e) { console.error(e); }
    }
    requestAnimationFrame(this.frame);
  };
  private mirrors = new Mirrors(); private monitors = new Monitors(); private pond = new Pond(); private panes = new Panes(); private film = new Film(() => this.redraw()); private tone = new Tone();
  private playParticles() {
    const three = this.drawn.filter((v) => !v.flat), on = this.prefs.previews.effects && (three.length ? three.some((v) => this.shadeOf(v) !== 'wire') : this.prefs.shade !== 'wire'), p = this.particles; if (p.root.parent !== this.scene.root) this.scene.root.add(p.root); p.root.visible = on;
    p.sync(this.doc, (u) => on && this.scene.visible(u), { map: this.scene.mapPath, drag: this.scene.dragging, moving: this.scene.moving, stamp: `${this.doc.version}|${this.scene.shape}|${this.scene.seen}|${on}` });
  }
  /** Draws without the mirror picture in water, which only fits the main view. */
  private pondOff(f: () => void) { const at = WATER.uPoolAt.value, w = at.w; at.w = 0; try { f(); } finally { at.w = w; } }
  /** What the map's own tonemap controller is told when the map starts. */
  private exposure(): Exposure { return this.tone.look(this.effects.start, this.eyes.eye, (u, p) => this.touches(u, p), this.strata); }
  /** Whether a player whose eyes are here touches a brush entity. */
  private touches(uid: number, eye: Vec3): boolean {
    for (const k of this.doc.kids.get(uid) ?? []) { const s = this.doc.objects.get(k); if (s?.kind !== 'solid') continue; const g = geoOf(s); for (const z of [0, 32, 64]) if (g.planes.every((q) => dot(q.n, [eye[0], eye[1], eye[2] - z]) <= q.d + 16 * (Math.abs(q.n[0]) + Math.abs(q.n[1])))) return true; }
    return false;
  }
  /** Goes up when an animated prop takes another pose. */ private poses = 0;
  private lamps: ReturnType<MapScene['lights']> = { lights: [], sun: null };
  /** Community Edition softens light at an angle; the first Portal 2 does not. */
  private get strata() { return /p2ce|strata|momentum|revolution/i.test((this.game?.dir ?? '') + (this.game?.exe ?? '')); }
  /** Keeps lights and shadows up to date. True while shadows are still being drawn. */
  private light(now: number): boolean {
    const v = this.drawn.find((x) => this.isLit(x));
    if (!v) { this.bounce.pause(); this.lampAt = ''; return false; }
    const drag = this.scene.dragging, rode = this.scene.lampStamp(), at = this.scene.block + '|' + this.scene.shape + '|' + (drag?.join() ?? '') + '|' + this.lib.shown + '|' + rode;
    if (at !== this.lampAt) {
      if (!this.lampAt.startsWith(this.scene.block + '|')) { this.lighting.geometry(now); this.lighting.touched(); }
      this.lampAt = at;
      this.lamps = this.scene.lights(drag); this.lighting.set(this.lamps.lights, this.lamps.sun, (m) => this.lib.picture(m));
      LIGHT.uBend.value = this.strata ? 1 : 0;
      this.bounce.touch(now, !!drag || !!rode);
    }
    // While something is dragged, only the light moves; the room follows when it is dropped.
    this.bounce.update(now, this.scene, this.lib, this.lamps.lights, this.lamps.sun, this.strata);
    const more = this.lighting.shadows(this.gl!, this.scene.root, v.eye, now); this.lighting.drops(this.gl!, this.scene.root, v.eye, this.prefs.previews.drops ? this.scene.air().drop : null, `${this.scene.shape}|${this.scene.seen}|${this.poses}|${drag?.join() ?? ''}|${this.lib.work.done}`);
    return more;
  }
  private draw() {
    const own = this.inset; if (own) { const W = this.overC!.clientWidth, H = this.overC!.clientHeight, w = own.out.clientWidth || 1, h = own.out.clientHeight || 1, k = Math.min(1, W / w, H / h); own.v.x = own.v.y = 0; own.v.w = w * k; own.v.h = h * k; }
    const gl = this.gl!, r = devicePixelRatio, /** Pixels of the 3D picture, which may be coarser than the screen. */ q = gl.getPixelRatio(), H = this.overC!.clientHeight, css = getComputedStyle(document.documentElement);
    const g = this.gridC!.getContext('2d')!, o = this.overC!.getContext('2d')!;
    for (const c of [g, o]) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); }
    gl.setScissorTest(false); gl.setClearColor(0, 0); gl.clear(); gl.setScissorTest(true);
    for (const v of this.drawn) {
      for (const c of [g, o]) { c.save(); c.setTransform(r, 0, 0, r, v.x * r, v.y * r); c.beginPath(); c.rect(0, 0, v.w, v.h); c.clip(); }
      g.fillStyle = css.getPropertyValue(v.flat ? '--view2d' : '--view3d'); g.fillRect(0, 0, v.w, v.h);
      if (v.flat) this.tracing.draw(g, v); if (v.flat && this.prefs.showGrid) this.drawGrid(g, v, css);
      gl.setViewport(v.x, H - v.y - v.h, v.w, v.h); gl.setScissor(v.x, H - v.y - v.h, v.w, v.h);
      GHOST.value = v.flat ? 1 : 0;
      const shade = v.flat ? 'textured' : this.shadeOf(v), /** The game's own light, water, glass and brightness. Without any lights there is only the texture. */ lit = (shade === 'lit' || shade === 'game') && this.lighting.active, game = lit, /** Only what a player would see, plus whatever is selected. */ clean = shade === 'game', wire = shade === 'wire';
      SHADE.value = shade === 'slopes' ? 3 : wire ? 2 : shade === 'plain' || shade === 'luxels' ? 1 : 0;
      if (wire) this.scene.wire(true);
      if (lit) this.lighting.on();
      const looks = !v.flat && (shade === 'lit' || shade === 'game' || shade === 'textured'), fog = looks && this.prefs.previews.fog;
      if (clean) this.scene.forGame();
      if (game) { this.scene.forGame(); this.pond.reflect(gl, this.scene.root, v, `${this.scene.shape}|${this.lib.work.done}|${this.scene.seen}|${this.scene.dragging?.join() ?? ''}`, Math.round(v.w * q), Math.round(v.h * q), (m) => { const s = this.effects.sky(gl, m, this.doc, fog, true); this.effects.fog(fog ? m : null); return () => { if (s) this.effects.hideSky(false); }; }); }
      WATER.uPoolAt.value.w *= game ? 1 : 0;
      if (looks && shade !== 'textured') {
        const w = Math.round(v.w * q), h = Math.round(v.h * q), hdr = HDR.value; HDR.value = game ? 1 : 0;
        this.panes.take(gl, this.scene.root, v.camera(wire, game), `${this.scene.shape}|${this.lib.work.done}|${this.scene.seen}|${this.scene.dragging?.join() ?? ''}|${this.particles.kinds}`, game ? 0 : v.x * q, game ? 0 : (H - v.y - v.h) * q, w, h, () => { const s = this.prefs.previews.sky && this.effects.sky(gl, v, this.doc, fog, game); this.effects.fog(fog ? v : null); return () => { this.effects.fog(null); if (s) this.effects.hideSky(false); }; });
        HDR.value = hdr; gl.setViewport(v.x, H - v.y - v.h, v.w, v.h); gl.setScissor(v.x, H - v.y - v.h, v.w, v.h);
      }
      if (game && v === this.drawn.find((x) => this.isLit(x))) {
        const spots = this.scene.cubes(), settled = !this.lib.waiting && !this.scene.dragging;
        if (settled && this.mirrors.step(gl, v.eye, spots, `${this.scene.shape}|${this.scene.seen}|${this.bounce.stats?.ms}|${LIGHT.uGridOn.value}|${this.lib.work.done}`, performance.now(), (m) => { this.lighting.steady(() => this.pondOff(() => { const s = this.effects.sky(gl, m, this.doc, fog, true); this.effects.fog(fog ? m : null); gl.render(this.scene.root, m.camera(false, true)); this.effects.fog(null); if (s) this.effects.hideSky(false); })); })) this.redraw();
        this.film.measure(gl, v.eye, `${this.scene.shape}|${this.lib.work.done}|${this.scene.seen}|${this.doc.version}|${this.bounce.stats?.ms}|${LIGHT.uGridOn.value}`, this.exposure(), (m) => this.lighting.steady(() => { const s = this.prefs.previews.sky && this.effects.sky(gl, m, this.doc, fog, true); this.effects.fog(fog ? m : null); gl.render(this.scene.root, m.camera(false, true)); this.effects.fog(null); if (s) this.effects.hideSky(false); }));
        gl.setScissorTest(true); gl.setViewport(v.x, H - v.y - v.h, v.w, v.h); gl.setScissor(v.x, H - v.y - v.h, v.w, v.h);
      }
      if (looks && this.lib.screens && v === this.drawn.find((x) => !x.flat)) {
        if (!clean) this.scene.forGame();
        this.monitors.step(gl, v.eye, this.prefs.previews.screens ? this.scene.screens() : [], performance.now(), `${this.scene.shape}|${this.lib.work.done}|${this.scene.seen}|${this.bounce.stats?.ms}|${LIGHT.uGridOn.value}|${lit}`, v.w / v.h, (m, cam) => this.pondOff(() => { const s = this.prefs.previews.sky && this.effects.sky(gl, m, this.doc, fog, true); this.effects.fog(fog && cam.fog ? m : null, cam.fog); gl.render(this.scene.root, m.camera(false, true)); this.effects.fog(null); if (s) this.effects.hideSky(false); }), (a, b) => this.film.develop(gl, a, b));
        gl.setScissorTest(true); gl.setClearColor(0, 0); gl.setViewport(v.x, H - v.y - v.h, v.w, v.h); gl.setScissor(v.x, H - v.y - v.h, v.w, v.h);
      }
      if (game) { this.film.begin(gl, Math.round(v.w * q), Math.round(v.h * q)); }
      const sky = looks && this.prefs.previews.sky && this.effects.sky(gl, v, this.doc, fog, game);
      this.effects.fog(fog ? v : null);
      if (this.around) { if (lit) this.lighting.off(); this.around.ghost.draw(gl, v.camera(wire), true, v.flat); if (lit) this.lighting.on(); GHOST.value = v.flat ? 1 : 0; }
      const bare = !v.flat && this.prefs.hide.includes('tools'); if (bare) this.lib.showTools(false);
      { const c = v.camera(wire, game || clean); if (game && !clean) c.layers.enable(LAYER_EDIT); if (game) this.scene.clearWindows(c); this.scene.fadeProps(clean ? v.eye : null); const floor = !v.flat && !clean && !own && this.prefs.grid3; if (floor) { if (this.doc.selection.size && !this.scene.dragging) { const z = this.bounds(this.doc.selection).min[2]; if (Number.isFinite(z)) this.groundZ = z; } this.ground.place(v.eye, this.groundZ, this.prefs.grid); this.scene.root.add(this.ground.mesh); } const lux = shade === 'luxels'; if (lux) { this.lux.update(`${this.scene.shape}|${this.scene.seen}`, () => [...this.doc.objects.values()].filter((x): x is Solid => x.kind === 'solid' && this.isVisible(x.uid))); this.scene.root.add(this.lux.mesh); } gl.render(this.scene.root, c); if (floor) this.scene.root.remove(this.ground.mesh); if (lux) this.scene.root.remove(this.lux.mesh); this.scene.clearWindows(null); }
      if (bare) this.lib.showTools(true);
      const held = this.tools.prefab.ghost; if (held && this.hover && this.tool.id === 'prefab' && (v === this.hover.vp || v.flat)) { if (lit) this.lighting.off(); held.at = this.tools.prefab.spot(this.hover); held.draw(gl, v.camera(wire), false, v.flat); if (lit) this.lighting.on(); GHOST.value = v.flat ? 1 : 0; }
      // Many copies would be slow to draw whole, so later ones are only outlines.
      const gap = this.tool.id === 'barrier' && this.hover && (v === this.hover.vp || v.flat) ? this.tools.barrier.shown(this.hover) : null; if (gap) { if (lit) this.lighting.off(); gap.draw(gl, v.camera(wire), false, v.flat); if (lit) this.lighting.on(); GHOST.value = v.flat ? 1 : 0; }
      const row = this.tool.id === 'path' ? this.tools.path.ghost : null; if (row) { if (lit) this.lighting.off(); for (const m of this.tools.path.copies().slice(0, 48)) { row.at = m; row.draw(gl, v.camera(wire), false, v.flat); } if (lit) this.lighting.on(); GHOST.value = v.flat ? 1 : 0; }
      if (game) this.film.end(gl, v.x, H - v.y - v.h, v.w, v.h, this.exposure(), this.prefs.previews.effects ? this.effects.grade(v.eye) : null);
      // Outlines and icons of what is selected go on top of the finished picture.
      if ((game || clean) && !own && this.doc.selection.size) { const c = v.camera(wire, true); c.layers.set(0); gl.render(this.scene.selected, c); }
      this.panes.off(); this.effects.fog(null); if (sky) this.effects.hideSky(false);
      if (wire) this.scene.wire(false);
      SHADE.value = 0;
      if (lit) this.lighting.off();
      GHOST.value = 0; // Model previews share these materials.
      if (own) { for (const c of [g, o]) c.restore(); this.copyTo(own.out, v.w, v.h, [this.gridC!, gl.domElement]); return; }
      labelsOn(v);
      if (v.flat && this.prefs.names) this.drawNames(o, v);
      if (this.prefs.showLinks && !clean) this.drawLinks(o, v);
      this.tools.select.helpers.draw(o, v); this.launch.draw(o, v); drawNotes(this, o, v); this.tool.draw?.(o, v); this.drawDirections(o, v);
      if (this.picking && this.aim) this.drawAim(o, v); this.ties.draw(o, v); this.faces.draw(o, v);
      if (this.prefs.marker && !v.flat) this.drawAxes(o, v); if (shade === 'slopes') this.drawSlopeKey(o, v);
      for (const c of [g, o]) c.restore();
    }
  }
  /** Names in the flat views, left out where they would run into each other. */
  private drawNames(o: CanvasRenderingContext2D, v: Viewport) {
    const [r, u] = v.axes, d = this.doc, used: [number, number, number, number][] = [], l = d.entities().filter((e) => keyOf(e, 'targetname') && this.isVisible(e.uid)).sort((a, b) => +d.selection.has(b.uid) - +d.selection.has(a.uid));
    o.font = '12px "Segoe UI", sans-serif';
    for (const e of l) {
      const b = this.bounds([e.uid]); if (!Number.isFinite(b.min[0])) continue; const c = boxCenter(b), s = v.project(c), t = v.project(b.max)!, t2 = v.project(b.min)!; if (!s || s[0] < 0 || s[1] < 0 || s[0] > v.w || s[1] > v.h || (b.max[r] - b.min[r] + b.max[u] - b.min[u]) * v.zoom < 6) continue;
      const n = keyOf(e, 'targetname')!, w = o.measureText(n).width / 2 + 3, y = Math.max(t[1], t2[1]) + 10; if (used.some((x) => s[0] - w < x[2] && s[0] + w > x[0] && y - 8 < x[3] && y + 8 > x[1])) continue; used.push([s[0] - w, y - 8, s[0] + w, y + 8]); label(o, n, s[0], y);
    }
  }
  readonly tracing = new Tracing(this);
  private lux = new LuxGrid(); private ground = new Ground(); private groundZ = 0;
  private drawGrid(g: CanvasRenderingContext2D, v: Viewport, css: CSSStyleDeclaration) {
    const [r, u] = v.axes;
    let step = this.prefs.grid;
    while (step * v.zoom < 8) step *= 2;
    const x0 = v.center[r] - v.w / 2 / v.zoom, x1 = v.center[r] + v.w / 2 / v.zoom, y0 = v.center[u] - v.h / 2 / v.zoom, y1 = v.center[u] + v.h / 2 / v.zoom;
    const pass = (s: number, color: string, skip: (n: number) => boolean) => {
      g.strokeStyle = color; g.lineWidth = 1; g.beginPath();
      for (let i = Math.ceil(x0 / s); i * s <= x1; i++) if (!skip(i * s)) { const x = Math.round(v.w / 2 + (i * s - v.center[r]) * v.zoom) + 0.5; g.moveTo(x, 0); g.lineTo(x, v.h); }
      for (let i = Math.ceil(y0 / s); i * s <= y1; i++) if (!skip(i * s)) { const y = Math.round(v.h / 2 - (i * s - v.center[u]) * v.zoom) + 0.5; g.moveTo(0, y); g.lineTo(v.w, y); }
      g.stroke();
    };
    const major = Math.max(64, step * 8), ink = this.prefs.gridInk, strong = ink === 'strong'; if (ink === 'faint') g.globalAlpha = 0.5;
    pass(step, css.getPropertyValue(strong ? '--grid2' : '--grid1'), (n) => n % major === 0);
    if (strong) g.globalAlpha = 0.6; pass(major, css.getPropertyValue(strong ? '--grid3' : '--grid2'), (n) => n === 0); g.globalAlpha = 1;
    pass(1e9, css.getPropertyValue('--grid3'), (n) => n !== 0);
  }
  /** The entity to use when picking: the nearest one, but not the one being edited and nothing behind a real wall. */
  entityAt(p: Pointer): Entity | null {
    for (const h of p.vp.flat ? this.tools.select.flatPick(p).map((uid) => ({ uid, face: -1 })) : this.pickAll(p)) {
      let o = this.doc.objects.get(h.uid);
      if (o?.kind === 'solid') {
        if (o.parent === WORLD) { if (!p.vp.flat && !/^tools[\\/]/i.test(o.sides[h.face ?? 0]?.material ?? '')) return null; continue; }
        o = this.doc.objects.get(o.parent);
      }
      if (o?.kind === 'entity' && !this.doc.selection.has(o.uid)) return o;
    }
    return null;
  }
  /** What the colors in the slopes view say. */
  private drawSlopeKey(c: CanvasRenderingContext2D, v: Viewport) {
    c.save(); c.font = '13px "Segoe UI", sans-serif'; c.textBaseline = 'middle'; let x = 16; const y = v.h - 20;
    for (const [ink, t] of [['#5cb06c', 'Can stand'], ['#ec8a2e', 'Slides off']] as const) { const w = c.measureText(t).width; c.fillStyle = 'rgba(0,0,0,.65)'; c.fillRect(x - 8, y - 12, w + 36, 24); c.fillStyle = ink; c.fillRect(x, y - 6, 12, 12); c.fillStyle = '#fff'; c.fillText(t, x + 20, y); x += w + 44; } c.restore();
  }
  /** Which way the map's axes point as seen from here, and where the camera is. */
  private drawAxes(c: CanvasRenderingContext2D, v: Viewport) {
    if (v.w < 220 || v.h < 180) return;
    const at = [52, v.h - 52], ink = ['#ff6b6f', '#5fcf73', '#6ba8ff'], far = [0, 1, 2].map((i) => { const a: Vec3 = [0, 0, 0]; a[i] = 1; return { i, x: at[0] + dot(a, v.right) * 30, y: at[1] - dot(a, v.up) * 30, z: dot(a, v.forward) }; }).sort((a, b) => b.z - a.z);
    c.save(); c.lineCap = 'round'; c.font = '600 12px "Segoe UI", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    // An axis that points away from the viewer goes first, so nearer ones cover it.
    for (const { i, x, y } of far) {
      const dx = x - at[0], dy = y - at[1], l = Math.hypot(dx, dy), k = l > 1 ? (l + 11) / l : 0, tx = at[0] + dx * k, ty = at[1] + dy * k;
      for (const [w, s] of [[5, 'rgba(0,0,0,.6)'], [2.5, ink[i]]] as const) { c.lineWidth = w; c.strokeStyle = s; c.beginPath(); c.moveTo(at[0], at[1]); c.lineTo(x, y); c.stroke(); }
      c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.75)'; c.fillStyle = ink[i]; c.strokeText('XYZ'[i], tx, ty); c.fillText('XYZ'[i], tx, ty);
    }
    c.textAlign = 'left'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.75)'; let x = 104;
    v.eye.forEach((n, i) => { const s = String(Math.round(n)); c.fillStyle = ink[i]; c.strokeText(s, x, at[1]); c.fillText(s, x, at[1]); x += c.measureText(s).width + 12; });
    c.restore();
  }
  private drawAim(c: CanvasRenderingContext2D, v: Viewport) {
    const e = this.aim!, k = boxCorners(this.bounds([e.uid]));
    c.strokeStyle = '#ffd34d'; c.lineWidth = 2; c.beginPath();
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (k[i].filter((q, a) => q !== k[j][a]).length === 1) { const l = v.projectLine(k[i], k[j]); if (l) { c.moveTo(l[0], l[1]); c.lineTo(l[2], l[3]); } }
    c.stroke();
    const h = this.hover, n = keyOf(e, 'targetname');
    if (h?.vp === v) this.label(c, n ? `${n} (${classOf(e)})` : classOf(e), h.x + 14, h.y + 18, 'left');
  }
  private label(c: CanvasRenderingContext2D, s: string, x: number, y: number, align: CanvasTextAlign = 'center') {
    c.font = '12px "Segoe UI", sans-serif'; c.textAlign = align; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.75)'; c.fillStyle = '#fff'; c.strokeText(s, x, y); c.fillText(s, x, y);
  }
  /** Arrows for keys that hold a direction, such as where a faith plate launches or a door opens. */
  private drawDirections(c: CanvasRenderingContext2D, v: Viewport) {
    const sel = this.doc.selectedEntities();
    if (sel.length > 12) return;
    for (const e of sel) for (const p of this.lib.cls(classOf(e))?.props ?? []) {
      const k = p.name.toLowerCase();
      // An entity's own angles already show in how it is turned, so they only get an arrow while being edited.
      if (p.type !== 'angle' || (k === 'angles' && this.turning !== k) || (k === 'launchdirection' && this.launch.aimed(e))) continue;
      const val = keyOf(e, p.name) || p.def;
      if (!val) continue;
      const b = this.bounds([e.uid]), a = mul(add(b.min, b.max), 0.5), dir = aimOf(val), long = Math.max(72, Math.max(...boxSize(b)) * 0.5 + 56), room = Math.min(v.w, v.h) * 0.32;
      let l = v.projectLine(a, add(a, mul(dir, long)));
      // Zoomed in, a shorter arrow keeps its tip on screen.
      for (let i = 0, k = long; i < 4 && l && Math.hypot(l[2] - l[0], l[3] - l[1]) > room * 1.05; i++) l = v.projectLine(a, add(a, mul(dir, k *= room / Math.hypot(l[2] - l[0], l[3] - l[1]))));
      if (!l) continue;
      const [x0, y0, x1, y1] = l, t = Math.atan2(y1 - y0, x1 - x0), name = p.label.replace(/\s*\(.*\)$/, '');
      for (const [color, w] of [['rgba(0,0,0,.6)', 6], ['#ffd34d', 3]] as const) {
        c.strokeStyle = c.fillStyle = color; c.lineWidth = w; c.beginPath();
        // Straight at or away from the viewer there is no line to draw, so it becomes a ring.
        if (Math.hypot(x1 - x0, y1 - y0) < 8) { c.arc(x0, y0, 9, 0, 7); c.stroke(); continue; }
        c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
        const h = w === 6 ? 16 : 13; c.beginPath(); c.moveTo(x1 + Math.cos(t) * h * 0.6, y1 + Math.sin(t) * h * 0.6); c.lineTo(x1 + Math.cos(t + 2.5) * h, y1 + Math.sin(t + 2.5) * h); c.lineTo(x1 + Math.cos(t - 2.5) * h, y1 + Math.sin(t - 2.5) * h); c.fill();
      }
      this.label(c, `${name}: ${compass(val) ?? 'custom'}`, x1, y1 + (y1 < y0 ? -18 : 20));
    }
  }
  /** Lines from selected entities to whatever they fire at, and from whatever fires at them. */
  private drawLinks(c: CanvasRenderingContext2D, v: Viewport) {
    const sel = this.doc.selectedEntities();
    if (!sel.length || sel.length > 12) return;
    const mid = (e: Entity): Vec3 => { const b = this.bounds([e.uid]); return mul(add(b.min, b.max), 0.5); };
    const arrow = (a: Vec3, b: Vec3, color: string) => {
      const l = v.projectLine(a, b);
      if (!l) return;
      const [x0, y0, x1, y1] = l, t = Math.atan2(y1 - y0, x1 - x0), mx = x0 + (x1 - x0) * 0.6, my = y0 + (y1 - y0) * 0.6;
      if (Math.hypot(x1 - x0, y1 - y0) < 6) return;
      c.strokeStyle = c.fillStyle = color; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      c.beginPath(); c.moveTo(mx + Math.cos(t) * 7, my + Math.sin(t) * 7); c.lineTo(mx + Math.cos(t + 2.5) * 7, my + Math.sin(t + 2.5) * 7); c.lineTo(mx + Math.cos(t - 2.5) * 7, my + Math.sin(t - 2.5) * 7); c.fill();
    };
    for (const e of sel) {
      const from = mid(e), seen = new Set<number>(), name = keyOf(e, 'targetname')?.toLowerCase();
      for (const o of e.outputs) for (const t of this.doc.named(o.target)) if (!seen.has(t.uid) && t !== e && seen.size < 60) { seen.add(t.uid); arrow(from, mid(t), '#3fb6a8'); }
      if (name) for (const s of [name, ...(gatesOf(this.doc).main.get(e.uid)?.inputs.map((x) => x.name.toLowerCase()) ?? [])].flatMap((n) => this.sources(n))) if (s !== e && !hiddenIn(this.doc, s.uid)) arrow(mid(s), from, '#d49a3a');
    }
    // The picked connections go on top, with what they do written beside them.
    if (this.marked.length) for (const { from, o } of allLinks(this.doc)) if (this.marked.includes(o)) for (const t of targetsOf(this.doc, from, o)) if (t !== from) {
      const a = mid(from), b = mid(t), l = v.projectLine(a, b);
      arrow(a, b, '#ffffff');
      if (!l || Math.hypot(l[2] - l[0], l[3] - l[1]) < 90) continue;
      const x = l[0] + (l[2] - l[0]) * 0.45, y = l[1] + (l[3] - l[1]) * 0.45 - 12;
      c.font = '12px "Segoe UI", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.75)'; c.fillStyle = '#fff'; const s = `${o.name.replace(/^instance:/, '')} to ${o.input.replace(/^instance:/, '')}`; c.strokeText(s, x, y); c.fillText(s, x, y);
    }
  }
  private srcCache: { v: number; map: Map<string, Entity[]> } | null = null;
  sources(name: string): Entity[] {
    if (this.srcCache?.v !== this.doc.version) {
      const map = new Map<string, Entity[]>();
      for (const e of this.doc.entities()) for (const t of new Set(e.outputs.map((o) => o.target.toLowerCase()))) (map.get(t) ?? map.set(t, []).get(t)!).push(e);
      this.srcCache = { v: this.doc.version, map };
    }
    return this.srcCache.map.get(name.toLowerCase()) ?? [];
  }

  // ---- picking
  pickAll(p: Pointer): Hit[] {
    const { o, d } = p.vp.ray(p.x, p.y), hits: Hit[] = [], clean = !p.vp.flat && this.shadeOf(p.vp) === 'game', bare = !p.vp.flat && (clean || this.prefs.hide.includes('tools'));
    for (const x of this.doc.objects.values()) {
      if (!this.isVisible(x.uid)) continue;
      if (x.kind === 'solid') {
        const s = this.doc.shown(x.uid) as Solid;
        if (!rayBox(o, d, geoOf(s).box, 256)) continue;
        const di = s.sides.findIndex((q) => q.disp);
        if (di >= 0) { const h = this.rayDisp(o, d, s); if (h) hits.push(h); continue; }
        const h = raySolid(o, d, s);
        if (h && !(bare && !this.doc.selection.has(x.uid) && isTool(s.sides[h.face].material))) hits.push({ uid: x.uid, t: h.t, point: add(o, mul(d, h.t)), face: h.face, normal: geoOf(s).planes[h.face].n });
      } else if (isPoint(this.doc, x)) {
        const b = this.scene.entBox(x), t = rayBox(o, d, b, 0);
        if (!t) continue;
        if (isOverlay(x) && this.overlays.pieces.get(x.uid)?.length) { const h = p.vp.flat ? null : this.overlays.ray(x.uid, o, d); if (h) hits.push({ uid: x.uid, t: h.t - 0.05, point: add(o, mul(d, h.t)), normal: h.n }); continue; }
        const v = this.scene.visual(x);
        // What the game view leaves out cannot be clicked there either.
        if (clean && !this.doc.selection.has(x.uid) && classOf(x) !== 'func_instance' && !(v.model && inGame(x))) continue;
        if (v.model && classOf(x) !== 'func_instance' && !p.vp.flat) { const h = rayModel(o, d, v.mat, v.model.mdl.meshes); if (h) hits.push({ uid: x.uid, t: h.t, point: add(o, mul(d, h.t)), normal: h.n }); continue; }
        hits.push({ uid: x.uid, t: classOf(x) === 'func_instance' ? t.t + (t.far - t.t) / 2 : t.t, point: add(o, mul(d, t.t)), normal: t.n });
      }
    }
    // What is too far away to be drawn cannot be clicked either.
    return (p.vp.flat || !this.prefs.far ? hits : hits.filter((h) => h.t <= this.prefs.far)).sort((a, b) => a.t - b.t);
  }
  /** How far a ray gets before it meets a wall. Triggers and clips let it through. */
  rayHit(o: Vec3, d: Vec3, skip?: ReadonlySet<number>): number | null {
    let best: number | null = null;
    for (const x of this.doc.objects.values()) {
      if (x.kind !== 'solid' || skip?.has(x.uid) || !this.isVisible(x.uid) || !rayBox(o, d, geoOf(x).box, 0) || x.sides.every((s) => /^tools[\\/]tools(trigger|clip|playerclip|npcclip|areaportal|hint|skip|invisible|occluder|fizzler|grate)|^effects[\\/](fizzler|laserplane)/i.test(s.material))) continue;
      const h = x.sides.some((s) => s.disp) ? this.rayDisp(o, d, x) : raySolid(o, d, x); if (h && h.t > 0 && (best === null || h.t < best)) best = h.t;
    }
    return best;
  }
  /** The last wall between a point and what is looked at, as the plane it is entered through. */
  wallBefore(o: Vec3, to: Vec3, skip: ReadonlySet<number>): { n: Vec3; d: number } | null {
    const w = sub(to, o), n = len(w), d = mul(w, 1 / n); let last: { n: Vec3; d: number } | null = null, far = 0;
    for (const x of this.doc.objects.values()) {
      if (x.kind !== 'solid' || skip.has(x.uid) || !this.isVisible(x.uid) || x.sides.some((s) => s.disp) || !rayBox(o, d, geoOf(x).box, 0)) continue;
      const h = raySolid(o, d, x); if (h && h.t > far && h.t < n) { const p = geoOf(x).planes[h.face!]; if (p) { far = h.t; last = { n: mul(p.n, -1), d: -p.d + 0.5 }; } }
    }
    return last;
  }
  /** How far below a point the next surface is. */
  rayDown(o: Vec3, skip: ReadonlySet<number>, up = false, /** Gets the way the surface faces. */ out?: { n: Vec3 }): number | null {
    const d: Vec3 = [0, 0, up ? 1 : -1]; let best: number | null = null;
    for (const x of this.doc.objects.values()) {
      if (x.kind !== 'solid' || skip.has(x.uid) || !this.isVisible(x.uid) || x.sides.every((s) => /^tools[\\/]tools(trigger|clip|playerclip|npcclip|areaportal|hint|skip|invisible|occluder)/i.test(s.material))) continue;
      const b = geoOf(x).box; if (o[0] < b.min[0] || o[0] > b.max[0] || o[1] < b.min[1] || o[1] > b.max[1] || ((up ? b.max[2] < o[2] : b.min[2] > o[2]) && !x.sides.some((s) => s.disp))) continue;
      const h = x.sides.some((s) => s.disp) ? this.rayDisp(o, d, x) : raySolid(o, d, x); if (h && h.t >= 0 && (best === null || h.t < best)) { best = h.t; if (out) out.n = ('lean' in h && h.lean) || geoOf(x).planes[h.face!].n; }
    }
    return best;
  }
  /** The nearest brush face that may be changed. */
  pickFree(p: Pointer): Hit | null { return this.pickAll(p).find((x) => x.face !== undefined && !this.isLocked(x.uid)) ?? null; }
  pick(p: Pointer): Hit | null { return this.pickAll(p)[0] ?? null; }
  rayDisp(o: Vec3, d: Vec3, s: Solid): Hit | null {
    const g = geoOf(s);
    let best: Hit | null = null;
    s.sides.forEach((x, i) => {
      if (!x.disp || g.faces[i].length !== 4) return;
      const pts = dispPoints(x.disp, g.faces[i], g.planes[i].n), tr = dispTris(x.disp.power);
      for (let k = 0; k < tr.length; k += 3) { const q = [pts[tr[k]], pts[tr[k + 1]], pts[tr[k + 2]]], t = rayTri(o, d, q[0], q[1], q[2]); if (t !== null && (!best || t < best.t)) { const n = g.planes[i].n, m = norm(cross(sub(q[1], q[0]), sub(q[2], q[0]))); best = { uid: s.uid, t, point: add(o, mul(d, t)), face: i, normal: n, lean: dot(m, n) < 0 ? mul(m, -1) : m }; } }
    });
    return best;
  }

  // ---- input
  setTool(id: ToolId) { if (this.tool.id === id) return; this.tool.leave?.(); this.tool = this.tools[id]; this.tool.enter?.(); this.tools.face.left = []; this.redraw(); this.notify(); }
  private pointer(e: MouseEvent): Pointer | null {
    const r = this.overC!.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top;
    const vp = this.capture || this.nav ? this.active : this.shown.find((v) => X >= v.x && Y >= v.y && X < v.x + v.w && Y < v.y + v.h);
    return vp ? { vp, x: X - vp.x, y: Y - vp.y, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey } : null;
  }
  /** A prefab being dragged in from the panel, which shows where it would land. */
  carry(e: DragEvent, drop = false) { const p = this.pointer(e); this.hover = p; if (p) { this.active = p.vp; if (drop && this.tool.id === 'prefab') this.tools.prefab.up(p); } this.redraw(); this.notify(); }
  /** Which divider between views is under the mouse. */
  private gripAt(e: MouseEvent): { x: boolean; y: boolean } | null {
    const s = this.shown;
    if (s.length < 2 || this.nav || this.capture) return null;
    const r = this.overC!.getBoundingClientRect(), x = Math.abs(e.clientX - r.left - s[0].w - 1) < 5, y = s.length > 2 && Math.abs(e.clientY - r.top - s[0].h - 1) < 5;
    return x || y ? { x, y } : null;
  }
  private slide(e: MouseEvent) {
    const r = this.overC!.getBoundingClientRect(), f = (v: number, size: number) => Math.min(1 - 140 / size, Math.max(140 / size, v / size)), g = this.grip!, p = { ...this.prefs.split };
    if (g.x) p[this.shown.length === 2 ? 'two' : 'x'] = f(e.clientX - r.left, r.width);
    if (g.y) p.y = f(e.clientY - r.top, r.height);
    this.prefs = { ...this.prefs, split: p }; this.resize(); this.saveSettings();
  }
  private pdown = (e: PointerEvent) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (this.faces.on && e.button === 0) { const at = this.pointer(e); if (at) this.faces.click(at); return; }
    if (this.picking && e.button === 0) {
      const at = this.pointer(e), t = at && (this.ties.active ? this.ties.aim(at) : this.entityAt(at));
      if (t) { const f = this.picking; this.picking = this.aim = null; f(t); this.redraw(); this.notify(); } else this.say('There is no other entity here.', true);
      return;
    }
    if (e.button === 0 && !this.flying && (this.grip = this.gripAt(e))) { this.overC!.setPointerCapture(e.pointerId); return; }
    const p = this.pointer(e);
    if (!p || this.nav || this.capture) return;
    this.active = p.vp; this.overC!.setPointerCapture(e.pointerId); this.hover = p;
    if (e.button === 2 || e.button === 1 || (e.button === 0 && this.keys.has('Space'))) this.nav = { kind: !p.vp.flat && e.button !== 1 ? 'look' : 'pan', vp: p.vp, moved: 0, button: e.button };
    if (this.nav?.kind === 'look' && e.altKey) { const v = p.vp, sel = this.doc.selection.size ? boxCenter(this.bounds(this.doc.selection)) : null; this.nav.kind = 'orbit'; this.nav.around = sel ?? this.pick({ ...p, x: v.w / 2, y: v.h / 2 })?.point ?? add(v.eye, mul(v.forward, 256)); }
    else if (e.button === 0) { this.capture = true; this.tool.down?.(p); }
    this.redraw(); this.notify();
  };
  private pmove = (e: PointerEvent) => {
    if (this.flying) { const [dx, dy] = this.moved(e); this.look(this.active, dx, dy); return; }
    if (this.grip) { this.slide(e); return; }
    const over = this.gripAt(e);
    this.overC!.style.cursor = over ? (over.x && over.y ? 'move' : over.x ? 'col-resize' : 'row-resize') : this.picking || this.faces.on ? 'crosshair' : '';
    if (over) return;
    const p = this.pointer(e);
    this.hover = p;
    if (!p) return;
    if (this.nav) {
      const v = this.nav.vp;
      const [mx, my] = this.moved(e);
      this.nav.moved += Math.abs(mx) + Math.abs(my);
      if (this.nav.kind === 'look') {
        // Holding the pointer in place lets the camera keep turning past the edge of the screen.
        if (this.nav.moved >= 4 && !document.pointerLockElement && !this.nav.held) { this.nav.held = true; void Promise.resolve(this.overC!.requestPointerLock()).then(() => { if (!this.nav && !this.flying) document.exitPointerLock(); }, () => {}); }
        this.look(v, mx, my);
      }
      else if (this.nav.kind === 'orbit') { const c = this.nav.around!, d = sub(c, v.eye), k = [dot(d, v.forward), dot(d, v.right), dot(d, v.up)]; this.look(v, mx, my); v.eye = sub(c, add(add(mul(v.forward, k[0]), mul(v.right, k[1])), mul(v.up, k[2]))); }
      else if (v.flat) { const [r, u] = v.axes; v.center = [...v.center]; v.center[r] -= mx / v.zoom; v.center[u] += my / v.zoom; } else v.eye = add(v.eye, add(mul(v.right, -mx * 1.2), mul(v.up, my * 1.2)));
      this.redraw(); return;
    }
    if (this.faces.on) { this.faces.move(p); return; }
    if (this.picking) { const t = this.ties.active ? this.ties.aim(p) : this.entityAt(p); if (t !== this.aim) this.aim = t; this.redraw(); return; }
    this.tool.move?.(p, this.capture);
    this.redraw(); this.notify();
  };
  private pup = (e: PointerEvent) => {
    if (this.grip) { this.grip = null; return; }
    const p = this.pointer(e);
    if (this.nav && e.button === this.nav.button) { const n = this.nav; this.nav = null; if (n.held) document.exitPointerLock(); if (n.button === 2 && n.moved < 4 && !n.used && p) { if (this.tool.right) this.tool.right(p); else this.menuAt = { x: e.clientX, y: e.clientY, flat: p.vp.flat }; } this.redraw(); this.notify(); return; }
    if (e.button === 0 && this.capture) { this.capture = false; if (p) this.tool.up?.(p); this.redraw(); this.notify(); }
  };
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.pointer(e);
    if (!p) return;
    if (this.nav) this.nav.used = true;
    if (this.nav?.kind === 'look' || this.flying) { this.set('speed', Math.round(Math.min(1500, Math.max(30, this.prefs.speed * (e.deltaY < 0 ? 1.12 : 1 / 1.12))))); return; }
    const k = -Math.sign(e.deltaY);
    if (p.vp.flat) p.vp.zoomAt(p.x, p.y, k > 0 ? 1.25 : 0.8); else p.vp.eye = add(p.vp.eye, mul(p.vp.forward, k * this.prefs.look.wheel * (e.shiftKey ? 10 / 3 : 1)));
    this.redraw(); this.notify();
  };
  private lastMove = 0;
  /** How far the mouse really moved. Windows now and then reports one huge false step, which would spin the camera round. */
  private moved(e: PointerEvent): [number, number] {
    const all = e.getCoalescedEvents?.() ?? [];
    let x = 0, y = 0;
    for (const s of all.length ? all : [e]) {
      const most = 15 * Math.min(20, Math.max(8, s.timeStamp - this.lastMove));
      this.lastMove = s.timeStamp;
      if (Math.abs(s.movementX) > most || Math.abs(s.movementY) > most) continue;
      x += s.movementX; y += s.movementY;
    }
    return [x, y];
  }
  look(v: Viewport, dx: number, dy: number) { const l = this.prefs.look, k = 0.18 * l.speed; v.yaw = ((v.yaw - dx * k) % 360 + 360) % 360; v.pitch = Math.max(-89, Math.min(89, v.pitch + dy * (l.invert ? -k : k))); this.redraw(); }
  private fly(dt: number) {
    const v = this.nav?.vp ?? this.active, k = this.keys, s = this.prefs.speed * dt * (k.has('ShiftLeft') ? this.prefs.look.boost : 1) * (this.prefs.look.ease ? 0.35 + 0.65 * this.pace : 1), walk = this.walking && !this.nav && !this.flying;
    const f = +k.has('KeyW') - +k.has('KeyS') + (walk ? +k.has('ArrowUp') - +k.has('ArrowDown') : 0), r = +k.has('KeyD') - +k.has('KeyA'), u = walk ? 0 : +(k.has('KeyE') || k.has('Space')) - +(k.has('KeyQ') || k.has('ControlLeft')), turn = walk ? +k.has('ArrowLeft') - +k.has('ArrowRight') : 0;
    if (turn) { v.yaw = (v.yaw + turn * 90 * dt + 360) % 360; this.redraw(); }
    if (!f && !r && !u) { this.pace = 0; if (!turn) this.walking = false; return; }
    if (this.nav) this.nav.used = true; // so letting go does not open the menu
    this.pace = Math.min(1, this.pace + dt * 3); // eases in, so a tap moves a little
    v.eye = add(v.eye, add(add(mul(v.forward, f * s), mul(v.right, r * s)), [0, 0, u * s])); this.redraw();
  }
  toggleFly() { if (this.flying) { document.exitPointerLock(); this.flying = false; return; } const v = this.shown.find((x) => !x.flat); if (!v) return; this.active = v; this.flying = true; void this.overC!.requestPointerLock(); }
  /** True when the views used the key, so shortcuts should not. */
  keyDown(e: KeyboardEvent): boolean {
    this.keys.add(e.code);
    if (this.faces.on && e.key === 'Escape') { this.faces.stop(); return true; }
    if (this.picking && e.key === 'Escape') { this.picking = this.aim = null; this.notify(); return true; }
    if (this.nav?.kind === 'look' || (this.flying && e.code !== 'KeyZ' && e.code !== 'Escape')) return true;
    if (this.tool.key?.(e)) { this.redraw(); this.notify(); return true; }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && /^Digit\d$/.test(e.code)) { this.setMark(+e.code[5]); return true; }
    if (e.ctrlKey || e.shiftKey || e.altKey) return false;
    const v = this.hover?.vp ?? this.active, arrow = /^Arrow/.test(e.code);
    // The keys drive the 3D camera without holding the mouse, and scroll a flat view.
    if (!v.flat && (arrow || /^Key[WASD]$/.test(e.code))) { this.active = v; this.walking = true; return true; }
    if (v.flat && arrow) { const [r, u] = v.axes, s = 80 / v.zoom; v.center = [...v.center]; if (e.code === 'ArrowLeft') v.center[r] -= s; else if (e.code === 'ArrowRight') v.center[r] += s; else v.center[u] += e.code === 'ArrowUp' ? s : -s; this.redraw(); return true; }
    if (/^Digit\d$/.test(e.code) && (v.flat ? this.zoomStep(+e.code[5] || 10) : this.toMark(+e.code[5]))) return true;
    return false;
  }
  /** True while flying the 3D camera. */
  get moving() { return this.flying || this.walking || this.nav?.kind === 'look'; }
  get busy() { return this.capture; }
  snapTo(v: number) { const g = this.prefs.snap ? this.prefs.grid : 1; return Math.round(v / g) * g + 0; }
  /** The leak line of the last compile, from the file next to the map. */
  async showLeak() { const s = this.sheet, t = await window.api.readBeside(this.path!, '.lin'); if (this.sheet !== s) return; const l = t ? readLeak(t) : []; if (!l.length) { this.say('The last compile left no leak line.'); return; } this.setLeak(l); }
  /** Whether the openings between areas are drawn. */
  portals = false;
  async showPortals() {
    if (this.portals) { this.portals = false; this.scene.setPortals(null); this.redraw(); this.notify(); return; }
    const s = this.sheet, t = await window.api.readBeside(this.path!, '.prt'); if (this.sheet !== s) return; const l = t ? readPortals(t) : []; if (!l.length) { this.say('Compile the map first. A map with a leak has no portals.'); return; }
    this.portals = true; this.scene.setPortals(l); this.redraw(); this.notify();
  }
  setLeak(l: number[][] | undefined) { this.leak = l?.length ? l as Vec3[] : null; this.scene.setLeak(this.leak); this.redraw(); this.notify(); }
}

export function rayBox(o: Vec3, d: Vec3, b: Box, grow: number): { t: number; far: number; n: Vec3 } | null {
  let t0 = -Infinity, t1 = Infinity, ax = 0;
  for (let i = 0; i < 3; i++) {
    const a = b.min[i] - grow, c = b.max[i] + grow;
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < a || o[i] > c) return null; continue; }
    let x = (a - o[i]) / d[i], y = (c - o[i]) / d[i];
    if (x > y) [x, y] = [y, x];
    if (x > t0) { t0 = x; ax = i; }
    if (y < t1) t1 = y;
    if (t0 > t1) return null;
  }
  if (t1 < 0) return null;
  const n: Vec3 = [0, 0, 0]; n[ax] = -Math.sign(d[ax]);
  return { t: Math.max(0, t0), far: t1, n };
}
export function rayTri(o: Vec3, d: Vec3, a: Vec3, b: Vec3, c: Vec3): number | null {
  const e1 = sub(b, a), e2 = sub(c, a), p = cross(d, e2), det = dot(e1, p);
  if (Math.abs(det) < 1e-9) return null;
  const s = sub(o, a), u = dot(s, p) / det;
  if (u < 0 || u > 1) return null;
  const q = cross(s, e1), v = dot(d, q) / det;
  if (v < 0 || u + v > 1) return null;
  const t = dot(e2, q) / det;
  return t > 0 ? t : null;
}
export function rayModel(o: Vec3, d: Vec3, m: Mat, meshes: { pos: Float32Array; index: Uint32Array }[]): { t: number; n: Vec3 } | null {
  const rows = [applyInvT(m, [1, 0, 0]), applyInvT(m, [0, 1, 0]), applyInvT(m, [0, 0, 1])];
  const inv = (v: Vec3): Vec3 => [dot(rows[0], v), dot(rows[1], v), dot(rows[2], v)];
  const lo = inv(sub(o, [m[3], m[7], m[11]])), ld = inv(d);
  let best = Infinity, n: Vec3 = [0, 0, 1];
  for (const g of meshes) {
    const P = g.pos, at = (i: number): Vec3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    for (let i = 0; i < g.index.length; i += 3) { const a = at(g.index[i]), b = at(g.index[i + 1]), c = at(g.index[i + 2]), t = rayTri(lo, ld, a, b, c); if (t !== null && t < best) { best = t; n = applyInvT(m, cross(sub(b, a), sub(c, a))); } }
  }
  if (!Number.isFinite(best)) return null;
  const l = Math.hypot(...n) || 1;
  return { t: best, n: mul(n, (dot(n, d) > 0 ? -1 : 1) / l) };
}
export { applyPoint };
