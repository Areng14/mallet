import * as THREE from 'three';
import { type Flight, flights, HALF, launches, type Limit, limits } from '../core/launch';
import { applyPoint, type Box, boxCorners, emptyBox, growBox, type Vec3 } from '../core/math';
import { type Entity, keyOf } from '../core/model';
import type { Editor } from './editor';
import { label } from './tools';
import { LAYER_3D, LAYER_EDIT, LAYER_GAME } from './scene';
import type { Viewport } from './viewport';

const BODY = { player: 'models/editor/playerstart.mdl', prop: 'models/props/metal_box.mdl' } as const, COLOR = { player: '#ff8a3d', prop: '#4db4ff' } as const, WAY = { 1: '#c98bff', 2: '#4fd68a' } as const, NAME = { player: 'Player', prop: 'Prop' } as const;
/** Where a selected catapult or push trigger throws things. While it plays, one of each flies along its path, with its speed and where it lands. */
export class Launches {
  readonly group = new THREE.Group(); private key = ''; private list: Flight[] = []; private bodies: { g: THREE.Group; f: Flight }[] = []; private waiting = false;
  /** The triggers that play, until they are stopped or nothing of theirs is selected. */
  private going = new Set<number>(); private live = new Set<Flight>(); private since = 0;
  playing(l: Entity[]) { return l.some((e) => this.going.has(e.uid)); }
  play(l: Entity[], on: boolean) { if (on) this.since = performance.now() / 1000; for (const e of l) if (on) this.going.add(e.uid); else this.going.delete(e.uid); this.key = ''; }
  private get clock() { return performance.now() / 1000 - this.since; }
  constructor(private ed: Editor) {}
  get moving() { return this.bodies.length > 0; }
  /** The selected triggers, and those that aim at something selected. */
  picked(): Entity[] {
    const d = this.ed.doc, sel = d.selection; if (!sel.size || sel.size > 200) return [];
    const names = new Set(d.selectedEntities().map((e) => keyOf(e, 'targetname')?.toLowerCase()).filter(Boolean)), out: Entity[] = [];
    for (const e of d.entities()) if (launches(e) && this.ed.isVisible(e.uid) && (sel.has(e.uid) || names.has(keyOf(e, 'launchtarget')?.toLowerCase()))) { out.push(e); if (out.length === 12) break; } return out;
  }
  /** The speeds that the picked catapults let in, for those that check. */
  private needs: { box: Box; l: Limit[] }[] = [];
  /** Where a trigger and its target are now, also while they are dragged. */
  private place(was: Entity) {
    const s = this.ed.scene, drag = s.dragging, e = (this.ed.doc.shown(was.uid) as Entity | undefined) ?? was, held = drag && s.moving.has(e.uid), kids = this.ed.doc.kids.get(e.uid), b0 = this.ed.bounds([e.uid]), box = held || (drag && [...kids ?? []].some((u) => s.moving.has(u))) ? emptyBox() : b0; if (box !== b0) for (const c of boxCorners(b0)) growBox(box, applyPoint(drag!, c));
    const n = keyOf(e, 'launchtarget'), t = n ? this.ed.doc.named(n)[0] : undefined, o = t && keyOf((this.ed.doc.shown(t.uid) as Entity | undefined) ?? t, 'origin')?.trim().split(/\s+/).map(Number) as Vec3 | undefined;
    return { e, box, to: o && o.length === 3 && o.every(Number.isFinite) ? drag && s.moving.has(t!.uid) ? applyPoint(drag, o) : o : null };
  }
  /** How fast things must go for this catapult to throw them, and how fast it throws them. */
  limits(was: Entity): (Limit & { out: number; lands: number | null })[] {
    const { e, box, to } = this.place(was), w = this.ed.scene.walls(), f = flights(e, box, to, w);
    return limits(e, box, to, w).map((l) => { const x = f.find((q) => q.who === l.who)!; return { ...l, out: x.speeds[0], lands: x.lands ? x.speeds[Math.max(0, x.speeds.length - 2)] : null }; });
  }
  update(on: boolean) {
    const s = this.ed.scene, drag = s.dragging, key = on ? `${s.shape}|${this.ed.doc.version}|${s.seen}|${drag?.join() ?? ''}|${[...this.ed.doc.selection].slice(0, 201).join()}|${this.waiting ? this.ed.lib.work.done : ''}` : ''; if (key === this.key) return; this.key = key; this.waiting = false;
    for (const b of this.bodies) b.g.removeFromParent(); this.bodies = []; this.list = []; this.needs = []; this.live.clear(); if (this.group.parent !== s.root) s.root.add(this.group); if (!on) { this.going.clear(); return; }
    const picked = this.picked(); for (const u of this.going) if (!picked.some((e) => e.uid === u)) this.going.delete(u);
    for (const was of picked) { const go = this.going.has(was.uid); const { e, box, to } = this.place(was); if (go && Number(keyOf(e, 'usethresholdcheck')) === 1) this.needs.push({ box, l: limits(e, box, to, s.walls()) }); const l = flights(e, box, to, s.walls()); this.list.push(...l); if (go) for (const f of l) this.live.add(f); }
    for (const f of this.live) {
      const m = this.ed.lib.model(BODY[f.who]); if (m === undefined) this.waiting = true; if (!m || f.other || f.path.length < 3) continue; const g = new THREE.Group(), names = m.matNames(0); for (const x of m.geos) { const mesh = new THREE.Mesh(x.geo, this.ed.lib.material(names[x.material] ?? '').model); mesh.layers.set(LAYER_3D); mesh.layers.enable(LAYER_GAME); mesh.layers.enable(LAYER_EDIT); mesh.userData.noCast = true; mesh.frustumCulled = false; g.add(mesh); } this.group.add(g); this.bodies.push({ g, f });
    }
    this.carry();
  }
  /** Moves the flying bodies to where they are now, with a short rest at the end. */
  carry(now = this.clock) { for (const { g, f } of this.bodies) { const l = (f.path.length - 1) / 60, t = Math.min(now % (l + 0.8), l) * 60, i = Math.min(f.path.length - 2, Math.floor(t)), k = t - i, a = f.path[i], b = f.path[i + 1]; g.position.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k - (f.who === 'player' ? HALF.player[2] : 0)); g.updateMatrixWorld(true); } }
  /** Where a body is on its path now, and how fast it goes. */
  private speedAt(f: Flight, now = this.clock) { const l = (f.path.length - 1) / 60, i = Math.min(f.path.length - (f.lands ? 2 : 1), Math.floor(Math.min(now % (l + 0.8), l) * 60)); return f.speeds[Math.max(0, i)]; }
  /** Whether a trigger's path is shown to its target, which says all that its direction and a line to the target would. */
  aimed(e: Entity) { const n = keyOf(e, 'launchtarget'); return !!n && this.list.length > 0 && launches(e) && this.ed.doc.named(n).length > 0; }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    // Labels that would cover each other move apart.
    const used: [number, number, number][] = [], put = (text: string, x: number, y: number, step: number) => { c.font = '12px "Segoe UI", sans-serif'; const w = c.measureText(text).width / 2 + 4; for (let i = 0; i < 8 && used.some(([a, b, r]) => Math.abs(a - x) < r + w && Math.abs(b - y) < 16); i++) y += step; used.push([x, y, w]); label(c, text, x, y); };
    if (!this.list.length) return; c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
    for (const f of this.list) {
      const line = (l: [Vec3, Vec3][], dash: number[], w: number, color: string) => { const p = new Path2D(); for (const [a, b] of l) { const s = v.projectLine(a, b); if (s) { p.moveTo(s[0], s[1]); p.lineTo(s[2], s[3]); } } c.setLineDash(dash); c.globalAlpha = 1; for (const [k, x] of [['rgba(0,0,0,.5)', w + 2], [color, w]] as const) { c.strokeStyle = k; c.lineWidth = x; c.stroke(p); } };
      const path: [Vec3, Vec3][] = []; for (let i = 3; i < f.path.length + 2; i += 3) { const a = f.path[i - 3], b = f.path[Math.min(i, f.path.length - 1)]; path.push([a, b]); }
      // The two exact solutions have a color each. There, the prop's line is the dashed one.
      line(path, f.way && f.who === 'prop' ? [8, 6] : [], 2, f.way ? WAY[f.way] : COLOR[f.who]); const end = f.path[f.path.length - 1], h = HALF[f.who]; if (!f.lands || !this.live.has(f)) continue;
      const q = [0, 1, 2, 3, 4, 5, 6, 7].map((i): Vec3 => [end[0] + (i & 1 ? h[0] : -h[0]), end[1] + (i & 2 ? h[1] : -h[1]), end[2] + (i & 4 ? h[2] : -h[2])]); line([[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]].map(([a, b]) => [q[a], q[b]]), [], 1.25, COLOR[f.who]);
    }
    // How fast things must come in, under each catapult that checks.
    for (const { box, l } of this.needs) { const s = v.project([(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.min[2]]); if (s && s[0] > 0 && s[1] > 0 && s[0] < v.w && s[1] < v.h) for (const x of l) put(`${NAME[x.who]} needs ${Math.round(x.min)} to ${Math.round(x.max)}`, s[0], s[1] + 40, 16); }
    // The speed of what is flying, next to it.
    c.globalAlpha = 1; c.setLineDash([]);
    for (const { g, f } of this.bodies) { const h = HALF[f.who][2] * (f.who === 'player' ? 1 : 0.5), s = v.project([g.position.x, g.position.y, g.position.z + h]); if (s && s[0] > 0 && s[1] > 0 && s[0] < v.w && s[1] < v.h) put(`${Math.round(this.speedAt(f))}`, s[0] + 32, s[1], 16); }
    c.restore();
  }
}
