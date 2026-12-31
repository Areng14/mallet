import { barrier, type BarrierKind, BARRIERS, ROW } from '../core/barrier';
import { Doc } from '../core/doc';
import { add, cross, dot, type Mat, mul, type Vec3 } from '../core/math';
import { writeVMF } from '../core/vmf';
import type { Editor, Pointer } from './editor';
import { Ghost } from './ghost';
import { putPiece } from './prefabs';
import { ACCENT, boxLines, label, type Tool } from './tools';
import type { Viewport } from './viewport';

export interface BarrierPrefs { kind: BarrierKind; rows: number; flat: boolean }
/** A gap between two walls. `at` puts something that starts at 0 and runs along X into it. */
export interface Span { at: Mat; wide: number }
const UP: Vec3 = [0, 0, 1], MOST = 4096;
export const upFor = (along: Vec3, flat: boolean): Vec3 => (Math.abs(along[2]) > 0.7 ? (flat ? [0, 1, 0] : [1, 0, 0]) : flat ? cross(UP, along) : UP);
/** Finds the walls on both sides of a point, or null when one is missing. An upright one stands on the floor when that is near. */
export function spanAt(ed: Editor, q: Vec3, along: Vec3, up: Vec3, rows: number): Span | null {
  const side = cross(up, along), s = dot(q, along), on = ed.snapTo(dot(q, side)); let low = ed.snapTo(dot(q, up)) - ROW / 2;
  if (up === UP) { const t = ed.rayDown(q, new Set()); if (t !== null && t < rows * ROW + 64) low = q[2] - t; }
  const c = add(add(mul(along, s), mul(side, on)), mul(up, low + ROW / 2)), a = ed.rayHit(c, mul(along, -1)), b = ed.rayHit(c, along); if (a === null || b === null) return null;
  const wide = Math.round((a + b) * 1000) / 1000, o = add(c, add(mul(along, -a), mul(up, -ROW / 2))); if (wide < 32 || wide > MOST) return null;
  return { wide, at: [along[0], side[0], up[0], o[0], along[1], side[1], up[1], o[1], along[2], side[2], up[2], o[2]].map((x) => Math.round(x * 1e6) / 1e6) as Mat };
}
export const putBarrier = (ed: Editor, kind: BarrierKind, rows: number, s: Span, edit?: Parameters<typeof putPiece>[4]) => putPiece(ed, 'Add ' + BARRIERS[kind].toLowerCase(), barrier(kind, s.wide, rows), s.at, edit);

/** Fills the gap in front of a wall with a fizzler or a laser field. */
export class BarrierTool implements Tool {
  id = 'barrier' as const; ghost: Ghost | null = null; private key0 = '';
  constructor(private ed: Editor) {}
  get o(): BarrierPrefs { return this.ed.prefs.barrier; }
  leave() { this.ghost?.drop(); this.ghost = null; this.key0 = ''; }
  spot(p: Pointer): Span | null {
    const o = this.o; if (p.vp.flat) { const [r, u, d] = p.vp.axes, along: Vec3 = [0, 0, 0]; along[r === 2 || o.flat && u !== 2 ? u : r] = 1; const q = p.vp.unproject(p.x, p.y, [0, 0, 0]); q[d] = this.ed.bounds(this.ed.doc.selection.size ? this.ed.doc.selection : this.ed.doc.objects.keys()).min[d] + 1; return spanAt(this.ed, q, along, upFor(along, false), o.rows); }
    const h = this.wall(p); if (!h) return null; const n = h.normal, l = Math.hypot(n[0], n[1]), along: Vec3 = Math.abs(n[2]) > 0.7 ? [0, 0, Math.sign(n[2])] : [n[0] / l, n[1] / l, 0];
    return spanAt(this.ed, add(h.point, along), along, upFor(along, o.flat), o.rows);
  }
  /** The wall under the pointer. Triggers and other fields in front of it do not count. */
  private wall(p: Pointer) { return this.ed.pickAll(p).find((h) => { const o = h.face === undefined ? null : this.ed.doc.objects.get(h.uid); return o?.kind === 'solid' && o.sides.some((s) => !/^(tools[\\/]|effects[\\/])/i.test(s.material)); }) ?? null; }
  /** What stands in the gap under the pointer. */
  shown(p: Pointer): Ghost | null {
    const s = this.spot(p); if (!s) return null; const k = [this.o.kind, this.o.rows, s.wide].join(); if (k !== this.key0) { this.ghost?.drop(); this.ghost = new Ghost(Doc.load(writeVMF(barrier(this.o.kind, s.wide, this.o.rows))), this.ed.lib, null); this.key0 = k; } this.ghost!.at = s.at; return this.ghost;
  }
  up(p: Pointer) { const s = this.spot(p); if (!s) return this.ed.say('There is nothing across from here.', true); putBarrier(this.ed, this.o.kind, this.o.rows, s); if (!p.shift && !this.ed.prefs.place.keep) this.ed.setTool('select'); }
  turn() { this.ed.set('barrier', { ...this.o, flat: !this.o.flat }); this.ed.redraw(); }
  key(e: KeyboardEvent) { if (e.key === 'Escape') { this.ed.setTool('select'); return true; } if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.shiftKey && !e.altKey) { this.turn(); return true; } return false; }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const p = this.ed.hover; if (!p || p.vp !== v) return; const s = this.spot(p); if (!s) { if (p.vp.flat || this.wall(p)) label(c, 'Nothing across from here', p.x + 16, p.y + 18, 'left'); return; }
    boxLines(c, v, { min: [0, -1, 0], max: [s.wide, 1, this.o.rows * ROW] }, ACCENT, s.at); label(c, `${Math.round(s.wide * 100) / 100} wide`, p.x + 16, p.y + 18, 'left');
  }
}
