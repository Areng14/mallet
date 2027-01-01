import { expect, test } from 'vitest';
import { findProblems } from '../src/core/check';
import { Doc, newEntity } from '../src/core/doc';
import { classOf, type Entity } from '../src/core/model';
import { type MadeFor, madeFor, misfit } from '../src/core/propuse';

const file = (flags: number, keys: string) => { const b = new Uint8Array(400 + keys.length), v = new DataView(b.buffer); v.setInt32(152, flags, true); v.setInt32(312, 400, true); v.setInt32(316, keys.length, true); b.set(new TextEncoder().encode(keys), 400); return b; };
const cube = madeFor(file(0x19, 'mdlkeyvalue\n{\nprop_data {\n"base" "Metal.small"  }\n}')), plain = madeFor(file(0x10, '')), moving = madeFor(file(0, '')), both = madeFor(file(0x11, 'prop_data { "base" "Metal.Medium" "allowstatic" "1" }'));

test('a class that the game would remove gets the one that works', () => {
  const use = (c: string, m: MadeFor) => misfit(c, m)?.use ?? null;
  expect([use('prop_dynamic', cube), use('prop_static', cube), use('prop_physics', cube), use('prop_dynamic_override', cube)]).toEqual(['prop_dynamic_override', 'prop_dynamic_override', null, null]);
  expect([use('prop_dynamic', plain), use('prop_static', plain), use('prop_physics', plain)]).toEqual([null, null, 'prop_physics_override']); expect(use('prop_static', moving)).toBe('prop_dynamic');
  expect([use('prop_static', both), use('prop_dynamic', both), use('prop_physics', both)]).toEqual([null, null, null]);
});
test('equal mistakes are one problem, and one fix puts them all right', () => {
  const d = new Doc(); d.edit('Add', (t) => { for (let i = 0; i < 3; i++) t.add(newEntity([['classname', 'prop_dynamic'], ['model', 'a.mdl'], ['origin', `${i * 50} 0 0`]])); });
  const env = { fgd: null, hasMaterial: () => true, hasModel: () => true, missingInstance: () => false, madeFor: () => cube }, l = findProblems(d, env).filter((p) => p.text.startsWith('The game removes'));
  expect(l.map((p) => p.text)).toEqual(['The game removes 3 prop_dynamic entities, because their models are made for physics.']); l[0].fix!.run(); expect([...d.objects.values()].map((o) => classOf(o as Entity))).toEqual(Array(3).fill('prop_dynamic_override'));
  expect(findProblems(d, env).some((p) => p.text.startsWith('The game removes'))).toBe(false);
});
