import { expect, test } from 'vitest';
import { Doc, newEntity, transformObj } from '../src/core/doc';
import { rotation, scaling, translation, compose, dist, dot } from '../src/core/math';
import type { Entity, Solid } from '../src/core/model';
import { cornersOf, isOverlay, type Overlay, piecesOf, readOverlay, riders, sideIndex, under, upright, writeOverlay } from '../src/core/overlay';
import { buildShape } from '../src/core/shapes';
import { copyText, pasteInto } from '../src/core/doc';
import { readVMF } from '../src/core/vmf';

const opts = { sides: 8, wall: 8, arc: 180, steps: 4, facing: 0 } as never;
const make = () => { const d = new Doc(); d.edit('x', (t) => { for (const x of [0, 128]) t.add(buildShape('box', { min: [x, 0, 0], max: [x + 128, 16, 128] }, opts, 'brick/wall')[0]); }); return d; };
const n: [number, number, number] = [0, -1, 0];
const lay = (x: number, w = 64): Overlay => ({ o: [x, 0, 64], n, ...upright(n), pts: [[-w / 2, -16], [-w / 2, 16], [w / 2, 16], [w / 2, -16]], tu: [0, 1], tv: [1, 0], material: 'signage/a', sides: [], order: 0 });
const solids = (d: Doc) => [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid');
const area = (l: ReturnType<typeof piecesOf>) => l.reduce((a, p) => { const xs = p.pts.map((q) => q[0]), zs = p.pts.map((q) => q[2]); return a + (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs)); }, 0);

test('reads back what it writes', () => { const w = { ...lay(64), sides: [3, 4], order: 2 }, r = readOverlay(writeOverlay(newEntity([['classname', 'info_overlay']]), w))!; expect(JSON.parse(JSON.stringify(r))).toEqual(JSON.parse(JSON.stringify(w))); expect(r.u[0]).toBeCloseTo(1); });
test('finds the faces under it and splits across them', () => {
  const d = make(), one = under(lay(40), d), two = under(lay(128), d); expect(one).toHaveLength(1); expect(two).toHaveLength(2);
  const p = piecesOf({ ...lay(128), sides: two }, sideIndex(solids(d))); expect(p).toHaveLength(2); expect(area(p)).toBeCloseTo(64 * 32);
  for (const q of p) q.pts.forEach((v, i) => { expect(q.uv[i][0]).toBeCloseTo((v[0] - 96) / 64); expect(q.uv[i][1]).toBeCloseTo(1 - (v[2] - 48) / 32); expect(v[1]).toBeCloseTo(0); });
  expect(under({ ...lay(64), o: [64, -40, 64] }, d)).toHaveLength(0);
});
test('moves, turns, stretches and mirrors with its wall', () => {
  const d = make(), w = lay(40), e = writeOverlay(newEntity([['classname', 'info_overlay']]), { ...w, sides: under(w, d) });
  for (const m of [translation([8, 9, 10]), rotation(2, 90), scaling([2, 1, 0.5]), scaling([-1, 1, 1]), compose(rotation(0, 30), scaling([1, 1, 2]))]) {
    const r = readOverlay(transformObj(e, m, { lock: true, scaleLock: true }) as Entity)!, s = solids(d).map((x) => transformObj(x, m, { lock: true, scaleLock: true }) as Solid), p = piecesOf(r, sideIndex(s));
    expect(p).toHaveLength(1); const c = cornersOf(r); expect(p[0].pts.every((q) => c.some((z) => dist(q, z) < 0.01))).toBe(true); expect(dot(p[0].n, r.n)).toBeCloseTo(1); expect(dot(upright(r.n).u, r.u)).not.toBeNaN();
  }
});
test('travels with its wall and stays on copies', () => {
  const d = make(), w = lay(40), wall = solids(d)[0]; d.edit('o', (t) => { t.add(writeOverlay(newEntity([['classname', 'info_overlay']]), { ...w, sides: under(w, d) })); });
  expect(riders(d, new Set([wall.uid]))).toHaveLength(1); expect(riders(d, new Set([solids(d)[1].uid]))).toHaveLength(0);
  const lays = () => d.entities().filter(isOverlay), data = readVMF(copyText(d, new Set([wall.uid, lays()[0].uid]))); let out: number[] = []; d.edit('p', (t) => { out = pasteInto(t, data); });
  const copy = readOverlay(d.objects.get(out.find((u) => isOverlay(d.objects.get(u)))!) as Entity)!, ns = d.objects.get(out.find((u) => d.objects.get(u)!.kind === 'solid')!) as Solid; expect(copy.sides).toHaveLength(1); expect(ns.sides.some((s) => s.id === copy.sides[0])).toBe(true);
});
