import { type Start, tell, type Tell } from '../core/start';
import { dist, lerp, type Vec3 } from '../core/math';
import { EXPOSURE, type Exposure } from './film';

const KEYS: Record<string, keyof Exposure> = { setautoexposuremin: 'min', setautoexposuremax: 'max', setbloomscale: 'bloom', settonemaprate: 'rate', settonemapscale: 'fixed' };
/** Portal 2 does not know these. */
const LATER: Record<string, keyof Exposure> = { settonemappercentbrightpixels: 'bright', settonemappercenttarget: 'target', settonemapminavglum: 'average' };

/** What the map tells the player's eyes, from the moment it starts and as the camera moves through its triggers. */
export class Tone {
  private start: Start | null = null; private told: Map<string, number>[] = []; private in = new Set<number>(); private at: Vec3 | null = null; private now: Exposure = EXPOSURE;
  /** The triggers gone through, oldest first, so that an edit does not take the player back to the start. */ private past: { uid: number; into: boolean }[] = [];
  /** `inside` says whether a player whose eyes are at a point touches a trigger. */
  look(start: Start, eye: Vec3, inside: (uid: number, eye: Vec3) => boolean, newer: boolean): Exposure {
    const fresh = start !== this.start, steps: Vec3[] = [];
    if (fresh) {
      this.start = start; this.told = start.eyes.map((e) => new Map(e.told));
      for (const p of this.past) { const r = start.rooms.find((x) => x.uid === p.uid); if (r) this.say(p.into ? r.into : r.out); }
    }
    if (!start.eyes.length) { this.at = eye; return this.now = EXPOSURE; }
    if (!fresh && this.at && dist(this.at, eye) < 0.01) return this.now;
    // Fast flight still goes through thin triggers. A jump to another place does not.
    if (start.rooms.length) { const d = this.at ? dist(this.at, eye) : 0; if (this.at && d < 768) for (let k = 1, n = Math.ceil(d / 24); k < n; k++) steps.push(lerp(this.at, eye, k / n)); steps.push(eye); }
    this.at = [...eye];
    for (const p of steps) for (const r of start.rooms) {
      const is = inside(r.uid, p), was = this.in.has(r.uid); if (is === was) continue;
      if (is) this.in.add(r.uid); else this.in.delete(r.uid);
      const l = is ? r.into : r.out; if (l.length) { this.say(l); this.past = [...this.past.filter((x) => x.uid !== r.uid || x.into !== is), { uid: r.uid, into: is }]; }
    }
    const room = start.rooms.find((r) => r.eye !== null && this.in.has(r.uid)), main = start.eyes.findIndex((e) => e.main), e = { ...EXPOSURE };
    for (const [n, v] of this.told[room?.eye ?? Math.max(0, main)]) { const k = KEYS[n] ?? (newer ? LATER[n] : undefined); if (k) e[k] = v; }
    // One means that the eyes adjust by themselves.
    if (e.fixed === 1) e.fixed = null;
    return this.now = e;
  }
  reset() { this.start = null; this.in.clear(); this.past = []; this.at = null; }
  private say(l: Tell[]) { for (const t of l) tell(this.told[t.eye], t.input, t.param); }
}
