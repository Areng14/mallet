import { expect, test } from 'vitest';
import { carveOut } from '../src/core/carve';
import { decalPicture } from '../src/core/decal';
import { Doc, newEntity } from '../src/core/doc';
import type { Vec3 } from '../src/core/math';
import type { Entity, Solid } from '../src/core/model';
import { under, upright } from '../src/core/overlay';
import { buildShape } from '../src/core/shapes';
import { follow } from '../src/core/signal';
import { geoOf } from '../src/core/solid';
import { makeTerrain } from '../src/core/terrain';

const box = (min: Vec3, max: Vec3, m = 'dev/a') => buildShape('box', { min, max }, { sides: 8, wall: 8, arc: 180, steps: 4, facing: 0 } as never, m)[0];
const top = (s: Solid) => geoOf(s).planes.findIndex((p) => p.n[2] > 0.99);
/** Ground whose middle and edges are all 100 units up. */
const raised = () => { const s = box([0, 0, 0], [256, 256, 16]), i = top(s), t = makeTerrain(s, i); return { ...t, sides: t.sides.map((x, k) => (k === i ? { ...x, disp: { ...x.disp!, normals: x.disp!.normals.map(() => [0, 0, 1] as Vec3), distances: x.disp!.distances.map(() => 100) } } : x)) }; };

test('overlays find black and white walls, but no other tool walls', () => {
  for (const [m, n] of [['tools/toolsblack', 1], ['TOOLS/TOOLSWHITE', 1], ['tools/toolsnodraw', 0], ['dev/a', 1]] as const) {
    const d = new Doc(); d.edit('x', (t) => { t.add(box([0, 0, 0], [128, 128, 16], m)); });
    expect(under({ o: [64, 64, 16], n: [0, 0, 1], ...upright([0, 0, 1]), pts: [[-8, -8], [-8, 8], [8, 8], [8, -8]], tu: [0, 1], tv: [1, 0], material: 'a', sides: [], order: 0 }, d), m).toHaveLength(n);
  }
});
test('a decal sticks to raised terrain, and not to where the flat face was', () => {
  const d = new Doc(); d.edit('x', (t) => { t.add(raised()); });
  expect(decalPicture([100, 100, 116], 'a', [32, 32], d)?.sides).toHaveLength(1); expect(decalPicture([100, 100, 16], 'a', [32, 32], d)).toBeNull();
});
test('terrain of any detail gets light samples the game can hold', () => {
  const s = box([0, 0, 0], [4096, 512, 16]), i = top(s);
  for (const p of [2, 3, 4]) { const x = makeTerrain(s, i, p).sides[i]; expect(x.disp!.power).toBe(p); expect(x.lightmap).toBe(41); }
});
test('a hole keeps the black walls of what cut it', () => {
  const l = carveOut(box([0, 0, 0], [128, 128, 128]), [box([32, 32, -8], [96, 96, 136], 'tools/toolsblack')]) as Solid[];
  expect(l.length).toBeGreaterThan(1); expect(l.some((s) => s.sides.some((x) => /toolsblack/i.test(x.material)))).toBe(true);
});
test('a signal goes through the proxy of an instance', () => {
  const d = new Doc(), out = (name: string, target: string, input: string) => ({ name, target, input, param: '', delay: '0', times: '-1', sep: '\x1b' as const }); let u = 0, last = 0;
  d.edit('x', (t) => {
    const e = (cls: string, n: string, outputs: Entity['outputs']) => t.add({ ...newEntity([['classname', cls], ['targetname', n]]), outputs } as Entity).uid;
    u = e('logic_relay', 'start', [out('OnTrigger', 'px', 'OnProxyRelay2')]); e('func_instance_io_proxy', 'px', [out('OnProxyRelay1', 'wrong', 'Trigger'), out('OnProxyRelay2', 'right', 'Trigger')]);
    e('logic_relay', 'wrong', []); last = e('logic_relay', 'right', []);
  });
  expect(follow(d, { uid: u, output: 'OnTrigger' }).hits.map((h) => h.to)).toEqual([expect.any(Array), [last]]);
});
