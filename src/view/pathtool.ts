import { type Along, copiesAlong, lineOf } from '../core/along';
import { copyText, Doc, pasteInto, transformObj } from '../core/doc';
import { type Box, boxCenter, boxSize, dist, type Mat, norm, sub, type Vec3 } from '../core/math';
import { readVMF } from '../core/vmf';
import type { Editor, Pointer } from './editor';
import { Ghost } from './ghost';
import { ACCENT, boxLines, handle, label, line, type Tool, WHITE } from './tools';
import { rayPlane, type Viewport } from './viewport';

/** Copies the selection along a line that is clicked point by point. It starts at the selection itself. */
export class PathTool implements Tool {
  id = 'path' as const; points: Vec3[] = [];
  /** The distance typed by the user, or null to follow the size of what is copied. */
  every: number | null = null;
  private held: number | null = null; private hot: number | null = null;
  private from: { text: string; ghost: Ghost; box: Box; start: Vec3; ver: number; sel: string } | null = null;
  constructor(private ed: Editor) {}
  leave() { this.reset(); this.every = null; }
  private reset() { this.points = []; this.held = this.hot = null; this.from?.ghost.drop(); this.from = null; }
  private get picked() { return [...this.ed.doc.selection].sort().join(); }
  docChanged() { if (this.from && this.from.sel !== this.picked) { this.reset(); this.every = null; } }
  /** What is copied, read again after it changed. */
  get source() {
    const d = this.ed.doc; if (!d.selection.size) return null; if (this.from?.ver === d.version && this.from.sel === this.picked) return this.from;
    const text = copyText(d, d.selection), box = this.ed.bounds(d.selection), c = boxCenter(box); this.from?.ghost.drop(); if (box.min[0] > box.max[0]) return (this.from = null);
    return (this.from = { text, ghost: new Ghost(Doc.load(text), this.ed.lib, this.ed.path), box, start: [c[0], c[1], box.min[2]], ver: d.version, sel: this.picked });
  }
  get ghost() { return this.points.length ? this.source?.ghost ?? null : null; }
  get options(): Along { return { ...this.ed.prefs.along, every: this.step }; }
  /** One size of the thing along the first stretch, so copies touch. Small things get some room. */
  get step(): number {
    if (this.every) return this.every; const s = this.source; if (!s) return 64; const z = boxSize(s.box); if (Math.max(...z) <= 32) return 128;
    const d = this.points.length ? norm(sub(this.points[0], s.start)) : [1, 0, 0]; return Math.max(1, Math.round(z.reduce((n, x, i) => n + x * Math.abs(d[i]), 0) * 100) / 100);
  }
  private all(extra?: Vec3 | null): Vec3[] { const s = this.source; return s ? [s.start, ...this.points, ...(extra ? [extra] : [])] : []; }
  /** How each copy moves. The place under the pointer counts as the next point while nothing is placed yet. */
  copies(): Mat[] { return copiesAlong(this.all(), this.options); }
  private spot(p: Pointer, last = this.points.at(-1) ?? this.source?.start ?? [0, 0, 0] as Vec3): Vec3 | null {
    const s = (x: number) => this.ed.snapTo(x); if (p.vp.flat) return p.vp.unproject(p.x, p.y, last).map((x, i) => (i === p.vp.axes[2] ? last[i] : s(x))) as Vec3;
    const mine = new Set([...this.ed.doc.leaves(), ...this.ed.doc.selection]), h = this.ed.pickAll(p).find((x) => !mine.has(x.uid));
    if (h) { const ax = [0, 1, 2].reduce((m, i) => (Math.abs(h.normal[i]) > Math.abs(h.normal[m]) + 1e-6 ? i : m), 0); return h.point.map((x, i) => (i === ax ? Math.round(x * 100) / 100 : s(x))) as Vec3; }
    const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, [0, 0, 1], last[2]); return q && dist(q, o) < 16000 ? q.map((x, i) => (i === 2 ? x : s(x))) as Vec3 : null;
  }
  private at(p: Pointer): number | null { let best: number | null = null, bd = 11; this.points.forEach((q, i) => { const s = p.vp.project(q), d = s ? Math.hypot(s[0] - p.x, s[1] - p.y) : Infinity; if (d < bd) { bd = d; best = i; } }); return best; }
  down(p: Pointer) {
    const d = this.ed.doc;
    if (!d.selection.size) { const l = p.vp.flat ? this.ed.tools.select.flatPick(p) : this.ed.pickAll(p).map((h) => h.uid), u = l.find((x) => !this.ed.isLocked(x)); if (u !== undefined) d.select(d.whole(u)); return; }
    this.held = this.at(p); if (this.held !== null) return;
    const q = this.spot(p); if (!q || dist(q, this.points.at(-1) ?? this.source!.start) < 1) return; this.points = [...this.points, q]; this.held = this.points.length - 1;
  }
  move(p: Pointer, held: boolean) {
    if (!held || this.held === null) { this.hot = this.at(p); return; }
    const q = this.spot(p, this.points[this.held]); if (q) this.points = this.points.map((x, i) => (i === this.held ? q : x));
  }
  up() { this.held = null; this.ed.notify(); }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter') { this.make(); return true; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.points.length) { const i = e.key === 'Delete' && this.hot !== null ? this.hot : this.points.length - 1; this.points = this.points.filter((_, k) => k !== i); this.hot = null; this.ed.redraw(); this.ed.notify(); return true; }
    if (e.key === 'Escape') { if (this.points.length) { this.points = []; this.held = this.hot = null; this.ed.redraw(); this.ed.notify(); } else this.ed.setTool('select'); return true; }
    return false;
  }
  make() {
    const s = this.source, l = this.copies(), d = this.ed.doc; if (!s || !l.length) return; const data = readVMF(s.text);
    d.edit('Copy along path', (t) => {
      const uids = l.flatMap((m) => pasteInto(t, data, (o) => transformObj(o, m, { lock: true, scaleLock: true })));
      // All of them move as one. Groups inside what was copied stay as they are, one level down.
      if (uids.length > 1) {
        const id = d.nextId++, inner = new Set<number>(); for (const u of uids) { const o = t.get(u)!; if (o.ed.group === undefined) t.set({ ...o, ed: { ...o.ed, group: id } }); else inner.add(o.ed.group); }
        const up = new Map(t.meta.groups.map((g) => [g.id, g.ed.group])), tops = new Set([...inner].map((g) => { let x = g; for (let i = 0; i < 32 && up.get(x) !== undefined; i++) x = up.get(x)!; return x; }));
        t.meta = { ...t.meta, groups: [...t.meta.groups.map((g) => (tops.has(g.id) ? { ...g, ed: { ...g.ed, group: id } } : g)), { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] };
      }
      t.sel = new Set(uids);
    });
    this.ed.setTool('select'); this.ed.say(l.length === 1 ? 'Made 1 copy.' : `Made ${l.length} copies.`);
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const s = this.source; if (!s) return; const p = this.ed.hover, next = p && p.vp === v && this.held === null && this.hot === null ? this.spot(p) : null;
    const l = lineOf(this.all(), this.options.curve); for (let i = 1; i < l.length; i++) line(c, v, l[i - 1], l[i], ACCENT, 2);
    if (next) line(c, v, this.points.at(-1) ?? s.start, next, ACCENT, 1, [6, 4]);
    const m = this.copies(); for (const x of m) boxLines(c, v, s.box, ACCENT, x);
    handle(c, v.project(s.start), ACCENT, 4, true); this.points.forEach((q, i) => handle(c, v.project(q), i === this.hot || i === this.held ? ACCENT : WHITE, 4, true));
    if (next && p && dist(this.points.at(-1) ?? s.start, next) >= 1) label(c, `${Math.round(dist(this.points.at(-1) ?? s.start, next) * 100) / 100}`, p.x + 16, p.y + 18, 'left');
  }
}
