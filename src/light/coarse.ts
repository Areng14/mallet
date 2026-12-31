import { type Bsp, faces, LUMP, packFaces, packTexinfos, type TexInfo, texinfos, withLumps } from '../core/bsp';
import { dot, type Vec3 } from '../core/math';
import type { FaceLight, Range } from './lightmap';
import type { FaceFrame } from './luxels';

// Ultra lights every face on a fine grid. Most of a map is evenly lit and looks the same on a coarser one, so there the file keeps fewer luxels.

/** Most bytes of light one range may take. The game loads more than this, but it runs in little memory. */
export const ROOM = 40e6;
/** How far a luxel may move on screen, as a share of the brightest a screen gets: at worst, and usually. Seven steps out of 255 between neighbours cannot be told apart in a texture. */
const WORST = 0.022, USUAL = 0.006;
const seen = (v: number) => (Math.max(0, v) / 255) ** (1 / 2.2);

/** One face's luxels on a grid `k` times as wide. `at` is where its first luxel lies on the fine grid. */
export function shrink(rgb: Float32Array, w: number, h: number, sets: number, k: number, at: [number, number], W: number, H: number): Float32Array {
  const out = new Float32Array(W * H * sets * 3);
  // Coarse luxels lie on fine ones. Those off the edge carry on the slope there.
  const spot = (p: number, n: number): [number, number, number] => p < 0 ? [0, Math.min(1, n - 1), -p] : p > n - 1 ? [n - 1, Math.max(0, n - 2), p - n + 1] : [p, p, 0];
  for (let c = 0; c < sets; c++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [x0, x1, dx] = spot(at[0] + x * k, w), [y0, y1, dy] = spot(at[1] + y * k, h);
    for (let a = 0; a < 3; a++) { const v = (X: number, Y: number) => rgb[((c * h + Y) * w + X) * 3 + a], o = v(x0, y0); out[((c * H + y) * W + x) * 3 + a] = Math.max(0, o + (o - v(x1, y0)) * dx + (o - v(x0, y1)) * dy); }
  }
  return out;
}
/** The worst and the usual difference on screen between fine luxels and what the game shows from the coarse ones. */
export function apart(rgb: Float32Array, w: number, h: number, sets: number, small: Float32Array, k: number, at: [number, number], W: number, H: number, limit = Infinity): { worst: number; usual: number } {
  let worst = 0, sum = 0;
  for (let c = 0; c < sets; c++) for (let y = 0; y < h; y++) {
    const v = Math.min(H - 1, Math.max(0, (y - at[1]) / k)), y0 = Math.min(H - 1, Math.floor(v)), y1 = Math.min(H - 1, y0 + 1), fy = v - y0;
    for (let x = 0; x < w; x++) {
      const u = Math.min(W - 1, Math.max(0, (x - at[0]) / k)), x0 = Math.min(W - 1, Math.floor(u)), x1 = Math.min(W - 1, x0 + 1), fx = u - x0;
      for (let a = 0; a < 3; a++) {
        const s = (X: number, Y: number) => small[((c * H + Y) * W + X) * 3 + a], got = (s(x0, y0) * (1 - fx) + s(x1, y0) * fx) * (1 - fy) + (s(x0, y1) * (1 - fx) + s(x1, y1) * fx) * fy, d = Math.abs(seen(got) - seen(rgb[((c * h + y) * w + x) * 3 + a]));
        if (d > worst) { worst = d; if (worst > limit) return { worst, usual: worst }; }
        sum += d * d;
      }
    }
  }
  return { worst, usual: Math.sqrt(sum / (w * h * sets * 3)) };
}

/** Keeps each flat face on the widest grid that looks the same, up to `most` times as wide. Gives the map whose faces fit the light. */
export function coarsen(b: Bsp, range: Range, light: FaceLight[], frames: (FaceFrame | null)[], most = 4, room = ROOM): { bsp: Bsp; light: FaceLight[]; kept: number } {
  if (b.version === 25) return { bsp: b, light, kept: light.length };
  const lump = range === 'hdr' && b.lumps[LUMP.FACES_HDR].data.length ? LUMP.FACES_HDR : LUMP.FACES, F = faces(b, lump), T = texinfos(b), made = new Map<string, number>(), same = (t: TexInfo) => [...t.light, ...t.tex, t.flags, t.texdata].map(Math.fround).join(), have = new Map(T.map((t, i) => [same(t), i]));
  const bytes = (w: number, h: number, l: FaceLight) => l.styles.length * (4 + w * h * l.sets * 4), ways = [4, 2].filter((k) => k <= most);
  interface Way { k: number; mins: [number, number]; W: number; H: number; at: [number, number]; worst: number; usual: number }
  const plan = light.map((l) => {
    const f = frames[l.face], face = F[l.face], t = T[face.texinfo], S = t.light.slice(0, 3);
    // Displacements spread their luxels in a way of their own, and a texture seen edge on places none.
    if (!f || face.dispinfo >= 0 || S.some((v, i) => Math.abs(v - f.toS[i]) > 1e-6)) return [];
    // From the grid itself, since brush entities have been moved to where they stand.
    const u = f.poly.map((p) => dot(f.toS as unknown as Vec3, p) + f.toS[3] + face.mins[0]), v = f.poly.map((p) => dot(f.toT as unknown as Vec3, p) + f.toT[3] + face.mins[1]);
    return ways.map((k): Way => {
      const lo = [u, v].map((x) => Math.floor(Math.min(...x) / k + 1e-3)) as [number, number], hi = [u, v].map((x, i) => Math.max(lo[i], Math.ceil(Math.max(...x) / k - 1e-3))), W = hi[0] - lo[0] + 1, H = hi[1] - lo[1] + 1, at: [number, number] = [lo[0] * k - face.mins[0], lo[1] * k - face.mins[1]];
      let worst = 0, usual = 0;
      if (W * H >= l.w * l.h) worst = Infinity;
      else for (const s of l.styles) { const d = apart(s.rgb, l.w, l.h, l.sets, shrink(s.rgb, l.w, l.h, l.sets, k, at, W, H), k, at, W, H); worst = Math.max(worst, d.worst); usual = Math.max(usual, d.usual); }
      return { k, mins: lo, W, H, at, worst, usual };
    });
  });
  const pick = (ease: number) => plan.map((w) => w.find((x) => x.worst <= WORST * ease && x.usual <= USUAL * ease)), size = (p: (Way | undefined)[]) => light.reduce((n, l, i) => n + bytes(p[i]?.W ?? l.w, p[i]?.H ?? l.h, l), 0);
  // A huge map gives up its finest shadows, the faintest first.
  let ease = 1, chosen = pick(1);
  while (size(chosen) > room && ease < 64) chosen = pick(ease *= 1.3);
  let kept = 0;
  const out = light.map((l, i): FaceLight => {
    const w = chosen[i], f = F[l.face]; if (!w) { kept++; return l; }
    const key = `${f.texinfo}/${w.k}`; let n = made.get(key);
    if (n === undefined) { const t = T[f.texinfo], x: TexInfo = { ...t, light: t.light.map((v) => v / w.k) }, id = same(x); n = have.get(id); if (n === undefined) { n = T.push(x) - 1; have.set(id, n); } made.set(key, n); }
    f.texinfo = n; f.mins = w.mins; f.size = [w.W - 1, w.H - 1];
    return { ...l, w: w.W, h: w.H, styles: l.styles.map((s) => ({ ...s, rgb: shrink(s.rgb, l.w, l.h, l.sets, w.k, w.at, w.W, w.H) })) };
  });
  // Texinfo numbers are 16 bits, and vbsp itself stops at 12288.
  if (T.length > 12288) return { bsp: b, light, kept: light.length };
  return { bsp: withLumps(b, { [lump]: { data: packFaces(b, F, b.lumps[lump].data) }, [LUMP.TEXINFO]: { data: packTexinfos(T) } }), light: out, kept };
}
