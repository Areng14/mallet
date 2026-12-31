import { describe, expect, it } from 'vitest';
import { relink, track } from '../src/core/carve';
import { dispPoints } from '../src/core/disp';
import { Doc, newEntity } from '../src/core/doc';
import type { Vec3 } from '../src/core/math';
import { type Entity, keyOf, type Solid } from '../src/core/model';
import { buildShape, type ShapeOpts } from '../src/core/shapes';
import { clipSolid, geoOf } from '../src/core/solid';
import { dab, ground, makeTerrain, repower, rim, roundCorner, withPoints } from '../src/core/terrain';

const O: ShapeOpts = { sides: 12, wall: 16, arc: 180, steps: 8, facing: 0 }, B = { min: [0, 0, 0] as Vec3, max: [256, 128, 64] as Vec3 };
const size = (l: ReturnType<typeof buildShape>) => { const v = l.flatMap((s) => geoOf(s).verts); return [0, 1, 2].map((i) => Math.round(Math.max(...v.map((p) => p[i])) - Math.min(...v.map((p) => p[i])))); };

describe('shapes along an axis', () => {
  it.each([0, 1, 2])('fills the box along axis %i', (ax) => {
    for (const s of ['cylinder', 'spike', 'sphere'] as const) expect(size(buildShape(s, B, O, 'X', ax)), s).toEqual([256, 128, 64]);
    // The flat ends of a cylinder face along the axis.
    const g = geoOf(buildShape('cylinder', B, O, 'X', ax)[0]);
    expect(g.planes.filter((p) => Math.abs(p.n[ax]) > 0.999).length).toBe(2);
  });
  it('points a cone the other way', () => { const g = geoOf(buildShape('spike', B, O, 'X', 0, -1)[0]); expect(g.verts.filter((v) => v[0] < 1).length).toBe(1); });
  it('climbs with an arch and starts where asked', () => {
    const l = buildShape('arch', { min: [0, 0, 0], max: [256, 256, 16] }, { ...O, from: 90, rise: 8 }, 'X'), hi = l.map((s) => geoOf(s).box.max[2]);
    expect(hi.map((h) => Math.round(h))).toEqual(l.map((_, i) => 16 + i * 8)); expect(geoOf(l[0]).box.max[0]).toBeLessThan(130);
  });
});

const face = () => { const s = makeTerrain(buildShape('box', { min: [0, 0, 0], max: [256, 256, 16] }, O, 'X')[0], geoOf(buildShape('box', { min: [0, 0, 0], max: [256, 256, 16] }, O, 'X')[0]).planes.findIndex((p) => p.n[2] > 0.9)), i = s.sides.findIndex((x) => x.disp), g = geoOf(s); return { s, i, poly: g.faces[i], n: g.planes[i].n, d: s.sides[i].disp! }; };
describe('terrain', () => {
  it('keeps its shape when the detail changes', () => {
    const { d, poly, n } = face(), hill = withPoints(d, poly, n, dispPoints(d, poly, n).map((p) => [p[0], p[1], 16 + p[0] / 4] as Vec3));
    for (const p of [2, 4]) { const r = repower(hill, poly, n, p), pts = dispPoints(r, poly, n); expect(pts.length).toBe((2 ** p + 1) ** 2); expect(r.alphas.length).toBe(pts.length); expect(r.tags.length).toBe(2 * 4 ** p); for (const q of pts) expect(q[2]).toBeCloseTo(16 + q[0] / 4, 1); }
    expect(repower(hill, poly, n, hill.power)).toBe(hill);
  });
  it('pulls along an axis with a hard edge', () => {
    const { s, i, poly, n } = face(), before = dispPoints(s.sides[i].disp!, poly, n), r = dab(s.sides[i], poly, n, { at: [128, 128, 16], radius: 70, strength: 8, mode: 'raise', level: [0, 0, 0], way: [1, 0, 0], hard: true }), after = dispPoints(r.disp!, poly, n);
    const moved = after.filter((p, k) => Math.abs(p[0] - before[k][0]) > 0.01); expect(moved.length).toBeGreaterThan(4);
    after.forEach((p, k) => { expect([0, 8]).toContain(Math.round(p[0] - before[k][0])); expect(p[2]).toBeCloseTo(before[k][2], 3); });
  });
  it('smooths a ridge that runs along the seam of two pieces', () => {
    const l = ground([0, 0, 0], [1024, 512, 0], 16, 'X', 0.25), up = l.map((s) => ({ ...s, sides: s.sides.map((x, k) => { if (!x.disp) return x; const g = geoOf(s); return { ...x, disp: withPoints(x.disp, g.faces[k], g.planes[k].n, dispPoints(x.disp, g.faces[k], g.planes[k].n).map((p) => [p[0], p[1], Math.abs(p[0] - 512) < 1 ? 80 : 16] as Vec3)) }; }) }));
    expect(l.length).toBe(2);
    const top = (seams?: ReturnType<typeof rim>) => { const s = up[0], k = s.sides.findIndex((x) => x.disp), g = geoOf(s), r = dab(s.sides[k], g.faces[k], g.planes[k].n, { at: [512, 256, 80], radius: 200, strength: 16, mode: 'smooth', level: [0, 0, 0], rim: seams }); return dispPoints(r.disp!, g.faces[k], g.planes[k].n).filter((p) => Math.abs(p[0] - 512) < 1 && Math.abs(p[1] - 256) < 1)[0][2]; };
    expect(top()).toBeCloseTo(80, 1); expect(top(rim(up))).toBeLessThan(60);
  });
});
it('keeps an overlay on both halves of a cut face', () => {
  const d = new Doc(); let uid = 0, ov = 0;
  d.edit('x', (t) => { const s = t.add(buildShape('box', { min: [0, 0, 0], max: [128, 16, 128] }, O, 'X')[0]); uid = s.uid; ov = t.add(newEntity([['classname', 'info_overlay'], ['sides', String(s.sides.find((_, i) => geoOf(s).planes[i].n[1] < -0.9)!.id)]])).uid; });
  const s = d.objects.get(uid) as Solid, [back, front] = clipSolid(s, [[64, 0, 0], [64, 16, 0], [64, 0, 64]]);
  d.edit('cut', (t) => { const a = t.fill(front!); t.set(a); const now = t.add({ ...back!, kind: 'solid' }), ids = new Map<number, number[]>(); track(ids, s, a, [{ was: back!, now }]); relink(t, ids); });
  const ids = keyOf(d.objects.get(ov) as Entity, 'sides')!.split(' ').map(Number); expect(ids.length).toBe(2);
  const all = [...d.objects.values()].flatMap((o) => (o.kind === 'solid' ? o.sides.map((x, i) => [x.id, geoOf(o).planes[i].n[1]] as const) : [])); for (const i of ids) expect(all.find((x) => x[0] === i)![1]).toBeLessThan(-0.9);
});

describe('rounding a corner', () => {
  const box = (min: Vec3, max: Vec3) => buildShape('box', { min, max }, O, 'X')[0], land = (s: Solid, n: Vec3) => makeTerrain(s, geoOf(s).planes.findIndex((p) => p.n.every((v, k) => Math.abs(v - n[k]) < 0.01)));
  const points = (l: Solid[]) => l.flatMap((s) => { const g = geoOf(s); return s.sides.flatMap((x, i) => (x.disp ? [dispPoints(x.disp, g.faces[i], g.planes[i].n)] : [])); });
  const floor = land({ ...box([0, 0, 0], [256, 256, 16]), uid: 1 }, [0, 0, 1]), wall = land({ ...box([256, 0, 16], [272, 256, 272]), uid: 2 }, [-1, 0, 0]), at: Vec3 = [250, 100, 16], up = floor.sides.findIndex((x) => x.disp);
  it('bends a floor and a wall into one round curve', () => {
    const r = roundCorner([floor, wall], 1, up, at, 128)!, [f, w] = points(r); expect(r.length).toBe(2);
    // The middle of the circle is 128 from both faces, and every bent point lies on it.
    for (const p of [...f, ...w]) if (p[0] > 129 && p[2] < 143) expect(Math.hypot(p[0] - 128, p[2] - 144)).toBeCloseTo(128, 1); else expect(Math.min(Math.abs(p[2] - 16), Math.abs(p[0] - 256))).toBeLessThan(0.6);
    expect([...f, ...w].filter((p) => p[0] > 129 && p[2] < 143).length).toBeGreaterThan(60);
    // Both still meet, and a second click does not bend it again.
    const lip = (l: Vec3[]) => l.filter((p) => Math.abs(p[0] - 128 - 144 + p[2]) < 0.1 && p[0] > 180).length; expect(lip(f)).toBe(lip(w)); expect(lip(f)).toBeGreaterThan(8);
    expect(roundCorner(r, 1, up, at, 128)).toBeNull();
  });
  it('rounds the outside of a block, and a wall that stands on a floor', () => {
    const b = { ...box([0, 0, 0], [256, 256, 256]), uid: 3 }, both = land(land(b, [0, 0, 1]), [1, 0, 0]), top = geoOf(both).planes.findIndex((p) => p.n[2] > 0.9);
    const two = both.sides.filter((x) => x.disp).length === 2 ? both : null, r = two && roundCorner([two], 3, top, [250, 128, 256], 64);
    if (r) for (const p of points(r).flat()) if (p[0] > 193 && p[2] > 193) expect(Math.hypot(p[0] - 192, p[2] - 192)).toBeCloseTo(64, 1);
    const stand = land({ ...box([200, 0, 16], [216, 256, 272]), uid: 4 }, [-1, 0, 0]), l = roundCorner([floor, stand], 1, up, [190, 100, 16], 96)!, [f, w] = points(l);
    for (const p of w) if (p[2] < 111) expect(Math.hypot(p[0] - 104, p[2] - 112)).toBeCloseTo(96, 1);
    for (const p of f) if (p[0] > 105 && p[0] < 199 && p[2] < 111) expect(Math.hypot(p[0] - 104, p[2] - 112)).toBeGreaterThan(95.9);
  });
  it.each([16, 0])('makes a bowl where three rounded corners meet, with walls from %i', (z) => {
    const w1 = land({ ...box([256, 0, z], [272, 256, 272]), uid: 2 }, [-1, 0, 0]), w2 = land({ ...box([0, 256, z], [256, 272, 272]), uid: 7 }, [0, -1, 0]), wi = w1.sides.findIndex((x) => x.disp), hub: Vec3 = [128, 128, 144]; let l = [floor, w1, w2];
    for (const [u, i, p] of [[1, up, [250, 60, 16]], [1, up, [60, 250, 16]], [2, wi, [256, 250, 200]]] as [number, number, Vec3][]) { const r = roundCorner(l, u, i, p, 128)!; l = l.map((s) => r.find((x) => x.uid === s.uid) ?? s); }
    const bowl = points(l).flat().filter((p) => p[0] > 130 && p[1] > 130 && p[2] < 142); expect(bowl.length).toBeGreaterThan(40);
    for (const p of bowl) expect(Math.abs(Math.hypot(...p.map((v, k) => v - hub[k])) - 128)).toBeLessThan(z ? 0.2 : 2.1);
  });
  it('leaves flat ground alone, and turns plain faces into terrain only when told to', () => {
    expect(roundCorner([floor], 1, up, [100, 100, 16], 64)).toBeNull();
    const p1 = { ...box([0, 0, 0], [256, 256, 16]), uid: 5 }, p2 = { ...box([256, 0, 16], [272, 256, 272]), uid: 6 }, i = geoOf(p1).planes.findIndex((p) => p.n[2] > 0.9);
    expect(roundCorner([p1, p2], 5, i, at, 128)).toBeNull(); expect(roundCorner([p1, p2], 5, i, at, 128, () => true)!.every((s) => s.sides.filter((x) => x.disp).length === 1)).toBe(true);
  });
});
