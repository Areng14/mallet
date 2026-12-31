import { newEntity } from './doc';
import { type AskInstance, type AskMaterial, BAKED, type Brush, type Cell, cellAt, cordoned, gather, Knotty, other, partition, type Placed, Rays, SOLID, sortOf, tiny } from './flood';
import { add, dist, emptyBox, sub, unionBox, type Vec3 } from './math';
import { geoOf } from './solid';
import type { MapData } from './vmf';

export interface CubemapOpts { instance?: AskInstance; material?: AskMaterial; /** The most to add. */ limit?: number }
export interface CubemapReport { added: Vec3[]; message: string }
/** How far apart spots are looked at, how far one cubemap serves, and how high above a floor eyes are. */
const STEP = 96, REACH = 1024, EYES = 64, NEAR = 24, FEW = 4;
/** A ray has to be in a wall for more than a ten thousandth of a unit. */
const LEAST = 1e-4 + 2 ** -66;

/** Adds cubemaps to rooms that have none, so that shiny surfaces there have something to reflect. Ones the map already has are left alone. */
export function placeCubemaps(data: MapData, opts: CubemapOpts = {}): { data: MapData; report: CubemapReport } {
  try { return work(data, opts); } catch (e) { if (!(e instanceof Knotty)) throw e; return { data, report: { added: [], message: 'No cubemaps were added: the map falls into too many tiny pieces.' } }; }
}
function work(data: MapData, opts: CubemapOpts): { data: MapData; report: CubemapReport } {
  const same = (message: string) => ({ data, report: { added: [], message } });
  if (cordoned(data)) return same('No cubemaps were added: the map is being compiled with a cordon.');
  const all: Placed = { solids: [], points: [] }, brushes: Brush[] = [], walls: Brush[] = [], bounds = emptyBox();
  gather(data, opts.instance, () => false, all, undefined, 0, []);
  for (const { s, cls } of all.solids) {
    if (cls && !/^func_(detail|brush)$/i.test(cls)) continue;
    const g = geoOf(s);
    if (s.sides.length < 4 || g.verts.length < 4 || s.sides.some((x) => x.disp) || [...g.box.min, ...g.box.max].some((x) => Math.abs(x) > 1 << 17)) continue;
    if (!s.sides.every((x) => ['solid', 'sky'].includes(sortOf(x.material, opts.material)))) continue;
    const b: Brush = { s, id: s.id, kind: SOLID, free: false, planes: g.planes.filter((_, i) => g.faces[i].length > 2), verts: g.verts, box: g.box }; brushes.push(b); if (!cls) walls.push(b); unionBox(bounds, g.box);
  }
  if (!walls.length) return same('No cubemaps were added: the map has no walls.');
  for (let a = 0; a < 3; a++) { bounds.min[a] -= 16; bounds.max[a] += 16; }
  const cells: Cell[] = [], { root } = partition(brushes, bounds, cells), hard = (c: Cell) => c.in.length > 0, inside = (p: Vec3) => p.every((x, i) => x > bounds.min[i] && x < bounds.max[i]);

  // Flood from the entities. Where that reaches the outside, the map leaks and nothing is known about its rooms.
  // Only walls count here, as for vbsp. Between them and detail brushes there can be slivers that lead through a wall.
  const { root: home, outside } = partition(walls, bounds, []), seen = new Set<Cell>(), reached = (p: Vec3) => !hard(cellAt(root, p)) && seen.has(cellAt(home, p));
  for (const { cls, at } of all.points) { if (BAKED.test(cls) || at.every((x) => x === 0)) continue; const p = add(at, [0, 0, 1]); if (!inside(p)) continue; const c = cellAt(home, p); if (!hard(c)) seen.add(c); }
  for (const c of seen) for (const p of c.portals) { const o = other(p, c); if (tiny(p.poly)) continue; if (o === outside) return same('No cubemaps were added: the map leaks.'); if (!hard(o)) seen.add(o); }

  /** How far a ray gets before a wall. */
  const rays = new Rays(root, Uint8Array.from(cells, (c) => hard(c) ? 1 : 0)), free = (o: Vec3, d: Vec3, end: number) => rays.free(o, d, end, LEAST);
  const sees = (a: Vec3, b: Vec3) => { const n = dist(a, b); return n < 1 || free(a, sub(b, a).map((x) => x / n) as Vec3, n) >= n - 0.1; };

  // Places to stand: on every floor, on a grid. How open each one is decides where in a room the cubemap goes.
  interface Stand { at: Vec3; open: number }
  const stands: Stand[] = [], from = bounds.min.map((x) => Math.ceil(x / STEP) * STEP);
  for (let x = from[0]; x < bounds.max[0]; x += STEP) for (let y = from[1]; y < bounds.max[1]; y += STEP) for (let z = bounds.max[2] - 1, left = 64; z > bounds.min[2] && left; left--) {
    // Down through the map, floor by floor.
    const o: Vec3 = [x + 0.5, y + 0.5, z], c = cellAt(root, o);
    if (hard(c)) { let low = z; for (let k = z - 16; k > bounds.min[2]; k -= 16) if (!hard(cellAt(root, [o[0], o[1], k]))) { low = k; break; } if (low === z) break; z = low; continue; }
    const drop = free(o, [0, 0, -1], z - bounds.min[2]), floor = z - drop, room = reached(o) || reached([o[0], o[1], floor + 1]);
    z = floor - 1;
    if (!room) continue;
    const up = free([o[0], o[1], floor + 1], [0, 0, 1], 4096), at: Vec3 = [Math.round(x), Math.round(y), Math.round(floor + Math.min(EYES, (up + 1) / 2))];
    if (up < 48 || !reached(at)) continue;
    const ways = ([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0.7071, 0.7071, 0], [-0.7071, 0.7071, 0], [0.7071, -0.7071, 0], [-0.7071, -0.7071, 0], [0, 0, 1]] as Vec3[]).map((d) => free(at, d, 512));
    const near = Math.min(...ways);
    if (near >= NEAR) stands.push({ at, open: near + ways.reduce((a, b) => a + b, 0) / 36 });
  }
  if (!stands.length) return same('');

  const served = new Uint8Array(stands.length), have = all.points.filter((p) => /^env_cubemap$/i.test(p.cls)).map((p) => p.at), added: Vec3[] = [], limit = Math.max(0, (opts.limit ?? 64) - have.length);
  const xyz = Float64Array.from(stands.flatMap((s) => s.at));
  const reaches = (at: Vec3) => {
    const out: number[] = [], [x, y, z] = at;
    for (let i = 0, k = 0; i < stands.length; i++, k += 3) {
      const a = x - xyz[k], b = y - xyz[k + 1], c = z - xyz[k + 2], n = a * a + b * b + c * c;
      // Working out the exact distance is slow, and only matters close to the limit.
      if (n < REACH * REACH + 1 && !served[i] && (n < REACH * REACH - 1 || dist(at, stands[i].at) < REACH) && sees(at, stands[i].at)) out.push(i);
    }
    return out;
  };
  // Which others each spot sees never changes, so it is worked out once.
  const known: Int32Array[] = [], sights = (i: number) => (known[i] ??= Int32Array.from(reaches(stands[i].at))).filter((k) => !served[k]);
  for (const at of have) if (inside(at)) for (const i of reaches(at)) served[i] = 1;
  // The spot that serves the most comes first. What a spot can reach only shrinks, so an old count is an upper bound.
  const best = stands.map((_, i) => i), size = new Float64Array(stands.length).fill(Infinity);
  while (added.length < limit) {
    let top = -1, list: ArrayLike<number> & Iterable<number> = [], score = 0;
    best.sort((a, b) => size[b] - size[a] || stands[b].open - stands[a].open);
    for (const i of best) {
      if (size[i] <= score) break;
      const l = sights(i); size[i] = l.length ? l.length * (1 + Math.min(1, stands[i].open / 512)) : 0;
      if (size[i] > score) { score = size[i]; top = i; list = l; }
    }
    // A nook of a few spots is served well enough by the room beside it.
    if (top < 0 || list.length < FEW) break;
    for (const i of list) served[i] = 1;
    added.push(stands[top].at);
  }
  if (!added.length) return same('');
  return { data: addCubemaps(data, added), report: { added, message: `added ${added.length === 1 ? '1 cubemap' : `${added.length} cubemaps`} in places that had none.` } };
}
export function addCubemaps(data: MapData, added: Vec3[]): MapData {
  let uid = 0, id = data.meta.worldId;
  for (const o of data.objects) { uid = Math.max(uid, o.uid); id = Math.max(id, o.id); }
  const ents = added.map((at) => ({ ...newEntity([['classname', 'env_cubemap'], ['origin', at.join(' ')], ['cubemapsize', '0']]), uid: ++uid, id: ++id }));
  return { ...data, objects: [...data.objects, ...ents] };
}
