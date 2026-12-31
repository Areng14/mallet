import { add, mul, type Vec3 } from '../core/math';
import { mixWall, type Skin, type Wall, wallAt } from '../core/mix';
import type { Solid } from '../core/model';
import type { Editor, Pointer } from './editor';
import { ACCENT, line } from './tools';
import type { Viewport } from './viewport';

const low = (m: string) => m.toLowerCase().replace(/\\/g, '/');
/** The Texture tool's Auto brush: covers the walls it is clicked on or dragged over with a mix of textures. */
export class AutoTexture {
  private at: { uid: number; side: number; version: number; wall: Wall | null } | null = null; private last: { ref: { uid: number; side: number }; step: unknown } | null = null; private seed = Math.floor(Math.random() * 1e9); private busy = new Map<string, Promise<number>>();
  constructor(private ed: Editor) {}
  get o() { return this.ed.prefs.mix; }
  leave() { this.at = null; this.done.clear(); }
  /** The walls this stroke has covered, so each is only done once. */
  private done = new Set<string>(); private painting = false;
  private name(w: Wall) { return [w.n, w.d, w.min, w.max].flat().map((x) => Math.round(x * 100)).join(); }
  private get solids() { return [...this.ed.doc.objects.values()].filter((o): o is Solid => o.kind === 'solid' && this.ed.isVisible(o.uid) && !this.ed.isLocked(o.uid)); }
  private wall(uid: number, side: number) { return wallAt(this.solids, { uid, side }, new Set(this.o.set.map(low))); }
  private aim(p: Pointer) {
    if (p.vp.flat) { this.at = null; return; } const h = this.ed.pickAll(p).find((x) => x.face !== undefined && !this.ed.isLocked(x.uid)), v = this.ed.doc.version;
    if (!h) this.at = null; else if (!this.at || this.at.uid !== h.uid || this.at.side !== h.face || this.at.version !== v) this.at = { uid: h.uid, side: h.face!, version: v, wall: this.wall(h.uid, h.face!) };
  }
  /** How much is going on in a picture: how far each dot is from the ones around it. */
  private look(m: string): Promise<number> {
    let p = this.busy.get(m);
    if (!p) this.busy.set(m, p = this.ed.lib.thumb(m).then(async (src) => {
      if (!src) return 1; const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(i, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data, at = (x: number, y: number) => { const k = (y * 32 + x) * 4; return d[k] * 0.3 + d[k + 1] * 0.59 + d[k + 2] * 0.11; }; let sum = 0; for (let y = 0; y < 31; y++) for (let x = 0; x < 31; x++) sum += Math.abs(at(x, y) - at(x + 1, y)) + Math.abs(at(x, y) - at(x, y + 1)); return 1 + sum / (31 * 31);
    }).catch(() => 1));
    return p;
  }
  private async skins(): Promise<Skin[]> {
    const k = this.ed.prefs.texScale || 0.25;
    return Promise.all(this.o.set.map(async (material) => { const m = this.ed.lib.material(material); await m.ready; return { material, w: m.width * k, h: m.height * k, px: [m.width, m.height] as [number, number], busy: await this.look(material) }; }));
  }
  private async paint(uid: number, side: number) {
    const doc = this.ed.doc, version = doc.version, skins = await this.skins(); if (this.ed.doc !== doc || doc.version !== version) return;
    const w = this.wall(uid, side); if (!w) { this.ed.say('Terrain can only have one texture.', true); return; }
    let more = 0; doc.edit('Auto texture', (t) => { more = mixWall(t, w, skins, this.seed++, this.o.cut); });
    this.last = { ref: { uid, side }, step: doc.undoSteps[doc.undoSteps.length - 1] }; this.at = null; this.ed.say(more ? `Cut into ${w.refs.length + more} brushes.` : 'Textured.'); this.ed.redraw(); this.ed.notify();
  }
  /** Whether the last wall can still get another mix. */
  get again() { const l = this.ed.doc.undoSteps; return !!this.last && l[l.length - 1] === this.last.step; }
  shuffle() { const l = this.last; if (!l || !this.again) return; this.ed.doc.undo(); void this.paint(l.ref.uid, l.ref.side); }
  down(p: Pointer) {
    if (p.vp.flat) { this.ed.say('Click a wall in the 3D view.', true); return; } if (this.o.set.length < 2) { this.ed.say('Choose at least two textures first.', true); return; }
    this.done.clear(); this.aim(p); this.stroke();
  }
  private stroke() {
    const a = this.at; if (!a || this.painting) return; if (a.wall) { const k = this.name(a.wall); if (this.done.has(k)) return; this.done.add(k); }
    this.painting = true; void this.paint(a.uid, a.side).finally(() => { this.painting = false; });
  }
  move(p: Pointer, held = false) { this.aim(p); if (held && this.done.size) this.stroke(); }
  up() { this.done.clear(); }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const w = this.at?.wall; if (!w || v.flat) return; const q = (a: number, b: number): Vec3 => add(add(mul(w.u, a), mul(w.v, b)), mul(w.n, w.d + 0.5)), k = [q(w.min[0], w.min[1]), q(w.max[0], w.min[1]), q(w.max[0], w.max[1]), q(w.min[0], w.max[1])];
    for (let i = 0; i < 4; i++) line(c, v, k[i], k[(i + 1) % 4], ACCENT, 2);
  }
}
