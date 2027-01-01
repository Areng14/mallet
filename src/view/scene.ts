import * as THREE from 'three';
import { dispNormals, dispPoints, dispTris } from '../core/disp';
import { anglesOf, type Doc, type DocEvent, originOf, transformObj } from '../core/doc';
import { filmed, inRoom } from './film';
import { scaleOf } from './anchor';
import { add, boxSize, anglesToMat, applyPoint, applyVec, type Box, boxCenter, boxCorners, compose, cross, dot, emptyBox, growBox, IDENT, len, type Mat, mul, norm, parseVec, sub, translation, type Vec3 } from '../core/math';
import { spotIn } from '../core/anim';
import { rigid, splitParent, undoOf } from './attach';
import { classOf, type Entity, keyOf, type Obj, type Side, type Solid, WORLD } from '../core/model';
import { fillKey } from '../core/fill';
import { type Screen, screensOf } from '../core/monitors';
import { startOf, type Told } from '../core/start';
import { absent, begun } from '../core/wear';
import { moveCam } from './monitors';
import { clipPoly, geoOf, raySolid, uvAt } from '../core/solid';
import { type Wall, wallOf, Walls } from '../core/sweep';
import { cornersOf, isOverlay, readOverlay } from '../core/overlay';
import { Covers } from '../core/cover';
import { lampOf, propFade, tintOf } from '../core/looks';
import type { MapData } from '../core/vmf';
import { areaLight, type Drop, LAYER_DROP, type Light, moveLight, readLight, readProjected, readSun, type Sun } from './lights';
import type { Library, ModelRes } from './library';
import { rayModel } from './editor';
import { bendsLaser, type PropHit, stopsLaser } from './laser';

type Tint = [number, number, number, number] | null;
export const LAYER_3D = 1, LAYER_2D = 2, /** What a player would see. */ LAYER_GAME = 4, /** What only the editor shows: icons, boxes and tool textures. */ LAYER_EDIT = 5;
export const m4 = (m: Mat) => new THREE.Matrix4().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1);

class Batch {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; blend: number[] = []; tint: number[] = [];
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute('blend', new THREE.Float32BufferAttribute(this.blend, 1));
    if (this.tint.some((v, i) => v !== (i % 4 === 3 ? 1 : 0))) g.setAttribute('tint', new THREE.Float32BufferAttribute(this.tint, 4));
    return g;
  }
}
class Lines {
  pos: number[] = []; col: number[] = [];
  add(a: Vec3, b: Vec3, c: Vec3) { this.pos.push(...a, ...b); this.col.push(...c, ...c); }
  box(b: Box, c: Vec3, m?: Mat) { const p = boxCorners(b).map((q) => m ? applyPoint(m, q) : q); for (const [i, j] of BOX_EDGES) this.add(p[i], p[j], c); }
  mesh(mat: THREE.LineBasicMaterial) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return new THREE.LineSegments(g, mat);
  }
}
export const BOX_EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;

/** Marks the parts of a chunk that let light through. */
const SOFT = '*', /** Marks what is not there yet when the map starts. */ GONE = '!', /** Starts the numbers of a window that fades with distance. */ FADES = '~', bareName = (n: string) => n.split(/[*!~]/)[0];
/** A brush that an area portal window shows: solid from `end` on, and clearer the nearer the viewer is. */
export interface Fade { id: string; start: number; end: number; limit: number }
const fadeKey = (f: Fade | undefined) => (f ? `${FADES}${f.start},${f.end},${f.limit},${f.id}` : '');
/** The brushes that area portal windows show, by the entity they belong to. Windows of closed doors stay solid. */
function fadesOf(list: Iterable<Obj>): Map<number, Fade> {
  const out = new Map<number, Fade>(), ents: Entity[] = [], wins: Entity[] = [], shut = new Set<string>(); for (const o of list) if (o.kind === 'entity') { const c = classOf(o).toLowerCase(); if (c === 'func_areaportalwindow') wins.push(o); else if (c === 'prop_testchamber_door') shut.add((keyOf(o, 'AreaPortalWindow') ?? '').toLowerCase()); ents.push(o); }
  if (!wins.length) return out; const n = (e: Entity, k: string, d: number) => { const v = parseFloat(keyOf(e, k) ?? ''); return Number.isFinite(v) ? v : d; };
  for (const w of wins) { const t = (keyOf(w, 'target') ?? '').toLowerCase(), end = n(w, 'FadeDist', 512), name = (keyOf(w, 'targetname') ?? '').toLowerCase(); if (!t || end <= 0 || (name && shut.has(name))) continue; for (const e of ents) if ((keyOf(e, 'targetname') ?? '').toLowerCase() === t) out.set(e.uid, { id: String(e.uid), start: n(w, 'FadeStartDist', 128), end, limit: Math.max(0, Math.min(1, n(w, 'TranslucencyLimit', 0))) }); }
  return out;
}
/** Which form each part of a model takes. */
export const bodyOf = (e: Entity) => Math.max(0, Math.floor(Number(keyOf(e, 'body')) || Number(keyOf(e, 'SetBodyGroup')) || 0));
/** Doors, buttons and other brush entities do not block the game's baked light. Detail brushes do. */
const letsLight = (e: Entity) => classOf(e).toLowerCase() !== 'func_detail' && keyOf(e, 'vrad_brush_cast_shadows') !== '1';
const texName = (n: string) => n.toLowerCase().replace(/\\/g, '/');
interface Face { pts: Float32Array; normal: Vec3; mat: string }
export interface Matter extends Face { /** Light it gives back. Null gives back none, 'sky' lets the sky in. */ color: Vec3 | null | 'sky' }
const faceCache = new WeakMap<Side[], Face[]>();
/** The flat pieces of a brush, or the triangles of its terrain. */
function facesOf(s: Solid): Face[] {
  const hit = faceCache.get(s.sides); if (hit) return hit;
  const g = geoOf(s), out: Face[] = [], land = s.sides.some((x) => x.disp);
  if (g.valid) s.sides.forEach((x, i) => {
    const f = g.faces[i]; if (f.length < 3 || (land && !x.disp)) return;
    if (!x.disp || f.length !== 4) { out.push({ pts: new Float32Array(f.flat()), normal: g.planes[i].n, mat: x.material }); return; }
    const p = dispPoints(x.disp, f, g.planes[i].n), t = dispTris(x.disp.power), ns = dispNormals(p, t);
    for (let k = 0; k < t.length; k += 3) { const [a, b, c] = [p[t[k]], p[t[k + 1]], p[t[k + 2]]], n = cross(sub(b, a), sub(c, a)); if (len(n) > 0.01) out.push({ pts: new Float32Array([...a, ...b, ...c]), normal: mul(norm(n), dot(n, ns[t[k]]) < 0 ? -1 : 1), mat: x.material }); }
  });
  faceCache.set(s.sides, out); return out;
}
function pushSolid(s: Solid, out: Map<string, Batch>, lines: Lines | null, color: Vec3, m?: Mat, tint?: Tint, soft = false, covered?: ReturnType<Covers['of']>, mark = '') {
  const g = geoOf(s), tf = (p: Vec3) => (m ? applyPoint(m, p) : p), tn = (n: Vec3) => (m ? norm(applyVec(m, n)) : n);
  const hasDisp = s.sides.some((x) => x.disp);
  s.sides.forEach((side, i) => {
    const f = g.faces[i];
    const under = covered?.get(i);
    if (f.length < 3 || (hasDisp && !side.disp) || under === 'hide') return;
    // A little lower where a texture lies on part of it, so the two do not flicker.
    const low = under ? mul(g.planes[i].n, -0.5) : null;
    const k = side.material.toLowerCase() + (soft ? SOFT : '') + mark, b = out.get(k) ?? out.set(k, new Batch()).get(k)!;
    const put = (p: Vec3, uvp: Vec3, n: Vec3, bl: number) => { b.pos.push(...tf(p)); b.nor.push(...tn(n)); b.uv.push(...uvAt(side, uvp)); b.blend.push(bl); if (tint) b.tint.push(1 - tint[0], 1 - tint[1], 1 - tint[2], tint[3]); else b.tint.push(0, 0, 0, 1); };
    if (side.disp && f.length === 4) {
      const d = side.disp, pts = dispPoints(d, f, g.planes[i].n), tris = dispTris(d.power), ns = dispNormals(pts, tris);
      // Textures on terrain are laid out on the flat face underneath.
      const n = g.planes[i].n, flat = pts.map((p) => sub(p, mul(n, dot(n, p) - g.planes[i].d)));
      for (const t of tris) put(pts[t], d.offsets[t].some((x) => x) || Math.abs(Math.abs(dot(d.normals[t], n)) - 1) > 0.01 ? flat[t] : flat[t], ns[t], d.alphas[t] / 255);
      if (lines) { const w = 2 ** d.power + 1; for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) { const q = r * w + c; if (c + 1 < w) lines.add(tf(pts[q]), tf(pts[q + 1]), color); if (r + 1 < w) lines.add(tf(pts[q]), tf(pts[q + w]), color); } }
      return;
    }
    for (let k2 = 2; k2 < f.length; k2++) for (const p of [f[0], f[k2 - 1], f[k2]]) put(low ? add(p, low) : p, p, g.planes[i].n, 0);
  });
  if (lines && !hasDisp) for (const [a, b] of g.edges) lines.add(tf(g.verts[a]), tf(g.verts[b]), color);
}
const rgb = (s: string | undefined, d: Vec3): Vec3 => { const v = (s ?? '').split(/\s+/).map(Number); return v.length >= 3 && v.every(Number.isFinite) ? [v[0] / 255, v[1] / 255, v[2] / 255] : d; };

export interface Visual { model?: ModelRes; skin: number; sprite?: string; box: Box; mat: Mat; scale: Vec3 }
interface Chunk { uids: Set<number>; dirty: boolean; group: THREE.Group; /** Brushes inside instances that are attached to an animated model there. */ hung?: { u: number; h: number; x: THREE.Object3D; m: THREE.Matrix4 }[] }
interface Bucket { /** The entity, when it moves along with what it is attached to. */ ride: number; /** The same for a thing inside an instance: the instance, and which of its hangs. */ hang: { u: number; h: number } | null; model: ModelRes; skin: number; sel: boolean; cast: boolean; /** Leaves a shadow the way moving things do. */ drops: boolean; game: boolean; at: Map<number, { m: Mat; tint: Tint; fade?: [number, number] | null }[]>; dirty: boolean; meshes: THREE.InstancedMesh[] }
/** Something in an instance that is attached to a model there: which model and point, and what that model hangs on itself. */
interface Hang { on: number; point: string; base: number }
interface Prefab { hangs: Hang[]; hung: { h: number; batches: Map<string, THREE.BufferGeometry> }[]; cubes: { at: Vec3; size: number }[]; batches: Map<string, THREE.BufferGeometry>; lines: THREE.BufferGeometry; models: { path: string; skin: number; mat: Mat; cast: boolean; drops: boolean; tint: Tint; hang: number; fade?: [number, number] | null; game: boolean; /** Set when lasers stop at it. */ stop?: { mdl: ModelRes['mdl']; catches: boolean; bends: boolean } }[]; lights: { l: Light; hang: number }[]; /** World brushes, and brushes of any kind that glow. */ solids: { s: Solid; m: Mat }[]; glows: { s: Solid; m: Mat }[]; box: Box }
const SEL_LINE: Vec3 = [1, 0.36, 0.2];

/** Mirrors the document as GPU geometry. Only the parts an edit touched are rebuilt. */
export class MapScene {
  readonly root = new THREE.Scene();
  /** Everything selected lives here, so a drag only has to move one matrix. */
  readonly selected = new THREE.Group();
  private fixed = new THREE.Group();
  private chunks = new Map<string, Chunk>(); private where = new Map<number, string>();
  private buckets = new Map<string, Bucket>(); private inBucket = new Map<number, Set<string>>();
  private prefabs = new Map<string, Prefab>();
  private leak: THREE.Line | null = null;
  private selLeaves = new Set<number>(); private covers = new Covers();
  private stale = new Set<number>(); private everything = true;
  private lineMat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.85 });
  private selLineMat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true });
  private boxMat = inRoom(new THREE.MeshBasicMaterial({ vertexColors: true }));
  private spriteMats = new Map<string, THREE.SpriteMaterial>();
  mapPath: string | null = null;
  visible: (uid: number) => boolean = () => true;
  showModels = true;
  /** Goes up when something that can block light changed, but not for a new selection. */
  shape = 0;
  /** Goes up only when something that the baked light can see changed: brushes, fixed props and instances. */
  block = 0; private blockers = new Set<number>();
  private blocks(u: number) { const o = this.doc.objects.get(u), now = !!o && (o.kind === 'solid' || classOf(o) === 'func_instance' || castsShadow(o) || (this.doc.kids.get(u)?.size ?? 0) > 0), was = this.blockers.has(u); if (now) this.blockers.add(u); else this.blockers.delete(u); return now || was; }

  constructor(private doc: Doc, private lib: Library) {
    this.root.add(this.fixed, this.selected);
    this.root.matrixAutoUpdate = false;
    this.selected.matrixAutoUpdate = false;
  }
  setDoc(d: Doc) { this.doc = d; this.rebuildAll(); }
  rebuildAll() { this.everything = true; this.shape++; this.block++; this.blockers = new Set(); for (const u of this.doc.objects.keys()) this.blocks(u); this.seen++; }
  onDoc(e: DocEvent) {
    if (e.all || e.changed.size) this.shape++;
    if (e.all) { this.rebuildAll(); return; }
    let hit = false; for (const u of e.changed) if (this.blocks(u)) hit = true; if (hit) this.block++;
    for (const u of e.changed) { this.stale.add(u); const o = this.doc.shown(u) ?? this.doc.objects.get(u); if (o?.kind === 'entity') for (const k of this.doc.kids.get(u) ?? []) this.stale.add(k); if (o?.kind === 'solid' && o.parent !== WORLD) this.stale.add(o.parent); }
    if (e.selection) this.syncSelection();
  }
  /** Draws what is selected like everything else. */
  set calm(on: boolean) { if (on !== this.calmed) { this.calmed = on; this.syncSelection(); } }
  private calmed = false;
  private syncSelection() {
    const now = this.calmed ? new Set<number>() : this.doc.leaves(); for (const u of this.tow) now.add(u);
    for (const u of now) if (!this.selLeaves.has(u)) this.stale.add(u);
    for (const u of this.selLeaves) if (!now.has(u)) this.stale.add(u);
    this.selLeaves = now;
  }
  onReady(kind: 'material' | 'model' | 'instance', name: string) {
    this.shape++; this.block++;
    if (kind === 'material') return;
    if (kind === 'instance') this.prefabs.clear();
    for (const o of this.doc.objects.values()) if (o.kind === 'entity') {
      const inst = classOf(o) === 'func_instance';
      if (inst || (kind === 'model' && (this.lib.modelOf(o) ?? '').toLowerCase().includes(name.split('|')[0].split('/').pop()!))) this.stale.add(o.uid);
    }
    if (kind === 'model') this.prefabs.clear();
  }
  dragging: Mat | null = null;
  /** What follows the drag besides the selection, such as attached entities. */
  private tow: ReadonlySet<number> = new Set();
  setTow(s: ReadonlySet<number>) { if (s === this.tow || (!s.size && !this.tow.size)) return; this.tow = s; this.syncSelection(); }
  /** Everything a drag moves right now. */
  get moving(): ReadonlySet<number> { return this.selLeaves; }
  setDrag(m: Mat | null) { this.dragging = m; this.selected.matrix.copy(m4(m ?? IDENT)); this.selected.matrixWorldNeedsUpdate = true; }
  private doors: THREE.LineSegments | null = null;
  setPortals(l: Vec3[][] | null) {
    if (this.doors) { this.root.remove(this.doors); this.doors.geometry.dispose(); this.doors = null; }
    if (l) { const p = l.flatMap((f) => f.flatMap((a, i) => [a, f[(i + 1) % f.length]])).map((q) => new THREE.Vector3(...q)); this.doors = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(p), new THREE.LineBasicMaterial({ color: 0x3e8bff, transparent: true })); this.doors.renderOrder = 19; this.doors.frustumCulled = false; this.doors.layers.enableAll(); this.root.add(this.doors); }
  }
  private walk: THREE.LineSegments | null = null;
  /** Where the player went in the last playtest, at the height of their belt. */
  setWalk(lines: Vec3[][] | null) {
    if (this.walk) { this.root.remove(this.walk); this.walk.geometry.dispose(); this.walk = null; }
    const p = (lines ?? []).flatMap((l) => l.slice(1).flatMap((b, i) => [l[i], b])); if (!p.length) return;
    this.walk = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(p.map((q) => new THREE.Vector3(q[0], q[1], q[2] - 28))), new THREE.LineBasicMaterial({ color: 0x1fb6d9, depthTest: false, transparent: true })); this.walk.renderOrder = 19; this.walk.frustumCulled = false; this.root.add(this.walk);
  }
  setLeak(pts: Vec3[] | null) {
    if (this.leak) { this.root.remove(this.leak); this.leak.geometry.dispose(); this.leak = null; }
    if (pts?.length) { this.leak = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color: 0xff2d2d, depthTest: false, transparent: true })); this.leak.renderOrder = 20; this.leak.frustumCulled = false; this.root.add(this.leak); }
  }

  visual(e: Entity): Visual {
    const c = this.lib.cls(classOf(e)), wear = this.wear(e), at = originOf(e), scale = scaleOf(e);
    const rot = anglesToMat(anglesOf(e)), mat = compose(translation(at), scale.every((x) => x === 1) ? rot : compose(rot, [scale[0], 0, 0, 0, 0, scale[1], 0, 0, 0, 0, scale[2], 0]));
    const path = wear.name;
    const v: Visual = { skin: wear.skin, box: { min: [-8, -8, -8], max: [8, 8, 8] }, mat, scale };
    if (c?.size) v.box = { min: c.size[0], max: c.size[1] };
    if (path && this.showModels) { const got = this.lib.model(path), m = got && this.lib.dress(got, this.told.get(e.uid)?.body ?? bodyOf(e)); if (m && m.geos.length) { v.model = m; v.box = { min: m.mdl.min, max: m.mdl.max }; } }
    if (!v.model && c?.sprite) v.sprite = c.sprite;
    return v;
  }
  /** World-space bounds of a point entity as drawn. */
  entBox = (e: Entity): Box => {
    const v = this.visual(e), b = emptyBox();
    if (classOf(e) === 'func_instance') { const p = this.prefab(e); if (p && p.box.min[0] <= p.box.max[0]) { for (const q of boxCorners(p.box)) growBox(b, applyPoint(v.mat, q)); return b; } }
    const lay = isOverlay(e) ? readOverlay(e) : null; if (lay) { for (const q of cornersOf(lay)) growBox(b, q); return { min: b.min.map((x) => x - 0.5) as Vec3, max: b.max.map((x) => x + 0.5) as Vec3 }; }
    if (v.model) for (const q of boxCorners(v.box)) growBox(b, applyPoint(v.mat, q));
    else { const o = originOf(e); growBox(b, add(o, v.box.min)); growBox(b, add(o, v.box.max)); }
    return b;
  };

  private prefab(e: Entity): Prefab | null {
    if (!keyOf(e, 'file')) return null;
    const k = fillKey(e), hit = this.prefabs.get(k);
    if (hit) return hit;
    const data = this.lib.instanceOf(this.mapPath, e);
    if (!data) return null;
    const batches = new Map<string, Batch>(), lines = new Lines(), models: Prefab['models'] = [], lights: Prefab['lights'] = [], hangs: Hang[] = [], hung = new Map<number, Map<string, Batch>>(), solids: Prefab['solids'] = [], glows: Prefab['glows'] = [], cubes: Prefab['cubes'] = [], box = emptyBox();
    let waiting = false;
    const eat = (d: MapData, m: Mat, depth: number, over: number) => {
      const tints = new Map(d.objects.flatMap((o) => { const t = o.kind === 'entity' ? tintOf(o) : null; return t ? [[o.uid, t] as [number, Tint]] : []; }));
      const from = startOf(d.objects, () => null), told = this.begins ? from.told : new Map<number, Told>(), gone = absent(d.objects, from.on), fades = fadesOf(d.objects), covers = new Covers(), any = new Set<number>(); for (const o of d.objects) if (o.ed.shown) covers.set(o.uid, o, any);
      const ties = this.ridersOf(d.objects, (e) => this.lib.wear(begun(e, told.get(e.uid))).name), slot = new Map<number, number>(), stands = new Map<number, number>(), hangOf = (u: number) => slot.get(u) ?? over;
      for (const u of ties.keys()) { slot.set(u, hangs.length); hangs.push({ on: -1, point: '', base: over }); }
      const parts = new Set(d.objects.flatMap((o) => (o.kind === 'entity' && letsLight(o) ? [o.uid] : [])));
      for (const o of d.objects) {
        if (!o.ed.shown) continue;
        if (o.kind === 'solid') { const g = geoOf(o); if (!g.valid) continue; const soft = parts.has(o.parent); if (!soft) solids.push({ s: o, m }); if (this.glowing(o)) glows.push({ s: o, m }); const h = hangOf(o.parent); if (h >= 0 && !hung.has(h)) hung.set(h, new Map()); pushSolid(o, hung.get(h) ?? batches, lines, [0.55, 0.62, 0.78], m, tints.get(o.parent), soft, covers.of(o), (gone.has(o.parent) ? GONE : '') + fadeKey(fades.get(o.parent))); for (const v of g.verts) growBox(box, applyPoint(m, v)); continue; }
        const at = compose(m, compose(translation(originOf(o)), anglesToMat(anglesOf(o)))), f = keyOf(o, 'file');
        if (classOf(o) === 'func_instance' && f && depth < 6) { const sub2 = this.lib.instanceOf(this.mapPath, o); if (sub2) eat(sub2, at, depth + 1, hangOf(o.uid)); else if (sub2 === undefined) waiting = true; continue; }
        const lamp = readLight(o, undefined, told.get(o.uid)) ?? readProjected(o, undefined, told.get(o.uid));
        if (lamp) lights.push({ l: moveLight(lamp, m), hang: hangOf(o.uid) }); if (/^env_cubemap$/i.test(classOf(o))) cubes.push({ at: applyPoint(m, originOf(o)), size: Number(keyOf(o, 'cubemapsize')) || 0 });
        const t = told.get(o.uid), wear = this.lib.wear(begun(o, t)), path = wear.name, body = t?.body ?? bodyOf(o);
        if (path && /\.mdl(\||$)/i.test(path)) { const r = this.lib.model(path); if (r) { stands.set(o.uid, models.length); models.push({ hang: hangOf(o.uid), path: body ? `${path.replace(/\.mdl(?=\||$)/i, '')}#${body}` : path, skin: t?.skin ?? wear.skin, mat: at, cast: castsShadow(o), drops: dropsShadow(o) && !gone.has(o.uid), tint: tints.get(o.uid) ?? null, fade: propFade(o), game: inGame(o, wear.path) && !gone.has(o.uid), stop: !gone.has(o.uid) && stopsLaser(o, classOf(o)) ? { mdl: r.mdl, catches: /^prop_laser_catcher$/i.test(classOf(o)), bends: bendsLaser(wear.path) } : undefined }); for (const q of boxCorners({ min: r.mdl.min, max: r.mdl.max })) growBox(box, applyPoint(at, q)); } else if (r === undefined) waiting = true; }
        else growBox(box, applyPoint(m, originOf(o)));
      }
      for (const [u, t] of ties) { const h = hangs[slot.get(u)!]; h.point = t.point; h.on = stands.get(t.p) ?? -1; h.base = hangOf(t.p); }
    };
    eat(data, IDENT, 0, -1);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lines.pos, 3)); lg.setAttribute('color', new THREE.Float32BufferAttribute(lines.col, 3));
    const p: Prefab = { hangs, hung: [...hung].map(([h, l]) => ({ h, batches: new Map([...l].map(([n, b]) => [n, b.geo()])) })), batches: new Map([...batches].map(([n, b]) => [n, b.geo()])), lines: lg, models, lights, solids, glows, cubes, box };
    if (!waiting) this.prefabs.set(k, p);
    return p;
  }

  private screensAt = -1; private screenList: Screen[] = [];
  /** Every monitor that shows a camera. Cameras follow a drag, and whatever they are attached to. */
  screens(): Screen[] {
    if (this.screensAt !== this.shape) { this.screensAt = this.shape; this.screenList = screensOf([...this.doc.objects.values()].map((o) => this.doc.shown(o.uid) ?? o), (e) => this.lib.instanceOf(this.mapPath, e)?.objects, this.told); }
    return this.screenList.map((s) => { const u = s.cam.uid; if (u === null) return s; const on = this.ride(u), c = on ? moveCam(s.cam, on) : s.cam; return { ...s, cam: this.dragging && this.selLeaves.has(u) ? moveCam(c, this.dragging) : c }; });
  }
  /** Every env_cubemap in the map, including those inside instances. */
  cubes(): { at: Vec3; size: number }[] {
    const out: { at: Vec3; size: number }[] = [];
    for (const src of this.doc.objects.values()) {
      if (src.kind !== 'entity') continue; const c = classOf(src).toLowerCase(); if (c !== 'env_cubemap' && c !== 'func_instance') continue;
      const e = this.doc.shown(src.uid) as Entity | undefined; if (!e) continue;
      if (c === 'env_cubemap') out.push({ at: originOf(e), size: Number(keyOf(e, 'cubemapsize')) || 0 }); else { const p = this.prefab(e); if (p?.cubes.length) { const m = this.visual(e).mat; for (const q of p.cubes) out.push({ at: applyPoint(m, q.at), size: q.size }); } }
    }
    return out;
  }
  /** Every light in the map, including those inside instances. Selected ones follow a drag. */
  lights(drag: Mat | null): { lights: Light[]; sun: Sun | null } {
    const out: Light[] = []; let sun: Sun | null = null;
    for (const src of this.doc.objects.values()) {
      if (src.kind === 'solid') { if (this.lib.glows.size && this.glowing(src)) { const s = this.doc.shown(src.uid) as Solid | undefined; if (s) for (const l of this.glow(s)) out.push(drag && this.selLeaves.has(src.uid) ? moveLight(l, drag) : l); } continue; }
      if (src.kind !== 'entity') continue;
      const c = classOf(src).toLowerCase(), inst = c === 'func_instance';
      if (!inst && !c.startsWith('light') && c !== 'env_projectedtexture') continue;
      const e = this.doc.shown(src.uid) as Entity | undefined;
      if (!e) continue;
      sun ??= readSun(e);
      const move = drag && this.selLeaves.has(src.uid) ? drag : null, on = this.ride(src.uid), put = (l0: Light) => { const l = on ? moveLight(l0, on) : l0; out.push(move ? moveLight(l, move) : l); };
      if (inst) { const p = this.prefab(e); if (p?.lights.length || p?.glows.length) { const m = this.visual(e).mat; for (const { l, hang } of p.lights) { const by = hang < 0 ? null : this.hangs(p, m, hang), at = moveLight(l, m); put(by ? moveLight(at, by) : at); } for (const g of p.glows) { const m2 = compose(m, g.m); for (const l of this.glow(g.s)) put(moveLight(l, m2)); } } } else { const t = this.told.get(src.uid), l = readLight(e, this.find, t) ?? readProjected(e, this.find, t); if (l) put(l); }
    }
    return { lights: out, sun };
  }

  private airAt = ''; private airNow: { wind: Vec3; drop: Drop | null } = { wind: [0, 0, 0], drop: null };
  /** The map's wind, and how moving things drop shadows. */
  air() {
    if (this.airAt === String(this.shape)) return this.airNow; this.airAt = String(this.shape); let wind: Vec3 = [0, 0, 0], own: Entity | undefined; const num = (e: Entity, k: string, d: number) => { const v = parseFloat(keyOf(e, k) ?? ''); return Number.isFinite(v) ? v : d; };
    for (const o of this.doc.objects.values()) if (o.kind === 'entity') { const c = classOf(o).toLowerCase(); if (c === 'shadow_control') own ??= this.doc.shown(o.uid) as Entity | undefined; else if (c === 'env_wind') { const e = this.doc.shown(o.uid) as Entity | undefined; if (!e) continue; const a = anglesOf(e)[1] * Math.PI / 180, k = Math.min(1, (num(e, 'minwind', 20) + num(e, 'maxwind', 50)) / 100); wind = [Math.cos(a) * k, Math.sin(a) * k, 0]; } }
    const off = own && keyOf(own, 'disableallshadows') === '1', [p, y] = own ? anglesOf(own).map((v) => v * Math.PI / 180) : [0, 0], c = own ? (keyOf(own, 'color') ?? '128 128 128').split(/\s+/).map((v) => (Number(v) || 0) / 255) : [0.5, 0.5, 0.5];
    // Without a shadow_control, the game drops them nearly straight down.
    return this.airNow = { wind, drop: off ? null : { dir: own ? [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)] : [0.1, 0.1, -1], color: [c[0], c[1] ?? c[0], c[2] ?? c[0]], far: own ? Math.max(1, num(own, 'distance', 75)) : 50 } };
  }
  private find = (name: string) => { const n = name.toLowerCase(), out: Entity[] = []; for (const o of this.doc.objects.values()) if (o.kind === 'entity' && keyOf(o, 'targetname')?.toLowerCase() === n) out.push(o); return out; };
  private glowing(s: Solid) { for (const x of s.sides) if (this.lib.glows.has(texName(x.material))) return true; return false; }
  /** Lights that stand for the glowing sides of a brush, one for each piece of up to 128 units. */
  private glow(s: Solid): Light[] {
    const hit = this.glowCache.get(s.sides); if (hit && hit.v === this.shape) return hit.l;
    const out: Light[] = [], g = geoOf(s);
    if (g.valid) s.sides.forEach((x, i) => {
      const c = this.lib.glows.get(texName(x.material)), f = g.faces[i]; if (!c || f.length < 3) return;
      const m = this.lib.material(x.material), n = g.planes[i].n, k = 10000 / Math.max(1e-6, Math.abs(x.u.scale * x.v.scale) * m.width * m.height);
      if (m.state === 'loading') return;
      const cut = (p: Vec3[], depth: number) => {
        const b = emptyBox(); for (const q of p) growBox(b, q);
        const w = sub(b.max, b.min), a = w[0] >= w[1] && w[0] >= w[2] ? 0 : w[1] >= w[2] ? 1 : 2;
        if (w[a] > 128.5 && depth < 8) { const pn: Vec3 = [0, 0, 0]; pn[a] = 1; const d = (b.min[a] + b.max[a]) / 2; for (const q of [clipPoly(p, { n: pn, d }), clipPoly(p, { n: mul(pn, -1), d: -d })]) if (q.length > 2) cut(q, depth + 1); return; }
        let area = 0, mid: Vec3 = [0, 0, 0];
        for (let j = 2; j < p.length; j++) { const t = len(cross(sub(p[j - 1], p[0]), sub(p[j], p[0]))) / 2; area += t; mid = add(mid, mul(add(add(p[0], p[j - 1]), p[j]), t / 3)); }
        if (area > 1) out.push(areaLight(mul(mid, 1 / area), n, mul(c, area * k)));
      };
      cut(f, 0);
    });
    this.glowCache.set(s.sides, { v: this.shape, l: out }); return out;
  }
  private glowCache = new WeakMap<Side[], { v: number; l: Light[] }>();
  /** Everything light lands on or is stopped by, as the game's lighting tool sees it. `fill` lists boxes that also need light. */
  matter(): { faces: Matter[]; props: { model: string; at: Mat }[]; fill: Float32Array } {
    const faces: Matter[] = [], props: { model: string; at: Mat }[] = [], fill: number[] = [], color = new Map<string, Vec3 | null | 'sky' | undefined>();
    const of = (name: string) => {
      const k = texName(name); if (color.has(k)) return color.get(k);
      const m = this.lib.material(name), c = k === 'tools/toolsskybox' || k === 'tools/toolsskybox2d' ? 'sky' as const : m.state !== 'ok' ? m.reflect : !m.normal.userData.cast ? undefined : m.vmt?.tool ? null : m.reflect;
      color.set(k, c); return c;
    };
    const solid = (s: Solid, m?: Mat) => { for (const f of facesOf(s)) { const c = of(f.mat); if (c === undefined) continue; if (!m) { faces.push({ ...f, color: c }); continue; } const pts = new Float32Array(f.pts.length); for (let i = 0; i < pts.length; i += 3) pts.set(applyPoint(m, [f.pts[i], f.pts[i + 1], f.pts[i + 2]]), i); faces.push({ pts, normal: norm(applyVec(m, f.normal)), mat: f.mat, color: c }); } };
    const room = (b: Box) => { if (b.min[0] <= b.max[0] && b.max.every((v, i) => v - b.min[i] < 8192)) fill.push(...b.min, ...b.max); };
    for (const src of this.doc.objects.values()) {
      const o = this.doc.shown(src.uid); if (!o) continue;
      if (o.kind === 'solid') { const p = o.parent === WORLD ? null : this.doc.shown(o.parent) as Entity | undefined; if (!p || !letsLight(p)) solid(o); else if (geoOf(o).valid && !o.sides.every((x) => this.lib.material(x.material).vmt?.tool)) room(geoOf(o).box); continue; }
      if (classOf(o) === 'func_instance') {
        const p = this.prefab(o), at = this.visual(o).mat; if (!p) continue;
        for (const x of p.solids) solid(x.s, compose(at, x.m));
        for (const x of p.models) { const m = this.lib.model(x.path); if (!m) continue; const t = compose(at, x.mat), b = emptyBox(); if (x.cast) props.push({ model: x.path, at: t }); for (const q of boxCorners({ min: m.mdl.min, max: m.mdl.max })) growBox(b, applyPoint(t, q)); room(b); }
        continue;
      }
      if (this.doc.kids.has(o.uid)) continue;
      const v = this.visual(o); if (!v.model) continue;
      if (castsShadow(o)) props.push({ model: v.model.path, at: v.mat }); room(this.entBox(o));
    }
    return { faces, props, fill: new Float32Array(fill) };
  }

  /** Applies pending changes. Call once per frame, before drawing. */
  update() {
    if (this.everything) {
      this.everything = false;
      for (const c of this.chunks.values()) this.empty(c.group);
      for (const b of this.buckets.values()) for (const m of b.meshes) { m.removeFromParent(); m.dispose(); }
      this.fixed.clear(); this.selected.clear(); this.chunks.clear(); this.where.clear(); this.buckets.clear(); this.inBucket.clear(); this.prefabs.clear(); this.covers.clear(); this.windows.clear();
      this.selLeaves = this.calmed ? new Set() : this.doc.leaves(); for (const u of this.tow) this.selLeaves.add(u);
      this.stale = new Set(this.doc.objects.keys());
    }
    this.startState();
    if (!this.stale.size) return false;
    const todo = this.stale;
    this.stale = new Set(); this.built++;
    // A brush also has to be drawn again when something was put on its nodraw, or taken off.
    const near = new Set<number>(); for (const u of todo) this.covers.set(u, this.visible(u) ? this.doc.shown(u) : undefined, near);
    for (const u of near) todo.add(u);
    for (const u of todo) this.place(u);
    for (const [k, c] of this.chunks) if (c.dirty) this.build(k, c);
    for (const [k, b] of this.buckets) if (b.dirty) this.buildBucket(k, b);
    return true;
  }
  private place(u: number) {
    const o = this.doc.shown(u), was = this.where.get(u);
    let key: string | undefined;
    if (o && this.visible(u)) {
      const c = o.kind === 'solid' ? boxCenter(geoOf(o).box) : originOf(o);
      const r = o.kind === 'solid' ? o.parent : u, ride = this.riders.has(r); key = ride ? (this.selLeaves.has(u) ? 'sel' : '') + 'ride' + r : this.selLeaves.has(u) ? 'sel' + (u >> 7) : c.map((v) => Math.floor((Number.isFinite(v) ? v : 0) / 2048)).join();
    }
    if (was !== undefined) { const c = this.chunks.get(was)!; c.dirty = true; if (was !== key) c.uids.delete(u); }
    if (key !== undefined) {
      let c = this.chunks.get(key);
      if (!c) { this.chunks.set(key, c = { uids: new Set(), dirty: true, group: new THREE.Group() }); c.group.matrixAutoUpdate = false; (key.startsWith('sel') ? this.selected : this.fixed).add(c.group); }
      c.uids.add(u); c.dirty = true; this.where.set(u, key);
    } else this.where.delete(u);
    // Models are drawn instanced, outside the chunks.
    for (const k of this.inBucket.get(u) ?? []) { const b = this.buckets.get(k); if (b) { b.at.delete(u); b.dirty = true; } }
    this.inBucket.delete(u);
    if (key === undefined || o?.kind !== 'entity') return;
    const put = (m: ModelRes, skin: number, at: Mat, cast: boolean, tint: Tint, game = true, fade: [number, number] | null = null, drops = false, h = -1) => {
      const sel = this.selLeaves.has(u), ride = this.riders.has(u) ? u : -1, k = `${m.path}|${skin}|${sel}|${cast}|${game}|${ride}|${drops}${h < 0 ? '' : `|${u}/${h}`}`;
      let b = this.buckets.get(k);
      if (!b) this.buckets.set(k, b = { ride, hang: h < 0 ? null : { u, h }, model: m, skin, sel, cast, drops, game, at: new Map(), dirty: true, meshes: [] });
      (b.at.get(u) ?? b.at.set(u, []).get(u)!).push({ m: at, tint, fade }); b.dirty = true;
      (this.inBucket.get(u) ?? this.inBucket.set(u, new Set()).get(u)!).add(k);
    };
    if (classOf(o) === 'func_instance') { const p = this.prefab(o), v = this.visual(o); if (p) for (const x of p.models) { const m = this.lib.model(x.path); if (m) put(m, x.skin, compose(v.mat, x.mat), x.cast, x.tint, x.game, x.fade, x.drops, x.hang); } return; }
    if (this.doc.kids.has(u)) return;
    const v = this.visual(o);
    if (v.model) { const lamp = lampOf(o); put(v.model, v.skin, v.mat, castsShadow(o), lamp ? [lamp[0], lamp[1] + 4, lamp[2], 1] : tintOf(o), inGame(o, v.model.path) && !this.gone.has(u), propFade(o), dropsShadow(o) && !this.gone.has(u)); }
  }
  private empty(g: THREE.Group) { for (const c of [...g.children]) { const m = c as THREE.Mesh; if (m.geometry && !m.userData.shared) m.geometry.dispose(); g.remove(c); } }
  private build(key: string, c: Chunk) {
    c.dirty = false; c.hung = undefined;
    this.empty(c.group);
    if (!c.uids.size) { c.group.removeFromParent(); this.chunks.delete(key); return; }
    const sel = key.startsWith('sel'), batches = new Map<string, Batch>(), lines = new Lines(), boxes = { pos: [] as number[], col: [] as number[] };
    for (const u of c.uids) {
      const o = this.doc.shown(u);
      if (!o) continue;
      if (o.kind === 'solid') {
        const p = o.parent !== WORLD ? this.doc.shown(o.parent) as Entity | undefined : undefined;
        pushSolid(o, batches, lines, sel ? SEL_LINE : p ? [0.86, 0.45, 0.9] : rgb(o.ed.color, [0, 0.7, 0.85]), undefined, p ? tintOf(p) : null, !!p && letsLight(p), this.covers.of(o), p ? (this.gone.has(p.uid) && !sel ? GONE : '') + (sel ? '' : fadeKey(this.fades.get(p.uid))) : '');
        continue;
      }
      if (classOf(o) === 'func_instance') {
        const p = this.prefab(o), m = m4(this.visual(o).mat);
        if (p) {
          const put = (x: THREE.Object3D, layer: number) => { x.userData.shared = true; x.matrixAutoUpdate = false; x.matrix.copy(m); x.matrixWorldNeedsUpdate = true; x.layers.set(layer); c.group.add(x); };
          for (const { h, batches: list } of [{ h: -1, batches: p.batches }, ...p.hung]) for (const [n, g] of list) { const mt = this.lib.material(bareName(n)), x = new THREE.Mesh(g, sel ? mt.selected : mt.normal); if (!sel) this.fading(x, n); x.userData.noCast = n.includes(SOFT); x.userData.gone = n.includes(GONE); put(x, LAYER_3D); if (h >= 0) (c.hung ??= []).push({ u, h, x, m }); }
          const l = new THREE.LineSegments(p.lines, this.lineMat); l.renderOrder = 10; put(l, LAYER_2D);
          if (sel) lines.box(this.entBox(o), SEL_LINE);
          continue;
        }
      }
      if (this.doc.kids.has(u) || (isOverlay(o) && keyOf(o, 'sides')?.trim() && readOverlay(o))) continue;
      const v = this.visual(o), at = originOf(o), cl = this.lib.cls(classOf(o)), col: Vec3 = cl?.color ? mul(cl.color, 1 / 255) : [0.85, 0.2, 0.85];
      if (v.model) { if (sel) lines.box(v.box, SEL_LINE, v.mat); else if (Math.max(...boxSize(v.box)) <= 24) lines.box({ min: add(at, [-8, -8, -8]), max: add(at, [8, 8, 8]) }, col); continue; }
      const b: Box = { min: add(at, v.box.min), max: add(at, v.box.max) };
      lines.box(b, sel ? SEL_LINE : col);
      if (v.sprite) { const s = new THREE.Sprite(this.sprite(v.sprite, lampOf(o))); s.position.set(...at); s.scale.set(24, 24, 1); s.layers.set(0); s.userData.shared = true; c.group.add(s); if (!sel) continue; }
      if (v.sprite) continue;
      const p = boxCorners(b);
      for (const [q, n] of BOX_FACES) { const s = 0.62 + 0.38 * (n[2] + 1) / 2 + n[0] * 0.05, k2 = sel ? SEL_LINE : col; for (const i of [q[0], q[1], q[2], q[0], q[2], q[3]]) { boxes.pos.push(...p[i]); boxes.col.push(k2[0] * s, k2[1] * s, k2[2] * s); } }
    }
    for (const [n, b] of batches) { const m = this.lib.material(bareName(n)), x = new THREE.Mesh(b.geo(), sel ? m.selected : m.normal); this.fading(x, n); x.userData.noCast = n.includes(SOFT); x.userData.gone = n.includes(GONE); x.layers.set(LAYER_3D); x.matrixAutoUpdate = false; c.group.add(x); }
    if (lines.pos.length) { const l = lines.mesh(sel ? this.selLineMat : this.lineMat); l.layers.set(sel ? 0 : LAYER_2D); l.renderOrder = sel ? 12 : 10; l.matrixAutoUpdate = false; c.group.add(l); }
    if (boxes.pos.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(boxes.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(boxes.col, 3)); const x = new THREE.Mesh(g, this.boxMat); x.layers.set(LAYER_3D); x.matrixAutoUpdate = false; c.group.add(x); }
  }
  /** Paler lines and no entity boxes, for a map shown behind another. */
  faint(on: boolean) { this.lineMat.opacity = on ? 0.3 : 0.85; this.boxMat.visible = !on; }
  /** Shows or hides the colored boxes that stand for entities without a model. */
  boxes(on: boolean) { this.boxMat.visible = on; }
  private gameAt = '';
  /** Marks what a player would see, for the game look: no tool textures, icons or editor models. */
  forGame() {
    const at = this.shape + '|' + this.seen + '|' + this.built; if (at === this.gameAt) return; this.gameAt = at;
    const mark = (m: THREE.Object3D, on: boolean) => { m.layers.disable(on ? LAYER_EDIT : LAYER_GAME); if (on || !(m instanceof THREE.LineSegments)) m.layers.enable(on ? LAYER_GAME : LAYER_EDIT); }, real = (m: THREE.Mesh) => !m.userData.gone && m.material instanceof THREE.ShaderMaterial && !m.material.userData.tool;
    for (const c of this.chunks.values()) for (const m of c.group.children) mark(m, m instanceof THREE.Mesh && real(m));
    for (const b of this.buckets.values()) for (const m of b.meshes) mark(m, b.game && real(m));
  }
  private told = new Map<number, Told>(); private begins = true;
  /** Whether skins, animations and lights show what the map's logic makes of them when it starts. */
  set early(on: boolean) { if (on !== this.begins) { this.begins = on; this.told = new Map(); this.goneAt = -1; this.rebuildAll(); } }
  private wear(e: Entity) { const t = this.told.get(e.uid), w = this.lib.wear(begun(e, t)); return t?.skin === undefined ? w : { ...w, skin: t.skin }; }
  private built = 0; private gone = new Set<number>(); private fades = new Map<number, Fade>(); private goneAt = -1;
  /** What is not there when the map starts, and which brushes are windows. Objects whose answer changed are drawn again. */
  private startState() {
    if (this.goneAt === this.shape) return; this.goneAt = this.shape;
    const l = [...this.doc.objects.values()], from = startOf(l, (e) => this.lib.instanceOf(this.mapPath, e)?.objects), now = absent(l, from.on), told = this.begins ? from.told : new Map<number, Told>(), fades = fadesOf(l), again = (u: number) => { this.stale.add(u); for (const k of this.doc.kids.get(u) ?? []) this.stale.add(k); };
    for (const u of now) if (!this.gone.has(u)) again(u); for (const u of this.gone) if (!now.has(u)) again(u);
    for (const u of new Set([...fades.keys(), ...this.fades.keys()])) if (fadeKey(fades.get(u)) !== fadeKey(this.fades.get(u))) again(u);
    for (const u of new Set([...told.keys(), ...this.told.keys()])) if (JSON.stringify(told.get(u)) !== JSON.stringify(this.told.get(u))) again(u);
    this.gone = now; this.fades = fades; this.told = told;
    const riders = this.ridersOf(l, (e) => this.wear(e).name); for (const u of new Set([...riders.keys(), ...this.riders.keys()])) if (riders.has(u) !== this.riders.has(u)) again(u); this.riders = riders;
  }
  /** Which of these entities move along with an animated model. */
  private ridersOf(l: Obj[], wear: (e: Entity) => string | undefined): Map<number, { p: number; point: string }> {
    const ties = new Map<number, { p: number; point: string }>(), names = new Map<string, number>(); for (const o of l) if (o.kind === 'entity') { const n = (keyOf(o, 'targetname') ?? '').toLowerCase(); if (n && !names.has(n)) names.set(n, o.uid); }
    for (const o of l) if (o.kind === 'entity') { const v = keyOf(o, 'parentname'); if (!v) continue; const { name, point } = splitParent(v), p = names.get(name.toLowerCase()); if (p !== undefined && p !== o.uid) ties.set(o.uid, { p, point: point.toLowerCase() }); }
    const by = new Map(l.map((o) => [o.uid, o])), moves = (u: number, n = 0): boolean => { const t = ties.get(u); if (!t || n > 32) return false; if (t.point) { const path = wear(by.get(t.p) as Entity), m = path && this.lib.model(path); if (m && m.clip && m.spots.some((s) => s.name.toLowerCase() === t.point)) return true; } return moves(t.p, n + 1); };
    return new Map([...ties].filter(([u]) => moves(u)));
  }
  /** What moves along with an animated model, and what it is attached to. */
  private riders = new Map<number, { p: number; point: string }>();
  rides(u: number) { return this.riders.has(u); }
  /** How far an entity is carried from where it was placed. Null while nothing it hangs on moves. */
  ride(u: number, depth = 0): Mat | null {
    const t = this.riders.get(u); if (!t || depth > 32) return null; const base = this.ride(t.p, depth + 1); if (!t.point) return base;
    const p = this.doc.shown(t.p) as Entity | undefined; if (!p) return base; const v = this.visual(p), to = v.model && this.shift(v.model, v.mat, t.point); return to ? base ? compose(base, to) : to : base;
  }
  /** How far a point on an animated model is from where it is before anything moves. */
  private shift(m: ModelRes, at: Mat, point: string): Mat | null {
    if (!m.clip) return null; m.drawn = true; const s = m.spots.find((x) => x.name.toLowerCase() === point); if (!s || (!m.running && !m.clip.rest)) return null;
    return compose(rigid(compose(at, spotIn(s, m.pose) as Mat)), undoOf(rigid(compose(at, spotIn(s, m.still) as Mat))));
  }
  /** The same as `ride`, for something inside an instance that stands at `at`. */
  private hangs(p: Prefab, at: Mat, h: number, depth = 0): Mat | null {
    const t = p.hangs[h]; if (!t || depth > 32) return null; const base = this.hangs(p, at, t.base, depth + 1), on = t.point ? p.models[t.on] : undefined, m = on && this.lib.model(on.path), to = m && this.shift(m, compose(at, on.mat), t.point); return to ? base ? compose(base, to) : to : base;
  }
  private hungAt(u: number, h: number): Mat | null { const e = this.doc.shown(u) as Entity | undefined, p = e && this.prefab(e); return p ? this.hangs(p, this.visual(e).mat, h) : null; }
  /** Moves everything that is attached to an animated model along with it. */
  carry() {
    const set = (o: THREE.Object3D, m: THREE.Matrix4) => { o.matrix.copy(m); o.matrixWorldNeedsUpdate = true; };
    for (const c of this.chunks.values()) if (c.hung) for (const q of c.hung) { const by = this.hungAt(q.u, q.h); set(q.x, by ? m4(by).multiply(q.m) : q.m); }
    for (const b of this.buckets.values()) if (b.hang) { const by = this.hungAt(b.hang.u, b.hang.h) ?? IDENT, on = this.ride(b.hang.u), m = m4(on ? compose(on, by) : by); for (const x of b.meshes) set(x, m); }
    for (const u of this.riders.keys()) { const m = m4(this.ride(u) ?? IDENT); for (const k of ['ride' + u, 'selride' + u]) { const c = this.chunks.get(k); if (c) set(c.group, m); } for (const k of this.inBucket.get(u) ?? []) { const b = this.buckets.get(k); if (b && b.ride === u && !b.hang) for (const x of b.meshes) set(x, m); } }
  }
  /** Changes whenever an attached light moved. */
  lampStamp(): string { let s = ''; for (const u of this.riders.keys()) { const e = this.doc.objects.get(u); if (e && /^(light|env_projectedtexture)/i.test(classOf(e as Entity))) s += this.ride(u)?.map((x) => x.toFixed(2)).join() ?? '-'; }
    for (const e of this.doc.objects.values()) if (e.kind === 'entity' && classOf(e) === 'func_instance') { const p = this.prefab(e); for (const l of p?.lights ?? []) if (l.hang >= 0) s += this.hungAt(e.uid, l.hang)?.map((x) => x.toFixed(2)).join() ?? '-'; } return s; }
  /** The attachment points of an entity's model, in the map. `still` gives where they are before anything moves. */
  points(e: Entity, still = false): { name: string; m: Mat }[] { if (this.doc.kids.has(e.uid) || classOf(e) === 'func_instance') return []; const v = this.visual(e), m = v.model; if (!m) return []; const base = still ? null : this.ride(e.uid), at = base ? compose(base, v.mat) : v.mat; return m.spots.map((s) => ({ name: s.name, m: compose(at, spotIn(s, still ? m.still : m.pose) as Mat) })); }
  /** False for things that a player does not find when the map starts. */
  starts(u: number) { return !this.gone.has(u); }
  /** Lets the brush of an area portal window clear up as the viewer comes nearer. Only in the lit views. */
  private fading(x: THREE.Mesh, name: string) {
    const at = name.indexOf(FADES); if (at < 0) return; const [start, end, limit] = name.slice(at + 1).split(',').map(Number), solid = x.material as THREE.ShaderMaterial, clear = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: solid.vertexShader, fragmentShader: solid.fragmentShader, uniforms: solid.uniforms, side: solid.side }); clear.defaultAttributeValues = solid.defaultAttributeValues;
    clear.transparent = true; clear.depthWrite = false; clear.blending = THREE.CustomBlending; clear.blendSrc = THREE.ConstantAlphaFactor; clear.blendDst = THREE.OneMinusConstantAlphaFactor; clear.blendEquation = THREE.AddEquation; x.userData.noCast = true;
    const eye = new THREE.Vector3(), box = new THREE.Box3(); if (!x.geometry.boundingBox) x.geometry.computeBoundingBox();
    x.userData.fade = (cam: THREE.Camera) => { box.copy(x.geometry.boundingBox!).applyMatrix4(x.matrixWorld); const d = box.distanceToPoint(eye.setFromMatrixPosition(cam.matrixWorld)), k = end > start ? Math.max(0, Math.min(1, (d - start) / (end - start))) : d >= end ? 1 : 0, o = limit + (1 - limit) * k; x.material = o > 0.995 ? solid : clear; clear.blendAlpha = o; if (o < 0.995) if (solid.transparent) x.material = solid; else if (clear.fragmentShader !== solid.fragmentShader) { clear.fragmentShader = solid.fragmentShader; clear.uniforms = solid.uniforms; clear.needsUpdate = true; } };
    x.userData.solid = solid; this.windows.add(x);
  }
  private faders = new Set<THREE.InstancedMesh>();
  /** Fades props out for someone who looks from `eye`, or shows all of them again. Call before each picture. */
  fadeProps(eye: Vec3 | null) { for (const x of this.faders) if (x.parent) (x.userData.dim as (e: Vec3 | null) => void)(eye); else this.faders.delete(x); }
  private windows = new Set<THREE.Mesh>();
  /** Sets how clear each window is for a camera, or makes all solid again. Call before each picture. */
  clearWindows(cam: THREE.Camera | null) { for (const x of this.windows) { if (!x.parent) { this.windows.delete(x); continue; } if (cam) (x.userData.fade as (c: THREE.Camera) => void)(cam); else x.material = x.userData.solid as THREE.Material; } }
  /** Every animated model that is on screen. */
  *animated(): Generator<ModelRes> { for (const b of this.buckets.values()) if (b.model.clip) yield b.model; }
  /** How far a line goes before it meets something solid. Things that beams pass, such as triggers, do not count, and `clear` also lets glass through. */
  trace(o: Vec3, d: Vec3, clear = false, far = 8192, out?: { n: Vec3 | null }): number {
    let best = far; const inv: Vec3 = [1 / d[0], 1 / d[1], 1 / d[2]], thru = (s: Solid) => s.sides.every((x) => PASSES.test(x.material) || (clear && !!this.lib.material(x.material).vmt?.translucent));
    const near = (b: Box, o: Vec3, inv: Vec3) => { let a = 0, z = best; for (let i = 0; i < 3; i++) { const p = (b.min[i] - o[i]) * inv[i], q = (b.max[i] - o[i]) * inv[i]; if (Number.isNaN(p) || Number.isNaN(q)) continue; a = Math.max(a, Math.min(p, q)); z = Math.min(z, Math.max(p, q)); } return a <= z; };
    for (const s of this.doc.objects.values()) {
      if (s.kind === 'solid') { const p = s.parent === WORLD ? null : this.doc.objects.get(s.parent) as Entity | undefined; if (p && (/^(trigger_|func_(illusionary|areaportal|viscluster|instance_io|portal_|dustmotes|precip|smoke|ladder))/i.test(classOf(p)) || this.gone.has(p.uid))) continue; const g = geoOf(s); if (!g.valid || !near(g.box, o, inv) || !this.visible(s.uid) || thru(s)) continue; const h = raySolid(o, d, s); if (h && h.t > 0.5 && h.t < best) { best = h.t; if (out) out.n = g.planes[h.face].n; } continue; }
      if (classOf(s) !== 'func_instance' || !this.visible(s.uid)) continue; const e = this.doc.shown(s.uid) as Entity | undefined, p = e && this.prefab(e); if (!e || !p?.solids.length || !near(this.entBox(e), o, inv)) continue; const at = this.visual(e).mat;
      for (const x of p.solids) { const m = compose(at, x.m), lo = back(m, o), ld = norm(applyVec(turnBack(m), d)), g = geoOf(x.s); if (!near(g.box, lo, [1 / ld[0], 1 / ld[1], 1 / ld[2]]) || thru(x.s)) continue; const h = raySolid(lo, ld, x.s); if (h && h.t > 0.5 && h.t < best) { best = h.t; if (out) out.n = norm(applyVec(m, g.planes[h.face].n)); } }
    }
    return best;
  }
  /** Everything solid, for following things that fly. Made when first asked for. */
  walls(): Walls {
    const key = this.shape + '|' + this.seen; if (this.solid?.key === key) return this.solid.walls;
    const list: Wall[] = [], take = (s: Solid, clean = false) => {
      const g = geoOf(s); if (!g.valid) return; const clip = s.sides.every((x) => /^tools[\\/]tools(player)?clip/i.test(x.material)), thru = s.sides.every((x) => PASSES.test(x.material)); if (thru && !clip && !clean) return; const w = wallOf(g.planes, g.faces, s.sides); if (clean) w.cleans = true; else if (clip) w.clip = true; list.push(w);
    };
    for (const s of this.doc.objects.values()) {
      if (s.kind === 'solid') { const p = s.parent === WORLD ? null : this.doc.objects.get(s.parent) as Entity | undefined, c = p ? classOf(p) : '', clean = /^trigger_paint_cleanser$/i.test(c); if (p && ((/^(trigger_|func_(illusionary|areaportal|viscluster|instance_io|portal_|dustmotes|precip|smoke|ladder))/i.test(c) && !clean) || this.gone.has(p.uid))) continue; if (this.visible(s.uid)) take(s, clean); continue; }
      if (classOf(s) !== 'func_instance' || !this.visible(s.uid)) continue; const e = this.doc.shown(s.uid) as Entity | undefined, p = e && this.prefab(e); if (!e || !p) continue; const at = this.visual(e).mat; for (const x of p.solids) take(transformObj(x.s, compose(at, x.m), { lock: false, scaleLock: false }) as Solid);
    }
    this.solid = { key, walls: new Walls(list) }; return this.solid.walls;
  }
  private solid: { key: string; walls: Walls } | null = null;
  /** The first model in the way of a laser, those in instances included. `not` is the one it comes out of. */
  laserHit(o: Vec3, d: Vec3, far: number, not: string): PropHit | null {
    let best: PropHit | null = null;
    const drag = this.dragging, test = (id: string, m: Mat, mdl: ModelRes['mdl'], catches: boolean, bends: boolean) => {
      if (id === not) return; const most = best?.t ?? far, box = emptyBox(); for (const q of boxCorners({ min: mdl.min, max: mdl.max })) growBox(box, applyPoint(m, q));
      let a = 0, z = most; for (let i = 0; i < 3; i++) { if (Math.abs(d[i]) < 1e-9) { if (o[i] < box.min[i] || o[i] > box.max[i]) return; continue; } const p = (box.min[i] - o[i]) / d[i], q = (box.max[i] - o[i]) / d[i]; a = Math.max(a, Math.min(p, q)); z = Math.min(z, Math.max(p, q)); } if (a > z) return;
      const h = rayModel(o, d, m, mdl.meshes); if (h && h.t > 0.5 && h.t < most) best = { t: h.t, n: h.n, id, catches, via: bends ? { at: [m[3], m[7], m[11]], way: applyVec(m, [1, 0, 0]) } : undefined };
    };
    for (const x of this.doc.objects.values()) {
      if (x.kind !== 'entity') continue; const c = classOf(x), inst = c === 'func_instance'; if ((!inst && !stopsLaser(x, c)) || this.gone.has(x.uid) || !this.visible(x.uid)) continue;
      const e = this.doc.shown(x.uid) as Entity | undefined; if (!e) continue; const v = this.visual(e), m = drag && this.selLeaves.has(x.uid) ? compose(drag, v.mat) : v.mat;
      if (inst) { this.prefab(e)?.models.forEach((q, i) => { if (q.stop) test(`${x.uid}/${i}`, compose(m, q.mat), q.stop.mdl, q.stop.catches, q.stop.bends); }); continue; }
      if (v.model) test(String(x.uid), m, v.model.mdl, /^prop_laser_catcher$/i.test(c), bendsLaser(this.lib.wear(e).path));
    }
    return best;
  }
  /** Goes up when different objects are shown or hidden. */
  seen = 0;
  /** Switches props between solid and lines, for the wireframe view. */
  wire(on: boolean) { for (const b of this.buckets.values()) for (const m of b.meshes) (m.material as THREE.ShaderMaterial).wireframe = on; }
  private buildBucket(key: string, b: Bucket) {
    b.dirty = false;
    for (const m of b.meshes) { m.removeFromParent(); m.dispose(); }
    b.meshes = [];
    const list = [...b.at.values()].flat();
    if (!list.length) { this.buckets.delete(key); return; }
    const names = b.model.matNames(b.skin), mats = list.map((x) => m4(x.m)), fades = !b.sel && list.some((x) => x.fade), tinted = fades || list.some((x) => x.tint), col = new THREE.Color();
    for (const { geo, material } of b.model.geos) {
      const mt = this.lib.material(names[material] ?? ''), im = new THREE.InstancedMesh(geo, b.sel ? mt.modelSel : mt.model, list.length);
      mats.forEach((m, i) => im.setMatrixAt(i, m));
      // Opacity rides along in the red channel, above the color itself.
      if (tinted) list.forEach(({ tint: t }, i) => im.setColorAt(i, t ? col.setRGB(t[0] + 4 * Math.round((1 - t[3]) * 63), t[1], t[2]) : col.setRGB(1, 1, 1)));
      if (fades) { this.faders.add(im); const all = im.instanceColor!.array, red = list.map((_, i) => all[i * 3]), last = new Float32Array(list.length).fill(1); im.userData.dim = (eye: Vec3 | null) => { let n = false; list.forEach((x, i) => { if (!x.fade) return; const d = eye ? Math.hypot(x.m[3] - eye[0], x.m[7] - eye[1], x.m[11] - eye[2]) : 0, [a, z] = x.fade, k = !eye || d <= a ? 1 : d >= z ? 0 : 1 - (d - a) / (z - a), s = Math.round(k * 63) / 63; if (s === last[i]) return; last[i] = s; n = true; const c = red[i] % 4, was = 1 - Math.floor(red[i] / 4) / 63; all[i * 3] = c + 4 * Math.round((1 - was * s) * 63); }); if (n) im.instanceColor!.needsUpdate = true; }; }
      im.matrixAutoUpdate = false; im.computeBoundingSphere(); im.userData.noCast = !b.cast; if (b.drops) im.layers.enable(LAYER_DROP); // The light on fixed props is baked, and that leaves out what a strip of colours does to it.
      const fixed = b.cast ? 0 : 1; im.onBeforeRender = (_r, _s, _c, _g, mat) => { if (b.model.clip) b.model.drawn = true; const x = mat as THREE.ShaderMaterial; if (x.userData.ramp && x.uniforms.uRampOn.value !== fixed) { x.uniforms.uRampOn.value = fixed; x.uniformsNeedUpdate = true; } };
      (b.sel ? this.selected : this.fixed).add(im); b.meshes.push(im);
    }
  }
  private sprite(name: string, color?: Vec3 | null): THREE.SpriteMaterial {
    const k = name.toLowerCase().replace(/^materials\//, '').replace(/\.vmt$/, ''), id = k + '|' + (color ?? '');
    let s = this.spriteMats.get(id);
    if (!s) {
      s = new THREE.SpriteMaterial({ color: 0xffffff, alphaTest: 0.1 }); // A light shows its own color. Everything else shows the room's light.
      this.spriteMats.set(id, s = color ? filmed(s, true) : inRoom(s)); if (color) s.color.setRGB(...color);
      const mat = this.lib.material(k), sm = s;
      void mat.ready.then(() => { const t = (mat.normal.uniforms.map.value as THREE.Texture).clone(); t.repeat.set(1, -1); t.offset.set(0, 1); t.needsUpdate = true; sm.map = t; sm.needsUpdate = true; this.lib.onReady('material', k); });
    }
    return s;
  }
  forgetGame() { this.spriteMats.clear(); this.rebuildAll(); }
}
/** False for models that only the editor shows, such as a player start or a light. */
export const inGame = (e: Entity, model = keyOf(e, 'model') ?? '') => {
  const c = classOf(e).toLowerCase(); if (c === 'env_portal_laser') return true; if (c === 'prop_portal') return keyOf(e, 'Activated') === '1';
  return !/^(info_|light|env_|ambient_|logic_|point_|path_|game_|math_|filter_)/.test(c) && (!/(^|\/)editor\//i.test(model) || /^prop_(paint_bomb|indicator_panel)$/.test(c));
};
/** What beams and light bridges go through. */
const PASSES = /^(tools[\\/]tools(trigger|clip|playerclip|npcclip|grenadeclip|hint|skip|skybox|areaportal|occluder|fog|invisible)|effects[\\/](fizzler|laserplane))/i;
/** Undoes a move without scale. */
const turnBack = (m: Mat): Mat => [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0], back = (m: Mat, p: Vec3): Vec3 => applyVec(turnBack(m), [p[0] - m[3], p[1] - m[7], p[2] - m[11]]);
/** Only fixed props leave shadows in the game's baked lighting. Moving ones do not. */
const dropsShadow = (e: Entity) => (/^prop_(?!static|portal$|door_)/i.test(classOf(e)) || /^npc_/i.test(classOf(e))) && keyOf(e, 'disableshadows') !== '1' && keyOf(e, 'rendermode') !== '10';
const castsShadow = (e: Entity) => /^prop_static$/i.test(classOf(e)) && keyOf(e, 'disableshadows') !== '1';
const BOX_FACES: [number[], Vec3][] = [[[1, 3, 7, 5], [1, 0, 0]], [[0, 4, 6, 2], [-1, 0, 0]], [[2, 6, 7, 3], [0, 1, 0]], [[0, 1, 5, 4], [0, -1, 0]], [[4, 5, 7, 6], [0, 0, 1]], [[0, 2, 3, 1], [0, 0, -1]]];
export { cross, parseVec };
