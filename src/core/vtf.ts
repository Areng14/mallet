export interface VtfImage { width: number; height: number; data: Uint8Array }
export interface Vtf { width: number; height: number; format: number; flags: number; mips: VtfImage[]; frames: number; /** Average color in linear light, as map compilers use it for bounces. */ reflect: [number, number, number] }
export const FMT = { RGBA8888: 0, ABGR8888: 1, RGB888: 2, BGR888: 3, RGB565: 4, I8: 5, IA88: 6, A8: 8, ARGB8888: 11, BGRA8888: 12, DXT1: 13, DXT3: 14, DXT5: 15, BGRX8888: 16, BGR565: 17, BGRX5551: 18, BGRA4444: 19, DXT1A: 20, BGRA5551: 21, UV88: 22, RGBA16F: 24, RGBA16: 25, ATI2N: 37, ATI1N: 38, R8: 69, BC7: 70, BC6H: 71 };
const BLOCK8 = new Set([FMT.DXT1, FMT.DXT1A, FMT.ATI1N]), BLOCK16 = new Set([FMT.DXT3, FMT.DXT5, FMT.ATI2N, FMT.BC7, FMT.BC6H]);
const BPP: Record<number, number> = { 0: 4, 1: 4, 2: 3, 3: 3, 4: 2, 5: 1, 6: 2, 8: 1, 9: 3, 10: 3, 11: 4, 12: 4, 16: 4, 17: 2, 18: 2, 19: 2, 21: 2, 22: 2, 23: 4, 24: 8, 25: 8, 26: 4, 69: 1 };
/** How a texture asks to be drawn: hard pixels, no repeating to either side, and no smaller copies for far away. */
export const drawnAs = (flags: number) => ({ point: (flags & 0x1) !== 0, clampS: (flags & 0x4) !== 0, clampT: (flags & 0x8) !== 0, flat: (flags & 0x100) !== 0 });
export const isBlock = (f: number) => BLOCK8.has(f) || BLOCK16.has(f);
function sizeOf(f: number, w: number, h: number) {
  if (isBlock(f)) return Math.max(1, (w + 3) >> 2) * Math.max(1, (h + 3) >> 2) * (BLOCK8.has(f) ? 8 : 16);
  const b = BPP[f];
  if (!b) throw new Error('Unknown texture format ' + f);
  return w * h * b;
}
type Inflate = (data: Uint8Array, method: number) => Promise<Uint8Array> | Uint8Array;

/** Reads a VTF's first frame, largest mip first. Mips above `max` pixels are skipped to save memory. */
export async function readVTF(buf: Uint8Array, max: number, inflate?: Inflate, frame = 0, face = 0): Promise<Vtf> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (v.getUint32(0, true) !== 0x00465456) throw new Error('Not a VTF file');
  const minor = v.getUint32(8, true), header = v.getUint32(12, true), width = v.getUint16(16, true), height = v.getUint16(18, true);
  const flags = v.getUint32(20, true), frames = v.getUint16(24, true) || 1, format = v.getInt32(52, true), mipCount = v.getUint8(56) || 1;
  const lowFmt = v.getInt32(57, true), lw = v.getUint8(61), lh = v.getUint8(62), depth = minor >= 2 ? v.getUint16(63, true) || 1 : 1;
  const faces = flags & 0x4000 ? (minor < 5 && v.getUint16(26, true) !== 0xffff ? 7 : 6) : 1;
  let at = header + (lowFmt >= 0 && lw && lh ? sizeOf(lowFmt, lw, lh) : 0), sizes: number[] | null = null, method = 8;
  if (minor >= 3) {
    const n = v.getUint32(68, true);
    for (let i = 0; i < n; i++) {
      const o = 80 + i * 8, tag = v.getUint32(o, true) & 0xffffff, off = v.getUint32(o + 4, true);
      if (tag === 0x30) at = off;
      else if (tag === 0x435841) {
        const strength = v.getInt16(off + 4, true), m = v.getInt16(off + 6, true);
        if (strength !== 0) { method = m > 0 ? m : 8; sizes = Array.from({ length: (v.getUint32(off, true) - 4) / 4 }, (_, k) => v.getUint32(off + 8 + k * 4, true)); }
      }
    }
  }
  const mips: VtfImage[] = [];
  let k = 0;
  for (let m = mipCount - 1; m >= 0; m--) {
    const w = Math.max(1, width >> m), h = Math.max(1, height >> m), raw = sizeOf(format, w, h) * Math.max(1, depth >> m);
    for (let f = 0; f < frames * faces; f++, k++) {
      const size = sizes ? sizes[k] : raw;
      if (f === frame * faces + face && (Math.max(w, h) <= max || (m === mipCount - 1))) {
        let data = buf.subarray(at, at + size);
        if (sizes) { if (!inflate) throw new Error('Compressed texture'); data = await inflate(data, method); }
        mips.unshift({ width: w, height: h, data });
      }
      at += size;
    }
  }
  return { width, height, format, flags, mips, frames, reflect: [32, 36, 40].map((o) => Math.min(1, Math.max(0, v.getFloat32(o, true) || 0))) as [number, number, number] };
}
/** Unpacks an uncompressed image to RGBA bytes. */
export function toRGBA(img: VtfImage, format: number): Uint8Array {
  const n = img.width * img.height, d = img.data, o = new Uint8Array(n * 4);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const half = (h: number) => { const e = (h >> 10) & 31, f = h & 1023, x = e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * (f / 1024); return h & 0x8000 ? -x : x; };
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    let r = 0, g = 0, b = 0, a = 255;
    switch (format) {
      case FMT.RGBA8888: case 23: case 26: r = d[j]; g = d[j + 1]; b = d[j + 2]; a = d[j + 3]; break;
      case FMT.ABGR8888: a = d[j]; b = d[j + 1]; g = d[j + 2]; r = d[j + 3]; break;
      case FMT.ARGB8888: g = d[j]; b = d[j + 1]; a = d[j + 2]; r = d[j + 3]; break; // stored GBAR in practice
      case FMT.BGRA8888: b = d[j]; g = d[j + 1]; r = d[j + 2]; a = d[j + 3]; break;
      case FMT.BGRX8888: b = d[j]; g = d[j + 1]; r = d[j + 2]; break;
      case FMT.RGB888: case 9: r = d[i * 3]; g = d[i * 3 + 1]; b = d[i * 3 + 2]; break;
      case FMT.BGR888: case 10: b = d[i * 3]; g = d[i * 3 + 1]; r = d[i * 3 + 2]; break;
      case FMT.I8: r = g = b = d[i]; break;
      case FMT.R8: r = d[i]; break;
      case FMT.A8: r = g = b = 255; a = d[i]; break;
      case FMT.IA88: r = g = b = d[i * 2]; a = d[i * 2 + 1]; break;
      case FMT.UV88: r = d[i * 2]; g = d[i * 2 + 1]; b = 255; break;
      case FMT.RGB565: { const x = v.getUint16(i * 2, true); r = (x & 31) << 3; g = ((x >> 5) & 63) << 2; b = (x >> 11) << 3; break; }
      case FMT.BGR565: { const x = v.getUint16(i * 2, true); b = (x & 31) << 3; g = ((x >> 5) & 63) << 2; r = (x >> 11) << 3; break; }
      case FMT.BGRA4444: { const x = v.getUint16(i * 2, true); b = (x & 15) * 17; g = ((x >> 4) & 15) * 17; r = ((x >> 8) & 15) * 17; a = (x >> 12) * 17; break; }
      case FMT.BGRA5551: case FMT.BGRX5551: { const x = v.getUint16(i * 2, true); b = (x & 31) << 3; g = ((x >> 5) & 31) << 3; r = ((x >> 10) & 31) << 3; a = format === FMT.BGRX5551 || x >> 15 ? 255 : 0; break; }
      case FMT.RGBA16F: { const q = i * 8, c = (k: number) => Math.min(255, Math.max(0, Math.pow(half(v.getUint16(q + k, true)), 1 / 2.2) * 255)); r = c(0); g = c(2); b = c(4); break; }
      case FMT.RGBA16: r = d[i * 8 + 1]; g = d[i * 8 + 3]; b = d[i * 8 + 5]; a = d[i * 8 + 7]; break;
    }
    o[j] = r; o[j + 1] = g; o[j + 2] = b; o[j + 3] = a;
  }
  return o;
}
/** Unpacks a block compressed image to RGBA bytes: DXT1, DXT3 or DXT5. */
export function unblock(img: VtfImage, format: number): Uint8Array {
  const { width: w, height: h, data: d } = img, o = new Uint8Array(w * h * 4), v = new DataView(d.buffer, d.byteOffset, d.byteLength), one = format === FMT.DXT1 || format === FMT.DXT1A, step = one ? 8 : 16;
  if (!one && format !== FMT.DXT3 && format !== FMT.DXT5) throw new Error('Unknown block format ' + format);
  const rgb = (c: number) => [(c >> 11) * 255 / 31, (c >> 5 & 63) * 255 / 63, (c & 31) * 255 / 31];
  for (let by = 0, at = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4, at += step) {
    const c = at + step - 8, a = v.getUint16(c, true), b = v.getUint16(c + 2, true), bits = v.getUint32(c + 4, true), p = rgb(a), q = rgb(b), three = one && a <= b, A = [d[at], d[at + 1]];
    const col = [p, q, p.map((x, i) => three ? (x + q[i]) / 2 : (2 * x + q[i]) / 3), p.map((x, i) => three ? 0 : (x + 2 * q[i]) / 3)];
    for (let k = 0; k < 16; k++) {
      const x = bx + (k & 3), y = by + (k >> 2); if (x >= w || y >= h) continue;
      const n = bits >>> (k * 2) & 3, j = (y * w + x) * 4; let al = three && n === 3 ? 0 : 255;
      if (format === FMT.DXT3) al = (d[at + (k >> 1)] >> (k & 1) * 4 & 15) * 17;
      else if (format === FMT.DXT5) { const s = 16 + k * 3, i = (d[at + (s >> 3)] | (d[at + (s >> 3) + 1] ?? 0) << 8) >> (s & 7) & 7; al = i < 2 ? A[i] : A[0] > A[1] ? ((8 - i) * A[0] + (i - 1) * A[1]) / 7 : i < 6 ? ((6 - i) * A[0] + (i - 1) * A[1]) / 5 : i === 6 ? 0 : 255; }
      o[j] = col[n][0]; o[j + 1] = col[n][1]; o[j + 2] = col[n][2]; o[j + 3] = al;
    }
  }
  return o;
}
