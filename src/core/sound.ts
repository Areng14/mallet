import { parseKV } from './kv';

/** One entry of the game's sound scripts. */
export interface Cue { waves: string[]; volume: number; pitch: number }
const middle = (v: string | undefined, def: number, words: Record<string, number>) => {
  if (!v) return def;
  if (v.toUpperCase() in words) return words[v.toUpperCase()];
  const n = v.split(',').map(Number).filter(Number.isFinite); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : def;
};
/** Reads a sound script: names, and the files each may play. */
export function readCues(text: string): Map<string, Cue> {
  const out = new Map<string, Cue>();
  for (const k of parseKV(text)) {
    if (!k.kids) continue;
    const get = (n: string) => k.kids!.find((x) => x.key.toLowerCase() === n && x.value !== undefined)?.value, waves: string[] = [];
    for (const x of k.kids) { if (/^wave$/i.test(x.key) && x.value) waves.push(x.value); else if (/^rndwave$/i.test(x.key)) for (const w of x.kids ?? []) if (w.value) waves.push(w.value); }
    if (waves.length) out.set(k.key.toLowerCase(), { waves, volume: Math.min(1, middle(get('volume'), 1, { VOL_NORM: 1 })), pitch: middle(get('pitch'), 100, { PITCH_NORM: 100, PITCH_LOW: 95, PITCH_HIGH: 120 }) });
  }
  return out;
}
/** File names may start with marks that tell the game how to play them. */
export const soundFile = (n: string) => n.trim().replace(/\\/g, '/').replace(/^[*#@<>^()}$!?&~`+%\s]+/, '').replace(/^sound\//i, '').toLowerCase();

const STEP = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];
/** Unpacks the Microsoft ADPCM wave files many Source sounds use, which browsers cannot play. */
export function readADPCM(b: Uint8Array): { rate: number; channels: Float32Array<ArrayBuffer>[] } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (o: number) => String.fromCharCode(...b.subarray(o, o + 4));
  if (b.length < 20 || tag(0) !== 'RIFF') return null;
  let fmt = -1, from = 0, size = 0;
  for (let o = 12; o + 8 <= b.length;) { const n = v.getUint32(o + 4, true); if (tag(o) === 'fmt ') fmt = o + 8; else if (tag(o) === 'data') { from = o + 8; size = Math.min(n, b.length - from); break; } o += 8 + n + (n & 1); }
  if (fmt < 0 || !size || v.getUint16(fmt, true) !== 2) return null;
  const ch = v.getUint16(fmt + 2, true), rate = v.getUint32(fmt + 4, true), block = v.getUint16(fmt + 12, true), per = v.getUint16(fmt + 18, true), n = v.getUint16(fmt + 20, true);
  if (ch < 1 || ch > 2 || block < 7 * ch) return null;
  const co = Array.from({ length: n }, (_, i) => [v.getInt16(fmt + 22 + i * 4, true), v.getInt16(fmt + 24 + i * 4, true)]), blocks = Math.ceil(size / block), out = Array.from({ length: ch }, () => new Float32Array(blocks * per));
  let done = 0;
  for (let k = 0; k < blocks; k++) {
    let o = from + k * block; const end = Math.min(from + size, o + block);
    if (end - o < 7 * ch) break;
    const c = Array.from({ length: ch }, (_, i) => ({ co: co[b[o + i]] ?? [256, 0], d: v.getInt16(o + ch + i * 2, true), a: v.getInt16(o + ch * 3 + i * 2, true), b: v.getInt16(o + ch * 5 + i * 2, true) }));
    o += 7 * ch; c.forEach((s, i) => { out[i][done] = s.b / 32768; out[i][done + 1] = s.a / 32768; });
    let at = 2 * ch;
    for (; o < end; o++) for (const q of [b[o] >> 4, b[o] & 15]) {
      const s = c[at % ch], x = Math.floor(at / ch); if (x >= per) break;
      const p = Math.max(-32768, Math.min(32767, ((s.a * s.co[0] + s.b * s.co[1]) >> 8) + (q > 7 ? q - 16 : q) * s.d));
      s.b = s.a; s.a = p; s.d = Math.max(16, (STEP[q] * s.d) >> 8); out[at % ch][done + x] = p / 32768; at++;
    }
    done += Math.min(per, Math.floor(at / ch));
  }
  return { rate, channels: out.map((x) => x.slice(0, done)) };
}
