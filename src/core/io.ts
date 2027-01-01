import type { Doc, Tx } from './doc';
import type { Fgd } from './fgd';
import { classOf, type Entity, keyOf, type Output, withKey } from './model';
import type { MapData } from './vmf';

/** One connection: output number `i` of entity `from`. */
export interface Link { from: Entity; i: number; o: Output }
const name = (e: Entity) => keyOf(e, 'targetname') ?? '';

/** Whether a target such as `door*`, `door` or `func_door` means this entity. */
export function aimsAt(target: string, e: Entity): boolean {
  const t = target.trim().toLowerCase(), n = name(e).toLowerCase();
  if (!t) return false;
  return (n !== '' && (t.endsWith('*') ? n.startsWith(t.slice(0, -1)) : n === t)) || classOf(e).toLowerCase() === t;
}
export const allLinks = (d: Doc): Link[] => d.entities().flatMap((from) => from.outputs.map((o, i) => ({ from, i, o })));
export const linksTo = (d: Doc, e: Entity): Link[] => allLinks(d).filter((l) => aimsAt(l.o.target, e) || (l.from === e && l.o.target.toLowerCase() === '!self'));
export const targetsOf = (d: Doc, from: Entity, o: Output): Entity[] => (o.target.toLowerCase() === '!self' ? [from] : o.target ? d.named(o.target) : []);

/** Says which targets do not exist. Names built at run time or living inside an instance are given the benefit of the doubt. */
export function missingTargets(d: Doc): (o: Output) => boolean {
  const known = new Set<string>(), fixups: string[] = [];
  for (const e of d.entities()) { const n = name(e).toLowerCase(), c = classOf(e).toLowerCase(); known.add(c); if (n) { known.add(n); if (c === 'func_instance') fixups.push(n); } }
  return (o) => { const t = o.target.trim().toLowerCase(); return !t || !(known.has(t) || /^[!@$]/.test(t) || t.includes('*') || fixups.some((f) => t.startsWith(f + '-') || t.endsWith('-' + f))); };
}

/** What an instance passes in and out through its func_instance_io_proxy. */
export function exposed(m: MapData): { inputs: string[]; outputs: string[] } {
  const es = m.objects.filter((o): o is Entity => o.kind === 'entity'), px = es.filter((e) => classOf(e).toLowerCase() === 'func_instance_io_proxy');
  const names = new Set(px.map((e) => name(e).toLowerCase()).filter(Boolean)), inputs = new Set<string>(), outputs = new Set<string>();
  for (const p of px) for (const o of p.outputs) if (/^onproxyrelay$/i.test(o.name) && o.target) inputs.add(`instance:${o.target};${o.input}`);
  for (const e of es) for (const o of e.outputs) if (/^proxyrelay$/i.test(o.input) && names.has(o.target.toLowerCase()) && name(e)) outputs.add(`instance:${name(e)};${o.name}`);
  return { inputs: [...inputs].sort(), outputs: [...outputs].sort() };
}

/** A name nothing else uses, such as `relay_2` for a logic_relay. */
export function freeName(d: Doc, e: Entity, like?: string): string {
  const base = like || classOf(e).replace(/^(logic|prop|func|trigger|env|point|info|math|ambient)_/, '') || 'entity', used = new Set(d.entities().map((x) => name(x).toLowerCase()));
  for (let i = 1; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** An entity with the names it uses changed, and how many places that were. */
export function follow(e: Entity, now: (name: string) => string | undefined, fgd: Fgd | null): { e: Entity; n: number } {
  let n = 0;
  const outputs = e.outputs.map((o) => {
    const a = now(o.target), b = /^setparent$/i.test(o.input) ? now(o.param) : undefined;
    if (a === undefined && b === undefined) return o;
    n++;
    return { ...o, target: a ?? o.target, param: b ?? o.param };
  });
  let r = n ? { ...e, outputs } : e;
  for (const p of fgd?.classes.get(classOf(e).toLowerCase())?.props ?? []) {
    if (!/^(target_destination|target_name_or_class|filterclass)$/.test(p.type)) continue;
    const [head, ...rest] = (keyOf(r, p.name) ?? '').split(','), to = now(head);
    if (to !== undefined) { r = withKey(r, p.name, [to, ...rest].join(',')); n++; }
  }
  return { e: r, n };
}
/** Points everything that used an old name at the new one. Returns how many places changed. */
export function renameTarget(t: Tx, d: Doc, fgd: Fgd | null, was: string, now: string): number {
  const w = was.toLowerCase();
  let n = 0;
  for (const { uid } of d.entities()) {
    const e = t.get(uid) as Entity | undefined;
    if (!e) continue;
    const r = follow(e, (x) => (x.toLowerCase() === w ? now : undefined), fgd);
    if (r.n) { t.set(r.e); n += r.n; }
  }
  return n;
}
