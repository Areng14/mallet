import { type Cue, readADPCM, readCues, soundFile } from '../core/sound';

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
  open(scripts: string[]) { this.stop(); this.cues = new Map(); this.loading = null; this.files = scripts; }
  private files: string[] = [];
  load(): Promise<void> {
    return (this.loading ??= Promise.all(this.files.map((f) => window.api.read(f).then((b) => (b ? readCues(new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'latin1').decode(b)) : null)).catch(() => null))).then((l) => { for (const m of l) if (m) for (const [k, c] of m) if (!this.cues.has(k)) this.cues.set(k, c); this.changed(); }));
  }
  stop() { this.turn++; this.playing = null; if (this.node) { this.node.onended = null; try { this.node.stop(); } catch { /* never started */ } this.node = null; } this.changed(); }
  /** Returns what went wrong, or nothing. */
  async play(name: string): Promise<string | null> {
    this.stop(); const mine = this.turn, over = () => mine !== this.turn, fail = (m: string) => { if (over()) return null; this.stop(); return m; };
    this.playing = name; this.changed();
    const direct = /\.(wav|mp3|ogg)$/i.test(name.trim());
    if (!direct) await this.load();
    if (over()) return null;
    const cue = this.cues.get(name.trim().toLowerCase());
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
}
