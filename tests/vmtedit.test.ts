import { expect, test } from 'vitest';
import { colorIn, colorOut, openVMT, setShader, setValue, setValues, valueOf } from '../src/core/vmtedit';
import { readVTF, toRGBA, isBlock, unblock } from '../src/core/vtf';
import { FLAG, getTexture, withFlags, writeVTF } from '../src/core/vtfwrite';

const T = '// made by hand\r\n"LightmappedGeneric"\r\n{\r\n\t"$basetexture" "a/b" // the wall\r\n\t$surfaceprop metal\r\n\t"Proxies"\r\n\t{\r\n\t\t"AnimatedTexture" { "$basetexture" "no" }\r\n\t}\r\n}\r\n';
test('finds the values of the material itself', () => { const r = openVMT(T)!; expect(r.shader).toBe('LightmappedGeneric'); expect(r.values.map((v) => [v.key, v.value])).toEqual([['$basetexture', 'a/b'], ['$surfaceprop', 'metal']]); expect(r.blocks).toEqual(['Proxies']); });
test('changes one value and nothing else', () => { expect(setValue(T, '$BaseTexture', 'c/d')).toBe(T.replace('"a/b"', '"c/d"')); expect(setValue(T, '$surfaceprop', 'glass')).toBe(T.replace(' metal', ' "glass"')); });
test('adds after the last value and takes out whole lines', () => { const a = setValue(T, '$alpha', '0.5'); expect(a).toBe(T.replace('$surfaceprop metal\r\n', '$surfaceprop metal\r\n\t"$alpha" "0.5"\r\n')); expect(setValue(a, '$alpha', null)).toBe(T); });
test('a comment after the last value stays with it', () => { const t = '"X"\n{\n\t"$a" "1" // why\n}\n'; expect(setValue(t, '$b', '2')).toBe('"X"\n{\n\t"$a" "1" // why\n\t"$b" "2"\n}\n'); });
test('works on empty and one-line materials', () => { for (const t of ['"X"\n{\n}\n', '"X" {}', '"X" { "$a" "1" }']) { const r = setValues(t, [['$b', '2'], ['$c', '[1 2 3]']]); expect(openVMT(r)).toBeTruthy(); expect(valueOf(r, '$b')).toBe('2'); expect(valueOf(r, '$c')).toBe('[1 2 3]'); } });
test('cannot be broken by quotes and line breaks', () => { const r = setValue(T, '$a', 'x" }\n"y'); expect(valueOf(r, '$a')).toBe('x }y'); expect(openVMT(r)!.values.length).toBe(3); });
test('half written text is not a material', () => { expect(openVMT('"X" {')).toBeNull(); expect(openVMT('')).toBeNull(); expect(setValue('"X" {', '$a', '1')).toBe('"X" {'); });
test('shader and colors', () => { expect(openVMT(setShader(T, 'UnlitGeneric'))!.shader).toBe('UnlitGeneric'); expect(colorIn('[1 .5 0]')).toEqual([1, 0.5, 0]); expect(colorIn('{255 0 51}')).toEqual([1, 0, 0.2]); expect(colorIn('0.25')).toEqual([0.25, 0.25, 0.25]); expect(colorOut([1, 0.33333, 0])).toBe('[1 0.333 0]'); });
test('full textures come back pixel for pixel', async () => {
  for (const clear of [false, true]) { const px = Uint8Array.from({ length: 16 * 8 * 4 }, (_, i) => (i % 4 === 3 ? (clear ? i % 251 : 255) : (i * 37) % 256)), f = writeVTF(getTexture(px, 16, 8), { full: true, flags: FLAG.normal | FLAG.clampS }), v = await readVTF(f, 4096); expect([v.width, v.height, v.flags & FLAG.normal, v.flags & FLAG.clampS, v.flags & FLAG.alpha]).toEqual([16, 8, FLAG.normal, FLAG.clampS, clear ? FLAG.alpha : 0]); expect(toRGBA(v.mips[0], v.format)).toEqual(px); expect(v.mips.length).toBe(5); }
});
test('flags change without the picture', async () => { const px = new Uint8Array(8 * 8 * 4).fill(255), a = writeVTF(getTexture(px, 8, 8)), b = withFlags(a, FLAG.point), v = await readVTF(b, 4096); expect(v.flags).toBe(FLAG.point); expect(isBlock(v.format)).toBe(true); expect([...unblock(v.mips[0], v.format).slice(0, 4)]).toEqual([255, 255, 255, 255]); const one = await readVTF(writeVTF(getTexture(px, 8, 8), { flags: FLAG.noMips }), 4096); expect(one.mips.length).toBe(1); });
test('blocks for graphics cards count and are changed with the rest', () => {
  const t = 'LightmappedGeneric\n{\n$basetexture "a"\n$detail "low"\nLightmappedGeneric_DX9\n{\n$detail "mid"\n}\nLightmappedGeneric_HDR_DX9\n{\n$detail "hi"\n$bumpmap "n"\n}\nLightmappedGeneric_DX8\n{\n$detail "old"\n}\n}\n';
  expect(valueOf(t, '$detail')).toBe('hi'); expect(valueOf(t, '$bumpmap')).toBe('n'); const r = setValue(t, '$detail', 'new'); expect(r.match(/"new"/g)!.length).toBe(3); expect(r).toContain('"old"');
  expect(setValue(t, '$bumpmap', null)).toBe(t.replace('$bumpmap "n"\n', '')); expect(setValue(t, '$alpha', '1')).toBe(t.replace('"low"\n', '"low"\n"$alpha" "1"\n'));
});
