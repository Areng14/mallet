import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readBSP } from '../../src/core/bsp';
import { lattice, latticeSet } from '../../src/light/lattice';
import { otherRange, readScene } from '../../src/light/scene';

const file = (n: string) => readBSP(readFileSync(path.join(import.meta.dirname, 'maps', n + '.bsp')));

describe('lighting on the graphics card: even rays and shared work', () => {
  test.each([32, 64, 96, 192, 256, 1024, 4096])('%i rays fill the square evenly', (n) => {
    const l = lattice(n, 2), side = 8;
    for (const part of [1, 2]) {
      // Every row, column and 1/64 of the square holds about its share, for bumped faces also among every second ray.
      const m = n / part, cells = new Uint32Array(side * side), seenX = new Set<number>(), seenY = new Set<number>();
      for (let i = 0; i < n; i += part) { const x = i / n, y = i * l.k % n / n; seenX.add(x); seenY.add(y); cells[Math.floor(x * side) * side + Math.floor(y * side)]++; }
      expect(seenX.size).toBe(m); expect(seenY.size).toBe(m);
      if (m >= 256) for (const c of cells) expect(Math.abs(c - m / 64)).toBeLessThanOrEqual(Math.max(2, m / 64 * 0.5));
    }
  });
  test('moving the rays by up to one cell reaches every place equally', () => {
    for (const n of [64, 1024]) {
      const l = lattice(n, 2), [[a, b], [c, d]] = l.cell;
      // The cell covers as much as one ray of every second stands for, and its corners are rays themselves.
      expect(Math.abs(a * d - b * c)).toBe(n * 2);
      for (const [x, y] of l.cell) expect((((x * l.k - y) % n) + n) % n).toBe(0);
    }
  });
  test('the numbers for the shader land on the same rays', () => {
    const l = lattice(1024, 2), [stride, ax, ay] = latticeSet(l);
    expect(stride).toBe(1);
    for (const i of [1, 77, 1023]) { expect(Math.imul(i, ax) >>> 0).toBe(i * 2 ** 22); expect(Math.imul(i, ay) >>> 0).toBe(i * l.k % 1024 * 2 ** 22); }
  });
  test.each(['p2_shadow', 'p2_bump', 'p2_spot2'])('%s: the second range read from the first is the same as read alone', (n) => {
    const b = file(n), one = otherRange(b, readScene(b, { hdr: false }), { hdr: true }), two = readScene(b, { hdr: true });
    expect(one.lights).toEqual(two.lights); expect(one.glow).toEqual(two.glow); expect(one.luxels).toBe(two.luxels); expect(one.faces).toEqual(two.faces);
  });
});
