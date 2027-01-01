import { type DAttr, type DEl, type Dmx, type DVal, KIND, readDMX } from './dmx';
import type { POp, PSystem, PVal } from './pcf';
import type { Setting } from './effectparts';

/** The kinds of parts an effect is made of, in the order they work. */
export const LISTS = ['emitters', 'initializers', 'operators', 'forces', 'constraints', 'renderers'] as const;
export type List = (typeof LISTS)[number];
const SYSTEM = 'DmeParticleSystemDefinition', low = (s: string) => s.toLowerCase(), fresh = () => crypto.getRandomValues(new Uint8Array(16));
export const attr = (e: DEl | undefined, key: string): DAttr | undefined => e?.at.find((a) => low(a.key) === low(key));
const refs = (e: DEl | undefined, key: string): number[] => { const a = attr(e, key); return a?.kind === KIND.els ? (a.value as number[]) : []; };
/** Places of the effects in the file. */
export const effectsIn = (f: Dmx): number[] => f.els.flatMap((e, i) => (e.type === SYSTEM ? [i] : []));
export const partsOf = (f: Dmx, i: number, list: List) => refs(f.els[i], list).filter((x) => f.els[x]);
export const workOf = (e: DEl) => String(attr(e, 'functionName')?.value ?? e.name);
const swap = (f: Dmx, i: number, e: DEl): Dmx => ({ ...f, els: f.els.map((x, k) => (k === i ? e : x)) });
/** Changes one value of an element. Null takes it out, so the game's own default counts again. */
export function setAttr(f: Dmx, i: number, key: string, kind: number, value: DVal | null): Dmx {
  const e = f.els[i]; if (!e) return f; const k = e.at.findIndex((a) => low(a.key) === low(key));
  return swap(f, i, { ...e, at: value === null ? e.at.filter((_, n) => n !== k) : k < 0 ? [...e.at, { key, kind, value }] : e.at.map((a, n) => (n === k ? { ...a, kind: a.kind === kind ? kind : a.kind, value } : a)) });
}
/** Leaves out what nothing points to any more. */
function tidy(f: Dmx): Dmx {
  const on = new Set<number>(), go = [0]; while (go.length) { const i = go.pop()!; if (on.has(i) || !f.els[i]) continue; on.add(i); for (const a of f.els[i].at) if (a.kind === KIND.els) go.push(...(a.value as number[])); else if (a.kind === KIND.el) go.push(a.value as number); }
  if (on.size === f.els.length) return f; const to = new Map([...on].sort((a, b) => a - b).map((o, n) => [o, n])), at = (x: number) => to.get(x) ?? -1;
  return { ...f, els: f.els.filter((_, i) => on.has(i)).map((e) => ({ ...e, at: e.at.map((a) => (a.kind === KIND.els ? { ...a, value: (a.value as number[]).filter((x) => x < 0 || to.has(x)).map(at) } : a.kind === KIND.el ? { ...a, value: at(a.value as number) } : a)) })) };
}
const setRefs = (f: Dmx, i: number, key: string, l: number[]) => setAttr(f, i, key, KIND.els, l);
export function addPart(f: Dmx, i: number, list: List, name: string, start: Setting[]): Dmx {
  const e: DEl = { type: 'DmeParticleOperator', name, id: fresh(), at: [{ key: 'functionName', kind: KIND.string, value: name }, ...start.map(([key, kind, value]) => ({ key, kind, value }))] }, g = { ...f, els: [...f.els, e] };
  return setRefs(g, i, list, [...refs(f.els[i], list), f.els.length]);
}
/** Takes a part, or an effect inside the effect, out of its list. */
export const dropPart = (f: Dmx, i: number, list: List | 'children', part: number) => tidy(setRefs(f, i, list, refs(f.els[i], list).filter((x) => x !== part)));
export function movePart(f: Dmx, i: number, list: List | 'children', part: number, by: number): Dmx { const l = [...refs(f.els[i], list)], a = l.indexOf(part), b = a + by; if (a < 0 || b < 0 || b >= l.length) return f; [l[a], l[b]] = [l[b], l[a]]; return setRefs(f, i, list, l); }
/** Effects that start together with this one. */
export const childrenOf = (f: Dmx, i: number) => refs(f.els[i], 'children').flatMap((x) => { const c = f.els[x], to = attr(c, 'child')?.value; return c ? [{ at: x, to: typeof to === 'number' ? to : -1, name: (typeof to === 'number' ? f.els[to]?.name : undefined) ?? c.name, delay: Number(attr(c, 'delay')?.value ?? 0) }] : []; });
/** Whether `i` plays `x`, by itself or through others. */
export function plays(f: Dmx, i: number, x: number, seen = new Set<number>()): boolean { if (i === x) return true; if (seen.has(i)) return false; seen.add(i); return childrenOf(f, i).some((c) => plays(f, c.to, x, seen)); }
export const addChild = (f: Dmx, i: number, to: number): Dmx => setRefs({ ...f, els: [...f.els, { type: 'DmeParticleChild', name: f.els[to].name, id: fresh(), at: [{ key: 'child', kind: KIND.el, value: to }, { key: 'delay', kind: KIND.float, value: 0 }] }] }, i, 'children', [...refs(f.els[i], 'children'), f.els.length]);
export const freeEffect = (f: Dmx, want: string) => { const has = new Set(f.els.filter((e) => e.type === SYSTEM).map((e) => low(e.name))); let n = want; for (let k = 2; has.has(low(n)); k++) n = `${want}_${k}`; return n; };
const join = (f: Dmx, i: number) => { const key = attr(f.els[0], 'particleSystemDefinitions')?.key ?? 'particleSystemDefinitions'; return setRefs(f, 0, key, [...refs(f.els[0], key), i]); };
/** Adds an effect that already shows something: soft puffs that rise and fade. */
export function addEffect(f: Dmx, name: string, material = 'particle/particle_smokegrenade_sc'): { file: Dmx; at: number } {
  const at = f.els.length, e: DEl = { type: SYSTEM, name, id: fresh(), at: [{ key: 'max_particles', kind: 2, value: 100 }, { key: 'material', kind: 5, value: material.replace(/\//g, '\\') + '.vmt' }] }; let g = join({ ...f, els: [...f.els, e] }, at);
  const put = (l: List, n: string, ...s: Setting[]) => { g = addPart(g, at, l, n, s); };
  put('emitters', 'emit_continuously', ['emission_rate', 3, 20]); put('initializers', 'Lifetime Random', ['lifetime_min', 3, 1], ['lifetime_max', 3, 2]); put('initializers', 'Position Within Sphere Random', ['distance_max', 3, 4], ['speed_in_local_coordinate_system_min', 10, [0, 0, 16]], ['speed_in_local_coordinate_system_max', 10, [0, 0, 32]]); put('initializers', 'Radius Random', ['radius_min', 3, 4], ['radius_max', 3, 8]); put('initializers', 'Color Random', ['color1', 8, [255, 255, 255, 255]], ['color2', 8, [200, 200, 200, 255]]); put('initializers', 'Rotation Random');
  put('operators', 'Movement Basic'); put('operators', 'Alpha Fade and Decay'); put('renderers', 'render_animated_sprites'); return { file: g, at };
}
/** A second effect with the same settings, whose parts are its own. */
export function copyEffect(f: Dmx, i: number, name: string): { file: Dmx; at: number } {
  const els = [...f.els], copy = (x: number): number => { const e = els[x]; if (!e) return x; els.push({ ...e, id: fresh() }); return els.length - 1; }, e = els[i], parts = e.at.map((a) => (a.kind === KIND.els ? { ...a, value: (a.value as number[]).map(copy) } : a)), at = els.length;
  els.push({ ...e, name, id: fresh(), at: parts }); return { file: join({ ...f, els }, at), at };
}
export function dropEffect(f: Dmx, i: number): Dmx {
  // Other effects stop playing it, and its own parts go with it.
  const key = attr(f.els[0], 'particleSystemDefinitions')?.key; let g = key ? setRefs(f, 0, key, refs(f.els[0], key).filter((x) => x !== i)) : f;
  for (const s of effectsIn(g)) for (const c of childrenOf(g, s)) if (c.to === i) g = setRefs(g, s, 'children', refs(g.els[s], 'children').filter((x) => x !== c.at)); return tidy(g);
}
export const nameEffect = (f: Dmx, i: number, name: string): Dmx => ({ ...f, els: f.els.map((e, k) => (k === i || e.type === 'DmeParticleChild' && attr(e, 'child')?.value === i ? { ...e, name } : e)) });
/** An empty file, in the form the game's own editor writes. */
export const newFile = (): Dmx => ({ ver: 5, head: '<!-- dmx encoding binary 5 format pcf 2 -->\n\0', dict: [], els: [{ type: 'DmElement', name: 'untitled', id: fresh(), at: [{ key: 'particleSystemDefinitions', kind: KIND.els, value: [] }] }] });
/** The same effects in the form the 3D view plays. */
export function playable(f: Dmx): PSystem[] {
  const vals = (e: DEl) => new Map(e.at.flatMap((a): [string, PVal][] => (a.kind === KIND.el || a.kind > 14 || a.value instanceof Uint8Array ? [] : [[low(a.key), a.value as PVal]])));
  return effectsIn(f).map((i): PSystem => { const e = f.els[i], at = vals(e), ops = (l: List) => partsOf(f, i, l).map((x): POp => ({ fn: low(workOf(f.els[x])), at: vals(f.els[x]) })); return { name: e.name, at, material: String(at.get('material') ?? 'vgui/white'), emitters: ops('emitters'), initializers: ops('initializers'), operators: ops('operators'), forces: ops('forces'), constraints: ops('constraints'), renderers: ops('renderers'), kids: childrenOf(f, i).map((c) => ({ name: c.name, delay: Math.max(0, c.delay) })) }; });
}
export const openEffects = (b: Uint8Array) => { const f = readDMX(b); if (!effectsIn(f).length && !attr(f.els[0], 'particleSystemDefinitions')) throw new Error('There are no effects in this file.'); return f; };
