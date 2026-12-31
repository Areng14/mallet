import { expect, test } from 'vitest';
import { Covers } from '../src/core/cover';
import { newEntity } from '../src/core/doc';
import type { Entity, Solid } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { geoOf } from '../src/core/solid';
import type { Vec3 } from '../src/core/math';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }; let uid = 0;
const box = (a: Vec3, b: Vec3, mat = 'TOOLS/TOOLSNODRAW'): Solid => { const s = buildShape('box', { min: a, max: b }, O, mat)[0]; uid++; return { ...s, uid, sides: s.sides.map((x, i) => ({ ...x, id: uid * 10 + i })) }; };
const top = (s: Solid) => geoOf(s).planes.findIndex((p) => p.n[2] === 1);
const put = (...l: (Solid | Entity)[]) => { const c = new Covers(); for (const o of l) c.set(o.uid, o, new Set()); return c; };
const base = () => box([0, 0, 0], [64, 64, 16]);

test('nodraw under a texture is left out', () => {
  const n = base(), same = box([0, 0, 8], [64, 64, 16], 'SIGN'), over = box([0, 0, 16], [64, 64, 17], 'SIGN');
  expect(put(n, same).of(n)?.get(top(n))).toBe('hide'); expect(put(n, over).of(n)?.get(top(n))).toBe('hide');
  // Several signs that cover it together.
  expect(put(n, box([1, 1, 8], [32, 63, 16], 'A'), box([32, 1, 8], [63, 63, 16], 'B')).of(n)?.get(top(n))).toBe('hide');
  expect(put(n, box([0, 0, 8], [16, 16, 16], 'SIGN')).of(n)?.get(top(n))).toBe('sink');
});
test('other nodraw stays', () => {
  const n = base();
  for (const o of [box([0, 0, 24], [64, 64, 32], 'A'), box([64, 0, 0], [128, 64, 16], 'A'), box([0, 0, 0], [64, 64, 16]), box([0, 0, 0], [64, 64, 16], 'TOOLS/TOOLSTRIGGER')]) expect(put(n, o).of(n)?.get(top(n))).toBe(undefined);
  const wood = box([0, 0, 0], [64, 64, 16], 'WOOD'); expect(put(n, wood).of(wood)).toBe(null);
});
test('an overlay on nodraw counts, and changes are followed', () => {
  const n = base(), id = n.sides[top(n)].id, e: Entity = { ...newEntity([['classname', 'info_overlay'], ['material', 'signage/x'], ['sides', String(id)], ['BasisOrigin', '32 32 16'], ['BasisU', '1 0 0'], ['BasisV', '0 1 0'], ['BasisNormal', '0 0 1'], ['uv0', '-31 -31 0'], ['uv1', '-31 31 0'], ['uv2', '31 31 0'], ['uv3', '31 -31 0'], ['StartU', '0'], ['EndU', '1'], ['StartV', '0'], ['EndV', '1']]), uid: 9001 };
  const c = put(n), near = new Set<number>(); expect(c.of(n)).toBe(null);
  c.set(e.uid, e, near); expect([...near]).toEqual([n.uid]); expect(c.of(n)?.get(top(n))).toBe('hide');
  near.clear(); c.set(e.uid, undefined, near); expect([...near]).toEqual([n.uid]); expect(c.of(n)).toBe(null);
  const s = box([0, 0, 8], [64, 64, 16], 'SIGN'); near.clear(); c.set(s.uid, s, near); expect([...near]).toEqual([n.uid]); expect(c.of(n)?.size).toBeGreaterThan(0);
  near.clear(); c.set(s.uid, undefined, near); expect([...near]).toEqual([n.uid]); expect(c.of(n)).toBe(null);
});
