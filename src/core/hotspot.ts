import { cross, dot, len, norm, sub, type Vec3 } from './math';
import { parseKV } from './kv';
import type { Side } from './model';
import { faceAxes } from './solid';

/** A piece of a texture meant to fill a face on its own, in pixels from the top left. */
export interface Rect { x: number; y: number; w: number; h: number; /** May be turned, may be mirrored, and belongs to the second set. */ turn?: boolean; flip?: boolean; alt?: boolean }

/** Reads the .rect text that Hammer++ and other Source tools share. */
export function readRects(text: string): Rect[] {
  const out: Rect[] = [];
  for (const r of parseKV(text)) if (r.key.toLowerCase() === 'rectangles') for (const x of r.kids ?? []) {
    const l = [...(x.kids ?? []), ...(x.kids ?? []).flatMap((k) => k.kids ?? [])], get = (k: string) => l.find((q) => q.key.toLowerCase() === k)?.value ?? '', a = get('min').trim().split(/\s+/).map(Number), b = get('max').trim().split(/\s+/).map(Number);
    if (a.length < 2 || b.length < 2 || [...a, ...b].some((v) => !Number.isFinite(v)) || b[0] === a[0] || b[1] === a[1]) continue;
    out.push({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]), ...(get('rotate') === '1' && { turn: true }), ...(get('reflect') === '1' && { flip: true }), ...(get('alt') === '1' && { alt: true }) });
  }
  return out;
}
export const writeRects = (l: Rect[]) => `Rectangles\n{\n${l.map((r) => `\trectangle\n\t{\n\t\tmin\t"${r.x} ${r.y}"\n\t\tmax\t"${r.x + r.w} ${r.y + r.h}"\n${r.turn ? '\t\trotate\t1\n' : ''}${r.flip ? '\t\treflect\t1\n' : ''}${r.alt ? '\t\talt\t1\n' : ''}\t}\n`).join('')}}\n`;
/** Reads the ones stored inside a texture file, if it has any. */
export function rectsInVTF(b: Uint8Array): Rect[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); if (b.length < 80 || v.getUint32(0, true) !== 0x465456 || v.getUint32(8, true) < 3) return [];
  for (let i = 0, n = Math.min(32, v.getUint32(68, true)); i < n; i++) {
    const o = 80 + i * 8; if (o + 8 > b.length || b[o] !== 0x2b || b[o + 1] || b[o + 2]) continue; let p = v.getUint32(o + 4, true);
    for (const skip of [0, 4]) { const q = p + skip; if (q + 4 > b.length || b[q] !== 1) continue; const c = v.getUint16(q + 2, true); if (q + 4 + c * 9 > b.length) continue; p = q + 4; return Array.from({ length: c }, (_, k) => { const e = p + k * 9, f = b[e], [x, y, X, Y] = [1, 3, 5, 7].map((d) => v.getUint16(e + d, true)); return { x, y, w: X - x, h: Y - y, ...(f & 1 && { turn: true }), ...(f & 2 && { flip: true }), ...(f & 4 && { alt: true }) } as Rect; }).filter((r) => r.w > 0 && r.h > 0); }
  }
  return [];
}

/** The way a face runs: along whichever side gives the tightest box, as level as possible. */
function frame(poly: Vec3[], n: Vec3): [Vec3, Vec3] {
  const [u0, v0] = faceAxes(n); let best: [Vec3, Vec3] = [u0, v0], least = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const e = sub(poly[(i + 1) % poly.length], poly[i]); if (len(e) < 0.01) continue; let u = norm(e), v = norm(cross(n, u));
    const a = poly.map((p) => dot(p, u)), b = poly.map((p) => dot(p, v)), area = (Math.max(...a) - Math.min(...a)) * (Math.max(...b) - Math.min(...b));
    if (Math.abs(dot(u, u0)) < Math.abs(dot(v, u0))) [u, v] = [v, u]; if (dot(u, u0) < 0) u = u.map((x) => -x + 0) as Vec3; if (dot(v, v0) < 0) v = v.map((x) => -x + 0) as Vec3;
    if (area < least - 0.01) { least = area; best = [u, v]; }
  }
  return best;
}
const r6 = (x: number) => Math.round(x * 1e6) / 1e6 + 0;
/** Fills a face with the piece of the texture whose shape and size suit it best. `scale` is the usual map units per pixel. */
export function fitRect(s: Side, poly: Vec3[], n: Vec3, rects: Rect[], o: { scale?: number; alt?: boolean; random?: () => number } = {}): Side {
  const set = rects.filter((r) => !!r.alt === !!o.alt), scale = o.scale ?? 0.25, rnd = o.random ?? Math.random; if (!set.length || poly.length < 3) return s;
  const [u, v] = frame(poly, n), a = poly.map((p) => dot(p, u)), b = poly.map((p) => dot(p, v)), u0 = Math.min(...a), v0 = Math.min(...b), w = Math.max(...a) - u0, h = Math.max(...b) - v0; if (w < 0.01 || h < 0.01) return s;
  const cost = (rw: number, rh: number) => { const x = Math.log2(w / scale / rw), y = Math.log2(h / scale / rh); return Math.abs(x - y) * 2 + Math.abs(x + y) / 2; };
  const all = set.flatMap((r) => [{ r, t: false, c: cost(r.w, r.h) }, ...(r.turn ? [{ r, t: true, c: cost(r.h, r.w) }] : [])]), low = Math.min(...all.map((x) => x.c)), near = all.filter((x) => x.c < low + 0.15), { r, t } = near[Math.min(near.length - 1, Math.floor(rnd() * near.length))];
  // Turned pieces take their width from the height of the face.
  const [pu, pv, U0, V0, W, H] = t ? [v, u, v0, u0, h, w] : [u, v, u0, v0, w, h], back = !!r.flip && rnd() < 0.5, half = r.turn && rnd() < 0.5;
  const axis = (d: Vec3, from: number, size: number, at: number, px: number, rev: boolean) => { const k = size / px, sc = rev ? -k : k; return { axis: d.map(r6) as Vec3, scale: r6(sc), shift: r6(at + (rev ? px : 0) - from / sc) }; };
  return { ...s, u: axis(pu, U0, W, r.x, r.w, back !== !!half), v: axis(pv, V0, H, r.y, r.h, !!half), rotation: 0 };
}
