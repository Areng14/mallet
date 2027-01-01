import { type CueText, openCues, removeCue, setCue, setWaves } from './cuefile';
import { soundFile } from './sound';

// A soundscape is a block like a sound of a sound script, with more blocks in it: one for each thing that is heard.
export type PartKind = 'playlooping' | 'playrandom' | 'playsoundscape';
export const PARTS: PartKind[] = ['playlooping', 'playrandom', 'playsoundscape'];
/** One soundscape. Places in the text of its parts count from `open`. */
export interface ScapeText extends CueText { parts: CueText[] }
export const openScapes = (s: string): ScapeText[] | null => openCues(s)?.map((c) => ({ ...c, parts: openCues(s.slice(c.open, c.close)) ?? [] })) ?? null;
const inside = (s: string, i: number, f: (body: string) => string) => { const c = openCues(s)?.[i]; return c ? s.slice(0, c.open) + f(s.slice(c.open, c.close)) + s.slice(c.close) : s; };
/** Changes one setting of part `k` of soundscape `i`. */
export const setPart = (s: string, i: number, k: number, key: string, value: string | null) => inside(s, i, (b) => setCue(b, k, key, value));
/** The game only reads random sounds from a list, even when there is one. */
export const setPartWaves = (s: string, i: number, k: number, l: string[]) => inside(s, i, (b) => setWaves(b, k, l, /^playrandom$/i.test(openCues(b)?.[k]?.name ?? '')));
export const removePart = (s: string, i: number, k: number) => inside(s, i, (b) => removeCue(b, k));
/** Adds a part at the end. Gives the text and which part it is. */
export function addPart(s: string, i: number, kind: PartKind, what = ''): [string, number] {
  const n = s.includes('\r\n') ? '\r\n' : '\n', v = what.replace(/["\r\n]/g, ''), rows = kind === 'playlooping' ? ['"volume"\t"1"', '"pitch"\t"100"', `"wave"\t"${v}"`] : kind === 'playrandom' ? ['"time"\t"5, 15"', '"volume"\t"0.5, 1"', '"pitch"\t"95, 105"', '"position"\t"random"', '"soundlevel"\t"SNDLVL_85dB"', '"rndwave"', '{', `\t"wave"\t"${v}"`, '}'] : [`"name"\t"${v}"`, '"volume"\t"1"'];
  let at = -1; const t = inside(s, i, (b) => { at = openCues(b)?.length ?? 0; return `${b.trimEnd()}${n}\t"${kind}"${n}\t{${rows.map((r) => `${n}\t\t${r}`).join('')}${n}\t}${n}`; }); return [t, at];
}
export const addScape = (s: string, name: string) => { const n = s.includes('\n') && !s.includes('\r\n') ? '\n' : '\r\n'; return `${s.trimEnd()}${s.trim() ? n + n : ''}"${name.replace(/["\r\n]/g, '')}"${n}{${n}\t"dsp"\t"1"${n}\t"fadetime"\t"1"${n}}${n}`; };

/** Two numbers the game picks between. One number counts for both. */
export const span = (v: string | undefined, def: number, words: Record<string, number> = {}): [number, number] => { const l = (v ?? '').split(',').map((x) => words[x.trim().toUpperCase()] ?? parseFloat(x)).filter(Number.isFinite); return [l[0] ?? def, l[1] ?? l[0] ?? def]; };
type Two = [number, number];
/** What a soundscape plays. */
export interface Scape { name: string; loops: { wave: string; volume: number; pitch: number }[]; randoms: { waves: string[]; volume: Two; pitch: Two; time: Two; around: boolean }[]; scapes: { name: string; volume: number }[] }
const get = (c: CueText, k: string) => c.values.find((v) => v.key.toLowerCase() === k)?.value;
export const scapeOf = (c: ScapeText): Scape => {
  const o: Scape = { name: c.name, loops: [], randoms: [], scapes: [] };
  for (const p of c.parts) {
    const kind = p.name.toLowerCase(), volume = span(get(p, 'volume'), 1, { VOL_NORM: 1 }), pitch = span(get(p, 'pitch'), 100, { PITCH_NORM: 100, PITCH_LOW: 95, PITCH_HIGH: 120 }), waves = p.waves.filter((w) => soundFile(w));
    if (kind === 'playlooping' && waves.length) o.loops.push({ wave: waves[waves.length - 1], volume: volume[0], pitch: pitch[0] });
    else if (kind === 'playrandom' && waves.length) o.randoms.push({ waves, volume, pitch, time: span(get(p, 'time'), 10), around: /random/i.test(get(p, 'position') ?? '') });
    else if (kind === 'playsoundscape' && get(p, 'name')) o.scapes.push({ name: get(p, 'name')!, volume: volume[0] });
  }
  return o;
};
/** Every soundscape of a file, by its name in small letters. The first of a name counts. */
export function readScapes(text: string): Map<string, Scape> { const m = new Map<string, Scape>(); for (const c of openScapes(text) ?? []) { const k = c.name.toLowerCase(); if (!m.has(k)) m.set(k, scapeOf(c)); } return m; }
/** A soundscape with those it brings in, each as loud as it is asked to be. */
export function mixed(s: Scape, find: (name: string) => Scape | undefined, missing: string[] = [], over: string[] = []): Pick<Scape, 'loops' | 'randoms'> {
  const own = [...over, s.name.toLowerCase()], out = { loops: [...s.loops], randoms: [...s.randoms] };
  for (const x of s.scapes) {
    if (own.includes(x.name.toLowerCase())) continue; const k = find(x.name); if (!k) { missing.push(x.name); continue; }
    const m = mixed(k, find, missing, own), v = x.volume; out.loops.push(...m.loops.map((l) => ({ ...l, volume: l.volume * v }))); out.randoms.push(...m.randoms.map((r) => ({ ...r, volume: r.volume.map((q) => q * v) as Two })));
  }
  return out;
}
/** Names a place in the map the way soundscapes do, and reads it back. */
export const placeText = (p: number[]) => `${p.map((x) => Math.round(x * 100) / 100).join(', ')};`;
export const placeOf = (v: string): [number, number, number] => { const l = (v.match(/-?[\d.]+/g) ?? []).map(Number); return [l[0] || 0, l[1] || 0, l[2] || 0]; };
