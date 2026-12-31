import { expect, test } from 'vitest';
import { Doc } from '../src/core/doc';
import { parseFGD } from '../src/core/fgd';
import { exposed, freeName, linksTo, missingTargets, renameTarget } from '../src/core/io';
import { type Entity, keyOf } from '../src/core/model';
import { readVMF } from '../src/core/vmf';

const E = '\x1b', ent = (id: number, keys: Record<string, string>, out: string[][] = []) => `entity\n{\n"id" "${id}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n${out.length ? `connections\n{\n${out.map(([n, ...r]) => `"${n}" "${r.join(E)}"`).join('\n')}\n}\n` : ''}}\n`;
const world = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n';
const map = world + ent(2, { classname: 'logic_relay', targetname: 'Relay' }, [['OnTrigger', 'door', 'Open', '', '0', '-1'], ['OnTrigger', 'do*', 'Close', '', '1', '1'], ['OnTrigger', '!self', 'Kill', '', '0', '-1'], ['OnTrigger', 'gone', 'Open', '', '0', '-1'], ['OnTrigger', 'crate', 'SetParent', 'door', '0', '-1'], ['OnTrigger', 'func_door', 'Lock', '', '0', '-1'], ['OnTrigger', 'inst-lamp', 'TurnOn', '', '0', '-1']])
  + ent(3, { classname: 'func_door', targetname: 'door' }) + ent(4, { classname: 'prop_physics', targetname: 'crate', parentname: 'DOOR,hinge' }) + ent(5, { classname: 'func_instance', targetname: 'inst', file: 'a.vmf' });
const load = () => { const d = Doc.load(map), by = (n: string) => d.named(n)[0]; return { d, by }; };
const fgd = parseFGD('@PointClass = prop_physics : "x" [ parentname(target_destination) : "Parent" ]', () => null);

test('finds everything that reaches an entity', () => {
  const { d, by } = load();
  expect(linksTo(d, by('door')).map((l) => l.o.input)).toEqual(['Open', 'Close', 'Lock']);
  expect(linksTo(d, by('relay')).map((l) => l.o.input)).toEqual(['Kill']);
});
test('only flags targets that cannot exist', () => {
  const { d, by } = load(), miss = missingTargets(d);
  expect(by('relay').outputs.filter(miss).map((o) => o.target)).toEqual(['gone']);
});
test('renaming keeps connections and parents, in one undo step', () => {
  const { d, by } = load(), door = by('door');
  let n = 0;
  d.edit('Rename', (t) => { n = renameTarget(t, d, fgd, 'door', 'gate'); });
  expect(n).toBe(3);
  expect(by('relay').outputs.map((o) => o.target)).toEqual(['gate', 'do*', '!self', 'gone', 'crate', 'func_door', 'inst-lamp']);
  expect(by('relay').outputs[4].param).toBe('gate');
  expect(keyOf(by('crate'), 'parentname')).toBe('gate,hinge');
  d.undo();
  expect(by('relay').outputs[0].target).toBe('door'); expect(keyOf(by('crate'), 'parentname')).toBe('DOOR,hinge'); expect(door).toBeTruthy();
});
test('reads what an instance passes through its proxy', () => {
  const m = readVMF(world + ent(2, { classname: 'func_instance_io_proxy', targetname: 'proxy' }, [['OnProxyRelay', 'doorControl', 'FireUser1', '', '0', '-1'], ['OnProxyRelay', 'doorControl', 'FireUser1', '', '0', '-1']])
    + ent(3, { classname: 'logic_relay', targetname: 'opened' }, [['OnTrigger', 'proxy', 'ProxyRelay', '', '0', '-1'], ['OnSpawn', 'other', 'Trigger', '', '0', '-1']]));
  expect(exposed(m)).toEqual({ inputs: ['instance:doorControl;FireUser1'], outputs: ['instance:opened;OnTrigger'] });
});
test('new names are never taken', () => {
  const { d, by } = load(), r = by('relay') as Entity;
  expect(freeName(d, r)).toBe('relay_1');
  d.edit('x', (t) => t.set({ ...by('crate'), keys: [['classname', 'prop_physics'], ['targetname', 'Relay_1']] } as Entity));
  expect(freeName(d, r)).toBe('relay_2');
});
