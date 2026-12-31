import { lengthOf, lineOf } from './along';
import { add, cross, dist, dot, lerp, mul, norm, sub, type Vec3 } from './math';
import type { Side, Solid } from './model';
import { clipSolid, fixAxes, geoOf, hullSolid, planeOf, uvAt } from './solid';

export interface Bend { /** How many pieces the curve is made of, or 0 to follow how much it turns. */ pieces: number; /** Repeats the thing in its own length instead of stretching it. */ repeat: boolean; /** Keeps it standing straight up where the curve climbs. */ upright: boolean }
/** One cut across the curve: where it is, and which way right and up go there. */
interface Section { s: number; at: Vec3; right: Vec3; up: Vec3 }
const Z: Vec3 = [0, 0, 1], NODRAW = 'TOOLS/TOOLSNODRAW', MOST = 96;

/** A round arc through three points. Null when they are in line. */
export function arcOf(a: Vec3, b: Vec3, c: Vec3): Vec3[] | null {
  const u = sub(b, a), v = sub(c, a), n = cross(u, v), nn = dot(n, n), size = dist(a, b) + dist(b, c); if (nn < (size * size * 1e-4) ** 2) return null;
  const to = mul(add(mul(cross(n, u), dot(v, v)), mul(cross(v, n), dot(u, u))), 1 / (2 * nn)), o = add(a, to), r = Math.hypot(...to), x = norm(sub(a, o)), y = norm(cross(n, x)), at = (p: Vec3) => { const q = sub(p, o), t = Math.atan2(dot(q, y), dot(q, x)); return t < -1e-6 ? t + Math.PI * 2 : t; };
  const end = at(c), k = Math.max(8, Math.ceil(end / (Math.PI / 90))); return Array.from({ length: k + 1 }, (_, i) => { if (!i) return a; if (i === k) return c; const t = end * i / k; return add(o, add(mul(x, Math.cos(t) * r), mul(y, Math.sin(t) * r))); });
}
/** The line a thing is bent along: straight through two points, round through three, flowing through more. */
export const curveOf = (p: Vec3[]): Vec3[] => (p.length === 3 ? arcOf(p[0], p[1], p[2]) : null) ?? lineOf(p, p.length > 3);

function sections(l: Vec3[], o: Bend, marks: number[], tall: boolean): Section[] {
  const total = lengthOf(l), s = [0], turn = [0], dir = l.slice(1).map((p, i) => norm(sub(p, l[i])));
  for (let i = 1; i < l.length; i++) { s.push(s[i - 1] + dist(l[i], l[i - 1])); turn.push(turn[i - 1] + (i < dir.length ? Math.acos(Math.max(-1, Math.min(1, dot(dir[i - 1], dir[i])))) : 0)); }
  const all = turn.at(-1)!, n = Math.min(MOST, o.pieces || Math.max(1, Math.ceil(all / (Math.PI / 16) - 0.05))), pace = s.map((x, i) => (all > 0.01 ? turn[i] / all : 0) + 0.05 * x / total), end = pace.at(-1)!;
  // Pieces go where the line turns, so straight parts stay whole.
  const cuts = [0, total, ...marks]; for (let k = 1; k < n; k++) { const want = end * k / n, i = Math.max(1, pace.findIndex((x) => x >= want)), t = (want - pace[i - 1]) / Math.max(1e-9, pace[i] - pace[i - 1]); cuts.push(s[i - 1] + (s[i] - s[i - 1]) * t); }
  const list = cuts.sort((a, b) => a - b).filter((x, i, m) => !i || x - m[i - 1] > 0.5), last = list.length - 1; if (total - list[last] > 0.01) list[last] = total;
  const spot = (x: number) => { const i = Math.min(l.length - 1, Math.max(1, s.findIndex((y) => y >= x - 1e-9))); return lerp(l[i - 1], l[i], Math.min(1, (x - s[i - 1]) / Math.max(1e-9, s[i] - s[i - 1]))); }, at = list.map(spot);
  const chord = at.slice(1).map((p, i) => norm(sub(p, at[i]))), flat = (v: Vec3): Vec3 => { const f: Vec3 = [v[0], v[1], 0]; return Math.hypot(...f) > 1e-4 ? norm(f) : [1, 0, 0]; }, lead = o.upright ? flat : norm;
  let side: Vec3 = tall || Math.abs(dir[0][2]) > 0.999 ? (Math.abs(dir[0][1]) > 0.999 ? [0, 0, dir[0][1]] : [0, -1, 0]) : norm(cross(dir[0], Z));
  return list.map((x, i) => {
    const a = i ? lead(chord[i - 1]) : lead(dir[0]), b = i < chord.length ? lead(chord[i]) : lead(dir.at(-1)!), ends = !i || i === chord.length, t = norm(ends ? (i ? b : a) : add(a, b)), wide = ends ? 1 : 1 / Math.max(0.3, dot(t, b));
    // The sideways direction is carried along the curve, so nothing flips over where it climbs or loops.
    side = o.upright ? norm(cross(t, Z)) : norm(sub(side, mul(t, dot(side, t)))); const up = o.upright ? Z : norm(cross(side, t));
    // Corners are widened, so walls keep their thickness on both sides of them.
    const bend = ends ? null : sub(b, a), out = bend && Math.hypot(...bend) > 1e-6 ? norm(bend) : null, grow = (v: Vec3) => (out ? add(v, mul(out, dot(v, out) * (wide - 1))) : v); return { s: x, at: at[i], right: grow(side), up: grow(up) };
  });
}

export interface Bent { /** The pieces of each brush, in the order the brushes were given. */ solids: Solid[][]; /** Where each point ends up, and which way its directions turn, once for every repeat. */ points: { at: Vec3; from: Vec3; x: Vec3; y: Vec3; z: Vec3 }[][]; /** The curve is too tight for how wide the thing is. */ tight: boolean }
/** Bends brushes along a line. `axis` is the way they are long, `start` and `long` are where that begins and how far it goes. */
export function bend(list: Solid[], points: Vec3[], line: Vec3[], axis: number, start: Vec3, long: number, o: Bend): Bent {
  const total = lengthOf(line), times = o.repeat ? Math.max(1, Math.min(64, Math.round(total / long))) : 1, k = total / (long * times), cuts = sections(line, axis === 2 ? { ...o, upright: false } : o, Array.from({ length: times - 1 }, (_, i) => total * (i + 1) / times), axis === 2), E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  // The thing's own directions: along, to the right of that, and up.
  const along = E[axis], right: Vec3 = axis === 2 ? [0, -1, 0] : norm(cross(along, Z)), up = norm(cross(right, along)); let tight = false;
  const own = (p: Vec3, copy: number): Vec3 => { const q = sub(p, start); return [(dot(q, along) + copy * long) * k, dot(q, right), dot(q, up)]; };
  const put = ([s, r, u]: Vec3, seg: number): Vec3 => { const a = cuts[seg], b = cuts[seg + 1], t = (s - a.s) / (b.s - a.s), on = (c: Section) => add(c.at, add(mul(c.right, r), mul(c.up, u))); return lerp(on(a), on(b), t); }, segOf = (s: number) => { let i = 0; while (i < cuts.length - 2 && s > cuts[i + 1].s) i++; return i; };
  const solids = list.map((src) => {
    const out: Solid[] = [], s = { ...src, sides: src.sides.map((x) => (x.disp ? { ...x, disp: undefined } : x)) };
    for (let copy = 0; copy < times; copy++) {
      let rest: Solid | null = s; const far = Math.max(...geoOf(s).verts.map((v) => own(v, copy)[0]));
      for (let i = segOf(Math.min(...geoOf(s).verts.map((v) => own(v, copy)[0])) + 0.01); rest && i < cuts.length - 1; i++) {
        let piece: Solid | null = rest; const edge = cuts[i + 1].s;
        if (i < cuts.length - 2 && far > edge + 0.02) { const p = add(start, mul(along, edge / k - copy * long)), [back, front]: [Solid | null, Solid | null] = clipSolid(rest, [p, add(p, mul(up, 64)), add(p, mul(right, 64))].map((q) => q) as [Vec3, Vec3, Vec3], NODRAW), low = (x: Solid | null) => (x ? Math.min(...geoOf(x).verts.map((v) => dot(v, along))) : Infinity); [piece, rest] = low(back) <= low(front) ? [back, front] : [front, back]; } else rest = null;
        if (!piece) continue; const made = shape(piece, i, copy); if (made) out.push(made); else tight = true;
      }
    }
    return out;
  });
  function shape(p: Solid, seg: number, copy: number): Solid | null {
    const g = geoOf(p), q = g.verts.map((v) => own(v, copy)), to = q.map((v) => put(v, seg)), dir = norm(sub(cuts[seg + 1].at, cuts[seg].at));
    // Going back anywhere means the inside of the curve folds over itself.
    if (q.some(([, r, u]) => dot(sub(put([cuts[seg + 1].s, r, u], seg), put([cuts[seg].s, r, u], seg)), dir) < 0.02)) return null;
    const h = hullSolid(to, p); if (!h) return null;
    // Faces that run on from piece to piece share a smooth group, so light flows across them.
    return { ...h, sides: h.sides.map((x) => {
      const pl = planeOf(x.plane), on = to.flatMap((v, i) => (Math.abs(dot(pl.n, v) - pl.d) < 0.06 ? [i] : [])); let best = 0, most = -1; g.faceVerts.forEach((f, i) => { const n = f.filter((v) => on.includes(v)).length; if (n > most) { most = n; best = i; } });
      const look = p.sides[best], ring = on.filter((i) => g.faceVerts[best].includes(i)); return { ...x, material: look.material, lightmap: look.lightmap, smoothing: look.smoothing || (cuts.length > 2 && look.material !== NODRAW ? 1 << (best % 24) : 0), ...skin(look, ring.map((i) => add(start, add(mul(along, o.repeat ? dot(sub(g.verts[i], start), along) : q[i][0]), add(mul(right, q[i][1]), mul(up, q[i][2]))))), ring.map((i) => to[i]), pl.n) ?? fixAxes(x) };
    }) };
  }
  return { solids, tight, points: points.map((p) => Array.from({ length: times }, (_, copy) => { const q = own(p, copy), i = segOf(q[0]), a = put(q, i), e = 1; const x = norm(sub(put([q[0] + e, q[1], q[2]], i), a)), c = cuts[i], d = cuts[i + 1], t = (q[0] - c.s) / (d.s - c.s), u = norm(lerp(c.up, d.up, t)), r = norm(cross(x, u)), z = norm(cross(r, x)), back = (v: Vec3): Vec3 => add(mul(x, dot(v, along)), add(mul(r, dot(v, right)), mul(z, dot(v, up)))); return { at: a, from: p, x: back(E[0]), y: back(E[1]), z: back(E[2]) }; })) };
}
/** Lays a texture on a moved face so every corner keeps the spot of the picture it had. */
function skin(look: Side, was: Vec3[], now: Vec3[], n: Vec3): Pick<Side, 'u' | 'v'> | null {
  if (now.length < 3) return null; const c = mul(now.reduce(add, [0, 0, 0] as Vec3), 1 / now.length), e1 = norm(sub(now[0], c)), e2 = norm(cross(n, e1)), p = now.map((q) => [dot(sub(q, c), e1), dot(sub(q, c), e2)]), uv = was.map((q) => uvAt(look, q));
  const xx = p.reduce((m, q) => m + q[0] * q[0], 0), yy = p.reduce((m, q) => m + q[1] * q[1], 0), xy = p.reduce((m, q) => m + q[0] * q[1], 0), det = xx * yy - xy * xy; if (det < 1e-3) return null;
  const one = (k: 0 | 1) => { const mid = uv.reduce((m, q) => m + q[k], 0) / uv.length, a = p.reduce((m, q, i) => m + q[0] * (uv[i][k] - mid), 0), b = p.reduce((m, q, i) => m + q[1] * (uv[i][k] - mid), 0), g = add(mul(e1, (a * yy - b * xy) / det), mul(e2, (b * xx - a * xy) / det)), l = Math.hypot(...g); if (l < 1e-4) return null; const r = (x: number, t: number) => Math.round(x * t) / t + 0, axis = mul(g, 1 / l).map((x) => r(x, 1e6)) as Vec3; return { axis, scale: r(1 / l, 1e6), shift: r(mid - dot(axis, c) * l, 1e4) }; };
  const u = one(0), v = one(1); return u && v && Math.hypot(...cross(u.axis, v.axis)) > 0.05 ? { u, v } : null;
}
