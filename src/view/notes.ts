import { newEntity, originOf } from '../core/doc';
import { add, dist, mul, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, type Obj } from '../core/model';
import type { Editor, Pointer } from './editor';
import type { Tool } from './tools';
import { ACCENT, handle } from './tools';
import { rayPlane, type Viewport } from './viewport';

// A note is an info_null, which the game removes right away, with its text where Hammer keeps comments. That part of a map is never compiled.
export const MARK = 'mallet_note';
export const isNote = (o: Obj): o is Entity => o.kind === 'entity' && /^info_null$/i.test(classOf(o)) && o.ed.extra.some((k) => k.key === MARK);
export const noteOf = (e: Entity) => e.ed.extra.find((k) => k.key === 'comments')?.value ?? '';
export const withNote = (e: Entity, text: string): Entity => { const v = text.replace(/\s+/g, ' ').trim().replace(/"/g, "'"); return { ...e, ed: { ...e.ed, extra: [...e.ed.extra.filter((k) => k.key !== 'comments'), ...(v ? [{ key: 'comments', value: v }] : [])] } }; };

/** Pins a note where it is clicked. */
export class NoteTool implements Tool {
  id = 'note' as const; private depth: Vec3 = [0, 0, 0];
  constructor(private ed: Editor) {}
  private spot(p: Pointer): Vec3 {
    const s = (x: number) => this.ed.snapTo(x); if (p.vp.flat) return p.vp.unproject(p.x, p.y, this.depth).map(s) as Vec3; const h = this.ed.pick(p); if (h) return add(h.point, mul(h.normal, 8)).map((x) => Math.round(x)) as Vec3;
    const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, [0, 0, 1], 0); return (q && dist(q, o) < 8000 ? q : add(o, mul(d, 256))).map(Math.round) as Vec3;
  }
  up(p: Pointer) {
    const at = this.spot(p), ed = this.ed; this.depth = at; const e = newEntity([['classname', 'info_null'], ['origin', vecStr(at)]]);
    ed.doc.edit('Add note', (t) => { t.sel = new Set([t.add({ ...e, ed: { ...e.ed, extra: [...e.ed.extra, { key: MARK, value: '1' }] } }).uid]); }); ed.setTool('select'); ed.showProps(true); window.api.showPane('props', true, true);
  }
  key(e: KeyboardEvent) { if (e.key !== 'Escape') return false; this.ed.setTool('select'); return true; }
  draw(c: CanvasRenderingContext2D, v: Viewport) { const p = this.ed.hover; if (p?.vp === v) handle(c, v.project(this.spot(p)), ACCENT, 5); }
}

const WIDE = 200, LINE = 16;
/** Breaks text into at most `most` lines that fit. */
export function wrap(text: string, wide: number, most: number, measure: (s: string) => number): string[] {
  const out: string[] = []; let now = ''; const cut = (s: string, end = '') => { while (s && measure(s + end) > wide) s = s.slice(0, -1); return s; };
  for (let w of text.split(' ')) { for (;;) { const next = now ? now + ' ' + w : w; if (measure(next) <= wide) { now = next; break; } if (now) { out.push(now); now = ''; continue; } const a = cut(w) || w[0]; out.push(a); w = w.slice(a.length); if (!w) break; } } if (now) out.push(now);
  if (out.length > most) { const l = out.slice(0, most); l[most - 1] = cut(l[most - 1], '…').trimEnd() + '…'; return l; } return out;
}
/** Draws the notes of the map over a view. Ones far away are only a mark, so they do not cover everything. */
export function drawNotes(ed: Editor, c: CanvasRenderingContext2D, v: Viewport) {
  if (!ed.prefs.showNotes) return; const css = getComputedStyle(document.documentElement), col = (n: string) => css.getPropertyValue(n).trim();
  for (const e of ed.doc.entities()) {
    if (!isNote(e) || !ed.isVisible(e.uid)) continue; const at = originOf(ed.doc.shown(e.uid) as Entity), s = v.project(at); if (!s || s[0] < -WIDE || s[1] < -80 || s[0] > v.w + 20 || s[1] > v.h + 20) continue;
    const on = ed.doc.selection.has(e.uid), near = on || (v.flat ? v.zoom > 0.15 : dist(at, v.eye) < 1536); handle(c, s, on ? ACCENT : col('--warn') || '#e0a030', 5); if (!near) continue;
    c.font = '12px "Segoe UI", sans-serif'; const l = wrap(noteOf(e) || 'Empty note', WIDE, on ? 12 : 3, (x) => c.measureText(x).width), w = Math.max(...l.map((x) => c.measureText(x).width)) + 16, h = l.length * LINE + 8, x = Math.round(s[0]) + (s[0] + 12 + w > v.w - 4 && s[0] - 12 - w > 4 ? -12 - w : 12), y = Math.round(s[1] - 12);
    c.fillStyle = col('--raise'); c.strokeStyle = on ? ACCENT : col('--line'); c.lineWidth = 1; c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w, h, 6); c.fill(); c.stroke();
    c.fillStyle = col(noteOf(e) ? '--text' : '--dim'); c.textAlign = 'left'; c.textBaseline = 'middle'; l.forEach((t, i) => c.fillText(t, x + 8, y + 4 + LINE * (i + 0.5)));
  }
}
