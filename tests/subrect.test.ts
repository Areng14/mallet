import { expect, test } from 'vitest';
import { cutOf, cutOut, readVMT } from '../src/core/vmt';

const FILES: Record<string, string> = { 'materials/decals/sheet.vmt': '"DecalModulate" { "$basetexture" "Decals/sheet" "$decal" 1 "$translucent" 1 }' }, read = async (p: string) => FILES[p] ?? null;
test('a cut-out is drawn like its sheet, in its own size', async () => {
  const v = await readVMT('"Subrect" { "$Material" "decals/sheet" "$Pos" "384 128" "$Size" "128 64" "$decalscale" 0.10 }', read);
  expect(v).toMatchObject({ shader: 'decalmodulate', translucent: true, base: 'decals/sheet#384,128,128,64', decalScale: 0.1 }); expect(cutOf(v.base!)).toEqual({ path: 'decals/sheet', rect: [384, 128, 128, 64] }); expect(cutOf('a/b')).toEqual({ path: 'a/b' });
});
test('a cut-out without its sheet stays empty', async () => { expect((await readVMT('Subrect { $Material decals/none $Pos "0 0" $Size "8 8" }', read)).base).toBeUndefined(); expect((await readVMT('Subrect { $Material decals/sheet }', read)).base).toBeUndefined(); });
test('the right pixels are taken, also from a smaller copy', () => {
  const px = new Uint8Array(4 * 4 * 4); for (let i = 0; i < 16; i++) px[i * 4] = i;
  const reds = (r: { data: Uint8Array }) => [...r.data].filter((_, i) => i % 4 === 0); expect(reds(cutOut(px, 4, 4, [4, 4], [2, 1, 2, 2]))).toEqual([6, 7, 10, 11]); const half = cutOut(px, 4, 4, [8, 8], [4, 0, 4, 4]); expect([half.width, half.height, ...reds(half)]).toEqual([2, 2, 2, 3, 6, 7]); expect(cutOut(px, 4, 4, [4, 4], [9, 9, 5, 5]).data.length).toBe(4);
});
