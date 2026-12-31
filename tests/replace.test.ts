import { expect, it } from 'vitest';
import { findProblems } from '../src/core/check';
import { Doc, newEntity } from '../src/core/doc';
import { readPortals } from '../src/core/portals';
import { modelsOf, replaceMaterial, replaceModel, replaceText } from '../src/core/replace';
import { buildShape } from '../src/core/shapes';

const box = () => buildShape('box', { min: [0, 0, 0], max: [64, 64, 64] }, { sides: 8, wall: 8, arc: 180, steps: 4, facing: 0 }, 'Metal\\Wall_A')[0];
it('replaces materials whole or in part, on faces and overlays', () => {
  const o = newEntity([['classname', 'info_overlay'], ['material', 'metal/wall_b']]), l = [box(), o];
  expect(replaceMaterial(l, { find: 'metal/wall_a', to: 'x', part: false }).count).toBe(6); expect(replaceMaterial(l, { find: 'metal/wall', to: 'x', part: false }).count).toBe(0);
  const r = replaceMaterial(l, { find: 'metal/', to: 'glass/', part: true }); expect(r.count).toBe(7); expect((r.objects[0] as ReturnType<typeof box>).sides[0].material).toBe('glass/wall_a');
  expect(replaceMaterial(l, { find: ' ', to: 'x', part: true }).count).toBe(0);
});
it('replaces text in entities but never the class', () => {
  const e = { ...newEntity([['classname', 'door_a'], ['targetname', 'door_a'], ['message', 'the door_a']]), outputs: [{ name: 'OnOpen', target: 'door_a', input: 'Close', param: '', delay: 0, times: -1 }] } as unknown as ReturnType<typeof newEntity>;
  expect(replaceText([e], { find: 'door_a', to: '$&', part: false }, 'all').count).toBe(2); expect(replaceText([e], { find: 'DOOR_A', to: 'b', part: true }, 'all').count).toBe(3); expect(replaceText([e], { find: 'door_a', to: 'b', part: true }, 'outputs').objects[0].keys).toEqual(e.keys);
  expect(replaceText([e], { find: 'door_a', to: '$&', part: false }, 'keys').objects[0].keys[1][1]).toBe('$&');
});
it('reads portals', () => { expect(readPortals('PRT1\n2\n1\n4 0 1 (0 0 0 ) (64 0 0 ) (64 0 64 ) (0 0 64 ) \n')).toEqual([[[0, 0, 0], [64, 0, 0], [64, 0, 64], [0, 0, 64]]]); expect(readPortals('nope')).toEqual([]); });
it('swaps models wherever they are named and finds doubles', () => {
  const p = (at: string, name: string, x = 'props/a.mdl') => newEntity([['classname', 'prop_static'], ['origin', at], ['targetname', name], ['model', 'models\\' + x]]), r = replaceModel([p('0 0 0', 'a'), p('9 0 0', 'b', 'props/b.mdl')], { find: 'models/props/a.mdl', to: 'models/c.mdl', part: false });
  expect(r.count).toBe(1); expect(r.objects[0].keys[3][1]).toBe('models/c.mdl'); expect(modelsOf([p('0 0 0', ''), p('1 1 1', '')])).toEqual(['models/props/a.mdl']);
  const d = new Doc(); d.edit('x', (t) => { for (const s of [box(), box()]) t.add(s); for (const e of [p('0 0 0', 'a'), p('0 0 0', 'b'), p('0 0 8', 'c'), p('0 0 0', 'd', 'props/b.mdl')]) t.add(e); });
  const l = findProblems(d, { fgd: null, hasMaterial: () => true, hasModel: () => true, missingInstance: () => false }).filter((x) => x.fix?.name === 'Delete the copies'); expect(l).toHaveLength(1); expect(l[0].uids).toHaveLength(2); l[0].fix!.run(); expect(d.objects.size).toBe(4);
});
