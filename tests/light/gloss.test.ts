import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { faces, LUMP, readBSP, readPak, texdatas, texinfos, texNames, writeBSP } from '../../src/core/bsp';
import { type KV, parseKV, writeKV } from '../../src/core/kv';
import { ABOVE, GLASS, glassy, gleam, glossy, type GlossMaterial, withGloss } from '../../src/light/gloss';
import { faceFrames } from '../../src/light/luxels';

const mat = (text: string): GlossMaterial => { const [k] = parseKV(text); return { shader: k.key.toLowerCase(), kids: k.kids! }; }, val = (l: KV[] | null, k: string) => l?.find((x) => x.key.toLowerCase() === k)?.value;
const BLACK = 'LightmappedGeneric { $basetexture a $envmap "metal/black_wall_envmap_002a" hdr { $envmap "metal/black_wall_envmap_002a_hdr" } $envmaptint "[.2 .2 .2]" $normalmapalphaenvmapmask 1 "%noportal" 1 }', WHITE = 'LightmappedGeneric { $basetexture b $detail d $detailblendmode 10 }';

test('a black wall reflects its room instead of the stock picture, also in HDR, and stays what it is', () => {
  const k = glossy('metal/black_wall_metal_002a', mat(BLACK), 'maps/m/c0_0_0'); expect(val(k, '$envmap')).toBe('maps/m/c0_0_0'); expect(writeKV(k!).join()).not.toContain('black_wall_envmap'); expect(val(k, '%noportal')).toBe('1'); expect(val(k, '$normalmapalphaenvmapmask')).toBe('1');
});
test('clean white walls shine, dirty ones do not', () => {
  const at = (n: number) => Number(/[\d.]+/.exec(val(glossy('tile/white_wall_tile002a', mat(WHITE), 'c', n), '$envmaptint') ?? '0')![0]); expect(at(0.85)).toBeGreaterThan(at(0.6)); expect(at(0.6)).toBeGreaterThan(0); expect(at(0.45)).toBe(0);
  expect(val(glossy('tile/white_wall_tile002a', mat(WHITE), 'c', 0.85), '$detail')).toBeUndefined();
});
test('ceilings reflect less than walls', () => {
  const at = (much: number) => Number(/[\d.]+/.exec(val(glossy('metal/black_wall_metal_002a', mat(BLACK), 'c', 1, much), '$envmaptint')!)![0]); expect(at(ABOVE)).toBeCloseTo(at(1) * ABOVE, 2); expect(ABOVE).toBeLessThan(1);
});
test('what is rough, see-through, moving or of another kind is left alone', () => {
  const no = (n: string, t: string) => expect(glossy(n, mat(t), 'c')).toBeNull();
  no('concrete/wall', WHITE); no('tile/white_a', 'LightmappedGeneric { $translucent 1 }'); no('tile/white_a', 'LightmappedGeneric { $alphatest 1 }'); no('tile/white_a', 'LightmappedGeneric { Proxies { x { a b } } }'); no('tile/white_a', 'UnlitGeneric { $basetexture b }'); no('tile/white_a', 'LightmappedGeneric { $selfillum 1 }');
});
test('glass reflects its room instead of the stock wall, and stays see-through', () => {
  const G = 'LightmappedGeneric { $basetexture g $envmap "metal/black_wall_envmap_002a_hdr" $envmapmask k $envmapsaturation .1 $envmaptint "[ .1 .2 .3 ]" $translucent 1 }', k = glassy('glass/glasswindow_frosted', mat(G), 'maps/m/c0_0_0');
  expect(val(k, '$envmap')).toBe('maps/m/c0_0_0'); expect(val(k, '$translucent')).toBe('1'); expect(val(k, '$envmapmask')).toBe('k'); expect(val(k, '$envmaptint')).toBe(`[ ${[0.1, 0.2, 0.3].map((v) => Math.round(v * GLASS * 1000) / 1000).join(' ')} ]`);
  // Glass with a cubemap already reflects its room, and grates are no glass.
  expect(glassy('glass/a', mat('LightmappedGeneric { $envmap env_cubemap $translucent 1 }'), 'c')).toBeNull(); expect(glassy('metal/grate', mat(G), 'c')).toBeNull(); expect(glassy('glass/a', mat('LightmappedGeneric { $translucent 1 }'), 'c')).toBeNull();
});
test('lamps are brighter in what is reflected, coloured signs are not', () => { const g = gleam(Float32Array.of(1, 1, 1, 0, 1, 1)); expect([...g]).toEqual([4, 4, 4, 0, 1, 1]); });
test('a map with it reads back, keeps its light and shape, and only its materials are new', () => {
  const b = readBSP(readFileSync(path.join(import.meta.dirname, 'maps/p2_lamps.bsp'))), had = texNames(b), spots = [{ at: [0, 0, 64] as [number, number, number], file: 'materials/maps/room/c0_0_64.hdr.vtf' }];
  const r = withGloss(b, 'Room', spots, () => mat(BLACK), (m) => writeKV([{ key: m.shader, kids: m.kids }]).join('\n')), o = readBSP(writeBSP(r.bsp)), names = texNames(o), T = texinfos(o), T0 = texinfos(b), F0 = faces(b), pak = new Map(readPak(o).map((f) => [f.name, f.data]));
  expect(r.surfaces).toBeGreaterThan(0); expect(names.slice(0, had.length)).toEqual(had); expect(texdatas(o).length).toBe(names.length); expect(names.length).toBeGreaterThan(had.length);
  for (const n of names.slice(had.length)) { expect(n).toMatch(/^maps\/room\/.*_0_0_64_gc?$/); const v = mat(new TextDecoder().decode(pak.get(`materials/${n}.vmt`)!)); expect(val(v.kids, '$envmap')).toBe('maps/room/c0_0_64'); }
  const frames = faceFrames(b, had); let changed = 0; faces(o).forEach((f, i) => { expect({ ...f, texinfo: 0 }).toEqual({ ...F0[i], texinfo: 0 }); const t = T[f.texinfo], u = T0[F0[i].texinfo]; if (!t || !u) return; expect({ ...t, texdata: 0 }).toEqual({ ...u, texdata: 0 }); if (t.texdata !== u.texdata) { changed++; expect(frames[i]!.normal[2], 'floors stay as they are, or they look wet').toBeLessThanOrEqual(0.7); } }); expect(changed).toBe(r.surfaces);
  o.lumps.forEach((l, i) => { if (!([LUMP.FACES, LUMP.FACES_HDR, LUMP.TEXINFO, LUMP.TEXDATA, LUMP.TEXDATA_STRING_DATA, LUMP.TEXDATA_STRING_TABLE, LUMP.PAKFILE, LUMP.GAME] as number[]).includes(i)) expect(Buffer.compare(l.data, b.lumps[i].data), `lump ${i}`).toBe(0); });
  expect(withGloss(b, 'Room', [], () => mat(BLACK), String).bsp).toBe(b);
});
