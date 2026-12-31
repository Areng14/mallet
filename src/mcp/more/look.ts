import { boundsOf, Doc, isPoint, newEntity, originOf } from '../../core/doc';
import { allLinks, exposed, linksTo, missingTargets, targetsOf } from '../../core/io';
import { type Box, boxCenter, boxSize, len, matToAngles, type Vec3 } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Output, type Solid, WORLD, withKey } from '../../core/model';
import { hiddenIn } from '../../core/gates';
import { follow } from '../../core/signal';
import { geoOf } from '../../core/solid';
import { outputsOf } from '../../ui/links';
import type { Args, Claude } from '../host';
import { facing, fix, gap, glob, round, within } from '../host';
import { Say } from '../say';
import { ABOUT, INFO } from './describe';
import { aroundView, boxOf, type Inst, isInst, labelOf, look, lookEntities, nameOf, noFile, numOf, openView, partsOf, type Placed, placed, type Thing, type View, warm } from './inside';
import { marks } from './entities';
import { askedView } from './paths';

// find, inspect, trace, test_logic and map_info. They see the map with its instances in place.

const tail = (o: Output) => `${o.param ? ` (${o.param})` : ''}${Number(o.delay) ? ` after ${Number(o.delay)} s` : ''}`;
const materials = (s: Solid) => [...new Set(s.sides.map((x) => x.material.toLowerCase()))];
const IN = 'A number such as 12/34 means number 34 in the file of instance 12. find, inspect, trace, test_logic, measure and screenshot take it. To change such an object, go into the instance with open_map.';

/** One line about an object. */
function row(c: Claude, v: View, p: Placed | null, o: Obj, raw = false) {
  const id = numOf(v, p, o), kids = (raw ? null : p?.d.objects.has(o.uid) ? p.d : v.d)?.childrenOf(o.uid) ?? [], own = v.mine && v.d.objects.has(o.uid);
  const flags = own ? marks(c, o) : o.ed.shown ? {} : { hidden: true };
  if (o.kind === 'solid') { const b = raw ? geoOf(o).box : boxOf(c.ed, v, p, o), d = p?.d.objects.has(o.uid) ? p.d : v.d, h = raw ? undefined : d.objects.get(o.parent); return { id, brush: true, min: round(b.min), max: round(b.max), materials: materials(o), ...(h ? { part_of: labelOf(v, p, h) } : {}), ...flags }; }
  const f = keyOf(o, 'file') ?? keyOf(o, 'model'), b = kids.length ? boundsOf(p?.d.objects.has(o.uid) ? p.d : v.d, [o.uid], c.ed.scene.entBox) : null;
  return { id, class: classOf(o), ...(nameOf(o) ? { name: nameOf(o) } : {}), ...(b ? { min: round(b.min), max: round(b.max) } : keyOf(o, 'origin') !== undefined || !raw ? { at: round(originOf(o)) } : {}), ...(f && !f.startsWith('*') ? { file: f } : {}), ...(o.outputs.length ? { outputs: o.outputs.length } : {}), ...flags };
}
/** The map to look in: the open one, one named with `map`, or the one around an open instance. */
async function viewFor(c: Claude, a: Args): Promise<{ v: View; p: Placed; about: object } | { waiting: true }> {
  if (a.around) { if (a.map !== undefined) throw new Say('Give map or around, not both.'); const { v, p, name } = await aroundView(c.ed); return { v, p, about: { map: `${name}, which the open instance sits in. Places are given as seen from the open map. These objects cannot be changed from here.` } }; }
  if (a.map === undefined) { const v = openView(c.ed); return { v, p: placed(c.ed, v), about: {} }; }
  const v = await askedView(c, a.map); if ('waiting' in v) return v;
  await warm(c.ed, v); return { v, p: placed(c.ed, v), about: v.mine ? {} : { map: `${v.path ?? 'Another tab'}. This is not the open map, so its numbers work only with map set to it.` } };
}
const overlap = (a: Box, b: Box) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] + 0.01 && a.max[i] >= b.min[i] - 0.01), inBox = (a: Box, b: Box) => [0, 1, 2].every((i) => a.min[i] >= b.min[i] - 0.01 && a.max[i] <= b.max[i] + 0.01);
/** What an object takes up when asking whether it is in a box. A point entity is only its point. */
export const extent = (d: Doc, o: Obj, box: () => Box): Box => { if (o.kind === 'entity' && isPoint(d, o) && !isInst(o)) { const at = originOf(o); return { min: at, max: at }; } return box(); };

export async function find(c: Claude, a: Args) {
  if (a.value !== undefined && !a.key) throw new Say('value needs key: the keyvalue to compare.');
  if (a.radius !== undefined && a.near === undefined) throw new Say('radius needs near.');
  const got = await viewFor(c, a); if ('waiting' in got) return got; const { v, p, about } = got, ed = c.ed;
  const words = (a.text ?? '').toLowerCase().split(/\s+/).filter(Boolean), kind = a.kind ?? ((a.material || a.in !== undefined || a.within) && !a.class && !a.name && !a.key ? 'any' : 'entity');
  const cls = a.class && glob(a.class), name = a.name && glob(a.name), val = a.value !== undefined && glob(a.value), mat = a.material?.toLowerCase().replace(/\\/g, '/'), low = (s: string) => s.toLowerCase().replace(/\\/g, '/');
  const label = (o: Obj) => labelOf(v, p, o), things = a.in !== undefined ? look(c, v, p, a.in, 'in') : null;
  const things2 = a.near !== undefined && !(Array.isArray(a.near) && a.near.every((x: unknown) => typeof x === 'number')) ? look(c, v, p, a.near, 'near') : null;
  if (Array.isArray(a.near) && !things2 && a.near.length !== 3) throw new Say('A point needs exactly three numbers, [x, y, z].');
  const from: Box | null = things2 ? things2.map((t) => boxOf(ed, v, p, t.o)).reduce((x, y) => ({ min: x.min.map((n, i) => Math.min(n, y.min[i])) as Vec3, max: x.max.map((n, i) => Math.max(n, y.max[i])) as Vec3 })) : a.near !== undefined ? { min: a.near as Vec3, max: a.near as Vec3 } : null, mine = new Set(things2?.map((t) => t.o.uid));
  if (a.within && [0, 1, 2].some((i) => a.within.min[i] > a.within.max[i])) throw new Say('within: max must not be below min on any axis.');
  // What to look through: the map itself, or what is inside the given things.
  let own: Obj[] = [...v.d.objects.values()], more: Thing[] = [];
  const inside = (l: Inst[]): Thing[] => { const all = new Set(l); for (const i of p.insts) if (i.up && all.has(i.up)) all.add(i); return [...partsOf(p, l).map((part) => ({ o: p.d.objects.get(part.uid) ?? part.raw, part })), ...[...all].filter((i) => !l.includes(i)).map((inst) => ({ o: inst.e, inst }))]; };
  if (things) {
    const uids = v.d.leaves(things.filter((t) => !t.part && !t.inst?.up).map((t) => t.o.uid)); own = own.filter((o) => uids.has(o.uid)); if (things.length === 1 && own.length + (things[0].inst ? 1 : 0) > 1) own = own.filter((o) => o.uid !== things[0].o.uid || o.kind === 'solid');
    const l = things.flatMap((t) => (t.inst ? [t.inst] : [])), bad = l.find((i) => !i.data); if (bad && things.length === 1) throw new Say(noFile(label(bad.e), bad));
    more = [...inside(l), ...things.filter((t) => t.part).flatMap((t) => [t, ...[...p.d.kids.get(t.o.uid) ?? []].map((u) => ({ o: p.d.objects.get(u)!, part: p.where.get(u) }))])];
    more = [...new Map(more.map((t) => [t.o.uid, t])).values()];
  } else if (a.inside_instances) more = inside(p.insts.filter((i) => !i.up));
  const l: { t: Thing; o: Obj; far: number }[] = []; let partly = 0;
  for (const t of [...own.map((o): Thing => ({ o })), ...more]) {
    const deep = !!t.part || !!t.inst?.up, raw = t.part?.raw ?? t.inst?.raw, o = a.raw && raw ? raw : t.o, d = deep ? p.d : v.d;
    if (kind !== 'any' && (o.kind === 'solid') !== (kind === 'brush')) continue;
    if (o.kind === 'solid') {
      if (cls || name || a.key) continue; if (a.within && o.parent !== WORLD && kind !== 'brush') continue;
      if (mat && !o.sides.some((s) => low(s.material).includes(mat))) continue;
      if (words.length) { const x = o.sides.map((s) => s.material).join(' ').toLowerCase(); if (!words.every((w: string) => x.includes(w))) continue; }
    } else {
      if (cls && !cls(classOf(o))) continue;
      // An inner object goes by its name in the game and by the one in its file.
      if (name && !name(nameOf(o)) && !(raw && (name(nameOf(raw)) || name(nameOf(t.o))))) continue;
      if (a.key) { const x = keyOf(o, a.key); if (x === undefined || (val && !val(x))) continue; }
      if (mat && !d.childrenOf(t.o.uid).some((k) => k.sides.some((s) => low(s.material).includes(mat)))) continue;
      if (words.length) { const x = [...o.keys, ...(raw as Entity | undefined)?.keys ?? []].map(([k, y]) => k + ' ' + y).join(' ').toLowerCase(); if (!words.every((w: string) => x.includes(w))) continue; }
    }
    if (a.within) { const b = extent(d, t.o, () => boxOf(ed, v, p, t.o)); if (!inBox(b, a.within)) { if (!overlap(b, a.within)) continue; if (!a.within.touching) { partly++; continue; } } }
    let far = 0;
    if (from) { if (mine.has(o.uid)) continue; far = len(gap(from, boxOf(ed, v, p, t.o))); if (far > (a.radius ?? 512)) continue; }
    l.push({ t, o, far });
  }
  if (from) l.sort((x, y) => x.far - y.far);
  const extra = { ...about, ...(partly ? { partly_inside: `${partly} more reach out of the box. Set touching to get those too.` } : {}), ...(p.note && (things || a.inside_instances) ? { note: p.note } : {}), ...(a.inside_instances && p.missing.length ? { files_not_found: p.missing.slice(0, 20) } : {}) };
  const def = (e: Entity, k: string) => ed.lib.cls(classOf(e))?.props.find((x) => x.name.toLowerCase() === k.toLowerCase())?.def, num = (o: Obj) => numOf(v, p, o);
  if (a.count_by) {
    const by = new Map<string, Obj[]>(); for (const { o } of l) if (o.kind === 'entity') { const w = keyOf(o, a.count_by), s = w ?? (def(o, a.count_by) ? `(not set, so ${def(o, a.count_by)})` : '(not set)'); (by.get(s) ?? by.set(s, []).get(s)!).push(o); }
    const some = [...by].sort((x, y) => y[1].length - x[1].length), at = a.offset ?? 0, cut = some.slice(at, at + (a.limit ?? 50));
    return { ...extra, found: l.length, different_values: some.length, ...(some.length > at + cut.length ? { more: `Use offset ${at + cut.length} for the rest.` } : {}), [a.count_by]: cut.map(([value, es]) => ({ value: value.slice(0, 200), count: es.length, ids: es.slice(0, 30).map((o) => num(o)) })) };
  }
  const at = a.offset ?? 0, some = l.slice(at, at + Math.min(a.limit ?? (a.full ? 20 : 50), a.full ? 60 : 500));
  const show = (o: Obj) => (a.show && o.kind === 'entity' ? { keys: Object.fromEntries((a.show as string[]).map((k) => { const w = keyOf(o, k), q = def(o, k); return [k, w ?? (q ? `${q} (default)` : null)]; })) } : {});
  const objects: object[] = []; let size = 0;
  for (const { t, o, far } of some) {
    const r = { ...(a.full ? await full(c, v, p, t, !!a.raw) : { ...row(c, v, p, a.raw ? o : t.o, !!a.raw && t.o !== o), ...show(t.o) }), ...(a.raw && o !== t.o ? { id: num(t.o) } : {}), ...(from ? { distance: Math.round(far) } : {}) };
    objects.push(r); size += JSON.stringify(r).length; if (size > 60000) break; // More than this is no use in one answer.
  }
  const gone = l.length > at + objects.length;
  return { ...extra, found: l.length, ...(gone ? { more: `Use offset ${at + objects.length} for the rest.` } : {}), ...(l.length ? {} : cls ? { note: v.d.entities().some((e) => cls(nameOf(e))) ? 'No entity has that class, but some have it as their name. Use name.' : `No entity in this map has that class${!a.inside_instances && !things && p.where.size ? ', but instances were not searched. Set inside_instances for that' : ''}.` } : !a.inside_instances && !things && p.where.size && !a.within ? { note: 'What is inside instances was not searched. Set inside_instances for that.' } : {}), objects, ...(some.some(({ t }) => t.part || t.inst?.up) && v.mine ? { numbers: IN } : {}) };
}

/** Everything about one object, wherever it is. */
async function full(c: Claude, v: View, p: Placed, t: Thing, raw: boolean): Promise<object> {
  const ed = c.ed, deep = t.part ?? (t.inst?.up ? t.inst : undefined), id = numOf(v, p, t.o), file = raw && deep ? deep.raw : null, o = file ?? t.o, label = (x: Obj) => labelOf(v, p, x);
  const more = v.mine && !deep ? Object.assign({}, ...await Promise.all(ABOUT.map((f) => f(c, o)))) : {}, head = { ...(v.mine && !deep ? c.brief(o) : row(c, v, p, o, !!file)), id };
  if (o.kind === 'solid') { const g = geoOf(o); return { ...head, valid: g.valid, faces: o.sides.map((s, i) => ({ side: s.id, faces: facing(g.planes[i].n), material: s.material, texture_scale: [s.u.scale, s.v.scale], ...(s.disp ? { terrain: true } : {}) })), ...more }; }
  const miss = missingFor(p), flat = p.d.objects.get(o.uid) as Entity | undefined, kids = deep ? p.d.childrenOf(t.o.uid) : v.d.childrenOf(o.uid), known = flat && !file, b = boxOf(ed, v, p, t.o);
  const made = p.outs.get(t.o.uid), src = deep && !file ? flat?.outputs ?? o.outputs : o.outputs;
  const outputs = src.map((q, i) => {
    const to = file ? [] : known && !deep ? made?.[i] ?? [q] : [q], es = known ? to.flatMap((x) => targetsOf(p.d, flat, x)) : [], bad = known && to.map(miss).find(Boolean);
    return { number: i + 1, output: q.name, to: q.target, input: q.input, ...(q.param ? { parameter: q.param } : {}), ...(Number(q.delay) ? { delay: Number(q.delay) } : {}), ...(Number(q.times) === 1 ? { once: true } : Number(q.times) > 1 ? { times: Number(q.times) } : {}), ...(file ? {} : { reaches: es.slice(0, 6).map(label), ...(es.length > 6 ? { reaches_more: es.length - 6 } : {}) }), ...(bad ? { broken: bad } : {}) };
  });
  const inn = known ? linksTo(p.d, flat).filter((x) => x.o.target) : [], inst = t.inst ?? undefined;
  return { ...head, ...(file ? {} : { bounds: { min: round(b.min), max: round(b.max) } }), keys: Object.fromEntries(o.keys), outputs, ...(file ? {} : { triggered_by: inn.slice(0, 30).map((q) => `${label(q.from)} ${q.o.name} > ${q.o.input}`), ...(inn.length > 30 ? { more_triggers: inn.length - 30 } : {}) }), ...(kids.length ? { brushes: kids.slice(0, 40).map((k) => numOf(v, p, k)), ...(kids.length > 40 ? { more_brushes: kids.length - 40 } : {}) } : {}), ...(inst ? { instance: holds(v, p, inst) } : {}), ...more };
}
/** Why a target cannot be found, in words. Things in an instance whose file is missing are only unknown. */
function missingFor(p: Placed) { const f = missingTargets(p.d); return (o: Output): string | null => (f(o) ? `Nothing is named ${o.target || '(empty)'}.` : null); }
/** What an instance holds, in short. */
function holds(v: View, p: Placed, i: Inst) {
  if (!i.data) return i.odd ? 'Not followed any further, because the file holds itself or there is too much in it.' : i.file ? 'The instance file was not found.' : 'No file is set.';
  const x = exposed(i.data), es = i.parts.filter((q) => q.raw.kind === 'entity' && !/^func_instance_parms$/i.test(classOf(q.raw))), more = p.insts.filter((q) => q.up === i), users = p.insts.filter((q) => q !== i && q.data === i.data).length;
  return { ...(i.name !== nameOf(i.e) ? { name_in_game: i.name } : {}), passes_in: x.inputs, passes_out: x.outputs, holds: { entities: es.length, brushes: i.parts.filter((q) => q.raw.kind === 'solid').length, instances: more.length }, ...(users ? { same_file_used: `${users + 1} times in this map` } : {}),
    entities: es.slice(0, 60).map((q) => { const e = p.d.objects.get(q.uid) as Entity | undefined ?? q.raw as Entity; return { id: v.pre + q.key, class: classOf(e), ...(nameOf(e) ? { name: nameOf(e) } : {}), at: round(originOf(e)), ...(e.outputs.length ? { outputs: e.outputs.slice(0, 12).map((o) => `${o.name} > ${o.target} ${o.input}${tail(o)}`), ...(e.outputs.length > 12 ? { more_outputs: e.outputs.length - 12 } : {}) } : {}) }; }), ...(es.length > 60 ? { more_entities: es.length - 60 } : {}), ...(more.length ? { instances: more.slice(0, 30).map((q) => ({ id: v.pre + q.key, ...(nameOf(q.e) ? { name: nameOf(q.e) } : {}), file: q.file, at: round(originOf(q.e)) })) } : {}),
    next: `Names and places are as in this map; set raw to see the file's own. inspect "${v.pre}${es[0]?.key ?? i.key + '/7'}" reads one of them, and find with in: "${v.pre}${i.key}" and full lists everything, brushes too.` };
}
export async function inspect(c: Claude, a: Args) {
  const d = c.d;
  if (a.target === 'world' && a.map === undefined) return { map_properties: Object.fromEntries(d.meta.world), outputs: d.meta.worldOutputs.length };
  const got = await viewFor(c, a); if ('waiting' in got) return got; const { v, p, about } = got;
  if (a.target === 'world') return { ...about, map_properties: Object.fromEntries(v.d.meta.world), outputs: v.d.meta.worldOutputs.length };
  const l = look(c, v, p, a.target); if (l.length > 20) throw new Say(`That is ${l.length} objects. inspect reads up to 20 at a time; use find for an overview, or find with full to page through them.`);
  const out: object[] = []; for (const t of l) out.push(await full(c, v, p, t, !!a.raw));
  const r = out.length === 1 ? out[0] : out; return Object.keys(about).length ? { ...about, objects: out } : r;
}

/** Entities joined by a key instead of an output: a listener and its branches, a child and its parent. */
export function keyLinks(c: Claude, d: Doc): { from: Entity; key: string; to: Entity }[] {
  const by = new Map<string, Entity[]>(), out: { from: Entity; key: string; to: Entity }[] = [], es = d.entities();
  for (const e of es) { const n = nameOf(e).toLowerCase(); if (n) (by.get(n) ?? by.set(n, []).get(n)!).push(e); }
  for (const e of es) for (const p of c.ed.lib.cls(classOf(e))?.props ?? []) if (/^(target_destination|target_name_or_class|filterclass)$/.test(p.type)) for (const t of by.get((keyOf(e, p.name) ?? '').split(',')[0].toLowerCase()) ?? []) if (t !== e) out.push({ from: e, key: p.name, to: t });
  return out;
}
const lostNote = (p: Placed) => ({ ...(p.missing.length ? { files_not_found: p.missing.slice(0, 20) } : {}), ...(p.note ? { instances_note: p.note } : {}) });
export function trace(c: Claude, a: Args) {
  const v = openView(c.ed), p = placed(c.ed, v), d = p.d, picked = look(c, v, p, a.target), start = lookEntities(c, v, p, a.target), depth = a.depth ?? 6, label = (e: Obj) => labelOf(v, p, e); if (!start.length) throw new Say('There are no entities in that instance.');
  const all = allLinks(d).map((l) => ({ ...l, to: targetsOf(d, l.from, l.o) })), keyed = keyLinks(c, d), miss = missingFor(p), whole = picked.some((t) => t.inst?.data), res: Record<string, unknown> = { start: picked.map((t) => label(t.o)) }; let deep = start.some((e) => p.where.has(e.uid));
  const state = (e: Entity) => (/^(1|yes|true)$/i.test(keyOf(e, 'StartDisabled') ?? '') ? ' [starts disabled]' : /^1$/.test(keyOf(e, 'startlocked') ?? '') ? ' [starts locked]' : '');
  const say = (l: (typeof all)[number], to: string) => `${label(l.from)}${state(l.from)} ${l.o.name} > ${to} ${l.o.input}${tail(l.o)}${Number(l.o.times) === 1 ? ', once only' : ''}`;
  for (const way of a.direction === 'both' ? ['back', 'forward'] : [a.direction ?? 'back']) {
    const seen = new Set(start.map((e) => e.uid)), steps: string[][] = []; let edge = start, lines = 0, cut = false;
    for (let i = 0; i < depth && edge.length && !cut; i++) {
      const now: string[] = [], next = new Map<number, Entity>(), on = new Set(edge.map((e) => e.uid)), go = (e: Entity) => { if (!seen.has(e.uid)) { seen.add(e.uid); next.set(e.uid, e); if (p.where.has(e.uid)) deep = true; } };
      // From a whole instance, the first step is only what crosses its edge.
      const within = (l: (typeof all)[number]) => whole && !i && on.has(l.from.uid) && l.to.length > 0 && l.to.every((e) => on.has(e.uid));
      for (const l of all) {
        if (way === 'back') { const t = l.to.filter((e) => on.has(e.uid)); if (!t.length || within(l) || (whole && !i && on.has(l.from.uid))) continue; now.push(say(l, l.to.length > 1 ? `${l.o.target} (${l.to.length} entities)` : label(t[0]) + state(t[0]))); go(l.from); }
        else if (on.has(l.from.uid) && !within(l)) { now.push(say(l, l.to.length === 1 ? label(l.to[0]) + state(l.to[0]) : l.to.length ? `${l.o.target} (${l.to.length} entities)` : miss(l.o) ? `${l.o.target || 'nothing'} [BROKEN: no such entity]` : l.o.target)); l.to.slice(0, 40).forEach(go); }
      }
      for (const k of keyed) if (!(whole && !i && on.has(k.from.uid) && on.has(k.to.uid)) && (/^branch\d+$/i.test(k.key) ? on.has((way === 'back' ? k.from : k.to).uid) : on.has(k.from.uid) || (way === 'forward' && on.has(k.to.uid)))) { now.push(`${label(k.from)} has ${k.key} = ${label(k.to)}`); if (/^branch\d+$/i.test(k.key)) go(way === 'back' ? k.to : k.from); }
      if (!now.length) break;
      if (lines + now.length > 200) { now.length = 200 - lines; cut = true; }
      lines += now.length; steps.push(now); edge = [...next.values()];
    }
    res[way] = steps.length ? steps.map((x, i) => ({ step: i + 1, connections: x })) : way === 'back' ? 'Nothing fires at it.' : 'It does not fire at anything.';
    if (cut) res.note = 'Cut off at 200 connections. Use a smaller depth.'; else if (edge.length && steps.length === depth) res.note = `There is more after ${depth} steps. Use a larger depth to go on.`;
  }
  return { ...res, ...(deep ? { instances: `${whole ? 'Connections that stay inside the instance are left out of the first step. ' : ''}${IN}` } : {}), ...lostNote(p) };
}

export function testLogic(c: Claude, a: Args) {
  const v = openView(c.ed), p = placed(c.ed, v), d = p.d, label = (e: Obj) => labelOf(v, p, e), stage = new Doc(), firing: { e: Entity; i: number; at: number }[] = []; let at = -1;
  const events = a.events.map((x: Args, i: number) => within(`Event ${i + 1}`, () => {
    // What an instance sends out comes from something inside it.
    const m = /^(?:instance:)?([^;]+);(.+)$/i.exec(x.output), picked = m ? look(c, v, p, x.entity, 'entity') : [];
    let es: Entity[], want: string = x.output;
    if (m && picked.some((t) => t.inst)) { es = picked.flatMap((t) => t.inst?.parts ?? []).filter((q) => q.raw.kind === 'entity' && nameOf(q.raw).toLowerCase() === m[1].toLowerCase()).map((q) => p.d.objects.get(q.uid) as Entity).filter(Boolean); want = m[2]; if (!es.length) throw new Say(`nothing in that instance is named "${m[1]}".`); }
    else { const whole = look(c, v, p, x.entity, 'entity').find((t) => t.inst); if (whole) throw new Say(`${label(whole.o)} is an instance, which fires nothing itself. Give an entity in it, such as "${numOf(v, p, whole.o)}/7" or its name in the game, or an output such as instance:button;OnPressed.`); es = lookEntities(c, v, p, x.entity, 'entity'); }
    const names = [...new Set(es.flatMap((e) => [...outputsOf(c.ed, [e]), ...e.outputs.map((o) => o.name)]))], output = c.pickName(names, want, es, 'output');
    at = x.at ?? at + 1; let n = 0;
    for (const e of es) e.outputs.forEach((o, k) => { if (o.name.toLowerCase() === output.toLowerCase() && !(Number(o.times) > 0 && firing.filter((f) => f.e === e && f.i === k).length >= Number(o.times))) { firing.push({ e, i: k, at }); n++; } });
    return { at, text: `${es.map(label).join(', ')} ${output}`, n };
  }));
  // One stand-in entity fires every event at its time, so what each branch and counter remembers carries over.
  const uid = d.nextUid + 1, own = (e: Entity) => nameOf(e) || `__self${e.uid}`, selfs = new Set(firing.filter(({ e, i }) => /^!(self|caller)$/i.test(e.outputs[i].target)).map(({ e }) => e.uid));
  const objects = d.entities().map((e) => (selfs.has(e.uid) && !nameOf(e) ? withKey(e, 'targetname', own(e)) : e));
  const maker: Entity = { ...newEntity([['classname', '__events']]), uid, id: uid, outputs: firing.map(({ e, i, at: s }) => { const o = e.outputs[i]; return { ...o, name: 'Go', target: /^!(self|caller)$/i.test(o.target) ? own(e) : o.target, delay: String((Number(o.delay) || 0) + s) }; }) };
  // Things that fire by themselves when the map starts. They set the scene, but are only reported where they matter.
  const chosen = firing.length;
  const autos = objects.filter((e) => classOf(e).toLowerCase() === 'logic_auto'); for (const e of autos) e.outputs.forEach((o, i) => { if (/^on(mapspawn|newgame|maptransition|multinewmap)$/i.test(o.name) && !/transition/i.test(o.name)) { firing.push({ e, i, at: 0 }); maker.outputs.push({ ...o, name: 'Go' }); } });
  stage.reset({ objects: [...objects, maker], meta: d.meta });
  const go = () => follow(stage, { uid, output: 'Go' }, 2000, Math.max(120, at + 60)), run = go(), start = new Map<string, number>(), mark = (h: (typeof run.hits)[number], shift: number) => `${h.from} ${h.from === uid ? h.i - shift : h.i} ${h.at}`;
  stage.reset({ objects: [...objects, { ...maker, outputs: maker.outputs.slice(chosen) }], meta: d.meta });
  if (firing.length > chosen) for (const h of go().hits) start.set(mark(h, 0), (start.get(mark(h, 0)) ?? 0) + 1);
  const only = a.watch !== undefined ? new Set(lookEntities(c, v, p, a.watch, 'watch').map((e) => e.uid)) : null, end = new Map<number, { t: number; input: string }>();
  const all = run.hits.filter((h) => { const k = mark(h, chosen), n = h.from === uid && h.i < chosen ? 0 : start.get(k) ?? 0; if (n) start.set(k, n - 1); return !n || only; });
  const hits = all.map((h) => { const f = h.from === uid ? firing[h.i] : null, e = f ? f.e : d.objects.get(h.from) as Entity, o = e.outputs[f ? f.i : h.i]; return { h, e, o }; }).sort((x, y) => x.h.at - y.h.at || x.h.step - y.h.step);
  for (const { h, o } of hits) for (const u of h.to) { const e = d.objects.get(u) as Entity; if (e && !/^logic_|^math_/i.test(classOf(e))) end.set(u, { t: h.at, input: o.input + (o.param ? ` (${o.param})` : '') }); }
  const show = hits.filter(({ h }) => !only || h.to.some((u) => only.has(u))), miss = missingFor(p), deep = hits.some(({ h }) => [h.from, ...h.to].some((u) => p.where.has(u)));
  return {
    events: events.map((x: Args) => `${fix(x.at)} s: ${x.text}${x.n ? '' : ' [nothing is connected to this output]'}`),
    what_happens: show.slice(0, 200).map(({ h, e, o }) => `${fix(h.at)} s: ${label(e)} ${o.name} > ${h.to.length === 1 ? label(d.objects.get(h.to[0])!) : h.to.length ? `${o.target} (${h.to.length} entities)` : o.target + (miss(o) ? ' [BROKEN: no such entity]' : '')} ${o.input}${o.param ? ` (${o.param})` : ''}`), ...(show.length > 200 ? { not_shown: show.length - 200 } : {}),
    last_input_each_got: Object.fromEntries([...end].filter(([u]) => !only || only.has(u)).slice(0, 60).map(([u, x]) => [label(d.objects.get(u)!), `${x.input} at ${fix(x.t)} s`])), ...(run.hits.length > all.length ? { left_out: `${run.hits.length - all.length} things that happen at map start anyway. Use watch to see the ones that reach an entity.` } : {}), ...(run.stopped ? { note: run.stopped } : {}), ...(deep ? { instances: IN } : {}), ...lostNote(p), limits: 'Follows logic entities only. Doors, triggers and other things the running game decides end the trail.' };
}

export async function mapInfo(c: Claude) {
  const ed = c.ed, d = c.d, es = d.entities(), solids = [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid'), count = new Map<string, number>(), mats = new Map<string, number>();
  for (const e of es) count.set(classOf(e), (count.get(classOf(e)) ?? 0) + 1);
  for (const s of solids) for (const x of s.sides) mats.set(x.material.toLowerCase(), (mats.get(x.material.toLowerCase()) ?? 0) + 1);
  ed.check();
  const b = d.objects.size ? ed.bounds([...d.objects.keys()]) : null, v = ed.views[0], top = (m: Map<string, number>, n: number) => Object.fromEntries([...m].sort((x, y) => y[1] - x[1]).slice(0, n)), pr = ed.project;
  const more = Object.assign({}, ...await Promise.all(INFO.map((f) => f(c)))), up = ed.parent, sel = d.selection.size ? ed.bounds(d.selection) : null, p = es.some(isInst) ? placed(ed) : null, lost = await window.api.recoveries().catch(() => []);
  const files = new Map<string, number>(); for (const i of p?.insts ?? []) if (i.file) files.set(i.file, (files.get(i.file) ?? 0) + 1);
  return {
    file: ed.path ?? 'Not saved yet', unsaved_changes: d.dirty, game: ed.game?.name ?? 'None chosen', world_brushes: solids.filter((s) => s.parent === WORLD).length, entity_brushes: solids.filter((s) => s.parent !== WORLD).length, entities: es.length,
    bounds: b && { min: round(b.min), max: round(b.max) }, classes: top(count, 80), materials: top(mats, 30), map_properties: Object.fromEntries(d.meta.world),
    ...(p ? { instances: { placed: p.insts.filter((i) => !i.up).length, inside_those: p.insts.filter((i) => i.up).length || undefined, files: top(files, 30), more_files: files.size > 30 ? files.size - 30 : undefined, not_found: p.missing.length ? p.missing.slice(0, 20) : undefined, holding: { entities: [...p.where.values()].filter((q) => q.raw.kind === 'entity').length, brushes: [...p.where.values()].filter((q) => q.raw.kind === 'solid').length }, note: p.note } } : {}),
    selected: [...d.selection].slice(0, 20).map((u) => c.label(d.objects.get(u)!)), selected_count: d.selection.size, ...(sel ? { selected_bounds: { min: round(sel.min), max: round(sel.max), size: round(boxSize(sel)), center: round(boxCenter(sel)) } } : {}), user_camera: { at: round(v.eye), yaw: Math.round(v.yaw), pitch: Math.round(v.pitch) }, grid: ed.prefs.grid, current_material: ed.prefs.material,
    hidden_objects: ed.hidden.size || undefined, problems: { errors: ed.problems.filter((x) => x.level === 'error').length, warnings: ed.problems.filter((x) => x.level === 'warning').length }, recent_changes: d.undoSteps.slice(-8).map((s) => s.name), can_redo: d.redoSteps.length || undefined,
    ...(ed.sheets.length > 1 ? { tabs: ed.sheets.map((s, i) => ({ tab: i + 1, file: s.path ?? 'Not saved yet', ...(s.doc.dirty ? { unsaved: true } : {}), ...(s === ed.sheet ? { in_front: true } : {}) })) } : {}),
    ...(up ? { entered_from: { map: up.path, placed_at: round([up.at[3], up.at[7], up.at[11]]), angles: round(matToAngles(up.at)), note: 'The open map is an instance in that map. Use around in find and measure to see what is around it there, and open_map with back to return.' } } : {}),
    ...(pr.info ? { project: { name: pr.info.name, folder: pr.info.root, maps: pr.maps.length, files: pr.files.length } } : {}), ...(ed.away ? { in_front: pr.at ?? 'The user is looking at Settings, not at the map.' } : {}),
    recent_files: (ed.settings.recent ?? []).slice(0, 6), ...(lost.length ? { unsaved_work_kept: lost.slice(0, 5).map((r) => ({ recovery: r.id, map: r.path ?? 'Never saved', time: new Date(r.time).toISOString().slice(0, 16) })) } : {}), ...more };
}

/** The objects a form such as { inside: { min, max } } means: whole things the user can see and has not locked, as when they drag a box. */
export function inArea(c: Claude, x: unknown, d: Doc): Obj[] {
  const { touching, ...rest } = (x ?? {}) as { inside?: Box & { touching?: boolean }; touching?: boolean }, b = touching && rest.inside ? { touching, ...rest.inside } : rest.inside, num = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));
  if (!b || Object.keys(rest).length !== 1 || !num(b.min) || !num(b.max) || Object.keys(b).some((k) => !/^(min|max|touching)$/.test(k))) throw new Say('Name objects by number, name or class, or give {"inside": {"min": [x, y, z], "max": [x, y, z], "touching": true}} for everything in a box. Without touching, only what is wholly in it.');
  if (b.min.some((n, i) => n > b.max[i])) throw new Say('inside: max must not be below min on any axis.');
  const own = d === c.d, out: Obj[] = []; let partly = 0, locked = 0, dark = 0;
  for (const o of d.objects.values()) {
    if (o.kind === 'solid' && o.parent !== WORLD || (own && hiddenIn(d, o.uid))) continue; const off = own ? !c.ed.isVisible(o.uid) : !o.ed.shown;
    const e = extent(d, o, () => (own ? c.ed.bounds([o.uid]) : boundsOf(d, [o.uid], c.ed.scene.entBox))); if (!overlap(e, b)) continue;
    if (off) { if (b.touching || inBox(e, b)) dark++; } else if (!b.touching && !inBox(e, b)) partly++; else if (own && c.ed.isLocked(o.uid)) locked++; else out.push(o);
  }
  if (!out.length) throw new Say(`Nothing is wholly inside that box${partly ? `, but ${partly} ${partly === 1 ? 'object reaches' : 'objects reach'} into it. Set touching to include ${partly === 1 ? 'it' : 'them'}` : ''}${locked ? `. ${locked} in it ${locked === 1 ? 'is' : 'are'} locked by the user` : ''}${dark ? `. ${dark} in it ${dark === 1 ? 'is' : 'are'} hidden and so left out; find with within lists ${dark === 1 ? 'it' : 'them'}, and show in visibility or visgroup brings ${dark === 1 ? 'it' : 'them'} back` : ''}.`);
  return out;
}
