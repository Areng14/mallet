import { geoOf } from '../core/solid';
import { type Entity, keyOf, type Solid, withKey } from '../core/model';
import type { Editor, Pointer } from './editor';
import type { Viewport } from './viewport';

// Clicking faces for keys that list them, such as the walls a cubemap or an overlay belongs to.

export const facesOf = (e: Entity, key: string) => (keyOf(e, key) ?? '').split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite);
export class FacePick {
  /** The key being filled, and for which entities. */
  on: { uids: number[]; key: string } | null = null;
  private over: { s: Solid; i: number } | null = null; private at = new Map<number, [number, number]>(); private stamp: unknown[] = [];
  constructor(private ed: Editor) {}
  start(uids: number[], key: string) { const ed = this.ed; ed.picking = ed.aim = null; this.on = { uids, key }; ed.redraw(); ed.notify(); }
  stop() { if (!this.on) return; this.on = this.over = null; this.ed.redraw(); this.ed.notify(); }
  /** Which solid and which of its sides a face number means. */
  find(id: number): [number, number] | undefined {
    const d = this.ed.doc; if (this.stamp[0] !== d || this.stamp[1] !== d.version) { this.stamp = [d, d.version]; this.at.clear(); for (const o of d.objects.values()) if (o.kind === 'solid') o.sides.forEach((s, i) => this.at.set(s.id, [o.uid, i])); }
    return this.at.get(id);
  }
  private hit(p: Pointer) { for (const h of this.ed.pickAll(p)) { const o = this.ed.doc.objects.get(h.uid); if (o?.kind !== 'solid') continue; const i = h.face ?? o.sides.findIndex((s) => s.disp); if (i >= 0) return { s: o, i }; } return null; }
  move(p: Pointer) { this.over = this.hit(p); this.ed.redraw(); }
  click(p: Pointer) {
    const { uids, key } = this.on!, h = this.hit(p), d = this.ed.doc; if (!h) return; const id = h.s.sides[h.i].id, l = uids.map((u) => d.objects.get(u)).filter((o): o is Entity => o?.kind === 'entity'), off = l.every((e) => facesOf(e, key).includes(id));
    d.edit(off ? 'Remove face' : 'Add face', (t) => { for (const e of l) { const was = facesOf(e, key), now = off ? was.filter((x) => x !== id) : was.includes(id) ? was : [...was, id]; t.set(withKey(e, key, now.join(' '))); } });
  }
  /** Keys of the selection that list faces. */
  private *lists(): Iterable<[Entity, string]> {
    const ed = this.ed; if (this.on) { for (const u of this.on.uids) { const e = ed.doc.objects.get(u); if (e?.kind === 'entity') yield [e, this.on.key]; } return; }
    if (ed.tool.id !== 'select' || ed.doc.selection.size > 20) return;
    for (const u of ed.doc.selection) { const e = ed.doc.objects.get(u); if (e?.kind === 'entity' && e.keys.some(([k]) => k === 'classname')) for (const p of ed.lib.cls(keyOf(e, 'classname') ?? '')?.props ?? []) if (p.type === 'sidelist' && !/overlay/i.test(keyOf(e, 'classname')!)) yield [e, p.name]; }
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const d = this.ed.doc, ring = (s: Solid, i: number, wide: number) => { const f = geoOf(s).faces[i]; if (!f?.length) return; c.lineWidth = wide; c.beginPath(); f.forEach((a, k) => { const l = v.projectLine(a, f[(k + 1) % f.length]); if (l) { c.moveTo(l[0], l[1]); c.lineTo(l[2], l[3]); } }); c.stroke(); };
    const seen = new Set<number>(); c.strokeStyle = '#ffd34d';
    for (const [e, k] of this.lists()) for (const id of facesOf(e, k)) { if (seen.has(id) || seen.size > 400) continue; seen.add(id); const w = this.find(id), s = w && d.objects.get(w[0]); if (s?.kind === 'solid' && this.ed.isVisible(s.uid)) ring(s, w![1], 2); }
    if (this.on && this.over) { c.strokeStyle = '#ffffff'; ring(this.over.s, this.over.i, 3); }
  }
}
