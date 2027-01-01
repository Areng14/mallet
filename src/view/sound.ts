import { type Cue, readADPCM, readCues, soundFile } from '../core/sound';
import { lengthOf, type Wave } from '../core/wave';

/** Plays the game's sounds, by file or by the name of a script entry. One at a time. */
export class Sounds {
  cues = new Map<string, Cue>();
  /** The name being played or fetched. */
  playing: string | null = null;
  private loading: Promise<void> | null = null; private ctx: AudioContext | null = null; private node: AudioBufferSourceNode | null = null; private turn = 0;
  /** How loud everything is, from 0 to 1. */ private loud = 1; private out: { g: GainNode; own: number } | null = null;
  volume(v: number) { this.loud = v; if (this.out) this.out.g.gain.value = this.out.own * v; }
  constructor(private changed: () => void) {}
  /** Forgets the last game's scripts and reads this one's when they are first needed. */
  open(scripts: string[]) { this.stop(); this.cues = new Map(); this.from.clear(); this.loading = null; this.files = scripts; }
  files: string[] = []; /** The script each named sound is in. */ readonly from = new Map<string, string>();
  load(): Promise<void> {
    const mine = this.files; return (this.loading ??= Promise.all(mine.map((f) => window.api.read(f).then((b) => (b ? readCues(new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'latin1').decode(b)) : null)).catch(() => null))).then((l) => { l.forEach((m, i) => { if (m) for (const [k, c] of m) if (!this.cues.has(k)) { this.cues.set(k, c); this.from.set(k, mine[i]); } }); this.changed(); }));
  }
  stop() { this.turn++; this.playing = null; if (this.node) { this.node.onended = null; try { this.node.stop(); } catch { /* never started */ } this.node = null; } this.changed(); }
  /** Returns what went wrong, or nothing. */
  async play(name: string, /** Plays this instead of what the game knows by the name. */ given?: Cue): Promise<string | null> {
    this.stop(); const mine = this.turn, over = () => mine !== this.turn, fail = (m: string) => { if (over()) return null; this.stop(); return m; };
    this.playing = name; this.changed();
    const direct = !given && /\.(wav|mp3|ogg)$/i.test(name.trim());
    if (!direct && !given) await this.load();
    if (over()) return null;
    const cue = given ?? this.cues.get(name.trim().toLowerCase());
    if (!direct && !cue) return fail(`The game has no sound named ${name}.`);
    const file = soundFile(cue && !direct ? cue.waves[Math.floor(Math.random() * cue.waves.length)] : name), b = await window.api.read('sound/' + file);
    if (!b) return fail(`${file} was not found in the game.`);
    const ctx = (this.ctx ??= new AudioContext()); void ctx.resume();
    let buf: AudioBuffer | null = null;
    const raw = readADPCM(b);
    if (raw) { buf = ctx.createBuffer(raw.channels.length, Math.max(1, raw.channels[0].length), raw.rate); raw.channels.forEach((c, i) => buf!.copyToChannel(c, i)); } else buf = await ctx.decodeAudioData(b.slice().buffer as ArrayBuffer).catch(() => null);
    if (over()) return null;
    if (!buf) return fail(`${file} is in a format Mallet cannot play.`);
    const n = (this.node = ctx.createBufferSource()), g = ctx.createGain();
    n.buffer = buf; n.playbackRate.value = Math.max(0.1, (cue?.pitch ?? 100) / 100); this.out = { g, own: 0.7 * (cue?.volume ?? 1) }; g.gain.value = this.out.own * this.loud; n.connect(g).connect(ctx.destination);
    n.onended = () => { if (!over()) this.stop(); }; n.start();
    return null;
  }
  private began = 0;
  /** Plays a part of a sound that is being edited, from one sample to another. With a loop it goes on from there until it is stopped. */
  playWave(key: string, w: Wave, from = 0, to = lengthOf(w), loop: number | null = null) {
    this.stop(); const mine = this.turn, n = Math.max(1, to - from), ctx = (this.ctx ??= new AudioContext()); void ctx.resume(); if (to <= from) return;
    const buf = ctx.createBuffer(Math.min(2, w.channels.length), n, w.rate); for (let c = 0; c < buf.numberOfChannels; c++) buf.copyToChannel(w.channels[c].subarray(from, to), c);
    const s = (this.node = ctx.createBufferSource()), g = ctx.createGain(); s.buffer = buf; if (loop !== null && loop >= from && loop < to) { s.loop = true; s.loopStart = (loop - from) / w.rate; s.loopEnd = n / w.rate; }
    this.out = { g, own: 0.7 }; g.gain.value = 0.7 * this.loud; s.connect(g).connect(ctx.destination); s.onended = () => { if (mine === this.turn) this.stop(); }; this.playing = key; this.began = ctx.currentTime; this.line = { from, n, rate: w.rate, loop: s.loop ? loop! - from : null }; s.start(); this.changed();
  }
  private line = { from: 0, n: 0, rate: 1, loop: null as number | null };
  /** The sample being heard right now. */
  spot(): number { const l = this.line; let t = ((this.ctx?.currentTime ?? 0) - this.began) * l.rate; if (t >= l.n && l.loop !== null) t = l.loop + (t - l.n) % Math.max(1, l.n - l.loop); return l.from + Math.min(t, l.n); }
}
