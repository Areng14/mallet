import { classOf, type Entity, keyOf } from './model';
import type { Told } from './start';

/** The game's own ways for a light to change, by the number in its Appearance. Each letter lasts a tenth of a second: a is dark, m is normal and z is about twice as bright. */
export const STYLES = ['m', 'mmnmmommommnonmmonqnmmo', 'abcdefghijklmnopqrstuvwxyzyxwvutsrqponmlkjihgfedcba', 'mmmmmaaaaammmmmaaaaaabcdefgabcdefg', 'mamamamamama', 'jklmnopqrstuvwxyzyxwvutsrqponmlkj', 'nmonqnmomnmomomno', 'mmmaaaabcdefgmmmmaaaammmaamm', 'mmmaaammmaaammmabcdefaaaammmmabcdefmmmaaaa', 'aaaaaaaazzzzzzzz', 'mmamammmmammamamaaamammma', 'abcdefghijklmnopqrrqponmlkjihgfedcba', 'mmnnmmnnnmmnn'];
const letter = (s: string, i: number) => (s.charCodeAt(i) - 97) / 12;
/** How bright a light is at a moment, 1 being normal. */
export const levelAt = (beat: string, seconds: number) => letter(beat, Math.floor(seconds * 10) % beat.length);
const levels = (beat: string) => Array.from(beat, (_, i) => letter(beat, i));
export const meanOf = (beat: string) => levels(beat).reduce((a, b) => a + b, 0) / beat.length;
export const peakOf = (beat: string) => Math.max(...levels(beat));

/** How a light shines once the map has started. Null when it is off. `beat` is there only when its brightness changes. */
export function shineOf(e: Entity, told?: Told): { level: number; beat?: string } | null {
  const c = classOf(e).toLowerCase(), cast = c === 'env_projectedtexture', named = !!keyOf(e, 'targetname')?.trim(), n = (k: string) => parseInt(keyOf(e, k) ?? '', 10) || 0;
  if (!(told?.on ?? (cast ? (parseInt(keyOf(e, 'spawnflags') ?? '1', 10) & 1) > 0 : !(named && n('spawnflags') & 1)))) return null;
  // The game removes lights without a name when it starts, and a custom pattern with them.
  const own = told?.pattern ?? (named || cast ? keyOf(e, 'pattern') : undefined), beat = (own ?? '').trim().toLowerCase().replace(/[^a-z]/g, '') || STYLES[n('style') || (named ? n('defaultstyle') : 0)] || 'm', top = peakOf(beat);
  if (!(top > 0)) return null;
  return /^(.)\1*$/.test(beat) ? { level: top } : { level: 1, beat };
}
