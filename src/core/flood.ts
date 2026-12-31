// What `mopt` and `mseal` share: reading a map the way vbsp does, and cutting its space into cells that can be flooded.
import { parseKV, writeKV } from './kv';
import { anglesToMat, applyPoint, type Box, compose, dot, emptyBox, growBox, type Mat, parseVec, translation, type Vec3 } from './math';
import { classOf, type Entity, keyOf, type Solid, WORLD } from './model';
import { clipPoly, type Plane, planeQuad, transformSolid } from './solid';
import { type MapData, readVMF } from './vmf';
import type { Vmt } from './vmt';

/** What a material does to a brush: `solid` seals and blocks sight, `clear` does neither, `special` must not be touched. */
export type MaterialKind = 'solid' | 'clear' | 'special';
export type AskMaterial = ((name: string) => MaterialKind | undefined) | undefined;
export type AskInstance = ((file: string) => MapData | undefined) | undefined;

export const TOUCH = 0.02;
const BLOCK = 1024, CELLS = 1 << 20;
const NAMED_CLEAR = /glass|grate|grating|fence|chainlink|window(?!s?ill)|translucent/i;
const LIQUID = /water|slime|goo(?![a-z])|liquid|lava/i;

/** Reads a map the way vbsp does: whatever sits in a hidden block is not there, and everything else is, whatever its editor settings say. */
export function readCompiled(text: string): MapData {
  if (!/\bhidden\b|"visgroupshown"\s+"0"/i.test(text)) return lastSaid(readVMF(text));
  const out: string[] = [];
  writeKV(parseKV(text).filter((k) => k.key !== 'hidden').map((k) => k.kids ? { ...k, kids: k.kids.filter((x) => x.key !== 'hidden') } : k), 0, out);
  const d = readVMF(out.join('\n'));
  return lastSaid({ ...d, objects: d.objects.map((o) => o.ed.shown ? o : { ...o, ed: { ...o.ed, shown: true } }) });
}
/** Of a key that is written twice, the last value counts. */
const last = (keys: [string, string][]) => { const n = keys.map(([k]) => k.toLowerCase()); return new Set(n).size === n.length ? keys : keys.filter((_, i) => n.lastIndexOf(n[i]) === i); };
const lastSaid = (d: MapData): MapData => ({ ...d, meta: { ...d.meta, world: last(d.meta.world) }, objects: d.objects.map((o) => { if (o.kind !== 'entity') return o; const keys = last(o.keys); return keys === o.keys ? o : { ...o, keys }; }) });
/** A brush or a point entity as vbsp gets it, with the instances put in place. `own` are the map's own. */
export interface Placed { solids: { s: Solid; cls?: string; own: boolean }[]; points: { name: string; cls: string; at: Vec3; named: boolean }[] }
/** An instance that cannot be looked into. Without `at`, its place is not known either. */
export interface Lost { file: string; at?: Vec3 }
/** Answers with the file of an instance that cannot be looked into, if there is one. With `lost`, those are listed there instead and the rest is still read. */
export function gather(data: MapData, ask: AskInstance, skip: (s: Solid) => boolean, out: Placed, at?: Mat, depth = 0, lost?: Lost[]): string | undefined {
  const ents = new Map<number, Entity>(), gone = (e: Entity) => e.hidden || !e.ed.shown;
  for (const o of data.objects) if (o.kind === 'entity') ents.set(o.uid, o);
  for (const s of data.objects) {
    if (s.kind !== 'solid' || !s.ed.shown) continue;
    const e = s.parent === WORLD ? undefined : ents.get(s.parent);
    if (s.parent !== WORLD && (!e || gone(e)) || at && skip(s)) continue;
    out.solids.push({ s: at ? transformSolid(s, at, { lock: true, scaleLock: true }) : s, cls: e && classOf(e), own: !at });
  }
  for (const e of ents.values()) {
    if (gone(e)) continue;
    const cls = classOf(e), o = keyOf(e, 'origin');
    if (cls !== 'func_instance') { if (o && !o.includes('$')) out.points.push({ name: `${cls} ${e.id}`, cls, at: at ? applyPoint(at, parseVec(o)) : parseVec(o), named: !!keyOf(e, 'targetname') }); continue; }
    const file = keyOf(e, 'file'), turn = keyOf(e, 'angles') ?? '';
    if (!file) continue;
    // A place that is filled in by whoever uses the instance is not worked out here.
    const inner = depth > 15 || /\$/.test(file + turn + o) ? undefined : ask?.(file);
    if (!inner) { if (!lost) return file; lost.push({ file, at: /\$/.test(o ?? '') || depth > 15 ? undefined : at ? applyPoint(at, parseVec(o)) : parseVec(o) }); continue; }
    const here = compose(translation(parseVec(o)), anglesToMat(parseVec(turn))), bad = gather(inner, ask, skip, out, at ? compose(at, here) : here, depth + 1, lost);
    if (bad) return bad;
  }
}

/** Entities that vbsp turns into map data before it looks for leaks. */
export const BAKED = /^(prop_static|prop_detail|info_overlay|env_cubemap|func_instance|info_no_dynamic_shadow|(func_detail|func_viscluster)$)/i;

/** The kind of a material. `text` is its file together with every file it includes: a `%compile` line anywhere makes it special. */
export const materialKind = (v: Vmt, text: string): MaterialKind =>
  /water/i.test(v.shader) || /%compile/i.test(text) ? 'special' : v.translucent || v.alphatest || v.additive || v.alpha < 1 ? 'clear' : 'solid';
export type Sort = MaterialKind | 'sky' | 'none' | 'water';
export function sortOf(name: string, ask: AskMaterial): Sort {
  const m = name.toLowerCase().replace(/\\/g, '/');
  if (m.startsWith('tools/')) {
    if (/^tools\/tools(nodraw|black)/.test(m)) return 'solid';
    if (/^tools\/toolsskybox/.test(m)) return 'sky';
    return /^tools\/tools(hint|skip)/.test(m) ? 'none' : 'special';
  }
  if (LIQUID.test(m)) return ask?.(name) === 'solid' ? 'solid' : 'water';
  return ask?.(name) ?? (NAMED_CLEAR.test(m) ? 'clear' : 'solid');
}

export const SOLID = 0, WATER = 1, GATE = 2;
/** `free`: cells inside may still be cut by others. `more`: planes that cut whatever lies inside this brush. */
export interface Brush { s: Solid; id: number; kind: number; free: boolean; planes: Plane[]; verts: Vec3[]; box: Box; more?: Plane[]; /** Planes that say where the brush is but do not cut space, by their place in `planes`. */ idle?: boolean[] }
/** A convex piece of space. The planes of every brush touching it have been cut away, so it is wholly in or out of each. */
export interface Cell { portals: Portal[]; in: Brush[]; kids?: [Cell, Cell]; plane?: Plane; index: number; label: number; box: Box }
/** The opening between two cells. The normal points into `front`. */
export interface Portal { poly: Vec3[]; plane: Plane; front: Cell; back: Cell }

const newCell = (): Cell => ({ portals: [], in: [], index: -1, label: 0, box: emptyBox() });
export const other = (p: Portal, c: Cell) => p.front === c ? p.back : p.front;
function link(poly: Vec3[], plane: Plane, front: Cell, back: Cell) {
  const p: Portal = { poly, plane, front, back };
  front.portals.push(p); back.portals.push(p);
}
/** vbsp ignores openings this small, so they do not leak. */
export function tiny(poly: Vec3[]) {
  let n = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.2 && ++n === 3) return false; }
  return true;
}
function cut(c: Cell, plane: Plane): [Cell, Cell] {
  const { n, d } = plane, front = newCell(), back = newCell(), flip: Plane = { n: [-n[0], -n[1], -n[2]], d: -d };
  let poly = planeQuad(plane);
  // Where planes nearly coincide a sliver of the wall can be missing. The new opening must not run out through it.
  for (let a = 0; a < 3; a++) for (const s of [1, -1]) { const w: Plane = { n: [0, 0, 0], d: s > 0 ? c.box.max[a] : -c.box.min[a] }; w.n[a] = s; poly = clipPoly(poly, w); }
  for (const p of c.portals) {
    poly = clipPoly(poly, p.front === c ? { n: [-p.plane.n[0], -p.plane.n[1], -p.plane.n[2]], d: -p.plane.d } : p.plane);
    const far = other(p, c);
    if (far !== c) { const at = far.portals.indexOf(p); far.portals[at] = far.portals[far.portals.length - 1]; far.portals.pop(); }
    let lo = 0, hi = 0;
    for (const v of p.poly) { const q = dot(n, v) - d; if (q < lo) lo = q; if (q > hi) hi = q; }
    const put = (poly: Vec3[], to: Cell) => { if (poly.length > 2) p.front === c ? link(poly, p.plane, to, far) : link(poly, p.plane, far, to); };
    if (lo >= -TOUCH) put(p.poly, front);
    else if (hi <= TOUCH) put(p.poly, back);
    else { put(clipPoly(p.poly, plane), back); put(clipPoly(p.poly, flip), front); }
  }
  if (poly.length > 2) link(poly, plane, front, back);
  c.kids = [front, back]; c.plane = plane; c.portals = [];
  return c.kids;
}
/** The map has no end of tiny pieces. */
export class Knotty extends Error {}
/** Cuts a finished cell for one more brush. */
export function insert(leaves: Cell[], b: Brush) {
  const add = (c: Cell, list: Brush[]) => { for (const p of c.portals) for (const v of p.poly) growBox(c.box, v); c.in = list; c.index = leaves.length; leaves.push(c); };
  for (const c of [...leaves]) {
    if (c.kids || !meets(c.box, b.box)) continue;
    const span = (c: Cell, p: Plane) => { let lo = Infinity, hi = -Infinity; for (const x of c.portals) for (const v of x.poly) { const q = dot(p.n, v) - p.d; if (q < lo) lo = q; if (q > hi) hi = q; } return [lo, hi]; };
    if (b.planes.some((p) => span(c, p)[0] >= -TOUCH)) continue;
    let left = c;
    for (const p of b.planes) if (span(left, p)[1] > TOUCH) { const [f, k] = cut(left, p); add(f, c.in); add(k, c.in); left = k; }
    left.in = [...c.in, b];
  }
}
/** Cuts space along the brushes. `leaves` receives every finished cell. A brush that reaches less than `rough` into a cell does not cut it. */
export function partition(brushes: Brush[], box: Box, leaves: Cell[], rough = TOUCH, most = CELLS, block = BLOCK, /** How many axes the blocks are cut along. */ axes = 3): { root: Cell; outside: Cell } {
  const root = newCell(), outside = newCell();
  for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
    const plane: Plane = { n: [0, 0, 0], d: s > 0 ? box.max[a] : -box.min[a] }, u = (a + 1) % 3, v = (a + 2) % 3;
    plane.n[a] = s;
    const poly = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => { const p: Vec3 = [0, 0, 0]; p[a] = s > 0 ? box.max[a] : box.min[a]; p[u] = i ? box.max[u] : box.min[u]; p[v] = j ? box.max[v] : box.min[v]; return p; });
    link(s > 0 ? poly : poly.reverse(), plane, outside, root);
  }
  const todo: [Cell, Brush[]][] = [[root, brushes]];
  for (let job = todo.pop(); job; job = todo.pop()) {
    if (leaves.length > most) throw new Knotty();
    const [c, list] = job, pts: Vec3[] = [], b = c.box;
    for (const p of c.portals) for (const v of p.poly) { pts.push(v); growBox(b, v); }
    const near: Brush[] = [], planes: Plane[] = [];
    let shut = false;
    for (const x of list) {
      if (x.box.min[0] >= b.max[0] - rough || x.box.max[0] <= b.min[0] + rough || x.box.min[1] >= b.max[1] - rough || x.box.max[1] <= b.min[1] + rough || x.box.min[2] >= b.max[2] - rough || x.box.max[2] <= b.min[2] + rough) continue;
      let apart = false; const cuts: Plane[] = [];
      for (let i = 0; i < x.planes.length; i++) {
        const p = x.planes[i], [nx, ny, nz] = p.n; let lo = Infinity, hi = -Infinity;
        for (const v of pts) { const q = nx * v[0] + ny * v[1] + nz * v[2] - p.d; if (q < lo) lo = q; if (q > hi) hi = q; }
        if (lo >= -rough) { apart = true; break; }
        if (hi > rough && !x.idle?.[i]) cuts.push(p);
      }
      if (apart) continue;
      if (x.more && !cuts.length) for (const p of x.more) { let lo = Infinity, hi = -Infinity; for (const v of pts) { const q = dot(p.n, v) - p.d; if (q < lo) lo = q; if (q > hi) hi = q; } if (lo < -rough && hi > rough) cuts.push(p); }
      near.push(x);
      if (cuts.length) planes.push(...cuts); else if (x.kind === SOLID && !x.free) shut = true;
    }
    if (shut || !planes.length) {
      const whole = (x: Brush) => x.planes.every((p) => pts.every((v) => dot(p.n, v) - p.d <= rough));
      c.in = shut ? near.filter((x) => x.kind === SOLID && !x.free && whole(x)) : near; c.index = leaves.length; leaves.push(c); continue;
    }
    // Whole blocks first, as vbsp does, so an edit only disturbs the cells near it.
    let best: Plane | undefined;
    for (let a = 0; a < axes && !best; a++) {
      const lo = Math.floor((b.min[a] + 1) / block) + 1, hi = Math.ceil((b.max[a] - 1) / block) - 1;
      if (hi >= lo) { best = { n: [0, 0, 0], d: block * Math.floor((lo + hi) / 2) }; best.n[a] = 1; }
    }
    if (!best) {
      let top = -Infinity; const step = Math.max(1, Math.floor(planes.length / 16));
      for (let i = 0; i < planes.length; i += step) {
        const p = planes[i], [nx, ny, nz] = p.n; let f = 0, k = 0, on = 0, split = 0;
        for (const x of near) {
          let lo = Infinity, hi = -Infinity;
          for (const v of x.verts) { const q = nx * v[0] + ny * v[1] + nz * v[2] - p.d; if (q < lo) lo = q; if (q > hi) hi = q; }
          if (lo >= -TOUCH) { f++; if (lo < TOUCH) on++; } else if (hi <= TOUCH) { k++; if (hi > -TOUCH) on++; } else split++;
        }
        const score = 5 * on - 5 * split - Math.abs(f - k) + (Math.abs(nx) + Math.abs(ny) + Math.abs(nz) === 1 ? 5 : 0);
        if (score > top) { top = score; best = p; }
      }
    }
    const [f, k] = cut(c, best!);
    todo.push([f, near], [k, near]);
  }
  return { root, outside };
}
export const size = (b: Brush) => (b.box.max[0] - b.box.min[0]) * (b.box.max[1] - b.box.min[1]) * (b.box.max[2] - b.box.min[2]);
export const meets = (a: Box, b: Box, by = 0) => a.min.every((x, i) => x < b.max[i] + by && a.max[i] > b.min[i] - by);
export function cellAt(root: Cell, p: Vec3): Cell {
  let c = root;
  while (c.kids) c = c.kids[dot(c.plane!.n, p) >= c.plane!.d ? 0 : 1];
  return c;
}
/** What a ray needs of the cells. */
export interface Tree { plane: Float64Array; kid: Int32Array; walled: Uint8Array; root: number; deep: number }
function treeOf(top: Cell, solid: Uint8Array): Tree {
  const nodes: Cell[] = [], at = new Map<Cell, number>(); let deep = 1;
  for (let q: Cell[] = top.kids ? [top] : []; q.length; deep++) { for (const c of q) { at.set(c, nodes.length); nodes.push(c); } q = q.flatMap((c) => c.kids!.filter((k) => k.kids)); }
  const of = (c: Cell) => c.kids ? at.get(c)! : -c.index - 1, plane = new Float64Array(nodes.length * 4), kid = new Int32Array(nodes.length * 2), walled = new Uint8Array(nodes.length);
  nodes.forEach((c, i) => { const { n, d } = c.plane!; plane.set([n[0], n[1], n[2], d], i * 4); kid[i * 2] = of(c.kids![0]); kid[i * 2 + 1] = of(c.kids![1]); });
  // Those below come later in the list.
  for (let i = nodes.length - 1; i >= 0; i--) for (let k = 0; k < 2; k++) { const c = kid[i * 2 + k]; if (c < 0 ? solid[-c - 1] : walled[c]) walled[i] = 1; }
  return { plane, kid, walled, root: of(top), deep };
}
/** The cells once more, as plain numbers, for casting many rays. Rays pass cells in the order they lie in. */
export class Rays {
  /** The cell the ray is in, and where it enters and leaves it. */
  t0 = 0; t1 = 0; readonly tree: Tree;
  private readonly plane: Float64Array; private readonly kid: Int32Array; private readonly walled: Uint8Array; private readonly root: number;
  private readonly pend: Int32Array; private readonly ta: Float64Array; private readonly tb: Float64Array; private n = 0;
  private ox = 0; private oy = 0; private oz = 0; private dx = 0; private dy = 0; private dz = 0;
  /** `solid` says of each cell, by its index, whether a ray ends there. */
  constructor(from: Cell | Tree, private readonly solid: Uint8Array) {
    const t = this.tree = 'plane' in from && from.plane instanceof Float64Array ? from as Tree : treeOf(from as Cell, solid);
    this.root = t.root; this.plane = t.plane; this.kid = t.kid; this.walled = t.walled;
    this.pend = new Int32Array(t.deep + 2); this.ta = new Float64Array(t.deep + 2); this.tb = new Float64Array(t.deep + 2);
  }
  start(o: Vec3, d: Vec3, end: number) { this.ox = o[0]; this.oy = o[1]; this.oz = o[2]; this.dx = d[0]; this.dy = d[1]; this.dz = d[2]; this.n = 1; this.pend[0] = this.root; this.ta[0] = 0; this.tb[0] = end; }
  /** The index of the next cell in which the ray goes on for `least`, or -1. With `walls`, only of one that ends it. */
  next(least: number, walls: boolean): number {
    const { plane, kid, walled, solid, pend, ta, tb, ox, oy, oz, dx, dy, dz } = this; let n = this.n;
    while (n) {
      let c = pend[--n]; const t0 = ta[n]; let t1 = tb[n];
      while (c >= 0) {
        if (walls && !walled[c]) break;
        const q = c * 4, nx = plane[q], ny = plane[q + 1], nz = plane[q + 2], h = nx * ox + ny * oy + nz * oz - plane[q + 3], s = nx * dx + ny * dy + nz * dz, a = h + s * t0, b = h + s * t1;
        if (a >= 0 && b >= 0) c = kid[c * 2]; else if (a < 0 && b < 0) c = kid[c * 2 + 1]; else {
          const t = Math.min(t1, Math.max(t0, -h / s)), first = a >= 0 ? 0 : 1;
          pend[n] = kid[c * 2 + 1 - first]; ta[n] = t; tb[n++] = t1; c = kid[c * 2 + first]; t1 = t;
        }
      }
      if (c < 0 && t1 - t0 >= least && (!walls || solid[-c - 1])) { this.n = n; this.t0 = t0; this.t1 = t1; return -c - 1; }
    }
    this.n = 0; return -1;
  }
  /** How far a ray gets before a cell that ends it. */
  free(o: Vec3, d: Vec3, end: number, least: number): number { this.start(o, d, end); return this.next(least, true) < 0 ? end : this.t0; }
}
export function cordoned(data: MapData) {
  for (const k of [...data.meta.head, ...data.meta.tail]) if (/^cordons?$/i.test(k.key) && k.kids?.some((x) => x.key.toLowerCase() === 'active' && x.value === '1')) return true;
  return false;
}
