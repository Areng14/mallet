import { anglesOf, copyText, isPoint, newEntity, originOf, pasteInto, transformObj } from '../core/doc';
import { dispPoints } from '../core/disp';
import { leans, dab, ground, makeTerrain, rim, roundCorner, type Sculpt, sew } from '../core/terrain';
import { relink, track } from '../core/carve';
import { about, add, anglesToMat, compose, applyPoint, type Box, boxCenter, boxCorners, boxSize, cross, dist, dot, IDENT, len, type Mat, matToAngles, mul, norm, parseVec, rotation, scaling, snap, sub, tilted, translation, type Vec3, vecStr } from '../core/math';
import { flatArea, middle, scaleAt, slide, turnAt } from '../core/texture';
import { classOf, type Entity, keyOf, type Obj, type Side, type Solid, withKey } from '../core/model';
import { misfit } from '../core/propuse';
import { childrenOf } from '../core/family';
import { buildMade, type Live, type Made, remember, resizeRoom, shapeOf } from '../core/reshape';
import { growFrom } from '../core/craft';
import { clipSolid, faceAxes, geoOf, hullSolid, planeOf, pushFace, worldAxes } from '../core/solid';
import { readVMF } from '../core/vmf';
import { isBrushClass } from '../core/fgd';
import { isEven, sayText } from '../core/resize';
import { faceMid, SCALE, scaleOf, type Tied, tie, type Turned, turnedMat, untie } from './anchor';
import { isOverlay, readOverlay, riders, under, writeOverlay } from '../core/overlay';
import type { Editor, Hit, Pointer } from './editor';
import { Helpers } from './helpers';
import { Outline } from './outline';
import { OverlayTool } from './overlaytool';
import { BOX_EDGES } from './scene';
import { SprinkleTool } from './sprinkle';
import { PrefabTool } from './prefabs';
import { cornerAt, MeasureTool } from './measure';
import { AreaTool } from './areatool';
import { PathTool } from './pathtool';
import { BarrierTool } from './barriertool';
import { CurveTool } from './curvetool';
import { NoteTool } from './notes';
import { AutoTexture } from './mixtool';
import { closestOnAxis, rayPlane, type Viewport } from './viewport';

export type ToolId = 'camera' | 'select' | 'brush' | 'entity' | 'face' | 'clip' | 'vertex' | 'overlay' | 'sculpt' | 'sprinkle' | 'prefab' | 'measure' | 'area' | 'path' | 'curve' | 'barrier' | 'note';
export interface Tool {
  id: ToolId;
  enter?(): void; leave?(): void; docChanged?(): void;
  down?(p: Pointer): void; move?(p: Pointer, held: boolean): void; up?(p: Pointer): void; right?(p: Pointer): void; dbl?(p: Pointer): void;
  key?(e: KeyboardEvent): boolean; draw?(c: CanvasRenderingContext2D, v: Viewport): void;
}
export const ACCENT = '#ff6a3d', AXIS = ['#e5484d', '#46a758', '#3e8bff'], WHITE = '#ffffff';
const NOBODY: ReadonlySet<number> = new Set();
const E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const near = (a: [number, number] | null, x: number, y: number, r: number) => !!a && Math.hypot(a[0] - x, a[1] - y) <= r;
const segDist = (x: number, y: number, [a, b, c, d]: [number, number, number, number]) => { const l = (c - a) ** 2 + (d - b) ** 2, t = l ? Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / l)) : 0; return Math.hypot(x - a - (c - a) * t, y - b - (d - b) * t); };
export function handle(c: CanvasRenderingContext2D, p: [number, number] | null, fill = WHITE, r = 4, round = false) {
  if (!p) return;
  c.fillStyle = fill; c.strokeStyle = '#17181b'; c.lineWidth = 1;
  c.beginPath(); if (round) c.arc(p[0], p[1], r + 0.5, 0, 7); else c.rect(Math.round(p[0]) - r + 0.5, Math.round(p[1]) - r + 0.5, r * 2 - 1, r * 2 - 1);
  c.fill(); c.stroke();
}
/** A leaning handle, for skewing. */
function slant(c: CanvasRenderingContext2D, p: [number, number] | null, fill: string, flat: boolean) {
  if (!p) return; const [x, y] = p, q = flat ? [[-3, 4], [7, 4], [3, -4], [-7, -4]] : [[4, -3], [4, 7], [-4, 3], [-4, -7]];
  c.fillStyle = fill; c.strokeStyle = '#17181b'; c.lineWidth = 1; c.beginPath(); q.forEach(([a, b], i) => (i ? c.lineTo(x + a, y + b) : c.moveTo(x + a, y + b))); c.closePath(); c.fill(); c.stroke();
}
export function line(c: CanvasRenderingContext2D, v: Viewport, a: Vec3, b: Vec3, color: string, w = 1, dash: number[] = []) {
  const l = v.projectLine(a, b);
  if (!l) return;
  c.strokeStyle = color; c.lineWidth = w; c.setLineDash(dash); c.beginPath(); c.moveTo(l[0], l[1]); c.lineTo(l[2], l[3]); c.stroke(); c.setLineDash([]);
}
let paper = false;
/** Tells labels whether they sit on a light flat view. */
export const labelsOn = (v: Viewport) => { paper = ink(v) !== WHITE; };
export function label(c: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign = 'center') {
  c.font = '12px "Segoe UI", sans-serif'; c.textAlign = align; c.textBaseline = 'middle';
  c.lineWidth = 3; c.strokeStyle = paper ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.75)'; c.strokeText(text, x, y); c.fillStyle = paper ? '#1d1e22' : WHITE; c.fillText(text, x, y);
}
/** Bright on the dark and 3D views, dark on a light flat view. */
const ink = (v: Viewport) => (v.flat && document.documentElement.dataset.theme !== 'dark' ? '#1d1e22' : WHITE);
const n0 = (n: number) => String(Math.round(n * 100) / 100);
export function boxLines(c: CanvasRenderingContext2D, v: Viewport, b: Box, color: string, m: Mat = IDENT, dash: number[] = []) {
  const p = boxCorners(b).map((q) => applyPoint(m, q));
  for (const [i, j] of BOX_EDGES) line(c, v, p[i], p[j], color, 1, dash);
}
function sizes(c: CanvasRenderingContext2D, v: Viewport, b: Box) {
  if (!v.flat) return;
  const [r, u] = v.axes, a = v.project(b.min)!, e = v.project(b.max)!, s = boxSize(b);
  if (Math.abs(e[0] - a[0]) > 24) label(c, n0(s[r]), (a[0] + e[0]) / 2, Math.min(a[1], e[1]) - 14);
  if (Math.abs(e[1] - a[1]) > 24) label(c, n0(s[u]), Math.max(a[0], e[0]) + 10, (a[1] + e[1]) / 2, 'left');
}

export type Mode = 'move' | 'resize' | 'rotate' | 'skew';
interface Grab { at: Vec3; apply(p: Pointer): Mat | null; text?: (m: Mat) => string }

/** How far out the rings sit when they surround the arrows, in pixels. */
const OUTER = 112;
/** Handles around the selection: arrows, resize squares and rotation, in every view. */
export class Handles {
  mode: Mode = 'resize';
  mat: Mat | null = null; private grab: Grab | null = null; private clone = false; hot = '';
  constructor(private ed: Editor) {}
  private held: Vec3[] | null = null; private deg = 0;
  /** Turning points the user chose, by selection. They last while the map is open. */
  private spots = new WeakMap<object, Map<string, Tied | 'middle'>>(); private get sel() { return [...this.ed.doc.selection].sort((a, b) => a - b).join(); }
  private get spot() { const m = this.spots.get(this.ed.doc); return m?.size ? m.get(this.sel) : undefined; }
  /** The turning point the user chose, or null for the usual one. */
  get center(): Vec3 | null { const s = this.effMode === 'rotate' || this.turns ? this.spot : undefined; return !s ? null : s === 'middle' ? this.middle(this.box!) : untie(this.ed.doc, s); }
  /** What it turns around by itself: an entity's origin, or the middle. */
  private get usual(): 'origin' | 'middle' { const s = this.ed.doc.selection, o = s.size === 1 ? this.ed.doc.objects.get([...s][0]) : undefined; return o?.kind === 'entity' && keyOf(o, 'origin') !== undefined ? 'origin' : 'middle'; }
  get around(): 'origin' | 'middle' | 'point' { const s = this.spot; return !s ? this.usual : s === 'middle' ? s : 'point'; }
  get arounds() { return this.usual === 'origin' ? ['origin', 'middle'] as const : ['middle'] as const; }
  /** Turns around the origin or the middle again, or around a point of the map. */
  turnAround(to: 'origin' | 'middle' | Vec3) {
    const d = this.ed.doc; let m = this.spots.get(d); if (!m) this.spots.set(d, m = new Map());
    if (to === this.usual) m.delete(this.sel); else if (typeof to === 'string') m.set(this.sel, 'middle'); else { const t = tie(d, d.selection, to); if (t) m.set(this.sel, t); }
    this.placing = null; this.ed.redraw(); this.ed.notify();
  }
  /** Waiting for a click on the point to turn around, and where that would be now. */
  placing: { at: Vec3 | null } | null = null;
  place(on: boolean) { this.placing = on ? { at: null } : null; this.ed.redraw(); this.ed.notify(); }
  /** The point meant by the pointer: a nearby corner, or the grid on what is under it. */
  meant(q: Pointer): Vec3 | null {
    const v = q.vp, c = this.pivot(this.box!), to = cornerAt(this.ed, q, v.flat ? 12 : 24);
    if (v.flat) return v.unproject(q.x, q.y, c).map((x, i) => (i === v.axes[2] ? c[i] : to ? to[i] : q.alt ? Math.round(x * 100) / 100 : this.ed.snapTo(x))) as Vec3;
    if (to) return to; const s = this.ed.pick(q); if (!s) return null; const ax = [0, 1, 2].reduce((m, i) => (Math.abs(s.normal[i]) > Math.abs(s.normal[m]) + 1e-6 ? i : m), 0);
    return s.point.map((x, i) => (i === ax || q.alt ? Math.round(x * 100) / 100 : this.ed.snapTo(x))) as Vec3;
  }
  private sized: { sel: ReadonlySet<number>; version: number; ok: boolean } | null = null;
  /** Everything selected is a model the game can draw bigger or smaller. */
  get scales(): boolean {
    const d = this.ed.doc, s = this.sized; if (s && s.sel === d.selection && s.version === d.version) return s.ok;
    const ok = d.selection.size > 0 && [...d.selection].every((u) => { const o = d.objects.get(u); return o?.kind === 'entity' && !!scaleKey(this.ed, o) && this.grows(o) !== null; }); this.sized = { sel: d.selection, version: d.version, ok }; return ok;
  }
  private grows(o: Entity): 'any' | 'even' | null | undefined { const m = this.ed.scene.visual(o).model; return m && (m.grows ?? (/^prop_static$/i.test(classOf(o)) ? null : 'even')); }
  /** One prop that can also be stretched in one direction. */
  get bends(): boolean { const s = this.ed.doc.selection, o = s.size === 1 ? this.ed.doc.objects.get([...s][0]) : undefined; return o?.kind === 'entity' && this.scales && this.grows(o) === 'any'; }
  /** The box of the selection. One entity's own box turns with it. */
  private get turned(): Turned | null {
    const s = this.ed.doc.selection, o = s.size === 1 ? this.ed.doc.shown([...s][0]) : undefined;
    if (o?.kind === 'entity' && isPoint(this.ed.doc, o) && !isOverlay(o)) { const v = this.ed.scene.visual(o); if (!v.model) return null; const m = anglesToMat(anglesOf(o)), k = v.scale; return { at: applyPoint(v.mat, boxCenter(v.box)), dirs: [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]], half: boxSize(v.box).map((x, i) => x * k[i] / 2) as Vec3 }; }
    const b = this.scales ? this.box : null; return b && { at: boxCenter(b), dirs: [E[0], E[1], E[2]], half: mul(boxSize(b), 0.5) };
  }
  /** Handles that resize a model, on the sides of its own box, a little outside it. */
  private grips(v: Viewport): { k: string; i: number; s: number; at: [number, number] }[] {
    const b = this.effMode === 'resize' && this.points && this.ed.tool.id === 'select' ? this.turned : null, mid = b && v.project(b.at); if (!b || !mid) return [];
    // On a tiny one they would cover it and the turning handles.
    if (Math.max(...b.half) * 2 / v.pixel(b.at) < 48) return [];
    return [0, 1, 2].flatMap((i) => [-1, 1].flatMap((s) => {
      const q = faceMid(b, i, s), d = b.dirs[i]; if (v.flat ? Math.abs(d[v.axes[2]]) > 0.75 : dot(sub(v.eye, q), d) * s <= 0) return [];
      const p = v.project(q); if (!p) return []; const l = Math.hypot(p[0] - mid[0], p[1] - mid[1]) || 1; return [{ k: `u${i},${s}`, i, s, at: [p[0] + (p[0] - mid[0]) / l * 8, p[1] + (p[1] - mid[1]) / l * 8] as [number, number] }];
    }));
  }
  /** How big the one selected model is along each of its directions. Several count as 1 each. */
  private get now(): Vec3 { const s = this.ed.doc.selection, o = s.size === 1 ? this.ed.doc.objects.get([...s][0]) : undefined; return o?.kind === 'entity' ? scaleOf(o) : [1, 1, 1]; }
  /** Grows by `k` from `hold`, or only along one of the model's own directions. */
  private grown(k: number, hold: Vec3): Mat { const a = this.way; return about(a ? [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => (c === 3 ? 0 : (r === c ? 1 : 0) + (k - 1) * a[r] * a[c]))) as Mat : scaling([k, k, k]), hold); }
  private way: Vec3 | null = null;
  /** Whether the selection has directions of its own to move along. */
  get owned(): boolean { const s = this.ed.doc.selection, o = s.size === 1 ? this.ed.doc.shown([...s][0]) : undefined; return o?.kind === 'entity' && isPoint(this.ed.doc, o) && !isOverlay(o) && anglesOf(o).some((a) => a % 360 !== 0); }
  /** The three directions the arrows and rings follow. */
  private get dirs(): Vec3[] { if (this.held) return this.held; if (!this.ed.prefs.local || !this.owned) return E; const m = anglesToMat(anglesOf(this.ed.doc.shown([...this.ed.doc.selection][0]) as Entity)); return [0, 1, 2].map((i) => [m[i], m[i + 4], m[i + 8]] as Vec3); }
  private spin(i: number, a: number, c: Vec3): Mat { this.deg = ((a + 540) % 360) - 180; const f = this.dirs; if (f === E) return about(rotation(i, a), c); const m: Mat = [f[0][0], f[1][0], f[2][0], 0, f[0][1], f[1][1], f[2][1], 0, f[0][2], f[1][2], f[2][2], 0], back: Mat = [...f[0], 0, ...f[1], 0, ...f[2], 0]; return about(compose(compose(m, rotation(i, a)), back), c); }
  get active() { return !!this.grab; }
  get box(): Box | null { return this.room && this.was ? this.was : this.ed.doc.selection.size ? this.ed.bounds(this.ed.doc.selection) : null; }
  private get points() { return !this.ed.doc.selectedSolids().length; }
  /** Only things without brushes are selected, so there is nothing to resize or skew. */
  get fixed() { return this.ed.doc.selection.size > 0 && this.points; }
  /** Moving such things also offers to turn them, as they have no other handles. Lights and logic that face nowhere are left out. */
  private get turns(): boolean {
    if ((this.effMode !== 'move' && this.effMode !== 'resize') || !this.fixed || this.ed.tool.id !== 'select') return false; const s = this.ed.doc.selection; if (s.size > 1) return true;
    const o = this.ed.doc.objects.get([...s][0]); if (o?.kind !== 'entity' || /^(logic|math|filter|game)_/i.test(classOf(o))) return false; const known = this.ed.lib.cls(classOf(o));
    return isOverlay(o) || (known ? known.props.some((p) => /^angles$/i.test(p.name)) : keyOf(o, 'angles') !== undefined);
  }
  /** Where moves snap from: an entity's origin, or the corner of the bounds. */
  private anchor(b: Box): Vec3 { const s = this.ed.doc.selection; if (s.size === 1) { const o = this.ed.doc.objects.get([...s][0]); if (o?.kind === 'entity' && isPoint(this.ed.doc, o)) return originOf(o); } return b.min; }
  private pivot(b: Box): Vec3 { const own = this.center; if (own) return own; const s = this.ed.doc.selection, o = s.size === 1 ? this.ed.doc.shown([...s][0]) : undefined; if (o?.kind === 'entity' && !isPoint(this.ed.doc, o) && this.effMode === 'rotate' && keyOf(o, 'origin') !== undefined) return originOf(o); return this.points && this.ed.doc.selection.size === 1 ? this.anchor(b) : this.middle(b); }
  private middle(b: Box): Vec3 { return boxCenter(b).map((v) => Math.round(v * 2) / 2) as Vec3; }
  private step(b: Box, d: Vec3): Vec3 { const a = this.anchor(b); return d.map((x, i) => Math.abs(x) < 1e-6 ? 0 : this.ed.snapTo(a[i] + x) - a[i]) as Vec3; }
  private get effMode(): Mode { return this.mode !== 'rotate' && this.points ? (this.mode === 'resize' && this.scales ? 'resize' : 'move') : this.mode; }
  /** The handles to return to once something else is picked. */
  back: Mode | null = null;
  settle() { if (this.back) { this.mode = this.back; this.back = null; } }
  /** The next set of handles, as when a selected thing is clicked again. */
  cycle() { this.back ??= this.mode; this.mode = this.points ? (this.mode === 'rotate' ? 'resize' : 'rotate') : this.mode === 'rotate' ? 'skew' : this.mode === 'skew' ? 'resize' : 'rotate'; }

  hit(p: Pointer): string {
    const b = this.box;
    if (!b || (!p.vp.flat && this.ed.tools.overlay.one)) return '';
    const v = p.vp, m = this.effMode; if ((m === 'rotate' || this.center) && near(v.project(this.pivot(b)), p.x, p.y, 7)) return 'p';
    for (const g of this.grips(v)) if (near(g.at, p.x, p.y, v.flat ? 7 : 10)) return g.k;
    if (v.flat) {
      if (m === 'rotate') { for (const [k, q] of this.corners(v, b)) if (near(v.project(q), p.x, p.y, 9)) return 'r' + k; }
      else if (m === 'skew') { for (const [k, q] of this.sides(v, b)) if (near(this.out(v, q, k), p.x, p.y, 9)) return 'k' + k; }
      else if (m === 'resize' && !this.points) for (const [k, q] of this.eight(v, b)) if (near(this.out(v, q, k), p.x, p.y, 7)) return 's' + k;
      if (this.turns) for (const [k, q] of this.corners(v, b)) if (near(this.out(v, q, k), p.x, p.y, 8)) return 'r' + k;
      const a = v.project(b.min)!, e = v.project(b.max)!, x0 = Math.min(a[0], e[0]) - 4, x1 = Math.max(a[0], e[0]) + 4, y0 = Math.min(a[1], e[1]) - 4, y1 = Math.max(a[1], e[1]) + 4;
      return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 ? 'm' : '';
    }
    const c = this.pivot(b), px = v.pixel(c);
    if (m === 'resize' && !this.points) { let best = '', bd = 10; for (const [k, q] of this.facing(v, b)) { const s = v.project(q); if (s) { const d = Math.hypot(s[0] - p.x, s[1] - p.y); if (d < bd) { bd = d; best = 'f' + k; } } } if (best) return best; }
    const ring = (size: number) => { for (let i = 0; i < 3; i++) { const r = this.ring(c, i, px * size); for (let k = 0; k < r.length; k++) { const l = v.projectLine(r[k], r[(k + 1) % r.length]); if (l && segDist(p.x, p.y, l) < 6) return 'a' + i; } } return ''; };
    if (m === 'rotate') return ring(80);
    for (let i = 0; i < 3; i++) { const l = v.projectLine(add(c, mul(this.dirs[i], px * 18)), add(c, mul(this.dirs[i], px * 92))); if (l && segDist(p.x, p.y, l) < 7) return 'x' + i; }
    return this.turns ? ring(OUTER) : '';
  }
  private eight(v: Viewport, b: Box): [string, Vec3][] {
    const [r, u] = v.axes, c = boxCenter(b), o: [string, Vec3][] = [];
    for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) if (i || j) { const q: Vec3 = [...c]; if (i) q[r] = i < 0 ? b.min[r] : b.max[r]; if (j) q[u] = j < 0 ? b.min[u] : b.max[u]; o.push([`${i},${j}`, q]); }
    return o;
  }
  /** Handles sit a little outside the box so they never cover what is being edited. */
  private out(v: Viewport, q: Vec3, k: string): [number, number] | null { const s = v.project(q), [i, j] = k.split(',').map(Number); return s && [s[0] + i * 8, s[1] - j * 8]; }
  private sides(v: Viewport, b: Box) { return this.eight(v, b).filter(([k]) => k.includes('0')); }
  private corners(v: Viewport, b: Box) { return this.eight(v, b).filter(([k]) => !k.includes('0')); }
  private six(b: Box): [string, Vec3][] { const c = boxCenter(b); return [0, 1, 2].flatMap((i) => [-1, 1].map((s) => { const q: Vec3 = [...c]; q[i] = s < 0 ? b.min[i] : b.max[i]; return [`${i},${s}`, q] as [string, Vec3]; })); }
  /** Resize handles on the sides turned toward the camera, so none can be grabbed through the brush. */
  private facing(v: Viewport, b: Box) {
    const inside = v.eye.every((x, i) => x >= b.min[i] && x <= b.max[i]);
    return this.six(b).filter(([k, q]) => { const [i, s] = k.split(',').map(Number); return inside || (v.eye[i] - q[i]) * s > 0; });
  }
  private ring(c: Vec3, a: number, r: number): Vec3[] { const u = this.dirs[(a + 1) % 3], w = this.dirs[(a + 2) % 3]; return Array.from({ length: 48 }, (_, i) => { const t = i / 48 * Math.PI * 2; return add(c, add(mul(u, Math.cos(t) * r), mul(w, Math.sin(t) * r))); }); }

  begin(p: Pointer, h: string, from?: Hit | null): boolean {
    const b = this.box;
    if (!b || !h) return false;
    this.held = null; this.held = p.vp.flat ? E : this.dirs; const f3 = this.held;
    const v = p.vp, c = this.pivot(b), start = v.flat ? v.unproject(p.x, p.y, c) : [0, 0, 0] as Vec3;
    const size = (axis: number, side: number, delta: number, f: Vec3, o: Vec3) => {
      const len = b.max[axis] - b.min[axis], edge = side < 0 ? b.min[axis] : b.max[axis], to = this.ed.snapTo(edge + delta);
      const want = Math.max(this.ed.prefs.snap ? Math.min(this.ed.prefs.grid, len) : 1, side < 0 ? b.max[axis] - to : to - b.min[axis]);
      if (len > 0.01) { f[axis] = want / len; o[axis] = side < 0 ? b.max[axis] : b.min[axis]; }
    };
    const scaleMat = (f: Vec3, o: Vec3) => about(scaling(f), o);
    const angle = (axis: number, at: (q: Pointer) => number): Grab => { const a0 = at(p); return { at: c, apply: (q) => { let a = (at(q) - a0) * 180 / Math.PI; a = q.alt || !this.ed.prefs.snap ? Math.round(a) : snap(a, this.ed.prefs.turn); return this.spin(axis, a, c); } }; };
    if (h === 'p') { this.grab = { at: c, apply: (q) => { const to = this.meant(q); if (to) this.turnAround(to); return null; } }; } else
    if (h[0] === 'u') {
      // The side across from the one that was grabbed stays put. The whole model keeps its shape, unless it is to be stretched.
      const [i, s] = h.slice(1).split(',').map(Number), g = this.turned!, a = mul(g.dirs[i], s), q0 = faceMid(g, i, s), hold = faceMid(g, i, -s), long = Math.max(0.01, g.half[i] * 2), was = this.now[i], seen = v.flat ? a.map((x, k) => (k === v.axes[2] ? 0 : x)) as Vec3 : a;
      const far = (q: Pointer) => { if (v.flat) return dot(v.unproject(q.x, q.y, c), seen) / dot(seen, seen); const { o, d } = q.vp.ray(q.x, q.y); return closestOnAxis(o, d, q0, a); }, t0 = far(p);
      this.way = this.bends && !this.ed.prefs.keepShape ? g.dirs[i] : null; this.hold = hold; this.grab = { at: c, apply: (q) => { const free = q.alt || !this.ed.prefs.snap, by = free ? 0.01 : 0.05, k = Math.max(by, Math.round(was * (long + far(q) - t0) / long / by) * by) / was; return this.grown(k, hold); } };
    } else
    if (h === 'm' && v.flat) this.grab = { at: c, apply: (q) => translation(this.step(b, sub(v.unproject(q.x, q.y, c), start))) };
    else if (h[0] === 's') { const [i, j] = h.slice(1).split(',').map(Number), [r, u] = v.axes; this.grab = { at: c, apply: (q) => { const d = sub(v.unproject(q.x, q.y, c), start), f: Vec3 = [1, 1, 1], o: Vec3 = [...c]; if (i) size(r, i, d[r], f, o); if (j) size(u, j, d[u], f, o); return scaleMat(f, o); } }; }
    else if (h[0] === 'k') {
      // The side that was grabbed slides along itself while the opposite one stays put.
      const [i, j] = h.slice(1).split(',').map(Number), [r, u] = v.axes, across = i ? r : u, along = i ? u : r, side = i || j, len = b.max[across] - b.min[across], hold = side < 0 ? b.max[across] : b.min[across];
      this.grab = { at: c, apply: (q) => { const by = this.ed.snapTo(b.min[along] + v.unproject(q.x, q.y, c)[along] - start[along]) - b.min[along], m = [...IDENT] as Mat; if (len < 0.01) return null; m[along * 4 + across] = by * side / len; m[along * 4 + 3] = -m[along * 4 + across] * hold; return m; } };
    }
    else if (h[0] === 'r') { const [r, u, dep] = v.axes, sign = dot(cross(E[r], E[u]), E[dep]); this.grab = angle(dep, (q) => { const w = v.unproject(q.x, q.y, c); return Math.atan2(w[u] - c[u], w[r] - c[r]) * sign; }); }
    else if (h[0] === 'x') { const i = +h[1], t0 = this.along(p, c, i); this.grab = { at: c, apply: (q) => { const t = this.along(q, c, i) - t0; return translation(f3 === E ? this.step(b, mul(E[i], t)) : mul(f3[i], this.ed.snapTo(t))); } }; }
    else if (h[0] === 'f') { const [i, s] = h.slice(1).split(',').map(Number), q0 = this.six(b).find(([k]) => k === `${i},${s}`)![1], t0 = this.along(p, q0, i); this.grab = { at: c, apply: (q) => { const f: Vec3 = [1, 1, 1], o: Vec3 = [...c]; size(i, s, this.along(q, q0, i) - t0, f, o); return scaleMat(f, o); } }; }
    else if (h[0] === 'a') { const i = +h[1], u = f3[(i + 1) % 3], w = f3[(i + 2) % 3]; this.grab = angle(i, (q) => { const { o, d } = q.vp.ray(q.x, q.y), hit = rayPlane(o, d, f3[i], dot(f3[i], c)); return hit ? Math.atan2(dot(sub(hit, c), w), dot(sub(hit, c), u)) : 0; }); }
    else if (h === 'm' && from) {
      // In 3D a selected object slides along the floor, or up and down with Alt.
      const at = from.point, vert = norm([v.forward[0], v.forward[1], 0]);
      this.grab = { at, apply: (q) => { const { o, d } = v.ray(q.x, q.y); if (q.alt) { const t = rayPlane(o, d, vert, dot(vert, at)); return t && translation(this.step(b, [0, 0, t[2] - at[2]])); } const t = rayPlane(o, d, [0, 0, 1], at[2]); return t && dist(t, v.eye) < 30000 ? translation(this.step(b, sub(t, at))) : null; } };
    } else return false;
    const d = this.ed.doc, l = (h[0] === 's' || h[0] === 'f') && !p.shift ? d.selectedSolids() : []; this.room = l.length > 1 && l.length === d.selection.size ? shapeOf(l) : null; if (this.room?.made.kind !== 'room') this.room = null; this.was = b;
    this.hot = h; this.mat = null; this.clone = p.shift; this.tow = this.clone || h[0] === 'u' || h[0] === 'k' || h[0] === 's' || h[0] === 'f' || !this.ed.prefs.children ? NOBODY : childrenOf(this.ed.doc, this.ed.doc.selection, (u) => this.ed.isLocked(u)); this.typed = ''; this.first = p; this.lead = null;
    return true;
  }
  private along(p: Pointer, c: Vec3, i: number) { const { o, d } = p.vp.ray(p.x, p.y); return closestOnAxis(o, d, c, this.dirs[i]); }
  drag(p: Pointer) { if (!this.grab) return; this.last = p; const m = this.exact() ?? this.stick(p) ?? this.grab.apply(p); if (m && this.room) { const l = resizeRoom(this.room, m); if (l) { this.mat = m; this.ed.doc.setPreview(l); } } else if (m) { this.mat = m; this.ed.scene.setTow(p.shift ? NOBODY : this.tow); this.ed.scene.setDrag(m); } }
  /** A whole room that is being resized. Its walls keep their thickness. */
  private room: Live | null = null; private was: Box | null = null;
  private tow: ReadonlySet<number> = NOBODY; private hold: Vec3 = [0, 0, 0];
  private last: Pointer | null = null; private lead: Vec3 | null = null; private first: Pointer | null = null;
  /** What was typed during a drag, as an exact distance, size or angle. */
  typed = '';
  /** Takes digits while dragging. Enter finishes. */
  type(e: KeyboardEvent): boolean {
    if (!this.grab || e.ctrlKey || e.altKey) return false;
    if (/^[\d.]$/.test(e.key) || (e.key === '-' && !this.typed.includes('-'))) this.typed = e.key === '-' ? '-' + this.typed : this.typed + e.key; else if (e.key === 'Backspace' && this.typed) this.typed = this.typed.slice(0, -1); else return false;
    if (this.last) this.drag(this.last); return true;
  }
  private exact(): Mat | null {
    const n = parseFloat(this.typed), b = this.box, h = this.hot; if (!Number.isFinite(n) || !b || !this.grab || !this.last) return null; const c = this.pivot(b), free = this.grab.apply(this.last) ?? IDENT, by: Vec3 = [free[3], free[7], free[11]], side = (x: number) => (x < 0 ? -1 : 1);
    if (h[0] === 'x' || h === 'm') { const i = h[0] === 'x' ? +h[1] : [0, 1, 2].reduce((m, k) => (Math.abs(by[k]) > Math.abs(by[m]) ? k : m), 0), a = h === 'm' ? E[i] : this.dirs[i]; return translation(mul(a, n * side(dot(by, a)))); }
    if (h[0] === 'u') return n > 0 ? this.grown(n / this.now[+h[1]], this.hold) : null;
    if (h[0] === 'a' || h[0] === 'r') { const i = h[0] === 'a' ? +h[1] : this.last.vp.axes[2]; return this.spin(i, n * side(this.deg), c); }
    const size = (i: number, s: number, f: Vec3, o: Vec3) => { const l = b.max[i] - b.min[i]; if (l > 0.01 && n > 0) { f[i] = n / l; o[i] = s < 0 ? b.max[i] : b.min[i]; } }, f: Vec3 = [1, 1, 1], o: Vec3 = [...c];
    if (h[0] === 'f') { const [i, s] = h.slice(1).split(',').map(Number); size(i, s, f, o); return about(scaling(f), o); }
    if (h[0] === 's') { const [i, j] = h.slice(1).split(',').map(Number), [r, u] = this.last.vp.axes; if (i) size(r, i, f, o); if (j) size(u, j, f, o); return about(scaling(f), o); }
    return null;
  }
  /** Moves that hold on to something: V puts a corner on a corner, Ctrl rests the selection on what is under the pointer. */
  private stick(p: Pointer): Mat | null {
    const b = this.box, h = this.hot; if (!b || (h !== 'm' && h[0] !== 'x')) return null; const mine = this.ed.doc.leaves();
    if (this.ed.keys.has('KeyV')) {
      this.lead ??= (this.first && cornerAt(this.ed, this.first, 400, mine, true)) ?? this.anchor(b); const to = cornerAt(this.ed, p, 24, mine); if (!to) return null;
      const by = sub(to, this.lead); if (h[0] === 'x') { const a = this.dirs[+h[1]]; return translation(mul(a, dot(by, a))); }
      return translation(by.map((x, i) => (!p.vp.flat || i !== p.vp.axes[2] ? x : 0)) as Vec3);
    }
    if (p.ctrl && h === 'm' && !p.vp.flat) {
      const t = this.ed.pickAll(p).find((x) => !mine.has(x.uid)); if (!t) return null; const n = t.normal, ax = [0, 1, 2].reduce((m, i) => (Math.abs(n[i]) > Math.abs(n[m]) + 1e-6 ? i : m), 0), a = this.anchor(b), c = boxCenter(b);
      return translation(t.point.map((v, i) => (i === ax ? v - (n[i] > 0 ? b.min[i] : b.max[i]) : this.ed.snapTo(a[i] + v - c[i]) - a[i])) as Vec3);
    }
    return null;
  }
  cancel() { if (this.room) { this.room = null; this.ed.doc.setPreview(null); } this.typed = ''; this.last = this.lead = null; this.grab = this.held = null; this.mat = null; this.tow = NOBODY; this.ed.scene.setTow(NOBODY); this.ed.scene.setDrag(null); }
  /** Returns true when the drag changed something. */
  end(): boolean {
    const room = this.room, m = this.mat, h = this.hot, clone = this.clone, tow = this.last?.shift ? NOBODY : this.tow;
    this.cancel();
    if (!m || m.every((x, i) => Math.abs(x - IDENT[i]) < 1e-9)) return false;
    const l = room && resizeRoom(room, m); if (l) { this.ed.doc.edit('Resize', (t) => { for (const s of l) t.set(t.fill(s)); }); return true; }
    applyTransform(this.ed, m, h[0] === 'k' ? 'Skew' : h[0] === 's' || h[0] === 'f' || h[0] === 'u' ? 'Resize' : h[0] === 'r' || h[0] === 'a' ? 'Rotate' : 'Move', clone, undefined, tow);
    return true;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const b = this.box;
    if (!b) return;
    const m = this.mat ?? IDENT, mode = this.effMode, over = this.grab ? this.hot : this.ed.hover?.vp === v ? this.hot : '';
    const turning = this.hot[0] === 'r' || this.hot[0] === 'a', bent = turning || this.hot[0] === 'k';
    const own = this.turned, spot = !this.grab && mode !== 'rotate' && this.center, sizing = this.hot[0] === 'u' && this.mat, grips = this.grab ? [] : this.grips(v); if (own && (v.flat || mode === 'resize')) boxLines(c, v, { min: mul(own.half, -1), max: own.half }, ACCENT, compose(m, turnedMat(own)), [4, 3]);
    const big = () => { const s = v.project(applyPoint(m, own!.at)); if (s) { const i = +this.hot[1], d = own!.dirs[i]; label(c, `${n0(this.now[i] * Math.hypot(...[0, 4, 8].map((r) => m[r] * d[0] + m[r + 1] * d[1] + m[r + 2] * d[2])))} times`, s[0], s[1]); } };
    const nb: Box = this.mat && !bent ? { min: applyPoint(m, b.min), max: applyPoint(m, b.max) } : b;
    if (v.flat) {
      if (!own) boxLines(c, v, b, ACCENT, m, [4, 3]);
      if (sizing) { big(); return; }
      if (!bent || !this.mat) sizes(c, v, nb);
      if (this.grab) { if (turning && this.mat) this.turnLabel(c, v, b); else if (bent && this.mat) this.skewLabel(c, v, b); return; }
      if (mode === 'rotate') { for (const [k, q] of this.corners(v, b)) handle(c, v.project(q), over === 'r' + k ? ACCENT : WHITE, 4, true); handle(c, v.project(this.pivot(b)), over === 'p' ? WHITE : ACCENT, 4, true); }
      else if (mode === 'skew') for (const [k, q] of this.sides(v, b)) slant(c, this.out(v, q, k), over === 'k' + k ? ACCENT : WHITE, k[0] === '0');
      else if (mode === 'resize' && !this.points) for (const [k, q] of this.eight(v, b)) handle(c, this.out(v, q, k), over === 's' + k ? ACCENT : WHITE);
      else if (this.turns) for (const [k, q] of this.corners(v, b)) handle(c, this.out(v, q, k), over === 'r' + k ? ACCENT : WHITE, 4, true);
      for (const g of grips) handle(c, g.at, over === g.k ? ACCENT : WHITE); if (spot) handle(c, v.project(spot), over === 'p' ? WHITE : ACCENT, 4, true);
      return;
    }
    if (sizing) { big(); return; }
    const o = this.mat && !turning ? applyPoint(m, this.pivot(b)) : this.pivot(b), px = v.pixel(o);
    const rings = (size: number, wide: number) => { for (let i = 0; i < 3; i++) { const r = this.ring(o, i, px * size); for (let k = 0; k < r.length; k++) line(c, v, r[k], r[(k + 1) % r.length], over === 'a' + i ? WHITE : AXIS[i], over === 'a' + i ? 3 : wide); } };
    if (mode === 'rotate') { rings(80, 2); handle(c, v.project(this.pivot(b)), over === 'p' ? WHITE : ACCENT, 4, true); if (this.mat) this.turnLabel(c, v, b); return; }
    if (this.turns && (!this.grab || turning)) { rings(OUTER, 1.5); if (turning && this.mat) { this.turnLabel(c, v, b); return; } }
    for (let i = 0; i < 3; i++) {
      const col = over === 'x' + i ? WHITE : AXIS[i], a = add(o, mul(this.dirs[i], px * 18)), e = add(o, mul(this.dirs[i], px * 80)), l = v.projectLine(a, e);
      if (!l) continue;
      line(c, v, a, e, col, 2.5);
      const t = Math.atan2(l[3] - l[1], l[2] - l[0]);
      if (Math.hypot(l[2] - l[0], l[3] - l[1]) < 5) { handle(c, [l[2], l[3]], col, 4, true); continue; }
      c.fillStyle = col; c.beginPath(); c.moveTo(l[2] + Math.cos(t) * 13, l[3] + Math.sin(t) * 13); c.lineTo(l[2] + Math.cos(t + 1.9) * 6, l[3] + Math.sin(t + 1.9) * 6); c.lineTo(l[2] + Math.cos(t - 1.9) * 6, l[3] + Math.sin(t - 1.9) * 6); c.fill();
    }
    for (const g of grips) handle(c, g.at, over === g.k ? ACCENT : WHITE); if (spot) handle(c, v.project(spot), over === 'p' ? WHITE : ACCENT, 4, true);
    if (mode === 'resize' && !this.points) for (const [k, q] of this.facing(v, nb)) handle(c, v.project(q), over === 'f' + k ? WHITE : AXIS[+k[0]]);
    if (this.mat) { const s = v.project(o), d = this.hot[0] === 'f' ? boxSize(nb) : sub(o, this.pivot(b)); if (s) label(c, d.map(n0).join(' '), s[0], s[1] + 30); }
  }
  private skewLabel(c: CanvasRenderingContext2D, v: Viewport, b: Box) { const [i, j] = this.hot.slice(1).split(',').map(Number), [r, u] = v.axes, across = i ? r : u, along = i ? u : r, s = v.project(this.pivot(b)); if (s) label(c, n0(this.mat![along * 4 + across] * (i || j) * (b.max[across] - b.min[across])), s[0], s[1]); }
  private turnLabel(c: CanvasRenderingContext2D, v: Viewport, b: Box) { const s = v.project(this.pivot(b)); if (s) label(c, `${Math.round(this.deg)}°`, s[0], s[1] - 14); }
}
/** The key that sizes this entity's model, if its class has one. */
export function scaleKey(ed: Editor, e: Entity): string | null { return isPoint(ed.doc, e) && keyOf(e, 'model') ? ed.lib.cls(classOf(e))?.props.find((p) => SCALE.test(p.name))?.name ?? null : null; }
/** Models follow when everything is made bigger or smaller, also in one direction when that is one of their own. `was` is the thing before it moved. */
function sizeToo(ed: Editor, m: Mat, o: Obj, was: Obj): Obj {
  const key = o.kind === 'entity' && was.kind === 'entity' ? scaleKey(ed, was) : null; if (!key || o.kind !== 'entity' || was.kind !== 'entity') return o;
  const f = compose(m, anglesToMat(anglesOf(was))), way = [0, 1, 2].map((c) => [f[c], f[c + 4], f[c + 8]] as Vec3), k = way.map(len) as Vec3, back = keyOf(was, 'angles') === undefined ? o : withKey(o, 'angles', keyOf(was, 'angles')!);
  if (k.some((x) => x < 1e-6) || dot(cross(way[0], way[1]), way[2]) <= 0) return o; if (k.every((x) => Math.abs(x - 1) < 1e-9)) return o;
  if (!isEven(k) && (ed.scene.visual(was).model?.grows !== 'any' || [[0, 1], [0, 2], [1, 2]].some(([a, b]) => Math.abs(dot(way[a], way[b])) > 1e-4 * k[a] * k[b]))) return back;
  return withKey(back, key, sayText(scaleOf(was).map((x, i) => x * k[i]) as Vec3));
}
/** Moves, turns or stretches the selection, or a copy of it, as one step. What is attached to it comes along, unless it is stretched. */
export function applyTransform(ed: Editor, m: Mat, name: string, clone = false, key?: string, tow: ReadonlySet<number> = ed.prefs.children && name !== 'Resize' && name !== 'Skew' ? childrenOf(ed.doc, ed.doc.selection, (u) => ed.isLocked(u)) : NOBODY) {
  const d = ed.doc, lock = { lock: ed.prefs.lock, scaleLock: ed.prefs.scaleLock };
  if (clone) { const data = readVMF(copyText(d, d.selection)); d.edit(name === 'Duplicate' ? name : 'Copy and ' + name.toLowerCase(), (t) => { t.sel = new Set(pasteInto(t, data, (o) => { const r = transformObj(o, m, lock); return name === 'Resize' ? sizeToo(ed, m, r, o) : r; })); }); return; }
  const all = new Set([...d.leaves(), ...tow]), solids = [...all].some((u) => d.objects.get(u)?.kind === 'solid'); if (solids) for (const e of riders(d, all)) all.add(e.uid);
  d.edit(name, (t) => { for (const u of all) { const o = d.objects.get(u); if (!o) continue; const org = name === 'Skew' && o.kind === 'entity' && !isOverlay(o) ? keyOf(o, 'origin') : undefined; let r = name === 'Skew' && o.kind === 'entity' && !isOverlay(o) ? (org === undefined ? o : transformObj(o, translation(sub(applyPoint(m, parseVec(org)), parseVec(org))), lock)) : transformObj(o, m, lock); if (name === 'Resize') r = sizeToo(ed, m, r, o); if (r.kind === 'solid' && !geoOf(r).valid) continue; if (!solids && isOverlay(r)) { const w = readOverlay(r), l = w ? under(w, d) : []; if (w && l.length) r = writeOverlay(r, { ...w, sides: l }); } t.set(r); } }, key);
}
export const freeSpot = (vp: Viewport, last: Vec3): Vec3 => (vp.flat ? last : [0, 0, 0]);

class SelectTool implements Tool {
  id = 'select' as const;
  private start: Pointer | null = null; private hit: Hit | null = null; private marquee: Pointer | null = null; private cycle: { x: number; y: number; i: number } | null = null; /** The first click of what may become a double-click: when, where, what it was on, and what was selected before it. */ private first: { t: number; x: number; y: number; units: number[][]; was: Set<number> } | null = null; private brushed: 'add' | 'drop' | null = null; private wasSel = false;
  constructor(private ed: Editor, readonly h: Handles, private lay: OverlayTool) { this.helpers = new Helpers(ed); }
  private dragged = false; private onLay = false; readonly helpers: Helpers;
  leave() { this.helpers.cancel(); this.h.cancel(); this.h.placing = null; this.start = this.marquee = this.brushed = null; if (this.onLay) { this.onLay = false; this.lay.leave(); } }
  flatPick(p: Pointer): number[] {
    // In flat views edges count first, then the smallest thing under the cursor.
    const v = p.vp, d = this.ed.doc, edge: [number, number][] = [], inside: [number, number][] = [];
    const [r, u] = v.axes, w = v.unproject(p.x, p.y), pad = 6 / v.zoom;
    for (const o of d.objects.values()) {
      if (!this.ed.isVisible(o.uid) || this.ed.isLocked(o.uid) || (o.kind === 'entity' && !isPoint(d, o))) continue;
      const b = o.kind === 'solid' ? geoOf(o).box : this.ed.scene.entBox(o);
      if (w[r] < b.min[r] - pad || w[r] > b.max[r] + pad || w[u] < b.min[u] - pad || w[u] > b.max[u] + pad) continue;
      const area = (b.max[r] - b.min[r]) * (b.max[u] - b.min[u]);
      if (o.kind === 'solid') { const g = geoOf(o); let m = Infinity; for (const [i, j] of g.edges) { const a = v.project(g.verts[i])!, e = v.project(g.verts[j])!; m = Math.min(m, segDist(p.x, p.y, [...a, ...e])); } if (m < 6) edge.push([o.uid, area]); }
      inside.push([o.uid, area]);
    }
    const by = (l: [number, number][]) => l.sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    const e = by(edge);
    return [...e, ...by(inside).filter((x) => !e.includes(x))];
  }
  down(p: Pointer) {
    if (this.h.placing && !this.h.box) this.h.placing = null;
    if (this.h.placing) { const at = this.h.meant(p); if (at) this.h.turnAround(at); return; }
    this.start = p; this.hit = null; this.marquee = null; this.wasSel = false;
    if (!p.vp.flat && !p.ctrl && this.lay.one && this.lay.down(p)) { this.onLay = true; return; }
    const own = this.helpers.hit(p); if (own && !p.ctrl && this.helpers.begin(p, own)) return;
    const h = this.h.hit(p);
    if (h && h !== 'm') { this.h.begin(p, h); return; }
    if (p.vp.flat) { if (h === 'm' && !p.ctrl) this.wasSel = true; return; }
    this.hit = this.ed.pickAll(p).find((x) => !this.ed.isLocked(x.uid)) ?? null;
    if (this.hit && !p.ctrl) this.wasSel = this.ed.doc.leaves().has(this.hit.uid);
  }
  move(p: Pointer, held: boolean) {
    if (this.h.placing) { this.h.placing.at = this.h.box && this.h.meant(p); return; }
    if (this.onLay || (!held && !p.vp.flat && this.lay.one)) { this.lay.move(p, held); if (this.onLay) return; }
    if (!held || !this.start) { this.helpers.hot = this.helpers.hit(p); this.h.hot = this.helpers.hot ? '' : this.h.hit(p); return; }
    if (this.helpers.active) { if (Math.hypot(p.x - this.start.x, p.y - this.start.y) >= 3 || this.dragged) { this.dragged = true; this.helpers.drag(p); } return; }
    if (this.h.active) { this.h.drag(p); return; }
    if (this.brushed) { this.brush(p); return; }
    if (Math.hypot(p.x - this.start.x, p.y - this.start.y) < 4 && !this.marquee) return;
    // Ctrl and a drag that starts on something selects everything the pointer passes over.
    if (this.hit && this.start.ctrl && !p.vp.flat && !this.marquee) { this.brushed = this.ed.doc.leaves().has(this.hit.uid) ? 'drop' : 'add'; this.brush(this.start); this.brush(p); return; }
    if (this.wasSel && !this.marquee && this.h.begin(this.start, 'm', this.hit)) { this.h.drag(p); return; }
    this.marquee = p;
  }
  private brush(p: Pointer) { const h = this.ed.pickAll(p).find((x) => !this.ed.isLocked(x.uid)), d = this.ed.doc; if (!h) return; const g = this.ed.prefs.groups && !p.alt ? d.whole(h.uid) : [h.uid], add2 = this.brushed === 'add'; if (g.every((u) => d.selection.has(u) === add2)) return; const n = new Set(d.selection); for (const u of g) if (add2) n.add(u); else n.delete(u); d.select(n); }
  up(p: Pointer) {
    const s = this.start, d = this.ed.doc;
    this.start = null; if (!s) return; if (this.brushed) { this.brushed = null; return; }
    if (this.onLay) { this.onLay = false; if (this.lay.up(p)) return; }
    if (this.helpers.active) { this.helpers.end(); this.dragged = false; return; }
    // A click on a handle that never moved counts as a plain click.
    if (this.h.active) { if (this.h.end() || !s || Math.hypot(p.x - s.x, p.y - s.y) >= 4) { this.marquee = null; return; } }
    if (!s) return;
    if (this.marquee) { this.boxSelect(s, p); this.marquee = null; return; }
    const list = p.vp.flat ? this.flatPick(p) : this.ed.pickAll(p).map((h) => h.uid), groups = this.ed.prefs.groups && !p.alt;
    const units: number[][] = [];
    for (const u of list) { if (this.ed.isLocked(u)) continue; const g = groups ? d.whole(u) : [u]; if (!units.some((x) => x[0] === g[0])) units.push(g); }
    // The second click of a double-click stays on what the first one was for.
    const now = performance.now(), f = this.first, quick = !!f && now - f.t < 500 && Math.hypot(f.x - p.x, f.y - p.y) < 6; if (quick && !p.ctrl && !p.alt) return;
    this.first = { t: now, x: p.x, y: p.y, units, was: new Set(d.selection) };
    if (!units.length) { this.cycle = null; if (!p.ctrl) { d.select([]); this.h.settle(); } return; }
    // In a flat view, clicking something already selected changes its handles, as Hammer does.
    if (p.vp.flat && !p.ctrl && !p.alt && units[0].every((u) => d.selection.has(u))) { this.h.cycle(); return; }
    // Clicking the same spot again goes to the next object underneath.
    const again = this.cycle && Math.hypot(this.cycle.x - p.x, this.cycle.y - p.y) < 3;
    const i = again && !p.ctrl ? (this.cycle!.i + 1) % units.length : 0;
    this.cycle = { x: p.x, y: p.y, i };
    const g = units[i]; if (!g.every((u) => d.selection.has(u))) this.h.settle();
    if (p.ctrl) { const n = new Set(d.selection), on = g.every((u) => n.has(u)); g.forEach((u) => on ? n.delete(u) : n.add(u)); d.select(n); } else d.select(g);
  }
  private boxSelect(a: Pointer, b: Pointer) {
    const v = a.vp, x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), d = this.ed.doc, out = new Set(b.ctrl ? d.selection : []);
    for (const o of d.objects.values()) {
      if (!this.ed.isVisible(o.uid) || this.ed.isLocked(o.uid) || (o.kind === 'entity' && !isPoint(d, o))) continue;
      const pts = o.kind === 'solid' ? geoOf(o).verts : v.flat ? boxCorners(this.ed.scene.entBox(o)) : [boxCenter(this.ed.scene.entBox(o))];
      const in2 = pts.length > 0 && pts.every((q) => { const s = v.project(q); return s && s[0] >= x0 && s[0] <= x1 && s[1] >= y0 && s[1] <= y1; });
      if (in2 || (v.flat && this.ed.prefs.boxIn === b.shift && touches(v, o.kind === 'solid' ? geoOf(o).faces.filter((f) => f.length > 2) : boxFaces(this.ed.scene.entBox(o)), x0, y0, x1, y1))) for (const u of this.ed.prefs.groups && !b.alt ? d.whole(o.uid) : [o.uid]) out.add(u);
    }
    d.select(out);
  }
  dbl(p: Pointer) {
    // Whatever was selected before the first click wins, or else the nearest thing. Clicking deeper never happens here.
    const f = this.first, d = this.ed.doc, g = f && !p.ctrl && !p.alt && Math.hypot(f.x - p.x, f.y - p.y) < 6 ? f.units.find((x) => x.every((u) => f.was.has(u))) ?? f.units[0] : null; if (g?.every((u) => d.objects.has(u))) { d.select(g); this.cycle = { x: p.x, y: p.y, i: f!.units.indexOf(g) }; }
    const h = g?.[0] ?? (p.vp.flat ? this.flatPick(p)[0] : this.ed.pick(p)?.uid); if (h === undefined) return; const o = this.ed.doc.objects.get(h); if (o?.kind === 'entity' && classOf(o) === 'func_instance') window.dispatchEvent(new CustomEvent('open-instance', { detail: o.uid }));
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.h.placing) { this.h.place(false); return true; }
    if (this.h.active) { if (this.h.type(e)) return true; if (e.key === 'Enter') { this.h.end(); this.start = null; return true; } if (e.key !== 'Escape') return false; }
    if (e.key === 'Escape' && this.helpers.active) { this.helpers.cancel(); this.dragged = false; this.start = null; return true; }
    if (e.key === 'Escape' && this.onLay) { this.onLay = false; this.start = null; return this.lay.key(e); }
    if (e.key === 'Escape') { if (this.h.active || this.marquee) { this.h.cancel(); this.start = this.marquee = null; return true; } if (this.ed.doc.selection.size) { this.ed.doc.select([]); return true; } }
    return nudge(this.ed, e);
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (!v.flat && this.lay.one) this.lay.draw(c, v); else { this.h.draw(c, v); if (!v.flat) for (const u of this.ed.doc.selection) { const o = this.ed.doc.shown(u), w = isOverlay(o) ? readOverlay(o) : null; if (w) this.lay.outline(c, v, w, ACCENT); } }
    if (this.h.placing?.at) handle(c, v.project(this.h.placing.at), ACCENT, 5, true);
    if (this.h.typed && this.ed.hover?.vp === v) label(c, this.h.typed, this.ed.hover.x + 16, this.ed.hover.y + 18, 'left');
    if (this.marquee && this.start?.vp === v) { const a = this.start, b = this.marquee; c.fillStyle = 'rgba(255,106,61,.12)'; c.strokeStyle = ACCENT; c.lineWidth = 1; c.beginPath(); c.rect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y); c.fill(); c.stroke(); }
  }
}
/** Arrow keys move by one grid step, in the directions the active view shows. */
export function nudge(ed: Editor, e: KeyboardEvent): boolean {
  const k = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, number[]>)[e.key], z = e.key === 'PageUp' ? 1 : e.key === 'PageDown' ? -1 : 0;
  if ((!k && !z) || !ed.doc.selection.size || e.ctrlKey) return false;
  const v = ed.active, d: Vec3 = [0, 0, 0], g = ed.prefs.snap ? ed.prefs.grid : 1;
  if (z) d[v.flat ? v.axes[2] : 2] = z * g;
  else if (v.flat) { d[v.axes[0]] = k[0] * g; d[v.axes[1]] = k[1] * g; }
  else { const f = v.forward, i = Math.abs(f[0]) > Math.abs(f[1]) ? 0 : 1, s = Math.sign(f[i]) || 1; if (k[1]) d[i] = s * k[1] * g; else d[1 - i] = (i === 0 ? -s : s) * k[0] * g; }
  applyTransform(ed, translation(d), 'Move', e.shiftKey, e.shiftKey ? undefined : 'nudge');
  return true;
}

class BrushTool implements Tool {
  id = 'brush' as const;
  box: Box | null = null; private phase: '' | 'base' | 'height' = ''; private a: Vec3 = [0, 0, 0]; private ax = 2; private dir = 1; private from: Pointer | null = null;
  last: Box = { min: [0, 0, 0], max: [64, 64, 64] };
  /** Corners being clicked for a polygon. */
  readonly outline: Outline;
  constructor(private ed: Editor, private h: Handles) { this.outline = new Outline(ed, (p) => this.surface(p), () => this.last, (l, b) => { this.box = b; this.place(l); }); }
  private get poly() { return this.ed.prefs.shape === 'polygon'; }
  leave() { this.box = null; this.phase = ''; this.h.cancel(); this.outline.reset(); }
  private surface(p: Pointer): { point: Vec3; ax: number; dir: number } {
    const h = this.ed.pick(p);
    if (h) { const n = h.normal, ax = [0, 1, 2].reduce((m, i) => Math.abs(n[i]) > Math.abs(n[m]) + 1e-6 ? i : m, 0); return { point: h.point, ax, dir: Math.sign(n[ax]) || 1 }; }
    const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, [0, 0, 1], 0);
    return { point: q && dist(q, o) < 16000 ? q : add(o, mul(d, 512)), ax: 2, dir: 1 };
  }
  down(p: Pointer) {
    if (this.phase === 'height') { this.finish(); return; }
    if (this.ed.doc.selection.size) { const m = this.h.mode; this.h.mode = 'resize'; const h = this.h.hit(p); if (h && h !== 'm' && this.h.begin(p, h)) return; this.h.mode = m; }
    if (this.poly) { this.outline.down(p); return; }
    this.from = p; const s = this.ed.snapTo.bind(this.ed);
    if (p.vp.flat) { this.a = p.vp.unproject(p.x, p.y, this.last.min).map(s) as Vec3; this.ax = p.vp.axes[2]; this.a[this.ax] = this.last.min[this.ax]; }
    else { const f = this.surface(p); this.ax = f.ax; this.dir = f.dir; this.a = f.point.map((v, i) => i === f.ax ? (Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v) : s(v)) as Vec3; }
    this.phase = 'base'; this.ed.doc.select([]);
  }
  move(p: Pointer, held: boolean) {
    if (this.h.active) { this.h.drag(p); return; }
    if (this.poly) this.outline.move(p); else if (this.outline.busy) this.outline.reset();
    if (!this.phase) { if (!held && this.ed.doc.selection.size) { const m = this.h.mode; this.h.mode = 'resize'; this.h.hot = this.h.hit(p); this.h.mode = m; } return; }
    const s = this.ed.snapTo.bind(this.ed), a = this.a, ax = this.ax, g = this.ed.prefs.grid;
    if (this.phase === 'base' && held) {
      const { o, d } = p.vp.ray(p.x, p.y), q = p.vp.flat ? p.vp.unproject(p.x, p.y, a) : rayPlane(o, d, E[ax], a[ax]);
      if (!q) return;
      const e = q.map((v, i) => i === ax ? a[ax] : s(v)) as Vec3;
      if (p.vp.flat) e[ax] = this.ed.prefs.room.on && this.ed.prefs.shape === 'box' && ax === 2 && this.last.max[2] - this.last.min[2] < 128 ? a[2] + 256 : this.last.max[ax]; // A lower room could not be stood in. else e[ax] = a[ax] + this.dir * g;
      this.box = { min: a.map((v, i) => Math.min(v, e[i])) as Vec3, max: a.map((v, i) => Math.max(v, e[i])) as Vec3 };
    } else if (this.phase === 'height' && this.box) {
      const { o, d } = p.vp.ray(p.x, p.y), c = boxCenter(this.box); c[ax] = a[ax];
      const base = this.heightAt!, t = s(a[ax] + closestOnAxis(o, d, c, E[ax]) - base), v = t === a[ax] ? a[ax] + this.dir * (this.ed.prefs.snap ? g : 1) : t;
      this.box = { min: [...this.box.min], max: [...this.box.max] }; this.box.min[ax] = Math.min(a[ax], v); this.box.max[ax] = Math.max(a[ax], v);
    }
  }
  private heightAt = 0;
  up(p: Pointer) {
    if (this.h.active) { this.h.end(); return; }
    if (this.phase !== 'base') return;
    const b = this.box, flat = b && boxSize(b).filter((v, i) => i !== this.ax && v < 1).length;
    if (!b || flat) {
      this.box = null; this.phase = '';
      // A plain click selects, so you can go back to an earlier brush.
      if (this.from && Math.hypot(p.x - this.from.x, p.y - this.from.y) < 4 && !p.vp.flat) { const h = this.ed.pickAll(p).find((x) => !this.ed.isLocked(x.uid)); if (h) this.ed.doc.select(this.ed.doc.whole(h.uid)); }
      return;
    }
    if (p.vp.flat) { this.finish(); return; }
    const { o, d } = p.vp.ray(p.x, p.y), c = boxCenter(b); c[this.ax] = this.a[this.ax];
    this.heightAt = closestOnAxis(o, d, c, E[this.ax]); this.phase = 'height';
  }
  private build(): Solid[] {
    if (!this.box) return []; const p = this.ed.prefs, r = p.room, made: Made = { kind: p.shape, box: this.box, o: { ...p.shapeOpts, whole: p.whole }, ax: this.ax, dir: this.from?.vp.flat ? 1 : this.dir };
    if (r.on && p.shape === 'box') { const m: Made = { ...made, kind: 'room', o: { ...made.o, wall: r.wall } }, l = buildMade(m, p.material); if (l.length) return remember(l, m); }
    return remember(buildMade(made, p.material), made);
  }
  private finish() { this.place(this.build()); }
  private place(l: Solid[]) {
    const ed = this.ed;
    if (this.box && l.length) {
      this.last = this.box;
      ed.doc.edit('Create ' + ed.prefs.shape, (t) => {
        let group: number | undefined;
        if (l.length > 1) { group = ed.doc.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id: group, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; }
        t.sel = new Set(l.map((s) => t.add({ ...s, sides: s.sides.map((x) => ({ ...x, lightmap: ed.prefs.lightScale, u: { ...x.u, scale: ed.prefs.texScale }, v: { ...x.v, scale: ed.prefs.texScale } })), ed: { ...s.ed, group } }).uid));
      });
      ed.useMaterial(ed.prefs.material);
    } else ed.say('That box is too small for this shape.', true);
    this.box = null; this.phase = '';
  }
  key(e: KeyboardEvent) {
    if (this.poly && this.outline.key(e)) return true;
    if (e.key === 'Escape') { if (this.phase || this.h.active) { this.box = null; this.phase = ''; this.h.cancel(); return true; } if (this.ed.doc.selection.size) { this.ed.doc.select([]); return true; } this.ed.setTool('select'); return true; }
    if (e.key === 'Enter' && this.phase === 'height') { this.finish(); return true; }
    return nudge(this.ed, e);
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (this.poly && !this.h.active) { if (this.ed.doc.selection.size) { const m = this.h.mode; this.h.mode = 'resize'; this.h.draw(c, v); this.h.mode = m; } this.outline.draw(c, v); return; }
    if (this.box) {
      for (const s of this.build()) { const g = geoOf(s); for (const [a, b] of g.edges) line(c, v, g.verts[a], g.verts[b], ACCENT, 1.5); }
      sizes(c, v, this.box);
      if (!v.flat) { const s = v.project(boxCenter(this.box)); if (s) label(c, boxSize(this.box).map(n0).join(' x '), s[0], s[1]); }
    } else {
      if (this.ed.doc.selection.size) { const m = this.h.mode; this.h.mode = 'resize'; this.h.draw(c, v); this.h.mode = m; }
      const p = this.ed.hover;
      if (p?.vp === v && !this.ed.busy) {
        if (v.flat) { const q = v.unproject(p.x, p.y).map((x) => this.ed.snapTo(x)) as Vec3; handle(c, v.project(q), ACCENT, 2, true); }
        else { const f = this.surface(p), q = f.point.map((x, i) => i === f.ax ? x : this.ed.snapTo(x)) as Vec3; handle(c, v.project(q), ACCENT, 3, true); }
      }
    }
  }
}

/** How far a model reaches from its origin to the side it stands on. One that starts at its origin stands on that. Null when it has none, or it is not loaded yet. */
export function foot(ed: Editor, e: Entity, ax: number, low: boolean): number | null {
  if (!ed.scene.visual(e).model) return null;
  const b = ed.scene.entBox(e), o = (parseVec(keyOf(e, 'origin')) ?? [0, 0, 0])[ax], r = low ? o - b.min[ax] : b.max[ax] - o;
  // Some lie wholly behind their origin, such as prop_indicator_panel, and would end up in the wall.
  if (r > 0 && (low ? b.max[ax] - o : o - b.min[ax]) <= 0) return r;
  return r > 8 && r / (b.max[ax] - b.min[ax]) > 0.4 ? r : 0;
}
class EntityTool implements Tool {
  id = 'entity' as const;
  private depth: Vec3 = [0, 0, 0];
  /** The model to give the next prop placed. */
  model = '';
  /** The sound to give the next ambient_generic placed. */
  sound = ''; /** The soundscape the next env_soundscape plays. */ scape = ''; /** The particle effect the next info_particle_system plays. */ effect = '';
  /** The last stop placed, when placing a path or a rope. */
  private last = 0;
  constructor(private ed: Editor) {}
  leave() { this.last = 0; this.model = this.sound = this.scape = this.effect = ''; }
  docChanged() { if (this.last && !this.ed.doc.objects.has(this.last)) this.last = 0; }
  /** The key that points to the next stop, for things made of a chain of points. */
  private get next(): string | null { const c = this.ed.prefs.entClass.toLowerCase(); return /^path_(track|corner)/.test(c) ? 'target' : c === 'move_rope' || c === 'keyframe_rope' ? 'NextKey' : null; }
  private chain(name: string, at: Vec3, next: string) {
    const d = this.ed.doc, prev = d.objects.get(this.last) as Entity | undefined, was = prev && keyOf(prev, 'targetname');
    const cls = prev && name.toLowerCase() === 'move_rope' ? 'keyframe_rope' : name, m = /^(.*?)(\d+)$/.exec(was ?? ''), base = was ? (m ? m[1] : was + '_') : (next === 'target' ? 'path' : 'rope') + '_'; let n = was ? (m ? +m[2] + 1 : 2) : 1; while (d.named(base + n).length) n++;
    d.edit('Place ' + cls, (t) => { const e = t.add(withKey(this.turned(newEntity(defaultKeys(this.ed, cls, at))), 'targetname', base + n)); if (prev) t.set(withKey(t.get(prev.uid) as Entity, next, base + n)); t.sel = new Set([e.uid]); });
    this.last = [...d.selection][0];
  }
  /** The surface last clicked: its axis and whether it faces up along that. */
  private side: { ax: number; up: boolean } | null = null;
  /** The way the surface faces, when what is placed leans with it. */
  private slope: Vec3 | null = null;
  private spot(p: Pointer): Vec3 {
    this.side = this.slope = null; const s = this.ed.snapTo.bind(this.ed), cls = this.ed.lib.cls(this.ed.prefs.entClass);
    if (p.vp.flat) return p.vp.unproject(p.x, p.y, this.depth).map(s) as Vec3;
    const h = this.ed.pick(p);
    if (!h) { const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, [0, 0, 1], 0); return (q && dist(q, o) < 8000 ? q : add(o, mul(d, 256))).map(s) as Vec3; }
    const n = h.normal, ax = [0, 1, 2].reduce((m, i) => Math.abs(n[i]) > Math.abs(n[m]) + 1e-6 ? i : m, 0), q = h.point.map((v, i) => i === ax ? v : s(v)) as Vec3;
    // Stand it on the surface rather than halfway inside.
    const b = cls?.model || cls?.modelFromKey ? { min: [0, 0, 0], max: [0, 0, 0] } : cls?.size ? { min: cls.size[0], max: cls.size[1] } : { min: [-8, -8, -8], max: [8, 8, 8] };
    if (this.ed.prefs.place.lean && !/^info_player/i.test(this.ed.prefs.entClass) && cls?.props.some((x) => x.name.toLowerCase() === 'angles')) { this.slope = n; q[ax] = h.point[ax] - [0, 1, 2].reduce((s, i) => (i === ax ? s : s + n[i] * (q[i] - h.point[i])), 0) / n[ax]; return add(q, mul(n, -b.min[2])).map((v) => Math.round(v * 100) / 100) as Vec3; }
    q[ax] += n[ax] > 0 ? -b.min[ax] : -b.max[ax]; this.side = { ax, up: n[ax] > 0 };
    return q.map((v) => Math.round(v * 100) / 100) as Vec3;
  }
  up(p: Pointer) {
    const want = this.ed.prefs.entClass, model = /^prop_/i.test(want) && this.model, fit = model ? fitting(this.ed, want, model) : null, name = fit?.use ?? want, cls = this.ed.lib.cls(name);
    if (isBrushClass(cls)) { this.ed.say(`${name} is made from brushes. Select some and choose Turn into entity.`, true); return; }
    if (name.toLowerCase() === 'info_overlay' && !p.vp.flat) { const o = this.ed.tools.overlay; this.ed.doc.select([]); this.ed.setTool('overlay'); o.down(p); o.up(p); return; }
    const at = this.spot(p);
    this.depth = at;
    if (this.next) { this.chain(name, at, this.next); return; }
    let e = this.turned(model ? withKey(newEntity(defaultKeys(this.ed, name, at)), 'model', model) : newEntity(defaultKeys(this.ed, name, at)));
    if (this.sound && name.toLowerCase() === 'ambient_generic') e = withKey(e, 'message', this.sound);
    if (this.scape && name.toLowerCase() === 'env_soundscape') e = withKey(e, 'soundscape', this.scape);
    if (this.effect && name.toLowerCase() === 'info_particle_system') e = withKey(withKey(e, 'effect_name', this.effect), 'start_active', '1');
    if (this.slope) { const n = this.slope, flat = withKey(e, 'angles', '0 0 0'), by = foot(this.ed, flat, 2, true) ?? 0; e = withKey(withKey(e, 'angles', vecStr(matToAngles(compose(tilted(n), anglesToMat(anglesOf(e)))))), 'origin', vecStr(add(at, mul(n, by)).map((v) => Math.round(v * 100) / 100) as Vec3)); }
    const on = this.side, by = on && foot(this.ed, e, on.ax, on.up); if (by) e = withKey(e, 'origin', vecStr(at.map((v, i) => (i === on.ax ? Math.round((v + (on.up ? by : -by)) * 100) / 100 : v)) as Vec3));
    this.ed.doc.edit('Place ' + name, (t) => { t.sel = new Set([t.add(e).uid]); }); if (fit) this.ed.say(`Placed as ${name}, because ${fit.why}.`);
    const q = this.ed.prefs.place, l = [want, ...q.recent.filter((x) => x !== want)].slice(0, 8); this.ed.set('place', { ...q, recent: l, yaw: q.random ? Math.floor(Math.random() * 24) * 15 : q.yaw });
    if (!p.shift && !q.keep) this.ed.setTool('select');
  }
  private turned(e: Entity): Entity { const a = keyOf(e, 'angles'), y = this.ed.prefs.place.yaw; if (a === undefined || !y) return e; const v = parseVec(a) ?? [0, 0, 0]; return withKey(e, 'angles', `${v[0]} ${(v[1] + y) % 360} ${v[2]}`); }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape') { this.ed.setTool('select'); return true; }
    if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.shiftKey && !e.altKey) { const q = this.ed.prefs.place; this.ed.set('place', { ...q, yaw: (q.yaw + 45) % 360 }); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const p = this.ed.hover;
    if (!p) return;
    if (p.vp !== v) return;
    if (this.ed.prefs.entClass.toLowerCase() === 'info_overlay' && !v.flat) { this.ed.tools.overlay.drawGhost(c, v); return; }
    const cls = this.ed.lib.cls(this.ed.prefs.entClass), q = this.spot(p), b = cls?.size ? { min: cls.size[0], max: cls.size[1] } : { min: [-8, -8, -8] as Vec3, max: [8, 8, 8] as Vec3 };
    const yaw = this.ed.prefs.place.yaw, turns = cls?.props.some((x) => x.name.toLowerCase() === 'angles'); boxLines(c, v, b, ACCENT, turns ? compose(this.slope ? tilted(this.slope) : IDENT, rotation(2, yaw)).map((_, i, m) => (i === 3 || i === 7 || i === 11 ? q[(i - 3) / 4] : m[i])) as Mat : translation(q));
    if (this.last && this.next) { const o = this.ed.doc.objects.get(this.last); if (o?.kind === 'entity') line(c, v, originOf(o), q, ACCENT, 2, [6, 4]); }
    if (turns) { const flat: Vec3 = [Math.cos(yaw * Math.PI / 180), Math.sin(yaw * Math.PI / 180), 0], f = this.slope ? applyPoint(tilted(this.slope), flat) : flat; line(c, v, q, add(q, mul(f, 32)), WHITE, 2); handle(c, v.project(add(q, mul(f, 32))), WHITE, 3, true); }
    label(c, this.ed.prefs.entClass, p.x + 16, p.y + 18, 'left');
  }
}
/** Keys for an entity made of brushes. It turns around its origin, so that starts in the middle. */
export function brushKeys(ed: Editor, name: string, at: Vec3): [string, string][] {
  const keys = defaultKeys(ed, name); if (!/^(func_detail|func_viscluster|func_ladder|func_areaportal|func_areaportalwindow|func_clip_vphysics|func_occluder)$/i.test(name)) keys.push(['origin', vecStr(at.map(Math.round) as Vec3)]); return keys;
}
/** Another class for an entity. What the new class starts with is filled in, and untouched starting values of the old one go. */
export function changeClass(ed: Editor, e: Entity, name: string): Entity {
  const was = new Map(defaultKeys(ed, classOf(e)).map(([k, v]) => [k.toLowerCase(), v])), next = defaultKeys(ed, name, isPoint(ed.doc, e) ? originOf(e) : undefined), has = new Set((ed.lib.cls(name)?.props ?? []).map((p) => p.name.toLowerCase())); let n = withKey(e, 'classname', name);
  if (has.size) for (const [key, value] of e.keys) { const k = key.toLowerCase(); if (k !== 'classname' && !has.has(k) && was.get(k) === value) n = withKey(n, key, undefined); }
  for (const [k, v] of next) if (keyOf(n, k) === undefined) n = withKey(n, k, v); return n;
}
/** The class to use when the game would remove a model from the one that was asked for. */
export const fitting = (ed: Editor, cls: string, model: string) => { const m = ed.lib.model(model)?.made, f = m && misfit(cls, m); return f && ed.lib.cls(f.use) ? f : null; };
/** Keys a new entity starts with: the FGD's non-empty defaults. */
export function defaultKeys(ed: Editor, name: string, at?: Vec3): [string, string][] {
  const keys: [string, string][] = [['classname', name]];
  for (const p of ed.lib.cls(name)?.props ?? []) { const k = p.name.toLowerCase(); if (p.def !== '' && !p.readonly && k !== 'origin' && k !== 'angles' && k !== 'classname') keys.push([p.name, p.def]); }
  if (at) { if (ed.lib.cls(name)?.props.some((p) => p.name.toLowerCase() === 'angles')) keys.push(['angles', ed.lib.cls(name)!.props.find((p) => p.name.toLowerCase() === 'angles')!.def || '0 0 0']); keys.push(['origin', vecStr(at)]); }
  return keys;
}

export interface FaceRef { uid: number; side: number }
export class FaceTool implements Tool {
  id = 'face' as const;
  faces: FaceRef[] = []; private push: { ref: FaceRef; from: Pointer; n: Vec3; c: Vec3; t0: number; by: number; base: Solid; /** Shift pulls a new brush out instead. */ grow: boolean } | null = null; private hot = false;
  /** What dragging a face does. */
  mode: 'push' | 'slide' | 'scale' | 'turn' | 'auto' = 'push'; readonly auto: AutoTexture; marks = true; /** Line up picked faces as if they were one. */ asOne = false;
  setMode(m: FaceTool['mode']) { this.mode = m; this.auto.leave(); if (m === 'auto') this.faces = []; this.ed.redraw(); this.ed.notify(); }
  private work: { mode: 'slide' | 'scale' | 'turn'; n: Vec3; at: Vec3; c: Vec3; base: Solid[]; next: Solid[] | null; text: string; from: Pointer } | null = null;
  constructor(private ed: Editor) { this.auto = new AutoTexture(ed); }
  enter() { const f: FaceRef[] = []; if (this.mode === 'auto') { this.ed.doc.select([]); return; } for (const s of this.ed.doc.selectedSolids()) s.sides.forEach((_, i) => f.push({ uid: s.uid, side: i })); this.faces = f; this.ed.doc.select([]); }
  /** The faces that were picked when the tool was put away. */ left: FaceRef[] = [];
  leave() { this.left = this.faces; this.faces = []; this.ed.doc.setPreview(null); this.push = null; this.work = null; this.auto.leave(); }
  docChanged() { this.faces = this.faces.filter((f) => { const o = this.ed.doc.objects.get(f.uid); return o?.kind === 'solid' && f.side < o.sides.length; }); }
  sides(): { solid: Solid; i: number; side: Side }[] { return this.faces.map((f) => { const solid = this.ed.doc.objects.get(f.uid) as Solid; return { solid, i: f.side, side: solid.sides[f.side] }; }); }
  /** Changes every selected face. */
  edit(name: string, fn: (s: Side, solid: Solid, i: number) => Side, key?: string, refs = this.faces) {
    this.ed.doc.edit(name, (t) => { for (const f of refs) { const o = t.get(f.uid) as Solid | undefined; if (!o) continue; const s = fn(o.sides[f.side], o, f.side); if (s !== o.sides[f.side]) t.set({ ...o, sides: o.sides.map((x, i) => i === f.side ? s : x) }); } }, key);
  }
  private arrow(): { ref: FaceRef; c: Vec3; n: Vec3 } | null {
    if (this.faces.length !== 1 || this.mode !== 'push') return null;
    const s = this.ed.doc.shown(this.faces[0].uid) as Solid, g = geoOf(s), f = g.faces[this.faces[0].side];
    if (!f?.length) return null;
    return { ref: this.faces[0], c: mul(f.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3), 1 / f.length), n: g.planes[this.faces[0].side].n };
  }
  private onArrow(p: Pointer) { const a = this.arrow(); if (!a) return null; const px = p.vp.pixel(a.c), l = p.vp.projectLine(a.c, add(a.c, mul(a.n, px * 70))); return l && Math.hypot(l[2] - l[0], l[3] - l[1]) > 8 && segDist(p.x, p.y, l) < 8 ? a : null; }
  down(p: Pointer) {
    if (this.mode === 'auto') { this.auto.down(p); return; }
    const a = this.onArrow(p);
    if (a) { const { o, d } = p.vp.ray(p.x, p.y); this.push = { ref: a.ref, from: p, n: a.n, c: a.c, t0: closestOnAxis(o, d, a.c, a.n), by: 0, grow: p.shift, base: this.ed.doc.objects.get(a.ref.uid) as Solid }; return; }
    if (p.vp.flat) return;
    const h = this.ed.pickFree(p);
    if (!h) { if (!p.ctrl) this.faces = []; return; }
    const s = this.ed.doc.objects.get(h.uid) as Solid;
    if (p.alt) { const x = s.sides[h.face!]; this.ed.useMaterial(x.material); this.sample = x; this.ed.say(`Picked ${x.material.toLowerCase()}.`); return; }
    // As in Hammer, a click also makes that texture the current one, ready to paint with a right click.
    if (!p.ctrl) { const x = s.sides[h.face!]; if (x.material.toLowerCase() !== this.ed.prefs.material.toLowerCase()) this.ed.useMaterial(x.material); }
    const add2: FaceRef[] = p.shift ? s.sides.map((_, i) => ({ uid: h.uid, side: i })) : [{ uid: h.uid, side: h.face! }];
    const has = (f: FaceRef) => this.faces.some((x) => x.uid === f.uid && x.side === f.side);
    if (p.ctrl) this.faces = add2.every(has) ? this.faces.filter((f) => !add2.some((x) => x.uid === f.uid && x.side === f.side)) : [...this.faces, ...add2.filter((f) => !has(f))];
    else if (this.mode === 'push' || !add2.every(has)) this.faces = add2;
    if (p.ctrl) this.sweep = add2.some(has) ? 'add' : 'drop';
    if (this.mode !== 'push' && !p.ctrl && !p.shift) this.grab(p, h);
  }
  private grab(p: Pointer, h: Hit) {
    const d = this.ed.doc, base = [...new Set(this.faces.map((f) => f.uid))].map((u) => d.objects.get(u) as Solid), all = this.sides().flatMap((x) => geoOf(x.solid).faces[x.i]);
    this.work = { mode: this.mode as 'slide', n: h.normal, at: h.point, c: middle(all), base, next: null, text: '', from: p };
  }
  private pull(p: Pointer) {
    const w = this.work!, { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, w.n, dot(w.n, w.at)); if (!q || dist(q, o) > 30000 || (!w.next && Math.hypot(p.x - w.from.x, p.y - w.from.y) < 4)) return;
    const c = sub(w.c, mul(w.n, dot(w.n, sub(w.c, w.at)))), free = p.alt || !this.ed.prefs.snap; let f: (s: Side) => Side;
    if (w.mode === 'slide') { const by = sub(q, w.at).map((x) => (free ? x : this.ed.snapTo(x))) as Vec3; w.text = by.map(n0).join(' '); f = (s) => slide(s, by); }
    else if (w.mode === 'scale') { let k = Math.max(0.02, dist(q, c) / Math.max(4, dist(w.at, c))); if (!free) k = k < 1 ? 1 / (Math.round(4 / k) / 4) : Math.round(k * 4) / 4; w.text = `${Math.round(k * 100)}%`; f = (s) => scaleAt(s, w.c, k); }
    else { const u = norm(cross(w.n, Math.abs(w.n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), v = cross(w.n, u), a = (x: Vec3) => Math.atan2(dot(sub(x, c), v), dot(sub(x, c), u)); let deg = (a(q) - a(w.at)) * 180 / Math.PI; deg = free ? Math.round(deg) : snap(deg, this.ed.prefs.turn); deg = ((deg + 540) % 360) - 180; w.text = `${deg}°`; f = (s) => turnAt(s, w.c, dot(cross(s.u.axis, s.v.axis), w.n) < 0 ? -deg : deg); }
    w.next = w.base.map((s) => ({ ...s, sides: s.sides.map((x, i) => (this.faces.some((r) => r.uid === s.uid && r.side === i) ? f(x) : x)) })); this.ed.doc.setPreview(w.next);
  }
  /** Every face that lies flat with a picked one, touches it and has the same texture. */
  spread(sameMaterial = true) { const l = [...this.ed.doc.objects.values()].filter((o): o is Solid => o.kind === 'solid' && this.ed.isVisible(o.uid) && !this.ed.isLocked(o.uid)), out: FaceRef[] = []; for (const f of this.faces.slice(0, 200)) if (!out.some((x) => x.uid === f.uid && x.side === f.side)) out.push(...flatArea(l, f, sameMaterial).filter((x) => !out.some((y) => y.uid === x.uid && y.side === x.side))); this.faces = out; }
  dbl(p: Pointer) { if (this.mode === 'auto') return; const h = this.ed.pickFree(p); if (h) { this.work = null; this.faces = [{ uid: h.uid, side: h.face! }]; this.spread(); } }
  sample: Side | null = null; /** Adding or removing every face the pointer passes over. */ private sweep: 'add' | 'drop' | null = null;
  move(p: Pointer, held: boolean) {
    if (this.mode === 'auto') { this.auto.move(p, held); return; }
    if (held && this.work) { this.pull(p); return; }
    if (held && this.sweep) { const h = this.ed.pickFree(p); if (h) { const on = this.faces.some((x) => x.uid === h.uid && x.side === h.face); if (this.sweep === 'add' && !on) this.faces = [...this.faces, { uid: h.uid, side: h.face! }]; else if (this.sweep === 'drop' && on) this.faces = this.faces.filter((x) => x.uid !== h.uid || x.side !== h.face); } return; }
    this.hot = !!this.onArrow(p);
    if (!held || !this.push) return;
    const u = this.push, { o, d } = p.vp.ray(p.x, p.y), t = closestOnAxis(o, d, u.c, u.n) - u.t0, ax = u.n.findIndex((v) => Math.abs(v) > 0.999);
    const by = ax >= 0 ? (this.ed.snapTo(u.c[ax] + t * u.n[ax]) - u.c[ax]) * u.n[ax] : this.ed.snapTo(t);
    const r = u.grow ? growFrom(u.base, u.ref.side, by) : pushFace(u.base, u.ref.side, by);
    if (r) { u.by = by; this.ed.doc.setPreview([u.grow ? { ...r, uid: -1 } : r]); } else if (u.grow && !by) { u.by = 0; this.ed.doc.setPreview(null); }
  }
  up() { this.sweep = null; if (this.mode === 'auto') { this.auto.up(); return; } const w = this.work; this.work = null; if (w) { if (w.next) this.ed.doc.edit({ slide: 'Slide texture', scale: 'Scale texture', turn: 'Rotate texture' }[w.mode], (t) => w.next!.forEach((s) => t.set(s))); return; } const u = this.push; this.push = null; if (!u) return; if (u.grow) { const n = u.by ? growFrom(u.base, u.ref.side, u.by) : null; this.ed.doc.setPreview(null); if (n) this.ed.doc.edit('Pull out a brush', (t) => { const a = t.add(n) as Solid; this.faces = [{ uid: a.uid, side: Math.max(0, geoOf(a).planes.findIndex((x) => dot(x.n, u.n) * u.by > 0.999 * Math.abs(u.by))) }]; }); return; } const r = u.by ? pushFace(u.base, u.ref.side, u.by) : null; if (r) this.ed.doc.edit('Push face', (t) => t.set(r)); else this.ed.doc.setPreview(null); }
  /** Right click paints the current material, continuing the texture from the last face picked. */
  right(p: Pointer) {
    const h = this.ed.pickFree(p);
    if (!h || this.mode === 'auto') { this.ed.setTool('select'); return; }
    const ref = { uid: h.uid, side: h.face! }, src = this.faces.length === 1 ? this.sides()[0]?.side : null, mat = this.ed.prefs.material;
    this.edit('Apply texture', (s) => src && src !== s && src.material.toLowerCase() === mat.toLowerCase() ? wrapFrom(src, { ...s, material: mat }) : { ...s, material: mat }, undefined, [ref]);
    this.ed.useMaterial(mat);
    this.faces = [ref];
  }
  key(e: KeyboardEvent) {
    const k = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
    if (k && this.faces.length && !e.ctrlKey) { const g = this.ed.prefs.snap ? this.ed.prefs.grid : 1; this.edit('Slide texture', (s) => slide(s, add(mul(s.u.axis, k[0] * g), mul(s.v.axis, k[1] * g))), 'arrows'); return true; }
    if (e.key === 'Escape') { if (this.work) { this.work = null; this.ed.doc.setPreview(null); } else if (this.push) { this.push = null; this.ed.doc.setPreview(null); } else if (this.faces.length) this.faces = []; else this.ed.setTool('select'); return true; } return false; }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (this.mode === 'auto') { this.auto.draw(c, v); return; }
    for (const f of this.marks ? this.faces.slice(0, 400) : []) {
      const s = this.ed.doc.shown(f.uid) as Solid | undefined, poly = s && geoOf(s).faces[f.side];
      if (!poly?.length) continue;
      const pts = poly.map((q) => v.project(q));
      if (pts.every(Boolean)) { c.beginPath(); pts.forEach((q, i) => i ? c.lineTo(...q!) : c.moveTo(...q!)); c.closePath(); c.fillStyle = 'rgba(255,106,61,.16)'; c.fill(); }
      poly.forEach((q, i) => line(c, v, q, poly[(i + 1) % poly.length], ACCENT, 1.5));
    }
    if (this.work?.next) { const s = v.project(this.work.mode === 'slide' ? this.work.at : this.work.c); if (s) { if (this.work.mode !== 'slide') handle(c, s, ACCENT, 4, true); label(c, this.work.text, s[0], s[1] - 20); } }
    const a = this.arrow();
    if (!a) return;
    const px = v.pixel(a.c), l = v.projectLine(a.c, add(a.c, mul(a.n, px * 58)));
    if (!l || Math.hypot(l[2] - l[0], l[3] - l[1]) < 8) return;
    const col = this.hot || this.push ? WHITE : ACCENT, t = Math.atan2(l[3] - l[1], l[2] - l[0]);
    c.strokeStyle = c.fillStyle = col; c.lineWidth = 2.5; c.beginPath(); c.moveTo(l[0], l[1]); c.lineTo(l[2], l[3]); c.stroke();
    c.beginPath(); c.moveTo(l[2] + Math.cos(t) * 13, l[3] + Math.sin(t) * 13); c.lineTo(l[2] + Math.cos(t + 1.9) * 6, l[3] + Math.sin(t + 1.9) * 6); c.lineTo(l[2] + Math.cos(t - 1.9) * 6, l[3] + Math.sin(t - 1.9) * 6); c.fill();
    if (this.push?.by) label(c, n0(this.push.by), l[2], l[3] - 20);
  }
}
/** Folds a texture around the edge between two faces so it runs on without a seam. */
export function wrapFrom(a: Side, b: Side): Side {
  const pa = planeOf(a.plane), pb = planeOf(b.plane), ax = cross(pa.n, pb.n), l = Math.hypot(...ax);
  const same = { ...b, u: a.u, v: a.v, rotation: a.rotation, lightmap: a.lightmap };
  if (l < 1e-4) return same;
  const k = mul(ax, 1 / l), ang = Math.atan2(l, dot(pa.n, pb.n)), cs = Math.cos(ang), sn = Math.sin(ang);
  const turn = (v: Vec3): Vec3 => add(add(mul(v, cs), mul(cross(k, v), sn)), mul(k, dot(k, v) * (1 - cs)));
  // A point on both planes stays fixed.
  const x = mul(add(mul(cross(pb.n, ax), pa.d), mul(cross(ax, pa.n), pb.d)), 1 / (l * l));
  const ax2 = (t: Side['u']) => { const axis = turn(t.axis).map((q) => Math.round(q * 1e6) / 1e6 + 0) as Vec3; return { axis, scale: t.scale, shift: Math.round((dot(x, t.axis) / t.scale + t.shift - dot(x, axis) / t.scale) * 1e4) / 1e4 }; };
  return { ...same, u: ax2(a.u), v: ax2(a.v) };
}
export function alignSide(s: Side, how: 'world' | 'face'): Side { const n = planeOf(s.plane).n, [u, v] = how === 'world' ? worldAxes(n) : faceAxes(n); return { ...s, u: { ...s.u, axis: u }, v: { ...s.v, axis: v }, rotation: 0 }; }

/** The six sides of a box. */
const boxFaces = (b: Box): Vec3[][] => { const c = (i: number): Vec3 => [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]; return [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]].map((f) => f.map(c)); };
/** Whether any of these faces shows inside a rectangle on screen. */
function touches(v: Viewport, faces: Vec3[][], x0: number, y0: number, x1: number, y1: number): boolean {
  return faces.some((f) => {
    let q = f.map((p) => v.project(p) as [number, number] | null).filter((p): p is [number, number] => !!p);
    if (q.length < 2) return false;
    // Cut the face down to the rectangle. Anything left means they overlap.
    for (const [i, at, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const) { const out: [number, number][] = []; q.forEach((a, k) => { const b = q[(k + 1) % q.length], da = (a[i] - at) * sign, db = (b[i] - at) * sign; if (da >= 0) out.push(a); if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } }); q = out; if (!q.length) return false; }
    return true;
  });
}

class ClipTool implements Tool {
  id = 'clip' as const;
  keep: 'front' | 'back' | 'both' = 'front';
  /** How many equal pieces to cut into. 1 makes a single cut. */
  slices = 1; /** Puts the chosen material on the new faces. */ skin = false;
  private pts: Vec3[] = []; private n: Vec3 = [0, 0, 1]; private drag = -1; private placing = false;
  constructor(private ed: Editor) {}
  leave() { this.pts = []; this.drag = -1; }
  get ready() { return this.pts.length > 1 && dist(this.pts[0], this.pts[1]) > 0.5; }
  private spot(p: Pointer): { q: Vec3; n: Vec3 } | null {
    const s = this.ed.snapTo.bind(this.ed);
    if (p.vp.flat) return { q: p.vp.unproject(p.x, p.y).map(s) as Vec3, n: p.vp.forward };
    const h = this.ed.pick(p);
    if (!h) return null;
    const n = h.normal, ax = [0, 1, 2].reduce((m, i) => Math.abs(n[i]) > Math.abs(n[m]) + 1e-6 ? i : m, 0), q = h.point.map((v, i) => i === ax ? v : s(v)) as Vec3;
    q[ax] = (dot(n, h.point) - [0, 1, 2].reduce((t, i) => i === ax ? t : t + n[i] * q[i], 0)) / n[ax];
    return { q, n };
  }
  down(p: Pointer) {
    this.drag = this.pts.findIndex((q) => near(p.vp.project(q), p.x, p.y, 9));
    if (this.drag >= 0) return;
    if (!p.vp.flat && !this.ed.doc.selectedSolids().length) { const h = this.ed.pickFree(p); if (h) this.ed.doc.select([h.uid]); }
    const s = this.spot(p);
    if (!s) return;
    if (this.pts.length >= 3 || (this.pts.length === 2 && p.vp.flat)) this.pts = [];
    if (!this.pts.length) this.n = s.n;
    this.pts.push(s.q); this.drag = this.pts.length - 1; this.placing = true;
  }
  move(p: Pointer, held: boolean) {
    if (!held || this.drag < 0) return;
    const s = this.spot(p);
    if (!s) return;
    // Dragging away from the first point draws the whole cut in one go.
    if (this.placing && this.pts.length === 1 && dist(s.q, this.pts[0]) > 0.5) { this.pts.push(s.q); this.drag = 1; } else this.pts[this.drag] = s.q;
  }
  up() { this.drag = -1; this.placing = false; }
  plane(): [Vec3, Vec3, Vec3] | null { if (!this.ready) return null; const [a, b, c] = this.pts, t = c && Math.hypot(...cross(sub(b, a), sub(c, a))) > 0.1 ? c : add(a, mul(this.n, 64)); return [a, b, t]; }
  private parts() { const p = this.plane(); if (!p) return []; return this.ed.doc.selectedSolids().map((s) => ({ s, cut: clipSolid(s, p, this.mat) })); }
  private get mat() { return this.skin ? this.ed.prefs.material : undefined; }
  /** Sets the cut through the middle of the selection. */
  through(ax: number) { const l = this.ed.doc.selectedSolids(); if (!l.length) { this.ed.say('Select the brushes to cut first.', true); return; } const c = boxCenter(this.ed.bounds(l.map((s) => s.uid))), a = E[(ax + 1) % 3], b = E[(ax + 2) % 3], [w, h] = [32, 32]; this.n = b; this.pts = [sub(c, mul(a, w)), add(c, mul(a, w)), add(c, mul(b, h))]; }
  /** Every piece when cutting into slices along the direction of the cut. */
  private sliced(): { s: Solid; parts: Solid[] }[] {
    const p = this.plane(), l = this.ed.doc.selectedSolids(); if (!p || !l.length) return [];
    const n = planeOf(p).n, ds = l.flatMap((s) => geoOf(s).verts.map((v) => dot(n, v))), lo = Math.min(...ds), step = (Math.max(...ds) - lo) / this.slices, base = dot(n, p[0]);
    return l.map((s) => { let rest: Solid | null = s; const parts: Solid[] = []; for (let i = 1; i < this.slices && rest; i++) { const by = mul(n, lo + step * i - base), [back, front] = clipSolid(rest, p.map((q) => add(q, by)) as [Vec3, Vec3, Vec3], this.mat); if (back) parts.push(back); rest = front; } if (rest) parts.push(rest); return { s, parts }; });
  }
  apply() {
    if (this.slices > 1) {
      const l = this.sliced().filter((x) => x.parts.length > 1); if (!l.length) { this.ed.say(this.ready ? 'Select the brushes to cut first.' : 'Draw a line to cut along first.', true); return; }
      this.ed.doc.edit('Slice', (t) => { const sel = new Set(this.ed.doc.selection), ids = new Map<number, number[]>(); for (const { s, parts } of l) { const a = t.fill({ ...parts[0], uid: s.uid, id: s.id }); t.set(a); const rest = parts.slice(1).map((x) => { const n = t.add({ ...x, kind: 'solid' }); if (sel.has(s.uid)) sel.add(n.uid); return { was: x, now: n }; }); track(ids, s, a, rest); } relink(t, ids); t.sel = sel; });
      this.tore(l.flatMap((x) => [{ s: x.s, parts: x.parts }]));
      this.pts = []; return;
    }
    const l = this.parts().filter((x) => x.cut[0] && x.cut[1]);
    if (!l.length) { this.ed.say(this.ed.doc.selection.size ? 'The cut does not cross the selection.' : 'Select the brushes to cut first.', true); return; }
    this.ed.doc.edit('Clip', (t) => {
      const sel = new Set(this.ed.doc.selection), ids = new Map<number, number[]>();
      for (const { s, cut: [back, front] } of l) {
        const main = this.keep === 'back' ? back! : front!;
        const a = t.fill(main), rest: { was: Solid; now: Solid }[] = []; t.set(a);
        if (this.keep === 'both') { const n = t.add({ ...back!, kind: 'solid' }); if (sel.has(s.uid)) sel.add(n.uid); rest.push({ was: back!, now: n }); }
        track(ids, s, a, rest);
      }
      relink(t, ids);
      t.sel = sel;
    });
    this.tore(l.map((x) => ({ s: x.s, parts: x.cut.filter((c): c is Solid => !!c) })));
    this.pts = [];
  }
  /** Says so when a cut went through terrain, which cannot be cut. */
  private tore(l: { s: Solid; parts: Solid[] }[]) { if (l.some(({ s, parts }) => s.sides.some((x) => x.disp && !parts.some((p) => p.sides.some((y) => y.disp && y.id === x.id))))) this.ed.say('Terrain on the cut faces was lost, because terrain cannot be cut. Undo brings it back.', true); }
  cycle() { this.keep = this.keep === 'front' ? 'back' : this.keep === 'back' ? 'both' : 'front'; this.ed.redraw(); this.ed.notify(); }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter') { this.apply(); return true; }
    if (e.key === 'Tab') { this.cycle(); e.preventDefault(); return true; }
    if (e.key === 'Escape') { if (this.pts.length) this.pts = []; else this.ed.setTool('select'); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (this.slices > 1) for (const { parts } of this.sliced()) for (const s of parts) { const g = geoOf(s); for (const [a, b] of g.edges) line(c, v, g.verts[a], g.verts[b], ink(v), 1.5); }
    else for (const { cut: [back, front] } of this.parts()) {
      const one = (s: Solid | null, on: boolean) => { if (!s) return; const g = geoOf(s); for (const [a, b] of g.edges) line(c, v, g.verts[a], g.verts[b], on ? ink(v) : '#e5484d', on ? 2 : 1, on ? [] : [3, 4]); };
      one(this.keep === 'front' ? back : front, this.keep === 'both'); one(this.keep === 'front' ? front : back, true);
    }
    if (this.pts.length > 1) line(c, v, this.pts[0], this.pts[1], ACCENT, 2);
    this.pts.forEach((p, i) => { const s = v.project(p); handle(c, s, ACCENT, 5, true); if (s && this.pts.length > 1) label(c, String(i + 1), s[0], s[1] - 14); });
    if (this.pts.length > 1 && v.flat) { const s = v.project(mul(add(this.pts[0], this.pts[1]), 0.5)); if (s) label(c, n0(dist(this.pts[0], this.pts[1])), s[0], s[1] + 16); }
  }
}

class VertexTool implements Tool {
  id = 'vertex' as const;
  /** Picked corners, by position, so corners shared between brushes move together. */
  picked: Vec3[] = []; private drag: { from: Pointer; at: Vec3; pts: Vec3[]; by: Vec3; bad: boolean } | null = null; private box: [Pointer, Pointer] | null = null; private hot: Vec3[] | null = null;
  /** New corners from splitting a face. They become part of the brush once they are pulled out. */
  private extra = new Map<number, Vec3[]>(); private ends: Vec3[][] = [];
  constructor(private ed: Editor) {}
  leave() { this.picked = []; this.drag = null; this.extra.clear(); this.ends = []; this.ed.doc.setPreview(null); }
  /** Every point of a brush, new ones last so the old keep their numbers. */
  private all(s: Solid): Vec3[] { return [...geoOf(s).verts, ...(this.extra.get(s.uid) ?? [])]; }
  /** Puts a new edge across a face, between the middles of two picked edges. */
  split() {
    if (this.ends.length === 2) for (const s of this.solids()) {
      const g = geoOf(s), on = g.faces.find((f) => this.ends.every((e) => e.every((q) => this.has(f, q)))); if (!on) continue;
      const mids = this.ends.map((e) => mul(add(e[0], e[1]), 0.5)); this.extra.set(s.uid, mids); this.picked = mids; this.ends = []; this.ed.redraw(); this.ed.notify(); return;
    }
    this.ed.say('Pick two edges of the same face first. Hold Ctrl for the second.', true);
  }
  /** Spreads the picked corners from their middle, or pulls them in. */
  scale(k: number) { if (this.picked.length < 2) return; const c = middle(this.picked); this.remap('Scale corners', (p) => add(c, mul(sub(p, c), k))); }
  docChanged() { if (this.drag) return; for (const u of this.extra.keys()) if (!this.solids().some((s) => s.uid === u)) this.extra.delete(u); const v = this.verts(); this.picked = this.picked.filter((p) => v.some((q) => dist(p, q) < 0.05)); }
  private solids() { return this.ed.doc.selectedSolids(); }
  verts(): Vec3[] { const out: Vec3[] = []; for (const s of this.solids()) for (const v of this.all(s)) if (!out.some((o) => dist(o, v) < 0.05)) out.push(v); return out; }
  private at(p: Pointer): Vec3[] | null {
    let best: Vec3[] | null = null, bd = 9;
    const see = (q: Vec3[], at: Vec3, bias: number) => { const s = p.vp.project(at); if (!s) return; const d = Math.hypot(s[0] - p.x, s[1] - p.y) + bias; if (d < bd) { bd = d; best = q; } };
    const all = this.verts();
    const w = this.grabs; if (w === 'all' || w === 'corner') for (const v of all) see([v], v, 0);
    if (w === 'face') for (const s of this.solids()) { const g = geoOf(s); g.faces.forEach((f, i) => { if (f.length && (p.vp.flat || dot(g.planes[i].n, sub(p.vp.eye, f[0])) > 0)) see(f, middle(f), 0); }); }
    if (w === 'all' || w === 'edge') for (const s of this.solids()) { const g = geoOf(s); for (const [a, b] of g.edges) see([g.verts[a], g.verts[b]], mul(add(g.verts[a], g.verts[b]), 0.5), 2); }
    // In a flat view one corner on screen stands for every corner behind it.
    if (best && p.vp.flat) { const [r, u] = p.vp.axes, b = best as Vec3[]; best = all.filter((v) => b.some((q) => Math.abs(q[r] - v[r]) < 0.05 && Math.abs(q[u] - v[u]) < 0.05)); }
    return best;
  }
  /** Which kind of handle can be grabbed. */
  grabs: 'all' | 'corner' | 'edge' | 'face' = 'all';
  /** Moves each picked corner to a new place. */
  remap(name: string, f: (v: Vec3) => Vec3) {
    const pts = this.picked, next: Solid[] = []; for (const s of this.solids()) { const l = this.all(s); if (!l.some((q) => this.has(pts, q))) continue; const r = hullSolid(l.map((q) => (this.has(pts, q) ? f(q) : q)), s); if (!r) { this.ed.say('That would flatten a brush, so nothing changed.', true); return; } next.push(r); }
    if (next.length) { this.ed.doc.edit(name, (t) => { for (const s of next) t.set(t.fill(s)); }); this.extra.clear(); this.picked = pts.map(f); this.docChanged(); }
  }
  private has = (l: Vec3[], v: Vec3) => l.some((q) => dist(q, v) < 0.05);
  down(p: Pointer) {
    const h = this.at(p);
    if (!h) { if (!this.solids().length && !p.vp.flat) { const x = this.ed.pickFree(p); if (x) this.ed.doc.select([x.uid]); return; } this.box = [p, p]; return; }
    // Edges are remembered as edges, so a face can be split between two of them.
    if (h.length === 2) { const same = (e: Vec3[]) => e.every((q) => this.has(h, q)); this.ends = p.ctrl ? (this.ends.some(same) ? this.ends.filter((e) => !same(e)) : [...this.ends, h]) : [h]; } else if (!p.ctrl) this.ends = [];
    if (p.ctrl) { const on = h.every((v) => this.has(this.picked, v)); this.picked = on ? this.picked.filter((v) => !this.has(h, v)) : [...this.picked, ...h.filter((v) => !this.has(this.picked, v))]; return; }
    if (!h.every((v) => this.has(this.picked, v))) this.picked = h;
    this.drag = { from: p, at: h.length > 1 && !p.vp.flat ? middle(h) : h[0], pts: this.picked, by: [0, 0, 0], bad: false };
  }
  move(p: Pointer, held: boolean) {
    if (!held) { this.hot = this.at(p); return; }
    if (this.box) { this.box = [this.box[0], p]; return; }
    const d = this.drag;
    if (!d) return;
    const v = p.vp; let to: Vec3 | null;
    if (v.flat) to = v.unproject(p.x, p.y, d.at);
    else { const { o, d: r } = v.ray(p.x, p.y); if (p.alt) { const n = norm([v.forward[0], v.forward[1], 0]); to = rayPlane(o, r, n, dot(n, d.at)); if (to) to = [d.at[0], d.at[1], to[2]]; } else { const f = v.forward, ax = Math.abs(f[2]) > 0.35 ? 2 : Math.abs(f[0]) > Math.abs(f[1]) ? 0 : 1; to = rayPlane(o, r, E[ax], d.at[ax]); } }
    if (!to || dist(to, d.at) > 20000) return;
    this.shift(d, to.map((x, i) => Math.abs(x - d.at[i]) < 1e-6 ? 0 : this.ed.snapTo(x) - d.at[i]) as Vec3);
  }
  private shift(d: NonNullable<VertexTool['drag']>, by: Vec3) {
    d.by = by; d.bad = false;
    const next: Obj[] = [];
    for (const s of this.solids()) { const l = this.all(s), ex = this.extra.get(s.uid); if (!l.some((q) => this.has(d.pts, q))) continue; const r = Math.hypot(...by) < 1e-6 ? s : hullSolid(l.map((q) => this.has(d.pts, q) ? add(q, by) : q), s);
      // A new corner pushed inward would dent the brush, which the game cannot use.
      if (r && !(by.some(Boolean) && ex?.some((q) => this.has(d.pts, q) && !this.has(geoOf(r).verts, add(q, by))))) next.push(r); else d.bad = true; }
    this.result = next; this.ed.doc.setPreview(next);
  }
  private result: Obj[] = [];
  up(p: Pointer) {
    if (this.box) {
      const [a] = this.box, x0 = Math.min(a.x, p.x), x1 = Math.max(a.x, p.x), y0 = Math.min(a.y, p.y), y1 = Math.max(a.y, p.y);
      this.box = null;
      const inside = x1 - x0 < 4 && y1 - y0 < 4 ? [] : this.verts().filter((v) => { const s = p.vp.project(v); return s && s[0] >= x0 && s[0] <= x1 && s[1] >= y0 && s[1] <= y1; });
      this.picked = p.ctrl ? [...this.picked, ...inside.filter((v) => !this.has(this.picked, v))] : inside;
      return;
    }
    const d = this.drag;
    if (!d) return;
    if (Math.hypot(...d.by) < 1e-6) { this.drag = null; this.ed.doc.setPreview(null); return; }
    if (d.bad) { this.drag = null; this.ed.doc.setPreview(null); this.ed.say(this.extra.size ? 'A new corner has to be pulled outward. Brushes cannot have dents.' : 'That would flatten a brush, so nothing changed.', true); return; }
    this.commit(d.by);
  }
  private commit(by: Vec3) { const r = this.result; this.ed.doc.edit('Move corners', (t) => { for (const o of r) if (o.kind === 'solid') t.set(t.fill(o)); }); this.extra.clear(); this.picked = this.picked.map((v) => add(v, by)); this.drag = null; this.docChanged(); }
  key(e: KeyboardEvent) {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyF') { this.split(); return true; }
    if (e.altKey && !e.ctrlKey && e.code === 'KeyE') { const f = document.getElementById('v-scale') as HTMLInputElement | null; f?.focus(); f?.select(); return true; }
    if (e.key === 'Escape' && this.extra.size && !this.drag) { this.extra.clear(); this.docChanged(); return true; }
    if (e.key === 'Escape') { if (this.drag) { this.drag = null; this.ed.doc.setPreview(null); } else if (this.picked.length) this.picked = []; else this.ed.setTool('select'); return true; }
    const k = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, number[]>)[e.key];
    if (k && this.picked.length && this.ed.active.flat) {
      const [r, u] = this.ed.active.axes, by: Vec3 = [0, 0, 0], g = this.ed.prefs.snap ? this.ed.prefs.grid : 1; by[r] = k[0] * g; by[u] = k[1] * g;
      const d = { from: this.ed.hover!, at: this.picked[0], pts: this.picked, by, bad: false };
      this.shift(d, by); if (d.bad) this.ed.doc.setPreview(null); else this.commit(by);
      return true;
    }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const moved = (q: Vec3): Vec3 => this.drag && this.has(this.drag.pts, q) ? add(q, this.drag.by) : q;
    if (this.grabs === 'face') for (const s of this.solids()) { const g = geoOf(s); g.faces.forEach((f, i) => { if (f.length && (v.flat || dot(g.planes[i].n, sub(v.eye, f[0])) > 0)) handle(c, v.project(moved(middle(f))), '#5aa9ff', 4, true); }); }
    if (this.grabs === 'all' || this.grabs === 'edge') for (const s of this.solids()) { const g = geoOf(s); for (const [a, b] of g.edges) handle(c, v.project(mul(add(moved(g.verts[a]), moved(g.verts[b])), 0.5)), '#f0c53d', 2.5); }
    for (const [a, b] of this.extra.values()) line(c, v, moved(a), moved(b), ACCENT, 2);
    for (const q of this.verts()) handle(c, v.project(moved(q)), this.drag?.bad ? '#e5484d' : this.has(this.picked, q) ? ACCENT : this.hot && this.has(this.hot, q) ? '#ffd9cc' : WHITE, 4);
    if (this.drag) { const s = v.project(moved(this.drag.at)); if (s && Math.hypot(...this.drag.by) > 0) label(c, this.drag.by.map(n0).join(' '), s[0], s[1] - 18); }
    if (this.box && this.box[0].vp === v) { const [a, b] = this.box; c.strokeStyle = ACCENT; c.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y); }
  }
}

/** Places the 3D view's cameras by dragging them in a flat view. */
class CameraTool implements Tool {
  id = 'camera' as const;
  private drag: { i: number; end: 'eye' | 'look' } | null = null; private last: Pointer | null = null;
  constructor(private ed: Editor) {}
  leave() { this.drag = null; }
  private at(p: Pointer) { const l = this.ed.cameras(); for (const i of [this.ed.cam, ...l.keys()]) for (const end of ['look', 'eye'] as const) if (near(p.vp.project(l[i][end]), p.x, p.y, 9)) return { i, end }; return null; }
  down(p: Pointer) {
    this.last = p; if (!p.vp.flat) return;
    this.drag = this.at(p);
    if (this.drag) { this.ed.useCamera(this.drag.i); return; }
    const l = this.ed.cameras(), eye = p.vp.unproject(p.x, p.y, l[this.ed.cam].eye), look = add(eye, this.ed.eyes.forward);
    if (p.shift) this.ed.addCamera({ eye, look }); else this.ed.setCamera({ eye, look });
    this.drag = { i: this.ed.cam, end: 'look' };
  }
  move(p: Pointer, held: boolean) {
    if (!held) return;
    const was = this.last; this.last = p;
    if (!p.vp.flat) { if (was) this.ed.look(p.vp, p.x - was.x, p.y - was.y); return; }
    const d = this.drag; if (!d) return;
    const c = this.ed.cameras()[this.ed.cam], q = p.vp.unproject(p.x, p.y, c[d.end]);
    if (d.end === 'eye') this.ed.setCamera({ eye: q, look: add(q, sub(c.look, c.eye)) }); else if (dist(q, c.eye) > 1) this.ed.setCamera({ eye: c.eye, look: q });
  }
  up() { this.drag = null; }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape') { this.ed.setTool('select'); return true; }
    const n = this.ed.cameras().length; if (e.key === 'PageDown' || e.key === 'PageUp') { this.ed.useCamera((this.ed.cam + (e.key === 'PageDown' ? 1 : n - 1)) % n); return true; }
    if (e.key === 'Delete') { if (n > 1) this.ed.dropCamera(); else this.ed.say('The last camera has to stay.', true); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (!v.flat) return;
    this.ed.cameras().forEach((k, i) => {
      const on = i === this.ed.cam, col = on ? ACCENT : '#5aa9ff', a = v.project(k.eye)!, b = v.project(k.look)!;
      line(c, v, k.eye, k.look, col, on ? 2 : 1);
      if (on) { const t = Math.atan2(b[1] - a[1], b[0] - a[0]), l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 12) { const f = Math.atan(Math.tan(this.ed.eyes.fovNow * Math.PI / 360) * this.ed.eyes.w / this.ed.eyes.h); c.fillStyle = 'rgba(255,106,61,.12)'; c.beginPath(); c.moveTo(...a); c.arc(a[0], a[1], l, t - f, t + f); c.closePath(); c.fill(); } }
      handle(c, a, col, 5, true); handle(c, b, WHITE, 3);
    });
  }
}

export type TerrainMode = 'new' | 'raise' | 'lower' | 'smooth' | 'flatten' | 'rough' | 'paint' | 'erase';
class SculptTool implements Tool {
  id = 'sculpt' as const;
  private work: Map<number, Solid> | null = null; private at: { p: Vec3; n: Vec3 } | null = null; private last: Pointer | null = null; private timer = 0; private level: Vec3 = [0, 0, 0]; private told = false; private near: number[] = [];
  private rect: { a: Vec3; b: Vec3 } | null = null;
  constructor(private ed: Editor) {}
  private get o() { return this.ed.prefs.sculpt; }
  /** The way the ground faced when this stroke began, so that a long pull does not grow into a balloon. */ private lean = new Map<string, Vec3[]>();
  private stop() { clearInterval(this.timer); this.timer = 0; }
  /** Faces picked with the Texture tool, or the pieces shaped last. They count until something else is selected. */
  private kept: FaceRef[] = []; private sel = ''; private get now() { return [...this.ed.doc.selection].join(); } /** The faces came along from the Texture tool. */ brought = false;
  /** The faces that changes to whole pieces go to. Of a selected brush that is its terrain, or its top if it has none. */
  picks(): FaceRef[] {
    const d = this.ed.doc, k = this.sel === this.now ? this.kept.filter((f) => { const o = d.objects.get(f.uid); return o?.kind === 'solid' && f.side < o.sides.length; }) : []; if (k.length) return k;
    return d.selectedSolids().flatMap((s) => this.ofBrush(s));
  }
  private ofBrush(s: Solid): FaceRef[] { const land = s.sides.flatMap((x, side) => (x.disp ? [{ uid: s.uid, side }] : [])); if (land.length) return land; const n = geoOf(s).planes.map((q) => q.n[2]), side = n.indexOf(Math.max(...n)); return side < 0 ? [] : [{ uid: s.uid, side }]; }
  /** A brush that comes with every face picked counts as the brush itself. */
  private bring(l: FaceRef[]): FaceRef[] { return [...new Set(l.map((f) => f.uid))].flatMap((u) => { const s = this.ed.doc.objects.get(u) as Solid, own = l.filter((f) => f.uid === u); return own.length === s.sides.length ? this.ofBrush(s) : own; }); }
  private keep(l: Iterable<Solid>) { this.kept = [...l].flatMap((s) => s.sides.flatMap((x, side) => (x.disp ? [{ uid: s.uid, side }] : []))); this.sel = this.now; this.ed.notify(); }
  enter() { const f = this.bring(this.ed.tools.face.left); this.kept = f; this.brought = f.length > 0; this.sel = this.now; if (this.o.mode !== 'new' && !this.o.make && !this.any()) this.ed.set('sculpt', { ...this.o, mode: 'new' }); }
  leave() { this.stop(); this.work = null; this.rect = null; this.at = null; this.ed.doc.setPreview(null); }
  private any() { for (const o of this.ed.doc.objects.values()) if (o.kind === 'solid' && o.sides.some((s) => s.disp)) return true; return false; }
  /** A face that could become terrain: four sides, part of the world, not an editor surface. */
  private can(s: Solid, i: number) { return s.parent === 0 && s.sides.every((x) => !x.disp) && geoOf(s).faces[i]?.length === 4 && !/^tools[\\/]/i.test(s.sides[i].material); }
  private hit(p: Pointer): Hit | null {
    if (p.vp.flat) return null;
    const { o, d } = p.vp.ray(p.x, p.y), doc = this.ed.doc; let best: Hit | null = null;
    for (const h of this.ed.pickAll(p)) { const x = doc.shown(h.uid); if (x?.kind !== 'solid' || h.face === undefined) continue; if (x.sides[h.face].disp || (this.o.make && this.can(x, h.face))) { best = h; break; } if (!/^tools[\\/]/i.test(x.sides[h.face].material)) break; }
    // While a stroke is going on, its own shapes count, not the ones in the map.
    if (this.work) for (const s of this.work.values()) { const h = this.ed.rayDisp(o, d, s); if (h && (!best || h.t < best.t)) best = h; }
    return best;
  }
  /** Where on the ground the pointer is, for dragging out new terrain. */
  private floor(p: Pointer, z?: number): Vec3 | null {
    const s = (v: Vec3) => [this.ed.snapTo(v[0]), this.ed.snapTo(v[1]), v[2]] as Vec3;
    if (p.vp.flat) return p.vp.kind === 'top' ? s(p.vp.unproject(p.x, p.y, [0, 0, z ?? this.ed.tools.brush.last.min[2]])) : null;
    const { o, d } = p.vp.ray(p.x, p.y);
    if (z === undefined) { const h = this.ed.pick(p); if (h && h.normal[2] > 0.7) return s([h.point[0], h.point[1], Math.round(h.point[2])]); z = 0; }
    const q = rayPlane(o, d, [0, 0, 1], z); return q && dist(q, o) < 32000 ? s([q[0], q[1], z]) : null;
  }
  private dab() {
    const p = this.last, doc = this.ed.doc; if (!this.work || !p) return;
    const h = this.hit(p); if (!h) return;
    this.at = { p: h.point, n: h.normal };
    const { mode, radius, strength } = this.o, m = (p.shift ? 'smooth' : p.ctrl ? ({ raise: 'lower', lower: 'raise', paint: 'erase', erase: 'paint' } as Record<string, string>)[mode] ?? mode : mode) as Sculpt, reach = add(h.point, [0, 0, 0]);
    const close = (s: Solid) => { const b = geoOf(s).box, hi = Math.max(256, ...boxSize(b)) + radius; return [0, 1, 2].every((i) => reach[i] > b.min[i] - hi && reach[i] < b.max[i] + hi); };
    const way: Vec3 | undefined = m !== 'flatten' || this.o.way === 'face' ? undefined : E[['x', 'y', 'z'].indexOf(this.o.way)];
    // Plain faces only join in when a plain face was hit, so a floor under terrain stays as it is.
    const leaning = (s: Solid) => {
      if ((m === 'raise' || m === 'lower' || m === 'rough') && s.sides.some((x, i) => x.disp && !this.lean.has(`${s.uid}:${i}`))) {
        const all = this.near.flatMap((u) => { const a = doc.objects.get(u) as Solid | undefined, x = u === s.uid ? s : a?.sides.some((y) => y.disp) ? a : this.work!.get(u); return x && close(x) ? [x] : []; });
        for (const [k, l] of leans(all)) if (!this.lean.has(k)) this.lean.set(k, l);
      }
    };
    let seams: ReturnType<typeof rim> | undefined; const touched: Solid[] = [], around: Solid[] = [], land = this.work.get(h.uid) ?? doc.objects.get(h.uid) as Solid, onLand = !!land?.sides.some((x) => x.disp);
    for (const u of this.near) {
      let s = this.work.get(u) ?? doc.objects.get(u) as Solid | undefined; if (!s || !close(s)) continue;
      if (this.o.make && s.sides.every((x) => !x.disp)) {
        const g = geoOf(s), i = u === h.uid && h.face !== undefined ? h.face : onLand ? -1 : g.planes.findIndex((q, k) => dot(q.n, h.normal) > 0.999 && Math.abs(dot(q.n, h.point) - q.d) < 1 && this.can(s!, k) && inReach(g.faces[k], q.n, h.point, radius));
        if (i >= 0 && this.can(s, i)) { s = makeTerrain(s, i); touched.push(s); if (!this.told) { this.told = true; this.ed.say('That brush is terrain now. Terrain does not close off the map, so keep a normal brush behind outer walls and floors.'); } }
      }
      if (!s.sides.some((x) => x.disp)) continue;
      leaning(s); const own = s; const g = geoOf(s); let ch = false; seams ??= m === 'smooth' ? rim(this.near.map((x) => this.work!.get(x) ?? doc.objects.get(x) as Solid).filter((x) => x && close(x))) : undefined;
      const sides = s.sides.map((q, i) => { if (!q.disp || g.faces[i].length !== 4) return q; const r = dab(this.blend(q, m), g.faces[i], g.planes[i].n, { at: h.point, radius, strength, mode: m, level: this.level, way, lean: this.lean.get(`${own.uid}:${i}`), hard: this.o.hard, rim: seams }); if (r !== q) ch = true; return r; });
      if (ch) { const r = { ...s, sides }; const k = touched.indexOf(s); if (k >= 0) touched[k] = r; else touched.push(r); } else if (!touched.includes(s)) around.push(s);
    }
    for (const s of touched) this.work.set(s.uid, s);
    if (this.o.sew && touched.length) for (const s of sew([...touched, ...around])) this.work.set(s.uid, s);
    doc.setPreview([...this.work.values()]);
  }
  private warned = false;
  /** Painting needs a material with two textures. If the terrain has only one and a two-texture one is chosen, it switches over. */
  private blend(s: Side, m: string): Side {
    if (m !== 'paint') return s;
    const two = (n: string) => !!this.ed.lib.material(n).vmt?.base2, mine = this.ed.prefs.material;
    if (two(s.material)) return s; if (two(mine)) return { ...s, material: mine };
    if (!this.warned && this.ed.lib.material(s.material).state === 'ok') { this.warned = true; this.ed.say('This texture has nothing to paint with. Choose a blend material, which holds two textures, then paint again.', true); }
    return s;
  }
  private tap: { x: number; y: number; t: number; moved: boolean; h: Hit } | null = null;
  /** One click with Smooth: a sharp corner between two faces becomes a curve, anything else is smoothed out well instead of a little. */
  private settle(h: Hit) {
    const doc = this.ed.doc, list = this.near.flatMap((u) => { const s = doc.objects.get(u); return s?.kind === 'solid' ? [s] : []; }), { radius, make, sew: join } = this.o;
    const r = h.face === undefined ? null : roundCorner(list, h.uid, h.face, h.point, radius, (s, i) => make && this.can(s, i));
    if (r) { const by = new Map(r.map((s) => [s.uid, s])); if (join) for (const s of sew(list.map((s) => by.get(s.uid) ?? s).filter((s) => s.sides.some((x) => x.disp)))) by.set(s.uid, s); this.work = by; return; }
    this.work = new Map(); let land = list.filter((s) => s.sides.some((x) => x.disp));
    const reach = land.filter((s) => { const b = geoOf(s).box, m = Math.max(256, ...boxSize(b)) + radius; return [0, 1, 2].every((i) => h.point[i] > b.min[i] - m && h.point[i] < b.max[i] + m); }); land = reach;
    for (let n = 0; n < 16; n++) {
      const seams = rim(land), by = new Map<number, Solid>();
      for (const s of land) { const g = geoOf(s); let ch = false; const sides = s.sides.map((q, i) => { if (!q.disp || g.faces[i].length !== 4) return q; const x = dab(q, g.faces[i], g.planes[i].n, { at: h.point, radius, strength: 14, mode: 'smooth', level: this.level, rim: seams }); if (x !== q) ch = true; return x; }); if (ch) by.set(s.uid, { ...s, sides }); }
      if (join) for (const s of sew(land.map((s) => by.get(s.uid) ?? s))) by.set(s.uid, s); if (!by.size) break;
      land = land.map((s) => by.get(s.uid) ?? s); by.forEach((s, u) => this.work!.set(u, s));
    }
  }
  down(p: Pointer) {
    if (this.o.mode === 'new') { const a = this.floor(p); if (a) this.rect = { a, b: a }; else this.ed.say('Drag in the 3D or Top view to make ground.', true); return; }
    this.last = p; this.warned = false; const h = this.hit(p);
    if (!h) { if (!p.vp.flat) this.ed.say(this.any() || this.o.make ? 'Point at terrain or at a face with four sides.' : 'There is no terrain yet. Choose New and drag on the ground.', true); return; }
    this.level = this.o.to === null ? h.point : [this.o.to, this.o.to, this.o.to]; this.work = new Map(); this.lean.clear(); const sel = this.o.only ? new Set(this.ed.doc.selectedSolids().map((s) => s.uid)) : null; this.near = [...this.ed.doc.objects.values()].filter((o) => o.kind === 'solid' && (!sel?.size || sel.has(o.uid)) && !this.ed.isLocked(o.uid) && this.ed.isVisible(o.uid) && (o.sides.some((s) => s.disp) || (this.o.make && o.parent === 0))).map((o) => o.uid);
    this.tap = (p.shift || this.o.mode === 'smooth') ? { x: p.x, y: p.y, t: performance.now(), moved: false, h } : null;
    this.dab(); this.stop(); this.timer = window.setInterval(() => { this.dab(); this.ed.redraw(); }, 33);
  }
  move(p: Pointer, held: boolean) {
    if (this.rect && held) { const b = this.floor(p, this.rect.a[2]); if (b) this.rect.b = b; return; }
    if (this.tap && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > 4) this.tap.moved = true;
    this.last = p; if (!this.work && this.o.mode !== 'new') { const h = this.hit(p); this.at = h && { p: h.point, n: h.normal }; } else if (this.o.mode === 'new') this.at = null;
  }
  up() {
    const tap = this.tap; this.tap = null; this.stop(); if (tap && this.work && !tap.moved && performance.now() - tap.t < 300) this.settle(tap.h);
    const w = this.work, r = this.rect; this.work = null; this.rect = null;
    if (r) this.make(r.a, r.b); else if (w?.size) this.ed.doc.edit('Shape terrain', (t) => w.forEach((s) => t.set(s)));
    if (w?.size && !this.ed.doc.selection.size) this.keep(w.values());
  }
  private make(a: Vec3, b: Vec3) {
    const ed = this.ed, l = ground(a, b, a[2] + 16, /^tools[\\/]/i.test(ed.prefs.material) ? 'dev/dev_measuregeneric01b' : ed.prefs.material, ed.prefs.texScale);
    if (!l.length) { ed.say('Drag out a bigger area.', true); return; }
    ed.doc.edit('New terrain', (t) => {
      let group: number | undefined;
      if (l.length > 1) { group = ed.doc.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id: group, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; }
      for (const s of l) t.add({ ...s, ed: { ...s.ed, group } }); t.sel = new Set();
    });
    ed.set('sculpt', { ...this.o, mode: 'raise' });
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape') { if (this.work || this.rect) { this.stop(); this.work = null; this.rect = null; this.ed.doc.setPreview(null); } else this.ed.setTool('select'); return true; }
    if (!e.ctrlKey && !e.altKey && (e.key === '[' || e.key === ']')) { this.ed.set('sculpt', { ...this.o, radius: Math.round(Math.max(16, Math.min(2048, this.o.radius * (e.key === '[' ? 0.8 : 1.25)))) }); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (this.rect) { const { a, b } = this.rect, q: Vec3[] = [a, [b[0], a[1], a[2]], b, [a[0], b[1], a[2]]]; q.forEach((x, i) => line(c, v, x, q[(i + 1) % 4], ACCENT, 2)); const m = v.project([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2]]); if (m) label(c, `${Math.abs(b[0] - a[0])} x ${Math.abs(b[1] - a[1])}`, m[0], m[1]); return; }
    if (!this.at || this.o.mode === 'new') return;
    const { p, n } = this.at, u = norm(cross(n, Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), w = cross(n, u), ring = (r: number, k: number) => { const f = (i: number): Vec3 => add(p, add(mul(u, Math.cos(i / 24 * Math.PI) * r), mul(w, Math.sin(i / 24 * Math.PI) * r))); for (let i = 0; i < 48; i++) line(c, v, f(i), f(i + 1), ACCENT, k); };
    ring(this.o.radius, 2); ring(this.o.radius / 2, 1); line(c, v, p, add(p, mul(n, Math.min(64, this.o.radius / 2))), ACCENT, 1.5);
  }
}
/** Whether a flat face comes within `r` of a point. */
function inReach(f: Vec3[], n: Vec3, p: Vec3, r: number) { return f.every((a, i) => { const e = sub(f[(i + 1) % f.length], a), out = norm(cross(e, n)); return dot(sub(p, a), out) < r * 0.6; }); }
export { dispPoints };

export function makeTools(ed: Editor) {
  const h = new Handles(ed), overlay = new OverlayTool(ed);
  const tools = { overlay, camera: new CameraTool(ed), select: new SelectTool(ed, h, overlay), brush: new BrushTool(ed, h), entity: new EntityTool(ed), face: new FaceTool(ed), clip: new ClipTool(ed), vertex: new VertexTool(ed), sculpt: new SculptTool(ed), sprinkle: new SprinkleTool(ed), prefab: new PrefabTool(ed), measure: new MeasureTool(ed), area: new AreaTool(ed), path: new PathTool(ed), curve: new CurveTool(ed), barrier: new BarrierTool(ed), note: new NoteTool(ed) };
  // A right click puts any other tool away. Painting with it stays, and Select keeps its menu.
  for (const t of Object.values(tools) as Tool[]) if (t.id !== 'select' && !t.right) t.right = () => { ed.doc.setPreview(null); ed.setTool('select'); };
  return tools;
}
export type Tools = ReturnType<typeof makeTools>;
