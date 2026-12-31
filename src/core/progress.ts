import type { OwnStep, Slot } from './expert';

/** The settings that decide which steps a compile has and how long they take. */
export interface ProgressJob { vis: string; light: string; look?: string; hdr: boolean; onlyEnts: boolean; pack?: boolean; mrad?: boolean; mvis?: boolean; addons?: boolean; own?: OwnStep[] }
/** Seconds each step took, by step and settings. */
export type Times = Record<string, number>;
interface Step { name: string; key: string; usual: number }

const VIS = 'Working out visibility', LIGHT = 'Lighting', CUBES = 'Drawing reflections', ADDONS = 'Running HammerAddons', BUILD = 'Building geometry';
/** The steps a compile will go through, in order, with how long they take on a typical map. */
function stepsOf(j: ProgressJob): Step[] {
  const s = (name: string, usual: number, how = ''): Step => ({ name, usual, key: how ? `${name} ${how}` : name }), out: Step[] = [], how = `${j.light}${j.look === 'valve' && j.light !== 'fast' ? ' valve' : ''} ${j.hdr} ${j.mrad !== false}`, own = (at: Slot) => out.push(...(j.own ?? []).filter((x) => x.on && x.at === at).map((x) => s(`Running ${x.name}`, 3)));
  if (!j.onlyEnts) out.push(s('Looking for changes', 1), s('Preparing the map', 2));
  own('start'); out.push(s(BUILD, j.onlyEnts ? 2 : 5, j.onlyEnts ? 'entities' : '')); own('geo');
  if (j.addons !== false) out.push(s(ADDONS, 3)); own('addons');
  if (!j.onlyEnts && j.vis !== 'off') out.push(s(VIS, j.vis === 'fast' ? 2 : 6, `${j.vis} ${j.mvis !== false}`)); own('vis');
  if (!j.onlyEnts && j.light !== 'off') { out.push(s(LIGHT, { fast: 6, full: 15 }[j.light] ?? 50, how)); if (j.hdr) out.push(s(CUBES, 4, how)); } own('light');
  if (j.pack ?? (j.light === 'full' || j.light === 'best')) out.push(s('Packing custom files', 2)); own('pack');
  return out;
}

/** Follows a compile from its messages. Times are in seconds. */
export class Progress {
  private steps: Step[]; private took: Times = {}; private i = -1; private name = ''; private since = 0; private real = 0; private top = 0; private reused = '';
  constructor(job: ProgressJob, private past: Times = {}) { this.steps = stepsOf(job); }
  private need(s: Step) { return this.past[s.key] ?? s.usual; }
  private close(now: number) { const s = this.steps[this.i]; if (s && s.name === this.name) this.took[s.key] = (this.took[s.key] ?? 0) + now - this.since; }
  /** A step began, or told how far it is, as in "Lighting, 43%". */
  stage(text: string, now: number) {
    const m = /^(.*), (\d+)%$/.exec(text), name = m ? m[1] : text;
    if (name !== this.name) { this.close(now); this.name = name; this.since = now; const i = this.steps.findIndex((s) => s.name === name); this.i = i < 0 ? this.i : i; }
    this.real = m ? Number(m[2]) / 100 : 0;
  }
  line(text: string) { const m = /^Reused from the last compile: (.*)\./.exec(text); if (m) this.reused = m[1]; }
  /** How much is done, from 0 to 1, and the seconds left when an earlier compile tells. It never goes back. */
  at(now: number): { part: number; left: number | null } {
    const here = this.steps[this.i]; if (!here) return { part: 0, left: this.guess(0, 0) };
    const need = this.need(here), run = here.name === this.name ? now - this.since : need, done = Math.max(this.real, need > 0 ? Math.min(0.95, run / need) * (this.real ? 0 : 1) : 0);
    // Once a good part is done, the step's own speed says more than the last compile.
    const rest = this.real >= 0.2 ? run * (1 - this.real) / this.real : this.real ? need * (1 - this.real) : Math.max(0, need - run);
    const all = this.steps.reduce((n, s) => n + this.need(s), 0), before = this.steps.slice(0, this.i).reduce((n, s) => n + this.need(s), 0);
    this.top = Math.max(this.top, Math.min(0.99, (before + need * done) / Math.max(0.001, all)));
    return { part: this.top, left: this.guess(this.i + 1, rest) };
  }
  private guess(from: number, rest: number) {
    if (this.steps.some((s) => s.name !== ADDONS && this.past[s.key] === undefined)) return null;
    return this.steps.slice(from).reduce((n, s) => n + this.need(s), rest);
  }
  /** What to remember after a compile that worked. Steps that were reused say nothing about how long they take. */
  finish(now: number): Times {
    this.close(now); const out = { ...this.past };
    if (this.took[this.steps.find((s) => s.name === BUILD)!.key] === undefined) return out;
    for (const s of this.steps) {
      const t = this.took[s.key], old = s.name === VIS ? /visibility/.test(this.reused) : s.name === LIGHT || s.name === CUBES ? /lighting/.test(this.reused) : false;
      if (t !== undefined && !old) out[s.key] = Math.round(t * 10) / 10; else if (s.name === ADDONS && t === undefined) out[s.key] = 0;
    }
    return out;
  }
}

/** Time left in words, rounded so that it does not jump about. */
export function leftText(s: number | null): string {
  if (s === null) return '';
  if (s < 5) return 'A few seconds left';
  if (s < 57.5) return `About ${Math.round(s / 5) * 5} seconds left`;
  const m = Math.round(s / 60); return m <= 1 ? 'About a minute left' : `About ${m} minutes left`;
}

const KEEP = 'mallet.compile-times', MOST = 60;
type Shelf = Pick<Storage, 'getItem' | 'setItem'>;
const load = (s: Shelf): [string, Times][] => { try { const l = JSON.parse(s.getItem(KEEP) ?? '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
export const timesOf = (map: string, s: Shelf): Times => load(s).find(([m]) => m === map.toLowerCase())?.[1] ?? {};
/** Keeps the times of the maps compiled last. */
export function keepTimes(map: string, t: Times, s: Shelf) { const m = map.toLowerCase(); try { s.setItem(KEEP, JSON.stringify([[m, t], ...load(s).filter(([x]) => x !== m)].slice(0, MOST))); } catch { /* only the guess gets worse */ } }
