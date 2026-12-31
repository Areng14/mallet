import { expect, test } from 'vitest';
import { changeParts } from '../src/core/finer';
import { keyOf } from '../src/core/model';
import { moving } from '../src/core/moving';
import { type MapData, readVMF, writeVMF } from '../src/core/vmf';

let id = 1;
const ent = (k: Record<string, string>, out = '') => `entity\n{\n"id" "${++id}"\n${Object.entries(k).map(([a, b]) => `"${a}" "${b}"`).join('\n')}\n${out ? `connections\n{\n"OnTrigger" "${out}"\n}\n` : ''}}\n`;
const map = (...e: string[]) => readVMF('world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n' + e.join('')), all = (d: MapData, name: string) => d.objects.flatMap((o) => (o.kind === 'entity' && keyOf(o, 'targetname') === name ? [o] : []));
const run = (...e: string[]) => { const d = map(...e), r = moving(d); return { d, ...r, of: (name: string) => all(r.data, name)[0] }; };
const lamp = (k: Record<string, string>) => ent({ classname: 'light', origin: '0 0 64', _light: '255 255 255 100', _quadratic_attn: '1', ...k }), train = ent({ classname: 'func_tracktrain', targetname: 'train' });

test('a lamp on a train moves, and one on a wall stays baked', () => {
  const r = run(train, ent({ classname: 'func_brush', targetname: 'wall' }), lamp({ targetname: 'a', parentname: 'TRAIN' }), lamp({ targetname: 'b', parentname: 'wall' }), lamp({ targetname: 'c' }), lamp({ targetname: 'd', parentname: 'gone' }));
  expect(r.report).toEqual({ made: 1, left: [] }); expect(['a', 'b', 'c', 'd'].map((n) => keyOf(r.of(n), 'classname'))).toEqual(['light_dynamic', 'light', 'light', 'light']);
  expect([keyOf(r.of('a'), 'origin'), keyOf(r.of('a'), 'parentname')]).toEqual(['0 0 64', 'TRAIN']);
});
test('a lamp moves with what its parent hangs on, and with a point on a model', () => {
  const r = run(train, ent({ classname: 'prop_dynamic', targetname: 'cart', parentname: 'train' }), ent({ classname: 'prop_dynamic', targetname: 'arm' }), lamp({ targetname: 'a', parentname: 'cart' }), lamp({ targetname: 'b', parentname: 'arm,hand' }), lamp({ targetname: 'c', parentname: 'arm' }));
  expect(r.report.made).toBe(2); expect(keyOf(r.of('c'), 'classname')).toBe('light');
  expect(run(ent({ classname: 'prop_dynamic', targetname: 'x', parentname: 'y' }), ent({ classname: 'prop_dynamic', targetname: 'y', parentname: 'x' }), lamp({ parentname: 'x' })).report.made).toBe(0);
});
test('lamps the game cannot move the same way stay baked, and say why', () => {
  const r = run(train, lamp({ targetname: 'dark', parentname: 'train', spawnflags: '1' }), lamp({ targetname: 'wave', parentname: 'train' }), ent({ classname: 'logic_relay' }, 'wave,SetPattern,az,0,-1'));
  expect(r.report.made).toBe(0); expect(r.report.left.map((x) => x.why)).toEqual(['it starts switched off', 'it has a pattern of its own']); expect(r.data).toBe(r.d);
  const many = run(train, ...Array.from({ length: 20 }, () => lamp({ parentname: 'train' }))); expect([many.report.made, many.report.left.length]).toEqual([16, 4]);
});
test('things that cannot move do not take their lamps along', () => {
  expect(run(ent({ classname: 'func_button', targetname: 'x', spawnflags: '1' }), lamp({ parentname: 'x' })).report.made).toBe(0);
  expect(run(ent({ classname: 'prop_physics', targetname: 'x', spawnflags: '8' }), lamp({ parentname: 'x' })).report.made).toBe(0);
  expect(run(ent({ classname: 'prop_weighted_cube', targetname: 'x' }), lamp({ parentname: 'x' })).report.made).toBe(1);
});
test('a spotlight becomes one light for walls and one for models, pointing where it did', () => {
  const r = run(train, lamp({ classname: 'light_spot', targetname: 's', parentname: 'train', angles: '-30 90 0', pitch: '-45', _inner_cone: '20', _cone: '35' })), l = all(r.data, 's');
  expect(l.map((o) => keyOf(o, 'spawnflags'))).toEqual(['2', '1']); expect(l.map((o) => [keyOf(o, 'angles'), keyOf(o, 'pitch'), keyOf(o, '_cone')])).toEqual(Array(2).fill(['45 90 0', undefined, '35']));
  expect(new Set(r.data.objects.map((o) => o.id)).size).toBe(r.data.objects.length); expect(all(readVMF(writeVMF(r.data)), 's').length).toBe(2);
});
test('lamps in an instance move in a copy of it', () => {
  const inner = map(train, lamp({ targetname: 'a', parentname: 'train' })), main = map(ent({ classname: 'func_instance', file: 'in.vmf', targetname: 'i' })), r = changeParts(main, new Map([['in.vmf', inner]]), (d) => moving(d).data, (n) => `x/${n}.vmf`);
  expect(r.parts.length).toBe(1); expect(keyOf(all(r.data, 'i')[0], 'file')).toBe('x/0.vmf'); expect(keyOf(all(r.parts[0].data, 'a')[0], 'classname')).toBe('light_dynamic'); expect(keyOf(all(inner, 'a')[0], 'classname')).toBe('light');
});
