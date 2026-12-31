import { expect, test } from 'vitest';
import { copyText, Doc, newEntity, pasteInto } from '../src/core/doc';
import { addInput, dropInput, findGates, gatesOf, GATES, type Kind, kindsFor, makeGate, setKind } from '../src/core/gates';
import { buildGraph, keyFor, neighbors, resolveAll } from '../src/core/graph';
import { type Entity, keyOf, withKey } from '../src/core/model';
import { follow } from '../src/core/signal';
import { readVMF } from '../src/core/vmf';

const fresh = (cls: string) => newEntity([['classname', cls]]);
const blank = () => Doc.load('world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n');
const add = (d: Doc, kind: Kind, name = 'g') => { let u = 0; d.edit('gate', (t) => { u = makeGate(d, t, kind, withKey(fresh('logic_branch_listener'), 'origin', '8 8 8'), name, fresh); t.sel = new Set([u]); }); return u; };
const wire = (d: Doc, u: number, target: string, input: string, param = '', name = 'OnTrigger') => d.edit('wire', (t) => { const e = t.get(u) as Entity; t.set({ ...e, outputs: [...e.outputs, { name, target, input, param, delay: '0', times: '-1', sep: '\x1b' }] }); });
const only = (d: Doc) => [...gatesOf(d).main.values()][0];

test('every kind is one gate and turns on when it should', () => {
  const want: Record<Kind, (a: boolean, b: boolean) => boolean> = { AND: (a, b) => a && b, OR: (a, b) => a || b, NOT: (a) => !a, NAND: (a, b) => !(a && b), NOR: (a, b) => !(a || b), XOR: (a, b) => a !== b, XNOR: (a, b) => a === b };
  for (const kind of GATES) {
    for (const [a, b] of [[true, false], [false, true], [true, true]]) {
      const d = blank(), u = add(d, kind), g = only(d); expect(g.kind).toBe(kind); expect(g.inputs).toHaveLength(kind === 'NOT' ? 1 : 2);
      let r = 0; d.edit('relay', (t) => { r = t.add(withKey(fresh('logic_relay'), 'targetname', 'r')).uid; });
      const l = g.inputs.filter((_, i) => [a, b][i]); l.forEach((x, i) => d.edit('w', (t) => { const e = t.get(r) as Entity; t.set({ ...e, outputs: [...e.outputs, { name: 'OnTrigger', target: x.name, input: 'SetValue', param: '1', delay: String(i), times: '-1', sep: '\x1b' }] }); }));
      wire(d, u, 'on', 'Trigger', '', 'OnAllTrue'); wire(d, u, 'off', 'Trigger', '', 'OnAllFalse');
      const said = follow(d, { uid: r, output: 'OnTrigger' }).hits.filter((h) => h.from === u).map((h) => (d.objects.get(u) as Entity).outputs[h.i].target === 'on');
      const start = want[kind](false, false), steps = l.map((_, i) => want[kind](g.inputs.indexOf(l[0]) === 0 || (i > 0), i > 0 || g.inputs.indexOf(l[0]) === 1)), now = [start, ...steps].filter((x, i, all) => i > 0 && x !== all[i - 1]);
      expect([kind, a, b, said]).toEqual([kind, a, b, now]);
    }
  }
});

test('a gate is one node, and wires end at its inputs', () => {
  const d = blank(), u = add(d, 'AND'); let b = 0; d.edit('b', (t) => { b = t.add(fresh('prop_button')).uid; }); wire(d, b, 'g_b', 'SetValue', '1', 'OnPressed');
  const all = resolveAll(d), g = buildGraph(d, all, new Set(d.entities().map((e) => e.uid)), () => null);
  expect(g.nodes.map((n) => n.key).sort()).toEqual([keyFor(u), keyFor(b)].sort()); expect(g.wires.map((w) => [w.from, w.to, w.port])).toEqual([[keyFor(b), keyFor(u), 'B']]); expect([...neighbors(all, [u])].sort()).toEqual([u, b].sort());
});

test('inputs come and go, and the kind can change', () => {
  const d = blank(), u = add(d, 'AND'); d.edit('+', (t) => addInput(d, t, only(d), fresh)); expect(only(d).inputs.map((x) => x.name)).toEqual(['g_a', 'g_b', 'g_c']); expect(only(d).kind).toBe('AND'); expect(kindsFor(d, only(d))).not.toContain('XOR');
  wire(d, u, 'g_b', 'SetValue', '1', 'OnAllTrue'); d.edit('-', (t) => dropInput(d, t, only(d), only(d).inputs[1].uid)); expect(only(d).inputs.map((x) => x.name)).toEqual(['g_a', 'g_c']); expect((d.objects.get(u) as Entity).outputs).toEqual([]);
  for (const k of [...GATES, ...GATES].reverse()) { d.edit('k', (t) => setKind(d, t, only(d), k, fresh)); expect([only(d).kind, only(d).main]).toEqual([k, u]); }
});

test('a plain listener with its switches becomes a real gate', () => {
  const d = blank(); let u = 0; d.edit('old', (t) => { u = t.add({ ...fresh('logic_branch_listener'), keys: [['classname', 'logic_branch_listener'], ['targetname', 'gate_1'], ['branch01', 'gate_1_a'], ['branch02', 'gate_1_b']] as [string, string][] }).uid; for (const n of ['a', 'b']) t.add(withKey(fresh('logic_branch'), 'targetname', 'gate_1_' + n)); });
  expect(only(d)).toMatchObject({ main: u, kind: null, made: true }); d.edit('k', (t) => setKind(d, t, only(d), 'OR', fresh)); expect(only(d)).toMatchObject({ main: u, kind: 'OR' }); expect(d.entities()).toHaveLength(5);
});

test('branches used elsewhere stay on their own', () => {
  const d = blank(); d.edit('x', (t) => { t.add({ ...fresh('logic_branch_listener'), keys: [['classname', 'logic_branch_listener'], ['targetname', 'l'], ['Branch01', 'x']] as [string, string][] }); const b = withKey(fresh('logic_branch'), 'targetname', 'x'); t.add({ ...b, outputs: [{ name: 'OnTrue', target: 'l', input: 'Test', param: '', delay: '0', times: '-1', sep: '\x1b' }] }); });
  expect(gatesOf(d).main.size).toBe(0);
});

test('copies get their own parts, and deleting takes them all', () => {
  const d = blank(), u = add(d, 'AND', 'and_1'); d.select([u]); expect(d.leaves().size).toBe(5);
  const text = copyText(d, d.selection); d.edit('paste', (t) => { pasteInto(t, readVMF(text)); }); d.edit('paste', (t) => { pasteInto(t, readVMF(text)); });
  expect([...gatesOf(d).main.keys()].map((m) => keyOf(d.objects.get(m) as Entity, 'targetname')).sort()).toEqual(['and_1', 'and_2', 'and_3']); expect([...gatesOf(d).main.values()].every((g) => g.kind === 'AND')).toBe(true);
  d.edit('del', (t) => { for (const x of d.leaves([u])) t.remove(x); }); expect(d.entities()).toHaveLength(10); expect(findGates(d.entities()).main.size).toBe(2);
});
