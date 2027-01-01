import { FMT } from './vtf';

/** A picture ready to be written: sizes are powers of two, and `clear` says whether any of it is see-through. */
export interface Picture { width: number; height: number; rgba: Uint8Array; clear: boolean }
const two = (n: number) => n > 0 && (n & (n - 1)) === 0;
export function getTexture(rgba: Uint8Array, width: number, height: number): Picture {
  if (!two(width) || !two(height) || width > 4096 || height > 4096) throw new Error('Texture sizes have to be powers of two, up to 4096.');
  if (rgba.length !== width * height * 4) throw new Error('The picture is not the size it says it is.');
  let clear = false; for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 250) { clear = true; break; }
  return { width, height, rgba, clear };
}
const LIN = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2), back = (v: number) => Math.round(Math.min(1, Math.max(0, v)) ** (1 / 2.2) * 255);
/** Half the size, averaged in real light so small copies do not go dark. */
function half(p: Uint8Array, w: number, h: number, flat = false): Uint8Array {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), o = new Uint8Array(W * H * 4), sx = w > 1 ? 1 : 0, sy = h > 1 ? 1 : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = sx ? x * 2 : 0, Y = sy ? y * 2 : 0, q = [(Y * w + X) * 4, (Y * w + X + sx) * 4, ((Y + sy) * w + X) * 4, ((Y + sy) * w + X + sx) * 4], a = q.map((i) => p[i + 3]), sum = a[0] + a[1] + a[2] + a[3], at = (y * W + x) * 4;
    if (flat) { for (let c = 0; c < 4; c++) o[at + c] = Math.round(q.reduce((s, i) => s + p[i + c], 0) / 4); continue; }
    for (let c = 0; c < 3; c++) o[at + c] = back(q.reduce((s, i, k) => s + LIN[p[i + c]] * (sum ? a[k] : 1), 0) / (sum || 4));
    o[at + 3] = Math.round(sum / 4);
  }
  return o;
}
const pack = (r: number, g: number, b: number) => (Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(b * 31 / 255);
const open = (c: number) => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
/** Sixteen pixels as two colors and a choice of four steps between them. */
function colors(px: Uint8Array, out: DataView, at: number) {
  let mr = 0, mg = 0, mb = 0; for (let i = 0; i < 64; i += 4) { mr += px[i]; mg += px[i + 1]; mb += px[i + 2]; } mr /= 16; mg /= 16; mb /= 16;
  // The line the colors lie along.
  let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (let i = 0; i < 64; i += 4) { const r = px[i] - mr, g = px[i + 1] - mg, b = px[i + 2] - mb; rr += r * r; rg += r * g; rb += r * b; gg += g * g; gb += g * b; bb += b * b; }
  // Starts from the strongest row, so colors that cancel out still get a line.
  let v = rr >= gg && rr >= bb ? [rr, rg, rb] : gg >= bb ? [rg, gg, gb] : [rb, gb, bb]; for (let k = 0; k < 6; k++) { const n = [v[0] * rr + v[1] * rg + v[2] * rb, v[0] * rg + v[1] * gg + v[2] * gb, v[0] * rb + v[1] * gb + v[2] * bb], l = Math.max(...n.map(Math.abs)) || 1; v = n.map((x) => x / l); }
  const l2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2; let lo = 0, hi = 0;
  if (l2) for (let i = 0; i < 64; i += 4) { const t = ((px[i] - mr) * v[0] + (px[i + 1] - mg) * v[1] + (px[i + 2] - mb) * v[2]) / l2; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  const c = (t: number) => { const f = (m: number, d: number) => Math.min(255, Math.max(0, m + d * t)); return pack(f(mr, v[0]), f(mg, v[1]), f(mb, v[2])); };
  const fit = (a: number, b: number) => {
    const A = open(a), B = open(b), P = [A, B, A.map((x, i) => (2 * x + B[i]) / 3), A.map((x, i) => (x + 2 * B[i]) / 3)]; let bits = 0, err = 0; const pick: number[] = [];
    for (let i = 0; i < 16; i++) { let best = Infinity, k = 0; for (let j = 0; j < 4; j++) { const d = (px[i * 4] - P[j][0]) ** 2 + (px[i * 4 + 1] - P[j][1]) ** 2 + (px[i * 4 + 2] - P[j][2]) ** 2; if (d < best) { best = d; k = j; } } err += best; pick.push(k); bits = (bits | (k << (i * 2))) >>> 0; }
    return { a, b, bits, err, pick };
  };
  let best = fit(c(hi), c(lo));
  // Moves both ends to where the chosen steps fit best.
  for (let n = 0; n < 2 && best.err > 0; n++) {
    let aa = 0, ab = 0, b2 = 0; const x = [0, 0, 0], y = [0, 0, 0];
    best.pick.forEach((k, i) => { const w = [1, 0, 2 / 3, 1 / 3][k], u = 1 - w; aa += w * w; ab += w * u; b2 += u * u; for (let q = 0; q < 3; q++) { x[q] += w * px[i * 4 + q]; y[q] += u * px[i * 4 + q]; } });
    const det = aa * b2 - ab * ab; if (Math.abs(det) < 1e-6) break;
    const f = (p: number) => Math.min(255, Math.max(0, p)), A = x.map((_, q) => f((x[q] * b2 - y[q] * ab) / det)), B = x.map((_, q) => f((y[q] * aa - x[q] * ab) / det)), next = fit(pack(A[0], A[1], A[2]), pack(B[0], B[1], B[2]));
    if (next.err >= best.err) break; best = next;
  }
  let { a, b, bits } = best;
  // The first color has to be the larger number, or the block means something else.
  if (a < b) { [a, b] = [b, a]; bits = (bits ^ 0x55555555) >>> 0; } else if (a === b) bits = 0;
  out.setUint16(at, a, true); out.setUint16(at + 2, b, true); out.setUint32(at + 4, bits, true);
}
function alphas(px: Uint8Array, out: DataView, at: number) {
  let lo = 255, hi = 0; for (let i = 3; i < 64; i += 4) { lo = Math.min(lo, px[i]); hi = Math.max(hi, px[i]); }
  out.setUint8(at, hi); out.setUint8(at + 1, lo); let bits = 0n;
  if (hi > lo) for (let i = 0; i < 16; i++) { const s = Math.round((hi - px[i * 4 + 3]) * 7 / (hi - lo)); bits |= BigInt(s === 0 ? 0 : s === 7 ? 1 : s + 1) << BigInt(i * 3); }
  for (let i = 0; i < 6; i++) out.setUint8(at + 2 + i, Number((bits >> BigInt(i * 8)) & 255n));
}
function squeeze(p: Uint8Array, w: number, h: number, clear: boolean): Uint8Array {
  const bw = Math.max(1, (w + 3) >> 2), bh = Math.max(1, (h + 3) >> 2), size = clear ? 16 : 8, out = new Uint8Array(bw * bh * size), v = new DataView(out.buffer), px = new Uint8Array(64);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const s = (Math.min(h - 1, y * 4 + j) * w + Math.min(w - 1, x * 4 + i)) * 4; px.set(p.subarray(s, s + 4), (j * 4 + i) * 4); }
    const at = (y * bw + x) * size; if (clear) alphas(px, v, at); colors(px, v, at + (clear ? 8 : 0));
  }
  return out;
}
/** How a texture asks to be drawn. */
export const FLAG = { point: 0x1, clampS: 0x4, clampT: 0x8, fine: 0x10, normal: 0x80, noMips: 0x100, noLod: 0x200, oneBit: 0x1000, alpha: 0x2000, cube: 0x4000 };
/** The same texture with other flags. Nothing in the picture changes. */
export function withFlags(file: Uint8Array, flags: number): Uint8Array { const o = file.slice(); new DataView(o.buffer).setUint32(20, flags >>> 0, true); return o; }
function raw(p: Uint8Array, clear: boolean): Uint8Array { const n = p.length >> 2, k = clear ? 4 : 3, o = new Uint8Array(n * k); for (let i = 0; i < n; i++) { o[i * k] = p[i * 4 + 2]; o[i * k + 1] = p[i * 4 + 1]; o[i * k + 2] = p[i * 4]; if (clear) o[i * k + 3] = p[i * 4 + 3]; } return o; }
/** A texture file with every smaller copy in it, in the version Portal 2 reads. `full` keeps every pixel as it is, which takes four to eight times the space. */
export function writeVTF({ width, height, rgba, clear }: Picture, o: { full?: boolean; flags?: number } = {}): Uint8Array {
  const keep = (o.flags ?? 0) & ~(FLAG.alpha | FLAG.oneBit | FLAG.cube), flags = keep | (clear ? FLAG.alpha : 0), relief = !!(keep & FLAG.normal), format = o.full ? (clear ? FMT.BGRA8888 : FMT.BGR888) : clear ? FMT.DXT5 : FMT.DXT1;
  const mips: { w: number; h: number; p: Uint8Array }[] = [{ w: width, h: height, p: rgba }];
  for (let m = mips[0]; m.w > 1 || m.h > 1;) { m = { w: Math.max(1, m.w >> 1), h: Math.max(1, m.h >> 1), p: half(m.p, m.w, m.h, relief) }; mips.push(m); }
  const small = mips.find((m) => m.w <= 16 && m.h <= 16)!, thumb = squeeze(small.p, small.w, small.h, false), body = (keep & FLAG.noMips ? mips.slice(0, 1) : mips).map((m) => (o.full ? raw(m.p, clear) : squeeze(m.p, m.w, m.h, clear))).reverse(), out = new Uint8Array(80 + thumb.length + body.reduce((n, b) => n + b.length, 0)), v = new DataView(out.buffer), one = mips[mips.length - 1].p;
  v.setUint32(0, 0x00465456, true); v.setUint32(4, 7, true); v.setUint32(8, 2, true); v.setUint32(12, 80, true);
  v.setUint16(16, width, true); v.setUint16(18, height, true); v.setUint32(20, flags, true); v.setUint16(24, 1, true); v.setUint16(26, 0, true);
  for (let c = 0; c < 3; c++) v.setFloat32(32 + c * 4, LIN[one[c]], true);
  v.setFloat32(48, 1, true); v.setInt32(52, format, true); v.setUint8(56, body.length); v.setInt32(57, FMT.DXT1, true); v.setUint8(61, small.w); v.setUint8(62, small.h); v.setUint16(63, 1, true);
  let at = 80; out.set(thumb, at); at += thumb.length; for (const b of body) { out.set(b, at); at += b.length; }
  return out;
}
