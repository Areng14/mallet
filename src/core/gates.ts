import type { Doc, Tx } from './doc';
import { classOf, type Entity, keyOf, type Obj, type Output, withKey } from './model';

/** The kinds of logic gate, in the order logic_gate numbers them. */
export const GATES = ['AND', 'OR', 'NOT', 'NAND', 'NOR', 'XOR', 'XNOR'] as const;
export type Kind = (typeof GATES)[number];
/** What each kind gives when its inputs are all on, mixed, and all off. */
const TRUTH: Record<Kind, string> = { AND: '100', OR: '110', NOT: '001', NAND: '011', NOR: '001', XOR: '010', XNOR: '101' };
const STATES = ['onalltrue', 'onmixed', 'onallfalse'];

/**
 * Games without logic_gate, such as Portal 2, need several entities for one gate. A logic_branch per input remembers
 * on or off, a logic_branch_listener compares them, another logic_branch keeps the answer, and a last listener, the
 * one people see, fires only when the answer changes. `kind` is null for a plain listener with its branches.
 */
export interface Gate { main: number; kind: Kind | null; inputs: { port: string; uid: number; name: string }[]; tester: number; result?: number; /** Every hidden entity. */ parts: number[]; /** Put together by Mallet, so its parts can stay out of sight everywhere. */ made: boolean }
export interface Gates { main: Map<number, Gate>; owner: Map<number, Gate> }

const low = (e: Entity, k: string) => (keyOf(e, k) ?? '').trim().toLowerCase();
const watched = (e: Entity) => e.keys.filter(([k, v]) => /^branch\d+$/i.test(k) && v.trim()).sort(([a], [b]) => Number(a.slice(6)) - Number(b.slice(6))).map(([, v]) => v.trim().toLowerCase());

export function findGates(es: Entity[]): Gates {
  const out: Gates = { main: new Map(), owner: new Map() }, ears = es.filter((e) => classOf(e).toLowerCase() === 'logic_branch_listener');
  if (!ears.length) return out;
  const names = new Map<string, Entity[]>(), used = new Map<string, number>(), drivers = new Map<string, Set<Entity>>();
  for (const e of es) { const n = low(e, 'targetname'); if (n) (names.get(n) ?? names.set(n, []).get(n)!).push(e); for (const o of e.outputs) { const t = o.target.trim().toLowerCase(); (drivers.get(t) ?? drivers.set(t, new Set()).get(t)!).add(e); } }
  for (const e of ears) for (const n of new Set(watched(e))) used.set(n, (used.get(n) ?? 0) + 1);
  /** The branches a listener watches, if nothing else needs to see them. */
  const own = (e: Entity): Entity[] | null => {
    const l = [...new Set(watched(e))].map((n) => { const m = names.get(n); return m?.length === 1 && used.get(n) === 1 && classOf(m[0]).toLowerCase() === 'logic_branch' && !m[0].outputs.length ? m[0] : null; });
    return l.length && l.every(Boolean) ? (l as Entity[]) : null;
  };
  const put = (main: Entity, kind: Kind | null, tester: Entity, ins: Entity[], result?: Entity) => {
    const base = low(main, 'targetname'), parts = [...ins, ...(result ? [result, tester] : [])];
    const g: Gate = { main: main.uid, kind, tester: tester.uid, result: result?.uid, parts: parts.map((p) => p.uid), inputs: ins.map((b, i) => ({ port: String.fromCharCode(65 + i), uid: b.uid, name: keyOf(b, 'targetname')! })), made: !!kind || (!!base && parts.every((p) => low(p, 'targetname').startsWith(base + '_'))) };
    out.main.set(main.uid, g); for (const p of parts) out.owner.set(p.uid, g);
  };
  for (const m of ears) {
    const l = own(m); if (l?.length !== 1) continue;
    const r = l[0], from = [...(drivers.get(low(r, 'targetname')) ?? [])], t = from[0];
    if (from.length !== 1 || t === m || classOf(t).toLowerCase() !== 'logic_branch_listener' || t.outputs.length !== 3) continue;
    const truth = STATES.map((s) => { const o = t.outputs.filter((x) => x.name.toLowerCase() === s && x.target.trim().toLowerCase() === low(r, 'targetname') && x.input.toLowerCase() === 'setvalue' && !Number(x.delay) && Number(x.times) < 0); return o.length === 1 && /^[01]$/.test(o[0].param) ? o[0].param : '?'; }).join(''), ins = own(t);
    if (!ins || drivers.has(low(t, 'targetname')) && low(t, 'targetname')) continue;
    const kind = GATES.find((k) => TRUTH[k] === truth && (k !== 'NOT' || ins.length === 1) && (k !== 'NOR' || ins.length > 1));
    if (kind) put(m, kind, t, ins, r);
  }
  for (const e of ears) { if (out.main.has(e.uid) || out.owner.has(e.uid)) continue; const l = own(e); if (l && !l.some((b) => out.owner.has(b.uid))) put(e, null, e, l); }
  return out;
}
const cache = new WeakMap<Doc, { v: number; g: Gates }>();
export function gatesOf(d: Doc): Gates { const c = cache.get(d); if (c?.v === d.version) return c.g; const g = findGates(d.entities()); cache.set(d, { v: d.version, g }); return g; }
/** The gate a hidden entity belongs to, when it should stay hidden. */
export const hiddenIn = (d: Doc, uid: number): Gate | undefined => { const g = gatesOf(d).owner.get(uid); return g?.made ? g : undefined; };

/** Names shown for a gate's outputs. */
export const gateOuts = (g: Gate): [string, string][] => (g.kind ? [['OnAllTrue', 'True'], ['OnAllFalse', 'False']] : [['OnAllTrue', 'All true'], ['OnMixed', 'Some true'], ['OnAllFalse', 'All false']]);

type Fresh = (cls: string) => Entity;
const ent = (t: Tx, u: number) => t.get(u) as Entity, slot = (i: number) => `Branch${String(i + 1).padStart(2, '0')}`;
const watch = (e: Entity, names: string[]) => names.reduce((x, n, i) => withKey(x, slot(i), n), { ...e, keys: e.keys.filter(([k]) => !/^branch\d+$/i.test(k)) });
const named = (e: Entity, n: string) => withKey(e, 'targetname', n);
const at = (e: Entity, like: Entity) => withKey(e, 'origin', keyOf(like, 'origin'));
const free = (d: Doc, t: Tx, want: string) => { const l = new Set<string>(); for (const e of d.entities()) l.add(low(e, 'targetname')); for (const o of t.touched.values()) if (o?.kind === 'entity') l.add(low(o, 'targetname')); let n = want; for (let i = 2; l.has(n.toLowerCase()); i++) n = `${want}${i}`; return n; };
/** Sets the comparison, and the answer the gate starts with. */
export function teach(t: Tx, tester: number, result: number, kind: Kind, inputs: number[]) {
  const r = ent(t, result), name = keyOf(r, 'targetname')!, on = inputs.filter((u) => Number(keyOf(ent(t, u), 'InitialValue') ?? 0) !== 0).length, now = on === inputs.length ? 0 : on ? 1 : 2, old = ent(t, tester);
  t.set({ ...old, outputs: ['OnAllTrue', 'OnMixed', 'OnAllFalse'].map((n, i): Output => ({ name: n, target: name, input: 'SetValue', param: TRUTH[kind][i], delay: '0', times: '-1', sep: old.outputs[0]?.sep ?? '\x1b' })) });
  t.set(withKey(r, 'InitialValue', TRUTH[kind][now]));
}
/** Adds a whole gate around a listener that is ready but not in the map yet. Returns the entity people see. */
export function makeGate(d: Doc, t: Tx, kind: Kind, main: Entity, name: string, fresh: Fresh): number {
  const branch = (n: string) => t.add(withKey(at(named(fresh('logic_branch'), free(d, t, n)), main), 'InitialValue', '0')), ins = (kind === 'NOT' ? ['a'] : ['a', 'b']).map((x) => branch(`${name}_${x}`));
  const nameIt = (e: Entity) => keyOf(e, 'targetname')!, r = branch(`${name}_result`), tester = t.add(watch(at(named(fresh('logic_branch_listener'), free(d, t, `${name}_test`)), main), ins.map(nameIt)));
  teach(t, tester.uid, r.uid, kind, ins.map((e) => e.uid));
  return t.add(watch(named(main, name), [nameIt(r)])).uid;
}
export function addInput(d: Doc, t: Tx, g: Gate, fresh: Fresh) {
  const main = ent(t, g.main), tester = ent(t, g.tester), base = keyOf(main, 'targetname') || 'gate', b = t.add(withKey(at(named(fresh('logic_branch'), free(d, t, `${base}_${String.fromCharCode(97 + g.inputs.length)}`)), main), 'InitialValue', '0'));
  t.set(watch(tester, [...g.inputs.map((x) => x.name), keyOf(b, 'targetname')!]));
  if (g.kind) teach(t, g.tester, g.result!, g.kind === 'NOT' ? 'NOR' : g.kind, [...g.inputs.map((x) => x.uid), b.uid]);
}
/** Takes an input off a gate, with everything that sets it. */
export function dropInput(d: Doc, t: Tx, g: Gate, uid: number) {
  const gone = g.inputs.find((x) => x.uid === uid)!, rest = g.inputs.filter((x) => x.uid !== uid);
  for (const e of d.entities()) if (e.outputs.some((o) => o.target.trim().toLowerCase() === gone.name.toLowerCase())) { const x = ent(t, e.uid); t.set({ ...x, outputs: x.outputs.filter((o) => o.target.trim().toLowerCase() !== gone.name.toLowerCase()) }); }
  t.remove(uid); t.set(watch(ent(t, g.tester), rest.map((x) => x.name))); if (g.kind) teach(t, g.tester, g.result!, g.kind, rest.map((x) => x.uid));
}
/** The kinds a gate can become without losing a connection. XOR and XNOR only make sense for two inputs. */
export function kindsFor(d: Doc, g: Gate): Kind[] {
  if (!g.kind && ent({ get: (u: number) => d.objects.get(u) } as Tx, g.main).outputs.length) return [];
  const spare = new Set(g.inputs.slice(1).map((x) => x.name.toLowerCase())), wired = d.entities().some((e) => e.outputs.some((o) => spare.has(o.target.trim().toLowerCase())));
  return GATES.filter((k) => k === g.kind || (k === 'NOT' ? !wired : /^XN?OR$/.test(k) ? g.inputs.length <= 2 : true));
}
export function setKind(d: Doc, t: Tx, g: Gate, kind: Kind, fresh: Fresh) {
  let now = g;
  if (!g.kind) {
    // A plain listener keeps its place and name. A new one takes over comparing.
    const main = ent(t, g.main), base = keyOf(main, 'targetname') || free(d, t, 'gate'), r = t.add(at(named(fresh('logic_branch'), free(d, t, `${base}_result`)), main)), tester = t.add(watch(at(named(fresh('logic_branch_listener'), free(d, t, `${base}_test`)), main), g.inputs.map((x) => x.name)));
    t.set(watch(named(main, base), [keyOf(r, 'targetname')!])); now = { ...g, kind, tester: tester.uid, result: r.uid };
  }
  if (kind === 'NOT') for (const x of now.inputs.slice(1)) { dropInput(d, t, now, x.uid); now = { ...now, inputs: now.inputs.filter((y) => y !== x) }; }
  if (kind !== 'NOT' && now.inputs.length === 1) { addInput(d, t, { ...now, kind }, fresh); return; }
  teach(t, now.tester, now.result!, kind, now.inputs.map((x) => x.uid));
}
/** Gives gates that were just pasted their own names, so they do not share parts with the ones they came from. */
export function freshNames(t: Tx, uids: number[]) {
  const mine = uids.map((u) => t.get(u)).filter((o): o is Entity => o?.kind === 'entity'), g = findGates(mine); if (![...g.main.values()].some((x) => x.made)) return;
  const own = new Set(uids), taken = new Set<string>(), all: Obj[] = [...t.doc.objects.values()]; for (const o of all) if (o.kind === 'entity' && !own.has(o.uid)) taken.add(low(o, 'targetname'));
  const to = new Map<string, string>();
  for (const x of g.main.values()) {
    if (!x.made) continue;
    const l = [x.main, ...x.parts].map((u) => keyOf(ent(t, u), 'targetname') ?? ''); if (!l.some((n) => taken.has(n.toLowerCase()))) continue;
    const base = l[0], stem = base.replace(/_\d+$/, '') || 'gate'; let i = 1, next = ''; const name = (n: string) => (n.toLowerCase().startsWith(base.toLowerCase() + '_') ? next + n.slice(base.length) : `${next}_${n}`);
    do next = `${stem}_${++i}`; while ([next, ...l.slice(1).map(name)].some((n) => taken.has(n.toLowerCase())));
    to.set(base.toLowerCase(), next); taken.add(next.toLowerCase()); for (const n of l.slice(1)) { to.set(n.toLowerCase(), name(n)); taken.add(name(n).toLowerCase()); }
  }
  if (to.size) for (const u of uids) { const e = t.get(u); if (e?.kind !== 'entity') continue; const now = (v: string) => to.get(v.trim().toLowerCase()); t.set({ ...e, keys: e.keys.map(([k, v]): [string, string] => [k, /^(targetname|branch\d+)$/i.test(k) ? now(v) ?? v : v]), outputs: e.outputs.map((o) => ({ ...o, target: now(o.target) ?? o.target })) }); }
}
