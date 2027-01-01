import { boundsOf, copyText, pasteInto, transformObj, Doc } from '../core/doc';
import type { Mat, Vec3 } from '../core/math';
import { add, applyPoint, boxCenter, boxCorners, compose, dist, emptyBox, growBox, mul, rotation, sub, tilted, translation } from '../core/math';
import { freshNames } from '../core/prefab';
import { cutSeat, seatAt, seatOf } from '../core/seat';
import { geoOf, raySolid } from '../core/solid';
import { isStock } from '../core/stock';
import type { MapData } from '../core/vmf';
import { blankMeta, readVMF, writeVMF } from '../core/vmf';
import type { Editor, Pointer } from './editor';
import { Ghost, pictureOf } from './ghost';
import type { Tool } from './tools';
import { ACCENT, boxLines, label } from './tools';
import type { Viewport } from './viewport';
import { rayPlane } from './viewport';

const shortName = (n: string) => (isStock(n) ? n.slice(n.indexOf('/') + 1) : n);
/** Puts a piece into the map as one group, so it moves as one, and selects it. */
export function putPiece(ed: Editor, title: string, piece: MapData, m: Mat, edit: (title: string, f: Parameters<Doc['edit']>[1]) => void = (n, f) => { ed.doc.edit(n, f); }): number[] {
  const d = ed.doc, data = freshNames(piece, d); let uids: number[] = [];
  edit(title, (t) => {
    uids = pasteInto(t, data, (o) => transformObj(o, m, { lock: true, scaleLock: true }));
    if (uids.length > 1 && !uids.some((u) => t.get(u)?.ed.group)) { const id = d.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; for (const u of uids) { const o = t.get(u)!; t.set({ ...o, ed: { ...o.ed, group: id } }); } }
    t.sel = new Set(uids);
  });
  return uids;
}

/** Puts a saved piece where the pointer is. */
export class PrefabTool implements Tool {
  id = 'prefab' as const; name = ''; turn = 0; ghost: Ghost | null = null; private data: MapData | null = null; private box = emptyBox(); private depth: Vec3 = [0, 0, 0];
  constructor(private ed: Editor) {}
  async use(name: string) {
    const text = await window.api.readPrefab(name), doc = Doc.load(text); this.ghost?.drop();
    this.name = name; this.data = readVMF(text); this.turn = 0; this.ghost = new Ghost(doc, this.ed.lib, null); this.ed.setTool('prefab'); this.ed.redraw(); this.ed.notify();
  }
  leave() { this.ghost?.drop(); this.ghost = null; this.data = null; }
  /** Where a piece of the game sits in the surface under the pointer, if it is one that belongs in a surface. */
  private seated(p: Pointer): Mat | null {
    const s = p.vp.flat || this.ed.prefs.place.lean ? null : seatOf(this.name), h = s && this.ed.pick(p); if (!s || !h || this.ed.doc.objects.get(h.uid)?.kind !== 'solid') return null;
    let floor: number | null = null;
    if (s.stand) { const o = add(h.point, h.normal), d: Vec3 = [0, 0, -1]; for (const x of this.ed.doc.objects.values()) if (x.kind === 'solid' && this.ed.isVisible(x.uid)) { const b = geoOf(x).box; if (o[0] < b.min[0] || o[0] > b.max[0] || o[1] < b.min[1] || o[1] > b.max[1]) continue; const q = raySolid(o, d, x); if (q && (floor === null || o[2] - q.t > floor)) floor = o[2] - q.t; } }
    return seatAt(s, h.point, h.normal, this.turn, (v) => this.ed.snapTo(v), floor);
  }
  /** Its lowest corner lands on the grid, resting on whatever is under the pointer. */
  spot(p: Pointer): Mat {
    const g = this.ghost!, r = rotation(2, this.turn), b0 = boundsOf(g.doc, g.doc.objects.keys(), g.scene.entBox), b = emptyBox(), s = (v: number) => this.ed.snapTo(v); for (const q of boxCorners(b0)) growBox(b, applyPoint(r, q)); this.box = b0; const fit = this.seated(p); if (fit) return fit;
    const c = boxCenter(b); let at: Vec3, ax = 2, up = 1;
    if (p.vp.flat) { at = p.vp.unproject(p.x, p.y, this.depth); ax = -1; }
    else { const h = this.ed.pick(p); if (h && this.ed.prefs.place.lean) { const c0 = boxCenter(b0); return compose(translation(h.point), compose(compose(tilted(h.normal), r), translation([-c0[0], -c0[1], -b0.min[2]]))); } if (h) { at = h.point; ax = [0, 1, 2].reduce((m, i) => (Math.abs(h.normal[i]) > Math.abs(h.normal[m]) + 1e-6 ? i : m), 0); up = Math.sign(h.normal[ax]); } else { const { o, d } = p.vp.ray(p.x, p.y), q = rayPlane(o, d, [0, 0, 1], 0); at = q && dist(q, o) < 8000 ? q : add(o, mul(d, 512)); } }
    // The game's own pieces are made around a middle that belongs on the grid, and parts of them stick out by odd amounts.
    const own = isStock(this.name), to = at.map((v, i) => (i === ax ? (own ? Math.round(v - (up > 0 ? b.min[i] : b.max[i])) : v - (up > 0 ? b.min[i] : b.max[i])) : own ? s(v - c[i]) : s(v - c[i] + b.min[i]) - b.min[i])) as Vec3; if (p.vp.flat) { const k = [0, 1, 2].find((i) => !p.vp.axes.includes(i))!; to[k] = this.depth[k]; }
    return compose(translation(to), r);
  }
  up(p: Pointer) {
    if (!this.data || !this.ghost) return; const m = this.spot(p); this.depth = [m[3], m[7], m[11]]; const s = this.ed.prefs.place.cut !== false && this.seated(p) ? seatOf(this.name) : null;
    putPiece(this.ed, 'Place ' + shortName(this.name), this.data, m, (n, f) => { this.ed.doc.edit(n, (t) => { if (s) cutSeat(t, s, m, (u) => this.ed.isVisible(u) && !this.ed.isLocked(u)); f(t); }); });
    if (!p.shift && !this.ed.prefs.place.keep) this.ed.setTool('select');
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape') { this.ed.setTool('select'); return true; }
    if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.shiftKey && !e.altKey) { this.turn = (this.turn + 90) % 360; this.ed.redraw(); this.ed.notify(); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) { const p = this.ed.hover; if (!p || p.vp !== v || !this.ghost) return; boxLines(c, v, this.box, ACCENT, this.spot(p)); label(c, shortName(this.name), p.x + 16, p.y + 18, 'left'); }
}

/** Keeps the selection for use in any map. It is stored around its own middle. */
export async function savePrefab(ed: Editor, name: string, fresh = false) {
  const data = readVMF(copyText(ed.doc, ed.doc.selection)), b = ed.bounds(ed.doc.selection), c = boxCenter(b).map((v) => ed.snapTo(v)) as Vec3, m = translation(sub([0, 0, 0], c));
  const text = writeVMF({ objects: data.objects.map((o) => transformObj(o, m, { lock: true, scaleLock: true })), meta: { ...blankMeta(), groups: data.meta.groups } });
  await window.api.savePrefab(name, text, null, fresh); await window.api.savePrefab(name, null, await pictureOf(ed.gl!, ed.lib, text)); window.dispatchEvent(new Event('prefabs'));
}
