import { type Bsp, entities, faces, LUMP, models, texdatas, texinfos } from '../core/bsp';
import { get, type KV } from '../core/kv';
import type { Vec3 } from '../core/math';
import { type FaceFrame, SURF } from './luxels';

// Grates, fences and glass: surfaces that let some light through, by their texture. Fast and Mallet's look see them. Full with Valve's look follows vrad, where they let everything through or nothing.

/** What a texture lets through, as red, green, blue and nothing, eight bits each. */
export interface Mask { w: number; h: number; data: Uint8Array }
/** Triangles that hold light back in part: nine numbers for the corners, six for where those lie in the texture, and which mask. */
export interface Veils { pos: Float32Array; uv: Float32Array; mask: Uint16Array; masks: Mask[]; count: number }
export class VeilMaker {
  private pos: number[] = []; private uv: number[] = []; private of: number[] = []; private masks: Mask[] = []; private at = new Map<Mask, number>();
  add(m: Mask, p: [Vec3, Vec3, Vec3], uv: number[]) { let i = this.at.get(m); if (i === undefined) { i = this.masks.push(m) - 1; this.at.set(m, i); } this.pos.push(...p[0], ...p[1], ...p[2]); this.uv.push(...uv); this.of.push(i); }
  done(): Veils { return { pos: Float32Array.from(this.pos), uv: Float32Array.from(this.uv), mask: Uint16Array.from(this.of), masks: this.masks, count: this.of.length }; }
}

/** Turns a texture's colour and alpha into what it lets through. Holes in a cut-out texture let all light through. Glass takes away the colours it does not have, the more so the less clear it is, and `times` says that the texture is what it lets through. */
export function maskOf(px: Uint8Array, w: number, h: number, o: { cut: boolean; alpha?: number; color?: number[]; most?: number; times?: boolean }): Mask | null {
  // Halved until it is small enough, so that a ray that lands between two strands sees some of each.
  let W = w, H = h, data: Float32Array = new Float32Array(w * h * 3), low = 1;
  for (let i = 0; i < w * h; i++) {
    const a = Math.min(1, Math.max(0, px[i * 4 + 3] / 255 * (o.alpha ?? 1))), solid = o.cut ? a >= 0.5 ? 1 : 0 : a;
    const hue = [0, 1, 2].map((c) => Math.min(1, px[i * 4 + c] / 255 * (o.color?.[c] ?? 1))), top = Math.max(...hue), deep = 1 - (1 - solid) ** 3;
    for (let c = 0; c < 3; c++) { const v = o.times ? hue[c] : (1 - solid) * (1 + solid * top) * (1 - deep * (1 - (top > 0.02 ? hue[c] / top : 1))); data[i * 3 + c] = v; low = Math.min(low, v); }
  }
  if (low > 0.98) return null;
  while (Math.max(W, H) > (o.most ?? 256)) {
    const X = Math.max(1, W >> 1), Y = Math.max(1, H >> 1), n = new Float32Array(X * Y * 3), dx = W > 1 ? 1 : 0, dy = H > 1 ? W : 0;
    for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) for (let c = 0; c < 3; c++) { const k = (y * (H > 1 ? 2 : 1) * W + x * (W > 1 ? 2 : 1)); n[(y * X + x) * 3 + c] = (data[k * 3 + c] + data[(k + dx) * 3 + c] + data[(k + dy) * 3 + c] + data[(k + dx + dy) * 3 + c]) / 4; }
    W = X; H = Y; data = n;
  }
  const out = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(data[i * 3 + c] * 255);
  return { w: W, h: H, data: out };
}

/** Brush entities that never move or vanish by themselves. One with a name or a parent might. */
const still = (e: KV[]) => /^func_(brush|illusionary|lod)$/i.test(get(e, 'classname') ?? '') && !get(e, 'targetname') && !get(e, 'parentname') && !(parseInt(get(e, 'startdisabled') ?? '') || 0);
/** See-through faces of the world, and of brush entities that cast shadows or stay where they are. */
export function veilFaces(b: Bsp, frames: (FaceFrame | null)[], mask: (texture: string) => Mask | null, out: VeilMaker) {
  const F = faces(b, b.lumps[LUMP.FACES].data.length ? LUMP.FACES : LUMP.FACES_HDR), T = texinfos(b), D = texdatas(b), M = models(b), ok = new Map<number, number[]>([[0, [0, 0, 0]]]);
  for (const e of entities(b)) { const m = /^\*(\d+)$/.exec(get(e, 'model') ?? ''); if (m && ((parseInt(get(e, 'vrad_brush_cast_shadows') ?? '') || 0) !== 0 || still(e)) && !/[1-9]/.test(get(e, 'angles') ?? '')) { const at = (get(e, 'origin') ?? '').trim().split(/\s+/).map(Number); ok.set(+m[1], at.length === 3 && at.every(Number.isFinite) ? at : [0, 0, 0]); } }
  for (const [n, by] of ok) if (M[n]) for (let i = M[n].firstface; i < M[n].firstface + M[n].numfaces; i++) {
    const f = frames[i], t = T[F[i].texinfo], d = t && D[t.texdata];
    if (!f || !d?.width || !d.height || F[i].dispinfo >= 0 || t.flags & (SURF.SKY | SURF.SKY2D | SURF.WARP | SURF.NODRAW | SURF.NOSHADOWS)) continue;
    const m = mask(f.tex); if (!m) continue;
    // Entities have been moved to where they stand, and their texture went with them.
    const own = f.poly, uv = own.map((p) => [0, 4].map((o, a) => ((p[0] - by[0]) * t.tex[o] + (p[1] - by[1]) * t.tex[o + 1] + (p[2] - by[2]) * t.tex[o + 2] + t.tex[o + 3]) / (a ? d.height : d.width)));
    for (let k = 2; k < own.length; k++) out.add(m, [own[0], own[k - 1], own[k]], [...uv[0], ...uv[k - 1], ...uv[k]]);
  }
}
