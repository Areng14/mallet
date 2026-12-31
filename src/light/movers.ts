import { ambientIndex, ambientSamples, type Bsp, entities, fromRGBE, leafs, LUMP, models, packAmbient, texNames, toRGBE, withLumps } from '../core/bsp';
import { get, type KV } from '../core/kv';
import { add, anglesToMat, len, mul, sub, type Vec3 } from '../core/math';
import { airLight } from './cubes';
import { sightOf } from './gloss';
import { averageOf, type FaceLight, type Range, readLight, writeLight } from './lightmap';
import type { Light } from './lights';
import { bumpNormals, faceFrames, shiftFrame } from './luxels';

// Mallet's look keeps things that move as bright as the room they move in. A panel that opens shows sides that lay against the wall while the map was lit, and those are black. Cubes and players only know the light the map keeps for places in the air, which lacks the light around glowing panels that walls and fixed props get.

const MOVES = /^(func_(door|door_rotating|movelinear|tracktrain|tanktrain|train|rotating|rot_button|button|platrot|plat|physbox|physbox_multiplayer|trackchange|trackautochange)|momentary_(rot_button|door))$/i;
const vec = (s: string | undefined): Vec3 | null => { const v = (s ?? '').trim().split(/\s+/).map(Number); return v.length === 3 && v.every(Number.isFinite) ? v as Vec3 : null; }, luma = (c: ArrayLike<number>, i = 0) => 0.2126 * c[i] + 0.7152 * c[i + 1] + 0.0722 * c[i + 2];
/** Whether an entity made of brushes can leave the place it was lit in. */
export const roams = (e: KV[]) => MOVES.test(get(e, 'classname') ?? '') || /^func_/i.test(get(e, 'classname') ?? '') && !!get(e, 'parentname')?.trim();
/** How far a door or a sliding brush of this size goes, and where to. */
export function travel(e: KV[], size: Vec3): Vec3 | null {
  const c = (get(e, 'classname') ?? '').toLowerCase(), a = vec(get(e, 'movedir')); if (!a || !/^func_(door|movelinear|button)$/.test(c)) return null;
  const m = anglesToMat(a), d: Vec3 = [m[0], m[4], m[8]], n = (k: string) => parseFloat(get(e, k) ?? '') || 0;
  return mul(d, c === 'func_movelinear' ? n('movedistance') : Math.max(0, Math.abs(d[0] * size[0]) + Math.abs(d[1] * size[1]) + Math.abs(d[2] * size[2]) - n('lip')));
}
/** Light from six sides as a surface facing `n` gets it, in the numbers a lightmap has. */
const onto = (c: Vec3[], n: Vec3): Vec3 => { const o: Vec3 = [0, 0, 0]; for (let a = 0; a < 3; a++) { const s = c[a * 2 + (n[a] < 0 ? 1 : 0)]; for (let k = 0; k < 3; k++) o[k] += n[a] * n[a] * s[k] * 255; } return o; };
/** How dark a spot must be beside the air in front of it to count as hidden, and how much of a face has to be. */
const DARK = 0.05, HIDDEN = 0.5;

/** Gives the sides of moving brushes that were hidden while the map was lit the light of the room. */
export function openSides(b: Bsp, range: Range): { bsp: Bsp; sides: number } {
  const light = readLight(b, range), by = new Map(light.map((l) => [l.face, l])), M = models(b), own = b.lumps[range === 'hdr' ? LUMP.FACES_HDR : LUMP.FACES].data.length, fr = faceFrames(b, texNames(b), own ? range === 'hdr' ? LUMP.FACES_HDR : LUMP.FACES : undefined), air = airLight(b, range); let sides = 0;
  for (const e of entities(b)) {
    const m = M[Number(/^\*(\d+)$/.exec(get(e, 'model') ?? '')?.[1] ?? NaN)]; if (!m || !roams(e)) continue;
    const at = vec(get(e, 'origin')) ?? [0, 0, 0], list: { l: FaceLight; mid: Vec3; i: number }[] = [], low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = m.firstface; i < m.firstface + m.numfaces; i++) {
      const f = fr[i], l = by.get(i); if (!f || !l || f.face.dispinfo >= 0) continue; shiftFrame(f, at);
      for (const p of f.poly) for (let a = 0; a < 3; a++) { low[a] = Math.min(low[a], p[a]); high[a] = Math.max(high[a], p[a]); }
      list.push({ l, mid: f.center, i });
    }
    if (!list.length) continue;
    const front = list.map((x) => air(add(x.mid, mul(fr[x.i]!.normal, 8)))), mid = mul(add(low, high), 0.5), to = travel(e, sub(high, low)), there = to && air(add(mid, to)), seen = there ? [there] : front.filter((c): c is Vec3[] => !!c); if (!seen.length) continue;
    const room = seen[0].map((_, s) => mul(seen.reduce((q, c) => add(q, c[s]), [0, 0, 0] as Vec3), 1 / seen.length));
    list.forEach(({ l, i }, k) => {
      const f = fr[i]!, c = front[k] ?? room, n = l.w * l.h, s = l.styles.find((x) => x.style === 0); if (!s) return;
      const flat = onto(c, f.normal), full = luma(flat); let dark = 0; for (let j = 0; j < n; j++) if (luma(s.rgb, j * 3) < full * DARK) dark++;
      if (full <= 0 || dark < n * HIDDEN) return;
      const set = [flat, ...(l.sets === 4 ? bumpNormals(f, f.normal).map((d) => onto(c, d)) : [])];
      set.forEach((v, q) => { for (let j = q * n; j < (q + 1) * n; j++) if (luma(s.rgb, j * 3) < luma(v)) s.rgb.set(v, j * 3); });
      s.average = averageOf(s.rgb, n); sides++;
    });
  }
  return { bsp: sides ? writeLight(b, range, light) : b, sides };
}

/** How near a lamp counts. One leaf has few places, so the light right beside a lamp would spread over all of it. */
const NEAR = 64;
/** Adds lamps that end with the compile to the light in the air. */
export function airLamps(b: Bsp, range: Range, lamps: Light[]): Bsp {
  const [ix, al] = range === 'hdr' ? [LUMP.LEAF_AMBIENT_INDEX_HDR, LUMP.LEAF_AMBIENT_LIGHTING_HDR] : [LUMP.LEAF_AMBIENT_INDEX, LUMP.LEAF_AMBIENT_LIGHTING]; if (!lamps.length || !b.lumps[al].data.length) return b;
  const I = ambientIndex(b, ix), S = ambientSamples(b, al), L = leafs(b), clear = sightOf(b);
  L.forEach((l, i) => {
    if (l.contents & 1) return;
    const near = lamps.filter((p) => [0, 1, 2].every((a) => p.origin[a] > l.mins[a] - p.fadeEnd && p.origin[a] < l.maxs[a] + p.fadeEnd)); if (!near.length) return;
    for (let k = I[i].first; k < I[i].first + I[i].count; k++) {
      const s = S[k], at = [0, 1, 2].map((a) => l.mins[a] + (l.maxs[a] - l.mins[a]) * s.pos[a] / 255) as Vec3, sum = new Float64Array(18); let any = false;
      for (const p of near) {
        const v = sub(p.origin, at), far = len(v); if (far >= p.fadeEnd || !clear(at, p.origin)) continue;
        const d = Math.max(NEAR, far), t = Math.max(0, Math.min(1, (p.fadeEnd - far) / Math.max(1e-6, p.fadeEnd - p.fadeStart))), g = t ** 3 * (t * (t * 6 - 15) + 10) / (p.constant + p.linear * d + p.quadratic * d * d) / 255; any = true;
        for (let a = 0; a < 3; a++) { const q = Math.abs(v[a]) / Math.max(far, 1e-6) * g, o = (a * 2 + (v[a] < 0 ? 1 : 0)) * 3; for (let c = 0; c < 3; c++) sum[o + c] += p.color[c] * q; }
      }
      if (!any) continue;
      const cube = Uint8Array.from(s.cube); for (let q = 0; q < 6; q++) { const was = fromRGBE(cube, q * 4); toRGBE(was[0] + sum[q * 3], was[1] + sum[q * 3 + 1], was[2] + sum[q * 3 + 2], cube, q * 4); } s.cube = [...cube];
    }
  });
  return withLumps(b, { [al]: { data: packAmbient(S), version: b.lumps[al].version } });
}
