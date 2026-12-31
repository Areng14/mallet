import { classOf, type Entity, keyOf, type Obj } from './model';
import type { MapData } from './vmf';

export interface Parm { name: string; type: string; def: string }
/** What an instance's file says can be filled in. */
export const parmsOf = (inside: MapData): Parm[] => inside.objects.filter((o): o is Entity => o.kind === 'entity' && /^func_instance_parms$/i.test(classOf(o))).flatMap((o) => o.keys).filter(([k]) => /^parm\d+$/i.test(k)).map(([, v]) => /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(v.trim())).filter((m): m is RegExpExecArray => !!m).map((m) => ({ name: m[1], type: m[2].toLowerCase(), def: m[3] ?? '' }));
/** The values an instance gives to the $names inside its file, longest name first, so that $a does not eat the start of $ab. */
export function valuesOf(e: Entity, inside: MapData): [string, string][] {
  const two = (l: string[], r: RegExp) => l.map((v) => r.exec(v.trim())).filter((m): m is RegExpExecArray => !!m).map((m): [string, string] => [m[1].toLowerCase(), m[2]]);
  const own = inside.objects.filter((o): o is Entity => o.kind === 'entity' && /^func_instance_parms$/i.test(classOf(o))).flatMap((o) => o.keys).filter(([k]) => /^parm\d+$/i.test(k)).map(([, v]) => v), out = new Map(two(own, /^(\S+)\s+\S+\s+(.+)$/));
  // Of two for one name the last counts. ??? is what Hammer writes for one nobody filled in.
  for (const [k, v] of two(e.keys.filter(([k]) => /^replace\d+$/i.test(k)).map(([, v]) => v), /^(\S+)\s+(.+)$/)) if (v !== '???' || !out.has(k)) out.set(k, v);
  return [...out].sort((a, b) => b[0].length - a[0].length);
}
/** An instance's map with those values put in. Numbers stay the same, so objects can still be told apart. */
export function fill(d: MapData, values: [string, string][]): MapData {
  if (!values.length) return d;
  const all = new RegExp(values.map(([k]) => k.replace(/[$.*+?^{}()|[\]\\]/g, '\\$&')).join('|'), 'gi'), by = new Map(values), put = (s: string) => (s.includes('$') || !values.every(([k]) => k.startsWith('$')) ? s.replace(all, (m) => by.get(m.toLowerCase()) ?? m) : s);
  let any = false; const seen = (a: string) => { const b = put(a); if (b !== a) any = true; return b; };
  const objects = d.objects.map((o): Obj => {
    const was = any; any = false;
    const r: Obj = o.kind === 'solid' ? { ...o, sides: o.sides.map((s) => { const m = seen(s.material); return m === s.material ? s : { ...s, material: m }; }) } : { ...o, keys: o.keys.map(([k, v]): [string, string] => [k, seen(v)]), outputs: o.outputs.map((x) => ({ ...x, target: seen(x.target), input: seen(x.input), param: seen(x.param), delay: seen(x.delay) })) };
    const out = any ? r : o; any ||= was; return out;
  });
  return any ? { ...d, objects } : d;
}
/** The name of an instance's file with what it fills in, so that equal ones can share. */
export const fillKey = (e: Entity) => { const v = e.keys.filter(([k]) => /^replace\d+$/i.test(k)).map(([, v]) => v); return (keyOf(e, 'file') ?? '').toLowerCase().replace(/\\/g, '/') + (v.length ? '|' + v.join('|') : ''); };
