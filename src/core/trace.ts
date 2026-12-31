import { Rays, type Tree } from './flood';
import type { Vec3 } from './math';

/** Which places are seen from a list of others, and what hides the rest. Several threads can share one job: each takes the next look until none are left. */

/** How wide a place is at most, the rays from each eye, and how many rows of brushes that hide a place are kept. */
export const CUBE = 128, RAYS = 160, WALLS = 8;
/** A ray that crosses less than this of a cell passes it by. */
export const SHORT = 0.05;
/** The turn of each ray around the one before it. */
const GOLD = Math.PI * (3 - Math.sqrt(5));

/** All that a trace needs, in plain arrays, so that threads can look at the same ones. Cells and brushes are numbers here. */
export interface Scene {
  tree: Tree; far: number;
  /** Of each cell: rays end in it, the inside of the map is there, a brush that stays is in it, and the one place it lies in or -1. */
  solid: Uint8Array; seen: Uint8Array; ends: Uint8Array; one: Int32Array;
  /** The brushes in each cell: those of cell i are `brush` from `first[i]` to `first[i + 1]`. */
  first: Int32Array; brush: Int32Array;
  /** Of cells in several places: where theirs start in `places`, the first cube, and how many cubes each way. Places nobody has been to yet are -1. */
  table: Int32Array; places: Int32Array;
  /** Places from this number on get their number here, in no fixed order. */
  known: number;
  /** Looks: the place each is from, and its eyes. Eyes: position and turn, and what they look at besides. */
  from: Int32Array; eyes: Int32Array; eye: Float64Array; aims: Int32Array; aim: Float64Array;
  /** The next look to take, and the next new place. */
  next: Int32Array;
}
/**
 * One thread's part. For each look in `out`: its number and how many eyes it has, then as lists with their length in front: what each eye
 * sees; what only all eyes together see; hidden places, each with the number of rows that hide it and those rows; new places in the order
 * this thread came to them; and places whose point is next in `points`. The brushes of row i are `list` from `rows[i]` to `rows[i + 1]`.
 */
export interface Traced { out: Int32Array; points: Float64Array; rows: Int32Array; list: Int32Array; /** A ray left the cubes its cell reaches into, so none of this counts. */ odd: boolean }

class Ints {
  n = 0; a = new Int32Array(1 << 14);
  push(x: number) { if (this.n === this.a.length) { const a = new Int32Array(this.n * 2); a.set(this.a); this.a = a; } this.a[this.n++] = x; }
  /** Leaves room for the length of a list. */
  open() { this.push(0); return this.n; }
  close(at: number) { this.a[at - 1] = this.n - at; }
}
/** Remembers in which round each number came by last. */
class Stamps {
  private a = new Int32Array(1 << 12);
  /** Whether this is the first time in this round. */
  put(i: number, round: number) {
    if (i >= this.a.length) { const a = new Int32Array(Math.max(this.a.length * 2, i + 1)); a.set(this.a); this.a = a; }
    if (this.a[i] === round) return false;
    this.a[i] = round; return true;
  }
  has(i: number, round: number) { return this.a[i] === round; }
}

/** Takes looks until none are left. `other` finds places where the table cannot; without it such a job is given up. */
export function trace(s: Scene, other?: (cell: number, x: number, y: number, z: number) => number): Traced {
  const { solid, seen, ends, one, first, brush, table, places, known, eye, aim, far } = s;
  const rays = new Rays(s.tree, solid), out = new Ints(), points: number[] = [], touched = new Stamps(), pointed = new Stamps(), inLook = new Stamps(), inEye = new Stamps();
  let odd = false, look = 0, round = 0; const fresh: number[] = [], firsts: number[] = [];
  const place = (i: number, x: number, y: number, z: number) => {
    if (other) return other(i, x, y, z);
    const q = i * 5, w = table[q + 4], a = Math.floor(x / CUBE) - table[q + 1], b = Math.floor(y / CUBE) - table[q + 2], e = Math.floor(z / CUBE) - table[q + 3], wx = w & 1023, wy = w >> 10 & 1023;
    if (a < 0 || b < 0 || e < 0 || a >= wx || b >= wy || e >= w >> 20) { odd = true; return 0; }
    const k = table[q] + (e * wy + b) * wx + a; let r = places[k];
    if (r < 0) { const id = Atomics.add(s.next, 1, 1), was = Atomics.compareExchange(places, k, -1, id); r = was < 0 ? id : was; }
    if (r >= known && touched.put(r - known, 1)) fresh.push(r);
    return r;
  };
  // Rays meet the same rows of brushes over and over. Each row is kept once.
  interface Row { id: number; list: number[]; next: Map<number, Row> }
  const none: Row = { id: 0, list: [], next: new Map() }, rows = [none];
  // The hidden places of the look that goes on: which, a point in each, and up to WALLS rows that hide it. `slot` says where each is, plus how many the looks before it had.
  let slot = new Int32Array(1 << 12).fill(-1), base = 0, many = 0, dark = new Int32Array(1 << 12), point = new Float64Array(3 << 12), walls = new Int32Array(WALLS << 12), count = new Uint8Array(1 << 12);
  const widen = () => { const n = dark.length * 2, a = new Int32Array(n), b = new Float64Array(n * 3), c = new Int32Array(n * WALLS), e = new Uint8Array(n); a.set(dark); b.set(point); c.set(walls); e.set(count); dark = a; point = b; walls = c; count = e; };
  /** Whether one of the rows that hide a place is part of this one. */
  const within = (k: number, wall: number[]) => { for (let i = k * WALLS, e = i + count[k]; i < e; i++) if (rows[walls[i]].list.every((b) => wall.includes(b))) return true; return false; };
  // A row that comes to a place once more in the same look changes nothing. The last ones are remembered, by a mix of both numbers.
  const RECENT = 1 << 16, hadRow = new Int32Array(RECENT), hadPlace = new Int32Array(RECENT).fill(-1);
  const sees = (r: number) => { if (inEye.put(r, round)) { out.push(r); inLook.put(r, look + 1); } };
  const shoot = (o: Vec3, d: Vec3) => {
    let row = none, last = -1;
    rays.start(o, d, far);
    for (let i = rays.next(SHORT, false); i >= 0; i = rays.next(SHORT, false)) {
      if (solid[i]) {
        if (ends[i]) return;
        for (let j = first[i]; j < first[i + 1]; j++) { const b = brush[j]; if (!row.list.includes(b)) { const next = row.next.get(b); if (next) row = next; else { const more: Row = { id: rows.length, list: [...row.list, b], next: new Map() }; row.next.set(b, more); rows.push(more); row = more; } } }
        if (row.list.length > 12) return;
        continue;
      }
      if (!seen[i]) return;
      const whole = one[i], wall = row.list, t1 = rays.t1;
      for (let t = rays.t0 + 0.02; t < t1; t += CUBE / 2) {
        const r = whole >= 0 ? whole : place(i, o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t);
        if (!wall.length) { if (r !== last) { sees(last = r); if (pointed.put(r, 1)) { firsts.push(r); points.push(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t); } } } else {
          const h = (Math.imul(row.id, 0x9e3779b1) ^ Math.imul(r, 0x85ebca6b)) >>> 16;
          if (hadRow[h] === row.id && hadPlace[h] === r) { if (whole >= 0) break; continue; }
          hadRow[h] = row.id; hadPlace[h] = r;
          if (r >= slot.length) { const more = new Int32Array(Math.max(slot.length * 2, r + 1)).fill(-1); more.set(slot); slot = more; }
          let k = slot[r] - base;
          if (k < 0) { if (many === dark.length) widen(); k = many++; slot[r] = base + k; dark[k] = r; for (let a = 0; a < 3; a++) point[k * 3 + a] = o[a] + d[a] * t; walls[k * WALLS] = row.id; count[k] = 1; } else if (count[k] < WALLS && !within(k, wall)) walls[k * WALLS + count[k]++] = row.id;
        }
        if (whole >= 0) break;
      }
    }
  };
  const list = (l: number[]) => { out.push(l.length); for (const x of l) out.push(x); l.length = 0; }, v: Vec3 = [0, 0, 0];
  while (!odd && (look = Atomics.add(s.next, 0, 1)) < s.from.length) {
    const e0 = s.eyes[look], e1 = s.eyes[look + 1], eyes = Array.from({ length: e1 - e0 }, (_, i): Vec3 => [eye[(e0 + i) * 4], eye[(e0 + i) * 4 + 1], eye[(e0 + i) * 4 + 2]]);
    out.push(look); out.push(eyes.length);
    eyes.forEach((o, i) => {
      const e = e0 + i, turn = eye[e * 4 + 3], at = out.open(); round++; sees(s.from[look]);
      for (let j = 0; j < RAYS; j++) {
        const h = 1 - 2 * (j + turn) / RAYS, w = Math.sqrt(Math.max(0, 1 - h * h)), a = GOLD * j + turn * 6.283;
        shoot(o, [Math.cos(a) * w, Math.sin(a) * w, h]);
      }
      for (let k = s.aims[e]; k < s.aims[e + 1]; k++) { const n = Math.hypot(aim[k * 3], aim[k * 3 + 1], aim[k * 3 + 2]); if (n > 1) shoot(o, [aim[k * 3] / n, aim[k * 3 + 1] / n, aim[k * 3 + 2] / n]); }
      out.close(at);
    });
    // A single ray can miss what a neighbour sees, so ask each eye about every hidden point. What stays hidden is kept as the place, how many rows, and the rows.
    const hides: number[] = [], also = out.open();
    for (let k = 0; k < many; k++) {
      if (inLook.has(dark[k], look + 1)) continue;
      if (eyes.some((o) => { for (let a = 0; a < 3; a++) v[a] = point[k * 3 + a] - o[a]; const n = Math.hypot(v[0], v[1], v[2]); return n < 1 || rays.free(o, [v[0] / n, v[1] / n, v[2] / n], n, SHORT) >= n - 0.1; })) { out.push(dark[k]); continue; }
      hides.push(k);
    }
    out.close(also);
    const at = out.open();
    for (const k of hides) { out.push(dark[k]); out.push(count[k]); for (let w = 0; w < count[k]; w++) out.push(walls[k * WALLS + w]); }
    out.close(at); list(fresh); list(firsts);
    base += many; many = 0; hadPlace.fill(-1);
  }
  const starts = new Int32Array(rows.length + 1); rows.forEach((r, i) => { starts[i + 1] = starts[i] + r.list.length; });
  return { out: out.a.slice(0, out.n), points: Float64Array.from(points), rows: starts, list: Int32Array.from(rows.flatMap((r) => r.list)), odd };
}
