import { expect, test } from 'vitest';
import { readVMT } from '../src/core/vmt';
const read = (t: string) => readVMT(t, async () => null);
test('reads relief and reflections, preferring the high range picture', async () => {
  const v = await read('LightmappedGeneric { $basetexture "a/b" $bumpmap "a\\b_height-ssbump" $ssbump 1 $ssbumpmathfix 1 $envmap "metal/env" hdr { $envmap "metal/env_hdr" } $envmaptint "[.2 .2 .2 ]" $envmapcontrast 1 $envmapsaturation .2 $envmaplightscale .6 $normalmapalphaenvmapmask 1 }');
  expect(v.bump).toEqual({ tex: 'a/b_height-ssbump', self: true, fix: true });
  expect(v.env).toMatchObject({ tex: 'metal/env_hdr', tint: [0.2, 0.2, 0.2], contrast: 1, saturation: 0.2, light: 0.6, mask: 'bump' });
});
test('leaves out what only exists in a compiled map', async () => {
  const v = await read('VertexLitGeneric { $basetexture a $envmap env_cubemap $bumpmap b $nodiffusebumplighting 1 }');
  expect(v.env).toBeUndefined(); expect(v.bump).toBeUndefined();
});
