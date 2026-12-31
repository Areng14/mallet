import { bend, type Bend, type Bent, curveOf } from '../core/bend';
import { lengthOf } from '../core/along';
import { relink, track } from '../core/carve';
import { copyText, originOf, pasteInto, transformObj } from '../core/doc';
import { add, type Box, boxCenter, compose, dist, lerp, type Mat, mul, sub, translation, type Vec3 } from '../core/math';
import { type Entity, type Obj, type Solid, WORLD } from '../core/model';
import { isOverlay, riders } from '../core/overlay';
import { readVMF } from '../core/vmf';
import type { Editor, Pointer } from './editor';
import { ACCENT, handle, label, line, type Tool, WHITE } from './tools';
import { rayPlane, type Viewport } from './viewport';

interface From { solids: Solid[]; points: Entity[]; signs: number; terrain: boolean; box: Box; axis: number; start: Vec3; long: number; ver: number; sel: string }
/** Bends the selected brushes along a line whose points can be dragged. The three it starts with make a round arc. */
export class CurveTool implements Tool {
  id = 'curve' as const; points: Vec3[] = [];
  /** The way the thing is long, when the user picked one. */
  axis: number | null = null; bad = false; count = 0;
  private from: From | null = null; private held: number | null = null; private hot: number | null = null; private grab: { at: Vec3; was: Vec3 } | null = null; private bent: Bent | null = null; private key0 = '';
  constructor(private ed: Editor) {}
  get o(): Bend { return this.ed.prefs.bend; }
  enter() { this.read(); }
  leave() { this.from = null; this.points = []; this.held = this.hot = null; this.grab = null; this.bent = null; this.key0 = ''; this.axis = null; this.ed.doc.setPreview(null); }
  docChanged() { if (this.from && (this.from.ver !== this.ed.doc.version || this.from.sel !== this.picked)) { this.from = null; this.read(); } else if (!this.from) this.read(); }
  private get picked() { return [...this.ed.doc.selection].sort().join(); }
  /** Reads the selection and lays a straight line through it. */
  private read() {
    const d = this.ed.doc, solids = d.selectedSolids(); this.bent = null; this.key0 = ''; this.points = []; this.bad = false; this.count = 0; d.setPreview(null); if (!solids.length) { this.from = null; return; }
    const uids = new Set([...d.leaves()]), ents = [...uids].flatMap((u) => { const o = d.objects.get(u); return o?.kind === 'entity' && !d.kids.has(u) ? [o] : []; }), box = this.ed.bounds(solids.map((s) => s.uid)), size = sub(box.max, box.min), axis = this.axis ?? (size[2] > 1.5 * Math.max(size[0], size[1]) ? 2 : size[0] >= size[1] ? 0 : 1), start = boxCenter(box); start[axis] = box.min[axis];
    this.from = { solids, points: ents.filter((e) => !isOverlay(e)), signs: riders(d, uids).length + ents.filter(isOverlay).length, terrain: solids.some((s) => s.sides.some((x) => x.disp)), box, axis, start, long: size[axis], ver: d.version, sel: this.picked };
    const end: Vec3 = [...start]; end[axis] = box.max[axis]; this.points = [start, lerp(start, end, 0.5), end];
  }
  setAxis(a: number | null) { this.axis = a; this.read(); this.ed.redraw(); this.ed.notify(); }
  get ready() { return !!this.from && !!this.bent && !this.bad; }
  get long() { return this.points.length ? lengthOf(curveOf(this.points)) : 0; }
  get source() { return this.from; }
  /** Bends again when something changed, and shows it. */
  update() {
    const f = this.from; if (!f) return; const key = JSON.stringify([this.points, this.o]); if (key === this.key0) return; this.key0 = key; const l = curveOf(this.points), whole = lengthOf(l);
    if (whole < 1 || (this.points.length === 3 && !this.o.repeat && dist(this.points[0], f.start) < 0.01 && dist(this.points[2], add(f.start, [0, 1, 2].map((i) => (i === f.axis ? f.long : 0)) as Vec3)) < 0.01 && Math.abs(whole - f.long) < 0.01)) { this.bent = null; this.bad = false; this.count = 0; this.ed.doc.setPreview(null); return; }
    const b = bend(f.solids, f.points.map(originOf), l, f.axis, f.start, f.long, this.o); this.bent = b; this.bad = b.tight; this.count = b.solids.reduce((n, x) => n + x.length, 0); let id = -1; const out: Obj[] = [];
    f.solids.forEach((s, i) => b.solids[i].forEach((x, k) => out.push({ ...x, uid: k ? id-- : s.uid }))); f.points.forEach((e, i) => b.points[i].forEach((p, k) => out.push({ ...(transformObj(e, this.place(p), { lock: true, scaleLock: true }) as Entity), uid: k ? id-- : e.uid }))); this.ed.doc.setPreview(out);
  }
  private place(p: Bent['points'][0][0]): Mat { const m: Mat = [p.x[0], p.y[0], p.z[0], 0, p.x[1], p.y[1], p.z[1], 0, p.x[2], p.y[2], p.z[2], 0]; return compose(translation(p.at), compose(m, translation(mul(p.from, -1)))); }
  private at(p: Pointer): number | null { let best: number | null = null, bd = 11; this.points.forEach((q, i) => { const s = p.vp.project(q), d = s ? Math.hypot(s[0] - p.x, s[1] - p.y) : Infinity; if (d < bd) { bd = d; best = i; } }); return best; }
  /** Where the pointer is on a level through `last`. In the 3D view, Alt goes straight up and down instead. */
  private spot(p: Pointer, last: Vec3): Vec3 | null {
    if (p.vp.flat) return p.vp.unproject(p.x, p.y, last).map((x, i) => (i === p.vp.axes[2] ? last[i] : x)) as Vec3; const { o, d } = p.vp.ray(p.x, p.y);
    if (p.alt) { const f = p.vp.forward, l = Math.hypot(f[0], f[1]) || 1, n: Vec3 = [f[0] / l, f[1] / l, 0], q = rayPlane(o, d, n, n[0] * last[0] + n[1] * last[1]); return q && [last[0], last[1], q[2]]; }
    const q = rayPlane(o, d, [0, 0, 1], last[2]); return q && dist(q, o) < 16000 ? q : null;
  }
  private step(v: Vec3): Vec3 { return v.map((x) => this.ed.snapTo(x)) as Vec3; }
  down(p: Pointer) {
    const d = this.ed.doc;
    if (!this.from) { const l = p.vp.flat ? this.ed.tools.select.flatPick(p) : this.ed.pickAll(p).map((h) => h.uid), u = l.find((x) => !this.ed.isLocked(x)); if (u !== undefined) { d.select(d.whole(u)); this.read(); this.ed.notify(); } return; }
    this.held = this.at(p); if (this.held === null) { const last = this.points.at(-1)!, q = this.spot(p, last); if (!q || dist(q, last) < 8) return; this.points = [...this.points, add(last, this.step(sub(q, last)))]; this.held = this.points.length - 1; }
    const was = this.points[this.held], at = this.spot(p, was); this.grab = at && { at, was }; this.update();
  }
  private pull(p: Pointer) { const g = this.grab!, q = this.spot(p, p.alt && !p.vp.flat ? this.points[this.held!] : g.was); if (!q) return; const by = p.alt && !p.vp.flat ? ([0, 0, this.ed.snapTo(q[2] - g.at[2])] as Vec3) : this.step(sub(q, g.at)); const now = p.alt && !p.vp.flat ? ([this.points[this.held!][0], this.points[this.held!][1], g.was[2] + by[2]] as Vec3) : add(g.was, by); this.points = this.points.map((x, i) => (i === this.held ? now : x)); }
  move(p: Pointer, held: boolean) { if (!held || this.held === null || !this.grab) { this.hot = this.at(p); return; } this.pull(p); this.update(); }
  up() { this.held = null; this.grab = null; this.ed.notify(); }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter') { this.make(); return true; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.points.length > 2) { const i = e.key === 'Delete' && this.hot !== null ? this.hot : this.points.length - 1; this.points = this.points.filter((_, k) => k !== i); this.hot = null; this.update(); this.ed.redraw(); this.ed.notify(); return true; }
    if (e.key === 'Escape') { if (this.bent) { this.read(); this.ed.redraw(); this.ed.notify(); } else this.ed.setTool('select'); return true; }
    return false;
  }
  make() {
    this.update(); const f = this.from, b = this.bent, d = this.ed.doc; if (!f || !b) return; if (this.bad) { this.ed.say('The curve is too tight for something this wide.', true); return; } d.setPreview(null);
    const signs = f.signs > 0, n = b.solids.reduce((k, x) => k + x.length, 0); this.from = null;
    d.edit('Curve', (t) => {
      const ids = new Map<number, number[]>(), sel = new Set<number>(), fresh: Obj[] = [], one = d.nextId++;
      f.solids.forEach((s, i) => { const l = b.solids[i]; if (!l.length) { t.remove(s.uid); return; } const a = t.fill({ ...l[0], uid: s.uid, id: s.id }); t.set(a); fresh.push(a); const rest = l.slice(1).map((x) => { const now = t.add({ ...x, sides: x.sides.map((y) => ({ ...y })) }) as Solid; fresh.push(now); return { was: x, now }; }); track(ids, s, a, rest); });
      f.points.forEach((e, i) => b.points[i].forEach((p, k) => { const m = this.place(p); if (!k) { const x = transformObj(e, m, { lock: true, scaleLock: true }); t.set(x); fresh.push(x); } else for (const u of pasteInto(t, readVMF(copyText(d, [e.uid])), (o) => transformObj(o, m, { lock: true, scaleLock: true }))) fresh.push(t.get(u)!); }));
      // World pieces and entities stay together as one group. Brushes of an entity already belong together.
      const free = fresh.filter((o) => o.kind === 'entity' || o.parent === WORLD); if (free.length > 1) { t.meta = { ...t.meta, groups: [...t.meta.groups, { id: one, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; for (const o of free) { const n = t.get(o.uid)!; t.set({ ...n, ed: { ...n.ed, group: one } }); } }
      for (const o of fresh) sel.add(o.kind === 'solid' && o.parent !== WORLD ? o.parent : o.uid); relink(t, ids); t.sel = sel;
    });
    this.ed.setTool('select'); const lost = [f.terrain && 'terrain', signs && 'overlays'].filter(Boolean).join(' and '); this.ed.say(`Made ${n === 1 ? '1 piece' : `${n} pieces`}.${lost ? ` Check the ${lost} on it, which cannot bend.` : ''}`, !!lost);
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (!this.from) return; const l = curveOf(this.points), color = this.bad ? '#e5484d' : ACCENT; for (let i = 1; i < l.length; i++) line(c, v, l[i - 1], l[i], color, 2);
    this.points.forEach((q, i) => handle(c, v.project(q), this.bad ? '#e5484d' : i === this.hot || i === this.held ? ACCENT : WHITE, 6, true));
    if (this.held !== null) { const s = v.project(this.points[this.held]); if (s) label(c, `${Math.round(this.long)} long`, s[0], s[1] - 20); }
  }
}
