import { newEntity } from '../core/doc';
import { add, dot, mul, norm, sub, type Vec3 } from '../core/math';
import { type Entity, type Solid, withKey } from '../core/model';
import { decalPicture } from '../core/decal';
import { cornersOf, flatOf, holds, isOverlay, type Overlay, type P2, readOverlay, sameSides, under, upright, writeOverlay } from '../core/overlay';
import { geoOf } from '../core/solid';
import type { Editor, Hit, Pointer } from './editor';
import type { Tool } from './tools';
import { defaultKeys, handle, label, line } from './tools';
import { rayPlane, type Viewport } from './viewport';

const ACCENT = '#ff6a3d', WHITE = '#ffffff', PIC = /(^|\/)(overlays?|decals?|signage)\//;
interface Grab { h: string; from: Pointer; w: Overlay; at: P2; auto: boolean; copy: boolean; now: Overlay | null; made?: { a: Vec3; n: Vec3 } }
const spin = (p: P2, a: number): P2 => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
/** Corner and edge handles: which corners each one moves, and the point that stays put. */
const HAND: Record<string, { on: number[]; hold: number[] }> = { c0: { on: [0], hold: [2] }, c1: { on: [1], hold: [3] }, c2: { on: [2], hold: [0] }, c3: { on: [3], hold: [1] }, e0: { on: [0, 1], hold: [2, 3] }, e1: { on: [1, 2], hold: [3, 0] }, e2: { on: [2, 3], hold: [0, 1] }, e3: { on: [3, 0], hold: [1, 2] } };
const mid = (w: Overlay, l: number[]): P2 => [l.reduce((a, i) => a + w.pts[i][0], 0) / l.length, l.reduce((a, i) => a + w.pts[i][1], 0) / l.length];
export const sizeOf = (w: Overlay): P2 => [Math.hypot(w.pts[3][0] - w.pts[0][0], w.pts[3][1] - w.pts[0][1]), Math.hypot(w.pts[1][0] - w.pts[0][0], w.pts[1][1] - w.pts[0][1])];
/** Degrees the picture is turned from upright. */
export const angleOf = (w: Overlay) => { const e = upright(w.n), x = add(mul(w.u, w.pts[3][0] - w.pts[0][0]), mul(w.v, w.pts[3][1] - w.pts[0][1])); return Math.round(Math.atan2(dot(x, e.v), dot(x, e.u)) * 1800 / Math.PI) / 10 + 0; };

export class OverlayTool implements Tool {
  id = 'overlay' as const; surfaces = false; private g: Grab | null = null; private hot = '';
  constructor(private ed: Editor) {}
  leave() { this.g = null; this.surfaces = false; this.ed.doc.setPreview(null); }
  docChanged() { if (!this.one) this.surfaces = false; }
  /** The one overlay being worked on. */
  get one(): Entity | null { const s = this.ed.doc.selection; if (s.size !== 1) return null; const o = this.ed.doc.shown([...s][0]); return isOverlay(o) ? o : null; }
  get data(): Overlay | null { const e = this.one; return e && readOverlay(e); }
  get material(): string { const l = this.ed.lib.materials, m = this.ed.prefs.overlay.material; return m || (l.find((x) => /^signage\//.test(x)) ?? l.find((x) => PIC.test(x)) ?? this.ed.prefs.material); }

  get decal() { return !!this.ed.prefs.overlay.decal && this.ed.tool === (this as Tool); }
  private stuck(p: Pointer): Overlay | null { const s = this.surface(p); return s && decalPicture(this.snapOn(s.point, s.normal, p.alt), this.material, this.natural(), this.ed.doc, s.normal); }
  private surface(p: Pointer): Hit | null { if (p.vp.flat) return null; for (const h of this.ed.pickAll(p)) { const o = this.ed.doc.objects.get(h.uid); if (o?.kind === 'solid' && h.face !== undefined && !/^tools[\\/]/i.test(o.sides[h.face].material)) return h; } return null; }
  private snapOn(q: Vec3, n: Vec3, free: boolean): Vec3 { if (free || !this.ed.prefs.snap) return q; const ax = [0, 1, 2].reduce((m, i) => Math.abs(n[i]) > Math.abs(n[m]) + 1e-6 ? i : m, 0), r = q.map((v, i) => i === ax ? v : this.ed.snapTo(v)) as Vec3; r[ax] = (dot(n, q) - [0, 1, 2].reduce((t, i) => i === ax ? t : t + n[i] * r[i], 0)) / n[ax]; return r; }
  private frame(n: Vec3, v: Viewport) { const f = v.forward, top: Vec3 = Math.abs(f[0]) > Math.abs(f[1]) ? [Math.sign(f[0]), 0, 0] : [0, Math.sign(f[1]) || 1, 0]; return upright(n, n[2] < 0 ? mul(top, -1) : top); }
  private natural(): P2 { const m = this.ed.lib.material(this.material), k = Math.min(1, 512 / Math.max(m.width, m.height)) * (m.vmt?.decalScale ?? 0.25); return [m.width * k, m.height * k]; }
  private point(p: Pointer, w: Overlay): P2 | null { const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, w.n, dot(w.n, w.o)); return q && flatOf(w, q); }
  private knob(w: Overlay, v: Viewport): Vec3 { const t = mid(w, [1, 2]), c = mid(w, [0, 1, 2, 3]), l = Math.hypot(t[0] - c[0], t[1] - c[1]) || 1, at = add(w.o, add(mul(w.u, t[0]), mul(w.v, t[1]))), r = v.pixel(at) * 28; return add(at, add(mul(w.u, (t[0] - c[0]) / l * r), mul(w.v, (t[1] - c[1]) / l * r))); }
  private world = (w: Overlay, p: P2) => add(w.o, add(mul(w.u, p[0]), mul(w.v, p[1])));

  hit(p: Pointer): string {
    const w = this.data; if (!w || p.vp.flat || dot(w.n, sub(p.vp.eye, w.o)) <= 0) return '';
    const near = (q: Vec3, r: number) => { const s = p.vp.project(q); return !!s && Math.hypot(s[0] - p.x, s[1] - p.y) < r; };
    if (near(this.knob(w, p.vp), 10)) return 'r';
    // On a picture that is small on screen, handles give way, so its middle can still be grabbed to move it.
    const q = cornersOf(w).map((c) => p.vp.project(c)), side = (i: number) => { const a = q[i], b = q[(i + 1) % 4]; return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 99; }, on = this.ed.pick(p)?.uid === this.one!.uid, r = on ? Math.min(9, Math.min(side(0), side(1), side(2), side(3)) / 4) : 9;
    for (const [k, x] of Object.entries(HAND)) if (near(this.world(w, mid(w, x.on)), r)) return k;
    return on ? 'm' : '';
  }
  down(p: Pointer): boolean {
    this.g = null;
    if (this.decal) {
      if (p.vp.flat) return true; const w = this.stuck(p); if (!w) { this.ed.say('Click a wall, floor or ceiling.', true); return true; }
      this.ed.doc.edit('Place decal', (t) => { t.add(withKey(newEntity(defaultKeys(this.ed, 'infodecal', w.o)), 'texture', w.material)); t.sel = new Set(); }); this.used(w.material); return true;
    }
    const w = this.data, own = this.ed.tool === (this as Tool);
    if (this.surfaces && w && own) { const h = this.surface(p); if (h) this.toggleSide(w, (this.ed.doc.objects.get(h.uid) as Solid).sides[h.face!].id); return true; }
    const h = this.hit(p);
    if (h && w && !(own && p.shift && h !== 'm')) { const at = this.point(p, w); if (at) { this.g = { h, from: p, w, at, auto: h === 'm' || !w.sides.length || sameSides(w.sides, under(w, this.ed.doc)), copy: p.shift && h === 'm', now: null }; return true; } }
    if (!own || p.vp.flat) return false;
    const top = this.ed.pick(p), hit = top && this.ed.doc.objects.get(top.uid);
    if (isOverlay(hit)) { this.ed.doc.select([hit.uid]); const x = this.data, at = x && this.point(p, x); if (x && at) this.g = { h: 'm', from: p, w: x, at, auto: true, copy: false, now: null }; return true; }
    if (this.ed.doc.selection.size && !p.shift) { this.ed.doc.select([]); return true; }
    const s = this.surface(p); if (!s) { this.ed.say('Click a wall, floor or ceiling.', true); return true; }
    if (!holds(this.ed.doc, this.ed.doc.objects.get(s.uid) as Solid)) { this.ed.say('The game does not draw overlays on brush entities. Use the world or func_detail.', true); return true; }
    const w0 = this.fresh(p, s); this.g = { h: 'new', from: p, at: [0, 0], auto: true, copy: false, now: null, made: { a: w0.o, n: s.normal }, w: w0 };
    return true;
  }
  private fresh(p: Pointer, s: Hit): Overlay { return { o: this.snapOn(s.point, s.normal, p.alt), n: s.normal, ...this.frame(s.normal, p.vp), pts: this.quad(...this.natural()), tu: [0, 1], tv: [1, 0], material: this.material, sides: [], order: 0 }; }
  /** Made smaller if the face under the mouse is, and laid on every face it touches. */
  private landed(w: Overlay, s: Hit | null): Overlay {
    const o = s && this.ed.doc.objects.get(s.uid) as Solid, poly = o && geoOf(o).faces[s!.face!].map((q) => flatOf(w, q));
    if (poly) { const room = [0, 1].map((i) => Math.max(...poly.map((q) => q[i as 0 | 1])) - Math.min(...poly.map((q) => q[i as 0 | 1]))), [a, b] = sizeOf(w), k = Math.min(1, room[0] / a, room[1] / b); w = { ...w, pts: this.quad(a * k, b * k) }; }
    return { ...w, sides: under(w, this.ed.doc) };
  }
  /** What is about to be placed: under the mouse, or being dragged out. */
  aim(): Overlay | null {
    if (this.decal) { const p = this.ed.hover; return p && !p.vp.flat ? this.stuck(p) : null; }
    const g = this.g; if (g) return g.now && (g.h === 'new' || g.copy) ? g.now : g.h === 'new' ? this.landed(g.w, this.surface(g.from)) : null;
    const p = this.ed.hover, t = this.ed.tool, own = t === (this as Tool); if (!p || p.vp.flat || (own ? this.surfaces || (this.ed.doc.selection.size > 0 && !p.shift) : t.id !== 'entity' || this.ed.prefs.entClass.toLowerCase() !== 'info_overlay')) return null;
    if (own) { const top = this.ed.pick(p); if (top && isOverlay(this.ed.doc.objects.get(top.uid))) return null; }
    const s = this.surface(p); return s && holds(this.ed.doc, this.ed.doc.objects.get(s.uid) as Solid) ? this.landed(this.fresh(p, s), s) : null;
  }
  ghost: Overlay | null = null;
  /** Tints the faces an overlay lies on. */
  private faces(c: CanvasRenderingContext2D, v: Viewport, sides: number[]) { if (sides.length) for (const o of this.ed.doc.objects.values()) if (o.kind === 'solid') o.sides.forEach((s, i) => { if (!sides.includes(s.id)) return; const q = geoOf(o).faces[i].map((x) => v.project(x)); if (q.every(Boolean)) { c.beginPath(); q.forEach((x, k) => k ? c.lineTo(...x!) : c.moveTo(...x!)); c.closePath(); c.fillStyle = 'rgba(255,106,61,.2)'; c.fill(); } }); }
  /** The coming overlay's outline, with the faces it will lie on. */
  drawGhost(c: CanvasRenderingContext2D, v: Viewport) { const w = this.ghost; if (!w || v.flat) return; this.faces(c, v, w.sides); this.outline(c, v, w, ACCENT); const s = sizeOf(w), q = v.project(w.o); if (q && this.g) label(c, `${Math.round(s[0])} x ${Math.round(s[1])}`, q[0], q[1]); }
  private quad(w: number, h: number): P2[] { return [[-w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2], [w / 2, -h / 2]]; }
  move(p: Pointer, held: boolean) {
    const g = this.g; if (!held || !g) { this.hot = this.hit(p); return; }
    if (!g.now && Math.hypot(p.x - g.from.x, p.y - g.from.y) < 4) return;
    let w: Overlay | null = null;
    if (g.h === 'm') {
      const s = this.surface(p); if (!s) return;
      let b = g.w; const flat = dot(s.normal, b.n) > 0.999;
      if (!flat) { const a = upright(b.n), e = upright(s.normal), t = Math.atan2(dot(b.u, a.v), dot(b.u, a.u)); b = { ...b, n: s.normal, u: norm(add(mul(e.u, Math.cos(t)), mul(e.v, Math.sin(t)))), v: norm(add(mul(e.u, -Math.sin(t)), mul(e.v, Math.cos(t)))) }; }
      const to = sub(s.point, add(mul(b.u, g.at[0]), mul(b.v, g.at[1]))); w = { ...b, o: this.snapOn(to, b.n, p.alt) };
    } else if (g.h === 'new') {
      const at = this.point(p, g.w); if (!at) return; const q = this.ed.prefs.snap && !p.alt ? flatOf(g.w, this.snapOn(this.world(g.w, at), g.w.n, false)) : at, c: P2 = [q[0] / 2, q[1] / 2]; if (Math.abs(q[0]) < 1 || Math.abs(q[1]) < 1) return;
      w = { ...g.w, o: this.world(g.w, c), pts: this.quad(Math.abs(q[0]), Math.abs(q[1])) };
    } else if (g.h === 'r') {
      const at = this.point(p, g.w); if (!at) return; const c = mid(g.w, [0, 1, 2, 3]), base = angleOf(g.w), a = Math.atan2(at[1] - c[1], at[0] - c[0]) - Math.atan2(g.at[1] - c[1], g.at[0] - c[0]);
      let deg = base + a * 180 / Math.PI; deg = p.alt || !this.ed.prefs.snap ? Math.round(deg) : Math.round(deg / this.ed.prefs.turn) * this.ed.prefs.turn; w = this.turned(g.w, deg - base);
    } else {
      let at = this.point(p, g.w); if (!at) return; if (this.ed.prefs.snap && !p.ctrl) at = flatOf(g.w, this.snapOn(this.world(g.w, at), g.w.n, false));
      const x = HAND[g.h], hold = mid(g.w, x.hold), was = mid(g.w, x.on);
      if (p.alt && g.h[0] === 'c') w = { ...g.w, pts: g.w.pts.map((q, i) => (x.on.includes(i) ? at! : q)) };
      else {
        // Work along the picture's own edges, so turned ones resize straight.
        const ex = sub2(g.w.pts[3], g.w.pts[0]), ey = sub2(g.w.pts[1], g.w.pts[0]), lx = Math.hypot(...ex) || 1, ly = Math.hypot(...ey) || 1, X: P2 = [ex[0] / lx, ex[1] / lx], Y: P2 = [ey[0] / ly, ey[1] / ly], d0 = sub2(was, hold), d1 = sub2(at, hold), f = (e: P2) => { const a = d0[0] * e[0] + d0[1] * e[1]; return Math.abs(a) < 1e-3 ? 1 : Math.max(1 / Math.abs(a), (d1[0] * e[0] + d1[1] * e[1]) / a); };
        let kx = g.h === 'e1' || g.h === 'e3' ? 1 : f(X), ky = g.h === 'e0' || g.h === 'e2' ? 1 : f(Y); if (g.h[0] === 'c' && !p.shift && !this.ed.prefs.overlay.tile) kx = ky = Math.max(kx, ky);
        w = this.scaled(g.w, kx, ky, hold, X, Y);
      }
    }
    if (!w) return;
    if (g.auto) w = { ...w, sides: under(w, this.ed.doc) };
    g.now = w; const e = this.one; if (g.h !== 'new' && e && !g.copy) this.ed.doc.setPreview([writeOverlay(e, w)]);
  }
  private scaled(w: Overlay, kx: number, ky: number, hold: P2, X: P2, Y: P2): Overlay {
    const pts = w.pts.map((q) => { const d = sub2(q, hold), a = (d[0] * X[0] + d[1] * X[1]) * kx, b = (d[0] * Y[0] + d[1] * Y[1]) * ky; return [hold[0] + X[0] * a + Y[0] * b, hold[1] + X[1] * a + Y[1] * b] as P2; });
    return this.ed.prefs.overlay.tile ? { ...w, pts, tu: [w.tu[0], w.tu[0] + (w.tu[1] - w.tu[0]) * kx], tv: [w.tv[1] + (w.tv[0] - w.tv[1]) * ky, w.tv[1]] } : { ...w, pts };
  }
  private turned(w: Overlay, deg: number): Overlay { const c = mid(w, [0, 1, 2, 3]), a = deg * Math.PI / 180; return { ...w, pts: w.pts.map((q) => { const r = spin(sub2(q, c), a); return [c[0] + r[0], c[1] + r[1]] as P2; }) }; }
  /** True when a drag changed something, or an overlay was made. */
  up(_p?: Pointer): boolean {
    const g = this.g, d = this.ed.doc; this.g = null; if (!g) return false;
    if (g.h === 'new') { this.place(g); return true; }
    if (!g.now) return false;
    const e = d.objects.get([...d.selection][0]) as Entity, w = this.center(g.now);
    d.edit(g.copy ? 'Copy overlay' : g.h === 'm' ? 'Move overlay' : g.h === 'r' ? 'Turn overlay' : 'Resize overlay', (t) => { if (g.copy) t.sel = new Set([t.add(writeOverlay({ ...e, id: 0 }, w)).uid]); else t.set(writeOverlay(e, w)); });
    return true;
  }
  /** Keeps the origin in the middle, where the entity's marker is. */
  private center(w: Overlay): Overlay { const c = mid(w, [0, 1, 2, 3]); return { ...w, o: this.world(w, c), pts: w.pts.map((q) => sub2(q, c)) }; }
  private place(g: Grab) {
    let w = g.now ?? g.w;
    w = g.now ? { ...w, sides: under(w, this.ed.doc) } : this.landed(w, this.surface(g.from)); if (!w.sides.length) { this.ed.say('There is no surface there for an overlay.', true); return; }
    const base = newEntity(defaultKeys(this.ed, 'info_overlay', w.o)); this.ed.doc.edit('Place overlay', (t) => { t.sel = new Set([t.add(writeOverlay(base, w)).uid]); });
    this.used(w.material);
  }
  private used(m: string) { const o = this.ed.prefs.overlay; this.ed.set('overlay', { ...o, material: m, recent: [m, ...o.recent.filter((x) => x !== m)].slice(0, 8) }); }
  /** Changes the selected overlay from a button or a number field. */
  change(name: string, f: (w: Overlay) => Overlay) {
    const e = this.one, w = this.data; if (!e || !w) return; const auto = name === 'Move overlay' || sameSides(w.sides, under(w, this.ed.doc)) || !w.sides.length; let r = this.center(f(w)); if (auto) r = { ...r, sides: under(r, this.ed.doc) };
    this.ed.doc.edit(name, (t) => t.set(writeOverlay(t.get(e.uid) as Entity, r)), name + e.uid);
  }
  setSize(kx: number, ky: number) { this.change('Resize overlay', (w) => { const ex = sub2(w.pts[3], w.pts[0]), ey = sub2(w.pts[1], w.pts[0]), lx = Math.hypot(...ex) || 1, ly = Math.hypot(...ey) || 1; return this.scaled(w, kx, ky, mid(w, [0, 1, 2, 3]), [ex[0] / lx, ex[1] / lx], [ey[0] / ly, ey[1] / ly]); }); }
  turn(deg: number) { this.change('Turn overlay', (w) => this.turned(w, deg)); }
  flip(x: boolean) { this.change('Flip overlay', (w) => (x ? { ...w, tu: [w.tu[1], w.tu[0]] } : { ...w, tv: [w.tv[1], w.tv[0]] })); }
  layer(by: number) { this.change('Overlay order', (w) => ({ ...w, order: Math.max(0, Math.min(3, w.order + by)) })); }
  setMaterial(m: string) { this.ed.set('overlay', { ...this.ed.prefs.overlay, material: m }); this.change('Overlay material', (w) => ({ ...w, material: m })); }
  /** Fills the face the overlay sits on. */
  fit() {
    this.change('Fit overlay', (w) => {
      for (const o of this.ed.doc.objects.values()) if (o.kind === 'solid') { const i = o.sides.findIndex((s) => w.sides.includes(s.id)); if (i < 0) continue; const g = geoOf(o); if (dot(g.planes[i].n, w.n) < 0.99) continue; const f = g.faces[i].map((q) => flatOf(w, q)); if (!f.some((_, k) => { const a = f[k], b = f[(k + 1) % f.length]; return (a[1] > 0) !== (b[1] > 0) && 0 < (b[0] - a[0]) * -a[1] / (b[1] - a[1]) + a[0]; })) continue; const x = f.map((q) => q[0]), y = f.map((q) => q[1]), l = Math.min(...x), r = Math.max(...x), b = Math.min(...y), t = Math.max(...y); return { ...w, pts: [[l, b], [l, t], [r, t], [r, b]] }; }
      return w;
    });
  }
  private toggleSide(w: Overlay, id: number) { const e = this.one!, sides = w.sides.includes(id) ? w.sides.filter((x) => x !== id) : [...w.sides, id]; this.ed.doc.edit('Overlay surfaces', (t) => t.set(writeOverlay(t.get(e.uid) as Entity, { ...w, sides }))); }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape') { if (this.g) { this.g = null; this.ed.doc.setPreview(null); } else if (this.surfaces) this.surfaces = false; else if (this.ed.doc.selection.size) this.ed.doc.select([]); else this.ed.setTool('select'); return true; }
    const k = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key];
    if (k && this.one && !e.ctrlKey) { const g = this.ed.prefs.snap ? this.ed.prefs.grid : 1; this.change('Move overlay', (w) => ({ ...w, o: this.world(w, [k[0] * g, k[1] * g]) })); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const g = this.g;
    this.drawGhost(c, v); if (g?.h === 'new') return;
    const w = this.data; if (!w) return;
    if (this.surfaces || (g?.h === 'm' && g.now && !g.copy)) this.faces(c, v, w.sides);
    this.outline(c, v, w, ACCENT); if (v.flat || this.surfaces || dot(w.n, sub(v.eye, w.o)) <= 0) return;
    const k = this.knob(w, v); line(c, v, this.world(w, mid(w, [1, 2])), k, ACCENT, 1.5); handle(c, v.project(k), this.hot === 'r' ? ACCENT : WHITE, 5, true);
    for (const [n, x] of Object.entries(HAND)) handle(c, v.project(this.world(w, mid(w, x.on))), this.hot === n ? ACCENT : WHITE, n[0] === 'c' ? 4 : 3);
    if (g?.now) { const q = v.project(w.o), s = sizeOf(w); if (q && g.h !== 'm') label(c, g.h === 'r' ? `${angleOf(w)}°` : `${Math.round(s[0])} x ${Math.round(s[1])}`, q[0], q[1]); }
  }
  outline(c: CanvasRenderingContext2D, v: Viewport, w: Overlay, color: string) { const q = cornersOf(w); q.forEach((a, i) => line(c, v, a, q[(i + 1) % 4], color, 2)); }
}
const sub2 = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
export { PIC };
