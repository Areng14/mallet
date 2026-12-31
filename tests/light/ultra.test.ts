import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { faces, LUMP, readBSP, texinfos, writeBSP } from '../../src/core/bsp';
import { finer, finerParts } from '../../src/core/finer';
import { keyOf } from '../../src/core/model';
import { readVMT } from '../../src/core/vmt';
import { hullSolid } from '../../src/core/solid';
import { apart, coarsen, shrink } from '../../src/light/coarse';
import { fillFile } from '../../src/light/cubes';
import { decalAt } from '../../src/light/decals';
import { type FaceLight, readLight, writeLight } from '../../src/light/lightmap';
import { richer } from '../../src/light/light';
import { faceFrames, luxelPos } from '../../src/light/luxels';
import { readScene } from '../../src/light/scene';
import { maskOf } from '../../src/light/veil';

const open = (n: string) => readBSP(readFileSync(path.join(import.meta.dirname, 'maps', n)));
/** Light on every face from a function of the place it is at. */
const paint = (b: ReturnType<typeof open>, f: (p: number[]) => number): FaceLight[] => { const fr = faceFrames(b, []); return readLight(b, 'ldr').map((l) => { const rgb = new Float32Array(l.w * l.h * l.sets * 3); for (let i = 0; i < rgb.length; i++) { const k = Math.floor(i / 3) % (l.w * l.h); rgb[i] = f(luxelPos(fr[l.face]!, k % l.w, Math.floor(k / l.w))); } return { ...l, styles: [{ ...l.styles[0], rgb }] }; }); };

test('a slope survives a coarser grid, also past the edge, and a sharp line does not', () => {
  const w = 11, h = 7, slope = Float32Array.from({ length: w * h * 3 }, (_, i) => 50 + (Math.floor(i / 3) % w) * 3 + Math.floor(i / 3 / w) * 2), line = Float32Array.from({ length: w * h * 3 }, (_, i) => (Math.floor(i / 3) % w) < 5 ? 10 : 200);
  const s = shrink(slope, w, h, 1, 4, [-2, -1], 4, 3); expect(apart(slope, w, h, 1, s, 4, [-2, -1], 4, 3).worst).toBeLessThan(1e-3);
  expect(apart(line, w, h, 1, shrink(line, w, h, 1, 4, [-2, -1], 4, 3), 4, [-2, -1], 4, 3).worst).toBeGreaterThan(0.2);
});
test('even faces are kept coarse, and their luxels stay where they were', () => {
  const b = open('p2_shadow.bsp'), light = paint(b, (p) => 60 + p[0] * 0.01), fr = faceFrames(b, []), r = coarsen(b, 'ldr', light, fr), out = readBSP(writeBSP(writeLight(r.bsp, 'ldr', r.light))), now = faceFrames(out, []), F = faces(out), T = texinfos(out);
  expect(r.kept).toBeLessThan(light.length / 2); expect(r.light.reduce((n, l) => n + l.w * l.h, 0)).toBeLessThan(light.reduce((n, l) => n + l.w * l.h, 0) / 2);
  for (const l of readLight(out, 'ldr')) for (const k of [0, l.w * l.h - 1]) { const p = luxelPos(now[l.face]!, k % l.w, Math.floor(k / l.w)); expect(Math.abs(l.styles[0].rgb[k * 3] - 60 - p[0] * 0.01)).toBeLessThan(1.5); }
  F.forEach((f, i) => { const f0 = faces(b)[i], t0 = texinfos(b)[f0.texinfo], t = T[f.texinfo]; expect([t.flags, t.texdata, ...t.tex]).toEqual([t0.flags, t0.texdata, ...t0.tex]); for (const p of now[i]?.poly ?? []) if (f.lightofs >= 0 && f.texinfo !== f0.texinfo) for (const a of [0, 1]) { const s = p[0] * t.light[a * 4] + p[1] * t.light[a * 4 + 1] + p[2] * t.light[a * 4 + 2] + t.light[a * 4 + 3] - f.mins[a]; expect(s).toBeGreaterThan(-0.02); expect(s).toBeLessThan(f.size[a] + 0.02); } });
});
test('faces with shadows keep the fine grid, until there is no room', () => {
  const b = open('p2_shadow.bsp'), light = paint(b, (p) => (Math.floor((p[0] + p[1] + p[2]) / 40) & 1 ? 200 : 5)), fr = faceFrames(b, []);
  const all = coarsen(b, 'ldr', light, fr); expect(all.kept).toBeGreaterThan(light.length / 2);
  expect(coarsen(b, 'ldr', light, fr, 4, 1000).kept).toBeLessThan(all.kept);
  expect(all.bsp.lumps[LUMP.LIGHTING].data).toBe(b.lumps[LUMP.LIGHTING].data);
});
test('a finer grid is asked for only where it helps', () => {
  const s = hullSolid([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? 64 : 0, i & 2 ? 64 : 0, i & 4 ? 64 : 0]), undefined, 'metal/a')!, sides = s.sides.map((x, i) => ({ ...x, lightmap: [16, 4, 2, 512, 16, 16][i], material: i === 4 ? 'tools/toolsnodraw' : x.material })), d = { objects: [{ ...s, sides }] } as unknown as Parameters<typeof finer>[0], r = finer(d, 4), o = r.data.objects[0];
  expect(r.sides).toBe(2); expect(o.kind === 'solid' && o.sides.map((x) => x.lightmap)).toEqual([4, 4, 2, 512, 16, 4]); expect(finer(r.data, 4).data).toBe(r.data); expect(s.sides[0].lightmap).toBe(16);
});
test('what textures let through', () => {
  const px = Uint8Array.of(255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 255, 128, 255, 255, 255, 100);
  expect([...maskOf(px, 4, 1, { cut: true })!.data].filter((_, i) => i % 4 === 0)).toEqual([0, 255, 0, 255]);
  const g = maskOf(px, 4, 1, { cut: false })!.data; expect([g[0], g[4]]).toEqual([0, 255]); expect(g[10]).toBeGreaterThan(g[8]);
  expect(maskOf(Uint8Array.of(9, 9, 9, 0), 1, 1, { cut: true })).toBeNull();
  const half = maskOf(px, 4, 1, { cut: true, most: 2 })!; expect([half.w, half.h, half.data[0]]).toEqual([2, 1, 128]);
});
test('see-through faces and parts of props hold back light by their texture, and only when asked', () => {
  const b = open('p2_shadow.bsp'), m = maskOf(Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0), 2, 1, { cut: true })!, names = new Set(readScene(b).faces.map((f) => f.tex)), s = readScene(b, { mask: (n) => (names.has(n) ? m : null) });
  expect(readScene(b).veils.count).toBe(0); expect(s.veils.count).toBeGreaterThan(0); expect(s.veils.uv.length).toBe(s.veils.count * 6); expect(s.occluders.count).toBeLessThan(readScene(b).occluders.count);
});
test('a cubemap file grows to the size asked for, with every smaller copy', () => {
  const head = 88, long = (n: number) => { let k = 0; for (; n; n >>= 1) k += n * n * 48; return k; }, f = new Uint8Array(head + long(32)), v = new DataView(f.buffer); v.setUint32(0, 0x00465456, true); v.setUint32(8, 5, true); v.setUint16(16, 32, true); v.setUint16(18, 32, true); v.setInt32(52, 24, true); v.setUint8(56, 6);
  const asked: number[] = [], out = fillFile(f, (n) => { asked.push(n); return Array.from({ length: 6 }, () => new Float32Array(n * n * 3).fill(1)); }, 64)!, w = new DataView(out.buffer);
  expect(asked).toEqual([64]); expect(out.length).toBe(head + long(64)); expect([w.getUint16(16, true), w.getUint16(18, true), w.getUint8(56)]).toEqual([64, 64, 7]); expect([w.getUint16(head, true), w.getUint16(out.length - 8, true)]).toEqual([0x3c00, 0x3c00]);
  expect(fillFile(f, (n) => Array.from({ length: 6 }, () => new Float32Array(n * n * 3)))!.length).toBe(f.length);
});
test('a sign shows its texture inside its corners and nothing outside', () => {
  const s = { look: { w: 2, h: 1, rgb: new Float32Array(6), alpha: Float32Array.of(0.25, 1) }, at: [10, 0, 0] as [number, number, number], x: [0.1, 0, 0] as [number, number, number], y: [0, 0.5, 0] as [number, number, number], u: [0, 1] as [number, number], v: [0, 1] as [number, number], order: 0 };
  expect(decalAt(s, [12, 1, 0])).toEqual({ k: 0, alpha: 0.25 }); expect(decalAt(s, [18, 1, 0])).toEqual({ k: 1, alpha: 1 }); expect(decalAt(s, [9, 1, 0])).toBeNull(); expect(decalAt(s, [12, 3, 0])).toBeNull();
});
test('instances get copies of their own, also the ones inside others, and the originals stay as they were', () => {
  const wall = hullSolid([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? 64 : 0, i & 2 ? 64 : 0, i & 4 ? 64 : 0]), undefined, 'metal/a')!, use = (file: string) => ({ kind: 'entity', uid: 1, id: 1, keys: [['classname', 'func_instance'], ['file', file]], outputs: [], extra: [], hidden: false });
  type D = Parameters<typeof finer>[0]; const map = (...objects: unknown[]) => ({ objects }) as unknown as D;
  const inner = map({ ...wall, sides: wall.sides.map((x) => ({ ...x, lightmap: 16 })) }), outer = map(use('in.vmf')), logic = map(), held = new Map<string, D | undefined>([['in.vmf', inner], ['out.vmf', outer], ['logic.vmf', logic], ['gone.vmf', undefined]]), main = map(use('out.vmf'), use('logic.vmf'), use('gone.vmf'));
  const r = finerParts(main, held, 4, (n) => `x/${n}.vmf`), file = (d: D, i: number) => { const o = d.objects[i]; return o.kind === 'entity' ? keyOf(o, 'file') : ''; }, part = (n?: string) => r.parts.find((p) => p.name === n)!.data;
  expect(r.parts.length).toBe(2); expect([file(r.data, 1), file(r.data, 2)]).toEqual(['logic.vmf', 'gone.vmf']);
  const deep = part(file(part(file(r.data, 0)), 0)).objects[0]; expect(deep.kind === 'solid' && deep.sides.every((x) => x.lightmap === 4)).toBe(true);
  expect(file(main, 0)).toBe('out.vmf'); expect(file(outer, 0)).toBe('in.vmf');
  const none = map(use('logic.vmf')); expect(finerParts(none, new Map([['logic.vmf', logic]]), 4, String)).toEqual({ data: none, parts: [] });
});
test('coloured glass takes away the other colours, and grey glass only dims', () => {
  const red = maskOf(Uint8Array.of(255, 20, 20, 128), 1, 1, { cut: false })!.data, grey = maskOf(Uint8Array.of(200, 200, 200, 128), 1, 1, { cut: false })!.data;
  expect(red[0]).toBeGreaterThan(red[1] * 5); expect(red[0]).toBeGreaterThan(150); expect(new Set(grey.slice(0, 3)).size).toBe(1);
  expect([...maskOf(Uint8Array.of(255, 255, 255, 255), 1, 1, { cut: false, color: [1, 0.5, 0.2], times: true })!.data.slice(0, 3)]).toEqual([255, 128, 51]);
});
test('the tint of refracting glass is read', async () => {
  const read = async () => null;
  expect((await readVMT('Refract { "$normalmap" "glass/a_normal" "$refracttint" "{255 128 0}" }', read)).through).toEqual({ tint: [1, 128 / 255, 0], tex: undefined });
  expect((await readVMT('LightmappedGeneric { "$basetexture" "a" }', read)).through).toBeUndefined();
});
test('a brush with nothing but glass on it is not solid to light in Ultra', () => {
  const b = open('p2_shadow.bsp'), all = maskOf(Uint8Array.of(0, 0, 0, 100), 1, 1, { cut: false })!, s = readScene(b, { mask: () => all }), n = (x: ReturnType<typeof readScene>) => x.occluders.kind.reduce((a, k) => a + (k === 0 ? 1 : 0), 0);
  expect(n(readScene(b))).toBeGreaterThan(0); expect(n(s)).toBe(0); expect(n(readScene(b, { mask: () => null }))).toBe(n(readScene(b)));
});
test('every quality can have either look, and only Ultra is richer by itself', () => {
  expect([{}, { quality: 'full' }, { quality: 'best' }, { quality: 'best', look: 'valve' as const }, { quality: 'full', look: 'mallet' as const }].map(richer)).toEqual([false, false, true, false, true]);
});
