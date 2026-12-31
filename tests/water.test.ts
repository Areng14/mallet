import { expect, test } from 'vitest';
import { keyOf, type Obj, type Output } from '../src/core/model';
import { startOf } from '../src/core/start';
import { readVMT } from '../src/core/vmt';

let uid = 0;
const ent = (keys: Record<string, string>, outs: [name: string, target: string, input: string, param?: string, delay?: string][] = []): Obj => ({ kind: 'entity', uid: ++uid, id: uid, keys: Object.entries(keys), outputs: outs.map(([name, target, input, param = '', delay = '0']) => ({ name, target, input, param, delay, times: '-1', sep: ',' }) as Output), ed: { visgroups: [], shown: true, extra: [] }, extra: [], hidden: false } as unknown as Obj);
const vmt = (t: string) => readVMT(t, async () => null);

test('the fog a map starts with is found through an instance', () => {
  const map = [ent({ classname: 'logic_auto' }, [['OnMapSpawn', 'ents', 'instance:env_b;Trigger']]), ent({ classname: 'func_instance', targetname: 'ents', file: 'a.vmf' })];
  const inside = [ent({ classname: 'logic_relay', targetname: 'env_a' }, [['OnTrigger', '!player', 'SetFogController', '@fog_a']]), ent({ classname: 'env_tonemap_controller', targetname: '@tone' }),
    ent({ classname: 'logic_relay', targetname: 'env_b' }, [['OnTrigger', '!player', 'SetFogController', '@fog_b'], ['OnTrigger', '@tone', 'SetAutoExposureMax', '5']])];
  const s = startOf(map, (e) => (keyOf(e, 'file') === 'a.vmf' ? inside : null)); expect(s.fog).toBe('@fog_b'); expect(s.eyes.map((e) => [e.name, [...e.told]])).toEqual([['@tone', [['setautoexposuremax', 5]]]]);
});
test('later calls win, and what a player has to trigger does not count', () => {
  const fog = (n: string, when: string, delay = '0'): Parameters<typeof ent>[1] => [[when, '!player', 'SetFogController', n, delay]];
  expect(startOf([ent({ classname: 'logic_auto' }, fog('late', 'OnMapSpawn', '2')), ent({ classname: 'logic_auto' }, fog('early', 'OnMapSpawn')), ent({ classname: 'trigger_once' }, fog('walked', 'OnTrigger')), ent({ classname: 'logic_auto' }, fog('much_later', 'OnMapSpawn', '60'))], () => null).fog).toBe('late');
  // Two relays that keep starting each other come to an end.
  const loop = (a: string, b: string) => ent({ classname: 'logic_relay', targetname: a }, [['OnTrigger', b, 'Trigger']]);
  expect(startOf([ent({ classname: 'logic_auto' }, [['OnMapSpawn', 'a', 'Trigger']]), loop('a', 'b'), loop('b', 'a')], () => null).fog).toBeNull();
});
test('water reads its currents, scum and colour', async () => {
  const v = await vmt('Water { $normalmap a/n $flowmap a/f $flow_noise_texture a/w $flow_worlduvscale .5 $flow_normaluvscale 160 $basetexture a/c $color_flow_uvscale 300 $fogcolor "{58 35 20}" $lightmapwaterfog 1 $reflecttexture _rt_WaterReflection $reflectamount .1 "%tooltexture" a/t }');
  expect(v.water).toMatchObject({ normal: 'a/n', size: 'a/t', flow: { tex: 'a/f', noise: 'a/w', scale: 0.5, size: 160 }, scum: { tex: 'a/c', size: 300 }, lit: true, mirror: { bend: 0.1 } }); expect(v.water!.deep[0]).toBeCloseTo(58 / 255);
  expect((await vmt('LightmappedGeneric { $basetexture a }')).water).toBeUndefined();
});
test('a fine pattern keeps how it is mixed in', async () => {
  expect((await vmt('LightmappedGeneric { $basetexture a $detail "detail\\b" $detailscale 6 $detailblendfactor .35 $detailblendmode 7 }')).detail).toEqual({ tex: 'detail/b', scale: 6, gain: 0.35, mode: 7 });
  expect((await vmt('LightmappedGeneric { $basetexture a $detail b $detailblendmode 5 }')).detail).toBeUndefined();
});
