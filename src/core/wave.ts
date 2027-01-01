import { readADPCM } from './sound';

/** A sound as plain numbers from -1 to 1, one list for each ear. */
export interface Wave { rate: number; channels: Float32Array<ArrayBuffer>[]; /** Where the sound starts over from, in samples, or null when it plays once. */ loop: number | null }
export const lengthOf = (w: Wave) => w.channels[0]?.length ?? 0;
/** Reads the wave files the game plays. Null for a kind it does not know. */
export function readWave(b: Uint8Array): Wave | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (o: number) => String.fromCharCode(...b.subarray(o, o + 4)); if (b.length < 20 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let fmt = -1, from = 0, size = 0, loop: number | null = null;
  for (let o = 12; o + 8 <= b.length;) {
    const n = v.getUint32(o + 4, true), at = o + 8; if (tag(o) === 'fmt ' && at + 16 <= b.length) fmt = at; else if (tag(o) === 'data' && !from) { from = at; size = Math.min(n, b.length - at); }
    else if (tag(o) === 'cue ' && at + 28 <= b.length && v.getUint32(at, true) > 0) loop ??= v.getUint32(at + 24, true); else if (tag(o) === 'smpl' && at + 48 <= b.length && v.getUint32(at + 28, true) > 0) loop ??= v.getUint32(at + 44, true);
    o = at + n + (n & 1);
  }
  if (fmt < 0 || !from) return null; let kind = v.getUint16(fmt, true); const ch = v.getUint16(fmt + 2, true), rate = v.getUint32(fmt + 4, true), bits = v.getUint16(fmt + 14, true);
  if (kind === 0xfffe && fmt + 26 <= b.length) kind = v.getUint16(fmt + 24, true);
  if (kind === 2) { const a = readADPCM(b); return a && { ...a, loop: loop !== null && loop < a.channels[0].length ? loop : null }; }
  const step = bits / 8; if (ch < 1 || ch > 8 || !rate || !(kind === 1 && [1, 2, 3, 4].includes(step) || kind === 3 && step === 4)) return null;
  const n = Math.floor(size / (step * ch)), channels = Array.from({ length: ch }, () => new Float32Array(n));
  for (let i = 0, o = from; i < n; i++) for (let c = 0; c < ch; c++, o += step) channels[c][i] = kind === 3 ? v.getFloat32(o, true) : step === 1 ? (b[o] - 128) / 128 : step === 2 ? v.getInt16(o, true) / 32768 : step === 3 ? ((b[o] << 8 | b[o + 1] << 16 | b[o + 2] << 24) >> 8) / 8388608 : v.getInt32(o, true) / 2147483648;
  return { rate, channels, loop: loop !== null && loop < n ? loop : null };
}
/** Writes 16 bit sound, which every Source game plays. */
export function writeWave(w: Wave): Uint8Array {
  const ch = w.channels.length, n = lengthOf(w), size = n * ch * 2, cue = w.loop === null ? 0 : 36, b = new Uint8Array(44 + size + cue), v = new DataView(b.buffer), tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) b[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, b.length - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, w.rate, true); v.setUint32(28, w.rate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, size, true);
  for (let i = 0, o = 44; i < n; i++) for (const c of w.channels) { v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(c[i] * 32768))), true); o += 2; }
  if (w.loop !== null) { const o = 44 + size; tag(o, 'cue '); v.setUint32(o + 4, 28, true); v.setUint32(o + 8, 1, true); v.setUint32(o + 12, 1, true); v.setUint32(o + 16, w.loop, true); tag(o + 20, 'data'); v.setUint32(o + 32, w.loop, true); }
  return b;
}
const each = (w: Wave, f: (v: number, i: number) => number): Wave => ({ ...w, channels: w.channels.map((c) => c.map(f) as Float32Array<ArrayBuffer>) });
/** Keeps only the part between two samples. */
export const keep = (w: Wave, from: number, to: number): Wave => ({ ...w, channels: w.channels.map((c) => c.slice(from, to)), loop: w.loop === null ? null : w.loop >= from && w.loop < to ? w.loop - from : 0 });
/** Takes the part between two samples out. */
export const drop = (w: Wave, from: number, to: number): Wave => ({ ...w, channels: w.channels.map((c) => { const o = new Float32Array(c.length - (to - from)); o.set(c.subarray(0, from)); o.set(c.subarray(to), from); return o; }), loop: w.loop === null ? null : w.loop < from ? w.loop : w.loop >= to ? w.loop - (to - from) : 0 });
/** Gets louder from nothing over the part, or quieter until nothing is left. */
export const fade = (w: Wave, from: number, to: number, way: 'in' | 'out') => each(w, (v, i) => (i < from || i >= to ? v : v * (way === 'in' ? (i - from) / (to - from) : (to - 1 - i) / Math.max(1, to - from - 1))));
export const peak = (w: Wave) => { let m = 0; for (const c of w.channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > m) m = a; } return m; };
/** Makes the loudest moment as loud as a file can hold, with a little room left. */
export const loudest = (w: Wave) => { const m = peak(w); return m ? each(w, (v) => v * (0.97 / m)) : w; };
/** One ear only. The game can place only such sounds in the room. */
export const mono = (w: Wave): Wave => (w.channels.length < 2 ? w : { ...w, channels: [w.channels[0].map((_, i) => w.channels.reduce((s, c) => s + c[i], 0) / w.channels.length) as Float32Array<ArrayBuffer>] });
