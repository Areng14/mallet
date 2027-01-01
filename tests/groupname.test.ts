import { expect, test } from 'vitest';
import { copyText, Doc, newEntity, pasteInto } from '../src/core/doc';
import type { Fgd } from '../src/core/fgd';
import { cleanName, groupOf, nameOfGroup, planNames, renameGroup } from '../src/core/groupname';
import { findGates, makeGate } from '../src/core/gates';
import { type Entity, keyOf, type Output } from '../src/core/model';
import { freshNames } from '../src/core/prefab';
import { readVMF } from '../src/core/vmf';

const fgd = { classes: new Map([['prop_dynamic', { props: [{ name: 'parentname', type: 'target_destination' }] }]]) } as unknown as Fgd;
const to = (target: string, param = ''): Output => ({ name: 'OnTrigger', target, input: param ? 'SetParent' : 'Trigger', param, delay: '0', times: '-1', sep: '\x1b' });
const ent = (name: string, outs: Output[] = [], keys: [string, string][] = [], cls = 'logic_relay') => ({ ...newEntity([['classname', cls], ['targetname', name], ...keys]), outputs: outs });
function map(inside: Entity[], outside: Entity[] = []) {
  const d = new Doc(); let id = 0; d.edit('Make', (t) => { id = d.nextId++; t.meta = { ...t.meta, groups: [{ id, ed: { visgroups: [], shown: true, extra: [] } }] }; for (const e of inside) t.add({ ...e, ed: { ...e.ed, group: id } }); for (const e of outside) t.add(e); }); return { d, id };
}
const names = (d: Doc) => d.entities().map((e) => keyOf(e, 'targetname')), aims = (d: Doc) => d.entities().map((e) => e.outputs.map((o) => o.param || o.target).join()), call = (d: Doc, id: number, n: string) => { let r = { places: 0, pairs: [] as [string, string][] }; d.edit('Rename', (t) => { r = renameGroup(t, d, fgd, id, n); }); return r; };

test('naming a group puts its name after every name in it, and connections follow', () => {
  const { d, id } = map([ent('relay', [to('Timer')]), ent('timer', [to('x', 'relay')]), ent('@global'), newEntity([['classname', 'light']])], [ent('button', [to('relay'), to('other')]), ent('', [], [['parentname', 'timer,attach']], 'prop_dynamic')]);
  const r = call(d, id, 'door'); expect(names(d)).toEqual(['relay_door', 'timer_door', '@global', undefined, 'button', '']); expect(aims(d)).toEqual(['timer_door', 'relay_door', '', '', 'relay_door,other', '']); expect(keyOf(d.entities()[5], 'parentname')).toBe('timer_door,attach'); expect(r.places).toBe(4);
  call(d, id, 'exit'); expect(names(d).slice(0, 2)).toEqual(['relay_exit', 'timer_exit']); expect(aims(d)[4]).toBe('relay_exit,other');
  const again = Doc.load(d.text()); expect(nameOfGroup(again.meta.groups[0])).toBe('exit');
  call(d, id, ''); expect(names(d).slice(0, 2)).toEqual(['relay', 'timer']); d.undo(); expect(names(d)[0]).toBe('relay_exit'); expect(nameOfGroup(d.meta.groups[0])).toBe('exit');
});
test('a copy gets its own names while the original and what points at it stay', () => {
  const { d, id } = map([ent('relay', [to('timer')]), ent('timer')], [ent('button', [to('relay')])]); call(d, id, 'a'); d.select(d.entities().slice(0, 2).map((e) => e.uid)); const text = copyText(d, [...d.selection]);
  d.edit('Paste', (t) => { t.sel = new Set(pasteInto(t, readVMF(text))); }); const g = groupOf(d)!; expect(g.id).not.toBe(id); const r = call(d, g.id, 'b');
  expect(names(d)).toEqual(['relay_a', 'timer_a', 'button', 'relay_b', 'timer_b']); expect(aims(d)).toEqual(['timer_a', '', 'relay_a', 'timer_b', '']); expect(r.pairs).toEqual([]);
  const n = freshNames(readVMF(text), d); expect(nameOfGroup(n.meta.groups[0])).toBe('a_2'); expect(n.objects.map((o) => keyOf(o as Entity, 'targetname'))).toEqual(['relay_a_2', 'timer_a_2']);
});
test('a name that is taken is refused', () => {
  const { d, id } = map([ent('relay')], [ent('Relay_door')]); expect(planNames(d, id, 'door').taken).toBe('relay_door'); expect(planNames(d, id, 'exit').taken).toBeUndefined();
  expect([' front door ', 'a*b!', '__', 'x-1'].map(cleanName)).toEqual(['front_door', 'ab', '', 'x-1']);
});
test('logic gates stay gates', () => {
  const d = new Doc(); let id = 0; const fresh = (c: string) => newEntity([['classname', c], ['origin', '0 0 0']]); d.edit('Gate', (t) => makeGate(d, t, 'AND', fresh('logic_branch_listener'), 'gate', fresh));
  d.edit('Group', (t) => { id = d.nextId++; t.meta = { ...t.meta, groups: [{ id, ed: { visgroups: [], shown: true, extra: [] } }] }; for (const e of d.entities()) t.set({ ...e, ed: { ...e.ed, group: id } }); });
  const all = { classes: new Map([['logic_branch_listener', { props: ['Branch01', 'Branch02'].map((name) => ({ name, type: 'target_destination' })) }]]) } as unknown as Fgd;
  for (const n of ['door', 'exit', '']) { d.edit('Rename', (t) => { renameGroup(t, d, all, id, n); }); const g = [...findGates(d.entities()).main.values()]; expect(g.map((x) => [x.kind, x.made, x.inputs.length])).toEqual([['AND', true, 2]]); expect(keyOf(d.objects.get(g[0].main) as Entity, 'targetname')).toBe(n ? `gate_${n}` : 'gate'); }
});
