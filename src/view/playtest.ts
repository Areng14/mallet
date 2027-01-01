import type { PlayEvent } from '../api';
import { newEntity } from '../core/doc';
import { add, mul, type Vec3, vecStr } from '../core/math';
import type { Entity } from '../core/model';
import type { Editor } from './editor';
import { MARK } from './notes';

const SHOT = 'mallet_shot', VIEW = 'mallet_view', REACH = 1024;
const part = (e: Entity, k: string) => e.ed.extra.find((x) => x.key === k)?.value;
/** The picture of a note that was left in the game. */
export const shotOf = (e: Entity) => part(e, SHOT);
/** Where the player stood and looked when they left it. */
export const viewOf = (e: Entity): { eye: Vec3; pitch: number; yaw: number } | null => { const n = part(e, VIEW)?.split(' ').map(Number); return n?.length === 5 && n.every(Number.isFinite) ? { eye: [n[0], n[1], n[2]], pitch: n[3], yaw: n[4] } : null; };
const low = (s: string) => s.replace(/\//g, '\\').toLowerCase();

/** What came back from playing a map in the game: notes, and the path that was walked. */
export class Playtest {
  /** The map that is being played. */ map: string | null = null;
  private walks = new Map<string, { lines: Vec3[][]; on: boolean }>(); private notes: number[] = []; private due = 0;
  constructor(private ed: Editor) {}
  private get here() { return this.ed.path ? this.walks.get(low(this.ed.path)) : undefined; }
  get shown() { return !!this.here?.on; }
  /** Draws the path of the map in front. */
  draw() { const w = this.here; this.ed.scene.setWalk(w?.on ? w.lines : null); this.ed.redraw(); }
  async toggle() {
    const ed = this.ed, p = ed.path; if (!p) return; let w = this.here;
    if (!w) { const lines = await window.api.walkOf(p) as Vec3[][]; if (!lines.length) { ed.say('This map has no walked path yet. Play it with Playtest first.'); return; } w = { lines, on: false }; this.walks.set(low(p), w); }
    w.on = !w.on; this.draw(); ed.notify();
  }
  listen() { return window.api.onPlaytest((e) => this.take(e)); }
  private take(e: PlayEvent) {
    const ed = this.ed;
    if (e.type === 'ready') { this.map = e.map; this.notes = []; this.walks.set(low(e.map), { lines: [], on: true }); this.draw(); ed.say('The map is running. Press F8 in the game to leave a note.'); }
    else if (e.type === 'step') {
      const w = this.walks.get(low(e.map)); if (!w) return; if (e.cut || !w.lines.length) w.lines.push([]); w.lines[w.lines.length - 1].push(e.at as Vec3);
      // The game needs the graphics card more than this does.
      if (!this.due) this.due = window.setTimeout(() => { this.due = 0; this.draw(); }, 1000);
    } else if (e.type === 'mark') {
      const doc = ed.openDoc(e.map); if (!doc) return; const [p, y] = [e.pitch, e.yaw].map((x) => x * Math.PI / 180), eye = e.at as Vec3, way: Vec3 = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
      // On the wall that was looked at, or else at the player.
      const hit = doc === ed.doc ? ed.scene.walls().sweep(eye, add(eye, mul(way, REACH))) : null, at = (hit ? add(hit.p, mul(way, -8)) : eye).map(Math.round) as Vec3;
      const n = newEntity([['classname', 'info_null'], ['origin', vecStr(at)]]), extra = [{ key: MARK, value: '1' }, { key: VIEW, value: [...eye, e.pitch, e.yaw].map((x) => Math.round(x * 10) / 10).join(' ') }, ...(e.picture ? [{ key: SHOT, value: e.picture }] : [])];
      doc.edit('Add note from the game', (t) => { this.notes.push(t.add({ ...n, ed: { ...n.ed, extra: [...n.ed.extra, ...extra] } }).uid); });
    } else {
      this.map = null; const ids = this.notes, doc = ed.openDoc(e.map); this.draw(); ed.notify();
      if (e.error) ed.say(e.error, true); else if (ids.length && doc) ed.say(ids.length === 1 ? 'You left 1 note.' : `You left ${ids.length} notes.`, false, { name: ids.length === 1 ? 'Show note' : 'Show notes', run: () => { if (doc === ed.doc) ed.goTo(ids); } });
    }
  }
  /** Puts the camera where a note was left. */
  look(e: Entity) { const v = viewOf(e); if (!v) return; for (const x of this.ed.views) if (!x.flat) { x.eye = [...v.eye]; x.yaw = (v.yaw + 360) % 360; x.pitch = Math.max(-89, Math.min(89, v.pitch)); } this.ed.project.leave(); this.ed.redraw(); }
}
