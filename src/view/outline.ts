import { add, type Box, mul, type Vec3 } from '../core/math';
import { convexParts, crosses, type P2, tidyOutline } from '../core/polygon';
import type { Solid } from '../core/model';
import { hullSolid } from '../core/solid';
import type { Editor, Pointer } from './editor';
import { ACCENT, handle, label, line } from './tools';
import { closestOnAxis, rayPlane, type Viewport } from './viewport';

const E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** Draws a shape corner by corner, then gives it a height. */
export class Outline {
  pts: Vec3[] = []; private ax = 2; private dir = 1; private next: Vec3 | null = null; private height: number | null = null; private from = 0; private flat = false;
  constructor(private ed: Editor, private surface: (p: Pointer) => { point: Vec3; ax: number; dir: number }, private last: () => Box, private done: (l: Solid[], b: Box) => void) {}
  get busy() { return this.pts.length > 0; }
  reset() { this.pts = []; this.next = null; this.height = null; }
  private spot(p: Pointer): Vec3 | null {
    const s = this.ed.snapTo.bind(this.ed);
    if (!this.pts.length) { if (p.vp.flat) { const q = p.vp.unproject(p.x, p.y, this.last().min).map(s) as Vec3, a = p.vp.axes[2]; q[a] = this.last().min[a]; return q; } const f = this.surface(p); return f.point.map((v, i) => (i === f.ax ? (Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v) : s(v))) as Vec3; }
    const a = this.pts[0], { o, d } = p.vp.ray(p.x, p.y), q = p.vp.flat ? (p.vp.axes[2] === this.ax ? p.vp.unproject(p.x, p.y, a) : null) : rayPlane(o, d, E[this.ax], a[this.ax]); return q && q.map((v, i) => (i === this.ax ? a[i] : s(v))) as Vec3;
  }
  /** Whether a click here closes the outline. */
  private closes(p: Pointer) { if (this.pts.length < 3) return false; const s = p.vp.project(this.pts[0]); return !!s && Math.hypot(s[0] - p.x, s[1] - p.y) < 10; }
  down(p: Pointer) {
    if (this.height !== null) { this.build(); return; } if (this.closes(p)) { this.close(p); return; }
    const q = this.spot(p); if (!q) return; const l = this.pts[this.pts.length - 1]; if (l && l.every((v, i) => v === q[i])) { if (this.pts.length > 2) this.close(p); return; }
    if (!l) { this.flat = p.vp.flat; if (p.vp.flat) { this.ax = p.vp.axes[2]; this.dir = 1; } else { const f = this.surface(p); this.ax = f.ax; this.dir = f.dir; } this.ed.doc.select([]); }
    this.pts.push(q); this.next = q; this.ed.notify();
  }
  move(p: Pointer) {
    if (this.height !== null && !p.vp.flat) { const a = this.pts[0], g = this.ed.prefs.grid, t = this.ed.snapTo(a[this.ax] + this.along(p) - this.from); this.height = t === a[this.ax] ? a[this.ax] + this.dir * (this.ed.prefs.snap ? g : 1) : t; return; }
    this.next = this.closes(p) ? this.pts[0] : this.spot(p);
  }
  private along(p: Pointer) { const { o, d } = p.vp.ray(p.x, p.y); return closestOnAxis(o, d, mul(this.pts.reduce(add, [0, 0, 0] as Vec3), 1 / this.pts.length), E[this.ax]); }
  private uv() { return [0, 1, 2].filter((i) => i !== this.ax); }
  private outline(): P2[] { const [u, v] = this.uv(); return this.pts.map((p) => [p[u], p[v]]); }
  close(p = this.ed.hover) {
    if (this.pts.length < 3 || this.height !== null) return; const l = tidyOutline(this.outline());
    if (l.length < 3 || crosses(l)) { this.ed.say(l.length < 3 ? 'Those corners are all on one line.' : 'The outline crosses itself. Press Backspace to take back the last corner.', true); return; }
    if (this.flat || !p || p.vp.flat) { const b = this.last(); this.pts = this.pts.map((q) => q.map((v, i) => (i === this.ax ? b.min[i] : v)) as Vec3); this.height = b.max[this.ax]; this.build(); return; }
    this.from = this.along(p); this.height = this.pts[0][this.ax] + this.dir * this.ed.prefs.grid; this.ed.notify();
  }
  private shapes(): Solid[] { if (this.height === null) return []; const [u, v] = this.uv(), h = this.height, z = this.pts[0][this.ax]; return convexParts(this.outline()).flatMap((l) => { const s = hullSolid(l.flatMap((q) => [z, h].map((k) => { const p: Vec3 = [0, 0, 0]; p[u] = q[0]; p[v] = q[1]; p[this.ax] = k; return p; })), undefined, this.ed.prefs.material); return s ? [s] : []; }); }
  private build() { const l = this.shapes(), b: Box = { min: [0, 1, 2].map((i) => Math.min(...this.pts.map((p) => p[i]))) as Vec3, max: [0, 1, 2].map((i) => Math.max(...this.pts.map((p) => p[i]))) as Vec3 }, a = this.pts[0][this.ax]; b.min[this.ax] = Math.min(a, this.height!); b.max[this.ax] = Math.max(a, this.height!); this.reset(); if (l.length) this.done(l, b); this.ed.notify(); }
  key(e: KeyboardEvent): boolean {
    if (!this.busy) return false;
    if (e.key === 'Escape') { this.reset(); this.ed.notify(); return true; } if (e.key === 'Enter') { if (this.height !== null) this.build(); else this.close(); return true; }
    if (e.key === 'Backspace') { if (this.height !== null) this.height = null; else this.pts.pop(); this.ed.notify(); return true; } return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const l = this.pts; if (!l.length) { const p = this.ed.hover; if (p?.vp === v && !this.ed.busy) { const q = this.spot(p); if (q) handle(c, v.project(q), ACCENT, 3, true); } return; }
    const top = this.height === null ? null : l.map((p) => p.map((x, i) => (i === this.ax ? this.height! : x)) as Vec3);
    l.forEach((p, i) => { if (i + 1 < l.length || top) line(c, v, p, l[(i + 1) % l.length], ACCENT, 2); if (top) { line(c, v, top[i], top[(i + 1) % l.length], ACCENT, 2); line(c, v, p, top[i], ACCENT, 1.5); } });
    if (!top && this.next) { const a = l[l.length - 1]; line(c, v, a, this.next, ACCENT, 1.5, [6, 4]); const m = v.project(mul(add(a, this.next), 0.5)), d = Math.hypot(...a.map((x, i) => x - this.next![i])); if (m && d > 1) label(c, String(Math.round(d)), m[0], m[1] - 12); }
    if (!top) l.forEach((p, i) => handle(c, v.project(p), ACCENT, i ? 3 : 5, true)); else { const m = v.project(mul(top.reduce(add, [0, 0, 0] as Vec3), 1 / l.length)); if (m) label(c, String(Math.round(Math.abs(this.height! - l[0][this.ax]))), m[0], m[1]); }
  }
}
