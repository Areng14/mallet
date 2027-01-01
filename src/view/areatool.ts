import { apart, areaOf, areasOf, freeName, pickedOf, withAreas, withPicked } from '../core/area';
import { type Box, boxCenter, type Vec3 } from '../core/math';
import { geoOf } from '../core/solid';
import type { Editor, Pointer } from './editor';
import { ACCENT, boxLines, handle, label, type Tool } from './tools';
import { closestOnAxis, rayPlane, type Viewport } from './viewport';

const E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** A part of the box being dragged: which sides move, or the whole box when none do. */
interface Grip { sides: [axis: number, sign: number][]; at: Vec3 }

/** Draws the box that says which part of the map to compile. */
export class AreaTool implements Tool {
  id = 'area' as const; private live: Box | null = null; private from: { q: Vec3; box: Box | null; grip: Grip | null; axis: number } | null = null; private hot: Grip | null = null;
  constructor(private ed: Editor) {}
  get box(): Box | null { return this.live ?? areaOf(this.ed.doc.meta); }
  leave() { this.live = this.from = this.hot = null; }
  get areas() { return areasOf(this.ed.doc.meta); }
  /** Which areas are compiled together, the chosen one first. */
  get picked() { return pickedOf(this.ed.doc.meta); }
  /** Adds an area to the ones that are compiled, or takes it out. */
  toggle(i: number) { const l = this.picked; this.pick(l.includes(i) ? l.filter((x) => x !== i) : [...l, i]); }
  pick(want: number[]) { this.ed.doc.edit('Choose areas', (t) => { t.meta = withPicked(t.meta, want); }); }
  /** Changes the box of the chosen area, or makes a new one when none is chosen. Null removes the chosen one. */
  set(b: Box | null) {
    const { list, at } = this.areas, l = b ? (at < 0 ? [...list, { name: freeName(list), box: b }] : list.map((a, i) => (i === at ? { ...a, box: b } : a))) : list.filter((_, i) => i !== at);
    this.ed.doc.edit(b ? 'Choose area' : 'Remove area', (t) => { t.meta = withAreas(t.meta, l, b ? (at < 0 ? l.length - 1 : at) : -1); });
  }
  /** Chooses a named area. With -1 none is chosen, so the next one drawn is new. */
  choose(i: number) { const { list } = this.areas, stay = this.picked.includes(i); this.ed.doc.edit(i < 0 ? 'Choose no area' : 'Choose area', (t) => { t.meta = stay ? withAreas(t.meta, list, i) : withPicked(t.meta, i < 0 ? [] : [i]); }); }
  rename(name: string) { const { list, at } = this.areas, n = name.trim(); if (at < 0 || !n || list.some((a, i) => i !== at && a.name.toLowerCase() === n.toLowerCase())) { if (n && at >= 0) this.ed.say('Another area has that name.', true); this.ed.notify(); return; } this.ed.doc.edit('Rename area', (t) => { t.meta = withAreas(t.meta, list.map((a, i) => (i === at ? { ...a, name: n } : a)), at); }); }
  /** Puts the box around the selection, with room for its walls. */
  fit() {
    const b = this.ed.bounds(this.ed.doc.selection), g = this.ed.prefs.grid; if (b.min[0] > b.max[0]) return;
    this.set({ min: b.min.map((x) => Math.floor(x / g) * g) as Vec3, max: b.max.map((x) => Math.max(Math.ceil(x / g) * g, x + 1)) as Vec3 });
  }
  /** How far the map reaches along one direction, over the part already drawn. When that is only a floor or a wall, it is how far the whole map reaches. */
  private reach(b: Box, axis: number, all = false): [number, number] {
    let lo = Infinity, hi = -Infinity;
    for (const o of this.ed.doc.objects.values()) { if (o.kind !== 'solid' || !this.ed.isVisible(o.uid)) continue; const g = geoOf(o); if (!g.valid || !all && [0, 1, 2].some((i) => i !== axis && (g.box.max[i] <= b.min[i] || g.box.min[i] >= b.max[i]))) continue; lo = Math.min(lo, g.box.min[axis]); hi = Math.max(hi, g.box.max[axis]); }
    if (!all && hi - lo < 128) return this.reach(b, axis, true);
    return lo < hi ? [Math.floor(lo), Math.ceil(hi)] : [-256, 256];
  }
  private grips(v: Viewport, b: Box): Grip[] {
    const c = boxCenter(b), out: Grip[] = [], put = (sides: Grip['sides']) => { const at: Vec3 = [...c]; for (const [i, s] of sides) at[i] = s < 0 ? b.min[i] : b.max[i]; out.push({ sides, at }); };
    if (v.flat) { const [r, u] = v.axes; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) if (i || j) put([...(i ? [[r, i] as [number, number]] : []), ...(j ? [[u, j] as [number, number]] : [])]); }
    else for (let i = 0; i < 3; i++) for (const s of [-1, 1]) put([[i, s]]);
    return out;
  }
  private grab(p: Pointer): Grip | null {
    const b = this.box; if (!b) return null; let best: Grip | null = null, bd = 11;
    for (const g of this.grips(p.vp, b)) { const s = p.vp.project(g.at), d = s ? Math.hypot(s[0] - p.x, s[1] - p.y) : Infinity; if (d < bd) { bd = d; best = g; } }
    if (best || !p.vp.flat) return best;
    const q = p.vp.unproject(p.x, p.y), [r, u] = p.vp.axes; return q[r] > b.min[r] && q[r] < b.max[r] && q[u] > b.min[u] && q[u] < b.max[u] ? { sides: [], at: q } : null;
  }
  private spot(p: Pointer, z?: number): Vec3 | null {
    if (p.vp.flat) return p.vp.unproject(p.x, p.y); const { o, d } = p.vp.ray(p.x, p.y);
    if (z === undefined) { const h = this.ed.pick(p); if (h) return h.point; z = 0; } return rayPlane(o, d, [0, 0, 1], z);
  }
  down(p: Pointer) {
    const grip = this.grab(p), q = this.spot(p); if (!grip && !q) return; const b = this.box;
    this.from = { q: grip?.at ?? q!, box: b && { min: [...b.min], max: [...b.max] }, grip, axis: p.vp.flat ? p.vp.axes[2] : 2 }; if (grip && p.vp.flat) this.from.q = q!;
  }
  move(p: Pointer, held: boolean) {
    const f = this.from; if (!held || !f) { this.hot = this.grab(p); return; } const s = (x: number) => this.ed.snapTo(x), least = this.ed.prefs.snap ? this.ed.prefs.grid : 1;
    if (f.grip && f.box) {
      const b: Box = { min: [...f.box.min], max: [...f.box.max] };
      const by = p.vp.flat ? p.vp.unproject(p.x, p.y).map((x, i) => (i === f.axis ? 0 : x - f.q[i])) as Vec3 : (() => { const i = f.grip!.sides[0][0], { o, d } = p.vp.ray(p.x, p.y), r: Vec3 = [0, 0, 0]; r[i] = closestOnAxis(o, d, f.grip!.at, E[i]); return r; })();
      if (!f.grip.sides.length) for (let i = 0; i < 3; i++) { const to = s(b.min[i] + by[i]) - b.min[i]; if (i !== f.axis) { b.min[i] += to; b.max[i] += to; } }
      for (const [i, k] of f.grip.sides) if (k < 0) b.min[i] = Math.min(s(b.min[i] + by[i]), b.max[i] - least); else b.max[i] = Math.max(s(b.max[i] + by[i]), b.min[i] + least);
      this.live = b; return;
    }
    const q = this.spot(p, f.q[2]); if (!q) return; const b: Box = { min: [0, 0, 0], max: [0, 0, 0] };
    for (let i = 0; i < 3; i++) if (i !== f.axis) { const a = s(f.q[i]), e = s(q[i]); b.min[i] = Math.min(a, e); b.max[i] = Math.max(a, e); if (b.max[i] - b.min[i] < least) { this.live = null; return; } }
    // The view says nothing about this direction, so the box takes in all there is.
    [b.min[f.axis], b.max[f.axis]] = this.reach(b, f.axis); this.live = b;
  }
  up() { const b = this.live; this.from = this.live = null; if (b) this.set(b); this.ed.notify(); }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape') { if (this.from) this.from = this.live = null; else this.ed.setTool('select'); return true; }
    if (e.key === 'Delete' && this.box) { this.set(null); return true; } return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const { list, at } = this.areas, on = this.picked; list.forEach((a, i) => { if (i === at) return; boxLines(c, v, a.box, on.includes(i) ? ACCENT : '#8a8f98', undefined, [6, 4]); const p = v.project([(a.box.min[0] + a.box.max[0]) / 2, (a.box.min[1] + a.box.max[1]) / 2, a.box.max[2]]); if (p) label(c, a.name, p[0], p[1]); });
    const b = this.box; if (!b) return;
    if (v.flat) {
      // Seen from the side, areas behind each other overlap, so depth is left out before they are taken apart.
      const flat = (q: Box): Box => { const r: Box = { min: [...q.min], max: [...q.max] }; r.min[v.axes[2]] = 0; r.max[v.axes[2]] = 1; return r; };
      c.save(); c.fillStyle = 'rgba(0, 0, 0, 0.45)'; c.beginPath(); c.rect(0, 0, v.w, v.h); for (const r of apart([b, ...on.filter((i) => i !== at).map((i) => list[i].box)].map(flat))) { const p = v.project(r.min)!, q = v.project(r.max)!; c.rect(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])); } c.fill('evenodd'); c.restore();
    }
    boxLines(c, v, b, ACCENT); for (const g of this.grips(v, b)) handle(c, v.project(g.at), this.hot && String(this.hot.sides) === String(g.sides) && this.hot.sides.length ? ACCENT : undefined, v.flat ? 4 : 5);
    if (this.live) { const top = v.project([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.max[2]]); if (top) label(c, b.max.map((x, i) => Math.round(x - b.min[i])).join(' x '), top[0], top[1] - 16); }
  }
}
