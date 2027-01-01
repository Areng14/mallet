import { type Cue, readADPCM, readCues, soundFile } from '../core/sound';
import { type Scene, sceneFile, spoken } from '../core/scene';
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
  /** What is being said right now, when the game has a caption for it. */ caption: string | null = null;
  /** The words of each sound, by its name, and the scenes of the game, by file. */
  words = new Map<string, string>(); scenes = new Map<string, Scene>(); private reading: Promise<void> | null = null; heard = false;
  voices(): Promise<void> { return (this.reading ??= window.api.voices().then((v) => { this.words = new Map(v.captions.map(([k, t]): [string, string] => [k, spoken(t)]).filter(([, t]) => t)); this.scenes = new Map(v.scenes); this.heard = true; this.changed(); }).catch((e) => { console.warn('The voice lines were not read', e); this.reading = null; })); }
  /** What a sound or a scene says. */
  says(name: string): string { const n = name.trim().toLowerCase(), s = /\.vcd$/.test(n) && this.scenes.get(sceneFile(n)); return s ? s.lines.map((l) => this.words.get(l.sound.toLowerCase())).filter(Boolean).join(' ') : this.words.get(n) ?? ''; }
  private nodes: AudioBufferSourceNode[] = []; private timers: number[] = [];
  open(scripts: string[]) { this.reading = null; this.heard = false; this.words = new Map(); this.scenes = new Map(); this.stop(); this.cues = new Map(); this.from.clear(); this.loading = null; this.files = scripts; }
  files: string[] = []; /** The script each named sound is in. */ readonly from = new Map<string, string>();
  load(): Promise<void> {
    const mine = this.files; return (this.loading ??= Promise.all(mine.map((f) => window.api.read(f).then((b) => (b ? readCues(new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'latin1').decode(b)) : null)).catch(() => null))).then((l) => { l.forEach((m, i) => { if (m) for (const [k, c] of m) if (!this.cues.has(k)) { this.cues.set(k, c); this.from.set(k, mine[i]); } }); this.changed(); }));
  }
  stop() { this.turn++; this.playing = null; this.caption = null; this.timers.forEach(clearTimeout); this.timers = []; for (const n of this.nodes) { n.onended = null; try { n.stop(); } catch { /* not started yet */ } } this.nodes = []; if (this.node) { this.node.onended = null; try { this.node.stop(); } catch { /* never started */ } this.node = null; } this.changed(); }
  /** Returns what went wrong, or nothing. */
  async play(name: string, /** Plays this instead of what the game knows by the name. */ given?: Cue): Promise<string | null> {
    this.stop(); const mine = this.turn, over = () => mine !== this.turn, fail = (m: string) => { if (over()) return null; this.stop(); return m; };
    this.playing = name; this.changed(); if (!given && /\.vcd$/i.test(name.trim())) return this.act(name, over, fail); if (!given) void this.voices().then(() => { if (!over() && this.words.has(name.trim().toLowerCase())) { this.caption = this.says(name); this.changed(); } });
    const direct = !given && /\.(wav|mp3|ogg)$/i.test(name.trim());
    if (!direct && !given) await this.load();
    if (over()) return null;
    const cue = given ?? this.cues.get(name.trim().toLowerCase());
    if (!direct && !cue) return fail(`The game has no sound named ${name}.`);
    const file = soundFile(cue && !direct ? cue.waves[Math.floor(Math.random() * cue.waves.length)] : name), b = await window.api.read('sound/' + file);
    if (!b) return fail(`${file} was not found in the game.`);
    const ctx = (this.ctx ??= new AudioContext()); void ctx.resume(); const buf = await this.decode(ctx, b);
    if (over()) return null;
    if (!buf) return fail(`${file} is in a format Mallet cannot play.`);
    const n = (this.node = ctx.createBufferSource()), g = ctx.createGain();
    n.buffer = buf; n.playbackRate.value = Math.max(0.1, (cue?.pitch ?? 100) / 100); this.out = { g, own: 0.7 * (cue?.volume ?? 1) }; g.gain.value = this.out.own * this.loud; n.connect(g).connect(ctx.destination);
    n.onended = () => { if (!over()) this.stop(); }; n.start();
    return null;
  }
  private async decode(ctx: AudioContext, b: Uint8Array): Promise<AudioBuffer | null> {
    const raw = readADPCM(b); if (!raw) return ctx.decodeAudioData(b.slice().buffer as ArrayBuffer).catch(() => null);
    const buf = ctx.createBuffer(raw.channels.length, Math.max(1, raw.channels[0].length), raw.rate); raw.channels.forEach((c, i) => buf.copyToChannel(c, i)); return buf;
  }
  /** Plays every line of a scene at its time, as the game does. */
  private async act(name: string, over: () => boolean, fail: (m: string) => string | null): Promise<string | null> {
    await Promise.all([this.load(), this.voices()]); if (over()) return null; const s = this.scenes.get(sceneFile(name)); if (!s) return fail(`The game has no scene named ${name}.`); if (!s.lines.length) return fail('Nobody says anything in this scene.');
    const ctx = (this.ctx ??= new AudioContext()); void ctx.resume();
    const l = (await Promise.all(s.lines.map(async (x) => { const cue = this.cues.get(x.sound.toLowerCase()), b = cue && await window.api.read('sound/' + soundFile(cue.waves[Math.floor(Math.random() * cue.waves.length)])), buf = b ? await this.decode(ctx, b) : null; return buf && { x, cue: cue!, buf }; }))).filter((q) => !!q);
    if (over()) return null; if (!l.length) return fail('The game has no sound for what this scene says.');
    // Some scenes begin with a pause. Times before zero start right away.
    const t0 = ctx.currentTime + 0.05, g = ctx.createGain(); this.out = { g, own: 0.7 }; g.gain.value = 0.7 * this.loud; g.connect(ctx.destination); let left = l.length;
    for (const { x, cue, buf } of l) {
      const n = ctx.createBufferSource(), v = ctx.createGain(), at = Math.max(0, x.at), rate = Math.max(0.1, cue.pitch / 100), words = this.words.get(x.sound.toLowerCase()); n.buffer = buf; n.playbackRate.value = rate; v.gain.value = cue.volume; n.connect(v).connect(g);
      n.onended = () => { if (!--left && !over()) this.stop(); }; n.start(t0 + at); this.nodes.push(n); if (words) this.timers.push(window.setTimeout(() => { if (!over()) { this.caption = words; this.changed(); } }, (at + 0.05) * 1000));
    }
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
