import { expect, test } from 'vitest';
import { levelAt, meanOf, shineOf } from '../src/core/flicker';
import { type Entity, keyOf, type Obj, type Output } from '../src/core/model';
import { screensOf } from '../src/core/monitors';
import { startOf } from '../src/core/start';
import { begun, wearOf } from '../src/core/wear';
import { readLight, readProjected } from '../src/view/lights';

let uid = 0;
type Out = [name: string, target: string, input: string, param?: string, delay?: string];
const ent = (keys: Record<string, string>, outs: Out[] = []): Entity => ({ kind: 'entity', uid: ++uid, id: uid, keys: Object.entries(keys), outputs: outs.map(([name, target, input, param = '', delay = '0']) => ({ name, target, input, param, delay, times: '-1', sep: ',' }) as Output), ed: { visgroups: [], shown: true, extra: [] }, extra: [], hidden: false } as unknown as Entity);
const auto = (...o: Out[]) => ent({ classname: 'logic_auto' }, o), told = (l: Obj[]) => startOf(l, () => null).told;
const shown = (l: Obj[]) => screensOf(l, () => null);
const lamp = (k: Record<string, string> = {}) => ent({ classname: 'light', origin: '0 0 0', _light: '255 255 255 200', _quadratic_attn: '1', ...k });

test('a light changes by its appearance, a letter for each tenth of a second', () => {
  expect(shineOf(lamp())).toEqual({ level: 1 }); expect(shineOf(lamp({ style: '4' }))).toEqual({ level: 1, beat: 'mamamamamama' });
  expect(levelAt('maz', 0)).toBe(1); expect(levelAt('maz', 0.15)).toBe(0); expect(levelAt('maz', 0.25)).toBeCloseTo(25 / 12); expect(levelAt('maz', 0.31)).toBe(1); expect(meanOf('ma')).toBe(0.5);
  const slow = readLight(lamp({ style: '2' }))!, calm = readLight(lamp())!; expect(slow.color).toEqual(calm.color); expect(slow.radius).toBeGreaterThan(calm.radius); expect(calm.beat).toBeUndefined();
});
test('only lights with a name have a pattern of their own', () => {
  expect(shineOf(lamp({ pattern: 'az' }))).toEqual({ level: 1 }); expect(shineOf(lamp({ pattern: 'az', targetname: 'l' }))).toEqual({ level: 1, beat: 'az' });
  expect(shineOf(lamp({ pattern: 'gg', targetname: 'l' }))).toEqual({ level: 0.5 }); expect(readLight(lamp({ pattern: 'gg', targetname: 'l' }))!.color[0]).toBeCloseTo(readLight(lamp())!.color[0] / 2);
  expect(shineOf(lamp({ pattern: 'aaa', targetname: 'l' }))).toBeNull(); expect(readProjected(ent({ classname: 'env_projectedtexture', origin: '0 0 0', style: '10' }))!.beat).toBeTruthy();
});
test('logic that runs at the start switches and changes lights', () => {
  const a = lamp({ targetname: 'a', spawnflags: '1' }), b = lamp({ targetname: 'b' }), c = lamp({ targetname: 'c', spawnflags: '1' }), l = [a, b, c, auto(['OnMapSpawn', 'a', 'TurnOn'], ['OnMapSpawn', 'b', 'TurnOff'], ['OnMapSpawn', 'c', 'SetPattern', 'mam'])], t = told(l);
  expect(readLight(a)).toBeNull(); expect(readLight(a, undefined, t.get(a.uid))).not.toBeNull(); expect(readLight(b, undefined, t.get(b.uid))).toBeNull(); expect(readLight(c, undefined, t.get(c.uid))!.beat).toBe('mam');
  // The light entity itself is still there.
  expect(startOf(l, () => null).on.has(b.uid)).toBe(false);
});
test('props take the skin and animation that they are told at the start', () => {
  const p = (k = {}) => ent({ classname: 'prop_dynamic', targetname: 'p', model: 'models/a.mdl', skin: '1', ...k }), after = (e: Entity, ...o: Out[]) => { const w = wearOf(begun(e, told([e, auto(...o)]).get(e.uid))); return [w.skin, w.anim, !!w.hold]; };
  expect(after(p(), ['OnMapSpawn', 'p', 'Skin', '3'])).toEqual([3, undefined, false]);
  expect(after(p(), ['OnMapSpawn', 'p', 'SetAnimation', 'open'])).toEqual([1, 'open', true]);
  expect(after(p({ DefaultAnim: 'idle' }), ['OnMapSpawn', 'p', 'SetAnimation', 'open'])).toEqual([1, 'idle', false]);
  expect(after(p({ DefaultAnim: 'idle', HoldAnimation: '1' }), ['OnMapSpawn', 'p', 'SetAnimation', 'open'])).toEqual([1, 'open', true]);
  expect(after(p({ DefaultAnim: 'idle' }), ['OnMapSpawn', 'p', 'SetDefaultAnimation', 'spin'])).toEqual([1, 'spin', false]);
  // What happens later, or only when a player does something, is not how the map starts.
  expect(after(p(), ['OnMapSpawn', 'p', 'Skin', '3', '4'], ['OnTrigger', 'p', 'Skin', '2'])).toEqual([1, undefined, false]);
  const e = p(); expect(begun(e, undefined)).toBe(e); expect(keyOf(e, 'skin')).toBe('1');
});
test('a monitor shows the camera that is linked to it', () => {
  const cam = (n: string, k = {}) => ent({ classname: 'point_camera', targetname: n, origin: '10 0 0', angles: '0 90 0', FOV: '60', ...k }), screen = ent({ classname: 'prop_dynamic', targetname: 'tv', origin: '5 5 5' }), link = ent({ classname: 'info_camera_link', targetname: 'link', target: 'tv', PointCamera: 'c1' });
  expect(shown([cam('c1'), screen])).toEqual([]); const [s] = shown([cam('c1'), screen, link]); expect(s.at).toEqual([5, 5, 5]); expect(s.cam.fov).toBe(60); expect(s.cam.way[1]).toBeCloseTo(1); expect(s.cam.fog).toBeNull();
  expect(shown([cam('c1', { spawnflags: '1' }), screen, link])).toEqual([]);
  const l = [cam('c1'), cam('c2', { origin: '99 0 0', spawnflags: '1' }), screen, link, auto(['OnMapSpawn', 'link', 'SetCamera', 'c2'], ['OnMapSpawn', 'c2', 'SetOn'])]; expect(screensOf(l, () => null, told(l))[0].cam.at).toEqual([99, 0, 0]);
});
test('monitors work inside instances', () => {
  const kids = [ent({ classname: 'point_camera', targetname: 'c', origin: '10 0 0' }), ent({ classname: 'prop_dynamic', targetname: 'tv' }), ent({ classname: 'info_camera_link', target: 'tv', PointCamera: 'c' })];
  const [s] = screensOf([ent({ classname: 'func_instance', targetname: 'i', origin: '0 0 100', angles: '0 90 0' })], () => kids); expect(s.at).toEqual([0, 0, 100]); expect(s.cam.at.map(Math.round)).toEqual([0, 10, 100]); expect(s.cam.uid).toBeNull();
});
