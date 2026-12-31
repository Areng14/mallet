import { describe, expect, it } from 'vitest';
import { copiesAlong, lengthOf, lineOf, stops } from '../src/core/along';
import { areaOf, areasOf, withArea, withAreas } from '../src/core/area';
import { Doc, transformObj } from '../src/core/doc';
import { applyPoint, applyVec, compose, dist, rotation, scaling, tilted, translation, type Vec3 } from '../src/core/math';
import type { Solid } from '../src/core/model';
import { buildMade, type Made, remember, reshape, shapeOf, stretchOf } from '../src/core/reshape';
import { clipSolid, geoOf } from '../src/core/solid';
import { readVMF, writeVMF } from '../src/core/vmf';
import { isNote, noteOf, withNote, wrap } from '../src/view/notes';
import { newEntity } from '../src/core/doc';

const L: Vec3[] = [[0, 0, 0], [256, 0, 0], [256, 256, 0]], near = (a: Vec3, b: Vec3, d = 0.01) => expect(dist(a, b), `${a} and ${b}`).toBeLessThan(d);
describe('copies along a path', () => {
  it('keeps an even distance and reaches the end when it should', () => {
    expect(stops(lineOf(L, false), 64, false)).toHaveLength(9); expect(stops(lineOf(L, false), 100, false)).toHaveLength(6);
    const f = stops(lineOf(L, false), 100, true); near(f.at(-1)!.at, [256, 256, 0]); expect(dist(f[0].at, f[1].at)).toBeCloseTo(512 / 5);
    expect(stops([[0, 0, 0]], 64, true)).toEqual([]); expect(stops(lineOf(L, false), 0, false)).toEqual([]); expect(copiesAlong([[0, 0, 0], [0, 0, 0]], { every: 8, curve: true, facing: 'turn', fit: true })).toEqual([]);
  });
  it('curves through every point', () => { const c = lineOf(L, true); for (const p of L) expect(Math.min(...c.map((q) => dist(p, q)))).toBeLessThan(0.001); expect(lengthOf(c)).toBeGreaterThan(300); expect(c.every((p) => p.every(Number.isFinite))).toBe(true); });
  it('turns copies as the path turns, from how the first one stands', () => {
    const o = { every: 64, curve: false, fit: false } as const, same = copiesAlong(L, { ...o, facing: 'same' }), turn = copiesAlong(L, { ...o, facing: 'turn' });
    near(applyVec(same.at(-1)!, [1, 0, 0]), [1, 0, 0]); near(applyVec(turn[0], [1, 0, 0]), [1, 0, 0]); near(applyVec(turn.at(-1)!, [1, 0, 0]), [0, 1, 0]); near(applyPoint(turn.at(-1)!, [0, 0, 0]), [256, 256, 0]);
    const up = copiesAlong([[0, 0, 0], [128, 0, 0], [256, 0, 128]], { ...o, facing: 'tilt' }); near(applyVec(up.at(-1)!, [1, 0, 0]), [Math.SQRT1_2, 0, Math.SQRT1_2]);
  });
});
it('tilts straight up to any surface', () => { for (const n of [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, -1, 0], [0.6, 0, 0.8]] as Vec3[]) { const m = tilted(n); near(applyVec(m, [0, 0, 1]), n); expect(Math.hypot(...applyVec(m, [1, 0, 0]))).toBeCloseTo(1); } });

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, made = (kind: Made['kind'], ax = 2): Made => ({ kind, box: { min: [0, 0, 0], max: [256, 256, 64] }, o: O, ax, dir: 1 });
const put = (m: Made) => { const d = Doc.load('world\n{\n"classname" "worldspawn"\n}\n'); d.edit('a', (t) => { t.sel = new Set(remember(buildMade(m, 'DEV/A'), m).map((s) => t.add(s).uid)); }); return d; };
const now = (d: Doc) => d.selectedSolids(), move = (d: Doc, m: ReturnType<typeof rotation>) => d.edit('m', (t) => { for (const s of now(d)) t.set(transformObj(s, m, { lock: true, scaleLock: true })); });
describe('shapes that can be changed later', () => {
  it.each(['cylinder', 'spike', 'sphere', 'arch', 'torus', 'stairs', 'wedge', 'room'] as const)('knows a %s after it was moved, turned, resized and saved', (k) => {
    const d = put(made(k)); expect(shapeOf(now(d))?.made.kind).toBe(k);
    move(d, compose(translation([64, 8, -32]), compose(rotation(2, 90), scaling([2, 2, 1])))); expect(shapeOf(now(d)), 'after moving').not.toBeNull();
    const again = readVMF(d.text()).objects.filter((o): o is Solid => o.kind === 'solid'); expect(shapeOf(again), 'after saving').not.toBeNull();
  });
  it('gives a cylinder more sides in place', () => {
    const d = put(made('cylinder')); move(d, translation([512, 0, 0])); const l = shapeOf(now(d))!, r = reshape(l, { sides: 12 })!; expect(r.set).toHaveLength(1); expect(r.set[0].sides).toHaveLength(14); expect(r.set[0].uid).toBe(now(d)[0].uid);
    const v = geoOf(r.set[0]).verts; expect(Math.min(...v.map((p) => p[0]))).toBeCloseTo(512, 0); expect(r.set[0].sides.every((s) => s.material === 'DEV/A')).toBe(true); expect(shapeOf([r.set[0]])?.made.o.sides).toBe(12);
  });
  it('adds and drops brushes of an arch and keeps it editable', () => {
    const d = put(made('arch')), a = reshape(shapeOf(now(d))!, { sides: 12 })!; expect(a.set.length + a.add.length).toBe(12); expect(shapeOf([...a.set, ...a.add])).not.toBeNull();
    const b = reshape(shapeOf(now(d))!, { sides: 4 })!; expect(b.set).toHaveLength(4); expect(b.drop).toHaveLength(now(d).length - 4);
  });
  it('shows a wall at the size it was stretched to', () => { const d = put(made('arch')); move(d, scaling([2, 2, 3])); expect(stretchOf(shapeOf(now(d))!)).toEqual({ round: 2, along: 3 }); });
  it('leaves a shape alone once it was cut, or when only a part is selected', () => {
    const d = put(made('cylinder')), s = now(d)[0], half = clipSolid(s, [[100, 0, 0], [100, 1, 0], [100, 0, 1]]).find(Boolean)!; expect(half.ed.extra.length).toBeGreaterThan(0); expect(shapeOf([half])).toBeNull();
    expect(shapeOf(now(put(made('arch'))).slice(1))).toBeNull(); expect(shapeOf([])).toBeNull();
  });
});
describe('named areas', () => {
  const box = (x: number) => ({ min: [x, 0, 0] as Vec3, max: [x + 64, 64, 64] as Vec3 }), d = Doc.load('world\n{\n"classname" "worldspawn"\n}\n');
  it('gives an area from Hammer a name', () => { expect(areasOf(withArea(d.meta, box(0)))).toEqual({ list: [{ name: 'Area 1', box: box(0) }], at: 0 }); expect(areasOf(d.meta)).toEqual({ list: [], at: -1 }); });
  it('saves several and only the chosen one is the cordon', () => {
    const m = withAreas(d.meta, [{ name: 'Lobby', box: box(0) }, { name: 'Chamber', box: box(128) }], 1); expect(areaOf(m)).toEqual(box(128));
    const back = readVMF(writeVMF({ meta: m, objects: [] } as never)); expect(areasOf(back.meta)).toEqual({ list: [{ name: 'Lobby', box: box(0) }, { name: 'Chamber', box: box(128) }], at: 1 }); expect(areaOf(withAreas(m, areasOf(m).list, -1))).toBeNull(); expect(areasOf(withAreas(m, areasOf(m).list, -1)).list).toHaveLength(2);
  });
});
describe('notes', () => {
  it('keeps its text through a save, in the part that compilers skip', () => {
    const e = newEntity([['classname', 'info_null'], ['origin', '0 0 0']]), n = withNote({ ...e, ed: { ...e.ed, extra: [{ key: 'mallet_note', value: '1' }] } }, ' Fix "this"\ndoor '); expect(isNote(n)).toBe(true); expect(isNote(e)).toBe(false); expect(noteOf(n)).toBe("Fix 'this' door"); expect(n.keys).toEqual(e.keys);
    const d = Doc.load('world\n{\n"classname" "worldspawn"\n}\n'); d.edit('a', (t) => { t.add(n); }); const text = d.text(); const back = readVMF(text).objects.find(isNote)!; expect(noteOf(back)).toBe("Fix 'this' door"); expect(text.indexOf('mallet_note')).toBeGreaterThan(text.indexOf('editor', text.indexOf('info_null')));
  });
  it('breaks lines and shortens long text', () => { const m = (s: string) => s.length; expect(wrap('one two three', 7, 3, m)).toEqual(['one two', 'three']); expect(wrap('aaaaaaaaaaaa', 5, 9, m).join('')).toBe('aaaaaaaaaaaa'); const l = wrap('a b c d e f g h', 3, 2, m); expect(l).toHaveLength(2); expect(l[1].endsWith('…')).toBe(true); });
});
