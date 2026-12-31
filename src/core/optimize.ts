import { BAKED, type Brush, type Cell, cellAt, cordoned, GATE, gather, Knotty, type MaterialKind, meets, other, partition, type Portal, type Placed, Rays, size, SOLID, type Sort, sortOf, tiny, TOUCH, WATER } from './flood';
import { type Box, dot, emptyBox, growBox, len, norm, sub, unionBox, type Vec3 } from './math';
import { type Entity, type Obj, type Solid } from './model';
import { clipPoly, geoOf, uvAt } from './solid';
import { CUBE, type Scene, SHORT, trace, type Traced } from './trace';
import type { MapData } from './vmf';

export { type MaterialKind, materialKind, readCompiled } from './flood';
export interface OptimizeOpts {
  /** Brush ids that must stay in the world. */
  keep?: Set<number>;
  /** Looks a material up. Without it, or when it answers undefined, the name decides. */
  material?: (name: string) => MaterialKind | undefined;
  /**
   * The map behind a func_instance, by its `file` as written, read with `readCompiled`. Always looked up from the main map, also for
   * instances inside instances, as vbsp does. An instance is only looked at, never changed. Without this, or when it answers undefined
   * for any instance, a map with instances is left as it is. `material` is asked about the materials in them too.
   */
  instance?: (file: string) => MapData | undefined;
  /**
   * How wide the columns are in which vbsp builds the world: 1024 for Portal 2, 4096 for Community Edition. Overlapping brushes hold back
   * everything in their column. The default suits both, but moves far less in Portal 2 than 1024 does. 1024 can change a texture in Community Edition.
   */
  column?: number;
  /** How much more of the map any one place may come to see, as a share of what it sees now. */
  slack?: number;
  /** Change nothing unless it removes at least this share of the openings between cells. 0 always changes what it can. */
  least?: number;
  /** Shares the slow part with other threads: starts them on the scene, does its own part with `mine`, and gives all parts. Null when that failed. */
  crew?: Crew;
}
export type Crew = (s: Scene, mine: () => Traced) => Traced[] | null;
export type KeepReason = 'asked' | 'displacement' | 'special material' | 'see-through' | 'broken' | 'seals the map' | 'separates areas' | 'touches water' | 'buried' | 'blocks sight' | 'overlaps another' | 'no gain';
export interface OptimizeReport { moved: number[]; kept: Partial<Record<KeepReason, number>>; message: string }

const NEAR = 64, VIEWS = 24, FEW = 2, SPOTS = 6, MANY = 1 << 14, LOOKS = 5000, SAMPLE = 800, ALONE = 60, AT_ONCE = 0.8, GROW = 5, ASK = 100;
/** Tool materials that are never drawn. */
const HIDDEN = /^tools[\\/]tools(?!black|skybox)/i;
/** Brushes that take part when vbsp cuts overlapping brushes: all but displacements. Clips are never seen, yet cutting one turns the list around too. */
const bites = (s: Solid) => !s.sides.some((x) => x.disp) && geoOf(s).verts.length > 3;
/** Brushes that can take the place of a drawn face: neither clips nor triggers. */
const shows = (s: Solid) => s.sides.some((x) => !HIDDEN.test(x.material) || /nodraw/i.test(x.material));

/**
 * How drawn faces of two brushes share part of a plane that `open` finds in open space: 0 not at all, 1 looking alike, 2 looking different.
 * vbsp shows one of the two while both are in the world, and both at once when only one of them is. `where` grows around the parts that look different.
 */
function level(a: Solid, b: Solid, open: (poly: Vec3[]) => boolean, where: Box): 0 | 1 | 2 {
  const ga = geoOf(a), gb = geoOf(b); let is: 0 | 1 | 2 = 0;
  for (const [i, p] of ga.planes.entries()) for (const [j, q] of gb.planes.entries()) {
    const f = ga.faces[i], g = gb.faces[j], x = a.sides[i], y = b.sides[j];
    if (f.length < 3 || g.length < 3 || dot(p.n, q.n) < 0.9999 || g.every((v) => Math.abs(dot(p.n, v) - p.d) > TOUCH) || HIDDEN.test(x.material) && HIDDEN.test(y.material)) continue;
    let poly = f;
    for (let k = 0; k < gb.planes.length && poly.length; k++) if (k !== j) poly = clipPoly(poly, gb.planes[k]);
    if (tiny(poly) || !open(poly.map((v) => [v[0] + p.n[0] * 0.1, v[1] + p.n[1] * 0.1, v[2] + p.n[2] * 0.1]))) continue;
    if (x.material.toLowerCase() !== y.material.toLowerCase() || x.lightmap !== y.lightmap || poly.some((v) => { const s = uvAt(x, v), t = uvAt(y, v); return Math.hypot(s[0] - t[0], s[1] - t[1]) > 0.1; })) { is = 2; for (const v of poly) growBox(where, v); }
    is ||= 1;
  }
  return is;
}
/** How many pieces are left of `a` after `b` is cut out of it, at most. vbsp gives a slanted brush the sides of its box too, and cuts along them. */
const parts = (a: Solid, b: Solid) => {
  const g = geoOf(b), x = geoOf(a);
  return g.planes.filter((p) => !p.n.some((n) => Math.abs(n) > 0.9999) && x.verts.some((v) => dot(p.n, v) - p.d > TOUCH)).length
    + [0, 1, 2].reduce((n, i) => n + +(x.box.min[i] < g.box.min[i] - TOUCH) + +(x.box.max[i] > g.box.max[i] + TOUCH), 0);
};
const boxy = (s: Solid) => geoOf(s).planes.every((p) => p.n.some((n) => Math.abs(n) > 0.9999));
const apart = (a: Solid, b: Solid) => geoOf(a).planes.some((p) => geoOf(b).verts.every((v) => dot(p.n, v) - p.d >= -TOUCH));
/**
 * vbsp cuts overlapping brushes against each other in an order that depends on every brush in the group. Taking one out can change
 * which texture shows somewhere else in it. `knot`: groups where that would be seen. `pair`: brushes with a level face themselves.
 * `spots`: where two cross so that vbsp cuts neither. The order of the whole tree decides there. `ties`: pairs of which either may be
 * cut. vbsp turns its list around with every cut, so any brush that takes part in one decides there. `loose`: every brush that does.
 */
function tangles(list: Solid[], open: (poly: Vec3[]) => boolean) {
  const l = [...list].sort((a, b) => geoOf(a).box.min[0] - geoOf(b).box.min[0]), up = l.map((_, i) => i), bad: number[] = [], spots: Box[] = [], pair = new Set<Solid>(), loose = new Map<Solid, number>(), odd: { a: Solid; b: Solid; where: Box; sure: boolean }[] = [];
  const find = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < l.length; i++) { const a = geoOf(l[i]).box; for (let j = i + 1; j < l.length && geoOf(l[j]).box.min[0] < a.max[0] - TOUCH; j++) {
    if (!meets(a, geoOf(l[j]).box, -TOUCH) || apart(l[i], l[j]) || apart(l[j], l[i])) continue;
    up[find(i)] = find(j);
    for (const s of [l[i], l[j]]) loose.set(s, (loose.get(s) ?? 0) + 1);
    const where = emptyBox(), how = shows(l[i]) && shows(l[j]) ? level(l[i], l[j], open, where) : 0;
    if (how) { pair.add(l[i]); pair.add(l[j]); }
    if (how === 2) {
      bad.push(i);
      const m = parts(l[i], l[j]), n = parts(l[j], l[i]);
      if (m > 1 && n > 1) spots.push(where);
      odd.push({ a: l[i], b: l[j], where, sure: (m < 2 || n < 2) && m !== n && boxy(l[i]) && boxy(l[j]) });
    }
  } }
  const roots = new Set(bad.map(find));
  const ties = odd.filter((o) => !o.sure || loose.get(o.a)! > 1 || loose.get(o.b)! > 1);
  return { pair, spots, ties, loose, knot: new Set(l.filter((_, i) => roots.has(find(i)))) };
}
const hash = (...k: number[]) => { let h = 2166136261; for (const x of k) { h = Math.imul(h ^ (x | 0), 16777619); h ^= h >>> 13; } h = Math.imul(h ^ h >>> 16, 0x5bd1e995); return (h ^ h >>> 15) >>> 0; };

/**
 * Moves world brushes that split space without hiding anything into func_detail.
 * The input is left alone. When anything is in doubt, the brush stays.
 */
export function optimize(data: MapData, opts: OptimizeOpts = {}): { data: MapData; report: OptimizeReport } {
  try { return work(data, opts); } catch (e) { if (!(e instanceof Knotty)) throw e; return { data, report: { moved: [], kept: {}, message: 'Nothing was changed: the map falls into too many tiny pieces.' } }; }
}
function work(data: MapData, opts: OptimizeOpts): { data: MapData; report: OptimizeReport } {
  const kept: Partial<Record<KeepReason, number>> = {}, ask = opts.material, slack = opts.slack ?? 0.05, least = opts.least ?? 0.04, wide = opts.column ?? 4096;
  const same = (message: string) => ({ data, report: { moved: [], kept, message } });
  if (cordoned(data)) return same('Nothing was changed: the map is being compiled with a cordon.');

  const sorts = new Map<string, Sort>(), sort = (n: string) => { let k = sorts.get(n); if (!k) sorts.set(n, k = sortOf(n, ask)); return k; };
  const all: Placed = { solids: [], points: [] };
  const shut = gather(data, opts.instance, (s) => s.sides.some((x) => x.disp), all);
  if (shut) return same(`Nothing was changed: the instance ${shut} could not be looked into.`);
  const brushes: Brush[] = [], live = new Set<Brush>(), why = new Map<Brush, KeepReason>(), bounds = emptyBox(), world: Solid[] = [], detail: Solid[] = [];
  const drop = (b: Brush, r: KeepReason) => { live.delete(b); why.set(b, r); };
  const count = (r: KeepReason) => { kept[r] = (kept[r] ?? 0) + 1; };
  for (const { s, cls: e, own } of all.solids) {
    const say = (r: KeepReason) => { if (own) count(r); };
    if (e && /^func_detail$/i.test(e) && bites(s)) detail.push(s);
    if (e && !/^func_areaportal/i.test(e)) continue;
    const g = geoOf(s);
    if (s.sides.length < 4 || g.verts.length < 4 || g.box.min.some((x) => Math.abs(x) > 1 << 17) || g.box.max.some((x) => Math.abs(x) > 1 << 17)) { if (!e) say('broken'); continue; }
    const kinds = new Set(s.sides.map((x) => sort(x.material)));
    if (bites(s)) world.push(s);
    // vbsp puts clips in the world with the func_detail ones. What else it does not count as solid is taken to go there too.
    if (bites(s) && ['special', 'clear', 'none'].some((k) => kinds.has(k as Sort))) detail.push(s);
    let kind = SOLID, no: KeepReason | undefined;
    if (e || s.sides.some((x) => /^tools[\\/]toolsareaportal/i.test(x.material))) kind = GATE;
    else if (kinds.has('water')) kind = WATER;
    else if (kinds.has('none') || kinds.has('special')) { say('special material'); continue; }
    else if (kinds.has('clear')) { say('see-through'); continue; }
    // A brush with a displacement is not part of the world's walls at all.
    else if (s.sides.some((x) => x.disp)) { say('displacement'); continue; }
    else if (kinds.has('sky')) no = 'special material';
    else if (opts.keep?.has(s.id)) no = 'asked';
    else if (!g.valid) no = 'broken';
    if (kind !== SOLID && !e) no = 'special material';
    const b: Brush = { s, id: s.id, kind, free: own && kind === SOLID && !no, planes: g.planes.filter((_, i) => g.faces[i].length > 2), verts: g.verts, box: g.box };
    brushes.push(b); unionBox(bounds, b.box);
    if (b.free) live.add(b); else if (own && no) why.set(b, no);
  }
  const total = () => { for (const r of why.values()) count(r); };
  const stop = (m: string) => { why.clear(); return same(m); };
  if (!live.size) { total(); return same('Nothing was changed: no brush could be moved.'); }

  const leaves: Cell[] = [];
  for (let a = 0; a < 3; a++) { bounds.min[a] -= 16; bounds.max[a] += 16; }
  const { root, outside } = partition(brushes, bounds, leaves);
  outside.label = -1;
  const hard = (c: Cell) => c.in.some((b) => b.kind === SOLID), gate = (c: Cell) => c.in.some((b) => b.kind === GATE), wet = (c: Cell) => c.in.some((b) => b.kind === WATER);
  const solid = leaves.map(hard);

  // Flood from the entities, as vbsp does. Whatever they do not reach is outside.
  const reach: Cell[] = [], seen = new Uint8Array(leaves.length), from: Vec3[] = [];
  for (const { name, cls, at: p } of all.points) {
    // vbsp passes over the ones at the very centre.
    if (BAKED.test(cls) || p.every((x) => x === 0)) continue;
    p[2] += 1;
    if (p.some((x, i) => x <= bounds.min[i] || x >= bounds.max[i])) return stop(`Nothing was changed: ${name} is outside the map, so it leaks.`);
    const c = cellAt(root, p);
    if (solid[c.index]) continue;
    from.push(p);
    if (!seen[c.index]) { seen[c.index] = 1; reach.push(c); }
  }
  if (!from.length) return stop('Nothing was changed: no entity marks the inside of the map.');
  for (let i = 0; i < reach.length; i++) for (const p of reach[i].portals) {
    const c = other(p, reach[i]);
    if (c !== outside && (seen[c.index] || solid[c.index])) continue;
    if (tiny(p.poly)) continue;
    if (c === outside) return stop('Nothing was changed: the map leaks.');
    seen[c.index] = 1; reach.push(c);
  }
  // Areas: the reached space, divided by the areaportals. Labels: -1 outside, -2 areaportal, from 1 an area.
  for (const c of leaves) c.label = solid[c.index] ? 0 : !seen[c.index] ? -1 : gate(c) ? -2 : 0;
  let areas = 0;
  for (const c of reach) {
    if (c.label) continue;
    const q = [c]; c.label = ++areas;
    for (let x = q.pop(); x; x = q.pop()) for (const p of x.portals) { const y = other(p, x); if (y !== outside && !y.label && !solid[y.index] && !tiny(p.poly)) { y.label = areas; q.push(y); } }
  }
  const wets = leaves.map(wet);

  // What a brush touches decides whether it may go at all.
  const holds = new Map<Brush, Cell[]>();
  for (const c of leaves) if (solid[c.index]) for (const b of c.in) if (live.has(b)) (holds.get(b) ?? holds.set(b, []).get(b)!).push(c);
  const opens = (c: Cell) => solid[c.index] && c.in.every((b) => b.kind !== SOLID || live.has(b));
  for (const b of [...live]) for (const c of holds.get(b) ?? []) {
    let r: KeepReason | undefined;
    if (wets[c.index]) r = 'touches water';
    for (const p of c.portals) { const o = other(p, c), l = o === outside ? -1 : o.label; if (l === -1) { r = 'seals the map'; break; } if (l === -2) r = 'separates areas'; else if (o !== outside && wets[o.index]) r ??= 'touches water'; }
    if (r) { drop(b, r); if (r === 'seals the map') break; }
  }
  const open = (poly: Vec3[], c = root): boolean => {
    if (tiny(poly)) return false;
    if (!c.kids) return seen[c.index] === 1;
    const { n, d } = c.plane!;
    return open(clipPoly(poly, { n: [-n[0], -n[1], -n[2]], d: -d }), c.kids[0]) || open(clipPoly(poly, c.plane!), c.kids[1]);
  };
  // vbsp builds the world in columns. Within one, any change can flip which of two level faces shows.
  const inWorld = tangles(world, open), columns = new Set<string>(), tied = new Set<string>();
  const across = (b: Box, visit: (k: string) => boolean) => { for (let x = Math.floor(b.min[0] / wide); x <= Math.floor(b.max[0] / wide); x++) for (let y = Math.floor(b.min[1] / wide); y <= Math.floor(b.max[1] / wide); y++) if (visit(`${x},${y}`)) return true; return false; };
  for (const b of inWorld.spots) across(b, (k) => { columns.add(k); return false; });
  for (const t of inWorld.ties) across(t.where, (k) => { tied.add(k); return false; });
  for (const b of [...live]) if (inWorld.pair.has(b.s) || inWorld.knot.has(b.s) || across(b.box, (k) => columns.has(k) || tied.has(k) && inWorld.loose.has(b.s))) drop(b, 'overlaps another');
  const inDetail = tangles([...detail, ...[...live].map((b) => b.s)], open);
  // The brushes in func_detail are cut in one go for the whole map. Where neither of two is cut, the order of the list still decides.
  const settled = inDetail.ties.some((t) => detail.includes(t.a) && detail.includes(t.b));
  for (const b of [...live]) if (inDetail.knot.has(b.s) || settled && inDetail.loose.has(b.s)) drop(b, 'overlaps another');
  /**
   * Brushes that touch open into each other, so a chain of them can join two areas although no single one does. Every area spreads
   * through the brushes that may go; where two meet, the bigger brush stays. `outside` counts as an area of its own.
   */
  const joints = () => {
    for (let again = true; again;) {
      again = false;
      const mark = new Int32Array(leaves.length), q: Cell[] = [], free = leaves.filter(opens);
      const clash = (...cells: Cell[]) => {
        if (!cells.every(opens)) return;
        const l = cells.flatMap((c) => c.in.filter((b) => b.kind === SOLID)).sort((a, b) => size(b) - size(a) || a.id - b.id), first = cells.find((c) => c.in.includes(l[0]))!;
        for (const b of first.in) if (live.has(b)) drop(b, 'separates areas');
        again = true;
      };
      const next = (c: Cell, p: Portal) => { const o = other(p, c); return o === outside ? -1 : solid[o.index] ? opens(o) ? o : 0 : o.label; };
      for (const c of free) for (const p of c.portals) { const o = next(c, p); if (typeof o !== 'number' || !o) continue; if (!mark[c.index]) { mark[c.index] = o; q.push(c); } if (o < 0 || mark[c.index] !== o) clash(c); }
      for (let i = 0; i < q.length; i++) for (const p of q[i].portals) {
        const o = next(q[i], p), m = mark[q[i].index];
        if (typeof o === 'number') continue;
        if (!mark[o.index]) { mark[o.index] = m; q.push(o); } else if (mark[o.index] !== m) clash(q[i], o);
      }
      if (!again) for (const c of free) if (!mark[c.index]) for (const b of c.in) if (live.has(b)) { drop(b, 'buried'); again = true; }
    }
  };
  joints();

  // Taking a panel out of a wall leaves a niche, which splits space more than the flat wall did.
  const splits = (list: Brush[], box: Box) => {
    const cells: Cell[] = []; let n = 0;
    partition(list, box, cells);
    for (const c of cells) if (!hard(c)) { n++; for (const p of c.portals) if (p.front === c && p.back.index >= 0 && !hard(p.back) && !tiny(p.poly)) n++; }
    return n;
  };
  const gain = () => {
    const calm = new Set<Brush>();
    for (let again = true; again;) {
      again = false;
      const lost: Brush[] = [];
      for (const b of live) if (!calm.has(b)) {
        const box: Box = { min: b.box.min.map((x) => x - NEAR) as Vec3, max: b.box.max.map((x) => x + NEAR) as Vec3 };
        const around = brushes.filter((x) => x.kind === SOLID && !live.has(x) && meets(x.box, box));
        if (splits(around, box) < splits([...around, b], box)) calm.add(b); else lost.push(b);
      }
      for (const b of lost) { drop(b, 'no gain'); again = true; for (const x of live) if (meets(x.box, b.box, NEAR)) calm.delete(x); }
    }
  };
  /**
   * vbsp gives a whole cell one answer. Where cells grow together, each old one is charged for what all of them see. How much of
   * that it saw before is asked from its own spots and openings.
   */
  const swell = ({ looks, clear, spot }: Sight) => {
    const knows = new Map<Cell, { eyes: Vec3[]; sees: Marks; asked: Map<number, boolean> }>();
    for (const { o, cell, sees } of looks) {
      const k = knows.get(cell); if (k) { k.eyes.push(o); continue; }
      const eyes = cell.portals.filter((p) => { const x = other(p, cell); return x !== outside && seen[x.index] && !tiny(p.poly); }).map((p) => [0, 1, 2].map((a) => p.poly.reduce((n, v) => n + v[a], 0) / p.poly.length) as Vec3);
      knows.set(cell, { eyes: [o, ...eyes], sees, asked: new Map() });
    }
    const saw = (c: Cell, q: number) => {
      const k = knows.get(c)!; if (k.sees.has(q)) return true;
      let is = k.asked.get(q);
      if (is === undefined) { const at = spot.get(q)!; k.asked.set(q, is = k.eyes.some((o) => { const v = sub(at, o), n = len(v); return n < 1 || clear(o, norm(v), n) >= n - 0.1; })); }
      return is;
    };
    for (let again = slack < 1, k = 0; again && k < 60; k++) {
      again = false;
      const cells: Cell[] = [], { root } = partition(brushes.filter((b) => !live.has(b)), bounds, cells), rooms = new Map<Cell, Set<Cell>>();
      for (const l of looks) { const c = cellAt(root, l.o); (rooms.get(c) ?? rooms.set(c, new Set()).get(c)!).add(l.cell); }
      for (const [c, l] of rooms) {
        if (l.size < 2) continue;
        const all = new Marks(); let was = 0;
        for (const m of l) { all.join(knows.get(m)!.sees); was += knows.get(m)!.sees.size; }
        if (all.size <= was / l.size * (1 + slack * GROW) + FEW) continue;
        const list = all.list().filter((q) => spot.has(q)), step = Math.ceil(list.length / ASK), some = list.filter((_, i) => i % step === 0); let more = 0;
        for (const m of l) more += some.length / Math.max(1, some.filter((q) => saw(m, q)).length);
        if (more / l.size <= 1 + slack * GROW) continue;
        let top: Brush | undefined;
        for (const b of live) if (meets(b.box, c.box, TOUCH) && (!top || size(b) > size(top))) top = b;
        if (top) { drop(top, 'blocks sight'); again = true; }
      }
    }
  };
  gain();
  const looks = sight(root, leaves, solid, seen, bounds, live, slack, (b) => drop(b, 'blocks sight'), opts.crew);
  gain();
  swell(looks);
  gain();
  joints();
  if (!live.size) { total(); return same('Nothing was changed: every brush is doing something useful.'); }

  // vbsp cuts space in another order after any edit, which alone can shift the result by a few percent either way.
  const openings = (list: Brush[]) => {
    const cells: Cell[] = [], { root } = partition(list, bounds, cells), hit = new Uint8Array(cells.length), q: Cell[] = []; let n = 0;
    const go = (c: Cell) => { if (c.index >= 0 && !hit[c.index] && !hard(c)) { hit[c.index] = 1; q.push(c); } };
    for (const p of from) go(cellAt(root, p));
    for (let i = 0; i < q.length; i++) for (const p of q[i].portals) { const o = other(p, q[i]); if (o.index >= 0 && !hard(o)) { n++; go(o); } }
    return n;
  };
  const before = openings(brushes), saved = before ? 1 - openings(brushes.filter((b) => !live.has(b))) / before : 0;
  if (saved < least) { for (const b of [...live]) drop(b, 'no gain'); total(); return same('Nothing was changed: too little would be gained.'); }

  total();
  const moved = [...live].map((b) => b.id).sort((a, b) => a - b);
  return { data: retie(data, new Set([...live].map((b) => b.s))), report: { moved, kept, message: `${moved.length} of ${moved.length + Object.values(kept).reduce((a, b) => a + b, 0)} world brushes were moved into func_detail.` } };
}

/** A set of whole numbers, one bit each: big maps need far too many for a Set. */
class Marks {
  size = 0;
  private bits = new Uint32Array(64);
  clear() { this.bits.fill(0); this.size = 0; }
  has(i: number) { return (this.bits[i >> 5] >>> (i & 31) & 1) === 1; }
  add(i: number) {
    if (i >> 5 >= this.bits.length) this.grow((i >> 5) + 1);
    if (!this.has(i)) { this.bits[i >> 5] |= 1 << (i & 31); this.size++; }
  }
  list() { const l: number[] = []; this.bits.forEach((b, k) => { for (; b; b &= b - 1) l.push(k * 32 + 31 - Math.clz32(b & -b)); }); return l; }
  private grow(n: number) { const b = new Uint32Array(Math.max(this.bits.length * 2, n)); b.set(this.bits); this.bits = b; }
  join(m: Marks) {
    const from = m.bits; let n = from.length; while (n && !from[n - 1]) n--;
    if (n > this.bits.length) this.grow(n);
    for (let k = 0; k < n; k++) { let b = from[k] & ~this.bits[k]; if (b) for (this.bits[k] |= b; b; b &= b - 1) this.size++; }
  }
}
/** What can be seen from the cell around `o`. */
interface Seen { o: Vec3; cell: Cell; sees: Marks }
/** `spot`: a point in each place that was seen. */
interface Sight { looks: Seen[]; clear: (o: Vec3, d: Vec3, end: number) => number; spot: { has(place: number): boolean; get(place: number): Vec3 | undefined } }
/** Puts back the brushes that hide something. */
function sight(root: Cell, leaves: Cell[], solid: boolean[], seen: Uint8Array, bounds: Box, live: Set<Brush>, slack: number, keep: (b: Brush) => void, crew?: Crew): Sight {
  // Places: the connected open space inside each cube of a fixed grid.
  const at = bounds.min.map((x) => Math.floor(x / CUBE)), dim = bounds.max.map((x, i) => Math.floor(x / CUBE) - at[i] + 1);
  const cube = (x: number, y: number, z: number) => ((Math.floor(z / CUBE) - at[2]) * dim[1] + Math.floor(y / CUBE) - at[1]) * dim[0] + Math.floor(x / CUBE) - at[0];
  const nodes: Map<number, number>[] = [], up: number[] = [];
  const find = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const node = (c: Cell, q: number) => { const m = nodes[c.index] ??= new Map(); let n = m.get(q); if (n === undefined) { n = up.length; up.push(n); m.set(q, n); } return n; };
  for (const c of leaves) {
    if (!seen[c.index]) continue;
    for (const p of c.portals) {
      if (p.front !== c || !seen[p.back.index]) continue;
      const b = emptyBox(); for (const v of p.poly) growBox(b, v);
      const lo = b.min.map((x) => Math.floor((x + 0.5) / CUBE) * CUBE), hi = b.max.map((x) => Math.floor((x - 0.5) / CUBE) * CUBE);
      // An opening this large belongs to empty space around the map. Its places stay apart, which only costs accuracy out there.
      if (lo.reduce((n, x, i) => n * (Math.max(0, hi[i] - x) / CUBE + 1), 1) > MANY) continue;
      for (let x = lo[0]; x <= Math.max(lo[0], hi[0]); x += CUBE) for (let y = lo[1]; y <= Math.max(lo[1], hi[1]); y += CUBE) for (let z = lo[2]; z <= Math.max(lo[2], hi[2]); z += CUBE) {
        const q = cube(x, y, z), i = find(node(c, q)), j = find(node(p.back, q));
        if (i !== j) up[Math.max(i, j)] = Math.min(i, j);
      }
    }
  }
  // Most cells lie in one cube and so in one place.
  const one = new Int32Array(leaves.length).fill(-1);
  for (const c of leaves) if (seen[c.index]) { const { min: a, max: b } = c.box, q = cube(a[0] + 0.01, a[1] + 0.01, a[2] + 0.01); if (q === cube(b[0] - 0.01, b[1] - 0.01, b[2] - 0.01)) one[c.index] = find(node(c, q)); }
  // The others have a small table each: of every cube they reach into, the place there once it is known.
  const table = new Int32Array(leaves.length * 5); let cubes = 0;
  leaves.forEach((c, i) => {
    if (!seen[i] || one[i] >= 0) return;
    const lo = c.box.min.map((x) => Math.floor(x / CUBE)), wide = c.box.max.map((x, a) => Math.floor(x / CUBE) - lo[a] + 1);
    table.set([cubes, lo[0], lo[1], lo[2], wide[0] | wide[1] << 10 | wide[2] << 20], i * 5); cubes += wide.every((x) => x < 1024) ? wide[0] * wide[1] * wide[2] : Infinity;
  });
  const places = cubes < 1 << 25 ? new Int32Array(cubes).fill(-1) : null;
  const place = (c: Cell, x: number, y: number, z: number) => {
    const i = c.index; if (one[i] >= 0) return one[i];
    if (places) {
      const q = i * 5, w = table[q + 4], a = Math.floor(x / CUBE) - table[q + 1], b = Math.floor(y / CUBE) - table[q + 2], e = Math.floor(z / CUBE) - table[q + 3], wx = w & 1023, wy = w >> 10 & 1023;
      if (a >= 0 && b >= 0 && e >= 0 && a < wx && b < wy && e < w >> 20) { const k = table[q] + (e * wy + b) * wx + a; return places[k] >= 0 ? places[k] : places[k] = find(node(c, cube(x, y, z))); }
    }
    return find(node(c, cube(x, y, z)));
  };

  interface Spot { o: Vec3; turn: number; aims: Vec3[] }
  const far = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
  const rays = new Rays(root, Uint8Array.from(solid, (x) => x ? 1 : 0));
  const along = (o: Vec3, d: Vec3, t: number): Vec3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  const clear = (o: Vec3, d: Vec3, end: number) => rays.free(o, d, end, SHORT);
  // A brush that stays in the world hides whatever is behind it.
  const ends = Uint8Array.from(leaves, (c) => c.in.some((b) => b.kind === SOLID && !live.has(b)) ? 1 : 0);
  // Look only from places that see a brush which could move: spots along rays leaving its faces. The brush's own position is
  // the seed, so nothing elsewhere in the map changes the choice.
  const spots = new Map<number, Spot[]>(), sorted = [...live].sort((a, b) => a.id - b.id);
  // With very many brushes to weigh, look from fewer spots each, or memory runs out.
  const views = Math.min(VIEWS, Math.max(4, Math.floor(LOOKS / sorted.length)));
  for (const b of sorted) {
    const seed = hash(...b.box.min.map(Math.round), ...b.box.max.map(Math.round)), rnd = (i: number, k: number) => hash(seed, i, k) / 4294967296;
    const faces = geoOf(b.s).faces, planes = geoOf(b.s).planes;
    for (let i = 0; i < views; i++) {
      const f = faces[i % faces.length], n = planes[i % faces.length].n;
      if (f.length < 3) continue;
      const k = 1 + Math.floor(rnd(i, 0) * (f.length - 2)), u = Math.sqrt(rnd(i, 1)), v = rnd(i, 2);
      const on = [0, 1, 2].map((a) => f[0][a] * (1 - u) + f[k][a] * u * (1 - v) + f[k + 1][a] * u * v + n[a] * 0.5) as Vec3;
      const z = 2 * rnd(i, 3) - 1, w = Math.sqrt(1 - z * z), a = rnd(i, 4) * 6.283, dir = norm([n[0] + Math.cos(a) * w * 0.98, n[1] + Math.sin(a) * w * 0.98, n[2] + z * 0.98]);
      if (!seen[cellAt(root, on).index]) continue;
      const o = along(on, dir, clear(on, dir, far) * (0.1 + 0.85 * rnd(i, 5))), c = cellAt(root, o);
      if (!seen[c.index]) continue;
      const r = place(c, ...o), l = spots.get(r) ?? spots.set(r, []).get(r)!;
      if (l.length < SPOTS) l.push({ o, turn: rnd(i, 6), aims: [] });
      l[i % l.length].aims.push(sub(on, l[i % l.length].o));
    }
  }
  // The places found so far go into the table, so that threads need nothing else.
  if (places) for (const c of leaves) if (one[c.index] < 0) for (const [q, n] of nodes[c.index] ?? []) {
    const i = c.index * 5, w = table[i + 4], x = q % dim[0] + at[0] - table[i + 1], y = Math.floor(q / dim[0]) % dim[1] + at[1] - table[i + 2], z = Math.floor(q / dim[0] / dim[1]) + at[2] - table[i + 3];
    if (x >= 0 && y >= 0 && z >= 0 && x < (w & 1023) && y < (w >> 10 & 1023) && z < w >> 20) places[table[i] + (z * (w >> 10 & 1023) + y) * (w & 1023) + x] = find(n);
  }
  const shared = !!crew && !!places && spots.size > ALONE;
  const ints = (n: number) => new Int32Array(shared ? new SharedArrayBuffer(n * 4) : new ArrayBuffer(n * 4)), bytes = (n: number) => new Uint8Array(shared ? new SharedArrayBuffer(n) : new ArrayBuffer(n)), nums = (n: number) => new Float64Array(shared ? new SharedArrayBuffer(n * 8) : new ArrayBuffer(n * 8));
  const int = (l: ArrayLike<number>) => { const a = ints(l.length); a.set(l); return a; }, byte = (l: ArrayLike<number>) => { const a = bytes(l.length); a.set(l); return a; }, num = (l: ArrayLike<number>) => { const a = nums(l.length); a.set(l); return a; };
  const upTo = (l: number[]) => { let n = 0; return int([0, ...l.map((x) => n += x)]); };
  const known = up.length, eyes = [...spots.values()].flat(), number = new Map<Brush, number>(), named: Brush[] = [], filled = leaves.map((c, i) => solid[i] ? c.in.filter((b) => b.kind === SOLID) : []);
  const numberOf = (b: Brush) => { let n = number.get(b); if (n === undefined) { number.set(b, n = named.length); named.push(b); } return n; };
  const scene: Scene = {
    tree: { ...rays.tree, plane: num(rays.tree.plane), kid: int(rays.tree.kid), walled: byte(rays.tree.walled) }, far, solid: byte(solid.map(Number)), seen: byte(seen), ends: byte(ends), one: int(one), first: upTo(filled.map((l) => l.length)), brush: int(filled.flatMap((l) => l.map(numberOf))),
    table: int(table), places: int(places ?? []), known, from: int([...spots.keys()]), eyes: upTo([...spots.values()].map((l) => l.length)), eye: num(eyes.flatMap((e) => [...e.o, e.turn])), aims: upTo(eyes.map((e) => e.aims.length)), aim: num(eyes.flatMap((e) => e.aims.flat())), next: int([0, known]),
  };
  let done = places ? shared ? crew!(scene, () => trace(scene)) : [trace(scene)] : null;
  // Without the table, or where it does not do, `place` numbers new places itself, in this thread alone.
  const own = !done || done.some((t) => t.odd);
  if (!done || own) { scene.next = Int32Array.of(0, known); done = [trace(scene, (i, x, y, z) => place(leaves[i], x, y, z))]; }
  // Which thread did what is chance. Put together in the order of the looks, and with new places numbered as one thread alone would have, the result is always the same.
  const looks: { sees: Marks; hidden: Int32Array; rows: number; cells: Set<number> }[] = [], part: { t: Traced; at: number; rows: number }[] = [], spotsOf = [...spots.values()];
  let rowCount = 0;
  for (const t of done) {
    for (let i = 0; i < t.out.length;) { part[t.out[i]] = { t, at: i + 1, rows: rowCount }; let n = t.out[i + 1] + 4; for (i += 2; n; n--) i += t.out[i] + 1; }
    rowCount += t.rows.length - 1;
  }
  const most = own ? up.length : scene.next[1], final = new Int32Array(most - known); let made = known;
  const point = new Float64Array(most * 3), has = new Uint8Array(most), spot = { has: (q: number) => has[q] === 1, get: (q: number): Vec3 | undefined => has[q] ? [point[q * 3], point[q * 3 + 1], point[q * 3 + 2]] : undefined };
  const points = new Map(done.map((t) => [t, 0]));
  // vbsp gives a whole cell one answer, so what one spot in it sees counts for the others.
  const byCell = new Map<number, Marks>();
  part.forEach(({ t, at, rows }, k) => {
    const { out } = t, l = spotsOf[k], lists: Int32Array[] = []; let i = at + 1;
    for (let n = l.length + 4; n; n--) { lists.push(out.subarray(i + 1, i + 1 + out[i])); i += out[i] + 1; }
    const [also, hidden, fresh, firsts] = lists.slice(l.length), to = (r: number) => r < known || own ? r : final[r - known];
    // Without the table every place got its number from `place`.
    for (const r of fresh) if (!final[r - known]) final[r - known] = made++;
    let p = points.get(t)!; for (const r of firsts) { const q = to(r); if (!has[q]) { has[q] = 1; point.set(t.points.subarray(p, p + 3), q * 3); } p += 3; } points.set(t, p);
    const sees = new Marks(), cells = new Set<number>();
    l.forEach(({ o }, e) => {
      const c = cellAt(root, o).index, there = byCell.get(c) ?? byCell.set(c, new Marks()).get(c)!; cells.add(c);
      for (const r of lists[e]) { const q = to(r); sees.add(q); there.add(q); }
    });
    for (const r of also) sees.add(to(r));
    for (let h = 0; h < hidden.length; h += 2 + hidden[h + 1]) hidden[h] = to(hidden[h]);
    looks.push({ sees, hidden, rows, cells });
  });
  // While a place would come to see too much, the brush that hides the most from it is given back. Brushes are only weighed
  // against those in sight of the same places, so the rest of the map has no say.
  // Rows and brushes go by number here. A row counts for as long as all its brushes may go.
  const shut = new Uint8Array(rowCount), rowAt = new Int32Array(rowCount + 1), rowOf = new Int32Array(done.reduce((n, t) => n + t.list.length, 0)), withB: number[][] = named.map(() => []);
  { let r = 0, k = 0; for (const t of done) for (let i = 0; i + 1 < t.rows.length; i++) { for (let j = t.rows[i]; j < t.rows[i + 1]; j++) { rowOf[k++] = t.list[j]; withB[t.list[j]].push(r); } rowAt[++r] = k; } }
  /** `hidden`: for each hidden place how many rows, and the rows. `who` hides how many of them: `times`. */
  interface View { hidden: Int32Array; places: number; limit: number; weight: number; who: number[]; times: number[] }
  const score = new Float64Array(named.length), sees: View[][] = named.map(() => []), times = new Int32Array(named.length), last = new Int32Array(named.length); let turn = 0;
  const weigh = (v: View) => {
    v.who.forEach((b, i) => { score[b] -= v.times[i] * v.weight; });
    v.who = []; v.times = [];
    const h = v.hidden; let to = 0; v.places = 0;
    for (let i = 0; i < h.length;) {
      const end = i + 1 + h[i], head = to++;
      for (i++; i < end; i++) if (!shut[h[i]]) h[to++] = h[i];
      if (to === head + 1) to = head; else { h[head] = to - head - 1; v.places++; }
    }
    if (v.places <= v.limit) { v.hidden = new Int32Array(0); v.places = 0; return; }
    v.hidden = h.subarray(0, to);
    for (let i = 0; i < to;) {
      turn++;
      for (const end = i + 1 + h[i++]; i < end; i++) for (let k = rowAt[h[i]]; k < rowAt[h[i] + 1]; k++) { const b = rowOf[k]; if (last[b] === turn) continue; last[b] = turn; if (!times[b]++) v.who.push(b); }
    }
    for (const b of v.who) { v.times.push(times[b]); score[b] += times[b] * v.weight; times[b] = 0; }
  };
  let left: View[] = [];
  for (const l of looks) {
    for (const i of l.cells) l.sees.join(byCell.get(i)!);
    // Of very many hidden places, an even sample is enough.
    const all: number[] = [], h = l.hidden; for (let i = 0; i < h.length; i += 2 + h[i + 1]) if (!l.sees.has(h[i])) all.push(i);
    const k = Math.ceil(all.length / SAMPLE) || 1, some = all.filter((_, i) => i % k === 0), hidden = new Int32Array(some.reduce((n, i) => n + 1 + h[i + 1], 0)); let n = 0;
    for (const i of some) { hidden[n++] = h[i + 1]; for (let j = i + 2; j < i + 2 + h[i + 1]; j++) hidden[n++] = h[j] + l.rows; }
    const v: View = { hidden, places: 0, limit: Math.max(FEW, l.sees.size * slack) / k, weight: Math.round(1e6 * k / l.sees.size), who: [], times: [] };
    l.hidden = new Int32Array(0); weigh(v);
    if (v.places) { left.push(v); for (const b of v.who) sees[b].push(v); }
  }
  while (left.length) {
    const rival = new Map<number, number>(), stale = new Set<View>();
    for (const v of left) { let top = 0; for (const b of v.who) top = Math.max(top, score[b]); for (const b of v.who) rival.set(b, Math.max(rival.get(b) ?? 0, top)); }
    for (const [b, top] of rival) if (score[b] >= top * AT_ONCE) { keep(named[b]); for (const r of withB[b]) shut[r] = 1; for (const v of sees[b]) stale.add(v); }
    for (const v of stale) weigh(v);
    left = left.filter((v) => v.places);
  }
  return { looks: [...spots.values()].flat().map(({ o }) => { const cell = cellAt(root, o); return { o, cell, sees: byCell.get(cell.index)! }; }), clear, spot };
}

/** One func_detail for each group and visgroup set, so both keep their meaning. */
function retie(data: MapData, moved: Set<Solid>): MapData {
  let uid = 0, id = data.meta.worldId;
  for (const o of data.objects) { uid = Math.max(uid, o.uid); id = Math.max(id, o.id); }
  for (const g of data.meta.groups) id = Math.max(id, g.id);
  const ents = new Map<string, Entity>();
  const objects = data.objects.map((o): Obj => {
    if (o.kind !== 'solid' || !moved.has(o)) return o;
    const key = `${o.ed.group ?? ''}/${o.ed.visgroups.join()}`;
    let e = ents.get(key);
    if (!e) ents.set(key, e = { kind: 'entity', uid: ++uid, id: ++id, keys: [['classname', 'func_detail']], outputs: [], ed: { color: '0 180 0', group: o.ed.group, visgroups: o.ed.visgroups, shown: true, extra: [] }, extra: [], hidden: false });
    return { ...o, parent: e.uid, ed: { ...o.ed, group: undefined } };
  });
  return { ...data, objects: [...objects, ...ents.values()] };
}
