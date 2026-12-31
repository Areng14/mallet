import type { Doc, Tx } from './doc';
import { pasteInto } from './doc';
import type { Fgd } from './fgd';
import { flatten } from './instances';
import { classOf, type Entity, keyOf, type Obj, type Output, withKey } from './model';
import { blankMeta, type MapData } from './vmf';

// Takes instances apart: what they hold becomes part of the map, placed and named as the game would have it.

const KEPT = 'mallet_kept_instance', isInst = (o: Obj): o is Entity => o.kind === 'entity' && classOf(o).toLowerCase() === 'func_instance', nameOf = (o: Obj) => (o.kind === 'entity' ? keyOf(o, 'targetname') ?? '' : ''), low = (s: string) => s.toLowerCase();

export interface Collapsed { fresh: MapData; /** Entities outside that now fire at what was inside. */ changed: Entity[]; from: Entity[] }
/** `ask` reads an instance's file. A string says which file is missing. */
export function collapse(doc: Doc, uids: number[], ask: (file: string) => MapData | null | undefined, fgd: Fgd | null): Collapsed | string {
  const from = uids.map((u) => doc.objects.get(u)).filter((o): o is Entity => !!o && isInst(o)), mine = new Set(from.map((e) => e.uid)), used = new Set(doc.entities().map((e) => low(nameOf(e)))), groups: MapData['meta']['groups'] = [];
  for (const e of from) { const f = keyOf(e, 'file') ?? ''; if (!f || !ask(f)) return f || 'that is not set'; }
  let auto = 1; const free = () => { while ([...used].some((n) => n === `autoinstance${auto}` || n.startsWith(`autoinstance${auto}-`))) auto++; used.add(`autoinstance${auto}`); return `AutoInstance${auto}`; };
  // Other instances stay, but connections from them into these are followed.
  const objects = [...doc.objects.values()].map((o): Obj => (!isInst(o) ? o : !mine.has(o.uid) ? withKey(o, 'classname', KEPT) : nameOf(o) || Number(keyOf(o, 'fixup_style')) === 2 ? o : withKey(o, 'targetname', free())));
  // Instances inside stay instances. Each file's groups get numbers of their own.
  const read = (f: string): MapData | undefined => {
    const m = ask(f); if (!m) return undefined; const at = groups.length + 1, to = new Map(m.meta.groups.map((g, i) => [g.id, at + i])), ed = <T extends { group?: number }>(e: T): T => ({ ...e, group: e.group === undefined ? undefined : to.get(e.group) });
    groups.push(...m.meta.groups.map((g) => ({ id: to.get(g.id)!, ed: ed(g.ed) })));
    return { ...m, objects: m.objects.map((o): Obj => { const x = { ...o, ed: ed(o.ed) }; return isInst(x) ? withKey(nameOf(x) ? x : withKey(x, 'targetname', free()), 'classname', KEPT) : x; }) };
  };
  const r = flatten({ objects, meta: blankMeta() }, read, fgd), first = Math.max(0, ...doc.objects.keys()), isProxy = (o: Obj) => o.kind === 'entity' && low(classOf(o)) === 'func_instance_io_proxy';
  // Signals that went through the instance's proxy now go straight to what it passed them on to.
  const proxies = new Map<string, Output[]>(); for (const o of r.data.objects) if (o.uid > first && isProxy(o)) proxies.set(low(nameOf(o)), [...proxies.get(low(nameOf(o))) ?? [], ...(o as Entity).outputs]);
  const sum = (a: string, b: string) => String(Number(((Number(a) || 0) + (Number(b) || 0)).toFixed(4)));
  const fan = (x: Output, deep = 0): Output[] => {
    const l = deep < 16 && /^OnProxyRelay\d+$/i.test(x.input) ? proxies.get(low(x.target))?.filter((o) => low(o.name) === low(x.input)) : undefined;
    return l?.length ? l.flatMap((o) => fan({ ...x, target: o.target, input: o.input, param: o.param || x.param, delay: sum(x.delay, o.delay), times: Number(o.times) === 1 ? '1' : x.times }, deep + 1)) : /^(On)?ProxyRelay\d*$/i.test(x.input) && proxies.has(low(x.target)) ? [] : [x];
  };
  const straight = (e: Entity): Entity => ({ ...e, outputs: e.outputs.flatMap((x) => fan(x)) }), changed: Entity[] = [], fresh: Obj[] = [];
  for (const o of r.data.objects) {
    if (o.uid > first) { if (!isProxy(o)) fresh.push(o.kind !== 'entity' ? o : straight(classOf(o) === KEPT ? withKey(o, 'classname', 'func_instance') : o)); }
    else if (o.kind === 'entity') { const was = doc.objects.get(o.uid) as Entity, now = straight(o).outputs; if (JSON.stringify(now) !== JSON.stringify(was.outputs)) changed.push({ ...was, outputs: now }); }
  }
  const inside = new Set(fresh.map((o) => o.ed.group)), held = (g: number, n = 0): boolean => inside.has(g) || (n < 16 && groups.some((x) => x.ed.group === g && held(x.id, n + 1)));
  return { fresh: structuredClone({ objects: fresh, meta: { ...blankMeta(), groups: groups.filter((g) => held(g.id)) } }), changed, from };
}
/** Puts it in the map. The new objects take over the visgroups the instance was in, if it was only one. */
export function place(t: Tx, c: Collapsed): number[] {
  for (const e of c.changed) t.set(e);
  for (const e of c.from) t.remove(e.uid);
  const like = c.from.length === 1 ? c.from[0].ed.visgroups : [];
  return pasteInto(t, c.fresh, (o) => ({ ...o, ed: { ...o.ed, visgroups: [...like] } }));
}
