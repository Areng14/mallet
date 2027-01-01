import { applyPoint, type Box, compose, dist, dot, IDENT, type Mat, type Vec3, vecStr } from './math';
import type { KV } from './kv';
import type { Side, Solid } from './model';
import { buildShape, type Shape, type ShapeOpts } from './shapes';
import { geoOf, hollow, transformSolid } from './solid';

// Brushes made with the Brush tool remember how they were made, so their sides, walls or steps can be changed later.
// Each brush carries it, with everything that happened to it since. Once a brush was cut or its corners were moved, it no longer matches and is left alone.

export type Kind = Shape | 'room';
/** Everything needed to make a shape again. */
export interface Made { kind: Kind; box: Box; o: ShapeOpts; ax: number; dir: number }
const KEY = 'mallet_shape', EDITS: Partial<Record<Kind, (keyof ShapeOpts)[]>> = { cylinder: ['sides'], spike: ['sides'], sphere: ['sides'], arch: ['sides', 'wall', 'arc', 'from', 'rise'], torus: ['sides', 'wall', 'arc', 'from'], stairs: ['steps', 'facing'], wedge: ['facing'], room: ['wall'] };
/** What can be changed on a shape. */
export const editsOf = (k: Kind) => EDITS[k] ?? [];

const short = (n: number) => Math.round(n * 1e6) / 1e6, turns = (m: Mat) => m.map(short).join(' ');
const write = (id: string, m: Made, at: Mat): KV => { const { sides, wall, arc, steps, facing, from = 0, rise = 0, whole } = m.o; return { key: KEY, value: [id, m.kind, vecStr(m.box.min), vecStr(m.box.max), [sides, wall, arc, steps, facing, from, rise, +!!whole].join(' '), `${m.ax} ${m.dir}`, turns(at)].join(',') }; };
interface Note { id: string; made: Made; at: Mat; look: string }
function read(s: Solid): Note | null {
  const v = s.ed.extra.find((e) => e.key === KEY)?.value; if (!v) return null; const p = v.split(','), n = (i: number) => (p[i] ?? '').split(' ').map(Number), [sides, wall, arc, steps, facing, from, rise, whole] = n(4), [ax, dir] = n(5), at = n(6) as unknown as Mat;
  if (p.length !== 7 || !EDITS[p[1] as Kind] || n(6).length !== 12 || [2, 3].some((i) => n(i).length !== 3) || [2, 3, 4, 5, 6].some((i) => n(i).some((x) => !Number.isFinite(x)))) return null;
  return { id: p[0], look: v, at, made: { kind: p[1] as Kind, box: { min: n(2) as Vec3, max: n(3) as Vec3 }, o: { sides, wall, arc, steps, facing, from, rise, whole: !!whole }, ax, dir } };
}
/** Keeps up with a brush that is moved, turned or resized. */
export function follow(ed: Solid['ed'], m: Mat): Solid['ed'] {
  const i = ed.extra.findIndex((e) => e.key === KEY); if (i < 0) return ed; const e = ed.extra[i], cut = e.value!.lastIndexOf(','), was = e.value!.slice(cut + 1).split(' ').map(Number);
  if (was.length !== 12) return ed; const extra = [...ed.extra]; extra[i] = { ...e, value: e.value!.slice(0, cut + 1) + turns(compose(m, was as unknown as Mat)) }; return { ...ed, extra };
}
export function buildMade(m: Made, material: string): Solid[] {
  if (m.kind !== 'room') return buildShape(m.kind, m.box, m.o, material, m.ax, m.dir);
  const l = buildShape('box', m.box, m.o, material); return l.length ? hollow(l[0], m.o.wall) ?? [] : [];
}
let count = 0;
/** Writes down how these brushes were made. */
export function remember(l: Solid[], made: Made): Solid[] { if (!EDITS[made.kind]) return l; const kv = write((Date.now().toString(36) + (count++).toString(36)), made, IDENT); return l.map((s) => ({ ...s, ed: { ...s.ed, extra: [...s.ed.extra.filter((e) => e.key !== KEY), kv] } })); }

/** A shape in the map that still is what it was made as. */
export interface Live extends Note { solids: Solid[] }
const placed = (n: Note, l: Solid[]) => (turns(n.at) === turns(IDENT) ? l : l.map((s) => transformSolid(s, n.at, { lock: true, scaleLock: true })));
const like = (a: Solid, b: Solid) => { const p = geoOf(a), q = geoOf(b); if (!p.valid || !q.valid || a.sides.length !== b.sides.length || a.sides.some((s) => s.disp)) return false; const x = p.faces.flat(), y = q.faces.flat(); return x.length === y.length && x.every((v) => y.some((w) => dist(v, w) < 0.35)); };
/** The shape that these brushes make up together, if they are one and nothing changed them by hand. */
export function shapeOf(l: Solid[]): Live | null {
  if (!l.length || l.length > 400) return null; const n = read(l[0]); if (!n || l.some((s) => s.parent !== l[0].parent || s.ed.group !== l[0].ed.group || s.ed.extra.find((e) => e.key === KEY)?.value !== n.look)) return null;
  const want = placed(n, buildMade(n.made, '')); if (want.length !== l.length) return null;
  const left = [...l], solids: Solid[] = []; for (const w of want) { const i = left.findIndex((s) => like(s, w)); if (i < 0) return null; solids.push(left.splice(i, 1)[0]); } return { ...n, solids };
}
/** How much the shape was stretched since it was made, so sizes can be shown as they are now: around the shape, and along it. */
export function stretchOf(l: Live): { round: number; along: number } {
  const c = [0, 1, 2].map((i) => Math.hypot(l.at[i], l.at[i + 4], l.at[i + 8])), ax = ['arch', 'torus', 'cylinder', 'spike', 'sphere'].includes(l.made.kind) ? l.made.ax : 2, a = c[(ax + 1) % 3], b = c[(ax + 2) % 3]; return { round: Math.abs(a - b) < 1e-4 * a ? a : 1, along: c[ax] };
}
/** A room made bigger or smaller, with walls that stay as thick as they are. Null when it is something else, turned, or too small for its walls. */
export function resizeRoom(l: Live, m: Mat): Solid[] | null {
  const at = compose(m, l.at); if (l.made.kind !== 'room' || [1, 2, 4, 6, 8, 9].some((i) => Math.abs(at[i]) > 1e-9)) return null;
  const a = applyPoint(at, l.made.box.min), b = applyPoint(at, l.made.box.max), box: Box = { min: a.map((v, i) => short(Math.min(v, b[i]))) as Vec3, max: a.map((v, i) => short(Math.max(v, b[i]))) as Vec3 };
  if (box.min.some((v, i) => box.max[i] - v <= l.made.o.wall * 2)) return null; const r = reshape({ ...l, at: IDENT, made: { ...l.made, box } }, {}); return r && !r.add.length && !r.drop.length ? r.set : null;
}
/** The same shape with other settings. Brushes keep their numbers and textures as far as they go. Null when it cannot be made. */
export function reshape(l: Live, o: Partial<ShapeOpts>): { set: Solid[]; add: Solid[]; drop: Solid[] } | null {
  const made: Made = { ...l.made, o: { ...l.made.o, ...o } }, now = placed(l, buildMade(made, l.solids[0].sides[0].material)), old = l.solids; if (!now.length) return null;
  const kv = write(l.id, made, l.at), out = now.map((s, i): Solid => {
    const from = old[Math.min(old.length - 1, Math.floor(i * old.length / now.length))], keep = i < old.length ? old[i] : null, g = geoOf(s), f = geoOf(from), used = new Set<number>();
    const sides = s.sides.map((x, k): Side => {
      let best = 0, d = -2; f.planes.forEach((p, j) => { const c = dot(p.n, g.planes[k].n); if (c > d + 1e-6) { d = c; best = j; } }); const w = from.sides[best];
      const id = keep === from && !used.has(best) ? (used.add(best), w.id) : 0, look = { ...x, id, material: w.material, lightmap: w.lightmap, smoothing: w.smoothing };
      return d > 0.9999 ? { ...look, u: w.u, v: w.v, rotation: w.rotation } : { ...look, u: { ...x.u, scale: w.u.scale }, v: { ...x.v, scale: w.v.scale } };
    });
    const ed = { ...from.ed, extra: [...from.ed.extra.filter((e) => e.key !== KEY), kv] }; return { ...s, uid: keep?.uid ?? 0, id: keep?.id ?? 0, parent: from.parent, sides, ed };
  });
  return { set: out.filter((s) => s.uid), add: out.filter((s) => !s.uid), drop: old.slice(now.length) };
}
