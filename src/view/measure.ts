import type { Vec3 } from '../core/math';
import { add, dist, mul, sub } from '../core/math';
import { geoOf } from '../core/solid';
import type { Editor, Pointer } from './editor';
import type { Tool } from './tools';
import { ACCENT, label, line } from './tools';
import type { Viewport } from './viewport';
import { rayPlane } from './viewport';

/** Drag from one place to another to read how far apart they are. */
export class MeasureTool implements Tool {
  id = 'measure' as const; from: Vec3 | null = null; to: Vec3 | null = null; private at: Vec3 | null = null; private held = false;
  constructor(private ed: Editor) {}
  leave() { this.from = this.to = this.at = null; }
  /** Corners pull the pointer in; elsewhere it follows the surface, or the grid in a flat view. */
  private spot(p: Pointer): Vec3 | null {
    const c = cornerAt(this.ed, p, 12); if (c && !p.alt) return p.vp.flat && this.from && this.held ? this.keep(p.vp, c) : c;
    if (p.vp.flat) return this.keep(p.vp, p.vp.unproject(p.x, p.y, this.from ?? [0, 0, 0]).map((v) => this.ed.snapTo(v)) as Vec3);
    const h = this.ed.pick(p); if (h) { const ax = [0, 1, 2].reduce((m, i) => (Math.abs(h.normal[i]) > Math.abs(h.normal[m]) ? i : m), 0); return h.point.map((v, i) => (i === ax ? Math.round(v * 100) / 100 : this.ed.snapTo(v))) as Vec3; }
    const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, [0, 0, 1], 0); return q && dist(q, o) < 8000 ? q.map((v) => this.ed.snapTo(v)) as Vec3 : null;
  }
  /** A flat view says nothing about depth, so that part stays as it was. */
  private keep(v: Viewport, q: Vec3): Vec3 { return q.map((x, i) => (v.axes[2] === i ? (this.from ?? [0, 0, 0])[i] : x)) as Vec3; }
  down(p: Pointer) { this.held = false; this.from = null; this.from = this.to = this.spot(p); this.held = !!this.from; }
  move(p: Pointer, held: boolean) { this.at = this.spot(p); if (held && this.held && this.at) this.to = this.at; }
  up() { this.held = false; if (this.from && this.to && dist(this.from, this.to) < 0.01) this.from = this.to = null; }
  key(e: KeyboardEvent) { if (e.key !== 'Escape') return false; if (this.from) this.from = this.to = null; else this.ed.setTool('select'); return true; }
  get length() { return this.from && this.to ? Math.round(dist(this.from, this.to) * 100) / 100 : 0; }
  get text(): string { if (!this.from || !this.to) return ''; const d = sub(this.to, this.from).map((x) => Math.round(Math.abs(x) * 100) / 100); return `Length ${Math.round(dist(this.from, this.to) * 100) / 100}, X ${d[0]}, Y ${d[1]}, Z ${d[2]}`; }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const dot = (q: Vec3) => { const s = v.project(q); if (!s) return; c.fillStyle = ACCENT; c.beginPath(); c.arc(s[0], s[1], 4, 0, 7); c.fill(); };
    if (!this.held && this.at && this.ed.hover?.vp === v) dot(this.at); if (!this.from || !this.to) return;
    line(c, v, this.from, this.to, ACCENT, 2); dot(this.from); dot(this.to); const m = v.project(mul(add(this.from, this.to), 0.5)), n = Math.round(dist(this.from, this.to) * 100) / 100; if (m && n) label(c, String(n), m[0], m[1] - 14);
  }
}
/** The brush corner drawn closest to the pointer, within so many pixels. */
export function cornerAt(ed: Editor, p: Pointer, reach: number, skip: ReadonlySet<number> = new Set(), only = false): Vec3 | null {
  let best: Vec3 | null = null, bd = reach, bf = Infinity; const v = p.vp, near = v.flat || only ? Infinity : (ed.pickAll(p).find((h) => !skip.has(h.uid))?.t ?? Infinity) + 48;
  for (const o of ed.doc.objects.values()) {
    if (o.kind !== 'solid' || skip.has(o.uid) !== only || !ed.isVisible(o.uid)) continue; const g = geoOf(o); if (!g.valid) continue;
    for (const q of g.verts) { const s = v.project(q); if (!s) continue; const d = Math.hypot(s[0] - p.x, s[1] - p.y); if (d > reach) continue; const f = v.flat ? 0 : dist(q, v.eye); if (f > near) continue; if (d < bd - 0.5 || (d < bd + 0.5 && f < bf)) { bd = d; bf = f; best = q; } }
  }
  return best;
}
