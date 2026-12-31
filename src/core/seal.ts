import { materialKind, type Brush, type Cell, cellAt, cordoned, gather, insert, Knotty, type Lost, type MaterialKind, meets, other, partition, type Placed, type Portal, SOLID, type Sort, sortOf, tiny, TOUCH } from './flood';
import { add, type Box, boxCenter, boxCorners, boxSize, cross, dist, dot, emptyBox, growBox, len, lerp, mul, norm, sub, unionBox, type Vec3 } from './math';
import { dispPoints } from './disp';
import { keyOf, newEditor, type Solid, WORLD } from './model';
import { clipPoly, geoOf, newSide, type Plane, planePoints, planeQuad, raySolid } from './solid';
import type { MapData } from './vmf';
import type { Vmt } from './vmt';

/** What a material does to a brush. `holey`: seals although one can see through it. */
export type SealKind = MaterialKind | 'holey';
/**
 * The kind of a material, as `materialKind`. vbsp takes cut-out materials such as fences for solid, unless they say otherwise. Glass with the
 * Refract shader seals in Portal 2, but not in Community Edition: set `ce` for that.
 */
export const sealKind = (v: Vmt, text: string, ce = false): SealKind => {
  if (ce && /^refract/i.test(v.shader)) return 'clear';
  const k = materialKind(v, text);
  return k === 'clear' && v.alphatest && !v.translucent && !v.additive && v.alpha >= 1 ? 'holey' : k;
};
export interface SealOpts {
  /** The widest gap that is closed without asking. 16 is half as wide as a player, so nobody can have meant it as a way through. */
  limit?: number;
  /** Set when vbsp has found a leak, also one in a map that was sealed here before: looks for gaps so thin that vbsp only goes through them by chance, and sinks the brushes into the walls. Give it the map as it was at first. */
  leaks?: boolean;
  /**
   * How wide the columns are in which vbsp builds the world: 1024 for Portal 2, 4096 for Community Edition. One without any brush, between
   * others that have some, counts as solid rock, so a gap that only leads into such columns does not leak. The default suits both, but closes such gaps in Portal 2.
   */
  column?: number;
  /** Looks a material up with `sealKind`. Undefined means that the game does not have it: vbsp takes such a brush for solid. Without this, the name decides. */
  material?: (name: string) => SealKind | undefined;
  /** The map behind a func_instance, as in `optimize`. Where one is missing, gaps close to it are reported and left alone. */
  instance?: (file: string) => MapData | undefined;
}
/** A brush that was added. `at` is its middle. */
export interface Patch { id: number; at: Vec3; size: Vec3; sky: boolean }
/** A gap that was left open. `path` leads from an entity inside the map through the gap and out, as the line vbsp draws. For a wide one, `at` is
 * the narrowest spot on it that stops the leak when closed, which is not always the brush that is missing. `missing`: the instance close by that could not be read. */
export interface Hole { at: Vec3; size: Vec3; path?: Vec3[]; missing?: string }
/** An entity outside the map. `wall`: a player's start that is inside, but so close to a thin wall that vbsp looks for it behind the wall. */
export interface Outside { id: number; classname: string; at: Vec3; wall?: true }
export interface SealReport { patches: Patch[]; holes: Hole[]; outside: Outside[]; message: string }

/** Brushes that do not seal, but that nobody sees through (`COVER`), and brushes grown by half the limit (`FAT`). */
const COVER = 3, FAT = 4, ROCK = -2;
/** Entities that are gone when vbsp looks for leaks. Static props are not among them: one outside the map leaks. An overlay with a name leaves an entity behind. */
const BAKED = /^(info_overlay(_transition)?|env_cubemap|info_no_dynamic_shadow|func_instance(_parms)?|func_detail|func_viscluster)$/, SPOKEN = /^info_overlay$/;
/** Brushes that do not make vbsp build the column they are in. */
const AIRY = /clip|block_?(los|light)/i;
/** Tool materials that do not seal. Measured in both games: any other does, even a trigger that is part of the world. */
const TOOL = /^tools[\\/]/i, OPEN = /clip|block|hint|skip|invisible/i;
/** vbsp ignores a brush that reaches less than this into a cell, so gaps up to it do not leak. Measured in both games. */
const ROUGH = 0.1;
/** Coordinates this close to a whole number are one. */
const ROUND = 0.005;
const SLIM = 0.05, THIN = 0.004, FINE = 0.02, CARE = 40, RAYS = 96, FAR = 512, MOST = 60000, HOLES = 8, ROUNDS = 400, SPOTS = 600, TRIALS = 16, HARD = 1e12, INNER = 32, SEEN = 64, STEPS = [8, 4, 2, 1, 0.5, 0.25];
/** The share of all directions that lead to the void where a way out leaves the map. In the middle of a missing wall it is half. */
const OPENED = 0.4, BACK = 400;
const AXES: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const NUDGE = [-16, 0, 16].flatMap((x) => [-16, 0, 16].map((y): Vec3 => [x, y, 0]));
const GOLD = Math.PI * (3 - Math.sqrt(5));
const DIRS = Array.from({ length: RAYS }, (_, j): Vec3 => { const h = 1 - (2 * j + 1) / RAYS, w = Math.sqrt(1 - h * h), a = GOLD * j + 0.1; return [Math.cos(a) * w, Math.sin(a) * w, h]; });

const areaOf = (p: Vec3[]) => { let s: Vec3 = [0, 0, 0]; for (let i = 2; i < p.length; i++) s = add(s, cross(sub(p[i - 1], p[0]), sub(p[i], p[0]))); return len(s) / 2; };
const middle = (l: Vec3[]): Vec3 => mul(l.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3), 1 / l.length);
/** Too narrow to matter. Stricter than `tiny`: whether vbsp goes through a long crack depends on how it happens to cut space there. */
const under = (width: number) => (p: Vec3[]) => { let round = 0; for (let i = 0; i < p.length; i++) round += dist(p[i], p[(i + 1) % p.length]); return 2 * areaOf(p) < width * round; };
const slim = under(SLIM), thin = under(THIN);
const hard = (c: Cell, off?: Set<Brush>) => c.in.some((b) => b.kind === SOLID && !off?.has(b));
const heart = (c: Cell) => middle(c.portals.flatMap((p) => p.poly));
const flip = (p: Plane): Plane => ({ n: mul(p.n, -1), d: -p.d });
/** The planes around a cell, facing out. */
const shell = (c: Cell) => c.portals.map((p) => p.front === c ? flip(p.plane) : p.plane);
const facesOf = (planes: Plane[]) => planes.map((p, i) => planes.reduce((f, q, j) => i === j || !f.length ? f : clipPoly(f, q), planeQuad(p)));
/** Whether all points lie on the outer side of one of the planes. */
const apart = (pts: Vec3[], planes: Plane[], eps: number) => planes.some((p) => pts.every((v) => dot(p.n, v) - p.d >= -eps));
/** A convex shape by its planes, and by its corners for a quick look. */
interface Hull { planes: Plane[]; verts: Vec3[] }
/** Whether two convex shapes share more than a skin of `eps`. */
const bites = ({ planes: a, verts: v }: Hull, { planes: b, verts: w }: Hull, eps: number) => !apart(v, b, eps) && !apart(w, a, eps) && facesOf([...a, ...b].map((p) => ({ n: p.n, d: p.d - eps }))).some((f) => f.length > 2);

/** The outline around points on a plane, counter-clockwise seen from the tip of `n`. */
function outline(pts: Vec3[], n: Vec3): Vec3[] {
  const u = norm(cross(Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], n)), v = cross(n, u);
  const l = pts.map((p) => ({ p, x: dot(u, p), y: dot(v, p) })).sort((a, b) => Math.abs(a.x - b.x) > 1e-3 ? a.x - b.x : a.y - b.y), half = (l: { p: Vec3; x: number; y: number }[]) => {
    const h: typeof l = [];
    for (const c of l) {
      for (let a = h[h.length - 2], b = h[h.length - 1]; h.length > 1 && (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) <= 1e-4 * Math.hypot(c.x - a.x, c.y - a.y); a = h[h.length - 2], b = h[h.length - 1]) h.pop();
      if (!h.length || Math.hypot(h[h.length - 1].x - c.x, h[h.length - 1].y - c.y) > 1e-3) h.push(c);
    }
    h.pop(); return h;
  };
  let o = [...half(l), ...half([...l].reverse())].map((x) => x.p);
  const idle = () => o.findIndex((b, i) => { const a = o[(i + o.length - 1) % o.length], s = sub(o[(i + 1) % o.length], a); return len(cross(s, sub(b, a))) <= 1e-3 * len(s); });
  for (let i = idle(); i >= 0; i = idle()) o = o.filter((_, k) => k !== i);
  return o;
}
/** Joins flat pieces while they make one shape without dents. */
function join(list: Vec3[][], n: Vec3): Vec3[][] {
  const l = list.map((p) => ({ p, a: areaOf(p) }));
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const p = outline([...l[i].p, ...l[j].p], n), a = l[i].a + l[j].a;
      if (p.length < 3 || Math.abs(areaOf(p) - a) > 1e-3 + a * 1e-5) continue;
      l[i] = { p, a }; l.splice(j--, 1); again = true;
    }
  }
  return l.map((x) => outline(x.p, n)).filter((p) => p.length > 2);
}

/**
 * The cheapest set of openings between two groups of cells, as close to `to` as it can be. Undefined when there is no way to part them.
 * `worth` is what a cell costs: more inside a gap than at its mouth, so that its sides stay drawn, and most of all where the room would see it.
 */
function parting(cells: Cell[], from: Set<Cell>, to: Set<Cell>, open: (c: Cell) => boolean, worth: (c: Cell) => number): { cut: { p: Portal; a: Cell; b: Cell }[]; far: Set<Cell> } | undefined {
  const S = cells.length, T = S + 1, head = new Int32Array(S + 2).fill(-1), next: number[] = [], at: number[] = [], cap: number[] = [];
  const edge = (a: number, b: number, c: number, back: number) => { at.push(b, a); cap.push(c, back); next.push(head[a], head[b]); head[a] = at.length - 2; head[b] = at.length - 1; };
  // A cover has to stay in front of what closes the hole behind it.
  const price = (a: number, into: Cell) => into.in.some((b) => b.kind === COVER) ? HARD : Math.max(1, Math.round(a * 256)) * worth(into);
  const list: { p: Portal; a: Cell; b: Cell }[] = [];
  for (const c of cells) {
    if (!open(c)) continue;
    if (from.has(c)) edge(S, c.index, HARD, 0);
    if (to.has(c)) edge(c.index, T, HARD, 0);
    for (const p of c.portals) {
      if (p.front !== c || p.back.index < 0 || !open(p.back)) continue;
      const a = areaOf(p.poly);
      if (a < 1e-3) continue;
      edge(c.index, p.back.index, price(a, p.back), price(a, c)); list.push({ p, a: c, b: p.back }, { p, a: p.back, b: c });
    }
  }
  const level = new Int32Array(S + 2), it = new Int32Array(S + 2); let flow = 0;
  for (;;) {
    level.fill(-1); level[S] = 0; const q = [S];
    for (let i = 0; i < q.length; i++) for (let e = head[q[i]]; e >= 0; e = next[e]) if (cap[e] > 0 && level[at[e]] < 0) { level[at[e]] = level[q[i]] + 1; q.push(at[e]); }
    if (level[T] < 0) break;
    it.set(head);
    // Depth first with a stack of edges, since the chains of cells can be very long.
    const way: number[] = [];
    for (let u = S; ;) {
      if (u === T) {
        let f = Infinity; for (const e of way) f = Math.min(f, cap[e]);
        for (const e of way) { cap[e] -= f; cap[e ^ 1] += f; }
        if ((flow += f) >= HARD) return undefined;
        const k = way.findIndex((e) => cap[e] === 0); u = at[way[k] ^ 1]; way.length = k; continue;
      }
      let e = it[u]; while (e >= 0 && !(cap[e] > 0 && level[at[e]] === level[u] + 1)) e = next[e];
      it[u] = e;
      if (e >= 0) { way.push(e); u = at[e]; } else { if (!way.length) break; level[u] = -1; u = at[way.pop()! ^ 1]; }
    }
  }
  const near = new Uint8Array(S + 2), q = [T]; near[T] = 1;
  for (let i = 0; i < q.length; i++) for (let e = head[q[i]]; e >= 0; e = next[e]) if (cap[e ^ 1] > 0 && !near[at[e]]) { near[at[e]] = 1; q.push(at[e]); }
  return { cut: list.filter(({ a, b }) => !near[a.index] && near[b.index]), far: new Set(cells.filter((c) => near[c.index])) };
}

/** The cell of an entity. Right on a wall, vbsp takes the side that lies further along the axis. */
function home(root: Cell, p: Vec3): Cell {
  let c = root;
  while (c.kids) { const { n, d } = c.plane!, h = dot(n, p) - d; c = c.kids[(n[0] === -1 || n[1] === -1 || n[2] === -1 ? h > 0 : h >= 0) ? 0 : 1]; }
  return c;
}
/** Space cut into cells, with everything outside it. */
interface Tree { root: Cell; outside: Cell; cells: Cell[] }
/** Whether a brush entity is always there and never moves, so that a patch may hide behind it. */
const covers = (cls: string, key: (k: string) => string | undefined) =>
  /^func_detail$/i.test(cls) || /^(func_brush|func_wall|func_lod)$/i.test(cls) && !key('targetname') && !key('parentname') && !Number(key('startdisabled') ?? 0);
/** Terrain counts as long as its surface does not come out of the brush on any other side. */
function ground(s: Solid) {
  const g = geoOf(s);
  return s.sides.every((x, i) => !x.disp || g.faces[i].length === 4 && dispPoints(x.disp, g.faces[i], g.planes[i].n).every((v) => g.planes.every((p, j) => s.sides[j].disp || dot(p.n, v) - p.d < 0.5)));
}

/**
 * Closes small gaps through which the map leaks, with nodraw or sky brushes on the side of the void. Gaps wider than the limit and
 * entities outside the map are only reported, and then nothing is changed: vbsp would find the leak anyway. The input is left alone,
 * and a map that does not leak comes back as it is.
 */
export function seal(data: MapData, opts: SealOpts = {}): { data: MapData; report: SealReport } {
  try {
    // Boxes sunk into the walls and brushes laid against them fail in different places.
    const r = work(data, opts, !!opts.leaks), other = r.report.message === STUCK ? work(data, opts, !opts.leaks) : r;
    return other.report.patches.length ? other : r;
  } catch (e) { if (!(e instanceof Knotty)) throw e; return { data, report: { patches: [], holes: [], outside: [], message: 'Leaks were not looked for: the map falls into too many tiny pieces.' } }; }
}
const STUCK = 'The map leaks, and nothing was changed: a small gap could not be closed.';
/** Faces of the map's own world and func_detail brushes with the void in front of them and no part of the inside, as brush and side number. */
export type VoidFaces = Map<Solid, number[]>;
/**
 * Finds the faces that only see the void. Only a sealed map has a void, so for any other the report says why there are none. Faces that lie
 * wholly against other brushes are left out, and so are terrain, tool textures and brush entities, which can move to where they are seen.
 */
export function voidFaces(data: MapData, opts: SealOpts = {}): { faces: VoidFaces; sealed: boolean; report: SealReport } {
  const faces: VoidFaces = new Map(); let sealed = false;
  try {
    const { report } = work(data, opts, false, (t, all) => {
      sealed = true;
      const empty = new Set<Cell>([t.outside]), q = [t.outside];
      for (const c of q) for (const p of c.portals) { const o = other(p, c); if (!empty.has(o) && !hard(o) && !tiny(p.poly)) { empty.add(o); q.push(o); } }
      /** What lies in front of a face: the inside anywhere along it, or else the void or nothing but brushes. */
      const front = (face: Vec3[], n: Vec3): 'inside' | 'void' | 'covered' => {
        const todo: [Cell, Vec3[]][] = [[t.root, face]]; let open = false;
        for (let job = todo.pop(); job; job = todo.pop()) {
          const [c, poly] = job; if (tiny(poly)) continue;
          if (!c.kids) { if (hard(c)) { if (c.in.some((b) => b.id === ROCK)) open = true; } else if (empty.has(c)) open = true; else return 'inside'; continue; }
          const k = c.plane!; let lo = Infinity, hi = -Infinity;
          for (const v of poly) { const h = dot(k.n, v) - k.d; if (h < lo) lo = h; if (h > hi) hi = h; }
          if (lo > -ROUGH - TOUCH && hi < ROUGH + TOUCH) { const w = dot(k.n, n); if (w > -0.99) todo.push([c.kids[0], poly]); if (w < 0.99) todo.push([c.kids[1], poly]); } else if (lo >= -TOUCH) todo.push([c.kids[0], poly]); else if (hi <= TOUCH) todo.push([c.kids[1], poly]);
          else todo.push([c.kids[0], clipPoly(poly, flip(k))], [c.kids[1], clipPoly(poly, k)]);
        }
        return open ? 'void' : 'covered';
      };
      for (const { s, cls, own } of all.solids) {
        if (!own || cls && !/^func_detail$/i.test(cls) || s.sides.some((x) => x.disp)) continue;
        const g = geoOf(s), l = s.sides.flatMap((x, i) => !TOOL.test(x.material) && g.faces[i].length > 2 && front(g.faces[i], g.planes[i].n) === 'void' ? [i] : []);
        if (l.length) faces.set(s, l);
      }
    });
    return { faces, sealed, report };
  } catch (e) { if (!(e instanceof Knotty)) throw e; return { faces: new Map(), sealed: false, report: { patches: [], holes: [], outside: [], message: 'The map falls into too many tiny pieces to tell its inside from the void.' } }; }
}
/**
 * Where a way out leaves the map. A hole's own `at` is the narrowest spot, which is far off when a whole wall is missing. This walks along
 * the line to the first place from where much of the void can be seen. `eye` is a place further inside that sees it.
 */
export function exitOf(data: MapData, path: Vec3[], opts: Pick<SealOpts, 'instance'> = {}): { at: Vec3; eye: Vec3 } | undefined {
  const all: Placed = { solids: [], points: [] }; gather(data, opts.instance, () => false, all, undefined, 0, []);
  const walls = all.solids.filter(({ s, cls }) => (!cls || /^func_detail$/i.test(cls)) && s.sides.every((x) => !TOOL.test(x.material) || /nodraw|black|skybox/i.test(x.material))).map(({ s }) => ({ s, b: geoOf(s).box }));
  /** Whether a wall stands within `far` of a point, in that direction. */
  const stopped = (o: Vec3, d: Vec3, far: number) => walls.some(({ s, b }) => {
    let lo = 0, hi = far;
    for (let a = 0; a < 3; a++) { if (Math.abs(d[a]) < 1e-9) { if (o[a] < b.min[a] || o[a] > b.max[a]) return false; continue; } const p = (b.min[a] - o[a]) / d[a], q = (b.max[a] - o[a]) / d[a]; lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q)); }
    return lo <= hi && (raySolid(o, d, s)?.t ?? Infinity) < far;
  });
  const opened = (o: Vec3) => DIRS.reduce((n, d) => n + (stopped(o, d, Infinity) ? 0 : 1), 0) >= OPENED * DIRS.length, been = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const steps = Math.max(1, Math.ceil(dist(path[i - 1], path[i]) / 32));
    for (let k = 1; k <= steps; k++) {
      let at = lerp(path[i - 1], path[i], k / steps); if (!opened(at)) { been.push(at); continue; }
      let from = been[been.length - 1]; for (let j = 0; j < 5; j++) { const m = lerp(from, at, 0.5); if (opened(m)) at = m; else from = m; }
      let eye = from;
      for (let j = been.length - 1; j >= 0; j--) { const v = sub(at, been[j]), far = len(v); if (far > BACK || far > 1 && stopped(been[j], mul(v, 1 / far), far)) break; eye = been[j]; }
      return { at, eye };
    }
  }
  return undefined;
}
function work(data: MapData, opts: SealOpts, sunk: boolean, sealed?: (t: Tree, all: Placed) => void): { data: MapData; report: SealReport } {
  const limit = opts.limit ?? 16, r = limit / 2, holes: Hole[] = [], outside: Outside[] = [];
  const same = (message: string) => ({ data, report: { patches: [], holes, outside, message } });
  if (cordoned(data)) return same('Leaks were not looked for: the map is being compiled with a cordon.');
  if (!(limit > 0)) return same('Leaks were not looked for: no gap may be closed.');

  const sorts = new Map<string, Sort | 'holey'>(), sort = (n: string) => {
    let k = sorts.get(n);
    if (k) return k;
    const is = TOOL.test(n) ? undefined : opts.material?.(n);
    if (is === 'holey') k = is; else if (opts.material && !is && !TOOL.test(n)) k = 'solid';
    else { k = sortOf(n, () => is as MaterialKind | undefined); if (TOOL.test(n) && k !== 'solid' && k !== 'sky' && !OPEN.test(n)) k = 'holey'; }
    sorts.set(n, k); return k;
  }, seals = (n: string) => ['solid', 'sky', 'holey'].includes(sort(n));
  const all: Placed = { solids: [], points: [] }, lost: Lost[] = [];
  gather(data, opts.instance, () => false, all, undefined, 0, lost);
  const walls: Brush[] = [], rock: Brush[] = [], built: Box[] = [], bounds = emptyBox(), world = emptyBox(), rest: { s: Solid; cls?: string; own: boolean }[] = [];
  const brush = (s: Solid, kind: number): Brush => { const g = geoOf(s); return { s, id: s.id, kind, free: kind !== SOLID, planes: g.planes.filter((_, i) => g.faces[i].length > 2), verts: g.verts, box: g.box }; };
  for (const { s, cls, own } of all.solids) {
    const g = geoOf(s);
    if (s.sides.length < 4 || g.verts.length < 4 || [...g.box.min, ...g.box.max].some((x) => Math.abs(x) > 1 << 17)) continue;
    unionBox(bounds, g.box);
    if (s.sides.some((x) => x.disp)) { /* no part of the columns */ }
    else if (!cls || /^func_areaportal/i.test(cls)) { unionBox(world, g.box); if (!s.sides.some((x) => AIRY.test(x.material))) built.push(g.box); }
    else if (/^func_detail$/i.test(cls)) unionBox(world, g.box);
    if (!cls && s.sides.every((x) => !x.disp && seals(x.material))) walls.push(brush(s, SOLID)); else rest.push({ s, cls, own });
  }
  const wideness = opts.column ?? 4096, col = (x: number) => Math.floor(x / wideness), used = new Set<string>();
  for (const b of built) for (let x = col(b.min[0] + ROUGH); x <= col(b.max[0] - ROUGH); x++) for (let y = col(b.min[1] + ROUGH); y <= col(b.max[1] - ROUGH); y++) used.add(`${x},${y}`);
  // Only as far as the world itself reaches: around that, vbsp puts a ring of open columns.
  const [x0, y0, x1, y1] = [world.min[0], world.min[1], world.max[0], world.max[1]].map((x) => col(x + ROUND));
  const buried = (p: Vec3) => { const x = col(p[0]), y = col(p[1]); return x >= x0 && x <= x1 && y >= y0 && y <= y1 && !used.has(`${x},${y}`); };
  const from: { id: number; classname: string; at: Vec3; eye: Vec3 }[] = [];
  for (const { name, cls, at, named } of all.points) if ((!BAKED.test(cls) || named && SPOKEN.test(cls)) && at.some((x) => x !== 0) && !buried(at)) from.push({ id: Number(name.slice(cls.length + 1)), classname: cls, at, eye: add(at, [0, 0, 1]) });
  if (!walls.length || !from.length) return same('Leaks were not looked for: nothing marks the inside of the map.');
  const edge = 4 * limit + 64;
  for (let a = 0; a < 3; a++) { bounds.min[a] -= edge; bounds.max[a] += edge; }
  const block = (b: Box, id = -1): Brush => { const p: Plane[] = []; for (let a = 0; a < 3; a++) for (const s of [1, -1]) { const n: Vec3 = [0, 0, 0]; n[a] = s; p.push({ n, d: s > 0 ? b.max[a] : -b.min[a] }); } return { s: walls[0].s, id, kind: SOLID, free: false, planes: p, verts: boxCorners(b), box: b }; };
  for (let x = x0; x <= x1; x++) for (let y = y0, a = y; y <= y1 + 1; y++) if (y > y1 || used.has(`${x},${y}`)) {
    const b: Box = { min: [Math.max(bounds.min[0], x * wideness), Math.max(bounds.min[1], a * wideness), bounds.min[2]], max: [Math.min(bounds.max[0], (x + 1) * wideness), Math.min(bounds.max[1], y * wideness), bounds.max[2]] };
    if (y > a && b.min[0] < b.max[0] && b.min[1] < b.max[1]) rock.push(block(b, ROCK));
    a = y + 1;
  }
  const inside = (p: Vec3) => p.every((x, i) => x > bounds.min[i] && x < bounds.max[i]);
  const grow = (list: Brush[], rough = ROUGH): Tree => { const cells: Cell[] = []; return { ...partition(list, bounds, cells, rough), cells }; };

  /** The shortest chain of cells from an entity to the outside, as points along it. */
  const escape = (t: Tree, starts: Vec3[], off?: Set<Brush>, shut = slim): Vec3[] | undefined => {
    const back = new Map<Cell, { c: Cell; p: Portal } | null>(), q: Cell[] = [], first = new Map<Cell, Vec3>();
    for (const s of starts) { const c = home(t.root, s); if (!hard(c, off) && !back.has(c)) { back.set(c, null); first.set(c, s); q.push(c); } }
    for (let i = 0; i < q.length; i++) for (const p of q[i].portals) {
      const c = other(p, q[i]);
      if (back.has(c) || c !== t.outside && hard(c, off) || shut(p.poly)) continue;
      back.set(c, { c: q[i], p }); q.push(c);
      if (c !== t.outside) continue;
      const way: Vec3[] = [];
      for (let x = c; ;) { const b = back.get(x); if (!b) { way.push(first.get(x)!); break; } way.push(middle(b.p.poly)); if (back.get(b.c)) way.push(heart(b.c)); x = b.c; }
      return way.reverse();
    }
    return undefined;
  };
  {
    const t = grow([...walls, ...rock]), open = (p: Vec3) => !inside(p) || !hard(home(t.root, p));
    // vbsp looks for the player's start around it, and takes the first spot that is not in a wall, even one behind a thin wall.
    for (const e of from) if (/^info_player_start$/i.test(e.classname)) e.eye = NUDGE.map((v) => add(e.eye, v)).find(open) ?? e.eye;
    if (!from.some((e) => open(e.eye))) return same('Leaks were not looked for: nothing marks the inside of the map.');
    const eyes = from.map((e) => e.eye);
    if (eyes.every(inside) && !escape(t, eyes, undefined, opts.leaks ? slim : tiny) && !(opts.leaks && escape(grow([...walls, ...rock], FINE), eyes, undefined, thin))) { sealed?.(t, all); return same('The map does not leak.'); }
  }

  // It leaks. From here on, what does not seal but hides the void counts as well.
  const byId = new Map<number, (k: string) => string | undefined>(), shade: Brush[] = [];
  for (const o of data.objects) if (o.kind === 'entity') byId.set(o.uid, (k) => keyOf(o, k));
  for (const { s, cls, own } of rest) {
    if (!s.sides.every((x) => sort(x.material) === 'solid')) continue;
    // What an instance's brush entity is set to is not known here, so only its func_detail is taken.
    const keys = own ? byId.get(s.parent) ?? (() => undefined) : () => 'unknown';
    if (cls ? covers(cls, keys) && ground(s) : s.sides.some((x) => x.disp) && ground(s)) shade.push(brush(s, COVER));
  }
  const fatten = (b: Brush): Brush => {
    const box: Box = { min: b.box.min.map((x) => x - r) as Vec3, max: b.box.max.map((x) => x + r) as Vec3 }, planes = b.planes.map((p): Plane => ({ n: p.n, d: p.d + r }));
    for (let a = 0; a < 3; a++) for (const s of [1, -1]) if (!b.planes.some((p) => p.n[a] === s)) { const n: Vec3 = [0, 0, 0]; n[a] = s; planes.push({ n, d: s > 0 ? box.max[a] : -box.min[a] }); }
    return { ...b, kind: FAT, free: true, planes, verts: boxCorners(box), box, more: b.planes };
  };
  let tree = grow([...walls, ...rock, ...shade]); const fat = [...walls, ...shade].map(fatten), wide = grow([...rock, ...fat.map((b): Brush => ({ ...b, kind: SOLID, free: false, more: undefined }))]);
  const VOID = 1, ROOM = 2;
  /** Plugs that were only tried. */
  const idle = new Set<Brush>();
  /** Which open places the void reaches through ways wider than the limit. */
  const label = () => {
    for (const c of wide.cells) c.label = hard(c, idle) ? 0 : ROOM;
    const q = [wide.outside]; wide.outside.label = VOID;
    for (let i = 0; i < q.length; i++) for (const p of q[i].portals) { const c = other(p, q[i]); if (c.label === ROOM && !slim(p.poly)) { c.label = VOID; q.push(c); } }
  };
  const zone = (p: Vec3) => inside(p) ? cellAt(wide.root, p).label : VOID;
  /** Follows a ray to the first brush that hides the void. */
  const shot = (o: Vec3, d: Vec3, end = Infinity): { t: number; b?: Brush } => {
    const go = (c: Cell, t0: number, t1: number): { t: number; b?: Brush } | undefined => {
      if (!c.kids) { const b = t1 - t0 > 1e-4 ? c.in.find((b) => b.kind === SOLID || b.kind === COVER) : undefined; return b && { t: t0, b }; }
      const h = dot(c.plane!.n, o) - c.plane!.d, s = dot(c.plane!.n, d), a = h + s * t0, b = h + s * t1;
      if (a >= 0 && b >= 0) return go(c.kids[0], t0, t1);
      if (a < 0 && b < 0) return go(c.kids[1], t0, t1);
      const t = Math.min(t1, Math.max(t0, -h / s)), k = a >= 0 ? 0 : 1;
      return go(c.kids[k], t0, t) ?? go(c.kids[1 - k], t, t1);
    };
    for (let a = 0; a < 3; a++) if (Math.abs(d[a]) > 1e-9) end = Math.min(end, ((d[a] > 0 ? bounds.max[a] : bounds.min[a]) - o[a]) / d[a]);
    return go(tree.root, 0, end) ?? { t: end };
  };
  /** How much of what is around a spot is void, and how much of the rest are undrawn backs of walls. */
  const look = (o: Vec3) => {
    let free = 0, bare = 0;
    for (const d of DIRS) { const { b } = shot(o, d); if (!b || b.id === ROCK) free++; else { const f = raySolid(o, d, b.s)?.face; if (f !== undefined && /nodraw/i.test(b.s.sides[f].material)) bare++; } }
    return { free: free / RAYS, bare: free === RAYS ? 1 : bare / (RAYS - free), all: (free + bare) / RAYS };
  };
  const dots = (way: Vec3[], step: number) => way.flatMap((p, i) => { const q = way[i + 1]; if (!q) return [p]; const n = Math.max(1, Math.ceil(dist(p, q) / step)); return Array.from({ length: n }, (_, k) => lerp(p, q, k / n)); });
  const brief = (way: Vec3[]) => way.filter((p, i) => i === 0 || i === way.length - 1 || dist(p, way[i - 1]) > 1);

  label();
  const live: typeof from = [], sea = new Set<Cell>([tree.outside]);
  for (const c of sea) for (const p of c.portals) { const o = other(p, c); if (!sea.has(o) && !hard(o) && !slim(p.poly)) sea.add(o); }
  const out = ({ id, classname, at, eye }: (typeof from)[number]) => {
    const o = add(at, [0, 0, 1]), d = sub(eye, o), l = len(d);
    outside.push({ id, classname, at, ...(l > 1 && inside(o) && !hard(home(tree.root, o)) && shot(o, mul(d, 1 / l)).t < l && { wall: true as const }) });
  };
  for (const e of from) {
    if (!inside(e.eye)) { out(e); continue; }
    const c = home(tree.root, e.eye);
    if (hard(c)) continue;
    if (sea.has(c)) { const l = look(e.eye); if (zone(e.eye) !== ROOM && (l.free > 0.5 || l.free > 0.1 && l.bare > 0.6)) { out(e); continue; } }
    live.push(e);
  }

  const near = (p: Vec3) => lost.find((l) => !l.at || dist(l.at, p) < FAR);
  // Wide holes: follow a way that never gets narrow, and find the smallest spot on it which parts its start from the void when shut.
  const across = (p: Vec3, d: Vec3) => shot(p, d).t + shot(p, mul(d, -1)).t;
  /** The opening around a spot, square to the way there. It ends where it hits something or gets much wider. */
  const mouth = (l: Vec3[], k: number) => {
    const go = sub(l[Math.min(l.length - 1, k + 3)], l[Math.max(0, k - 3)]), n = AXES.reduce((a, b) => Math.abs(dot(b, go)) > Math.abs(dot(a, go)) ? b : a);
    const [u, v] = AXES.filter((d) => d !== n).map((d) => ({ d, w: across(l[k], d) })).sort((a, b) => a.w - b.w), size: Vec3 = [1, 1, 1];
    let at = add(l[k], mul(u.d, (shot(l[k], u.d).t - shot(l[k], mul(u.d, -1)).t) / 2));
    const to = (x: Vec3) => { const end = shot(at, x).t; let t = 0; while (t + 8 < end && across(add(at, mul(x, t + 8)), u.d) < u.w * 1.5) t += 8; return t + 8 < end ? t : end; };
    const p = to(v.d), m = to(mul(v.d, -1)); at = add(at, mul(v.d, (p - m) / 2));
    size[u.d.indexOf(1)] = u.w; size[v.d.indexOf(1)] = Math.max(1, p + m);
    return { at, size, area: u.w * (p + m) };
  };
  /** Entities close to a wall start from open space beside them. */
  const starts = live.map((e) => {
    if (zone(e.eye)) return e.eye;
    const l = DIRS.map((d) => add(e.eye, mul(d, Math.min(shot(e.eye, d).t / 2, 4 * r)))).filter((p) => zone(p));
    const room = l.filter((p) => zone(p) === ROOM), sky = l.filter((p) => zone(p) === VOID);
    return (sky.length > room.length ? sky : room)[0];
  }).filter((p): p is Vec3 => !!p);
  for (let k = 0; k < HOLES * 2 && holes.length < HOLES; k++) {
    const way = escape(wide, starts, idle);
    if (!way) break;
    const l = dots(way, 8), plug = ({ at, size }: { at: Vec3; size: Vec3 }, pad: number) => { const b = block({ min: at.map((x, j) => x - size[j] / 2 - pad) as Vec3, max: at.map((x, j) => x + size[j] / 2 + pad) as Vec3 }); insert(wide.cells, b); return b; };
    let best: ReturnType<typeof mouth> | undefined;
    const tried: ReturnType<typeof mouth>[] = [];
    for (const m of l.slice(0, SPOTS).map((_, k) => mouth(l, k)).sort((a, b) => a.area - b.area)) {
      if (tried.length >= TRIALS) break;
      if (tried.some((t) => dist(t.at, m.at) < 32)) continue;
      tried.push(m);
      const b = plug(m, r + 1);
      if (!escape(wide, [way[0]], idle)) { best = m; break; }
      idle.add(b);
    }
    // There is more than one hole. Take the narrowest spot close to where a good part of what is around is void.
    if (!best) { let i = l.findIndex((p) => look(p).all >= 0.3); if (i < 0) i = l.length - 1; best = l.slice(Math.max(0, i - 24), i + 9).map((_, k) => mouth(l, Math.max(0, i - 24) + k)).reduce((a, b) => b.area < a.area ? b : a); }
    const { at, size } = best;
    const again = holes.find((x) => dist(x.at, at) < Math.max(...x.size, ...size));
    const by = near(at);
    if (!again) holes.push({ at, size, path: brief(way), ...(by && { missing: by.file }) });
    plug(best, (again ? 64 * (k + 1) : 1) + r);
    label();
  }
  const say = () => {
    const l: string[] = [];
    if (holes.length) l.push(`${holes.length === 1 ? 'a gap is' : `${holes.length} gaps are`} too wide to close`);
    const far = outside.filter((o) => !o.wall), close = outside.find((o) => o.wall);
    if (far.length) l.push(`${far.length === 1 ? `${far[0].classname} ${far[0].id} is` : `${far.length} entities are`} outside the map`);
    if (close) l.push(`${close.classname} ${close.id} is too close to a thin wall, so that vbsp takes it for outside`);
    const gone = [...new Set(lost.map((x) => x.file))];
    return same(`The map leaks, and nothing was changed: ${l.join(', and ')}.${gone.length ? ` That may be because ${gone.length === 1 ? `the instance ${gone[0]}` : `${gone.length} instances`} could not be read.` : ''}`);
  };
  if (holes.length || outside.length) return say();

  // Small gaps. Each time around, the shortest way out shows where the next one is.
  const made: { b: Brush; sky: boolean; ghost: boolean }[] = [], eyes = live.map((e) => e.eye), tries = new Map<string, number>();
  /** Set once only cracks are left that vbsp may or may not go through. Those are closed where that is possible. */
  let fine = 0;
  /** Closes everything between room and void inside a window. */
  interface Mended { done: { b: Brush; sky: boolean }[]; size: Vec3 }
  const mend = (win: Box, start: Vec3): Mended | undefined => {
    let best: () => Mended | undefined = () => undefined;
    for (let k = 0; k < 10; k++) {
      const cells: Cell[] = [], here = [...walls, ...rock, ...shade, ...made.map((m) => m.b)].filter((b) => meets(b.box, win));
      try { partition([...here, ...fat.filter((b) => meets(b.box, win))], win, cells, undefined, MOST); } catch (e) { if (e instanceof Knotty) return best(); throw e; }
      const room = new Set<Cell>(), sink = new Set<Cell>(), first = win.min.every((x, i) => start[i] >= x && start[i] <= win.max[i]);
      for (const c of cells) if (!hard(c) && !c.in.some((b) => b.kind === FAT)) { const z = zone(heart(c)); if (z === VOID) sink.add(c); else if (z === ROOM) room.add(c); }
      if (first) for (const c of cells) if (!hard(c) && !sink.has(c) && shell(c).every((p) => dot(p.n, start) - p.d < 0.01)) room.add(c);
      const pressed = new Map<Cell, boolean>(), tight = (c: Cell) => {
        let is = pressed.get(c);
        if (is === undefined) {
          const o = heart(c), ns: Vec3[] = [];
          for (const b of c.in) if (b.kind === FAT) for (const p of b.more!) if (!ns.some((n) => Math.abs(dot(n, p.n)) > 0.999)) ns.push(p.n);
          pressed.set(c, is = ns.some((n) => { const x = shot(o, n, limit).t; return x < limit && x + shot(o, mul(n, -1), limit).t <= limit * 1.01; }));
        }
        return is;
      };
      // The strip along the walls of the room: whatever is put there hides them.
      const front = new Set<Cell>();
      for (let k = 0, at = [...room]; k < 3; k++) { const l = at; at = []; for (const x of l) for (const p of x.portals) {
        const c = other(p, x);
        if (c.index < 0 || room.has(c) || front.has(c) || sink.has(c) || hard(c) || slim(p.poly) || c.in.some((b) => b.kind === COVER) || tight(c)) continue;
        front.add(c); at.push(c);
      } }
      // What hides the void has to stay in sight, so the gap is closed behind it even where its front is easier to close.
      const near = new Set(room), shown = new Set(room);
      for (const x of near) for (const p of x.portals) {
        const c = other(p, x);
        if (c.index < 0 || near.has(c) || sink.has(c) || hard(c) || slim(p.poly)) continue;
        if (c.in.some((b) => b.kind === COVER)) shown.add(c); else near.add(c);
      }
      const got = parting(cells, shown, sink, (c) => !hard(c), (c) => front.has(c) ? SEEN : tight(c) ? INNER : 1);
      if (!got || !got.cut.length) return best();
      // Where the gap runs on past the window, look at more of it.
      const more: Box = { min: [...win.min], max: [...win.max] }; let on = false;
      for (const { p } of got.cut) for (const v of p.poly) for (let a = 0; a < 3; a++) {
        const by = Math.max(64, win.max[a] - win.min[a]);
        if (v[a] < win.min[a] + 0.01 && win.min[a] > bounds.min[a]) { more.min[a] = Math.max(bounds.min[a], win.min[a] - by); on = true; }
        if (v[a] > win.max[a] - 0.01 && win.max[a] < bounds.max[a]) { more.max[a] = Math.min(bounds.max[a], win.max[a] + by); on = true; }
      }
      const flat: { n: Vec3; d: number; list: Vec3[][] }[] = [], all = emptyBox();
      for (const { p, b } of got.cut) {
        const f = p.front === b ? p.plane : flip(p.plane), g = flat.find((g) => dot(g.n, f.n) > 1 - 1e-9 && Math.abs(g.d - f.d) < 1e-3);
        if (g) g.list.push(p.poly); else flat.push({ ...f, list: [p.poly] });
        for (const v of p.poly) growBox(all, v);
      }
      const at = win;
      best = () => {
        const bad = cells.filter((c) => !hard(c) && !got.far.has(c)), seen = bad.filter((c) => room.has(c) || front.has(c)), done: { b: Brush; sky: boolean }[] = [];
        for (const g of flat) for (const poly of join(g.list, g.n)) { const by = [...here, ...done.map((x) => x.b)], m = sunk && mortar(poly, at, seen, by) || cap(poly, g, at, bad, by) || mortar(poly, at, seen, by); if (m) done.push(m); }
        return { done, size: boxSize(all) };
      };
      if (!on) break;
      win = more;
    }
    return best();
  };
  const hulls = (l: Cell[], near: Box) => l.filter((c) => meets(c.box, near, 2 * STEPS[0] + 1)).map((c): Hull => ({ planes: shell(c), verts: c.portals.flatMap((p) => p.poly) }));
  const build = (faces: Vec3[][], sky: boolean): { b: Brush; sky: boolean } | undefined => {
    if (faces.length < 4) return undefined;
    const s: Solid = { kind: 'solid', uid: 0, id: 0, parent: WORLD, sides: faces.map((q) => newSide(planePoints(q), sky ? 'TOOLS/TOOLSSKYBOX' : 'TOOLS/TOOLSNODRAW')), ed: newEditor(), extra: [] };
    return geoOf(s).valid ? { b: brush(s, SOLID), sky } : undefined;
  };
  const isSky = (h: Hull, close: Brush[]) => close.some((b) => b.id >= 0 && b.s.sides.some((x) => sort(x.material) === 'sky') && bites(h, b, 0.01));
  /**
   * A box around one opening, sunk into the brushes beside it. Between faces that are almost level, vbsp overlooks whatever is thinner than a
   * tenth of a unit, and goes past a brush that only touches them.
   */
  const mortar = (poly: Vec3[], win: Box, seen: Cell[], solid: Brush[]): { b: Brush; sky: boolean } | undefined => {
    const around = emptyBox(); for (const v of poly) growBox(around, v);
    const rooms = hulls(seen, around), of = (g: number[]): Box => ({ min: around.min.map((x, a) => x - g[a]) as Vec3, max: around.max.map((x, a) => x + g[a + 3]) as Vec3 });
    const fits = (g: number[]) => { const b = of(g), h = block(b); return b.min.every((x, a) => x >= win.min[a] && b.max[a] <= win.max[a]) && !rooms.some((c) => bites(h, c, 0.02)) && !solid.some((x) => x.id === ROCK && bites(h, x, 0.02)); };
    const t = STEPS.find((t) => fits(Array(6).fill(t)));
    if (!t) return undefined;
    const g: number[] = Array(6).fill(t);
    for (let i = 0; i < 6; i++) for (const by of STEPS) { if (by <= t) break; const wider = g.map((x, j) => j === i ? by : x); if (fits(wider)) { g[i] = by; break; } }
    const b = block(of(g));
    return build(facesOf(b.planes), isSky(b, solid.filter((x) => meets(x.box, b.box))));
  };
  /** A brush over one opening, on the side its plane faces, reaching over the brushes beside it where there is room. */
  const cap = (poly: Vec3[], f: Plane, win: Box, bad: Cell[], solid: Brush[]): { b: Brush; sky: boolean } | undefined => {
    const side = poly.map((a, i): Plane => { const n = norm(norm(cross(sub(poly[(i + 1) % poly.length], a), f.n)).map((x) => Math.abs(x) < 1e-7 ? 0 : x) as Vec3); return { n, d: dot(n, a) }; });
    const around: Box = emptyBox(); for (const v of poly) growBox(around, v);
    const close = solid.filter((b) => meets(b.box, around, 2 * STEPS[0] + 1)), rooms = hulls(bad, around);
    // Between slanted walls no shape fits exactly. There it may sink into them, unless its front lies level with a face of theirs that is not another patch's. A column stays rock only while it is empty.
    const clash = (l: Hull, b: Brush, sink: boolean) => bites(l, b, 0.004) && (!sink || b.id === ROCK || b.s.uid !== 0 && b.planes.some((p) => dot(p.n, f.n) < -0.999 && Math.abs(p.d + f.d) < 0.1));
    const fits = (l: Plane[], sink: boolean) => {
      const verts = facesOf(l).flat(), h: Hull = { planes: l, verts }, box = emptyBox(); for (const v of verts) growBox(box, v);
      return box.min.every((x, a) => x >= win.min[a] - 0.01 && box.max[a] <= win.max[a] + 0.01) && !close.some((b) => meets(b.box, box) && clash(h, b, sink)) && !rooms.some((c) => bites(h, c, 0.02));
    };
    const deep = (t: number): Plane[] => [{ n: f.n, d: f.d + t }, flip(f), ...side], exact = STEPS.find((t) => fits(deep(t), false)), t = exact ?? STEPS.find((t) => fits(deep(t), true));
    if (!t) return undefined;
    const l = deep(t);
    for (let i = 2; i < l.length; i++) for (const by of STEPS) { const wider = l.map((p, j) => j === i ? { n: p.n, d: p.d + by } : p); if (fits(wider, !exact)) { l[i] = wider[i]; break; } }
    const near = deep(0.5).map((p) => ({ n: p.n, d: p.d + 0.1 })), slab: Hull = { planes: near, verts: facesOf(near).flat() };
    return build(facesOf(l).filter((q) => q.length > 2), isSky(slab, close));
  };
  for (let k = 0; k < ROUNDS; k++) {
    let way = escape(tree, eyes, undefined, fine ? thin : slim);
    // Where cells are cut one by one, slivers can hide a gap. Look again with fresh ones.
    if (!way && !fine && made.length && !holes.length) { tree = grow([...walls, ...rock, ...shade, ...made.map((m) => m.b)]); way = escape(tree, eyes); }
    if (!way && opts.leaks && !fine && !holes.length) { fine = 1; tries.clear(); tree = grow([...walls, ...rock, ...shade, ...made.map((m) => m.b)], FINE); way = escape(tree, eyes, undefined, thin); }
    if (!way || fine && ++fine > CARE) break;
    const l = dots(way, 2); let q = l.findIndex((p) => zone(p) === VOID); if (q < 0) q = l.length - 1;
    let s = q; while (s > 0 && zone(l[s]) !== ROOM) s--;
    const win = emptyBox(); for (let i = s; i <= q; i++) growBox(win, l[i]);
    for (let a = 0; a < 3; a++) { win.min[a] = Math.max(bounds.min[a], win.min[a] - limit - 8); win.max[a] = Math.min(bounds.max[a], win.max[a] + limit + 8); }
    const spot = l[q].map((x) => Math.round(x / 4)).join(), n = tries.get(spot) ?? 0, got = n < 2 ? mend(win, l[s]) : undefined, by = near(l[q]);
    tries.set(spot, n + 1);
    if (got?.done.length) { for (const m of got.done) { insert(tree.cells, m.b); made.push({ ...m, ghost: !!by }); } if (by) holes.push({ at: l[q], size: got.size, path: brief(way), missing: by.file }); continue; }
    if (holes.length >= HOLES) break;
    if (!fine) holes.push({ at: l[q], size: got?.size ?? boxSize(win), path: brief(way), ...(by && { missing: by.file }) });
    insert(tree.cells, block({ min: l[q].map((x) => x - limit) as Vec3, max: l[q].map((x) => x + limit) as Vec3 }));
  }
  const stuck = holes.find((h) => !h.missing);
  if (stuck || !fine && escape(tree, eyes)) return same(STUCK);

  // A crack often opens into the void in many places at once. Only what is needed stays.
  const off = new Set<Brush>();
  for (const m of [...made].reverse()) { off.add(m.b); if (escape(tree, eyes, off, fine ? thin : slim)) off.delete(m.b); }
  const kept = made.filter((m) => !m.ghost && !off.has(m.b));
  if (!holes.length && escape(grow([...walls, ...rock, ...kept.map((m) => m.b)]), eyes)) return same(STUCK);
  let uid = 0, id = data.meta.worldId, face = 0;
  for (const o of data.objects) { uid = Math.max(uid, o.uid); id = Math.max(id, o.id); if (o.kind === 'solid') for (const x of o.sides) face = Math.max(face, x.id); }
  for (const g of data.meta.groups) id = Math.max(id, g.id);
  const added = kept.map(({ b }): Solid => ({ ...b.s, uid: ++uid, id: ++id, sides: b.s.sides.map((x) => ({ ...x, id: ++face })) }));
  const patches = added.map((s, i): Patch => { const { box } = geoOf(s); return { id: s.id, at: boxCenter(box), size: boxSize(box), sky: kept[i].sky }; });
  const left = holes.length ? ` ${holes.length === 1 ? 'One gap was' : `${holes.length} gaps were`} left alone, because an instance close by could not be read: ${[...new Set(holes.map((h) => h.missing))].join(', ')}.` : '';
  return { data: added.length ? { ...data, objects: [...data.objects, ...added] } : data, report: { patches, holes, outside, message: `${added.length === 1 ? 'One small gap was closed.' : added.length ? `Small gaps were closed with ${added.length} brushes.` : 'Nothing was changed.'}${left}` } };
}
