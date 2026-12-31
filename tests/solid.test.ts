import { expect, test } from 'vitest';
import { buildShape, SHAPES } from '../src/core/shapes';
import { carve, clipSolid, geoOf, hollow, hullSolid, merge, pushFace, transformSolid, uvAt, volume } from '../src/core/solid';
import { about, applyPoint, compose, rotation, scaling, translation, type Mat, type Vec3 } from '../src/core/math';
import { copyText, Doc, newEntity, pasteInto, transformObj } from '../src/core/doc';
import { readVMF } from '../src/core/vmf';
import { newDisp, dispPoints } from '../src/core/disp';
import { dab } from '../src/core/terrain';
import { keyOf, type Entity } from '../src/core/model';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 };
const box = (a: Vec3 = [0, 0, 0], b: Vec3 = [128, 64, 32]) => buildShape('box', { min: a, max: b }, O, 'DEV/A')[0];
const lock = { lock: true, scaleLock: true };

test('every shape is valid and fills its box', () => {
  // A polygon is drawn point by point, and has tests of its own.
  for (const s of SHAPES) if (s.id !== 'polygon') for (const sides of [3, 5, 8, 12, 16]) for (const facing of [0, 1, 2, 3]) {
    const l = buildShape(s.id, { min: [0, 0, 0], max: [256, 256, 128] }, { ...O, sides, facing }, 'X');
    expect(l.length, s.id + sides).toBeGreaterThan(0);
    for (const x of l) { const g = geoOf(x); expect(g.valid, s.id + sides).toBe(true); expect(volume(x)).toBeGreaterThan(0); }
  }
  expect(volume(box())).toBeCloseTo(128 * 64 * 32);
});
test('texture lock keeps every texel in place through any transform', () => {
  const ms: Mat[] = [translation([13, -7, 101]), about(rotation(2, 37), [5, 5, 5]), about(scaling([2, 0.5, 1.5]), [0, 0, 0]), scaling([-1, 1, 1]), compose(rotation(0, 20), scaling([1, 3, 1]))];
  for (const m of ms) {
    const s = box(), t = transformSolid(s, m, lock);
    expect(geoOf(t).valid).toBe(true);
    s.sides.forEach((x, i) => geoOf(s).faces[i].forEach((p) => { const a = uvAt(x, p), b = uvAt(t.sides[i], applyPoint(m, p)); expect(b[0]).toBeCloseTo(a[0], 1); expect(b[1]).toBeCloseTo(a[1], 1); }));
  }
});
test('clip, carve, hollow and merge keep volume', () => {
  const s = box(), [a, b] = clipSolid(s, [[32, 0, 0], [32, 1, 0], [40, 0, 32]]);
  expect(volume(a!) + volume(b!)).toBeCloseTo(volume(s), 1);
  const back = merge([a!, b!])!;
  expect(volume(back)).toBeCloseTo(volume(s), 1); expect(back.sides.length).toBe(6);
  const cut = box([32, 16, 8], [64, 48, 100]);
  expect(carve(s, cut)!.reduce((n, x) => n + volume(x), 0)).toBeCloseTo(volume(s) - 32 * 32 * 24, 1);
  expect(carve(s, box([500, 0, 0], [600, 10, 10]))).toBe(null);
  expect(hollow(s, 4)!.reduce((n, x) => n + volume(x), 0)).toBeCloseTo(volume(s) - 120 * 56 * 24, 1);
  expect(hollow(s, 40)).toBe(null);
  expect(hollow(s, -8)!.length).toBe(6);
  expect(merge([box([0, 0, 0], [32, 32, 32]), box([32, 0, 0], [64, 16, 32])])).toBe(null);
});
test('dragging vertices never makes an invalid brush', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) {
    const s = box(), p = geoOf(s).verts.map((v) => [...v] as Vec3);
    for (let k = 0; k < 3; k++) p[Math.floor(rnd() * 8)] = [Math.round(rnd() * 300 - 100), Math.round(rnd() * 300 - 100), Math.round(rnd() * 300 - 100)];
    const h = hullSolid(p, s);
    if (h) expect(geoOf(h).valid).toBe(true);
  }
  expect(hullSolid(geoOf(box()).verts, box())!.sides.map((x) => x.id)).toHaveLength(6);
  expect(pushFace(box(), 0, 16)).not.toBe(null);
  expect(geoOf(pushFace(box(), 0, 16)!).valid).toBe(true);
});
test('undo and redo restore exactly, and paste makes new ids', () => {
  const d = Doc.load('world\n{\n"id" "1"\n"classname" "worldspawn"\n}');
  const blank = d.text();
  d.edit('add', (t) => { const e = t.add(newEntity([['classname', 'func_door'], ['origin', '0 0 0']])); t.sel = new Set([e.uid, t.add({ ...box(), parent: e.uid }).uid]); });
  const one = d.text();
  expect(d.dirty).toBe(true);
  const copied = copyText(d, d.selection);
  d.edit('paste', (t) => { t.sel = new Set(pasteInto(t, readVMF(copied), (o) => transformObj(o, translation([64, 0, 0]), lock))); });
  expect(d.objects.size).toBe(4);
  expect(new Set([...d.objects.values()].map((o) => o.id)).size).toBe(4);
  d.undo(); expect(d.text()).toBe(one); expect(d.childrenOf([...d.entities()][0].uid)).toHaveLength(1);
  d.undo(); expect(d.text()).toBe(blank); expect(d.dirty).toBe(false);
  d.redo(); expect(d.text()).toBe(one);
});
test('entities turn with the selection', () => {
  const e = newEntity([['classname', 'prop_static'], ['origin', '10 0 0'], ['angles', '0 90 0']]);
  const r = transformObj(e, rotation(2, 90), lock) as Entity;
  expect(keyOf(r, 'origin')).toBe('0 10 0'); expect(keyOf(r, 'angles')).toBe('0 180 0');
  const l = transformObj(newEntity([['classname', 'light_spot'], ['origin', '0 0 0'], ['angles', '-90 0 0'], ['pitch', '-90']]), rotation(2, 45), lock) as Entity;
  expect(keyOf(l, 'pitch')).toBe('-90');
});
test('displacements follow transforms, mirrors included', () => {
  const s = box(), i = geoOf(s).planes.findIndex((p) => p.n[2] === 1), poly = geoOf(s).faces[i];
  let side = { ...s.sides[i], disp: newDisp(poly, 3) };
  side = dab(side, poly, [0, 0, 1], { at: [20, 20, 32], radius: 60, strength: 30, mode: 'raise', level: [0, 0, 32] }) as typeof side;
  const d = { ...s, sides: s.sides.map((x, k) => k === i ? side : x) };
  const before = dispPoints(side.disp, poly, [0, 0, 1]);
  expect(Math.max(...before.map((p) => p[2]))).toBeGreaterThan(50);
  for (const m of [translation([5, 6, 7]), rotation(2, 90), scaling([-1, 1, 1])]) {
    const t = transformSolid(d, m, lock), g = geoOf(t), pts = dispPoints(t.sides[i].disp!, g.faces[i], g.planes[i].n);
    const key = (p: Vec3) => p.map((x) => (Math.round(x * 10) / 10 + 0).toFixed(1)).join();
    expect(pts.map(key).sort()).toEqual(before.map((p) => key(applyPoint(m, p))).sort());
  }
});
