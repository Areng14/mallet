import { expect, test } from 'vitest';
import type { Obj, Output } from '../src/core/model';
import { startOf } from '../src/core/start';
import { EXPOSURE } from '../src/view/film';
import { Tone } from '../src/view/tone';

let uid = 0;
const ent = (keys: Record<string, string>, outs: [name: string, target: string, input: string, param?: string][] = []) => ({ kind: 'entity', uid: ++uid, id: uid, keys: Object.entries(keys), outputs: outs.map(([name, target, input, param = '']) => ({ name, target, input, param, delay: '0', times: '-1', sep: ',' }) as Output) }) as unknown as Obj;
const eye = (name: string, flags = '0') => ent({ classname: 'env_tonemap_controller', targetname: name, spawnflags: flags });
const at = (l: Obj[], where: Record<number, [number, number]> = {}, newer = false) => { const t = new Tone(), s = startOf(l, () => null); return { s, go: (x: number, start = s) => t.look(start, [x, 0, 64], (u, p) => !!where[u] && p[0] >= where[u][0] && p[0] <= where[u][1], newer) }; };

test('what the map sets at the start is used, also by class name', () => {
  const e = at([eye(''), ent({ classname: 'logic_auto' }, [['OnMapSpawn', 'env_tonemap_controller', 'SetAutoExposureMax', '1.2'], ['OnMapSpawn', 'env_tonemap_controller', 'SetBloomScale', '0.3'], ['OnMapSpawn', 'env_tonemap_controller', 'SetTonemapRate', '0.5']])]).go(0);
  expect(e).toMatchObject({ max: 1.2, bloom: 0.3, rate: 0.5, min: EXPOSURE.min, fixed: null });
});
test('walking through a trigger changes the exposure, and leaving can put it back', () => {
  const t = ent({ classname: 'trigger_multiple' }, [['OnStartTouch', 'dark', 'Trigger'], ['OnEndTouch', 'eye', 'UseDefaultAutoExposure']]), a = at([eye('eye'), t, ent({ classname: 'logic_relay', targetname: 'dark' }, [['OnTrigger', 'eye', 'SetAutoExposureMax', '6'], ['OnTrigger', 'eye', 'SetAutoExposureMin', '3']])], { [t.uid]: [100, 110] });
  expect(a.go(0).max).toBe(2); expect(a.go(105)).toMatchObject({ min: 3, max: 6 }); expect(a.go(300)).toMatchObject({ min: 0.5, max: 2 });
});
test('fast flight still touches thin triggers, and an edit keeps what was touched', () => {
  const t = ent({ classname: 'trigger_once' }, [['OnTrigger', 'eye', 'SetAutoExposureMax', '7']]), l = [eye('eye'), t], a = at(l, { [t.uid]: [100, 130] });
  a.go(0); expect(a.go(400).max).toBe(7); expect(a.go(400, startOf(l, () => null)).max).toBe(7);
  const b = at(l, { [t.uid]: [100, 130] }); b.go(0); expect(b.go(5000).max).toBe(2);
});
test('the main controller counts, except inside a tonemap trigger', () => {
  const t = ent({ classname: 'trigger_tonemap', TonemapName: 'b' }), a = at([eye('b'), eye('a', '1'), t, ent({ classname: 'logic_auto' }, [['OnMapSpawn', 'a', 'SetAutoExposureMax', '3'], ['OnMapSpawn', 'b', 'SetAutoExposureMax', '9']])], { [t.uid]: [50, 60] });
  expect(a.go(0).max).toBe(3); expect(a.go(55).max).toBe(9); expect(a.go(70).max).toBe(3);
});
test('a set scale holds, one means automatic, and inputs the game lacks do nothing', () => {
  const with1 = (i: string, p: string, newer = false) => at([eye('e'), ent({ classname: 'logic_auto' }, [['OnMapSpawn', 'e', i, p]])], {}, newer).go(0);
  expect(with1('SetTonemapScale', '0.4').fixed).toBe(0.4); expect(with1('BlendTonemapScale', '0.6 10').fixed).toBe(0.6); expect(with1('SetTonemapScale', '1').fixed).toBeNull();
  expect(with1('SetTonemapPercentBrightPixels', '10').bright).toBe(2); expect(with1('SetTonemapPercentBrightPixels', '10', true).bright).toBe(10);
});
test('a trigger that starts switched off does nothing', () => { const t = ent({ classname: 'trigger_multiple', StartDisabled: '1' }, [['OnTrigger', 'eye', 'SetAutoExposureMax', '7']]); expect(at([eye('eye'), t]).s.rooms).toHaveLength(0); });
