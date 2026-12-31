import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { type Bsp, entities, LUMP, readBSP, readGame, withGame, withLumps, writeBSP } from '../../src/core/bsp';
import { get } from '../../src/core/kv';
import type { Vec3 } from '../../src/core/math';
import { glows, shafts, withHalos } from '../../src/light/halo';
import { missingFrom, plantsOf } from '../../src/light/rest';
import { readScene } from '../../src/light/scene';

// A room of ours with a strip that glows, and four lamp models with a spotlight under each.
const b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps/p2_lamps.bsp'))), of = (k: [string, string][], n: string) => k.find(([a]) => a === n)?.[1] ?? '', nums = (t: string) => t.split(' ').map(Number);
const scene = (m: Bsp = b) => { const s = readScene(m), strip = s.frames.findIndex((f) => f?.poly.every((p) => p[1] === 250) ?? false); return { ...s, glow: [{ face: strip, emit: [4, 2, 1] as Vec3 }] } as unknown as ReturnType<typeof readScene>; };
const text = (m: Bsp, more: string) => { const d = m.lumps[LUMP.ENTITIES].data; let n = d.length; while (n && !d[n - 1]) n--; return withLumps(m, { [LUMP.ENTITIES]: { data: new TextEncoder().encode(new TextDecoder().decode(d.subarray(0, n)) + more + '\0') } }); };

test('a glowing strip gets a soft glow of its own colour, in front of it and facing out', () => {
  const s = scene(), f = s.frames[s.glow[0].face]!, g = glows(s); expect(g.length).toBeGreaterThan(0); expect(g.length).toBeLessThanOrEqual(4);
  for (const k of g) {
    expect(of(k, 'classname')).toBe('env_lightglow'); const at = nums(of(k, 'origin')), c = nums(of(k, 'rendercolor')), out = at.reduce((n, v, i) => n + v * f.normal[i], 0) - f.dist;
    expect(out).toBeCloseTo(8, 1); expect(c[0]).toBeGreaterThan(c[1]); expect(c[1]).toBeGreaterThan(c[2]); expect(c[0]).toBeLessThan(128); expect(+of(k, 'HorizontalGlowSize')).toBeGreaterThan(+of(k, 'VerticalGlowSize'));
  }
  expect(glows(s, 0)).toEqual([]);
});
test('lamps close together share their glow', () => {
  const s = scene(), one = nums(of(glows(s)[0], 'rendercolor'))[0], two = glows({ ...s, glow: [s.glow[0], s.glow[0]] }); expect(nums(of(two[0], 'rendercolor'))[0]).toBeLessThan(one);
});
test('rows of lamps along a wall do not pile up from afar', () => {
  const s = scene(), at = (k: [string, string][]) => nums(of(k, 'origin')), row = glows({ ...s, glow: Array(8).fill(s.glow[0]) }), lone = nums(of(glows(s)[0], 'rendercolor'))[0] / 255;
  // What the eye gets from all of them behind each other, in light and not in screen values.
  const sum = row.filter((k) => at(k).every((v, i) => v === at(row[0])[i])).reduce((n, k) => n + (nums(of(k, 'rendercolor'))[0] / 255) ** 2.2, 0); expect(sum).toBeLessThan(lone ** 2.2 * 1.1);
  for (const k of row) expect(+of(k, 'OuterMaxDist')).toBeLessThanOrEqual(1200);
});
test('spotlights in a lamp get a shaft, unless something may switch them', () => {
  const T = shafts(b, scene()); expect(T.length).toBeGreaterThan(1); for (const k of T) { expect(of(k, 'classname')).toBe('point_spotlight'); expect(nums(of(k, 'angles'))[0]).toBeCloseTo(90, 0); }
  const d = new TextDecoder().decode(b.lumps[LUMP.ENTITIES].data), named = withLumps(b, { [LUMP.ENTITIES]: { data: new TextEncoder().encode(d.replaceAll('"classname" "light_spot"', '"classname" "light_spot"\n"targetname" "x"')) } });
  expect(shafts(named, scene(named))).toEqual([]);
});
test('the map keeps its own things and stays under what a game can hold', () => {
  const s = scene(), r = withHalos(b, s), E = entities(readBSP(writeBSP(r.bsp))), had = entities(b).length; expect(E.length).toBe(had + r.glows + r.shafts); expect(E.slice(0, had)).toEqual(entities(b)); expect(get(E[had], 'classname')).toBe('env_lightglow');
  const full = text(b, '{\n"classname" "info_target"\n}\n'.repeat(1400)); expect(withHalos(full, s)).toEqual({ bsp: full, glows: 0, shafts: 0 });
});
test('small plants are measured at the middle of their picture', () => {
  // One kind of picture from 20 above to 4 below the ground, and three plants in two leaves.
  const d = new Uint8Array(4 + 4 + 32 + 4 + 3 * 52), v = new DataView(d.buffer); v.setInt32(4, 1, true); v.setFloat32(12, 20, true); v.setFloat32(20, -4, true); v.setInt32(40, 3, true);
  [[0, 0, 10, 5, 1, 1], [8, 0, 10, 6, 1, 2], [16, 0, 10, 5, 0, 1]].forEach(([x, y, z, leaf, type, scale], i) => { const o = 44 + i * 52; v.setFloat32(o, x, true); v.setFloat32(o + 4, y, true); v.setFloat32(o + 8, z, true); v.setUint16(o + 26, leaf, true); v.setUint8(o + 44, type); v.setFloat32(o + 48, scale, true); });
  const add = (data: Uint8Array, version = 4) => withGame(b, [...readGame(b).filter((x) => x.id !== 'dprp'), { id: 'dprp', flags: 0, version, data }]), p = plantsOf(add(d))!;
  expect([...p.at]).toEqual([0, 0, 18, 8, 0, 26, 16, 0, 14]); expect(p.groups.map((g) => [...g])).toEqual([[0, 2], [1]]);
  expect(plantsOf(b)).toBeNull(); expect(plantsOf(add(d, 3))).toBeNull(); expect(plantsOf(add(d.subarray(0, 180)))).toBeNull();
  expect(missingFrom(add(d), [], true).length).toBeLessThan(missingFrom(add(d), []).length);
});
