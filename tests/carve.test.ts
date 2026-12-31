import { expect, test } from 'vitest';
import { carveAll, carveOut, joinAll } from '../src/core/carve';
import { buildShape } from '../src/core/shapes';
import { carve, clipSolid, geoOf, transformSolid, volume } from '../src/core/solid';
import { about, compose, rotation, type Vec3 } from '../src/core/math';
import { Doc, newEntity } from '../src/core/doc';
import { newDisp } from '../src/core/disp';
import { keyOf, type Entity, type Solid } from '../src/core/model';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 };
const shape = (id: string, a: Vec3, b: Vec3, mat = 'DEV/A', o = {}) => buildShape(id as 'box', { min: a, max: b }, { ...O, ...o }, mat);
const box = (a: Vec3, b: Vec3, mat?: string) => shape('box', a, b, mat)[0];
const sum = (l: Solid[]) => l.reduce((n, x) => n + volume(x), 0);
const cut = (s: Solid, ...c: Solid[]) => { const r = carveOut(s, c); if (!Array.isArray(r)) throw new Error(String(r)); for (const x of r) expect(geoOf(x).valid).toBe(true); return r; };
/** Whether any two solids share space. */
const overlap = (l: Solid[]) => l.some((a, i) => l.slice(i + 1).some((b) => { let r: Solid | null = a; for (const s of b.sides) { r = r && clipSolid(r, s.plane)[0]; } return !!r && volume(r) > 1; }));
const wall = () => box([0, 0, 0], [512, 16, 256]);

test('a window, a door and a corner leave as few pieces as they can', () => {
  expect(cut(wall(), box([128, -8, 64], [256, 24, 192]))).toHaveLength(4);
  expect(cut(wall(), box([128, -8, 0], [256, 24, 192]))).toHaveLength(3);
  expect(cut(wall(), box([-8, -8, -8], [64, 24, 64]))).toHaveLength(2);
  expect(cut(wall(), box([-8, -8, -8], [600, 24, 600]))).toHaveLength(0);
  // Touching is not overlapping.
  expect(carveOut(wall(), [box([0, 16, 0], [512, 32, 256])])).toBe(null);
  expect(carveOut(wall(), [box([0, 15.98, 0], [512, 32, 256])])).toBe(null);
  // Boxes overlap here, the shapes do not.
  const diag = transformSolid(box([0, 0, 0], [400, 8, 64]), about(rotation(2, 45), [0, 0, 0]), { lock: true, scaleLock: true });
  expect(carveOut(box([200, 0, 0], [260, 60, 64]), [diag])).toBe(null);
});
test('a round hole keeps the outside of the wall on whole numbers', () => {
  for (const sides of [8, 12, 16, 24]) for (const lying of [false, true]) {
    let [k] = shape('cylinder', [128, -56, 64], [256, 72, 192], 'DEV/B', { sides });
    if (lying) k = transformSolid(k, about(rotation(0, 90), [192, 8, 128]), { lock: true, scaleLock: true });
    const r = cut(wall(), k);
    let core: Solid = k; for (const s of wall().sides) core = clipSolid(core, s.plane)[0]!;
    expect(sum(r)).toBeCloseTo(volume(wall()) - volume(core), -1); expect(overlap(r)).toBe(false);
    const edge = r.flatMap((s) => geoOf(s).verts).filter((v) => v[0] === 0 || v[0] === 512 || v[2] === 0 || v[2] === 256);
    expect(edge.every((v) => v.every((x) => Math.abs(x - Math.round(x)) < 0.001)), `${sides} sides, lying ${lying}`).toBe(true); if (lying) expect(r).toHaveLength(sides);
  }
});
test('two cutters side by side cut like one, and pieces grow back together', () => {
  const a = box([128, -8, 64], [192, 24, 192]), b = box([192, -8, 64], [256, 24, 192]);
  expect(joinAll([a, b], true)).toHaveLength(1);
  const old = [a, b].reduce<Solid[]>((l, c) => l.flatMap((p) => carve(p, c) ?? [p]), [wall()]);
  const d = Doc.load('world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'); let n = 0;
  d.edit('w', (t) => { t.add(wall()); }); d.edit('c', (t) => { n = carveAll(t, [...d.objects.values()] as Solid[], [a, b]).pieces; });
  expect(n).toBe(4); expect(old.length).toBeGreaterThan(4);
  // An L and a T cannot be one cutter, but the pieces are still joined where they can be.
  const r = cut(wall(), box([64, -8, 0], [128, 24, 192]), box([128, -8, 128], [256, 24, 192])); expect(r.length).toBeLessThanOrEqual(5); expect(overlap(r)).toBe(false);
});
test('walls of the hole look right', () => {
  const at = (r: Solid[], x: number) => r.flatMap((s) => geoOf(s).faces.flatMap((f, i) => f.every((p) => Math.abs(p[0] - x) < 0.01) ? [s.sides[i].material] : []));
  const hole = (mat: string, w = 'DEV/A') => new Set(at(cut(box([0, 0, 0], [512, 16, 256], w), box([128, -8, 64], [256, 24, 192], mat)), 128));
  expect(hole('DEV/B')).toEqual(new Set(['DEV/B'])); expect(hole('TOOLS/TOOLSNODRAW')).toEqual(new Set(['DEV/A'])); expect(hole('DEV/B', 'TOOLS/TOOLSTRIGGER')).toEqual(new Set(['TOOLS/TOOLSTRIGGER']));
});
test('overlays, terrain and entities survive', () => {
  const d = Doc.load('world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n'), all = () => [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid');
  let w!: Solid, e!: Entity, door!: Entity;
  d.edit('a', (t) => { w = t.add(wall()); const f = geoOf(w).planes.findIndex((p) => p.n[1] === -1); e = t.add(newEntity([['classname', 'info_overlay'], ['sides', String(w.sides[f].id)]])); door = t.add(newEntity([['classname', 'func_brush']])); t.add({ ...box([140, 0, 80], [200, 8, 100]), parent: door.uid }); });
  const before = d.text(), c = box([128, -8, 64], [256, 24, 192]);
  d.edit('c', (t) => { expect(carveAll(t, all(), [c])).toEqual({ brushes: 1, gone: 1, pieces: 4, no: 0, terrain: 0 }); });
  const sides = keyOf(d.objects.get(e.uid) as Entity, 'sides')!.split(' ').map(Number), front = all().flatMap((s) => s.sides.filter((_, i) => geoOf(s).planes[i].n[1] === -1 && geoOf(s).planes[i].d === 0).map((x) => x.id));
  expect(sides.sort()).toEqual(front.sort()); expect(front).toHaveLength(4); expect(d.objects.has(w.uid)).toBe(true); expect(d.objects.has(door.uid)).toBe(false);
  const ids = all().flatMap((s) => s.sides.map((x) => x.id)); expect(new Set(ids).size).toBe(ids.length);
  d.undo(); expect(d.text()).toBe(before);
  const top = wall(), i = geoOf(top).planes.findIndex((p) => p.n[2] === 1), hill: Solid = { ...top, sides: top.sides.map((x, k) => k === i ? { ...x, disp: newDisp(geoOf(top).faces[i], 2) } : x) };
  expect(carveOut(hill, [box([128, -8, 200], [256, 24, 300])])).toBe('terrain'); expect(cut(hill, box([-8, -8, -8], [600, 24, 64]))[0].sides.some((x) => x.disp)).toBe(true);
});
test('random cuts never lose or add anything', () => {
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, r = (n: number) => Math.round(rnd() * n);
  let left = 0, now = 0, was = 0;
  for (let i = 0; i < 400; i++) {
    const w = box([0, 0, 0], [64 + r(400), 8 + r(200), 64 + r(200)]);
    const at: Vec3 = [r(300) - 50, r(100) - 50, r(200) - 50], to: Vec3 = [at[0] + 16 + r(200), at[1] + 16 + r(200), at[2] + 16 + r(200)];
    let c = shape(['box', 'cylinder', 'wedge', 'spike'][i % 4], at, to, 'DEV/B', { sides: 5 + r(12), facing: r(3) })[0];
    if (i % 3 === 0) c = transformSolid(c, about(compose(rotation(2, r(90)), rotation(0, r(90))), at), { lock: true, scaleLock: true });
    const x = carveOut(w, [c]), y = carve(w, c);
    if (x === 'no') { left++; continue; } if (!x) continue;
    if (!Array.isArray(x)) throw new Error(x);
    let core: Solid | null = w; for (const s of c.sides) core = core && clipSolid(core, s.plane)[0];
    const lost = volume(w) - (core ? volume(core) : 0) - sum(x); expect(Math.abs(lost), `cut ${i}`).toBeLessThan(volume(w) * 0.002 + 50); expect(overlap(x), `cut ${i}`).toBe(false);
    now += x.length; was += y?.length ?? 1;
  }
  expect(now).toBeLessThanOrEqual(was); expect(left).toBeLessThan(8);
});
