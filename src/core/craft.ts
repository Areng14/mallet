import { carveAll, relink, track } from './carve';
import type { Tx } from './doc';
import { add, type Box, boxCenter, boxCorners, boxSize, cross, dot, mul, norm, sub, type Vec3 } from './math';
import type { Solid } from './model';
import { clipSolid, cutBehind, geoOf, hullSolid, newSide, planeOf } from './solid';

export type Edges = 'all' | 'upright' | 'top' | 'picked';
const NODRAW = /^tools[\\/]toolsnodraw$/i, near = (l: Vec3[], v: Vec3) => l.some((q) => Math.abs(q[0] - v[0]) + Math.abs(q[1] - v[1]) + Math.abs(q[2] - v[2]) < 0.1);

/** Cuts the sharp edges off a brush. More steps make them round. Null when nothing could be cut. */
export function bevel(s: Solid, size: number, steps: number, which: Edges, picked: Vec3[] = []): Solid | null {
  const g = geoOf(s), top = g.box.max[2]; let r: Solid = s, cuts = 0;
  for (const [a, b] of g.edges) {
    const p = g.verts[a], q = g.verts[b], along = norm(sub(q, p));
    if (which === 'upright' && Math.abs(along[2]) < 0.999) continue;
    if (which === 'top' && (Math.abs(p[2] - top) > 0.1 || Math.abs(q[2] - top) > 0.1)) continue;
    if (which === 'picked' && !(near(picked, p) && near(picked, q))) continue;
    const on = g.faceVerts.flatMap((f, i) => (f.includes(a) && f.includes(b) ? [i] : [])); if (on.length !== 2) continue;
    const [n1, n2] = on.map((i) => g.planes[i].n), turn = Math.acos(Math.max(-1, Math.min(1, dot(n1, n2)))); if (turn < 0.02) continue;
    // The rounding touches both faces `size` away from the edge.
    const round = size / Math.tan(turn / 2), out = norm(add(n1, n2)), c = sub(p, mul(out, round / Math.cos(turn / 2)));
    const side = [on[0], on[1]].map((i) => s.sides[i]).sort((x, y) => Number(NODRAW.test(x.material)) - Number(NODRAW.test(y.material)))[0];
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps, n = norm(add(mul(n1, Math.sin((1 - t) * turn)), mul(n2, Math.sin(t * turn)))), at = add(c, mul(n, round * Math.cos(turn / 2 / steps))), v = cross(n, along);
      const x = newSide([at, add(at, mul(along, 64)), add(at, mul(v, 64))], side.material, side.u.scale); if (dot(planeOf(x.plane).n, n) < 0) x.plane = [x.plane[2], x.plane[1], x.plane[0]];
      const cut = cutBehind(r, { ...x, lightmap: side.lightmap }); if (!cut) return null; if (cut.sides.length > 120) return null; r = cut; cuts++;
    }
  }
  return cuts ? r : null;
}

/** A new brush that grows out of a face. It keeps the face's texture on the end. */
export function growFrom(s: Solid, i: number, by: number): Solid | null {
  const g = geoOf(s), f = g.faces[i], n = g.planes[i]?.n, look = s.sides[i]; if (!f || f.length < 3 || Math.abs(by) < 0.5) return null;
  const r = hullSolid([...f, ...f.map((p) => add(p, mul(n, by)))], undefined, look.material); if (!r) return null; const end = mul(n, Math.sign(by));
  return { ...r, parent: s.parent, ed: { ...r.ed, color: s.ed.color, visgroups: s.ed.visgroups }, sides: r.sides.map((x) => { const m = planeOf(x.plane).n; return dot(m, end) > 0.999 ? { ...x, u: look.u, v: look.v, rotation: look.rotation, lightmap: look.lightmap } : { ...x, lightmap: look.lightmap }; }) };
}

/** Cuts brushes into a grid of pieces that starts at `from`. A size of 0 leaves that direction whole. */
export function tile(t: Tx, list: Solid[], size: Vec3, from: Vec3, most = 4000): { pieces: number; sel: number[] } | null {
  const all = list.map((s) => {
    let parts: Solid[] = [s]; const b = geoOf(s).box;
    for (const a of [0, 1, 2]) if (size[a] > 0) {
      const e1: Vec3 = [0, 0, 0], e2: Vec3 = [0, 0, 0]; e1[(a + 1) % 3] = 64; e2[(a + 2) % 3] = 64;
      for (let k = Math.floor((b.min[a] - from[a]) / size[a]) + 1; from[a] + k * size[a] < b.max[a] - 0.05; k++) {
        const at: Vec3 = [0, 0, 0]; at[a] = from[a] + k * size[a]; if (at[a] < b.min[a] + 0.05) continue;
        parts = parts.flatMap((p) => { const l = clipSolid(p, [at, add(at, e1), add(at, e2)], NODRAW.test(p.sides[0].material) ? p.sides.find((x) => !NODRAW.test(x.material))?.material : undefined); return l.filter((x): x is Solid => !!x); }); if (parts.length > most) return null;
      }
    }
    return { s, parts };
  });
  if (all.some((x) => !x)) return null; const did = (all as { s: Solid; parts: Solid[] }[]).filter((x) => x.parts.length > 1), pieces = did.reduce((n, x) => n + x.parts.length, 0); if (pieces > most) return null;
  const ids = new Map<number, number[]>(), sel = list.map((s) => s.uid);
  for (const { s, parts } of did) { const a = t.fill({ ...parts[0], uid: s.uid, id: s.id }); t.set(a); const rest = parts.slice(1).map((x) => { const now = t.add({ ...x, kind: 'solid' }); sel.push(now.uid); return { was: x, now }; }); track(ids, s, a, rest); }
  relink(t, ids); return { pieces, sel };
}

const boxSolid = (b: Box) => hullSolid(boxCorners(b))!;
/** Cuts an opening of this size right through every wall it is in. Returns how many brushes were cut. */
export function cutHole(t: Tx, walls: Iterable<Solid>, hole: Box): { cut: number; whole: number } {
  const r = { cut: 0, whole: 0 };
  for (const s of walls) {
    const b = geoOf(s).box, deep = [0, 1, 2].every((i) => Math.min(b.max[i], hole.max[i]) - Math.max(b.min[i], hole.min[i]) > 1); if (!deep) continue;
    // Through the wall, so along the way it is thinnest.
    const z = boxSize(b), a = z.indexOf(Math.min(...z)), h: Box = { min: [...hole.min], max: [...hole.max] }; h.min[a] = Math.min(h.min[a], b.min[a] - 1); h.max[a] = Math.max(h.max[a], b.max[a] + 1);
    const n = carveAll(t, [s], [boxSolid(h)]); r.cut += n.brushes + n.gone; r.whole += n.no + n.terrain;
  }
  return r;
}
/** Sits a box on whole steps, so an opening made from a model comes out clean. */
export const evenBox = (b: Box, g: number): Box => { const c = boxCenter(b), one = (i: number, f: 'min' | 'max') => Math.round(b[f][i] / g) * g + 0; const r: Box = { min: [0, 1, 2].map((i) => one(i, 'min')) as Vec3, max: [0, 1, 2].map((i) => one(i, 'max')) as Vec3 }; for (const i of [0, 1, 2]) if (r.max[i] <= r.min[i]) { r.min[i] = Math.floor(c[i] / g) * g; r.max[i] = r.min[i] + g; } return r; };
