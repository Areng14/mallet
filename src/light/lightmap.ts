import { type Bsp, faces, fromRGBE, LUMP, packFaces, texinfos, toRGBE, withLumps } from '../core/bsp';
import { SURF } from './luxels';
import { middle, packRGBE } from './quick';

export type Range = 'hdr' | 'ldr';
const LUMPS = { hdr: [LUMP.FACES_HDR, LUMP.LIGHTING_HDR], ldr: [LUMP.FACES, LUMP.LIGHTING] } as const;
/** One face's light: for each style, red green blue for every luxel of the flat set and then of each bump set. `sun` is Community Edition's extra four bytes a luxel. */
export interface FaceLight { face: number; w: number; h: number; sets: number; styles: { style: number; rgb: Float32Array; average: [number, number, number]; sun?: Uint8Array }[] }

export const hasLight = (b: Bsp, r: Range) => b.lumps[LUMPS[r][1]].data.length > 0;
/** Bytes of one style of one face, extras included. */
const bytesOf = (b: Bsp, texels: number, sets: number) => texels * 4 * (sets + (b.version === 25 ? 1 : 0));

/** Every lit face of a map. Fails if a face points outside the lighting lump. */
export function readLight(b: Bsp, range: Range): FaceLight[] {
  const [fl, ll] = LUMPS[range], own = faces(b, fl), F = own.length ? own : faces(b), T = texinfos(b), D = b.lumps[ll].data, out: FaceLight[] = [];
  F.forEach((f, face) => {
    if (f.lightofs < 0 || f.styles[0] === 255) return;
    const w = f.size[0] + 1, h = f.size[1] + 1, n = w * h, sets = T[f.texinfo].flags & SURF.BUMP ? 4 : 1, one = bytesOf(b, n, sets), styles = f.styles.filter((s) => s !== 255);
    if (f.lightofs + one * styles.length > D.length || f.lightofs < 4 * styles.length) throw new Error(`Face ${face} has light outside the lighting lump.`);
    out.push({ face, w, h, sets, styles: styles.map((style, i) => {
      const at = f.lightofs + one * i, rgb = new Float32Array(n * sets * 3);
      for (let k = 0; k < n * sets; k++) rgb.set(fromRGBE(D, at + k * 4), k * 3);
      return { style, rgb, average: fromRGBE(D, f.lightofs - 4 * (i + 1)), ...(b.version === 25 ? { sun: D.slice(at + n * sets * 4, at + one) } : {}) };
    }) });
  });
  return out;
}

/** The colour vrad stores for a whole face: close to the middle value of its flat luxels, not their mean. */
export function averageOf(rgb: Float32Array, luxels: number): [number, number, number] {
  const room = new Float32Array(luxels);
  return [middle(rgb, 0, luxels, room), middle(rgb, 1, luxels, room), middle(rgb, 2, luxels, room)];
}
/** Puts new light into a map. Faces not listed become unlit. Averages are written as given. */
export function writeLight(b: Bsp, range: Range, light: FaceLight[]): Bsp {
  const [fl, ll] = LUMPS[range], own = b.lumps[fl].data.length, F = faces(b, own ? fl : LUMP.FACES), T = texinfos(b), by = new Map(light.map((l) => [l.face, l]));
  let size = 0;
  for (const l of light) size += l.styles.length * (4 + bytesOf(b, l.w * l.h, l.sets));
  const D = new Uint8Array(size); let at = 0;
  F.forEach((f, i) => {
    const l = by.get(i);
    f.lightofs = -1; f.styles = [255, 255, 255, 255];
    if (!l || !l.styles.length) return;
    if (l.w !== f.size[0] + 1 || l.h !== f.size[1] + 1 || l.sets !== (T[f.texinfo].flags & SURF.BUMP ? 4 : 1)) throw new Error(`Light for face ${i} is the wrong size.`);
    if (l.styles.length > 4) throw new Error(`Face ${i} has more than four light styles.`);
    l.styles.forEach((s, k) => { f.styles[k] = s.style; toRGBE(...s.average, D, at + 4 * (l.styles.length - 1 - k)); });
    at += 4 * l.styles.length; f.lightofs = at;
    for (const s of l.styles) {
      packRGBE(s.rgb, D, at); at += s.rgb.length / 3 * 4;
      if (b.version === 25) { if (s.sun) D.set(s.sun, at); at += l.w * l.h * 4; }
    }
  });
  return withLumps(b, { [ll]: { data: D, version: 1 }, [own ? fl : LUMP.FACES]: { data: packFaces(b, F, b.lumps[own ? fl : LUMP.FACES].data) } });
}
