import { describe, expect, it } from 'vitest';
import { hills } from '../src/core/terrain';
import { programOf, runner } from '../src/core/proxies';
import { parseKV } from '../src/core/kv';
import { readVMT } from '../src/core/vmt';
import type { Vec3 } from '../src/core/math';

const px = (t: string) => parseKV(t), none = async () => null;
describe('terrain bumps', () => {
  it('depend only on the place, stay within bounds and change with the seed', () => {
    let lo = 1, hi = -1, other = 0; for (let x = -1000; x < 1000; x += 37) for (let y = -1000; y < 1000; y += 41) { const p: Vec3 = [x, y, 64], h = hills(p, 256, 5); expect(hills([...p], 256, 5)).toBe(h); lo = Math.min(lo, h); hi = Math.max(hi, h); if (hills(p, 256, 6) !== h) other++; }
    expect(lo).toBeGreaterThanOrEqual(-1); expect(hi).toBeLessThanOrEqual(1); expect(hi - lo).toBeGreaterThan(1); expect(other).toBeGreaterThan(2000);
  });
  it('have no steps', () => { let most = 0; for (let x = 0; x < 2000; x++) most = Math.max(most, Math.abs(hills([x, 10, 0], 256) - hills([x + 1, 10, 0], 256))); expect(most).toBeLessThan(0.05); });
});
describe('materials that change by themselves', () => {
  it('follows sums, waves and single channels', () => {
    const p = programOf(px('Sine { resultVar $a sineperiod 4 sinemin 0 sinemax 2 } Add { srcVar1 $a srcVar2 $one resultVar "$color[1]" }'), new Map([['$one', '1'], ['$color', '[.5 .5 .5]']]))!, f = runner(p);
    expect(f(0).$color![0]).toBe(0.5); expect(f(0).$color![1]).toBeCloseTo(2); expect(f(1).$color![1]).toBeCloseTo(3); expect(f(3).$color![1]).toBeCloseTo(1); expect(f(1)).toEqual(f(1));
  });
  it('leaves out what only the game knows, and all that comes from it', () => {
    expect(programOf(px('PlayerProximity { resultVar $near scale 1 } Multiply { srcVar1 $near srcVar2 $k resultVar $alpha } '), new Map())).toBeUndefined();
    const p = programOf(px('PlayerProximity { resultVar $near } Multiply { srcVar1 $near srcVar2 $k resultVar $alpha } LinearRamp { rate 0.5 resultVar $t } Multiply { srcVar1 $t srcVar2 $two resultVar $selfillummaskscale }'), new Map([['$two', '2']]))!;
    expect(runner(p)(3)).toEqual({ $selfillummaskscale: [3] });
  });
  it('turns a texture around its middle', () => {
    const p = programOf(px('LinearRamp { rate 90 resultVar $r } TextureTransform { centerVar $c rotateVar $r resultVar $basetexturetransform }'), new Map([['$c', '[.5 .5]']]))!, m = runner(p)(1).$basetexturetransform!;
    expect(m[0] * 0.5 + m[1] * 0.5 + m[2]).toBeCloseTo(0.5); expect(m[3] * 0.5 + m[4] * 0.5 + m[5]).toBeCloseTo(0.5); expect(m[1]).toBeCloseTo(-1); expect(m[3]).toBeCloseTo(1);
  });
  it('is left out for materials that stay the same', () => expect(programOf(px('Add { srcVar1 $a srcVar2 $b resultVar $alpha }'), new Map([['$a', '1']]))).toBeUndefined());
});
describe('model materials', () => {
  it('reads light strips, shine tints, turned masks, sway and moved relief', async () => {
    const v = (await readVMT('VertexLitGeneric { $basetexture a $bumpmap b $bumptransform "center .5 .5 scale 2 2 rotate 0 translate 0 0" $lightwarptexture w $phong 1 $phongtint "[1 .5 .2]" $invertphongmask 1 $treesway 1 $treeswayheight 300 $treeswaystrength 4 }', none))!;
    expect(v.ramp).toBe('w'); expect(v.phong).toMatchObject({ tint: [1, 0.5, 0.2], flip: true }); expect(v.sway).toMatchObject({ by: 4, high: 300 }); expect(v.bumpAt?.[0]).toBeCloseTo(2);
    const f = (await readVMT('VertexLitGeneric { $basetexture a $detail d $detailscale "[3 7]" $detailtint "{255 0 51}" $detailtexturetransform "center 0 0 scale 2 4 rotate 0 translate 0 0" $phong 1 $phongwarptexture i $selfillum 1 $selfillumfresnel 1 $selfillumfresnelminmaxexp "[.2 2 3]" }', none))!;
    expect(f.detail).toMatchObject({ scale: 3, tall: 7, tint: [1, 0, 0.2] }); expect(f.detail!.at![0]).toBeCloseTo(2); expect(f.detail!.at![4]).toBeCloseTo(4); expect(f.phong!.warp).toBe('i'); expect(f.glowRim).toEqual([0.2, 2, 3]);
    const g = (await readVMT('LightmappedGeneric { $basetexture a $detail d $detailscale 4 $detailblendmode 5 $selfillumfresnel 1 }', none))!; expect(g.over).toEqual({ tex: 'd', scale: 4, gain: 1 }); expect(g.glowRim).toBeUndefined();
    const w = (await readVMT('VertexLitGeneric { $basetexture a $phong 1 $phongalbedotint 1 $basemapluminancephongmask 1 }', none))!; expect(w.phong).toMatchObject({ tint: 'own', mask: 'bright' }); expect(w.sway).toBeUndefined(); expect(w.ramp).toBeUndefined();
  });
});
