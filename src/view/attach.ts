import { anglesOf, originOf, transformObj } from '../core/doc';
import { freeName } from '../core/io';
import { anglesToMat, applyPoint, boxCenter, compose, dist, type Mat, matToAngles, sub, translation, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, keyOf, withKey } from '../core/model';
import type { Editor, Pointer } from './editor';
import type { Viewport } from './viewport';

/** What an entity is attached to: a name, and a point on that thing's model if one is given after a comma. */
export const splitParent = (v: string | undefined): { name: string; point: string } => { const [name, ...rest] = (v ?? '').split(','); return { name: name.trim(), point: rest.join(',').trim() }; };
/** Turning a rigid move around. */
export function undoOf(m: Mat): Mat { const r: Mat = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0], t = applyPoint(r, [m[3], m[7], m[11]]); r[3] = -t[0]; r[7] = -t[1]; r[11] = -t[2]; return r; }
/** The same place without any stretch. */
export function rigid(m: Mat): Mat { const r = [...m] as Mat; for (let c = 0; c < 3; c++) { const l = Math.hypot(m[c], m[4 + c], m[8 + c]) || 1; for (let k = 0; k < 3; k++) r[k * 4 + c] /= l; } return r; }
export const placeOf = (e: Entity): Mat => compose(translation(originOf(e)), anglesToMat(anglesOf(e)));

/** Attaches entities to others by clicking them, or a point on their model. */
export class Attach {
  /** The model whose points are on show, and the point under the pointer. */
  private on: Entity | null = null; private hot: string | null = null;
  constructor(private ed: Editor) {}
  get active() { return !!this.ed.picking && this.ed.picking === this.mine; }
  private mine: ((e: Entity) => void) | null = null;
  parentOf(e: Entity): Entity | null { const { name } = splitParent(keyOf(e, 'parentname')); return name ? this.ed.doc.named(name)[0] ?? null : null; }

  start(es: Entity[]) {
    const ed = this.ed; if (this.active) { this.stop(); return; }
    const from = es.map((e) => e.uid), p = es.map((e) => this.parentOf(e)).find(Boolean) ?? null; this.hot = null; this.on = p && ed.scene.points(p).length ? p : null; ed.aim = null;
    ed.picking = this.mine = (t) => { const point = t === this.on || t.uid === this.on?.uid ? this.hot : null; this.set(from, t, point ?? undefined); }; ed.redraw(); ed.notify();
  }
  stop() { this.ed.picking = this.ed.aim = null; this.mine = null; this.on = null; this.hot = null; this.ed.redraw(); this.ed.notify(); }

  /** The thing a click here would use. A point wins over whatever is behind it, and points stay on show until another model is under the pointer. */
  aim(p: Pointer): Entity | null {
    const ed = this.ed, d = ed.doc, near = this.on ? this.near(p) : null; if (near) { this.hot = near; return this.on; }
    this.hot = null; const t = ed.entityAt(p);
    // A model with points is often covered by what is already attached to it, so one behind counts too.
    const seen = t && ed.scene.points(t).length ? t : p.vp.flat ? null : ed.pickAll(p).map((h) => d.objects.get(h.uid)).find((o): o is Entity => o?.kind === 'entity' && !d.selection.has(o.uid) && ed.scene.points(o).length > 0);
    if (seen && seen.uid !== this.on?.uid) { this.on = seen; this.hot = this.near(p); if (this.hot) return seen; } return t;
  }
  private near(p: Pointer): string | null {
    let best: string | null = null, least = 11; for (const q of this.ed.scene.points(this.on!)) { const s = p.vp.project([q.m[3], q.m[7], q.m[11]]); if (!s) continue; const d = Math.hypot(s[0] - p.x, s[1] - p.y); if (d < least) { least = d; best = q.name; } } return best;
  }

  /** Attaches entities, or lets them go when there is no parent. They stay where they are, and the game keeps that distance. */
  set(uids: number[], to: Entity | null, point?: string) {
    const ed = this.ed, d = ed.doc, list = uids.map((u) => d.objects.get(u)).filter((o): o is Entity => o?.kind === 'entity' && o.uid !== to?.uid); if (!list.length) return;
    for (let q: Entity | null = to, n = 0; q && n < 64; q = this.parentOf(q), n++) if (list.some((e) => e.uid === q!.uid)) { ed.say(`${keyOf(to!, 'targetname') || classOf(to!)} is already attached to this.`, true); return; }
    const name = to ? keyOf(to, 'targetname') || freeName(d, to) : '';
    d.edit(to ? 'Attach' : 'Detach', (t) => {
      if (to && !keyOf(to, 'targetname')) t.set(withKey(t.get(to.uid) as Entity, 'targetname', name));
      for (const was of list) {
        t.set(withKey(t.get(was.uid) as Entity, 'parentname', to ? point ? `${name},${point}` : name : undefined));
      }
    });
    if (!to) { ed.say('Detached.'); return; }
    ed.say(point ? `Attached to ${point} on ${name}.` : `Attached to ${name}.`, false, point && list.some((e) => this.off(d.objects.get(e.uid) as Entity) > 0.01) ? { name: 'Move to point', run: () => this.moveTo(uids) } : undefined);
  }
  /** Moves entities right onto the points they are attached to. Models and other single things turn the way the point does. */
  moveTo(uids: number[]) {
    const ed = this.ed, d = ed.doc; d.edit('Move to point', (t) => {
      for (const u of uids) {
        const e = d.objects.get(u); if (e?.kind !== 'entity') continue; const at = this.point(e); if (!at) continue; const p = [at[3], at[7], at[11]].map((x) => Math.round(x * 1000) / 1000 + 0) as Vec3, kids = d.childrenOf(u);
        if (!kids.length) { t.set(withKey(withKey(t.get(u) as Entity, 'origin', vecStr(p)), 'angles', vecStr(matToAngles(at).map((x) => (Math.round(x * 100) / 100) % 360) as Vec3))); continue; }
        const from = keyOf(e, 'origin') === undefined ? boxCenter(ed.bounds([u])) : originOf(e), move = translation(sub(p, from)); for (const s of kids) t.set(transformObj(s, move, { lock: true, scaleLock: true })); t.set(withKey(t.get(u) as Entity, 'origin', vecStr(p)));
      }
    });
  }
  /** Where the point an entity is attached to is when the map starts. */
  private point(e: Entity): Mat | null { const { point } = splitParent(keyOf(e, 'parentname')), p = point ? this.parentOf(e) : null; return (p && this.ed.scene.points(p, true).find((x) => x.name.toLowerCase() === point.toLowerCase())?.m) ?? null; }

  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (!this.active || !this.on) return; const taken: [number, number][] = [], l = this.ed.scene.points(this.on).map((q) => ({ name: q.name, s: v.project([q.m[3], q.m[7], q.m[11]]) })).filter((x) => x.s).sort((a, b) => Number(b.name === this.hot) - Number(a.name === this.hot));
    for (const { name, s } of [...l].reverse()) { const on = name === this.hot; c.beginPath(); c.arc(s![0], s![1], on ? 7 : 5, 0, 7); c.fillStyle = on ? '#ff6a3d' : '#fff'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#1d1e22'; c.stroke(); }
    // Names that would run into each other are left out until pointed at.
    c.font = '12px "Segoe UI", sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
    for (const { name, s } of l) { const w = c.measureText(name).width; if (name !== this.hot && taken.some(([x, y]) => Math.abs(y - s![1]) < 16 && Math.abs(x - s![0]) < w + 24)) continue; taken.push(s!); c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.8)'; c.fillStyle = '#fff'; c.strokeText(name, s![0] + 12, s![1]); c.fillText(name, s![0] + 12, s![1]); }
  }
  /** How far the entity is from the point it is attached to. */
  off(e: Entity): number { const at = this.point(e); return at ? dist([at[3], at[7], at[11]], keyOf(e, 'origin') === undefined ? boxCenter(this.ed.bounds([e.uid])) : originOf(e)) : 0; }
}
