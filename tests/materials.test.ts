import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import zlib from 'node:zlib';
import { P2CE } from './util';
import { findGames } from '../electron/games';
import { Content } from '../electron/content';
import { readVMT } from '../src/core/vmt';
import { drawnAs, isBlock, readVTF, toRGBA } from '../src/core/vtf';
import type { Game } from '../src/api';

describe.runIf(existsSync(P2CE))('game files', () => {
  let games: Game[], c: Content;
  beforeAll(async () => { games = await findGames(); c = await Content.open(games[0]); }, 60000);
  afterAll(() => c.close());
  const sample = (l: string[], n: number) => l.filter((_, i) => i % Math.max(1, Math.floor(l.length / n)) === 0);
  /** Reads eight at a time: the disk is the slow part. */
  const pool = async <T>(l: T[], f: (x: T) => Promise<void>) => { const q = [...l]; await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) await f(q.pop()!); })); };
  test('materials and textures decode', async () => {
    const read = async (p: string) => (await c.read(`materials/${p.replace(/^materials\//, '')}`.replace(/(\.vmt)?$/, '.vmt')))?.toString('latin1') ?? null;
    let tex = 0, none = 0; const bad: string[] = [], fmts = new Map<number, number>();
    await pool(sample(c.list('materials/', '.vmt'), 1200), async (n) => {
      try {
        const m = await readVMT((await read(n))!, read);
        const b = m.base && await c.read(`materials/${m.base}.vtf`);
        if (!b) { none++; return; }
        const v = await readVTF(b, 1024, (d, m) => m === 93 ? (zlib as any).zstdDecompressSync(d) : zlib.inflateSync(d));
        fmts.set(v.format, (fmts.get(v.format) ?? 0) + 1);
        if (!isBlock(v.format)) toRGBA(v.mips[0], v.format);
        tex++;
      } catch (e) { bad.push(n + ': ' + (e as Error).message); }
    });
    console.log({ tex, none, bad: bad.length }, bad.slice(0, 8), [...fmts]);
    expect(bad.length).toBeLessThan(tex * 0.02);
  }, 60000);
});
test('a material can say how much light it bounces', async () => {
  const none = async () => null;
  expect((await readVMT('LightmappedGeneric { $basetexture "a" $reflectivity "[ .3 0.6 1. ]" }', none)).reflect).toEqual([0.3, 0.6, 1]);
  expect((await readVMT('LightmappedGeneric { $basetexture "a" }', none)).reflect).toBeUndefined();
});
test('reads every way a material can glow', async () => {
  const none = async () => null, read = (s: string) => readVMT(s, none);
  const a = await read('VertexLitGeneric { $basetexture "a" $selfillum 1 $selfillumtint "[0.15 .18 0.25]" $selfillummaskscale 0.9 }');
  expect([a.glow, a.glowTint, a.glowGain]).toEqual([true, [0.15, 0.18, 0.25], 0.9]);
  expect((await read('VertexLitGeneric { $basetexture "a" $envmapmask "m" $selfillum_envmapmask_alpha 1 }')).glowEnv).toBe('m');
  expect((await read('LightmappedGeneric { $basetexture "a" $detail "d" $detailblendmode 5 $detailscale 1 $detailblendfactor ".45" }')).over).toEqual({ tex: 'd', scale: 1, gain: 0.45 });
  expect((await read('LightmappedGeneric { $basetexture "a" $detail "d" $detailscale 1 }')).over).toBeUndefined();
});
test('an entity color only reaches the part the material allows', async () => {
  const of = async (s: string) => (await readVMT(s, async () => null))?.tintOnly;
  expect(await of('VertexLitGeneric\n{\n$basetexture "a"\n$blendtintbybasealpha 1\n}')).toBe('alpha');
  expect(await of('VertexLitGeneric\n{\n$basetexture "a"\n$blendtintbybasealpha 0\n}')).toBe(undefined);
  expect(await of('VertexLitGeneric\n{\n$basetexture "a"\n$allowdiffusemodulation 0\n}')).toBe('none');
  expect(await of('LightmappedGeneric\n{\n$basetexture "a"\n}')).toBe(undefined);
});
test('cutouts and textures say how they are drawn', async () => {
  const cut = async (t: string) => (await readVMT(`LightmappedGeneric { $basetexture "a" $alphatest 1 ${t} }`, async () => null)).cut;
  expect([await cut(''), await cut('$alphatestreference 0'), await cut('$alphatestreference .2'), await cut('$alphatestreference "0.75"')]).toEqual([0.5, 0.5, 0.2, 0.75]);
  expect(drawnAs(0x2300)).toEqual({ point: false, clampS: false, clampT: false, flat: true }); expect(drawnAs(0x5)).toEqual({ point: true, clampS: true, clampT: false, flat: false });
});
