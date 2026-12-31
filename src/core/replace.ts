import type { Entity, Obj } from './model';

const low = (m: string) => m.toLowerCase().replace(/\\/g, '/');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export interface Swap { find: string; to: string; /** Finds it inside longer values too. */ part: boolean }
const swapper = ({ find, to, part }: Swap) => { const f = find.trim(), re = f ? new RegExp(part ? escape(f) : `^${escape(f)}$`, 'gi') : null; return (v: string) => (re ? v.replace(re, () => to) : v); };

/** Changes materials on faces, and the pictures of overlays and decals. Only what changed comes back. */
export function replaceMaterial(objects: Iterable<Obj>, s: Swap): { objects: Obj[]; count: number } {
  const f = swapper({ ...s, find: low(s.find), to: s.to }), out: Obj[] = []; let count = 0; const turn = (m: string) => { const a = low(m), b = f(a); return b === a ? m : b; };
  for (const o of objects) {
    if (o.kind === 'solid') { let n = 0; const sides = o.sides.map((x) => { const m = turn(x.material); if (m === x.material) return x; n++; return { ...x, material: m }; }); if (n) { count += n; out.push({ ...o, sides }); } } else {
      const c = o.keys.find(([k]) => k === 'classname')?.[1].toLowerCase() ?? '', key = c === 'infodecal' ? 'texture' : c.startsWith('info_overlay') ? 'material' : ''; if (!key) continue;
      let n = 0; const keys = o.keys.map(([k, v]) => { const m = k.toLowerCase() === key ? turn(v) : v; if (m !== v) n++; return [k, m] as [string, string]; }); if (n) { count += n; out.push({ ...o, keys }); }
    }
  }
  return { objects: out, count };
}
const mdl = (m: string) => low(m.trim());
/** Changes models wherever an entity names one. */
export function replaceModel(ents: Iterable<Entity>, s: Swap): { objects: Entity[]; count: number } {
  const f = swapper({ ...s, find: mdl(s.find), to: s.to.trim() }), out: Entity[] = []; let count = 0;
  for (const e of ents) { let n = 0; const keys = e.keys.map(([k, v]) => { if (!/\.mdl\s*$/i.test(v)) return [k, v] as [string, string]; const a = mdl(v), b = f(a); if (b === a) return [k, v] as [string, string]; n++; return [k, b] as [string, string]; }); if (n) { count += n; out.push({ ...e, keys }); } }
  return { objects: out, count };
}
/** Every model the entities name. */
export const modelsOf = (ents: Iterable<Entity>) => [...new Set([...ents].flatMap((e) => e.keys.flatMap(([, v]) => (/\.mdl\s*$/i.test(v) ? [mdl(v)] : []))))].sort();
export type Where = 'all' | 'keys' | 'outputs';
/** Changes text in properties and outputs. The class is left alone. */
export function replaceText(ents: Iterable<Entity>, s: Swap, where: Where): { objects: Entity[]; count: number } {
  const f = swapper(s), out: Entity[] = []; let count = 0;
  for (const e of ents) {
    let n = 0; const turn = (v: string) => { const r = f(v); if (r !== v) n++; return r; };
    const keys = where === 'outputs' ? e.keys : e.keys.map(([k, v]) => [k, /^(classname|spawnflags)$/i.test(k) ? v : turn(v)] as [string, string]);
    const outputs = where === 'keys' ? e.outputs : e.outputs.map((o) => ({ ...o, target: turn(o.target), input: turn(o.input), param: turn(o.param) }));
    if (n) { count += n; out.push({ ...e, keys, outputs }); }
  }
  return { objects: out, count };
}
