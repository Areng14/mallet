import * as THREE from 'three';
import { type Doc, transformObj } from '../core/doc';
import { applyPoint, applyVec, compose, dot, type Mat, norm, type Vec3 } from '../core/math';
import { classOf, type Entity, keyOf, type Solid } from '../core/model';
import { cornersOf, type FindSide, isOverlay, type Overlay, type Piece, piecesOf, readOverlay, riders, sideIndex } from '../core/overlay';
import { decalPicture, isDecal, readDecal } from '../core/decal';
import type { MapData } from '../core/vmf';
import type { Library } from './library';
import { LAYER_2D, LAYER_3D, LAYER_GAME, type MapScene } from './scene';
import { rayTri } from './editor';

interface Item { mat: string; order: number; pieces: Piece[] }
const moved = (l: Piece[], m: Mat): Piece[] => l.map((p) => ({ pts: p.pts.map((q) => applyPoint(m, q)), uv: p.uv, n: norm(applyVec(m, p.n)) }));

/** Draws overlays where they lie on their surfaces. */
export class Overlays {
  private group = new THREE.Group(); private key = ''; private decals = false; private index = new Map<number, number>(); private indexed: unknown = null; private inside = new WeakMap<MapData, Item[]>(); private marks = new WeakMap<MapData, { all: Entity[]; done: number; l: Item[] }>(); private lineMat = new THREE.LineBasicMaterial({ color: 0x4d9be6 });
  /** What each overlay covers now, for picking. */
  pieces = new Map<number, Piece[]>(); private cache = new Map<number, { e: Entity; on: (Solid | undefined)[]; pieces: Piece[] }>();
  constructor(private lib: Library, private scene: MapScene) { this.group.matrixAutoUpdate = false; }
  forget() { this.key = ''; this.inside = new WeakMap(); this.cache.clear(); }
  private finder(doc: Doc): FindSide {
    const look = (id: number) => { const u = this.index.get(id), s = u === undefined ? undefined : doc.shown(u); if (s?.kind !== 'solid') return undefined; const i = s.sides.findIndex((x) => x.id === id); return i < 0 ? undefined : { solid: s, i }; };
    return (id) => { const r = look(id); if (r || this.indexed === this.key) return r; this.indexed = this.key; this.index.clear(); for (const o of doc.objects.values()) if (o.kind === 'solid') for (const s of o.sides) this.index.set(s.id, o.uid); return look(id); };
  }
  update(doc: Doc) {
    if (this.group.parent !== this.scene.root) this.scene.root.add(this.group);
    const drag = this.scene.dragging, key = `${this.scene.shape}|${drag?.join() ?? ''}|${this.scene.seen}${this.decals ? '|' + this.lib.work.done : ''}`; if (key === this.key) return; this.key = key; this.decals = false;
    const find = this.finder(doc), items: Item[] = [], leaves = drag ? this.scene.moving : null, ride = drag ? new Set(riders(doc, leaves!).map((e) => e.uid)) : null, lines: number[] = []; this.pieces.clear();
    for (const o of doc.objects.values()) {
      if (o.kind !== 'entity' || !this.scene.visible(o.uid)) continue;
      if (classOf(o) === 'func_instance') { const e = doc.shown(o.uid) as Entity, v = this.scene.visual(e).mat; this.take(items, this.lib.instanceOf(this.scene.mapPath, e), drag && leaves!.has(o.uid) ? compose(drag, v) : v, 0); continue; }
      if (isDecal(o)) {
        this.decals = true; let e = doc.shown(o.uid) as Entity; if (!e) continue; if (drag && leaves!.has(o.uid)) e = transformObj(e, drag, { lock: true, scaleLock: true }) as Entity;
        const { at, material } = readDecal(e); if (!material) continue; const m = this.lib.material(material), k = m.vmt?.decalScale ?? 0.25, w = decalPicture(at, material, [m.width * k, m.height * k], doc);
        if (w) items.push({ mat: material, order: 0, pieces: piecesOf(w, find) }); continue;
      }
      if (!isOverlay(o)) continue;
      let e = doc.shown(o.uid) as Entity; if (!e) continue;
      const mine = !!drag && leaves!.has(o.uid), solids = (keyOf(o, 'sides') ?? '').split(/\s+/).filter(Boolean).map((x) => find(Number(x))?.solid), carried = ride?.has(o.uid) || (mine && solids.length > 0 && solids.every((s) => s && leaves!.has(s.uid)));
      if (mine && !carried) e = transformObj(e, drag!, { lock: true, scaleLock: true }) as Entity;
      const w = readOverlay(e); if (!w) continue;
      let c = this.cache.get(o.uid); if (!c || c.e !== e || c.on.length !== solids.length || c.on.some((s, i) => s !== solids[i])) { c = { e, on: solids, pieces: piecesOf(w, find) }; if (!mine) this.cache.set(o.uid, c); }
      const p = carried ? moved(c.pieces, drag!) : c.pieces; this.pieces.set(o.uid, p); items.push({ mat: w.material, order: w.order, pieces: p });
      const q = cornersOf(w).map((x) => (carried ? applyPoint(drag!, x) : x)); q.forEach((a, i) => lines.push(...a, ...q[(i + 1) % 4]));
    }
    this.build(items, lines);
  }
  private ghost: THREE.Mesh | null = null; private ghostOf = '';
  /** Shows an overlay that is not in the map yet, as it will look. */
  show(w: Overlay | null, doc: Doc) {
    const k = w ? JSON.stringify(w) + this.key : ''; if (k === this.ghostOf) return; this.ghostOf = k;
    if (this.ghost) { this.scene.root.remove(this.ghost); this.ghost.geometry.dispose(); this.ghost = null; }
    if (w && (this.ghost = this.mesh([{ mat: w.material, order: w.order, pieces: piecesOf(w, this.finder(doc)) }]))) { this.ghost.renderOrder = 5; this.scene.root.add(this.ghost); }
  }
  private mesh(l: Item[]): THREE.Mesh | null {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [];
    for (const i of l) for (const p of i.pieces) for (let k = 2; k < p.pts.length; k++) for (const j of [0, k - 1, k]) { pos.push(...p.pts[j]); nor.push(...p.n); uv.push(...p.uv[j]); }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const x = new THREE.Mesh(g, this.lib.material(l[0].mat).decal); x.layers.set(LAYER_3D); x.layers.enable(LAYER_GAME); x.renderOrder = 1 + l[0].order; x.matrixAutoUpdate = false; return x;
  }
  private take(out: Item[], data: MapData | null | undefined, m: Mat, depth: number) {
    if (!data || depth > 6) return;
    let l = this.inside.get(data); const ents = data.objects.filter((o): o is Entity => o.kind === 'entity' && o.ed.shown);
    if (!l) { const own = ents.filter(isOverlay), marks = ents.filter(isDecal); l = []; if (own.length) { const find = sideIndex(data.objects.filter((o): o is Solid => o.kind === 'solid')); for (const e of own) { const w = readOverlay(e); if (w) l.push({ mat: w.material, order: w.order, pieces: piecesOf(w, find) }); } } this.inside.set(data, l); if (marks.length) this.marks.set(data, { all: marks, done: -1, l: [] }); }
    const k = this.marks.get(data);
    if (k) {
      // How big a decal is comes from its material, so it is worked out again until everything is loaded.
      this.decals = true; if (k.done !== this.lib.work.done) { k.done = this.lib.work.done; const map = new Map(data.objects.map((o) => [o.uid, o])), d = { objects: map, shown: (u: number) => map.get(u) }, find = sideIndex(data.objects.filter((o): o is Solid => o.kind === 'solid')); k.l = k.all.flatMap((e) => { const { at, material } = readDecal(e); if (!material) return []; const t = this.lib.material(material), z = t.vmt?.decalScale ?? 0.25, w = decalPicture(at, material, [t.width * z, t.height * z], d); return w ? [{ mat: material, order: 0, pieces: piecesOf(w, find) }] : []; }); }
      for (const i of k.l) out.push({ ...i, pieces: moved(i.pieces, m) });
    }
    for (const i of l) out.push({ ...i, pieces: moved(i.pieces, m) });
    for (const e of ents) if (classOf(e) === 'func_instance') this.take(out, this.lib.instanceOf(this.scene.mapPath, e), compose(m, this.scene.visual(e).mat), depth + 1);
  }
  private build(items: Item[], lines: number[]) {
    for (const x of this.group.children) (x as THREE.Mesh).geometry.dispose(); this.group.clear();
    const by = new Map<string, Item[]>(); for (const i of items) { const k = `${i.order}|${i.mat.toLowerCase()}`, l = by.get(k); if (l) l.push(i); else by.set(k, [i]); }
    for (const l of by.values()) { const x = this.mesh(l); if (x) this.group.add(x); }
    if (lines.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)); const x = new THREE.LineSegments(g, this.lineMat); x.layers.set(LAYER_2D); x.matrixAutoUpdate = false; this.group.add(x); }
  }
  ray(uid: number, o: Vec3, d: Vec3): { t: number; n: Vec3 } | null {
    let best: { t: number; n: Vec3 } | null = null;
    for (const p of this.pieces.get(uid) ?? []) if (dot(p.n, d) < 0) for (let k = 2; k < p.pts.length; k++) { const t = rayTri(o, d, p.pts[0], p.pts[k - 1], p.pts[k]); if (t !== null && (!best || t < best.t)) best = { t, n: p.n }; }
    return best;
  }
}
export type { Overlay };
