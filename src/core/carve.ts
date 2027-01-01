import { type Box, dot, type Vec3 } from './math';
import { isTool, keyOf, type Side, type Solid, withKey } from './model';
import type { Tx } from './doc';
import { cutBehind, fixAxes, geoOf, newSide, type Plane, volume } from './solid';

const EPS = 0.01;
const apart = (a: Box, b: Box, by: number) => { for (let i = 0; i < 3; i++) if (a.max[i] <= b.min[i] + by || a.min[i] >= b.max[i] - by) return true; return false; };
const facing = (a: Plane, b: Plane) => dot(a.n, b.n) < -0.999999 && Math.abs(a.d + b.d) < EPS;
const same = (a: Plane, b: Plane) => dot(a.n, b.n) > 0.999999 && Math.abs(a.d - b.d) < EPS;
const looks = (a: Side, b: Side) => a.material.toLowerCase() === b.material.toLowerCase() && a.lightmap === b.lightmap && a.smoothing === b.smoothing
  && [a.u, a.v].every((x, i) => { const y = [b.u, b.v][i]; return Math.abs(x.scale - y.scale) < 1e-6 && Math.abs(x.shift - y.shift) < 0.01 && dot(x.axis, y.axis) > 0.999999; });

/** Two solids that meet along a whole face, as one. Null when that would not be convex, or a surface would change its look. */
export function join(a: Solid, b: Solid, anyLook = false): Solid | null {
  const g = geoOf(a), h = geoOf(b);
  if (apart(g.box, h.box, -EPS) || a.sides.some((s) => s.disp) || b.sides.some((s) => s.disp)) return null;
  for (let i = 0; i < g.planes.length; i++) for (let j = 0; j < h.planes.length; j++) {
    if (!facing(g.planes[i], h.planes[j])) continue;
    const behind = (ps: Plane[], skip: number, vs: Vec3[]) => ps.every((p, k) => k === skip || vs.every((v) => dot(p.n, v) <= p.d + EPS));
    if (!behind(g.planes, i, h.verts) || !behind(h.planes, j, g.verts)) return null;
    const sides = a.sides.filter((_, k) => k !== i), ps = g.planes.filter((_, k) => k !== i);
    for (let k = 0; k < h.planes.length; k++) {
      if (k === j) continue;
      const at = ps.findIndex((p) => same(p, h.planes[k]));
      if (at < 0) sides.push(b.sides[k]); else if (!anyLook && !looks(sides[at], b.sides[k])) return null;
    }
    const r: Solid = { ...a, sides }, want = volume(a) + volume(b);
    return geoOf(r).valid && Math.abs(volume(r) - want) <= want * 1e-4 ? r : null;
  }
  return null;
}
/** Joins whatever can be joined, until nothing can. */
export function joinAll(list: Solid[], anyLook = false): Solid[] {
  const l = [...list];
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const r = join(l[i], l[j], anyLook);
    if (r) { l.splice(j, 1); l[i] = r; i = -1; break; }
  }
  return l;
}
const area = (f: Vec3[]) => { let x = 0, y = 0, z = 0; for (let i = 2; i < f.length; i++) { const a = f[0], b = f[i - 1], c = f[i], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; x += u[1] * v[2] - u[2] * v[1]; y += u[2] * v[0] - u[0] * v[2]; z += u[0] * v[1] - u[1] * v[0]; } return Math.hypot(x, y, z) / 2; };

/** How the walls of the hole look: like the cutter, unless either of the two is only a tool brush. */
function wallLook(s: Solid): (from: Side) => Side {
  const g = geoOf(s); let best = -1, plain = -1;
  g.faces.forEach((f, i) => { const a = area(f); if (!isTool(s.sides[i].material)) { if (plain < 0 || a > area(g.faces[plain])) plain = i; } if (best < 0 || a > area(g.faces[best])) best = i; });
  const own = s.sides[plain < 0 ? best : plain];
  return (c) => plain < 0 || isTool(c.material)
    ? { ...newSide(c.plane, own.material, own.u.scale), lightmap: own.lightmap }
    : fixAxes({ ...c, id: 0, disp: undefined, extra: [] });
}

/**
 * Takes one cutter out of a solid. Null means they do not overlap, and 'no' that it cannot be done cleanly.
 * Only the cutter's sides that end up as walls of the hole are cut along, so there is one piece for each of those and no more.
 */
function cutOne(s: Solid, c: Solid, look: (from: Side) => Side): Solid[] | null | 'no' {
  const g = geoOf(s), h = geoOf(c);
  if (apart(g.box, h.box, EPS)) return null;
  // One plane with all of the solid in front of it settles it.
  if (h.planes.some((p) => g.verts.every((v) => dot(p.n, v) >= p.d - EPS)) || g.planes.some((p) => h.verts.every((v) => dot(p.n, v) >= p.d - EPS))) return null;
  // Sides with the whole solid behind them cut nothing.
  let near = c.sides.map((x, i) => ({ x, p: h.planes[i] })).filter(({ p }) => g.verts.some((v) => dot(p.n, v) > p.d + EPS));
  if (!near.length) return [];
  if (near.length > 1) {
    const both = [...s.sides, ...near.map((w) => w.x)], m = geoOf({ sides: both });
    if (!m.valid && !geoOf({ sides: both.filter((_, i) => m.faces[i].length >= 3) }).valid) return null;
    near = near.filter((_, i) => m.faces[s.sides.length + i].length >= 3);
  }
  const walls = near.map(({ x, p }) => ({ side: look(x), p }));
  // Straight cuts first, and the biggest pieces before the small ones. What slants then only meets what is left near the hole.
  const straight = (n: Vec3) => n.some((x) => Math.abs(x) > 0.999999) || g.planes.some((q) => Math.abs(dot(q.n, n)) > 0.999999);
  const flip = (x: Side): Side => ({ ...x, plane: [x.plane[2], x.plane[1], x.plane[0]] });
  const out: Solid[] = []; let rest = s;
  for (const group of [walls.filter((w) => straight(w.p.n)), walls.filter((w) => !straight(w.p.n))]) {
    const vs = geoOf(rest).verts, deep = new Map(group.map((w) => [w, Math.max(...vs.map((v) => dot(w.p.n, v))) - w.p.d]));
    for (const w of group.sort((a, b) => deep.get(b)! - deep.get(a)!)) {
      const front = cutBehind(rest, flip(w.side)), back = cutBehind(rest, w.side);
      // What they share is too thin to be a brush, so they only touch.
      if (!back) return null;
      if (front) out.push(front);
      rest = back;
    }
  }
  // A piece too thin to be a brush may go missing. Anything more than that would be a hole nobody asked for.
  const [x, y, z] = [0, 1, 2].map((i) => g.box.max[i] - g.box.min[i]);
  const lost = Math.abs(volume(s) - volume(rest) - out.reduce((n, p) => n + volume(p), 0));
  return lost > 0.06 * (x * y + y * z + x * z) + 0.01 ? 'no' : out;
}

/** Takes the cutters out of a solid. Null means nothing touches, 'no' that it is better left whole, and 'terrain' that its terrain would be lost. */
export function carveOut(s: Solid, cutters: Solid[], /** The new sides look like the cutters instead of like the wall. */ plain = false): Solid[] | null | 'no' | 'terrain' {
  let look: ((from: Side) => Side) | undefined, parts = [s], hits = 0;
  const wall = (x: Side) => (plain ? { ...x, id: 0 } : (look ??= wallLook(s))(x));
  for (const c of cutters) {
    const next: Solid[] = []; let hit = false;
    for (const p of parts) { const r = cutOne(p, c, wall); if (r === 'no') return 'no'; if (r) { hit = true; next.push(...r); } else next.push(p); }
    parts = next; if (hit) hits++;
  }
  if (!hits) return null;
  const terrain = (l: Solid[]) => l.reduce((n, x) => n + x.sides.filter((y) => y.disp).length, 0);
  if (parts.length && terrain(parts) < terrain([s])) return 'terrain';
  // One cutter never leaves pieces that fit back together, several do.
  return hits > 1 ? joinAll(parts) : parts;
}

export interface Carved { brushes: number; gone: number; pieces: number; no: number; terrain: number }
/** Carves the cutters out of every solid in the list, and keeps overlays on what is left of their walls. */
export function carveAll(t: Tx, targets: Iterable<Solid>, by: Solid[], plain = false): Carved {
  const cutters = joinAll(by, true), n: Carved = { brushes: 0, gone: 0, pieces: 0, no: 0, terrain: 0 }, ids = new Map<number, number[]>(), parents = new Set<number>();
  for (const s of targets) {
    const r = carveOut(s, cutters, plain);
    if (!r) continue;
    if (r === 'no' || r === 'terrain') { n[r]++; continue; }
    if (!r.length) { n.gone++; t.remove(s.uid); parents.add(s.parent); for (const x of s.sides) ids.set(x.id, []); continue; }
    n.brushes++; n.pieces += r.length;
    // The biggest piece stays the same brush, so whatever points at it still does.
    const big = r.reduce((a, b) => volume(b) > volume(a) ? b : a), first = t.fill({ ...big, uid: s.uid, id: s.id });
    t.set(first);
    for (const x of s.sides) ids.set(x.id, first.sides.some((y) => y.id === x.id) ? [x.id] : []);
    for (const p of r) if (p !== big) { const a = t.add(p); p.sides.forEach((x, i) => { if (x.id) ids.get(x.id)?.push(a.sides[i].id); }); }
  }
  // An entity whose last brush went away goes with it.
  for (const p of parents) if (t.doc.kids.has(p) && [...t.doc.kids.get(p)!].every((u) => !t.get(u))) t.remove(p);
  relink(t, ids);
  return n;
}
/** Notes where the faces of `from` ended up. `first` kept its place in the map, `rest` were added. */
export function track(ids: Map<number, number[]>, from: Solid, first: Solid | null, rest: { was: Solid; now: Solid }[]): void {
  for (const x of from.sides) if (!ids.has(x.id)) ids.set(x.id, first?.sides.some((y) => y.id === x.id) ? [x.id] : []);
  for (const { was, now } of rest) was.sides.forEach((x, i) => { if (x.id) ids.get(x.id)?.push(now.sides[i].id); });
}
/** Points overlays and other lists of faces at the new pieces. */
export function relink(t: Tx, ids: Map<number, number[]>): void {
  if (ids.size) for (const o of t.doc.objects.values()) {
    if (o.kind !== 'entity' || !t.get(o.uid)) continue;
    const l = (keyOf(o, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number);
    if (l.some((x) => { const m = ids.get(x); return m && (m.length !== 1 || m[0] !== x); })) t.set(withKey(o, 'sides', l.flatMap((x) => ids.get(x) ?? [x]).join(' ')));
  }
}
