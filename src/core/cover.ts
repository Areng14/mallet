import { cross, dot, len, norm, sub, type Vec3 } from './math';
import { type Entity, type Obj, type Solid } from './model';
import { isOverlay, piecesOf, readOverlay } from './overlay';
import { clipPoly, type Geo, geoOf } from './solid';

const NODRAW = /^tools[\\/]toolsnodraw/i, TOOL = /^tools[\\/]/i, NEAR = 1.01;
const area = (p: Vec3[]) => { let t = 0; for (let i = 2; i < p.length; i++) t += len(cross(sub(p[i - 1], p[0]), sub(p[i], p[0]))) / 2; return t; };
/** How much of a face another polygon lies on. */
function shared(face: Vec3[], n: Vec3, other: Vec3[]): number {
  let p = other;
  for (let i = 0; i < face.length && p.length; i++) { const a = face[i], e = cross(sub(face[(i + 1) % face.length], a), n); if (len(e) < 1e-6) continue; const k = norm(e); p = clipPoly(p, { n: k, d: dot(k, a) }); }
  return p.length > 2 ? area(p) : 0;
}
interface Slot { uid: number; i: number; g: Geo }

/**
 * Knows which nodraw faces have a texture sitting on them. The game never draws nodraw,
 * so drawing it there would only flicker through the surface that is really seen.
 */
export class Covers {
  private solids = new Map<number, Solid>(); private overlays = new Map<number, Entity>();
  /** Faces by the plane they lie on, textured ones and nodraw ones apart. */
  private tex = new Map<string, Slot[]>(); private bare = new Map<string, Slot[]>();
  private bySide = new Map<number, Slot>(); private laid = new Map<number, Set<number>>();
  /** Answers so far, by brush. */
  private known = new Map<number, Map<number, 'hide' | 'sink'> | null>();

  clear() { for (const m of [this.solids, this.overlays, this.tex, this.bare, this.bySide, this.laid, this.known]) m.clear(); }
  private keys(s: Solid, i: number) { const { n, d } = geoOf(s).planes[i]; return { base: n.map((x) => Math.round(x * 50) + 0).join(), d: Math.floor(d) }; }
  private near(m: Map<string, Slot[]>, s: Solid, i: number) { const { base, d } = this.keys(s, i), out: Slot[] = []; for (let k = -2; k <= 2; k++) { const l = m.get(base + ',' + (d + k)); if (l) out.push(...l); } return out; }
  /** Takes note of an object, or of its going away. Answers with the brushes whose nodraw may look different now. */
  set(uid: number, o: Obj | undefined, out: Set<number>) {
    const was = this.solids.get(uid), lay = this.overlays.get(uid);
    if (was) { this.stir(was, out); this.drop(was); }
    if (lay) { this.lay(lay, false, out); this.overlays.delete(uid); }
    if (o?.kind === 'solid' && geoOf(o).valid) { this.solids.set(uid, o); this.add(o); this.stir(o, out); } else if (o && isOverlay(o)) { this.overlays.set(uid, o); this.lay(o, true, out); }
    this.known.delete(uid); for (const u of out) this.known.delete(u);
  }
  private stir(s: Solid, out: Set<number>) { if (this.bare.size) s.sides.forEach((x, i) => { if (!TOOL.test(x.material)) for (const t of this.near(this.bare, s, i)) if (t.uid !== s.uid) out.add(t.uid); }); }
  private each(s: Solid, f: (m: Map<string, Slot[]>, key: string, i: number) => void) { s.sides.forEach((x, i) => { const bare = NODRAW.test(x.material); if (!bare && TOOL.test(x.material)) return; const { base, d } = this.keys(s, i); f(bare ? this.bare : this.tex, base + ',' + d, i); }); }
  private add(s: Solid) { this.each(s, (m, k, i) => { const l = m.get(k), t = { uid: s.uid, i, g: geoOf(s) }; if (l) l.push(t); else m.set(k, [t]); if (m === this.bare) this.bySide.set(s.sides[i].id, t); }); }
  private drop(s: Solid) {
    this.each(s, (m, k, i) => { const l = m.get(k)?.filter((t) => t.uid !== s.uid); if (l?.length) m.set(k, l); else m.delete(k); if (this.bySide.get(s.sides[i].id)?.uid === s.uid) this.bySide.delete(s.sides[i].id); });
    this.solids.delete(s.uid);
  }
  private lay(e: Entity, on: boolean, out: Set<number>) {
    for (const id of readOverlay(e)?.sides ?? []) {
      const l = this.laid.get(id); if (on) { if (l) l.add(e.uid); else this.laid.set(id, new Set([e.uid])); } else { l?.delete(e.uid); if (!l?.size) this.laid.delete(id); }
      const t = this.bySide.get(id); if (t) out.add(t.uid);
    }
  }
  /** What to do with each side of a brush: 'hide' where a texture covers most of it, 'sink' where one covers only a part. */
  of(s: Solid): Map<number, 'hide' | 'sink'> | null {
    const own = this.solids.get(s.uid) === s; let r = own ? this.known.get(s.uid) : undefined;
    if (r === undefined) { r = this.ask(s); if (own) this.known.set(s.uid, r); }
    return r;
  }
  private ask(s: Solid): Map<number, 'hide' | 'sink'> | null {
    let r: Map<number, 'hide' | 'sink'> | null = null;
    s.sides.forEach((x, i) => {
      if (x.disp || !NODRAW.test(x.material)) return;
      const g = geoOf(s), f = g.faces[i], { n, d } = g.planes[i], all = area(f); if (!(all > 0)) return;
      let over = 0;
      const a = g.box, { base, d: at } = this.keys(s, i);
      look: for (let k = -2; k <= 2; k++) for (const t of this.tex.get(base + ',' + (at + k)) ?? []) {
        const b = t.g.box;
        if (b.min[0] > a.max[0] + NEAR || b.max[0] < a.min[0] - NEAR || b.min[1] > a.max[1] + NEAR || b.max[1] < a.min[1] - NEAR || b.min[2] > a.max[2] + NEAR || b.max[2] < a.min[2] - NEAR) continue;
        const o = this.solids.get(t.uid)!, h = t.g, p = h.planes[t.i];
        if (t.uid === s.uid || o.sides[t.i].disp || dot(p.n, n) < 0.9999 || Math.abs(p.d - d) > NEAR) continue;
        over += shared(f, n, h.faces[t.i]); if (over >= all / 2) break look;
      }
      if (over < all / 2) for (const u of this.laid.get(x.id) ?? []) { const w = readOverlay(this.overlays.get(u)!); if (w) for (const p of piecesOf(w, (id) => (id === x.id ? { solid: s, i } : undefined))) over += shared(f, n, p.pts); }
      if (over > all * 0.001) (r ??= new Map()).set(i, over >= all / 2 ? 'hide' : 'sink');
    });
    return r;
  }
}
