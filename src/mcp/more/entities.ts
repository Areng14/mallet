import { near } from './craft';
import { boundsOf, Doc, newEntity, originOf, pasteInto, transformObj, type Tx } from '../../core/doc';
import { addInput, dropInput, findGates, type Gate, GATES, gatesOf, hiddenIn, kindsFor, type Kind, makeGate, setKind, teach } from '../../core/gates';
import { commonName, gateOf, onOrOff, resolveAll } from '../../core/graph';
import { aimsAt, allLinks, exposed, freeName, linksTo, missingTargets, targetsOf } from '../../core/io';
import { applyPoint, type Box, boxCenter, boxCorners, boxSize, COMPASS, compass, aimOf, compose, emptyBox, growBox, len, rotation, sub, translation, type Vec3 } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Output, type Solid, type Visgroup, WORLD, withKey } from '../../core/model';
import { cleanName, nameOfGroup, planNames, renameGroup } from '../../core/groupname';
import { freshNames } from '../../core/prefab';
import { geoOf } from '../../core/solid';
import { type MapData, readVMF } from '../../core/vmf';
import { HIDES, OWN } from '../../ui/commands';
import { type Frame, framed } from '../../ui/graph';
import { inputsOf, outputsOf } from '../../ui/links';
import { savePrefab } from '../../view/prefabs';
import { defaultKeys } from '../../view/tools';
import { type Args, type Claude, facing, fix, glob, name as asName, quotes, round, type Run, SIDE, wait, within } from '../host';
import { guess } from '../logic';
import { type Content, Pack, Say } from '../say';
import { isInst } from './inside';
import { maySoon } from './paths';
import { loaded } from '../shot';

const low = (s: string) => s.toLowerCase(), same = (a: string, b: string) => low(a.trim()) === low(b.trim());
const some = (l: string[], n = 12) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '');
const flat = (l: Visgroup[], inside?: Visgroup): { g: Visgroup; inside?: Visgroup }[] => l.flatMap((g) => [{ g, inside }, ...flat(g.kids, g)]);

// ---- facts and rules other tools use too
/** The gate a target belongs to when it is one of the entities inside it. */
export const partOf = (c: Claude, o: Obj, d = c.d): { gate: Gate; label: string } | null => { const g = o.kind === 'entity' ? hiddenIn(d, o.uid) : undefined, m = g && d.objects.get(g.main); return g && m ? { gate: g, label: c.label(m) } : null; };
/** Why the user does not see something, or null when they do. */
export function why(c: Claude, o: Obj): string | null {
  const ed = c.ed, d = c.d; if (ed.isVisible(o.uid)) return null;
  if (ed.hidden.has(o.uid)) return 'hidden in the window for now';
  const p = partOf(c, o); if (p) return `inside the gate ${p.label}`;
  if (!o.ed.shown) { const l = flat(d.meta.visgroups).filter(({ g }) => o.ed.visgroups.includes(g.id)).map(({ g }) => g.name); return l.length ? `visgroup ${l.join(', ')}` : 'hidden in the map file'; }
  const up = o.kind === 'solid' ? d.objects.get(o.parent) : undefined; if (up && !ed.isVisible(up.uid)) return why(c, up);
  return `the user's Show filter leaves out ${ed.prefs.hide.map((h) => HIDES.find(([k]) => k === h)?.[1].toLowerCase()).filter(Boolean).join(', ')}`;
}
const locked = (c: Claude, o: Obj) => c.ed.isLocked(o.uid) || (c.ed.locked.size > 0 && [...c.d.kids.get(o.uid) ?? []].some((k) => c.ed.locked.has(k)));
/** Stops a change to things that are locked, or that would take a gate apart. */
export function guard(c: Claude, l: Obj[]) {
  const shut = l.filter((o) => locked(c, o)); if (shut.length) throw new Say(`${some(shut.map((o) => c.label(o)))} ${shut.length === 1 ? 'is' : 'are'} locked in Mallet, so nothing was changed. If the user agrees to the change, unlock with visibility first.`);
  const mine = new Set(l.map((o) => o.uid));
  for (const o of l) { const p = partOf(c, o); if (p && !mine.has(p.gate.main)) throw new Say(`${c.label(o)} is a hidden part of the ${p.gate.kind ?? 'logic'} gate ${p.label}, and changing it by itself would break the gate. Change the gate with the gate tool, or name ${p.label} instead.`); }
}
/** Stops a new name that a hidden part of a gate has. Two of one name would take the gate apart. */
export function unclaimed(c: Claude, n: string) { const e = c.d.named(n).find((x) => same(keyOf(x, 'targetname') ?? '', n) && hiddenIn(c.d, x.uid)); if (e) throw new Say(`${n} is the name of a hidden part of the gate ${partOf(c, e)!.label}, which would stop working. Use another name.`); }
/** Short facts for one object wherever objects are listed. */
export function marks(c: Claude, o: Obj): object {
  const h = why(c, o), g = o.kind === 'entity' ? gatesOf(c.d).main.get(o.uid) : undefined, p = partOf(c, o);
  return { ...(g?.made ? { gate: g.kind ?? 'logic' } : {}), ...(p ? { part_of_gate: p.label } : h ? { hidden: h } : {}), ...(locked(c, o) ? { locked: true } : {}), ...(o.ed.group !== undefined ? { group: o.ed.group } : {}) };
}
const look = (o: Obj): string => {
  if (o.kind === 'entity') return low(classOf(o)) + '|' + low(keyOf(o, 'model') ?? '').replace(/^\*.*/, '');
  const n = new Map<string, number>(); for (const s of o.sides) { const k = low(s.material); n.set(k, (n.get(k) ?? 0) + (/^tools[\\/]toolsnodraw/.test(k) ? 0 : 1)); } return '#' + ([...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '');
};
/** Whole things only: a brush stands for its entity, and a hidden part for its gate. */
function wholes(c: Claude, l: Obj[], d = c.d): Obj[] {
  const out = new Map<number, Obj>();
  for (const x of l) { let o: Obj | undefined = x; if (o.kind === 'solid' && o.parent !== WORLD) o = d.objects.get(o.parent); const p = o && partOf(c, o, d); if (p) o = d.objects.get(p.gate.main); if (o) out.set(o.uid, o); }
  return [...out.values()];
}
/** "group:5", "visgroup:Lights", "like:12" and "touching:12" as a target. Null for any other text. */
export function family(c: Claude, s: string, d = c.d): Obj[] | null {
  const m = /^(group|visgroup|like|touching|inside|connected|attached):\s*(.+)$/i.exec(s); if (!m) return null; if (!/^(g|v|l)/i.test(m[1])) { const l = near(c, low(m[1]), c.resolve(/^selected$/i.test(m[2]) ? 'selected' : m[2], 'target', d), d); if (!l.length) throw new Say(`Nothing is ${low(m[1]) === 'touching' ? 'touching' : low(m[1]) === 'inside' ? 'inside' : low(m[1]) + ' to'} ${m[2]}.`); return l; } const all = () => [...d.objects.values()].filter((o) => o.kind === 'entity' || o.parent === WORLD);
  if (low(m[1]) === 'group') { const want = Number(m[2]), up = new Map(d.meta.groups.map((g) => [g.id, g.ed.group])), l = all().filter((o) => { for (let g = o.ed.group, n = 0; g !== undefined && n < 50; g = up.get(g), n++) if (g === want) return true; return false; }); if (!l.length) throw new Say(`There is no group ${m[2]} in this map. inspect and find show the group of an object.`); return l; }
  if (low(m[1]) === 'visgroup') { const g = visOf(c, m[2], d), ids = new Set(flat([g]).map((x) => x.g.id)), l = wholes(c, [...d.objects.values()].filter((o) => o.ed.visgroups.some((v) => ids.has(v))), d); if (!l.length) throw new Say(`The visgroup ${g.name} is empty.`); return l; }
  const want = new Set(wholes(c, c.resolve(m[2], 'target', d), d).map(look)); return all().filter((o) => !partOf(c, o, d) && want.has(look(o)));
}
/** Things from another map without its visgroups, whose numbers mean something else here. Only those both maps have stay. */
export function ownVis(d: Doc, l: Obj[], from: Visgroup[]): Obj[] {
  const names = (x: Visgroup[]) => new Map(flat(x).map(({ g }) => [g.id, low(g.name)])), here = names(d.meta.visgroups), there = names(from);
  return l.map((o) => (o.ed.visgroups.length ? { ...o, ed: { ...o.ed, visgroups: o.ed.visgroups.filter((v) => there.has(v) && here.get(v) === there.get(v)) } } : o));
}
function visOf(c: Claude, want: string, d = c.d): Visgroup {
  const l = flat(d.meta.visgroups).map((x) => x.g), num = /^#?(\d+)$/.exec(want.trim()); let hit = l.filter((g) => same(g.name, want)); if (!hit.length && num) hit = l.filter((g) => g.id === Number(num[1]));
  if (!hit.length) throw new Say(`This map has no visgroup "${want}". ${l.length ? `It has: ${some(l.map((g) => g.name), 40)}.` : 'It has none at all.'}`);
  if (hit.length > 1) throw new Say(`${hit.length} visgroups are named ${want}. Use an id: ${hit.map((g) => g.id).join(', ')}.`);
  return hit[0];
}
const line = (c: Claude, from: Entity, o: Output) => `${c.label(from)} ${o.name}${o.param ? ` (${o.param})` : ''}${Number(o.delay) ? ` after ${Number(o.delay)} s` : ''}`;
function gateFacts(c: Claude, g: Gate) {
  const d = c.d;
  return { kind: g.kind ?? 'none: OnAllTrue, OnMixed and OnAllFalse tell how many inputs are on', inputs: g.inputs.map((x) => { const e = d.objects.get(x.uid) as Entity, l = linksTo(d, e); return { input: x.port, on_at_start: !!Number(keyOf(e, 'InitialValue') ?? 0), set_by: l.slice(0, 12).map((q) => `${line(c, q.from, { ...q.o, param: '' })}: ${/^setvalue(test)?$/i.test(q.o.input) ? (Number(q.o.param) ? 'on' : 'off') : q.o.input}`), ...(l.length > 12 ? { more: l.length - 12 } : {}) }; }), ...(g.kind ? { outputs: 'OnAllTrue when it becomes true, OnAllFalse when it becomes false' } : {}) };
}

// ---- instances
/** The map inside a func_instance. Waits for it to be read. */
export async function inside(c: Claude, file: string): Promise<MapData | null> { let m = c.ed.lib.instance(c.ed.path, file); for (let i = 0; m === undefined && i < 100; i++) { await wait(50); m = c.ed.lib.instance(c.ed.path, file); } return m && await maySoon(c.ed, c.ed.path, file) ? m : null; }
const declared = (m: MapData) => m.objects.flatMap((o) => (o.kind === 'entity' && /^func_instance_parms$/i.test(classOf(o)) ? o.keys : [])).filter(([k]) => /^parm\d+$/i.test(k)).map(([, v]) => /^(\S+)(?:\s+(\S+)(?:\s+(.*))?)?$/.exec(v.trim())).filter((x): x is RegExpExecArray => !!x).map((x) => ({ name: x[1], type: x[2] ?? 'string', def: x[3] ?? '' }));
/** Names with a $ that something in the file uses. */
function used(m: MapData): string[] {
  const out = new Map<string, string>(), add = (s: string) => { for (const [x] of s.matchAll(/\$[a-z_]\w*/gi)) if (!out.has(low(x))) out.set(low(x), x); };
  for (const o of m.objects) if (o.kind === 'solid') o.sides.forEach((s) => add(s.material)); else if (!/^func_instance_parms$/i.test(classOf(o))) { o.keys.forEach(([, v]) => add(v)); o.outputs.forEach((x) => [x.target, x.input, x.param, x.delay].forEach(add)); }
  return [...out.values()];
}
const slots = (e: Entity) => e.keys.filter(([k]) => /^replace\d+$/i.test(k)).map(([k, v]) => { const m = /^(\S+)\s*(.*)$/.exec(v.trim()); return { key: k, name: m?.[1] ?? '', value: m?.[2] ?? '' }; });
async function instanceFacts(c: Claude, e: Entity) {
  const m = await inside(c, keyOf(e, 'file') ?? ''), set = slots(e).filter((x) => x.name), dec = m ? declared(m) : [], extra = [...(m ? used(m) : []), ...set.map((x) => x.name)].filter((n) => !dec.some((p) => same(p.name, n))), seen = new Set<string>();
  const row = (n: string, p?: { type: string; def: string }) => { const s = set.find((x) => same(x.name, n)); return { name: n, ...(p ? { type: p.type, ...(p.def ? { default: p.def } : {}) } : { note: 'Not declared in the file.' }), ...(s ? { set_to: s.value, key: s.key } : {}) }; };
  const l = [...dec.map((p) => row(p.name, p)), ...extra.filter((n) => !seen.has(low(n)) && seen.add(low(n))).map((n) => row(n))];
  return { fixup_style: ['prefix', 'postfix', 'none'][Number(keyOf(e, 'fixup_style') ?? 0) || 0] ?? 'prefix', ...(l.length ? { parameters: l.slice(0, 60) } : {}) };
}

// ---- inspect and map_info
export async function facts(c: Claude, o: Obj): Promise<object> {
  const d = c.d, vis = flat(d.meta.visgroups).filter(({ g }) => o.ed.visgroups.includes(g.id)).map(({ g }) => g.name), out: Record<string, unknown> = {};
  if (vis.length) out.visgroups = vis;
  if (o.ed.group !== undefined) { out.group_size = d.whole(o.uid).length; const top = d.topGroup(o.uid); if (top !== o.ed.group) out.outer_group = top; const gn = nameOfGroup(d.meta.groups.find((g) => g.id === top)); if (gn) out.group_name = gn; }
  if (o.kind === 'solid') return out;
  const g = gatesOf(d).main.get(o.uid); if (g) out.gate = gateFacts(c, g);
  const cls = c.ed.lib.cls(classOf(o)), means: Record<string, string> = {}, defs: Record<string, string> = {}, ways: Record<string, string> = {};
  for (const p of cls?.props ?? []) {
    if (/divider/i.test(p.name) || p.type === 'flags') continue; const has = keyOf(o, p.name), v = has ?? p.def, word = p.choices?.find((x) => same(x.value, v))?.name;
    if (word && !same(word, v)) means[p.name] = `${p.label || p.name}: ${word}${has === undefined ? ' (default)' : ''}`; else if (has === undefined && p.def && Object.keys(defs).length < 40) defs[p.name] = p.def;
    if (p.type === 'angle' || low(p.name) === 'angles') { if (!/\d/.test(v)) continue; const at = low(p.name) === 'angles' && /^light/i.test(classOf(o)) && keyOf(o, 'pitch') !== undefined ? `${-(Number(keyOf(o, 'pitch')) || 0)} ${v.trim().split(/\s+/).slice(1).join(' ')}` : v; ways[p.name] = compass(at) ?? `[${round(aimOf(at)).join(', ')}]`; }
  }
  const flags = flagsOf(c, o); if (flags) { const n = Number(keyOf(o, flags.key) ?? flags.def) || 0, on = flags.list.filter((x) => (n & x.bit) !== 0).map((x) => x.name); out.flags_on = on; }
  if (Object.keys(means).length) out.means = means; if (Object.keys(defs).length) out.not_set_so_default = defs; if (Object.keys(ways).length) out.points = ways;
  if (/^func_instance$/i.test(classOf(o))) Object.assign(out, await instanceFacts(c, o));
  return out;
}
export function info(c: Claude): object {
  const d = c.d, vis = flat(d.meta.visgroups), gates = [...gatesOf(d).main.values()].filter((g) => g.made), kinds: Record<string, number> = {}, groups = new Set([...d.objects.values()].map((o) => o.ed.group).filter((g) => g !== undefined));
  for (const g of gates) kinds[g.kind ?? 'plain'] = (kinds[g.kind ?? 'plain'] ?? 0) + 1;
  return { ...(vis.length ? { visgroups: vis.slice(0, 40).map((x) => visRow(c, x)), ...(vis.length > 40 ? { more_visgroups: vis.length - 40 } : {}) } : {}), ...(gates.length ? { logic_gates: kinds } : {}), ...(groups.size ? { groups: groups.size } : {}), ...(c.ed.locked.size ? { locked_objects: c.ed.locked.size } : {}) };
}
const visRow = (c: Claude, { g, inside: up }: { g: Visgroup; inside?: Visgroup }) => { const m = c.ed.members(g), on = m.filter((u) => c.d.objects.get(u)!.ed.shown).length; return { id: g.id, name: g.name, ...(up ? { inside: up.name } : {}), objects: wholes(c, m.map((u) => c.d.objects.get(u)!)).length, shown: !m.length || on === m.length ? true : on ? 'partly' : false }; };

// ---- the parts of edit
interface Flags { key: string; def: string; list: { bit: number; name: string }[] }
function flagsOf(c: Claude, e: Entity): Flags | null { const l = c.ed.lib.cls(classOf(e))?.props.filter((p) => p.type === 'flags') ?? [], f = l[0]; return f ? { key: f.name, def: f.def, list: (f.choices ?? []).map((x) => ({ bit: Number(x.value), name: x.name.replace(/^\[\d+\]\s*/, '') })).filter((x) => x.bit > 0) } : null; }
/** What copy_from brings: everything but what makes the other one itself. */
export function copied(c: Claude, t: Tx, e: Entity, x: Args, notes: Set<string>): Entity {
  const l = c.entities(x.copy_from, 'copy_from'); if (l.length > 1) throw new Say('copy_from takes one entity.');
  const from = t.get(l[0].uid) as Entity | undefined; if (!from) throw new Say('copy_from is gone by then.'); if (from.uid === e.uid) throw new Say(`${c.label(e)} cannot copy from itself.`);
  const kin = low(classOf(e)) === low(classOf(from)), has = new Set(c.ed.lib.cls(classOf(e))?.props.map((p) => low(p.name))), only = (x.only as string[] | undefined)?.map(low), left: string[] = []; let n = e, some1 = false;
  for (const k of only ?? []) { if (/^(classname|id|hammerid|targetname)$/.test(k)) throw new Say(`${k} cannot be copied.`); if (keyOf(from, k) === undefined) throw new Say(`${c.label(from)} has no key "${k}" set. It has: ${some(from.keys.map(([q]) => q), 60)}.`); }
  for (const [k, v] of from.keys) {
    if (only ? !only.includes(low(k)) : OWN.test(k)) continue;
    if (low(k) === 'model' && (/^\*/.test(v) || /^\*/.test(keyOf(e, 'model') ?? ''))) continue;
    if (!kin && !has.has(low(k))) { left.push(k); continue; } n = withKey(n, k, v); some1 = true;
  }
  if (left.length) notes.add(`${classOf(e)} does not have these keys of ${classOf(from)}, so they were left out: ${some(left, 20)}.`);
  if (!some1) throw new Say(`${c.label(from)} has nothing that fits ${c.label(e)}.`);
  return n;
}
export function flagged(c: Claude, e: Entity, want: Record<string, boolean>): Entity {
  const f = flagsOf(c, e); if (!f?.list.length) throw new Say(`${classOf(e)} has no flags.`); let n = Number(keyOf(e, f.key) ?? f.def) || 0;
  for (const [k, on] of Object.entries(want)) { const hit = f.list.filter((x) => same(x.name, k) || String(x.bit) === k.trim()); if (hit.length !== 1) throw new Say(`${classOf(e)} has ${hit.length ? 'more than one' : 'no'} flag "${k}". Its flags are: ${f.list.map((x) => `${x.name} (${x.bit})`).join(', ')}.`); n = on ? n | hit[0].bit : n & ~hit[0].bit; }
  return withKey(e, f.key, String(n >>> 0));
}
export function fixed(c: Claude, e: Entity, x: Args, m: MapData | null | undefined, notes: Set<string>): Entity {
  if (!/^func_instance$/i.test(classOf(e))) throw new Say(`${c.label(e)} is not a func_instance, so it takes no fixups.`);
  if (x.fixup_style) e = withKey(e, 'fixup_style', String(['prefix', 'postfix', 'none'].indexOf(x.fixup_style)));
  const known = m ? [...declared(m).map((p) => p.name), ...used(m)] : [];
  for (const [k0, v] of Object.entries((x.fixups ?? {}) as Record<string, unknown>)) {
    const bare = k0.trim().replace(/^\$/, ''); if (!bare || /[\s"{}]/.test(bare)) throw new Say(`"${k0}" cannot be a parameter name.`);
    const text = v === null ? '' : typeof v === 'boolean' ? (v ? '1' : '0') : quotes(String(v)); if (/[\r\n\x1b]/.test(text)) throw new Say(`The value of ${k0} cannot contain line breaks.`);
    const k = [...known, ...slots(e).map((s) => s.name)].find((n) => same(n.replace(/^\$/, ''), bare)) ?? '$' + bare, old = slots(e).find((s) => same(s.name, k));
    if (v === null) { if (!old) throw new Say(`${c.label(e)} does not set ${k}.`); e = withKey(e, old.key, undefined); continue; }
    if (m && !known.some((n) => same(n, k))) notes.add(`The instance file does not use ${k}, so it may do nothing.${known.length ? ` It knows: ${some([...new Set(known)], 30)}.` : ''}`);
    let slot = old?.key; for (let i = 1; !slot; i++) { const q = 'replace' + String(i).padStart(2, '0'); if (!slots(e).some((s) => s.name && Number(s.key.slice(7)) === i)) slot = slots(e).find((s) => Number(s.key.slice(7)) === i)?.key ?? q; }
    e = withKey(e, slot, `${k} ${text}`.trimEnd());
  }
  return e;
}
/** Turns an entity's angles, or another key that holds a direction. */
export function faced(c: Claude, e: Entity, f: { toward: unknown; key?: string }, notes: Set<string>): Entity {
  const cls = c.ed.lib.cls(classOf(e)), ways = (cls?.props ?? []).filter((p) => p.type === 'angle' || low(p.name) === 'angles').map((p) => p.name), key = ways.find((k) => same(k, f.key ?? 'angles')) ?? f.key ?? 'angles';
  if (cls && !ways.includes(key)) { if (f.key && !same(f.key, 'angles')) throw new Say(`${cls.name} has no direction key "${f.key}".${ways.length ? ` It has: ${ways.join(', ')}.` : ''}`); notes.add(`${cls.name} has no angles in the game's files, so turning it may do nothing.${ways.length ? ` It has the direction key ${ways.join(', ')}.` : ''}`); }
  const word = typeof f.toward === 'string' && COMPASS.find(([n]) => same(n, f.toward as string)); let pitch: number, yaw: number;
  if (word) [pitch, yaw] = word[1].split(' ').map(Number); else if (typeof f.toward === 'string' && same(f.toward, 'camera')) { const v = c.ed.views[0]; pitch = v.pitch; yaw = v.yaw; } else {
    if (!c.d.objects.has(e.uid)) throw new Say('make the entity first, and turn it in another call.');
    const to = c.spot(f.toward).at, d = sub(to, c.d.kids.has(e.uid) ? boxCenter(c.ed.bounds([e.uid])) : originOf(e)); if (len(d) < 0.1) throw new Say(`${c.label(e)} is already at that point, so it cannot face it.`);
    pitch = -Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI; yaw = Math.hypot(d[0], d[1]) < 1e-3 ? 0 : Math.atan2(d[1], d[0]) * 180 / Math.PI;
  }
  pitch = fix(pitch); yaw = fix(((yaw % 360) + 360) % 360) % 360;
  e = withKey(e, key, `${pitch} ${yaw} 0`);
  // Lights keep their pitch in a key of its own, the other way up.
  if (same(key, 'angles') && /^light/i.test(classOf(e)) && (keyOf(e, 'pitch') !== undefined || cls?.props.some((p) => same(p.name, 'pitch')))) e = withKey(e, 'pitch', String(fix(-pitch)));
  return e;
}

/** Keeps a gate in one piece when the entity people see is changed: its hidden parts stay where it is. */
export function follows(c: Claude, t: Tx, e: Entity, x: Args) {
  const g = gatesOf(c.d).main.get(e.uid); if (!g?.made) return;
  if (x.class || Object.keys(x.keys ?? {}).some((k) => /^branch\d+$/i.test(k)) || x.copy_from !== undefined) throw new Say(`${c.label(e)} is a gate. Its class and inputs are changed with the gate tool.`);
  const at = keyOf(e, 'origin'); if (at !== keyOf(c.d.objects.get(e.uid) as Entity, 'origin')) for (const u of g.parts) t.set(withKey(t.get(u) as Entity, 'origin', at));
}
/** The project's scripts that use old names, and what to say about them. */
export function scriptsWith(c: Claude, names: [string, string][]): { l: { path: string; n: number }[]; names: [string, string][]; note?: string } {
  const p = c.ed.project, kept = names.filter(([was]) => p.elsewhere(was)), go = names.filter((x) => !kept.includes(x)), n = new Map<string, number>(), use = (l: [string, string][]) => { n.clear(); for (const [was] of l) for (const x of p.using(was)) n.set(x.path, (n.get(x.path) ?? 0) + x.at.length); return [...n].map(([path, k]) => ({ path, n: k })); };
  const other = use(kept), l = use(go), list = (x: { path: string; n: number }[]) => some(x.map((q) => q.path)), note = [l.length && `These scripts still use the old name: ${list(l)}. To change them too, undo this and call edit again with update_scripts.`, other.length && `${list(other)} still ${other.length === 1 ? 'uses' : 'use'} an old name, which is right, because another map of the project has it too.`].filter(Boolean).join(' ');
  return { l, names: go.filter(([was]) => p.using(was).length), ...(note ? { note } : {}) };
}

// ---- connections
const letter = (s: unknown) => (typeof s === 'string' ? /^(?:input )?([a-p])$/i.exec(s.trim())?.[1].toUpperCase() : undefined);
/** The gate that connections to these entities go to, whether they name the gate or one of its inputs. */
const gateAt = (c: Claude, to: Entity[]) => (to.length === 1 ? gatesOf(c.d).main.get(to[0].uid) ?? hiddenIn(c.d, to[0].uid) : undefined);
function portOf(c: Claude, g: Gate, want: string) { const p = g.inputs.find((x) => x.port === want); if (!p) throw new Say(`${c.label(c.d.objects.get(g.main)!)} has no input ${want}. It has ${g.inputs.map((x) => x.port).join(', ')}. The gate tool can add one.`); return p; }
const truth = (v: string) => (/^(true|on|yes|1)$/i.test(v) ? '1' : /^(false|off|no|0)$/i.test(v) ? '0' : null);
function connect(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, notes = new Set<string>(), sep = allLinks(d)[0]?.o.sep ?? '\x1b', touched = new Set<number>(), names = new Map<number, string>(), now = new Map<Output, Output | null>(), guessed: { from: Entity; output: string; name: string; port: string }[] = []; let added = 0, gone = 0, changed = 0;
  const count = (k: string) => a.items.filter((x: Args) => x[k]).length, title = count('remove') === a.items.length ? 'Remove connections' : count('change') === a.items.length ? 'Change connections' : a.items.length === 1 ? (a.items[0].copy_from !== undefined ? 'Copy connections' : 'Connect') : `Connect ${a.items.length}`;
  const listed = (es: Entity[]) => es.flatMap((e) => e.outputs.map((o) => `${o.name} > ${o.target} ${o.input}`)).slice(0, 20).join('; ') || 'none';
  const plain = (p: string) => { if (/[\r\n\x1b]/.test(p) || (sep === ',' && p.includes(','))) throw new Say('the parameter has a character that maps cannot store.'); return quotes(p); };
  const outName = (from: Entity[], want: string) => { const g = from.length && from.every((f) => gatesOf(d).main.get(f.uid)?.kind); const q = g && truth(want) ? (truth(want) === '1' ? 'OnAllTrue' : 'OnAllFalse') : want; if (g && same(q, 'OnMixed')) throw new Say('a gate never fires OnMixed. Use OnAllTrue or OnAllFalse.'); return c.pickName(outputsOf(ed, from), q, from, 'output'); };
  const inName = (to: Entity[], want: string) => { const g = gateAt(c, to); if (g && to[0].uid === g.main && !inputsOf(ed, to).some((x) => same(x, want)) && g.made) throw new Say(`${c.label(to[0])} is a gate. Give the letter of one of its inputs: ${g.inputs.map((x) => x.port).join(', ')}.`); return c.pickName(inputsOf(ed, to), want, to, 'input'); };
  c.edit(title, (t) => {
    /** The names connections to these use. Entities without one get one. */
    const named = (to: Entity[]): string[] => [...new Set(to.map((q) => {
      let n = names.get(q.uid) ?? keyOf(t.get(q.uid) as Entity, 'targetname');
      if (!n) { guard(c, [q]); n = freeName(d, q); for (let k = 2; [...names.values()].includes(n!); k++) n = freeName(d, q) + '_' + k; names.set(q.uid, n!); t.set(withKey(t.get(q.uid) as Entity, 'targetname', n)); touched.add(q.uid); notes.add(`Named ${classOf(q)} #${q.id} "${n}", because connections go by name.`); }
      const all = d.named(n!).length; if (all > to.length) notes.add(`${all} entities are named ${n}, and all of them get this.`);
      return n!;
    }))];
    const goal = (v: unknown, loose: boolean): { special: string | null; star: string | null; to: Entity[] } => {
      const text = typeof v === 'string' ? v.trim() : '', special = /^[!@]/.test(text) ? text : null, star = text.endsWith('*') ? text : null;
      if (v === undefined || special) return { special, star: null, to: [] }; if (star) return { special, star, to: d.named(star) };
      try { return { special, star, to: c.entities(v, 'to') }; } catch (e) { if (loose && e instanceof Say && text && allLinks(d).some((l) => same(l.o.target, text))) return { special, star, to: [] }; throw e; }
    };
    const inner = (to: Entity[]) => { for (const q of to) { const p = partOf(c, q); if (p && !p.gate.inputs.some((x) => x.uid === q.uid)) throw new Say(`${c.label(q)} is a hidden part of the gate ${p.label}. Connect to the gate and one of its inputs instead.`); } };
    a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
      if (['remove', 'change', 'copy_from'].filter((k) => x[k]).length > 1) throw new Say('give only one of remove, change and copy_from.');
      if (x.from === undefined && !(x.remove && x.to !== undefined)) throw new Say('from is needed: the entity that fires. Only remove with to works without it.');
      const { special, star, to } = goal(x.to, !!(x.remove || x.change)), from = x.from === undefined ? d.entities().filter((e) => e.outputs.length && !hiddenIn(d, e.uid)) : c.entities(x.from, 'from');
      if (x.from !== undefined) guard(c, from);
      if (x.copy_from !== undefined) {
        const src = c.entities(x.copy_from, 'copy_from'); if (src.length > 1) throw new Say('copy_from takes one entity.'); if (from.some((f) => f.uid === src[0].uid)) throw new Say('from is who receives the connections, so it cannot be copy_from itself.'); if (partOf(c, src[0])) guard(c, src);
        const l = (t.get(src[0].uid) as Entity).outputs.filter((o) => !x.output || same(o.name, x.output)); if (!l.length) throw new Say(`${c.label(src[0])} has no connections${x.output ? ` on ${x.output}` : ''}. It has: ${listed(src)}.`);
        const can = (f: Entity) => { const has = outputsOf(ed, [f]); return l.filter((o) => !has.length || has.some((n) => same(n, o.name)) || /^(instance:|onuser[1-4]$)/i.test(o.name)); };
        for (const f of from) { const fit = can(f), e = t.get(f.uid) as Entity; if (fit.length < l.length) { const no = [...new Set(l.filter((o) => !fit.includes(o)).map((o) => o.name))].join(', '); if (x.move) throw new Say(`${classOf(f)} cannot fire ${no}, so those would be lost. Give output to move only some.`); notes.add(`${c.label(f)} cannot fire ${no}, so those were left out.`); } if (fit.length) { t.set({ ...e, outputs: [...e.outputs, ...fit.map((o) => ({ ...o }))] }); touched.add(f.uid); added += fit.length; } }
        if (!from.some((f) => can(f).length)) throw new Say(`none of them can fire what ${c.label(src[0])} fires.`);
        if (x.move) { guard(c, src); const e = t.get(src[0].uid) as Entity; t.set({ ...e, outputs: e.outputs.filter((o) => !l.includes(o)) }); touched.add(e.uid); gone += l.length; }
        return;
      }
      if (x.remove || x.change) {
        const g = gateAt(c, to), wide = g && to[0].uid === g.main ? [...to, ...g.inputs.map((q) => d.objects.get(q.uid) as Entity)] : to, port = g && letter(x.input) ? portOf(c, g, letter(x.input)!) : null, param = x.parameter === undefined ? undefined : port ? truth(x.parameter) ?? x.parameter : quotes(x.parameter);
        if (x.number !== undefined && from.length !== 1) throw new Say('number needs from to be one entity.');
        const fits = (f: Entity, o: Output) => (!x.output || same(o.name, x.output)) && (x.input === undefined || (port ? same(o.target, port.name) && /^setvalue/i.test(o.input) : same(o.input, x.input))) && (x.to === undefined || (!port && same(o.target, String(x.to))) || !!port || wide.some((q) => targetsOf(d, f, o).includes(q))) && (param === undefined || o.param === param) && (x.delay === undefined || Number(o.delay) === x.delay);
        let hits = 0;
        for (const f of from) {
          const e = t.get(f.uid) as Entity; let l = e.outputs;
          if (x.number !== undefined) { const o = f.outputs[x.number - 1]; if (!o) throw new Say(`${c.label(f)} has no connection number ${x.number}. It has ${f.outputs.length}: ${listed([f])}.`); const is = now.has(o) ? now.get(o)! : o; if (!is || !l.includes(is)) throw new Say(`connection ${x.number} was already removed by an earlier item.`); l = [is]; }
          const hit = l.filter((o) => fits(f, o)); if (!hit.length) continue; if (x.from === undefined) guard(c, [f]); hits += hit.length; touched.add(f.uid);
          const back = (o: Output) => [...now].find(([, v]) => v === o)?.[0] ?? o;
          if (x.remove) { for (const o of hit) now.set(back(o), null); t.set({ ...e, outputs: e.outputs.filter((o) => !hit.includes(o)) }); gone += hit.length; continue; }
          const p = x.change as Args; if (!Object.keys(p).length) throw new Say('change is empty. Give output, to, input, parameter, delay or times.');
          const outs = e.outputs.map((o) => {
            if (!hit.includes(o)) return o; const n = { ...o }; if (p.output !== undefined) n.name = outName([f], p.output);
            const next = p.to === undefined ? null : goal(p.to, false), aims = next ? next.to : targetsOf(d, f, o), ng = gateAt(c, aims), l1 = letter(p.input); inner(next?.to ?? []);
            if (ng && l1) { const q = portOf(c, ng, l1); n.target = q.name; n.input = 'SetValue'; n.param = p.parameter === undefined ? (/^[01]$/.test(o.param) ? o.param : onOrOff(n.name)) : o.param; }
            else {
              if (next) { if (!next.special && !aims.length) throw new Say(`nothing in this map is named "${p.to}".`); const l2 = next.special ? [next.special] : next.star ? [next.star] : named(aims); if (l2.length > 1) throw new Say('the new to must be one name.'); n.target = l2[0]; }
              if (p.input !== undefined || next) n.input = next?.special || !aims.length ? p.input ?? o.input : inName(aims, p.input ?? o.input);
            }
            if (p.parameter !== undefined) { const v = plain(p.parameter); n.param = n.input === 'SetValue' && gateAt(c, d.named(n.target)) ? truth(v) ?? v : v; }
            if (p.delay !== undefined) n.delay = String(p.delay); if (p.times !== undefined) n.times = String(p.times > 0 ? p.times : -1);
            now.set(back(o), n); return n;
          });
          t.set({ ...e, outputs: outs }); changed += hit.length;
        }
        if (!hits) throw new Say(x.from === undefined ? 'nothing fires at it that way.' : `no such connection on ${from.map((e) => c.label(e)).join(', ')}. It has: ${listed(from)}.`);
        return;
      }
      if (x.number !== undefined) throw new Say('number goes with remove or change.');
      if (!x.output || x.to === undefined || !x.input) throw new Say(`a connection needs output, to and input.${x.output ? '' : ` ${classOf(from[0])} can fire: ${outputsOf(ed, from).slice(0, 40).join(', ')}.`}${x.input || !to.length ? '' : ` ${classOf(to[0])} takes: ${gateAt(c, to)?.inputs.map((q) => q.port).join(', ') ?? inputsOf(ed, to).slice(0, 40).join(', ')}.`}`);
      if (!special && !to.length) throw new Say(`nothing in this map is named "${x.to}".`); inner(to);
      const g = gateAt(c, to), port = g && letter(x.input) ? portOf(c, g, letter(x.input)!) : null, output = outName(from, x.output), lg = to.length > 0 && to.every((q) => gateOf(q)) && /^[ab]$/i.test(letter(x.input) ?? '') ? `SetState${letter(x.input)}` : null, input = port ? 'SetValue' : special ? x.input : inName(to, lg ?? x.input);
      let param = plain(x.parameter ?? ''); if (port || lg) { const v = param ? truth(param) : onOrOff(output); if (v === null) throw new Say('a gate input takes 1 or 0 as its parameter, for true or false.'); if (!param && port) for (const f of from) guessed.push({ from: f, output, name: port.name, port: `input ${port.port} of ${c.label(d.objects.get(g!.main)!)}` }); param = v; }
      const targets = special ? [special] : port ? [port.name] : star ? [star] : named(to), times = x.times !== undefined ? String(x.times > 0 ? x.times : -1) : x.once ? '1' : '-1';
      for (const f of from) for (const target of targets) {
        const e = t.get(f.uid) as Entity, o: Output = { name: output, target, input, param, delay: String(x.delay ?? 0), times, sep };
        if (e.outputs.some((q) => same(q.name, o.name) && same(q.target, target) && same(q.input, input) && q.param === o.param && Number(q.delay) === Number(o.delay))) { notes.add(`${c.label(f)} already had ${o.name} > ${target} ${input}, so it was not added again.`); continue; }
        t.set({ ...e, outputs: [...e.outputs, o] }); touched.add(f.uid); added++;
      }
    }));
  });
  for (const x of guessed) { const e = d.objects.get(x.from.uid) as Entity, p = guess(outputsOf(ed, [e]), 'outputs'), v = e.outputs.find((o) => same(o.name, x.output) && same(o.target, x.name))?.param; const other = p && (same(p.on, x.output) ? p.off : p.off && same(p.off, x.output) ? p.on : null); notes.add(`${x.output} turns ${x.port} ${v === '1' ? 'on' : 'off'}.${other && !e.outputs.some((o) => same(o.name, other) && same(o.target, x.name)) ? ` Connect ${other} too if it should change back.` : ''}`); }
  // The compiler drops what no proxy in the file passes on.
  const dead = new Set<string>(); for (const u of touched) { const e = d.objects.get(u) as Entity; for (const o of e.outputs) { if (isInst(e)) dead.add(passing(c, e, 'outputs', o.name) ?? ''); if (/^instance:/i.test(o.input)) for (const q of d.named(o.target)) if (isInst(q)) dead.add(passing(c, q, 'inputs', o.input) ?? ''); } } dead.delete(''); for (const x of [...dead].slice(0, 6)) notes.add(x);
  const say = [added && `added ${added}`, changed && `changed ${changed}`, gone && `removed ${gone}`].filter(Boolean).join(', ');
  return { done: say ? say[0].toUpperCase() + say.slice(1) : 'Nothing changed.', entities: [...touched].slice(0, 30).map((u) => { const e = d.objects.get(u) as Entity; return { entity: c.label(e), outputs: e.outputs.slice(0, 40).map((o, i) => `${i + 1}. ${o.name} > ${o.target} ${o.input}${o.param ? ` (${o.param})` : ''}${Number(o.delay) ? ` after ${Number(o.delay)} s` : ''}${Number(o.times) > 0 ? (Number(o.times) === 1 ? ', once' : `, ${Number(o.times)} times`) : ''}`), ...(e.outputs.length > 40 ? { more: e.outputs.length - 40 } : {}) }; }), ...(touched.size > 30 ? { more_entities: touched.size - 30 } : {}), ...(notes.size ? { notes: [...notes] } : {}) };
}
/** What is wrong with an instance:NAME;Something that the instance file does not pass on, or null. */
function passing(c: Claude, e: Entity, way: 'inputs' | 'outputs', what: string): string | null {
  const m = c.ed.lib.instance(c.ed.path, keyOf(e, 'file') ?? ''); if (!m || !/^instance:/i.test(what)) return null;
  const l = exposed(m)[way]; if (l.some((x) => same(x, what))) return null;
  return `The file of ${c.label(e)}, as last saved, does not pass ${way === 'inputs' ? 'in' : 'out'} ${what}, so this does nothing in the game. It passes ${l.length ? some(l) : 'nothing'}. Inside it, ${way === 'inputs' ? 'a func_instance_io_proxy must fire that with OnProxyRelay' : 'that output must go to a func_instance_io_proxy with input ProxyRelay'}.`;
}
function connections(c: Claude, a: Args) {
  const d = c.d, miss = missingTargets(d), words = low(a.text ?? '').split(/\s+/).filter(Boolean), out = a.output && glob(a.output), inn = a.input && glob(a.input), from = a.from !== undefined ? new Set(c.entities(a.from, 'from').map((e) => e.uid)) : null;
  let to: Entity[] | null = null, raw: ((s: string) => boolean) | null = null;
  if (a.to !== undefined) try { to = c.entities(a.to, 'to').flatMap((e) => [e, ...(gatesOf(d).main.get(e.uid)?.inputs.map((x) => d.objects.get(x.uid) as Entity) ?? [])]); } catch (e) { if (typeof a.to !== 'string' || !allLinks(d).some((l) => same(l.o.target, a.to))) throw e; raw = glob(a.to); }
  let inside1 = 0; const l = allLinks(d).filter(({ from: f, o }) => {
    if (hiddenIn(d, f.uid)) { inside1++; return false; }
    if (from && !from.has(f.uid) || out && !out(o.name) || inn && !inn(o.input) || a.broken && !miss(o) || a.delayed && !Number(o.delay)) return false;
    if (raw ? !raw(o.target) : to && !to.some((e) => aimsAt(o.target, e) || (e === f && same(o.target, '!self')))) return false;
    if (words.length) { const s = low(`${keyOf(f, 'targetname') ?? ''} ${classOf(f)} ${o.name} ${o.target} ${o.input} ${o.param}`); if (!words.every((w) => s.includes(w))) return false; } return true;
  });
  const at = a.offset ?? 0, page = l.slice(at, at + (a.limit ?? 60));
  return { found: l.length, ...(l.length > at + page.length ? { more: `Use offset ${at + page.length} for the rest.` } : {}), connections: page.map(({ from: f, o }) => { const x = c.out(f, o) as { reaches: string[] }, p = o.target && d.named(o.target).length === 1 ? hiddenIn(d, d.named(o.target)[0].uid) : undefined, q = p?.inputs.find((y) => same(y.name, o.target)); return { from: c.label(f), ...x, ...(q ? { reaches: [`input ${q.port} of ${c.label(d.objects.get(p!.main)!)}`] } : {}), ...(miss(o) ? { broken: true } : {}) }; }), ...(inside1 ? { left_out: `${inside1} inside gates.` } : {}) };
}

// ---- gates
/** A gate as it is in an edit that is still going on. */
const gateNow = (t: Tx, u: number) => { const l = new Map<number, Entity>(); for (const e of t.doc.entities()) l.set(e.uid, e); for (const [k, o] of t.touched) if (o?.kind === 'entity') l.set(k, o); else l.delete(k); return findGates([...l.values()]).main.get(u)!; };
function gate(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, fresh = (cls: string) => newEntity(defaultKeys(ed, cls, [0, 0, 0])), notes = new Set<string>();
  const only = (...k: string[]) => { for (const x of Object.keys(a)) if (x !== 'action' && !k.includes(x) && a[x] !== undefined) throw new Say(`${x} does not go with ${a.action}.`); };
  const most = (k: Kind | null) => (k === 'NOT' ? 1 : k === 'XOR' || k === 'XNOR' ? 2 : 16);
  const tell = (what: string, u: number) => { const g = gatesOf(d).main.get(u), e = d.objects.get(u) as Entity; return { done: what, gate: c.label(e), ...(g ? gateFacts(c, g) : { kind: gateOf(e) ?? undefined, inputs: 'SetStateA and SetStateB, with 1 or 0', outputs: 'OnResultTrue and OnResultFalse' }), ...(notes.size ? { notes: [...notes] } : {}) }; };
  if (a.action === 'create') {
    only('kind', 'at', 'name', 'inputs'); if (!a.kind || !a.at) throw new Say('create needs kind and at.'); const kind = a.kind as Kind, n = a.inputs ?? (kind === 'NOT' ? 1 : 2);
    if (!Number.isInteger(n) || n > most(kind) || (kind !== 'NOT' && n < 2)) throw new Say(`${kind} takes ${kind === 'NOT' ? '1 input' : most(kind) === 2 ? '2 inputs' : '2 to 16 inputs'}.`);
    if (a.name && d.entities().some((e) => same(keyOf(e, 'targetname') ?? '', a.name))) throw new Say(`Something is already named ${a.name}. A gate needs a name of its own.`);
    const native = n <= 2 && ed.lib.cls('logic_gate'); if (!native) { c.cls('logic_branch'); c.cls('logic_branch_listener'); } let u = 0;
    c.edit(`Add ${kind} gate`, (t) => {
      const main = newEntity(defaultKeys(ed, native ? 'logic_gate' : 'logic_branch_listener', a.at)), nm = a.name ? asName(a.name) : freeName(d, main, low(kind));
      if (native) u = t.add(withKey(withKey(main, 'mode', String(GATES.indexOf(kind))), 'targetname', nm)).uid;
      else { u = makeGate(d, t, kind, main, nm, fresh); for (let i = 2; i < n; i++) addInput(d, t, gateNow(t, u), fresh); }
    });
    return tell(`Added ${/^[AO]/.test(kind) ? 'an' : 'a'} ${kind} gate.`, u);
  }
  if (a.target === undefined) throw new Say(`${a.action} needs target, the gate.`);
  const l = [...new Map(c.entities(a.target).map((e) => { const m = d.objects.get(hiddenIn(d, e.uid)?.main ?? e.uid) as Entity; return [m.uid, m]; })).values()]; if (l.length > 1) throw new Say(`That is ${l.length} entities. Give one gate.`);
  const e = l[0], g = gatesOf(d).main.get(e.uid); guard(c, [e]);
  if (!g) {
    if (!gateOf(e)) throw new Say(`${c.label(e)} is not a gate that can be changed here. A gate is made with create.`);
    if (a.action !== 'set_kind' || !a.kind) throw new Say(`${c.label(e)} always has the inputs SetStateA and SetStateB. Only its kind can be changed.`);
    c.edit('Change gate', (t) => t.set(withKey(e, 'mode', String(GATES.indexOf(a.kind))))); return tell('Changed.', e.uid);
  }
  if (a.action === 'add_input') { only('target'); if (g.inputs.length >= most(g.kind)) throw new Say(g.kind === 'NOT' ? 'NOT has one input. Change it to another kind with set_kind first.' : `${g.kind ?? 'This gate'} takes at most ${most(g.kind)} inputs.`); c.edit('Add gate input', (t) => addInput(d, t, g, fresh)); return tell(`Added input ${String.fromCharCode(65 + g.inputs.length)}.`, e.uid); }
  if (a.action === 'set_kind') {
    only('target', 'kind'); if (!a.kind) throw new Say('set_kind needs kind.'); if (a.kind === g.kind) return tell('It already is that kind.', e.uid);
    const can = kindsFor(d, g); if (!can.includes(a.kind)) throw new Say(!can.length ? 'This listener already fires connections, so it cannot become a gate. Create a gate and move them.' : `${c.label(e)} cannot become ${a.kind} without losing connections or inputs. It can be: ${can.join(', ')}.`);
    c.edit(`Change to ${a.kind} gate`, (t) => setKind(d, t, g, a.kind, fresh)); return tell(`It is ${/^[AO]/.test(a.kind) ? 'an' : 'a'} ${a.kind} gate now.`, e.uid);
  }
  const want = letter(a.input); if (!want) throw new Say(`${a.action} needs input, one of ${g.inputs.map((x) => x.port).join(', ')}.`); const p = portOf(c, g, want);
  if (a.action === 'remove_input') {
    only('target', 'input'); if (g.inputs.length < 2) throw new Say('A gate keeps at least one input. Delete the gate instead.'); const n = linksTo(d, d.objects.get(p.uid) as Entity).length;
    c.edit('Remove gate input', (t) => dropInput(d, t, g, p.uid)); if (n) notes.add(`${n} ${n === 1 ? 'connection that set it was' : 'connections that set it were'} removed too.`); if (p !== g.inputs[g.inputs.length - 1]) notes.add('The inputs after it moved up one letter.'); if (g.inputs.length === 2 && /^XN?OR$/.test(g.kind ?? '')) notes.add(`With one input ${g.kind === 'XOR' ? 'an XOR is never true' : 'an XNOR is always true'}. Add an input, or change its kind.`); return tell(`Removed input ${want}.`, e.uid);
  }
  only('target', 'input', 'on'); if (a.on === undefined) throw new Say('set_start needs on.');
  c.edit('Set gate start', (t) => { t.set(withKey(t.get(p.uid) as Entity, 'InitialValue', a.on ? '1' : '0')); if (g.kind) teach(t, g.tester, g.result!, g.kind, g.inputs.map((x) => x.uid)); });
  return tell(`Input ${want} is ${a.on ? 'on' : 'off'} when the map starts.`, e.uid);
}

// ---- visgroups, groups and what is shown
function visgroup(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, all = flat(d.meta.visgroups), color = (s: string) => { const l = s.trim().split(/[\s,]+/).map(Number); if (l.length !== 3 || l.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) throw new Say('color needs three whole numbers from 0 to 255, such as "255 120 0".'); return l.join(' '); };
  const tidy = (s: string) => { const n = quotes(s).trim(); if (!n || /["\r\n{}]/.test(n) || n.length > 100) throw new Say('That cannot be a visgroup name.'); return n; }, ANY: Record<string, string[]> = { create: ['name', 'target', 'color', 'inside'], rename: ['new_name'], color: ['color'], add: ['target'], remove: ['target'] };
  for (const k of Object.keys(a)) if (!['action', ...(a.action === 'list' ? [] : ['name']), ...(ANY[a.action] ?? [])].includes(k)) throw new Say(`${k} does not go with ${a.action}.`);
  const rows = () => flat(d.meta.visgroups).map((x) => ({ ...visRow(c, x), color: x.g.color }));
  if (a.action === 'list') return { visgroups: rows().slice(0, 200), ...(rows().length > 200 ? { more: rows().length - 200 } : {}) };
  if (!a.name) throw new Say(`${a.action} needs name.`);
  const each = (f: (g: Visgroup) => Visgroup[], l = d.meta.visgroups): Visgroup[] => l.flatMap((g) => f({ ...g, kids: each(f, g.kids) }));
  const things = () => { if (a.target === undefined) throw new Say(`${a.action} needs target.`); const l = wholes(c, c.resolve(a.target)); guard(c, l); return [...d.leaves(l.map((o) => o.uid))]; };
  const done = (what: string, id: number | null, note?: string) => { const r = rows().find((x) => x.id === id); return { done: what, ...(r ? { visgroup: r } : {}), ...(note ? { note } : {}) }; };
  if (a.action === 'create') {
    const n = tidy(a.name); if (all.some(({ g }) => same(g.name, n))) throw new Say(`There is already a visgroup named ${n}. Use add to put objects in it.`);
    const up = a.inside !== undefined ? visOf(c, a.inside) : null, l = a.target !== undefined ? things() : [], id = Math.max(0, ...all.map(({ g }) => g.id)) + 1, r = () => 80 + Math.floor(Math.random() * 176), g: Visgroup = { id, name: n, color: a.color ? color(a.color) : `${r()} ${r()} ${r()}`, kids: [] };
    c.edit('New visgroup', (t) => { t.meta = { ...t.meta, visgroups: up ? each((x) => [x.id === up.id ? { ...x, kids: [...x.kids, g] } : x]) : [...t.meta.visgroups, g] }; for (const u of l) { const o = t.get(u)!; t.set({ ...o, ed: { ...o.ed, visgroups: [...o.ed.visgroups, id] } }); } });
    return done(`Made the visgroup ${n}.`, id);
  }
  const g = visOf(c, a.name);
  if (a.action === 'rename') { if (!a.new_name) throw new Say('rename needs new_name.'); const n = tidy(a.new_name); if (all.some((x) => x.g.id !== g.id && same(x.g.name, n))) throw new Say(`There is already a visgroup named ${n}.`); c.edit('Rename visgroup', (t) => { t.meta = { ...t.meta, visgroups: each((x) => [x.id === g.id ? { ...x, name: n } : x]) }; }); return done(`Renamed ${g.name}.`, g.id); }
  if (a.action === 'color') { if (!a.color) throw new Say('color needs color.'); const v = color(a.color); c.edit('Color visgroup', (t) => { t.meta = { ...t.meta, visgroups: each((x) => [x.id === g.id ? { ...x, color: v } : x]) }; }); return done('Changed its color.', g.id); }
  if (a.action === 'add' || a.action === 'remove') {
    let freed = 0; const on = a.action === 'add', l = things().filter((u) => d.objects.get(u)!.ed.visgroups.includes(g.id) !== on); if (!l.length) return done(`Nothing changed: ${on ? 'they are all in it already' : 'none of them is in it'}.`, g.id);
    c.edit(on ? 'Add to visgroup' : 'Remove from visgroup', (t) => { for (const u of l) { const o = t.get(u)!, v = o.ed.visgroups.filter((x) => x !== g.id), free = !on && !o.ed.shown && !v.some((x) => all.some((y) => y.g.id === x)); if (free) freed++; t.set({ ...o, ...(free ? { hidden: false } : {}), ed: { ...o.ed, visgroups: on ? [...v, g.id] : v, shown: free || o.ed.shown } }); } });
    return done(on ? 'Added.' : 'Taken out.', g.id, on && visRow(c, { g }).shown === 'partly' ? 'Part of this visgroup is hidden now. Use show or hide to make it one state.' : freed ? 'They were hidden with it and are shown now.' : undefined);
  }
  if (a.action === 'delete') {
    c.edit('Delete visgroup', (t) => { t.meta = { ...t.meta, visgroups: each((x) => (x.id === g.id ? x.kids : [x])) }; const left = new Set(flat(t.meta.visgroups).map((x) => x.g.id)); for (const o of d.objects.values()) if (o.ed.visgroups.includes(g.id)) { const v = o.ed.visgroups.filter((x) => x !== g.id), free = !o.ed.shown && !v.some((x) => left.has(x)); t.set({ ...o, ...(free ? { hidden: false } : {}), ed: { ...o.ed, visgroups: v, shown: free || o.ed.shown } }); } });
    return done(`Deleted the visgroup ${g.name}. Its objects are still in the map.`, null);
  }
  const on = a.action === 'show', m = new Set(ed.members(g)); for (const u of [...m]) for (const k of d.kids.get(u) ?? []) m.add(k); if (!m.size) throw new Say(`The visgroup ${g.name} is empty.`);
  c.edit(`${on ? 'Show' : 'Hide'} ${g.name}`, (t) => { for (const u of m) { const o = t.get(u)!; if (o.ed.shown !== on || o.hidden) t.set({ ...o, ed: { ...o.ed, shown: on }, hidden: false }); } });
  return done(on ? 'Shown.' : 'Hidden.', g.id, on ? undefined : 'Compiling leaves these objects out while they are hidden.');
}
function group(c: Claude, a: Args) {
  const d = c.d, l = wholes(c, c.resolve(a.target)), notes = new Set<string>(); guard(c, l); let id = 0;
  const up = (id: number | undefined) => d.meta.groups.find((g) => g.id === id)?.ed.group, tops = new Set(l.map((o) => d.topGroup(o.uid)).filter((g): g is number => g !== undefined));
  if (a.ungroup) {
    const g = l.filter((o) => o.ed.group !== undefined); if (!g.length) throw new Say('None of them is in a group.');
    // The groups right under the outermost one come loose whole, and so do single objects in it.
    const loose = new Set<number>(); for (const o of g) for (let x = o.ed.group, n = 0; x !== undefined && n < 50; x = up(x), n++) if (tops.has(up(x) ?? -1)) loose.add(x);
    c.edit('Ungroup', (t) => { for (const o of g) if (tops.has(o.ed.group!)) t.set({ ...o, ed: { ...o.ed, group: undefined } }); for (const q of tops) { const kids = t.meta.groups.filter((x) => x.ed.group === q && !loose.has(x.id)); if (kids.length === 1 && ![...d.objects.keys()].some((u) => t.get(u)?.ed.group === q)) loose.add(kids[0].id); } const l2 = t.meta.groups.map((x) => (loose.has(x.id) ? { ...x, ed: { ...x.ed, group: undefined } } : x)), used = new Set([...l2.map((x) => x.ed.group), ...[...d.objects.keys()].map((u) => t.get(u)?.ed.group)]); t.meta = { ...t.meta, groups: l2.filter((x) => !tops.has(x.id) || used.has(x.id)) }; });
    if (loose.size) notes.add(`The groups inside it are still together: ${[...loose].map((x) => `group:${x}`).join(', ')}.`);
    return c.done(`Took ${g.length} ${g.length === 1 ? 'object' : 'objects'} out of ${tops.size === 1 ? 'the group' : 'their groups'}.`, g.map((o) => o.uid), notes);
  }
  const title = a.name === undefined ? '' : cleanName(String(a.name)); if (a.name && !title) throw new Say('A group name has letters, numbers, _ or -.');
  const call = (g: number) => { const { taken } = planNames(d, g, title); if (taken) throw new Say(`${taken} is already in this map, so the group cannot be named ${title}.`); let r = { places: 0, pairs: [] as [string, string][] }; c.edit('Rename group', (t) => { r = renameGroup(t, d, c.ed.lib.fgd, g, title); }); if (r.pairs.length) notes.add(`Renamed ${r.pairs.slice(0, 12).map(([x, y]) => `${x} to ${y}`).join(', ')}${r.pairs.length > 12 ? ' and more' : ''}.`); const old = r.pairs.filter(([x]) => c.ed.project.using(x).length); if (old.length) notes.add(`Scripts still use ${old.slice(0, 12).map(([x]) => x).join(', ')}.`); };
  if (a.name !== undefined && tops.size === 1) { const [g] = tops, all = [...d.objects.values()].filter((o) => (o.kind === 'entity' || o.parent === WORLD) && d.topGroup(o.uid) === g); if (all.length === l.length) { call(g); return { group: g, ...c.done(title ? `The group is named ${title}.` : 'The group has no name now.', l.map((o) => o.uid), notes) }; } }
  if (l.length < 2) throw new Say('A group needs at least two objects. A brush of a brush entity counts as its entity.');
  // A group that is all here goes in whole. From others, only the given objects do.
  const mine = new Set(l.map((o) => o.uid)), part = new Set<number>(); for (const o of d.objects.values()) { const g = d.topGroup(o.uid); if (g !== undefined && tops.has(g) && !mine.has(o.uid) && (o.kind === 'entity' || o.parent === WORLD)) part.add(g); }
  if (part.size) notes.add(`Some of them left the ${part.size === 1 ? 'group' : 'groups'} ${[...part].join(', ')} for this one.`); const inside = [...tops].filter((g) => !part.has(g)); if (inside.length) notes.add(`${inside.map((g) => `group:${g}`).join(', ')} ${inside.length === 1 ? 'is' : 'are'} inside it now, still together.`);
  c.edit('Group', (t) => { id = d.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups.map((g) => (inside.includes(g.id) ? { ...g, ed: { ...g.ed, group: id } } : g)), { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; for (const o of l) { const g = d.topGroup(o.uid); if (g === undefined || part.has(g)) t.set({ ...o, ed: { ...o.ed, group: id } }); } });
  if (title) call(id);
  return { group: id, ...c.done(`Grouped ${l.length} objects. "group:${id}" as a target now means all of them.`, l.map((o) => o.uid), notes) };
}
function visibility(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, again = () => { ed.scene.rebuildAll(); ed.redraw(); ed.notify(); };
  if (a.action === 'show_all') {
    if (a.target !== undefined) throw new Say('show_all takes no target. Use show for some objects.'); const n = ed.hidden.size, made = c.adopt('Show all hidden', null, () => ed.showAll()), off = [...d.objects.values()].filter((o) => !partOf(c, o) && !ed.isVisible(o.uid));
    return { done: n || made ? 'Everything hidden is shown again.' : 'Nothing was hidden that way.', ...(off.length ? { still_hidden: tally(c, off) } : {}) };
  }
  if (a.action === 'unlock' && a.target === undefined) { const n = ed.locked.size; ed.locked.clear(); ed.notify(); ed.redraw(); return { done: n ? 'Everything is unlocked.' : 'Nothing was locked.' }; }
  if (a.target === undefined) throw new Say(`${a.action} needs target.`);
  const l = c.resolve(a.target), uids = l.map((o) => o.uid);
  if (a.action === 'lock' || a.action === 'unlock') {
    const up = wholes(c, l); for (const o of up) { if (a.action === 'lock') ed.locked.add(o.uid); else { ed.locked.delete(o.uid); for (const k of d.kids.get(o.uid) ?? []) ed.locked.delete(k); } }
    if (a.action === 'lock') d.select([...d.selection].filter((u) => !ed.isLocked(u))); ed.notify(); ed.redraw();
    return { done: `${a.action === 'lock' ? 'Locked' : 'Unlocked'} ${up.length} ${up.length === 1 ? 'object' : 'objects'}.`, locked_objects: ed.locked.size };
  }
  const all = d.leaves(uids); for (const o of l) if (o.kind === 'solid' && o.parent !== WORLD) { if (a.action !== 'hide') all.add(o.parent); }
  if (a.action === 'hide') for (const u of all) ed.hidden.add(u); else { if (a.action === 'only') for (const u of d.objects.keys()) if (!all.has(u)) ed.hidden.add(u); for (const u of all) ed.hidden.delete(u); }
  d.select([...d.selection].filter((u) => !ed.hidden.has(u))); again();
  const off = a.action === 'hide' ? [] : l.filter((o) => !partOf(c, o) && !ed.isVisible(o.uid));
  return { done: a.action === 'hide' ? `Hid ${l.length} ${l.length === 1 ? 'object' : 'objects'}.` : a.action === 'only' ? `Only ${l.length} ${l.length === 1 ? 'object is' : 'objects are'} shown now.` : `Shown ${l.length} ${l.length === 1 ? 'object' : 'objects'}.`, hidden_objects: ed.hidden.size, ...(off.length ? { still_hidden: tally(c, off) } : {}), ...(a.action === 'show' ? {} : { next: 'Use show or show_all when you are done looking.' }) };
}
/** How many are hidden for each reason. */
const tally = (c: Claude, l: Obj[]) => { const n: Record<string, number> = {}; for (const o of l) { const w = why(c, o)!; n[w] = (n[w] ?? 0) + 1; } return n; };

// ---- prefabs
async function prefab(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, all = await window.api.prefabs(), notes = new Set<string>(), names = all.map((p) => p.name);
  if (a.action === 'list') {
    const l = all.filter((p) => !a.name || low(p.name).includes(low(a.name))), out: Content[] = [{ type: 'text', text: JSON.stringify({ found: l.length, prefabs: l.slice(0, 200).map((p) => p.name), ...(l.length > 200 ? { more: l.length - 200 } : {}) }) }];
    if (a.pictures) for (const p of l.slice(0, 8)) if (p.picture) out.push({ type: 'text', text: p.name }, { type: 'image', data: p.picture.split(',')[1], mimeType: 'image/png' }); else out.push({ type: 'text', text: `${p.name} has no picture yet.` });
    return new Pack(out);
  }
  if (!a.name) throw new Say(`${a.action} needs name.`); const has = names.find((n) => same(n, a.name));
  if (a.action === 'place') {
    if (!a.at) throw new Say('place needs at, a point.'); if (!has) throw new Say(`There is no prefab "${a.name}". ${names.length ? `There are: ${some(names, 40)}.` : 'None are saved yet.'}`);
    const text = await window.api.readPrefab(has); let own: Doc; try { own = Doc.load(text); } catch { throw new Say('That prefab could not be read.'); } if (!own.objects.size) throw new Say('That prefab is empty.');
    const size = () => boundsOf(own, own.objects.keys(), ed.scene.entBox); size(); await loaded(ed); if (c.d !== d) throw new Say('The user opened another map in the meantime, so nothing was placed.');
    const turn = rotation(2, a.yaw ?? 0), b: Box = emptyBox(); for (const q of boxCorners(size())) growBox(b, applyPoint(turn, q));
    const m = compose(translation(a.on_floor ? [a.at[0], a.at[1], a.at[2] - b.min[2]] : a.at), turn), data = freshNames(readVMF(text), d); let uids: number[] = [];
    c.edit('Place ' + has, (t) => {
      uids = pasteInto(t, data, (o) => transformObj(o, m, { lock: true, scaleLock: true }));
      if (uids.length > 1 && !uids.some((u) => t.get(u)?.ed.group)) { const id = d.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; for (const u of uids) { const o = t.get(u)!; t.set({ ...o, ed: { ...o.ed, group: id } }); } }
    });
    const at = ed.bounds(uids); return { ...c.done(`Placed ${has}.`, uids, notes), bounds: { min: round(at.min), max: round(at.max), size: round(boxSize(at)) } };
  }
  const nm = a.name.trim(); if (!nm || nm.length > 80 || /[\\/:*?"<>|\x00-\x1f]|^\.|\.$/.test(nm)) throw new Say(`"${a.name}" cannot be used for a file. Leave out \\ / : * ? " < > | and a dot at either end.`);
  if (a.target === undefined) throw new Say('save needs target, the objects to keep.'); if (has && !a.replace) throw new Say(`There is already a prefab named ${has}. Pick another name, or set replace to ask the user to replace it.`);
  const uids = wholes(c, c.resolve(a.target)).map((o) => o.uid);
  const keep = async () => {
    // It reads the selection before it waits for anything.
    const sel = d.selection; d.selection = new Set(uids.filter((u) => d.objects.has(u))); let p: Promise<void>; try { if (!d.selection.size) throw new Say('Those objects are gone.'); p = savePrefab(ed, has ?? nm, !has); } finally { d.selection = sel; }
    try { await p; } catch (e) { const s = (e as Error).message; throw new Say(/EEXIST/.test(s) ? `There is already a prefab named ${nm}.` : `The prefab was not saved: ${s.replace(/^Error invoking.*?Error: /, '')}`); } finally { ed.redraw(); }
    return { done: `Saved ${uids.length} ${uids.length === 1 ? 'object' : 'objects'} as the prefab ${has ?? nm}.` };
  };
  return has ? c.permit(`prefab ${low(has)} ${uids.join()}`, { title: `Let ${c.who} replace a prefab?`, text: [`The prefab ${has} is replaced with ${uids.length} ${uids.length === 1 ? 'object' : 'objects'} from this map. The old one cannot be brought back.`], yes: 'Replace', danger: true }, keep) : keep();
}

// ---- the whole graph
function graph(c: Claude, a: Args) {
  const d = c.d, ed = c.ed, all = resolveAll(d), miss = missingTargets(d), near = new Map<number, Set<number>>(), tie = (x: number, y: number) => { (near.get(x) ?? near.set(x, new Set()).get(x)!).add(y); (near.get(y) ?? near.set(y, new Set()).get(y)!).add(x); };
  if (a.steps !== undefined && a.target === undefined) throw new Say('steps needs target.');
  for (const l of all) { if (!near.has(l.from.uid)) near.set(l.from.uid, new Set()); for (const e of l.to.length <= 40 ? l.to : []) tie(l.from.uid, e.uid); }
  let shown: Set<number> | null = null; if (a.target !== undefined) { shown = new Set(wholes(c, c.entities(a.target)).map((o) => o.uid)); let edge = [...shown]; for (let i = 0; i < (a.steps ?? 2); i++) { const next: number[] = []; for (const u of edge) for (const v of near.get(u) ?? []) if (!shown.has(v)) { shown.add(v); next.push(v); } edge = next; } }
  const seen = new Set<number>(), sets: number[][] = []; for (const u of near.keys()) { if (seen.has(u) || (shown && !shown.has(u))) continue; const l = [u]; seen.add(u); for (let i = 0; i < l.length; i++) for (const v of near.get(l[i])!) if (!seen.has(v) && (!shown || shown.has(v))) { seen.add(v); l.push(v); } sets.push(l); }
  sets.sort((x, y) => y.length - x.length);
  const text = (l: (typeof all)[number]) => { const to = l.to.length === 1 ? c.label(l.to[0]) : l.to.length ? `${l.o.target} (${l.to.length} entities)` : miss(l.o) ? `${l.o.target || 'nothing'} [BROKEN: no such entity]` : l.o.target; return `${c.label(l.from)} ${l.o.name} > ${to} ${l.port ? `input ${l.port}` : l.o.input}${l.o.param ? ` (${l.o.param})` : ''}${Number(l.o.delay) ? ` after ${Number(l.o.delay)} s` : ''}${Number(l.o.times) === 1 ? ', once' : ''}`; };
  const frames: Frame[] = framed.get(d) ?? ((ed.path && (ed.settings.frames as Record<string, Frame[]> | undefined)?.[low(ed.path)]) || []), nameOf = (u: number) => keyOf(d.objects.get(u) as Entity, 'targetname') ?? '', ids = new Map(d.entities().map((e) => [e.id, e])), max = a.limit ?? 150, out: object[] = []; let wires = 0, i = a.offset ?? 0;
  for (; i < sets.length && (wires < max || !out.length) && out.length < 100; i++) { const set = new Set(sets[i]), l = all.filter((x) => set.has(x.from.uid) && (!shown || !x.to.length || x.to.some((e) => set.has(e.uid)))), few = l.slice(0, max - wires), nm = commonName(sets[i].map(nameOf)); wires += few.length; out.push({ ...(nm ? { about: nm } : {}), entities: sets[i].length, connections: few.map(text), ...(l.length > few.length ? { not_shown: l.length - few.length } : {}) }); }
  const idle = [...gatesOf(d).main.values()].filter((g) => g.made).flatMap((g) => { const l = g.inputs.filter((x) => !linksTo(d, d.objects.get(x.uid) as Entity).length).map((x) => x.port); return l.length ? [`${c.label(d.objects.get(g.main)!)}: ${l.join(', ')}`] : []; });
  return { clusters: sets.length, graph: out, ...(i < sets.length ? { more: `Use offset ${i} for the other clusters.` } : {}), ...(frames.length ? { frames: frames.slice(0, 60).map((f) => ({ name: f.name, entities: f.ids.flatMap((x) => (ids.has(x) ? [c.label(ids.get(x)!)] : [])).slice(0, 60) })) } : {}), ...(idle.length ? { gate_inputs_nothing_sets: idle.slice(0, 40) } : {}) };
}

// ---- delete and select
function del(c: Claude, a: Args) {
  const d = c.d, l = c.resolve(a.target); guard(c, l);
  const gone = d.leaves(l.map((o) => o.uid)), what = l.slice(0, 40).map((o) => c.label(o)), cuts = new Map<number, Set<number>>(); let cut = 0;
  // An entity whose last brush goes, goes with it.
  for (const u of [...gone]) { const o = d.objects.get(u); if (o?.kind === 'solid' && o.parent !== WORLD && d.childrenOf(o.parent).every((s) => gone.has(s.uid))) gone.add(o.parent); }
  const names = [...gone].flatMap((u) => { const o = d.objects.get(u), n = o?.kind === 'entity' && !partOf(c, o) && keyOf(o, 'targetname'); return n ? [low(n)] : []; }), extra = [...gone].filter((u) => !l.some((o) => o.uid === u)).map((u) => d.objects.get(u)!);
  if (a.connections) for (const x of resolveAll(d)) if (!gone.has(x.from.uid) && x.to.length && x.to.every((e) => gone.has(e.uid))) { (cuts.get(x.from.uid) ?? cuts.set(x.from.uid, new Set()).get(x.from.uid)!).add(x.i); cut++; }
  c.edit(`Delete ${l.length === 1 ? 'object' : l.length + ' objects'}`, (t) => { for (const u of gone) t.remove(u); for (const [u, i] of cuts) { const e = t.get(u) as Entity; t.set({ ...e, outputs: e.outputs.filter((_, k) => !i.has(k)) }); } });
  const left = d.entities().filter((e) => e.outputs.some((o) => names.includes(low(o.target.trim())) && !targetsOf(d, e, o).length)), brushes = extra.every((o) => o.kind === 'solid');
  return { done: `Deleted ${l.length} ${l.length === 1 ? 'object' : 'objects'}${extra.length ? ` with ${extra.length} ${brushes ? (extra.length === 1 ? 'brush' : 'brushes') : extra.length === 1 ? 'part' : 'parts'}` : ''}${cut ? ` and ${cut} ${cut === 1 ? 'connection' : 'connections'} that only went there` : ''}.`, deleted: what, ...(l.length > 40 ? { more: l.length - 40 } : {}), ...(left.length ? { notes: [`These still fire at something that was deleted: ${left.slice(0, 20).map((e) => c.label(e)).join(', ')}.`] } : {}) };
}
function select(c: Claude, a: Args) {
  const ed = c.ed, d = c.d; if (Array.isArray(a.target) && !a.target.length) { if (a.faces || a.show || a.connection) throw new Say('That needs a target.'); d.select([]); return { done: 'Nothing is selected now.' }; }
  const l = c.resolve(a.target), u = l.map((o) => o.uid); if (a.connection !== undefined && a.show && a.show !== 'connections') throw new Say('connection goes with show connections.');
  if (a.faces) {
    if (a.show || a.connection !== undefined) throw new Say('Give faces or show, not both.');
    const solids = [...d.leaves(u)].map((x) => d.objects.get(x)!).filter((o): o is Solid => o.kind === 'solid'), want = a.faces.map((x: unknown) => low(String(x))) as string[]; if (!solids.length) throw new Say(`${c.label(l[0])} has no brushes, so it has no faces.`);
    for (const w of want) if (!SIDE[w] && !solids.some((s) => s.sides.some((q) => String(q.id) === w))) throw new Say(`These brushes have no face "${w}". Use top, bottom, north, south, east, west, or a side number from inspect.`);
    const refs = solids.flatMap((s) => { const g = geoOf(s); return s.sides.flatMap((q, i) => (want.includes(String(q.id)) || want.includes(facing(g.planes[i].n)) ? [{ uid: s.uid, side: i, at: g.faces[i] }] : [])); }); if (!refs.length) throw new Say('No face of these brushes looks that way.');
    ed.project.leave(); if (ed.tools.face.mode === 'auto') ed.tools.face.setMode('push'); ed.setTool('face'); ed.tools.face.faces = refs.map(({ uid, side }) => ({ uid, side }));
    const b = emptyBox(); for (const r of refs) for (const p of r.at ?? []) growBox(b, p as Vec3); if (a.move_view !== false && refs.some((r) => r.at?.length)) ed.frameBox(b); ed.redraw(); ed.notify();
    return { done: `Marked ${refs.length} ${refs.length === 1 ? 'face' : 'faces'} in the Texture tool.`, faces: refs.slice(0, 40).map((r) => { const s = d.objects.get(r.uid) as Solid; return { brush: s.id, side: s.sides[r.side].id, material: s.sides[r.side].material }; }), ...(refs.length > 40 ? { more: refs.length - 40 } : {}) };
  }
  let i = -1; if (a.connection !== undefined || a.show === 'connections' || a.show === 'graph') { const es = c.entities(a.target); if (a.connection !== undefined) { if (es.length > 1) throw new Say('connection needs one entity.'); i = a.connection - 1; if (!es[0].outputs[i]) throw new Say(`${c.label(es[0])} has ${es[0].outputs.length} connections, so there is no number ${a.connection}.`); } }
  if (a.move_view === false) d.select(u); else ed.goTo(u);
  if (a.show === 'graph') ed.showGraph(true, wholes(c, l).map((o) => o.uid));
  else if (a.show || i >= 0) { ed.propTab = a.show === 'properties' ? 'keys' : 'io'; if (i >= 0) ed.wantOutput = { uid: c.entities(a.target)[0].uid, i }; if (!ed.prefs.props) ed.prefs = { ...ed.prefs, props: true }; ed.notify(); }
  const off = l.filter((o) => !ed.isVisible(o.uid));
  return { done: `Selected ${l.length} ${l.length === 1 ? 'object' : 'objects'}.`, selected: l.slice(0, 40).map((o) => c.label(o)), ...(l.length > 40 ? { more: l.length - 40 } : {}), ...(off.length ? { note: `The user does not see ${off.length === l.length ? 'them' : `${off.length} of them`} now.`, why: tally(c, off) } : {}) };
}
/** Runs something that makes several undo steps and joins them into one. */
export function joined(c: Claude, name: string, f: () => void): boolean {
  const d = c.d, was = d.lastStep; if (!c.adopt(name, null, f)) return false;
  const at = was ? d.undoSteps.lastIndexOf(was) + 1 : 0, l = d.undoSteps.slice(at); if (l.length < 2) return true;
  const m = new Map<number, (typeof l)[number]['changes'][number]>(); for (const s of l) for (const x of s.changes) { const o = m.get(x[0]); if (o) o[2] = x[2]; else m.set(x[0], [x[0], x[1], x[2]]); }
  const first = l[0], last = l[l.length - 1]; first.changes = [...m.values()]; first.meta = [first.meta[0], last.meta[1]]; first.sel = [first.sel[0], last.sel[1]]; d.undoSteps.splice(at + 1); c.ed.notify(); return true;
}

export const entitiesRun: Record<string, Run> = { gate, connect, connections, visgroup, group, visibility, prefab, graph, delete: del, select };
