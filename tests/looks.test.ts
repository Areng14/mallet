import { expect, test } from 'vitest';
import { fogOf, looksOf, tintOf } from '../src/core/looks';
import { len, sub, type Vec3 } from '../src/core/math';
import type { Entity } from '../src/core/model';
import { hang } from '../src/core/rope';
import { readVMT } from '../src/core/vmt';

const ent = (k: Record<string, string>) => ({ kind: 'entity', uid: 1, id: 1, keys: Object.entries(k), outputs: [], ed: { visgroups: [], shown: true, extra: [] }, extra: [], parent: -1 }) as unknown as Entity;
const total = (p: Vec3[]) => p.slice(1).reduce((n, q, i) => n + len(sub(q, p[i])), 0);
test('ropes hang from both ends with the length the game gives them', () => {
  for (const [a, b, s] of [[[0, 0, 0], [400, 0, 0], 200], [[10, 20, 300], [250, -90, -40], 180], [[0, 0, 0], [0, 0, 200], 150], [[0, 0, 0], [3000, 0, 5], 101]] as [Vec3, Vec3, number][]) {
    const p = hang(a, b, s, 60), gap = len(sub(b, a));
    expect(len(sub(p[0], a))).toBeLessThan(0.01); expect(len(sub(p[60], b))).toBeLessThan(0.5); expect(p.flat().every(Number.isFinite)).toBe(true);
    expect(Math.abs(total(p) / (gap + s - 100) - 1)).toBeLessThan(0.02);
    expect(Math.min(...p.map((q) => q[2]))).toBeLessThan(Math.min(a[2], b[2]) + 0.01);
  }
  expect(hang([0, 0, 0], [100, 0, 0], 25, 4)[2]).toEqual([50, 0, 0]); expect(hang([0, 0, 0], [100, 0, 0], 100, 2, true)[2]).toEqual([0, 0, -100]);
});
test('reads what entities show', () => {
  const b = ent({ classname: 'keyframe_rope', targetname: 'b', origin: '9 0 0' }), at = (e: Entity) => (e === b ? [9, 0, 0] : [0, 0, 0]) as Vec3;
  expect(looksOf(ent({ classname: 'move_rope', NextKey: 'b', Slack: '50', RopeMaterial: 'cable\\rope.vmt' }), at, () => b)[0]).toMatchObject({ k: 'rope', b: [9, 0, 0], slack: 50, mat: 'cable/rope' });
  expect(looksOf(b, at, () => undefined)).toEqual([]);
  expect(tintOf(ent({ rendercolor: '255 255 255', renderamt: '100' }))).toBeNull(); expect(tintOf(ent({ rendercolor: '255 0 0', rendermode: '1', renderamt: '51' }))).toEqual([1, 0, 0, 0.2]);
  expect(fogOf(ent({ fogenable: '0' }))).toBeNull(); expect(fogOf(ent({ fogstart: '128', fogend: '5000', fogcolor: '51 0 0' }))).toMatchObject({ start: 128, end: 5000, color: [0.2, 0, 0] });
});
test('reads moving materials', async () => {
  const v = await readVMT('"UnlitGeneric" { "$basetexture" "a" "Proxies" { "TextureScroll" { "texturescrollvar" "$basetexturetransform" "texturescrollrate" "2" "texturescrollangle" "0" } "AnimatedTexture" { "animatedtexturevar" "$basetexture" "animatedtextureframenumvar" "$frame" "animatedtextureframerate" "12" } } }', async () => null);
  expect(v.scroll).toEqual([2, 0]); expect(v.fps).toBe(12);
});
