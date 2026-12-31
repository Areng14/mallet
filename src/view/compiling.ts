import type { CompileEvent, CompileJob } from '../api';
import type { Vec3 } from '../core/math';
import { keepTimes, leftText, Progress, timesOf } from '../core/progress';
import type { Editor, Sheet } from './editor';
import { goToLeak } from './leak';

type Done = Extract<CompileEvent, { type: 'done' }>;
/** The user's compile. It goes on while they work, so it belongs to the editor and not to its window. */
export class Compiling {
  log: string[] = []; stage = ''; done: Done | null = null; running = false; part = 0; left = '';
  /** The compile window is open, so it tells how things end by itself. */ watched = false;
  /** Opens the compile window. */ open: () => void = () => {};
  private buf: string[] = []; private follow: Progress | null = null; private times = ''; private subs = new Set<() => void>(); private waiting: (() => void)[] = []; private from: Sheet | null = null; private tick = 0;
  constructor(private ed: Editor) {}
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  now = () => this.tick;
  private tell() { this.tick++; for (const f of this.subs) f(); }
  /** Whether what is known here is about the map in front. */
  get mine() { return this.from === this.ed.sheet; }
  get map() { return this.from?.path ?? null; }
  listen(): () => void {
    const off = window.api.onCompile((e) => {
      const now = performance.now() / 1000, f = this.follow;
      if (e.type === 'line') { this.buf.push(e.text); f?.line(e.text); return; }
      if (e.type === 'stage') { this.stage = e.name; f?.stage(e.name, now); } else this.end(e);
      if (!this.reading) for (const w of this.waiting.splice(0)) w();
      this.tell();
    });
    // Lines come fast; show them in batches.
    const t = window.setInterval(() => {
      let any = false; if (this.buf.length) { this.log = [...this.log, ...this.buf].slice(-5000); this.buf = []; any = true; }
      if (this.follow) { const { part, left } = this.follow.at(performance.now() / 1000), l = leftText(left); if (Math.abs(part - this.part) > 0.001 || l !== this.left) { this.part = part; this.left = l; any = true; } }
      if (any) this.tell();
    }, 100);
    return () => { off(); clearInterval(t); };
  }
  private end(e: Done) {
    const ed = this.ed, s = this.from, f = this.follow; this.follow = null; if (f && e.ok) keepTimes(this.times, f.finish(performance.now() / 1000), localStorage);
    if (e.ok) this.part = 1; this.left = ''; this.done = e; this.running = false;
    // The leak belongs to the map it was compiled from, which may not be the one in front any more.
    if (!s || s === ed.sheet) ed.setLeak(e.leak); else s.leak = e.leak?.length ? e.leak as Vec3[] : null;
    if (!this.watched && e.message) ed.say(e.message, !e.ok, e.leak?.length && (!s || s === ed.sheet) ? { name: 'Go to leak', run: () => { if (!s || s === ed.sheet) void goToLeak(ed); } } : { name: 'Details', run: () => this.open() });
  }
  async start(job: CompileJob, times: string) {
    this.log = []; this.buf = []; this.done = null; this.stage = 'Starting'; this.running = true; this.part = 0; this.left = ''; this.from = this.ed.sheet; this.times = times; this.follow = new Progress(job, timesOf(times, localStorage)); this.ed.setLeak(undefined); this.tell();
    try { await window.api.compile(job); } catch (e) { if (this.running) { this.end({ type: 'done', ok: false, message: (e as Error).message.replace(/^Error invoking.*?Error: /, '') }); for (const w of this.waiting.splice(0)) w(); this.tell(); } }
  }
  /** The first steps still read the map file. */
  private get reading() { return this.running && /^(Starting$|Looking|Preparing|Building)/.test(this.stage); }
  /** Waits until this file can be written without mixing two versions into one compile. */
  async free(path: string) { if (this.reading && this.map?.toLowerCase() === path.toLowerCase()) { this.ed.say('Saving as soon as the compile has read the map.'); await new Promise<void>((r) => this.waiting.push(r)); } }
}
