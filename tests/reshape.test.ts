import { expect, test } from 'vitest';
import { about, rotation, scaling } from '../src/core/math';
import { buildMade, type Made, remember, resizeRoom, shapeOf } from '../src/core/reshape';
import type { Solid } from '../src/core/model';
import { geoOf } from '../src/core/solid';

const ends = (l: Solid[]) => { const v = l.flatMap((s) => geoOf(s).verts); return { min: [0, 1, 2].map((i) => Math.round(Math.min(...v.map((q) => q[i])))), max: [0, 1, 2].map((i) => Math.round(Math.max(...v.map((q) => q[i])))) }; };
const size = (s: Solid) => { const b = ends([s]); return b.max.map((v, i) => v - b.min[i]); };
const made: Made = { kind: 'room', box: { min: [-384, -320, 0], max: [384, 320, 64] }, o: { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, ax: 2, dir: 1 };
const room = () => remember(buildMade(made, 'tile/a').map((s, i) => ({ ...s, uid: i + 1, id: i + 1, sides: s.sides.map((x) => ({ ...x, material: i ? 'tile/a' : 'tile/floor' })) })), made);

test('a room keeps the thickness of its walls when it gets taller, and its textures', () => {
  const r = resizeRoom(shapeOf(room())!, about(scaling([1, 1, 8]), [0, 0, 0]))!;
  expect(r.length).toBe(6); expect(r.map((s) => Math.min(...size(s)))).toEqual(Array(6).fill(16)); expect(ends(r)).toEqual({ min: [-384, -320, 0], max: [384, 320, 512] });
  expect(r.filter((s) => s.sides.every((x) => x.material === 'tile/floor')).map((s) => s.uid)).toEqual([1]);
  // It is still a room, so it can be resized again.
  expect(ends(resizeRoom(shapeOf(r)!, about(scaling([0.5, 1, 1]), [384, 0, 0]))!)).toEqual({ min: [0, -320, 0], max: [384, 320, 512] });
});
test('leaves turned rooms and walls that would not fit to the usual way', () => {
  expect(resizeRoom(shapeOf(room())!, rotation(2, 30))).toBeNull(); expect(resizeRoom(shapeOf(room())!, about(scaling([1, 1, 0.5]), [0, 0, 0]))).toBeNull();
});
