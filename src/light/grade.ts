import type { Vec3 } from '../core/math';

// The colours of Mallet's look on screen: deeper contrast, a little more colour, cool shadows and warm light. The game reads a cube of 32 steps a side, red first, and draws its menus and signs on top without it.

const N = 32, CONTRAST = 0.75, PIVOT = 0.16, LIFT = 0.45, SATURATION = 1.25, SPLIT = 0.035;
const P = Math.log(0.5) / Math.log(PIVOT), ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
/** What one colour on screen becomes, each part from 0 to 1. Black and white stay. */
export function graded(c: Vec3): Vec3 {
  const m = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; if (m <= 0) return [0, 0, 0];
  // Turns around the brightness most of a dim room has, and lets go toward white, where shadows on bright walls would be lost.
  const hold = 1 - ease((m - 0.35) / 0.5), bent = m + CONTRAST * hold * (ease(m ** P) ** (1 / P) - m), 
    // The darkest places keep most of their light, or one could not find the way in them.
    k = Math.max(bent * (1 + LIFT * hold * (1 - bent) ** 2 * Math.min(1, bent / 0.12)), 0.85 * m * (1 - ease(m / 0.2)));
  const top = Math.max(...c), low = Math.min(...c);
  // Colours that are strong already, such as portals and lasers, get no more, and neither do bright walls.
  const sat = 1 + (SATURATION - 1) * hold * (1 - (top - low) / top), warm = SPLIT * (2 * Math.max(0, Math.min(1, (k - 0.05) / 0.45)) - 1) * Math.min(1, k / 0.08) * (1 - k);
  return c.map((v, i) => Math.max(0, Math.min(1, (m + (v - m) * sat) * k / m + [1, 0.15, -1][i] * warm))) as Vec3;
}
/** The same for every map, so that the game may keep one it has read already. A new name goes with new colours. */
export const GRADE = 'materials/correction/mallet_look_3.raw';
export function gradeFile(): Uint8Array {
  const o = new Uint8Array(N ** 3 * 3); let i = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) for (const v of graded([r / (N - 1), g / (N - 1), b / (N - 1)])) o[i++] = Math.round(v * 255);
  return o;
}
export const gradeKeys = (): [string, string][] => [['classname', 'color_correction'], ['origin', '0 0 0'], ['filename', GRADE], ['maxweight', '1'], ['minfalloff', '-1'], ['maxfalloff', '-1'], ['fadeInDuration', '0'], ['fadeOutDuration', '0'], ['StartDisabled', '0'], ['spawnflags', '0']];
