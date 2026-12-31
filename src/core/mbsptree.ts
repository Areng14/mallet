import { type Box, emptyBox, type Vec3 } from './math';
import { type Plane, planeQuad } from './solid';

// mbsp's tree. Space is cut along sheets, which are pieces of brush sides, until no sheet lies inside a room any more. Only sheets that can be seen have to be given, and then a room is either all open or all shut.

/** Closer than this to a wall of a room, a sheet does not cut it: what would be left is too thin to be a place. */
export const THIN = 0.11;
const TOUCH = 0.02;
/** For openings, as in vbsp. One that runs along a second wall must not be given to one side as a whole while its other end is on the other. */
const OPEN = 0.001;
/** At most this many planes are weighed for each cut. */
const WEIGHED = 40;
/** As vbsp does, the whole of space is first cut into columns this wide, but only where there is something to cut around. */
export const COLUMN = 1024;
const BUSY = 40;

export interface Sheet { poly: Vec3[]; /** Its plane, by the even number of the pair. */ pair: number; /** Cuts before those with a lower number: hints, then liquids. */ rank: number; x: number; y: number; z: number; ex: number; ey: number; ez: number }
/** A convex piece of space. */
export interface Room { kids?: [Room, Room]; /** What cuts it. The first of its kids is where the normal points. */ plane?: Plane; pair: number; box: Box; walls: { poly: Vec3[]; plane: Plane }[]; /** The cut itself. */ cap?: Vec3[]; mid: Vec3; shut: boolean; /** Something in it is open. */ open: boolean; gates: Gate[]; /** Which brushes that are not solid it lies in. */ in: number[] }
/** The opening between two rooms. The normal points into `front`. */
export interface Gate { poly: Vec3[]; plane: Plane; front: Room; back: Room }
export const beyondGate = (g: Gate, r: Room) => g.front === r ? g.back : g.front;

export function sheet(poly: Vec3[], pair: number, rank = 0): Sheet {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const v of poly) { if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0]; if (v[1] < y0) y0 = v[1]; if (v[1] > y1) y1 = v[1]; if (v[2] < z0) z0 = v[2]; if (v[2] > z1) z1 = v[2]; }
  return { poly, pair, rank, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, ex: (x1 - x0) / 2, ey: (y1 - y0) / 2, ez: (z1 - z0) / 2 };
}
const newRoom = (walls: Room['walls']): Room => {
  const box = emptyBox(), lo = box.min, hi = box.max; let x = 0, y = 0, z = 0, n = 0;
  for (const w of walls) for (const v of w.poly) { x += v[0]; y += v[1]; z += v[2]; n++; if (v[0] < lo[0]) lo[0] = v[0]; if (v[0] > hi[0]) hi[0] = v[0]; if (v[1] < lo[1]) lo[1] = v[1]; if (v[1] > hi[1]) hi[1] = v[1]; if (v[2] < lo[2]) lo[2] = v[2]; if (v[2] > hi[2]) hi[2] = v[2]; }
  return { pair: -1, box, walls, mid: [x / n, y / n, z / n], shut: false, open: false, gates: [], in: [] };
};
const back = ({ n, d }: Plane): Plane => ({ n: [0 - n[0], 0 - n[1], 0 - n[2]], d: 0 - d });
/** Both parts of a flat piece, in front of a plane and behind it. A part no thicker than `eps` counts to the other one. */
export function halves(poly: Vec3[], { n, d }: Plane, eps: number): [Vec3[] | null, Vec3[] | null] {
  const c = poly.length, [nx, ny, nz] = n, ds = new Array<number>(c); let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < c; i++) { const v = poly[i], q = nx * v[0] + ny * v[1] + nz * v[2] - d; ds[i] = q; if (q < lo) lo = q; if (q > hi) hi = q; }
  if (lo >= -eps) return [poly, null]; if (hi <= eps) return [null, poly];
  const f: Vec3[] = [], b: Vec3[] = [];
  for (let i = 0; i < c; i++) {
    const p = poly[i], a = ds[i], j = i + 1 === c ? 0 : i + 1, e = ds[j];
    if (a >= -1e-5) f.push(p); if (a <= 1e-5) b.push(p);
    if (a > 1e-5 && e < -1e-5 || a < -1e-5 && e > 1e-5) { const q = poly[j], t = a / (a - e), m: Vec3 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]; f.push(m); b.push(m); }
  }
  return [f.length > 2 ? f : null, b.length > 2 ? b : null];
}
/** Keeps the part of a flat piece behind a plane. One that lies there already comes back as it is. */
export function clip(poly: Vec3[], { n, d }: Plane, eps = 1e-5): Vec3[] {
  const c = poly.length, [nx, ny, nz] = n; let i = 0; while (i < c && nx * poly[i][0] + ny * poly[i][1] + nz * poly[i][2] - d <= eps) i++;
  if (i === c) return poly;
  const out: Vec3[] = [], first = poly[0], from = nx * first[0] + ny * first[1] + nz * first[2] - d; let p = first, a = from;
  for (let j = 1; j <= c; j++) { const q = j === c ? first : poly[j], b = j === c ? from : nx * q[0] + ny * q[1] + nz * q[2] - d; if (a <= eps) out.push(p); if (a > eps && b < -eps || a < -eps && b > eps) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); } p = q; a = b; }
  return out;
}
function section(r: Room, plane: Plane): Vec3[] {
  const { n, d } = plane, { min, max } = r.box; let poly: Vec3[] | undefined;
  for (let a = 0; a < 3; a++) if (n[a] === 1) { const u = (a + 1) % 3, v = (a + 2) % 3; poly = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => { const p: Vec3 = [0, 0, 0]; p[a] = d; p[u] = i ? max[u] : min[u]; p[v] = j ? max[v] : min[v]; return p; }); }
  if (!poly) { poly = planeQuad(plane); for (let a = 0; a < 3; a++) for (const s of [1, -1]) { const w: Plane = { n: [0, 0, 0], d: s > 0 ? max[a] : -min[a] }; w.n[a] = s; poly = clip(poly, w); } }
  // The box already stands for the walls along the axes.
  for (const w of r.walls) { const m = w.plane.n; if (Math.abs(m[0]) + Math.abs(m[1]) + Math.abs(m[2]) !== 1) poly = clip(poly, w.plane); }
  return poly;
}
/** Cuts a room in two. */
function part(r: Room, plane: Plane, pair: number): [Room, Room] {
  const f: Room['walls'] = [], b: Room['walls'] = [], cap = section(r, plane);
  for (const w of r.walls) { const [x, y] = halves(w.poly, plane, TOUCH); if (x) f.push(x === w.poly ? w : { poly: x, plane: w.plane }); if (y) b.push(y === w.poly ? w : { poly: y, plane: w.plane }); }
  if (cap.length > 2) { f.push({ poly: cap, plane: back(plane) }); b.push({ poly: cap, plane }); r.cap = cap; }
  r.plane = plane; r.pair = pair; r.kids = [newRoom(f), newRoom(b)]; r.walls = [];
  return r.kids;
}
/** True where a plane passes through the room, and not only along a wall. */
function crosses(r: Room, { n, d }: Plane, by: number) {
  let lo = Infinity, hi = -Infinity;
  for (const w of r.walls) for (const v of w.poly) { const q = n[0] * v[0] + n[1] * v[1] + n[2] * v[2] - d; if (q < lo) lo = q; if (q > hi) hi = q; if (lo < -by && hi > by) return true; }
  return false;
}
/** The multiple of `size` nearest the middle of a box along one of its first `axes` axes, or nothing if none lies inside. */
export function middleCut({ min, max }: Box, size: number, axes: number): Plane | undefined {
  for (let a = 0; a < axes; a++) { const lo = Math.floor((min[a] + 1) / size) + 1, hi = Math.ceil((max[a] - 1) / size) - 1; if (hi >= lo) { const n: Vec3 = [0, 0, 0]; n[a] = 1; return { n, d: size * Math.floor((lo + hi) / 2) }; } }
  return undefined;
}
export interface Grown { root: Room; outside: Room; rooms: Room[] }
/** `planes` are the front ones of each pair, by the pair's number. `ready` is told of every finished room and says whether to cut it further, along that plane. */
export function grow(sheets: Sheet[], box: Box, planes: (pair: number) => Plane, ready: (r: Room) => Plane | undefined | void, columns = false): Grown {
  const walls: Room['walls'] = [];
  for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
    const plane: Plane = { n: [0, 0, 0], d: s > 0 ? box.max[a] : -box.min[a] }, u = (a + 1) % 3, v = (a + 2) % 3; plane.n[a] = s;
    const poly = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => { const p: Vec3 = [0, 0, 0]; p[a] = s > 0 ? box.max[a] : box.min[a]; p[u] = i ? box.max[u] : box.min[u]; p[v] = j ? box.max[v] : box.min[v]; return p; });
    walls.push({ poly: s > 0 ? poly : poly.reverse(), plane });
  }
  const root = newRoom(walls), rooms: Room[] = [], outside = newRoom(walls), todo: [Room, Sheet[]][] = [[root, sheets]]; outside.shut = true;
  for (let job = todo.pop(); job; job = todo.pop()) {
    const [r, all] = job, dead = new Set<number>(); let plane = columns && all.length > BUSY ? middleCut(r.box, COLUMN, 2) : undefined, best = -1, list = all;
    if (!plane) {
      if (all.length) best = choose(r, all, planes, dead); if (dead.size) list = all.filter((s) => !dead.has(s.pair));
      if (best >= 0) plane = planes(best); else { rooms.push(r); const more = ready(r); if (!more) continue; rooms.pop(); plane = more; list = []; }
    }
    const [nx, ny, nz] = plane.n, ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), [f, b] = part(r, plane, best), fl: Sheet[] = [], bl: Sheet[] = [];
    for (const s of list) {
      if (s.pair === best) continue;
      const q = nx * s.x + ny * s.y + nz * s.z - plane.d, e = ax * s.ex + ay * s.ey + az * s.ez;
      if (q >= e - 0.01) { if (q + e > TOUCH) fl.push(s); continue; } if (q <= 0.01 - e) { if (q - e < -TOUCH) bl.push(s); continue; }
      const [x, y] = halves(s.poly, plane, 0.01); if (x) fl.push(x === s.poly ? s : sheet(x, s.pair, s.rank)); if (y) bl.push(y === s.poly ? s : sheet(y, s.pair, s.rank));
    }
    todo.push([b, bl], [f, fl]);
  }
  return { root, outside, rooms };
}
/** The plane that cuts the fewest sheets and lies along the most. */
function choose(r: Room, list: Sheet[], planes: (pair: number) => Plane, /** Receives planes that cut neither this room nor any part of it. */ dead: Set<number>): number {
  let rank = 0; for (const s of list) if (s.rank > rank) rank = s.rank;
  const on = new Map<number, number>(); for (const s of list) if (s.rank === rank) on.set(s.pair, (on.get(s.pair) ?? 0) + 1);
  let pairs = [...on.keys()];
  if (pairs.length > WEIGHED) { const step = pairs.length / (WEIGHED / 2), some = new Set<number>(); for (let i = 0; i < WEIGHED / 2; i++) some.add(pairs[Math.floor(i * step)]); for (const p of pairs.slice().sort((a, b) => on.get(b)! - on.get(a)! || a - b)) { if (some.size >= WEIGHED) break; some.add(p); } pairs = [...some]; }
  for (;;) {
    let best = -1, top = -Infinity;
    for (const p of pairs) {
      const { n: [nx, ny, nz], d } = planes(p), ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), flat = ax + ay + az === 1; let f = 0, k = 0, cut = 0;
      for (const s of list) {
        if (s.pair === p) continue;
        const q = nx * s.x + ny * s.y + nz * s.z - d, e = ax * s.ex + ay * s.ey + az * s.ez;
        if (q >= e - TOUCH) f++; else if (q <= TOUCH - e) k++; else if (flat) cut++;
        else { let lo = Infinity, hi = -Infinity; for (const v of s.poly) { const t = nx * v[0] + ny * v[1] + nz * v[2] - d; if (t < lo) lo = t; if (t > hi) hi = t; } if (lo >= -TOUCH) f++; else if (hi <= TOUCH) k++; else cut++; }
      }
      const score = 5 * on.get(p)! - 8 * cut - 0.2 * Math.abs(f - k) + (flat ? 5 : 0);
      if (score > top) { top = score; best = p; }
    }
    if (best >= 0 && crosses(r, planes(best), THIN)) return best;
    // It only runs along a wall, so it cuts nothing.
    if (best >= 0) { on.delete(best); dead.add(best); pairs = pairs.filter((p) => p !== best); }
    if (!pairs.length) { pairs = [...on.keys()]; if (!pairs.length) { if (!rank) return -1; rank--; for (const s of list) if (s.rank === rank) on.set(s.pair, (on.get(s.pair) ?? 0) + 1); pairs = [...on.keys()]; if (!pairs.length && !rank) return -1; } }
  }
}
/** Notes which parts of the tree have anything open in them. */
export const mark = (r: Room): boolean => { if (!r.kids) return r.open = !r.shut; const a = mark(r.kids[0]), b = mark(r.kids[1]); return r.open = a || b; };
/** Finds the openings between rooms that are not shut. `rim` also makes those to the outside. */
export function join(g: Grown, rim: boolean) {
  mark(g.root);
  const sift = (poly: Vec3[], r: Room, put: (p: Vec3[], r: Room) => void) => {
    while (r.kids) { if (!r.open) return; const [f, b] = halves(poly, r.plane!, OPEN); if (f && b) { sift(f, r.kids[0], put); poly = b; r = r.kids[1]; } else if (f) r = r.kids[0]; else if (b) r = r.kids[1]; else return; }
    if (r.open) put(poly, r);
  };
  const link = (poly: Vec3[], plane: Plane, front: Room, back: Room) => { const p: Gate = { poly, plane, front, back }; front.gates.push(p); back.gates.push(p); };
  if (rim) for (const w of g.outside.walls) sift(w.poly, g.root, (p, r) => link(p, w.plane, g.outside, r));
  const todo = [g.root];
  for (let r = todo.pop(); r; r = todo.pop()) { if (!r.kids) continue; const [f, b] = r.kids, plane = r.plane!; if (r.cap && f.open && b.open) sift(r.cap, f, (p, front) => sift(p, b, (q, back) => link(q, plane, front, back))); todo.push(b, f); }
}
export const roomAt = (r: Room, p: Vec3): Room => { while (r.kids) { const { n, d } = r.plane!; r = r.kids[n[0] * p[0] + n[1] * p[1] + n[2] * p[2] >= d ? 0 : 1]; } return r; };
export function volume(r: Room) {
  let s = 0; const [mx, my, mz] = r.mid;
  for (const { poly, plane: { n, d } } of r.walls) { const h = d - n[0] * mx - n[1] * my - n[2] * mz, a = poly[0]; let x = 0, y = 0, z = 0; for (let i = 2; i < poly.length; i++) { const b = poly[i - 1], c = poly[i], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; x += uy * vz - uz * vy; y += uz * vx - ux * vz; z += ux * vy - uy * vx; } s += h * Math.sqrt(x * x + y * y + z * z) / 6; }
  return s;
}
