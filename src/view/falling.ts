import { boundsOf, originOf, transformObj } from '../core/doc';
import { dispPoints, dispTris } from '../core/disp';
import { anglesToMat, type Box, compose, type Mat, parseVec, translation, type Vec3 } from '../core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD } from '../core/model';
import { Drop, fromFaces, type Hull, hullOf, type Loose, moveHull, slab } from '../core/physics';
import { geoOf } from '../core/solid';
import { isOverlay, riders } from '../core/overlay';
import type { Editor } from './editor';

const PASS = /^tools[\\/]tools(trigger|clip|playerclip|npcclip|grateclip|areaportal|hint|skip|occluder|blocklight|blocklos|origin|fog|skyfog)/i;
/** Brush entities that things fall through. */
const HOLLOW = /^(trigger_|func_(illusionary|areaportal|occluder|viscluster|dustmotes|dustcloud|smokevolume|precipitation|instance|nav_|ladder|useableladder)|env_|fog_volume|postprocess)/i;
const solidHull = (s: Solid): Hull | null => { const g = geoOf(s); return g.valid ? fromFaces(g.verts, g.planes.map((p, i) => ({ n: p.n, idx: g.faceVerts[i] })).filter((f) => f.idx.length > 2), g.edges) : null; };
const apart = (a: Box, b: Box) => [0, 1, 2].some((i) => a.min[i] > b.max[i] || b.min[i] > a.max[i]);

/** Lets the selected things fall and settle, live in every view. */
export class Falling {
  on = false; private drop: Drop | null = null; private units = new Map<number, Obj[]>(); private over = 0; private floor = 0;
  constructor(private ed: Editor) {}
  /** The solid pieces of a model, or its bounds when it has no collision of its own. */
  private async shape(path: string): Promise<Hull[]> {
    const p = await this.ed.lib.solids(path), l = p.flatMap((x) => hullOf(x) ?? []); if (l.length) return l;
    const m = await this.ed.lib.loadModel(path); if (!m) return [];
    const { min: a, max: b } = m.mdl, h = hullOf([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? a[0] : b[0], i & 2 ? a[1] : b[1], i & 4 ? a[2] : b[2]] as Vec3)); return h ? [h] : [];
  }
  private model(e: Entity) { return this.ed.lib.modelOf(e) ?? null; }
  async start() {
    if (this.on) return; const ed = this.ed, doc = ed.doc, all = doc.leaves(), items: Loose[] = [], taken = new Set<number>(), units = new Map<number, Obj[]>();
    const add2 = (id: number, l: Obj[], hulls: Hull[], at: Mat) => { if (hulls.length) { items.push({ id, hulls, at }); units.set(id, l); for (const o of l) taken.add(o.uid); } };
    this.on = true; ed.notify();
    const ents = [...all].map((u) => doc.objects.get(u)).filter((o): o is Entity => o?.kind === 'entity' && !isOverlay(o)), piles = new Map<string, Solid[]>();
    for (const e of ents) { const p = this.model(e); if (!p) continue; const h = await this.shape(p); if (h.length) add2(e.uid, [e], h, this.at(e)); }
    // Brushes of one entity or one group fall as one piece.
    for (const u of all) { const s = doc.objects.get(u); if (s?.kind !== 'solid') continue; const k = s.parent !== WORLD ? 'e' + s.parent : s.ed.group !== undefined ? 'g' + s.ed.group : 's' + u; (piles.get(k) ?? piles.set(k, []).get(k)!).push(s); }
    for (const [k, l] of piles) { const h = l.flatMap((s) => solidHull(s) ?? []), e = k[0] === 'e' ? doc.objects.get(+k.slice(1)) : undefined; if (h.length) { const c = h[0].mid, at = translation(c); add2(l[0].uid, e ? [...l, e] : l, h.map((x) => moveHull(x, translation([-c[0], -c[1], -c[2]]))), at); } }
    // Overlays go along with what they lie on, unless that comes down in several pieces.
    const unitOf = new Map<number, number>(); for (const [id, l] of units) for (const o of l) if (o.kind === 'solid') for (const x of o.sides) unitOf.set(x.id, id);
    for (const e of riders(doc, taken)) { const at = new Set((keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map((x) => unitOf.get(Number(x)))); const id = [...at][0]; if (at.size === 1 && id !== undefined) units.get(id)!.push(e); }
    if (!items.length) { this.on = false; ed.say('Select some props or brushes first.', true); return; }
    const zone = boundsOf(doc, taken, ed.scene.entBox); const lo: Vec3 = [zone.min[0] - 384, zone.min[1] - 384, zone.min[2] - 4096], hi: Vec3 = [zone.max[0] + 384, zone.max[1] + 384, zone.max[2] + 64];
    const world = await this.around({ min: lo, max: hi }, taken); if (!this.on) return;
    this.units = units; this.floor = lo[2]; this.over = 0; this.drop = new Drop(items, world).begin(); this.ver = doc.version; ed.redraw(); ed.notify();
  }
  private ver = 0;
  private at(e: Entity): Mat { return this.ed.scene.visual(e).mat; }
  /** Everything near that things can land on: brushes, terrain, other props and what is inside instances. */
  private async around(zone: Box, skip: Set<number>): Promise<Hull[]> {
    const out: Hull[] = [], ed = this.ed, doc = ed.doc, jobs: Promise<void>[] = [];
    const solid = (s: Solid, m: Mat | null) => {
      const g = geoOf(s); if (!g.valid || s.sides.every((x) => PASS.test(x.material))) return;
      if (s.sides.some((x) => x.disp)) { s.sides.forEach((x, i) => { if (!x.disp || g.faces[i].length !== 4) return; const n = g.planes[i].n, p = dispPoints(x.disp, g.faces[i], n), t = dispTris(x.disp.power); for (let k = 0; k < t.length; k += 3) { const h = slab(p[t[k]], p[t[k + 1]], p[t[k + 2]], n); if (h) push(m ? moveHull(h, m) : h); } }); return; }
      const h = solidHull(s); if (h) push(m ? moveHull(h, m) : h);
    };
    const push = (h: Hull) => { if (!apart(h.box, zone)) out.push(h); };
    const prop = (p: string, m: Mat) => jobs.push(this.shape(p).then((l) => { for (const h of l) push(moveHull(h, m)); }));
    const inside = (file: string, m: Mat, depth: number) => { const d = ed.lib.instance(ed.path, file); if (!d) return; const hollow = new Set(d.objects.flatMap((o) => (o.kind === 'entity' && HOLLOW.test(classOf(o)) ? [o.uid] : []))); for (const o of d.objects) { if (o.kind === 'solid') { if (!hollow.has(o.parent)) solid(o, m); continue; } const at = compose(m, compose(translation(originOf(o)), anglesToMat(parseVec(keyOf(o, 'angles'))))), f = keyOf(o, 'file'); if (classOf(o) === 'func_instance') { if (f && depth < 6) inside(f, at, depth + 1); continue; } const q = keyOf(o, 'solid') === '0' ? null : this.model(o); if (q) prop(q, at); } };
    for (const o of doc.objects.values()) {
      if (skip.has(o.uid) || !ed.isVisible(o.uid)) continue;
      if (o.kind === 'solid') { const p = o.parent === WORLD ? null : doc.objects.get(o.parent) as Entity | undefined; if (p && HOLLOW.test(classOf(p))) continue; if (!apart(geoOf(o).box, zone)) solid(o, null); continue; }
      if (classOf(o) === 'func_instance') { if (!apart(ed.scene.entBox(o), zone)) inside(keyOf(o, 'file') ?? '', this.at(o), 0); continue; }
      if (keyOf(o, 'solid') === '0' || doc.kids.has(o.uid)) continue; const q = this.model(o); if (q && !apart(ed.scene.entBox(o), zone)) prop(q, this.at(o));
    }
    await Promise.all(jobs); return out;
  }
  private moved(): Obj[] { const lock = { lock: true, scaleLock: true }, m = this.drop!.moves(this.floor); return [...this.units].flatMap(([id, l]) => { const t = m.get(id); return t ? l.map((o) => transformObj(o, t, lock)) : []; }); }
  /** Moves things on by the time that passed. Never spends long on it, so the views stay smooth. */
  tick(dt: number) {
    const d = this.drop; if (!d) return; if (this.ed.doc.version !== this.ver) { this.stop(false); return; }
    this.over = Math.min(0.05, this.over + dt); const t0 = performance.now(); while (this.over > 0 && !d.done && performance.now() - t0 < 14) { d.step(); this.over -= 1 / 120; }
    if (d.done) { this.stop(true); return; } this.ed.doc.setPreview(this.moved()); this.ed.redraw();
  }
  /** Ends it, keeping things where they are now or putting them back. */
  stop(keep: boolean) {
    if (!this.on) return; const d = this.drop, ed = this.ed; this.on = false; this.drop = null;
    if (d) { if (keep && ed.doc.version === this.ver) { const l = (this.drop = d, this.moved()), lost = this.units.size - d.moves(this.floor).size; this.drop = null; ed.doc.edit('Drop with physics', (t) => { for (const o of l) t.set(o); }); if (lost) ed.say(lost === 1 ? 'One of them has nothing under it, so it stayed put.' : `${lost} of them have nothing under them, so they stayed put.`, true); } else ed.doc.setPreview(null); }
    this.units.clear(); ed.redraw(); ed.notify();
  }
}
