import type { MapData } from '../../core/vmf';
import { blankMeta, readVMF } from '../../core/vmf';
import { boundsOf, Doc, isPoint, originOf, transformObj } from '../../core/doc';
import { flatten } from '../../core/instances';
import { type Box, boxCenter, emptyBox, type Mat, unionBox, validBox, type Vec3 } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Output, withKey } from '../../core/model';
import { undone } from '../../core/prefab';
import { withQuotes } from '../../core/quotes';
import type { Editor } from '../../view/editor';
import type { Claude } from '../host';
import { glob, near, wait } from '../host';
import { Say } from '../say';
import { mayLook, shutOut } from './paths';

/** A map to look into: the open one, another file, or the map around an open instance. */
export interface View { d: Doc; ask(file: string): MapData | null | undefined; path: string | null; /** It is the open map, so its numbers work in every tool. */ mine: boolean; /** Written before each number. */ pre: string }
/** One func_instance, also one inside another. `key` is how it is written: 12, or 12/7 for number 7 in the file of number 12. */
export interface Inst { key: string; uid: number; /** As placed in the map. */ e: Entity; /** As written in its own file. */ raw: Entity; up: Inst | null; file: string; data: MapData | null; name: string; parts: Part[]; /** Its file is where an AI may not look without a yes. */ shut?: boolean; /** Not followed, because it holds itself or too much. */ odd?: boolean }
/** Something inside an instance. `raw` is how its file has it. */
export interface Part { inst: Inst; uid: number; raw: Obj; key: string }
/** A map with its instances put in place, the way the game gets it. Its own objects keep their uid. */
export interface Placed { d: Doc; where: Map<number, Part>; insts: Inst[]; missing: string[]; /** What each output of an entity became, by its number there. */ outs: Map<number, Output[][]>; note?: string; loading: boolean }

const MARK = 'mallet_inner_instance', MOST = 400000;
export const isInst = (o: Obj | null | undefined): o is Entity => o?.kind === 'entity' && /^func_instance$/i.test(classOf(o));
const tidy = new WeakMap<MapData, { objects: Obj[]; marks: Map<number, number> }>();
/** The file's objects, with a stand-in for each inner instance. Those come out placed and named, which the instances themselves do not. */
function marked(m: MapData) {
  let r = tidy.get(m); if (r) return r;
  const objects = m.objects.map((o) => ({ ...o })), marks = new Map<number, number>(); withQuotes({ objects, meta: m.meta });
  let uid = 1; for (const o of objects) uid = Math.max(uid, o.uid + 1);
  for (const o of objects.filter(isInst)) { marks.set(o.uid, uid); objects.push({ ...withKey(o, 'classname', MARK), uid: uid++ }); }
  tidy.set(m, r = { objects, marks }); return r;
}
export const nameOf = (o: Obj) => (o.kind === 'entity' ? keyOf(o, 'targetname') ?? '' : '');

function build(ed: Editor, v: View, used: Map<string, MapData | null | undefined>): Placed {
  const own = [...v.d.objects.values()], where = new Map<number, Part>(), insts: Inst[] = [], outs = new Map<number, Output[][]>(), odd = new Set<string>();
  let uid = 1, auto = 0, loading = false; for (const o of own) uid = Math.max(uid, o.uid + 1); const first = uid;
  // flatten asks for one file after the other, in this order, and numbers what it adds in the order of the file: entities, then brushes.
  const queue: Inst[] = own.filter(isInst).map((e) => ({ key: String(e.id), uid: e.uid, e, raw: e, up: null, file: keyOf(e, 'file') ?? '', data: null, name: nameOf(e), parts: [] })); insts.push(...queue);
  const flat = flatten({ objects: own, meta: v.d.meta }, (file) => {
    let q = queue.shift(); while (q && !keyOf(q.raw, 'file')) q = queue.shift(); if (!q) return undefined; q.file = file;
    const way = (f: string) => f.toLowerCase().replace(/\\/g, '/'); let loop = false, deep = 0; for (let u = q.up; u; u = u.up, deep++) if (way(u.file) === way(file)) loop = true;
    if (loop || deep > 15) { q.odd = true; odd.add(`${file} holds itself, so it was not followed any further.`); return undefined; }
    if (uid - first > MOST) { q.odd = true; odd.add('The instances hold too much to look into all of them.'); return undefined; }
    const m = v.ask(file); used.set(file, m); if (m === undefined) loading = true; if (m === null && shutOut(ed, v.path, file)) q.shut = true, odd.add(`${file} is outside the folders of the map, project and game, so it was not looked into. open_map with that file's full path asks the user.`); if (!m) return undefined;
    const { objects, marks } = marked(m), at = new Map<number, number>(); q.data = m; auto++; if (!nameOf(q.e)) q.name = `InstanceAuto${auto}`;
    for (const o of [...objects.filter((x) => x.kind === 'entity'), ...objects.filter((x) => x.kind === 'solid')]) { const p: Part = { inst: q, uid: uid++, raw: o, key: `${q.key}/${o.id}` }; at.set(o.uid, p.uid); where.set(p.uid, p); q.parts.push(p); }
    for (const o of objects.filter(isInst)) { const n: Inst = { key: `${q.key}/${o.id}`, uid: at.get(marks.get(o.uid)!)!, e: o, raw: o, up: q, file: keyOf(o, 'file') ?? '', data: null, name: nameOf(o), parts: [] }; insts.push(n); queue.push(n); }
    return { ...m, objects };
  }, ed.lib.fgd);
  const byUid = new Map(insts.map((i) => [i.uid, i])), objects: Obj[] = [], ents: Entity[] = [], proxies = new Map<string, Entity[]>();
  for (const o of flat.data.objects) {
    if (o.kind === 'entity' && classOf(o) === MARK) { const i = byUid.get(o.uid); where.delete(o.uid); if (i) { i.e = withKey(o, 'classname', 'func_instance'); if (nameOf(i.e)) i.name = nameOf(i.e); } continue; }
    if (o.kind === 'entity') { ents.push(o); if (/^func_instance_io_proxy$/i.test(classOf(o))) { const n = nameOf(o).toLowerCase(); (proxies.get(n) ?? proxies.set(n, []).get(n)!).push(o); } } else objects.push(o);
  }
  // An inner instance is listed as one of the instances, not as a part.
  for (const i of insts) { i.parts = i.parts.filter((p) => { const no = p.raw.kind === 'entity' && /^(func_instance|mallet_inner_instance)$/i.test(classOf(p.raw)); if (no) where.delete(p.uid); return !no; }); if (!i.data) ents.push(i.e); }
  // A proxy only hands things on, so what goes through one is shown going straight there.
  const fan = (x: Output, deep = 0): Output[] => {
    const l = /^OnProxyRelay\d+$/i.test(x.input) && deep < 16 ? proxies.get(x.target.toLowerCase())?.flatMap((p) => p.outputs.filter((o) => o.name.toLowerCase() === x.input.toLowerCase())) : null;
    return l?.length ? l.flatMap((o) => fan({ ...x, target: o.target, input: o.input, param: o.param || x.param, delay: String((Number(x.delay) || 0) + (Number(o.delay) || 0)), times: Number(o.times) === 1 ? '1' : x.times }, deep + 1)) : [x];
  };
  for (const e of ents) { const l = e.outputs.map((x) => fan(x)); outs.set(e.uid, l); objects.push(l.some((x) => x.length !== 1) || l.some((x, i) => x[0] !== e.outputs[i]) ? { ...e, outputs: l.flat() } : e); }
  const d = new Doc(); d.reset({ objects, meta: flat.data.meta });
  return { d, where, insts, missing: [...new Set(insts.filter((i) => !i.data && i.file && !i.odd && !i.shut).map((i) => i.file))], outs, note: odd.size ? [...odd].join(' ') : undefined, loading };
}
const cache = new WeakMap<Doc, { version: number; fgd: unknown; used: Map<string, MapData | null | undefined>; p: Placed }>();
/** The map with its instances in place. Kept until the map or one of the files changes. */
export function placed(ed: Editor, v: View = openView(ed)): Placed {
  const c = cache.get(v.d); if (c && c.version === v.d.version && c.fgd === ed.lib.fgd && !c.p.loading && [...c.used].every(([f, m]) => v.ask(f) === m)) return c.p;
  const used = new Map<string, MapData | null | undefined>(), p = build(ed, v, used); cache.set(v.d, { version: v.d.version, fgd: ed.lib.fgd, used, p }); return p;
}
export const openView = (ed: Editor): View => ({ d: ed.doc, ask: (f) => { const m = ed.lib.instance(ed.path, f), ok = m && mayLook(ed, ed.path, f); return ok === false ? null : ok === undefined ? undefined : m; }, path: ed.path, mine: true, pre: '' });
/** Waits until every instance file is read, also those inside others. They are read in the background, and until then they look empty. */
export async function warm(ed: Editor, v: View = openView(ed), ms = 10000) {
  const end = performance.now() + ms, files = (l: Iterable<Obj>) => [...l].filter(isInst).map((e) => keyOf(e, 'file') ?? '').filter(Boolean), seen = new Set<string>(); let todo = files(v.d.objects.values()), odd = false;
  while (todo.length && performance.now() < end) {
    const next: string[] = [];
    for (const f of new Set(todo)) { if (seen.has(f)) continue; const m = v.ask(f); if (m === undefined) { next.push(f); continue; } seen.add(f); if (m) for (const g of files(m.objects)) if (/\$/.test(g)) odd = true; else next.push(g); }
    todo = next.filter((f) => !seen.has(f)); if (todo.some((f) => v.ask(f) === undefined)) await wait(20);
  }
  // A file name filled in from outside is only known once things are in place.
  while (odd && performance.now() < end && placed(ed, v).loading) await wait(20);
}

/** Another map file, read without opening it. */
export function fileView(ed: Editor, path: string, d: Doc): View {
  const got = new Map<string, MapData | null | undefined>();
  return { d, path, mine: false, pre: '', ask: (f) => { const k = f.toLowerCase().replace(/\\/g, '/'); if (!got.has(k)) { got.set(k, undefined); void window.api.readInstance(path, f).then((x) => got.set(k, x ? readVMF(x.text) : null), () => got.set(k, null)); } const m = got.get(k), ok = m && mayLook(ed, path, f); return ok === false ? null : ok === undefined ? undefined : m; } };
}
/** The map an open instance sits in, moved so that it fits around the instance as it is open now. */
export async function aroundView(ed: Editor): Promise<{ v: View; p: Placed; name: string }> {
  const up = ed.parent; if (!up) throw new Say('The open map was not entered as an instance from another map, so there is nothing around it. Use open_map with instance to go into one.');
  const base = fileView(ed, up.path, Doc.load(ed.openDoc(up.path)?.text() ?? (await window.api.readMap(up.path)).text)); await warm(ed, base);
  const p = placed(ed, base), me = p.insts.find((i) => !i.up && keyOf(i.e, 'file') === up.file && originOf(i.e).every((x, k) => Math.abs(x - up.at[k * 4 + 3]) < 0.1)), mine = (i: Inst | null): boolean => !!i && (i === me || mine(i.up)), m: Mat = undone(up.at), d = new Doc();
  d.reset({ objects: [...p.d.objects.values()].filter((o) => !mine(p.where.get(o.uid)?.inst ?? null)).map((o) => transformObj(o, m, { lock: true, scaleLock: true })), meta: blankMeta() });
  return { v: { ...base, d, pre: 'around ' }, p: { ...p, d }, name: up.name };
}

// ---- naming and measuring what is inside
export const numOf = (v: View, p: Placed | null, o: Obj): string | number => { const k = p?.where.get(o.uid)?.key ?? p?.insts.find((i) => i.up && i.uid === o.uid)?.key; return k ? v.pre + k : v.pre ? v.pre + o.id : o.id; };
/** How something is called in an answer, such as "door1-button (prop_button #12/34)". */
export function labelOf(v: View, p: Placed | null, o: Obj): string {
  if (o.kind === 'solid') { const h = p?.d.objects.get(o.parent) ?? v.d.objects.get(o.parent); return `brush #${numOf(v, p, o)}${h?.kind === 'entity' ? ` of ${labelOf(v, p, h)}` : ''}`; }
  const n = nameOf(o); return `${n ? n + ' ' : ''}(${classOf(o)} #${numOf(v, p, o)})`;
}
/** Bounds of one object. An instance counts as everything in it. */
export function boxOf(ed: Editor, v: View, p: Placed | null, o: Obj): Box {
  if (v.mine && v.d.objects.has(o.uid)) return ed.bounds([o.uid]);
  if (isInst(o) && p) { const b = emptyBox(); for (const s of partsOf(p, p.insts.filter((i) => i.uid === o.uid))) { const x = p.d.objects.get(s.uid); if (x?.kind === 'solid') unionBox(b, boundsOf(p.d, [x.uid], ed.scene.entBox)); } if (validBox(b)) return b; }
  const d = p?.d.objects.has(o.uid) ? p.d : v.d; return d.objects.has(o.uid) ? boundsOf(d, [o.uid], ed.scene.entBox) : ed.scene.entBox(o as Entity);
}
/** Something in an instance by its exact name in the game, with the instance of the map it is in, and what that one calls it, if anything. */
export function insideNamed(ed: Editor, name: string): { top: Entity; name: string | null } | null {
  if (!ed.doc.entities().some(isInst)) return null; const p = placed(ed), want = name.toLowerCase();
  for (const q of p.where.values()) { const o = p.d.objects.get(q.uid); if (!o || nameOf(o).toLowerCase() !== want) continue; let i = q.inst; while (i.up) i = i.up; const n = nameOf(o), st = Number(keyOf(i.e, 'fixup_style')) || 0, up = i.name.toLowerCase();
    return { top: i.e, name: !nameOf(i.e) ? null : st === 2 || /^[@!]/.test(n) ? n : st === 1 ? (want.endsWith('-' + up) ? n.slice(0, -up.length - 1) : null) : want.startsWith(up + '-') ? n.slice(up.length + 1) : null }; }
  return null;
}
/** Everything in these instances, and in the ones inside them. */
export function partsOf(p: Placed, l: Inst[]): Part[] { const all = new Set(l); for (const i of p.insts) if (i.up && all.has(i.up)) all.add(i); return [...all].flatMap((i) => i.parts); }
/** Why nothing in an instance can be read. */
export const noFile = (label: string, i: Inst) => (i.shut ? `The file of ${label}, ${i.file}, is outside the folders of the map, project and game, so it was not looked into. open_map with this instance asks the user.` : i.odd ? `${label} was not followed, because its file ${i.file} holds itself or there is too much in it.` : `The file of ${label}, ${i.file || '(none set)'}, was not found, so nothing in it can be read.`);
/** What a reference such as "12/34" or "door1/button" means. Null when it does not point into an instance. */
export function inner(v: View, p: Placed, ref: string): { inst?: Inst; part?: Part }[] | null {
  const seg = ref.replace(/^#/, '').split('/').map((s) => s.trim()); if (seg.length < 2 || seg.some((s) => !s)) return null;
  const is = (s: string, id: number, ...names: string[]) => { if (/^\d+$/.test(s) && Number(s) === id) return true; const m = glob(s); return names.some((n) => !!n && m(n)); };
  let at = p.insts.filter((i) => !i.up && is(seg[0], i.raw.id, nameOf(i.raw))); if (!at.length) return null;
  const word = (i: Inst) => labelOf(v, p, i.e);
  for (const s of seg.slice(1, -1)) { const now = p.insts.filter((i) => i.up && at.includes(i.up) && is(s, i.raw.id, nameOf(i.raw), nameOf(i.e))); if (!now.length) throw new Say(`${word(at[0])} holds no instance "${s}".`); at = now; }
  const last = seg[seg.length - 1], lost = at.find((i) => !i.data); if (lost) throw new Say(noFile(word(lost), lost));
  const parts = at.flatMap((i) => i.parts), hit = (f: (o: Obj) => boolean) => [...parts.filter((x) => f(x.raw)).map((part) => ({ part })), ...p.insts.filter((i) => i.up && at.includes(i.up) && f(i.raw)).map((inst) => ({ inst }))];
  let l: { inst?: Inst; part?: Part }[] = hit((o) => is(last, o.id, nameOf(o))); if (!l.length) l = parts.filter((x) => { const o = p.d.objects.get(x.uid); return !!o && is(last, NaN, nameOf(o)); }).map((part) => ({ part })); if (!l.length) l = hit((o) => o.kind === 'entity' && is(last, NaN, classOf(o)));
  if (!l.length) throw new Say(`Nothing in ${word(at[0])} is ${/^\d+$/.test(last) ? `numbered ${last}` : `named "${last}"`}.${near(last, parts.flatMap((x) => (x.raw.kind === 'entity' ? [nameOf(x.raw), classOf(x.raw)] : [])))} Use find with in: "${at[0].key}" to list what it holds.`);
  return l;
}
/** Something a read tool was pointed at: an object of the map, or one inside an instance, or an inner instance itself. */
export interface Thing { o: Obj; part?: Part; inst?: Inst }
/** Finds what a reference means, also inside instances. Only for looking: the map's own tools cannot change what is in another file. */
export function look(c: Claude, v: View, p: Placed, r: unknown, what?: string): Thing[] {
  const out = new Map<number, Thing>(), own = (l: Obj[]) => { for (const o of l) out.set(o.uid, { o, inst: isInst(o) ? p.insts.find((i) => i.uid === o.uid) : undefined }); };
  for (const x of [r].flat()) {
    const s = typeof x === 'string' ? x.trim() : '', into = s.includes('/') && !v.d.named(s).length ? inner(v, p, s) : null;
    if (into) { for (const { part, inst } of into) if (inst) out.set(inst.uid, { o: inst.e, inst }); else out.set(part!.uid, { o: p.d.objects.get(part!.uid) ?? part!.raw, part }); continue; }
    try { own(c.resolve(x, what, v.d)); } catch (e) {
      // The name something inside an instance has in the game, such as door1-button.
      const m = s && !/^#|^\d+$/.test(s) ? glob(s) : null, l = m ? [...p.where.values()].filter((q) => { const o = p.d.objects.get(q.uid); return !!o && !!nameOf(o) && m(nameOf(o)); }) : [];
      if (!(e instanceof Say) || !l.length) throw e; for (const part of l) out.set(part.uid, { o: p.d.objects.get(part.uid)!, part });
    }
  }
  return [...out.values()];
}
/** The entities a reference means in the map with its instances in place. An instance means everything in it. */
export function lookEntities(c: Claude, v: View, p: Placed, r: unknown, what?: string): Entity[] {
  const out = new Map<number, Entity>();
  for (const t of look(c, v, p, r, what)) {
    const l = t.inst?.data ? partsOf(p, [t.inst]).map((q) => p.d.objects.get(q.uid)) : [p.d.objects.get(t.o.uid)];
    for (const o of l) { const e = o?.kind === 'solid' ? p.d.objects.get(o.parent) : o; if (e?.kind === 'entity') out.set(e.uid, e); else if (!t.inst) throw new Say(`${labelOf(v, p, t.o)} is not an entity, so it has no connections. Give an entity.`); }
  }
  return [...out.values()];
}
/** Bounds of a reference that points into an instance, for measuring and pictures. Null when it does not. */
export function innerSpot(c: Claude, r: unknown): { box: Box; at: Vec3; uids: Set<number>; label: string } | null {
  if (![r].flat().some((x) => typeof x === 'string' && !/^selected$/i.test(x)) || !c.d.entities().some(isInst)) return null;
  const v = openView(c.ed), p = placed(c.ed, v), l = look(c, v, p, r); if (!l.some((t) => t.part || t.inst?.up)) return null;
  const box = emptyBox(), uids = new Set<number>(); for (const t of l) { unionBox(box, boxOf(c.ed, v, p, t.o)); uids.add(t.o.uid); for (const q of t.inst ? partsOf(p, [t.inst]) : []) uids.add(q.uid); for (const k of p.d.kids.get(t.o.uid) ?? []) uids.add(k); }
  const o = l[0].o; return { box, uids, at: l.length === 1 && o.kind === 'entity' && !l[0].inst && isPoint(p.d, o) ? originOf(o) : boxCenter(box), label: l.length === 1 ? labelOf(v, p, o) : `${l.length} objects` };
}
/** What instances of the open map hold, where it is in the map, with the instance each belongs to. Hidden things are left out. */
export function filling(ed: Editor): { o: Obj; top: Inst; key: string }[] {
  if (!ed.doc.entities().some(isInst)) return [];
  const p = placed(ed), top = (i: Inst): Inst => (i.up ? top(i.up) : i), ok = new Map<Inst, boolean>();
  for (const i of p.insts) if (!i.up) ok.set(i, ed.isVisible(i.uid));
  return [...p.where.values()].flatMap((q) => { const o = p.d.objects.get(q.uid), t = top(q.inst); return o && o.ed.shown && ok.get(t) ? [{ o, top: t, key: q.key }] : []; });
}
