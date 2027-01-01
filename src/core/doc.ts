import { freshNames, gatesOf, hiddenIn } from './gates';
import { readOverlay, isOverlay, transformOverlay } from './overlay';
import { type Box, emptyBox, growBox, type Mat, applyPoint, applyVec, matToAngles, anglesToMat, compose, parseVec, unionBox, validBox, vecStr, type Vec3, det } from './math';
import { withQuotes } from './quotes';
import { classOf, type Entity, keyOf, type Meta, newEditor, type Obj, type Solid, WORLD, withKey } from './model';
import { paintReady, paints, readyPaint } from './paintmap';
import { follow } from './reshape';
import { geoOf, type LockOpts, transformSolid } from './solid';
import { blankMeta, type MapData, readVMF, writeVMF } from './vmf';

type Change = [uid: number, before: Obj | undefined, after: Obj | undefined];
interface Step { name: string; changes: Change[]; meta: [Meta, Meta]; sel: [Set<number>, Set<number>]; key?: string; time: number }
export interface DocEvent { changed: Set<number>; meta: boolean; selection: boolean; all?: boolean }

export class Tx {
  readonly touched = new Map<number, Obj | undefined>();
  meta: Meta; sel: Set<number>;
  constructor(readonly doc: Doc) { this.meta = doc.meta; this.sel = doc.selection; }
  get(uid: number) { return this.touched.has(uid) ? this.touched.get(uid) : this.doc.objects.get(uid); }
  set(o: Obj) { this.touched.set(o.uid, o); }
  remove(uid: number) { this.touched.set(uid, undefined); }
  /** Adds an object with fresh ids and returns it. */
  add<T extends Obj>(o: T): T {
    const r = { ...o, uid: this.doc.nextUid++, id: this.doc.nextId++ };
    if (r.kind === 'solid') r.sides = r.sides.map((s) => ({ ...s, id: this.doc.nextSide++ }));
    this.touched.set(r.uid, r);
    return r;
  }
  /** Gives ids to sides that have none, such as those made by a cut. */
  fill(s: Solid): Solid { return s.sides.some((x) => !x.id) ? { ...s, sides: s.sides.map((x) => x.id ? x : { ...x, id: this.doc.nextSide++ }) } : s; }
}

export class Doc {
  objects = new Map<number, Obj>();
  meta: Meta = blankMeta();
  selection = new Set<number>();
  undoSteps: Step[] = []; redoSteps: Step[] = [];
  nextUid = 1; nextId = 2; nextSide = 1; nextGroup = 1;
  /** Children of each entity, kept in step with objects. */
  kids = new Map<number, Set<number>>();
  /** Bumps on every change; `savedAt` is its value at the last save. */
  version = 0; savedStep: Step | null = null;
  repairs: string[] = [];
  private listeners = new Set<(e: DocEvent) => void>();
  private preview = new Map<number, Obj | undefined>();

  static load(text: string): Doc { const d = new Doc(); d.reset(withQuotes(readVMF(text))); return d; }
  reset(m: MapData) {
    this.objects = new Map(m.objects.map((o) => [o.uid, o]));
    this.meta = m.meta; this.repairs = m.repairs ?? []; this.selection = new Set(); this.undoSteps = []; this.redoSteps = []; this.kids.clear();
    let uid = 0, id = m.meta.worldId, side = 0, grp = 0;
    for (const o of m.objects) {
      uid = Math.max(uid, o.uid); id = Math.max(id, o.id || 0);
      if (o.kind === 'solid') { for (const s of o.sides) side = Math.max(side, s.id || 0); this.link(o, true); }
    }
    for (const g of m.meta.groups) grp = Math.max(grp, g.id);
    // Solids, entities and groups share one id space in Hammer.
    this.nextUid = uid + 1; this.nextId = Math.max(id, grp) + 1; this.nextSide = side + 1; this.nextGroup = this.nextId;
    this.savedStep = null; this.version++;
    this.emit({ changed: new Set(), meta: true, selection: true, all: true });
  }
  private link(o: Solid, on: boolean) {
    if (o.parent === WORLD) return;
    const k = this.kids.get(o.parent) ?? this.kids.set(o.parent, new Set()).get(o.parent)!;
    if (on) k.add(o.uid); else { k.delete(o.uid); if (!k.size) this.kids.delete(o.parent); }
  }
  on(f: (e: DocEvent) => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  private emit(e: DocEvent) { for (const f of [...this.listeners]) f(e); }
  /** The object as it should be shown now, including an edit still in progress. */
  shown(uid: number) { return this.preview.has(uid) ? this.preview.get(uid) : this.objects.get(uid); }
  /** Shows unfinished edits without touching history. Null clears them. */
  setPreview(list: Obj[] | null) {
    const changed = new Set(this.preview.keys());
    this.preview.clear();
    for (const o of list ?? []) { this.preview.set(o.uid, o); changed.add(o.uid); }
    if (changed.size) this.emit({ changed, meta: false, selection: false });
  }

  private put(uid: number, o: Obj | undefined) {
    const was = this.objects.get(uid);
    if (was?.kind === 'solid') this.link(was, false);
    if (o) { this.objects.set(uid, o); if (o.kind === 'solid') this.link(o, true); } else this.objects.delete(uid);
  }
  /**
   * The one way to change a map. Edits with the same `key` close together
   * join into one undo step (typing, sliders).
   */
  edit(name: string, fn: (tx: Tx) => void, key?: string) {
    const tx = new Tx(this);
    fn(tx);
    // The first thing with paint turns paint on for the map, in the same step.
    if (!paintReady(tx.meta.world) && [...tx.touched].some(([u, o]) => paints(o) && !paints(this.objects.get(u)))) tx.meta = { ...tx.meta, world: readyPaint(tx.meta.world) };
    const changes: Change[] = [];
    for (const [uid, after] of tx.touched) { const before = this.objects.get(uid); if (before !== after) changes.push([uid, before, after]); }
    const sel = new Set([...tx.sel].filter((u) => tx.get(u)));
    const pv = new Set(this.preview.keys());
    this.preview.clear();
    if (!changes.length && tx.meta === this.meta) { if (pv.size) this.emit({ changed: pv, meta: false, selection: false }); this.select(sel); return; }
    const last = this.undoSteps[this.undoSteps.length - 1], now = Date.now();
    const step: Step = { name, changes, meta: [this.meta, tx.meta], sel: [this.selection, sel], key, time: now };
    if (key && last?.key === key && now - last.time < 1500 && last !== this.savedStep) {
      const m = new Map(last.changes.map((c) => [c[0], c]));
      for (const c of changes) { const o = m.get(c[0]); if (o) o[2] = c[2]; else { last.changes.push(c); m.set(c[0], c); } }
      last.meta[1] = tx.meta; last.sel[1] = sel; last.time = now;
    } else this.undoSteps.push(step);
    this.redoSteps = [];
    this.apply(changes.map(([u, , a]) => [u, a]), tx.meta, sel, pv);
  }
  private apply(list: [number, Obj | undefined][], meta: Meta, sel: Set<number>, extra?: Set<number>) {
    const changed = new Set(extra), metaChanged = meta !== this.meta;
    for (const [u, o] of list) { this.put(u, o); changed.add(u); }
    this.meta = meta; this.selection = sel; this.version++;
    this.emit({ changed, meta: metaChanged, selection: true });
  }
  undo() { const s = this.undoSteps.pop(); if (!s) return; this.redoSteps.push(s); this.apply(s.changes.map(([u, b]) => [u, b]), s.meta[0], new Set(s.sel[0])); return s.name; }
  redo() { const s = this.redoSteps.pop(); if (!s) return; this.undoSteps.push(s); this.apply(s.changes.map(([u, , a]) => [u, a]), s.meta[1], new Set(s.sel[1])); return s.name; }
  get lastStep() { return this.undoSteps[this.undoSteps.length - 1] ?? null; }
  get dirty() { return this.lastStep !== this.savedStep; }
  markSaved(step = this.lastStep) { this.savedStep = step; if (step) step.key = undefined; this.emit({ changed: new Set(), meta: true, selection: false }); }
  text() { return writeVMF({ objects: this.objects.values(), meta: this.meta }); }

  select(uids: Iterable<number>) {
    const s = new Set(uids);
    if (s.size === this.selection.size && [...s].every((u) => this.selection.has(u))) return;
    this.selection = s;
    this.emit({ changed: new Set(), meta: false, selection: true });
  }
  childrenOf(uid: number): Solid[] { return [...(this.kids.get(uid) ?? [])].map((u) => this.shown(u) as Solid).filter(Boolean); }
  /** The outermost group something is in. */
  topGroup(uid: number): number | undefined { let g = this.objects.get(uid)?.ed.group; const seen = new Set<number>(); while (g !== undefined && !seen.has(g)) { seen.add(g); const up = this.meta.groups.find((x) => x.id === g)?.ed.group; if (up === undefined) return g; g = up; } return g; }
  /** What a click on an object should pick up: its entity, then its whole group. */
  whole(uid: number): number[] {
    let o = this.objects.get(uid);
    if (!o) return [];
    if (o.kind === 'solid' && o.parent !== WORLD) o = this.objects.get(o.parent) ?? o;
    if (o.ed.group === undefined) return [o.uid];
    const top = (g: number) => { const seen = new Set<number>(); for (;;) { const p = this.meta.groups.find((x) => x.id === g)?.ed.group; if (p === undefined || seen.has(p)) return g; seen.add(p); g = p; } };
    const g = top(o.ed.group), out: number[] = [], memo = new Map<number, number>();
    for (const x of this.objects.values()) if (x.ed.group !== undefined && (x.kind === 'entity' || x.parent === WORLD)) {
      const t = memo.get(x.ed.group) ?? memo.set(x.ed.group, top(x.ed.group)).get(x.ed.group)!;
      if (t === g) out.push(x.uid);
    }
    return out;
  }
  /** Selected solids and entities, with the brushes of selected brush entities included. */
  leaves(uids: Iterable<number> = this.selection): Set<number> {
    const out = new Set<number>();
    for (const u of uids) { out.add(u); for (const k of this.kids.get(u) ?? []) out.add(k); if (this.objects.get(u)?.kind === 'entity') for (const k of this.gateParts(u)) out.add(k); }
    return out;
  }
  /** The hidden entities of a logic gate, which go wherever it goes. */
  private gateParts(u: number): number[] { const g = gatesOf(this).main.get(u); return g?.made ? g.parts : []; }
  selectedSolids(): Solid[] { return [...this.leaves()].map((u) => this.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid'); }
  selectedEntities(): Entity[] {
    const out = new Map<number, Entity>();
    for (const u of this.selection) { const o = this.objects.get(u); let e = o?.kind === 'solid' ? this.objects.get(o.parent) : o; if (e?.kind === 'entity') e = this.objects.get(hiddenIn(this, e.uid)?.main ?? e.uid); if (e?.kind === 'entity') out.set(e.uid, e); }
    return [...out.values()];
  }
  entities(): Entity[] { const r: Entity[] = []; for (const o of this.objects.values()) if (o.kind === 'entity') r.push(o); return r; }
  named(name: string): Entity[] {
    const n = name.toLowerCase(), star = n.endsWith('*') ? n.slice(0, -1) : null;
    return this.entities().filter((e) => { const t = keyOf(e, 'targetname')?.toLowerCase(); return (t !== undefined && t !== '' && (star !== null ? t.startsWith(star) : t === n)) || classOf(e).toLowerCase() === n; });
  }
}

export const isPoint = (d: Doc, e: Entity) => !d.kids.has(e.uid);
export const originOf = (e: Entity): Vec3 => parseVec(keyOf(e, 'origin'));
/** Rotation of an entity as shown. Lights store pitch the other way up in its own key. */
export const anglesOf = (e: Entity): Vec3 => {
  const a = parseVec(keyOf(e, 'angles')), p = keyOf(e, 'pitch');
  if (p !== undefined && classOf(e).startsWith('light')) a[0] = -(Number(p) || 0);
  return a;
};
const POINT_KEYS = ['basisorigin', 'point0', 'point1', 'lightingorigin_pos'];
/** Places kept as one point or as two with a comma, such as the ends of a hinge. */
const AXIS_KEYS = ['hingeaxis', 'slideaxis', 'springaxis', 'axis', 'targetpoint', 'position2', 'attachpoint'];
const DIR_KEYS = ['basisu', 'basisv', 'basisnormal'];

export function transformObj(o: Obj, m: Mat, lock: LockOpts): Obj {
  if (o.kind === 'solid') { const s = transformSolid(o, m, lock); return s.ed.extra.length ? { ...s, ed: follow(s.ed, m) } : s; }
  if (isOverlay(o) && readOverlay(o)) return transformOverlay(o, m);
  let e = o;
  const origin = keyOf(e, 'origin');
  if (origin !== undefined) e = withKey(e, 'origin', vecStr(applyPoint(m, parseVec(origin))));
  const turned = [0, 1, 2, 4, 5, 6, 8, 9, 10].some((i) => Math.abs(m[i] - (i % 5 === 0 ? 1 : 0)) > 1e-9);
  if (turned) {
    // Only the rotation applies to angles, so take out any stretch.
    const r = [...m] as Mat; r[3] = r[7] = r[11] = 0;
    for (let c = 0; c < 3; c++) { const l = Math.hypot(r[c], r[c + 4], r[c + 8]) || 1; r[c] /= l; r[c + 4] /= l; r[c + 8] /= l; }
    const pure = [0, 5, 10].every((i) => Math.abs(Math.abs(r[i]) - 1) < 1e-6) && det(r) > 0 && r[0] > 0 && r[5] > 0;
    if (!pure && (keyOf(e, 'angles') !== undefined || origin !== undefined)) {
      let a = compose(r, anglesToMat(anglesOf(e)));
      if (det(r) < 0) a = compose(a, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0]);
      const ang = matToAngles(a);
      if (keyOf(e, 'pitch') !== undefined && classOf(e).startsWith('light')) e = withKey(e, 'pitch', vecStr([ang[0] > 180 ? 360 - ang[0] : -ang[0], 0, 0]).split(' ')[0]);
      e = withKey(e, 'angles', vecStr(ang));
    }
    for (const k of DIR_KEYS) { const v = keyOf(e, k); if (v !== undefined) e = withKey(e, k, vecStr(applyVec(r, parseVec(v)))); }
  }
  for (const k of AXIS_KEYS) { const v = keyOf(e, k), l = v?.split(',') ?? []; if (l.length && l.length < 3 && (k !== 'axis' || l.length === 2) && l.every((x) => /^\s*-?[\d.]+\s+-?[\d.]+\s+-?[\d.]+\s*$/.test(x)) && l.some((x) => parseVec(x).some((n) => n))) e = withKey(e, k, l.map((x) => vecStr(applyPoint(m, parseVec(x)))).join(', ')); }
  for (const k of POINT_KEYS) { const v = keyOf(e, k); if (v !== undefined && /^\s*-?[\d.]+\s+-?[\d.]+\s+-?[\d.]+\s*$/.test(v)) e = withKey(e, k, vecStr(applyPoint(m, parseVec(v)))); }
  return e;
}
export type EntBox = (e: Entity) => Box;
export function boundsOf(d: Doc, uids: Iterable<number>, ent: EntBox): Box {
  const b = emptyBox();
  for (const u of uids) {
    const o = d.shown(u);
    if (!o) continue;
    if (o.kind === 'solid') unionBox(b, geoOf(o).box);
    else if (d.kids.has(u)) { for (const s of d.childrenOf(u)) unionBox(b, geoOf(s).box); } else unionBox(b, ent(o));
  }
  if (!validBox(b)) growBox(b, [0, 0, 0]);
  return b;
}

/** Copies objects as a small VMF, so they paste into any map (or another editor). */
export function copyText(d: Doc, uids: Iterable<number>): string {
  const all = d.leaves(uids), objs: Obj[] = [];
  for (const u of all) { const o = d.objects.get(u); if (o) objs.push(o.kind === 'solid' && o.parent !== WORLD && !all.has(o.parent) ? { ...o, parent: WORLD } : o); }
  const used = new Set(objs.map((o) => o.ed.group)); for (const g of used) { const up = d.meta.groups.find((x) => x.id === g)?.ed.group; if (up !== undefined) used.add(up); }
  return writeVMF({ objects: objs, meta: { ...blankMeta(), groups: d.meta.groups.filter((g) => used.has(g.id)) } });
}
/** Adds pasted objects, selected, with new ids. Returns the uids. */
export function pasteInto(tx: Tx, data: MapData, change: (o: Obj) => Obj = (o) => o): number[] {
  const parents = new Map<number, number>(), groups = new Map<number, number>(), out: number[] = []; withQuotes(data);
  for (const g of data.meta.groups) groups.set(g.id, tx.doc.nextId++);
  const known = new Set<number>();
  const walk = (v: Meta['visgroups']) => v.forEach((g) => { known.add(g.id); walk(g.kids); });
  walk(tx.meta.visgroups);
  if (groups.size) tx.meta = { ...tx.meta, groups: [...tx.meta.groups, ...data.meta.groups.map((g) => ({ id: groups.get(g.id)!, ed: { ...g.ed, group: g.ed.group === undefined ? undefined : groups.get(g.ed.group) } }))] };
  const clean = (o: Obj): Obj => ({ ...o, hidden: false, ed: { ...o.ed, shown: true, group: o.ed.group === undefined ? undefined : groups.get(o.ed.group), visgroups: o.ed.visgroups.filter((v) => known.has(v)) } });
  for (const o of data.objects) if (o.kind === 'entity') { const e = tx.add(change(clean(o))); parents.set(o.uid, e.uid); out.push(e.uid); }
  const sides = new Map<number, number>();
  for (const o of data.objects) if (o.kind === 'solid') { const s = tx.add({ ...change(clean(o)), parent: parents.get(o.parent) ?? WORLD } as Solid); if (s.sides.length === o.sides.length) s.sides.forEach((x, i) => sides.set(o.sides[i].id, x.id)); if (s.parent === WORLD) out.push(s.uid); }
  freshNames(tx, out);
  // Overlays and cubemaps copied together with their walls stay on the copies.
  for (const u of out) { const e = tx.get(u); if (e?.kind === 'entity') for (const [k, v] of e.keys) if (/^sides2?$/i.test(k) && /^[\d\s]+$/.test(v)) { const l = v.split(/\s+/).filter(Boolean).map(Number), n = l.map((x) => sides.get(x) ?? x); if (n.some((x, i) => x !== l[i])) tx.set(withKey(tx.get(u) as Entity, k, n.filter((_, i) => sides.has(l[i])).join(' '))); } }
  return out;
}
export const newEntity = (keys: [string, string][]): Entity => ({ kind: 'entity', uid: 0, id: 0, keys, outputs: [], ed: newEditor('220 30 220'), extra: [], hidden: false });
export { validBox, type Box };
