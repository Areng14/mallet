import { expect, test } from 'vitest';
import { Doc } from '../src/core/doc';
import { around, blocked, buildGraph, clusters, commonName, GRID, keyFor, layout, layoutFramed, neighbors, NODE, nodeH, resolveAll, routeAll, settle, wireId } from '../src/core/graph';
import { follow } from '../src/core/signal';

const E = '\x1b';
type Out = [string, string, string, string?, number?, number?];
const ent = (id: number, keys: Record<string, string>, out: Out[] = []) => `entity\n{\n"id" "${id}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n${out.length ? `connections\n{\n${out.map(([n, t, i, p = '', d = 0, x = -1]) => `"${n}" "${[t, i, p, d, x].join(E)}"`).join('\n')}\n}\n` : ''}}\n`;
const load = (...e: string[]) => { const d = Doc.load('world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n' + e.join('')); return { d, u: (n: string) => d.named(n)[0].uid }; };
const relay = (id: number, name: string, out: Out[], more = {}) => ent(id, { classname: 'logic_relay', targetname: name, ...more }, out);
const trail = (d: Doc, r: ReturnType<typeof follow>) => r.hits.map((h) => { const o = (d.objects.get(h.from) as { outputs: { target: string; input: string }[] }).outputs[h.i]; return `${o.target}.${o.input}@${h.at}`; });
const graph = (d: Doc, shown = new Set(d.entities().map((e) => e.uid))) => buildGraph(d, resolveAll(d), shown, () => null);

test('draws groups, special and missing targets as their own nodes', () => {
  const { d, u } = load(relay(2, 'a', [['OnTrigger', 'door*', 'Open'], ['OnTrigger', '!activator', 'Kill'], ['OnTrigger', 'gone', 'Kill'], ['OnTrigger', 'b', 'Trigger'], ['OnTrigger', 'b', 'Trigger', '', 1]]), relay(3, 'b', []), ent(4, { classname: 'func_door', targetname: 'door1' }), ent(5, { classname: 'func_door', targetname: 'door2' }));
  const g = graph(d);
  expect(g.nodes.map((n) => n.kind).sort()).toEqual(['entity', 'entity', 'entity', 'entity', 'group', 'missing', 'special']);
  expect(g.members).toHaveLength(2);
  expect(g.wires.filter((w) => w.to === keyFor(u('b'))).map((w) => [w.n, w.of])).toEqual([[0, 2], [1, 2]]);
  const few = graph(d, new Set([u('b')]));
  expect(few.wires).toHaveLength(0); expect(few.nodes[0].moreIn).toEqual([u('a')]);
  expect([...neighbors(resolveAll(d), [u('b')])].sort()).toEqual([u('a'), u('b')].sort());
});
const clash = (g: ReturnType<typeof graph>, at: Map<string, { x: number; y: number }>) => g.nodes.some((a, i) => g.nodes.slice(i + 1).some((b) => { const p = at.get(a.key)!, q = at.get(b.key)!; return Math.abs(p.x - q.x) < NODE.w && p.y < q.y + nodeH(b) && q.y < p.y + nodeH(a); }));
test('lays out left to right without overlaps, loops included', () => {
  const l = Array.from({ length: 60 }, (_, i) => relay(i + 2, 'r' + i, [['OnTrigger', 'r' + ((i * 7 + 3) % 60), 'Trigger'], ...(i % 3 ? [] : [['OnTrigger', 'r' + ((i * 11 + 5) % 60), 'Disable'] as Out])]));
  const { d } = load(...l, relay(90, 'x', [['OnTrigger', 'y', 'Trigger']]), relay(91, 'y', [['OnTrigger', 'z', 'Trigger']]), relay(92, 'z', []));
  const g = graph(d), at = layout(g);
  expect(at.size).toBe(g.nodes.length); expect([...at.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true); expect(clash(g, at)).toBe(false);
  const x = (n: string) => at.get(keyFor(d.named(n)[0].uid))!.x;
  expect(x('x')).toBeLessThan(x('y')); expect(x('y')).toBeLessThan(x('z'));
  const kept = new Map([...at].slice(0, 30)), copy = new Map([...kept].map(([k, p]) => [k, { ...p }])); settle(g, kept);
  expect(kept.size).toBe(g.nodes.length); expect(clash(g, kept)).toBe(false); for (const [k, p] of copy) expect(kept.get(k)).toEqual(p);
});
test('follows delays, counters and branches', () => {
  const { d, u } = load(relay(2, 'go', [['OnTrigger', 'count', 'Add', '1'], ['OnTrigger', 'count', 'Add', '1', 2], ['OnTrigger', 'br', 'Test', '', 0.5]]),
    ent(3, { classname: 'math_counter', targetname: 'count', min: '0', max: '2', startvalue: '0' }, [['OnHitMax', 'door', 'Open']]), ent(4, { classname: 'logic_branch', targetname: 'br', InitialValue: '0' }, [['OnTrue', 'door', 'Lock'], ['OnFalse', 'door', 'Unlock']]), ent(5, { classname: 'func_door', targetname: 'door' }, [['OnOpen', 'go', 'Kill']]));
  expect(trail(d, follow(d, { uid: u('go'), output: 'OnTrigger' }))).toEqual(['count.Add@0', 'br.Test@0.5', 'count.Add@2', 'door.Unlock@0.5', 'door.Open@2', 'go.Kill@2']);
});
test('respects disabled relays, one-shot outputs and waiting relays', () => {
  const { d, u } = load(relay(2, 'go', [['OnTrigger', 'off', 'Trigger'], ['OnTrigger', 'slow', 'Trigger'], ['OnTrigger', 'slow', 'Trigger', '', 1], ['OnTrigger', 'slow', 'Trigger', '', 5]]), relay(3, 'off', [['OnTrigger', 'x', 'No']], { StartDisabled: '1' }), relay(4, 'slow', [['OnTrigger', 'x', 'Yes', '', 3], ['OnTrigger', 'x', 'Once', '', 0, 1]]), ent(5, { classname: 'info_target', targetname: 'x' }));
  expect(trail(d, follow(d, { uid: u('go'), output: 'OnTrigger' })).filter((s) => s.startsWith('x.'))).toEqual(['x.Once@0', 'x.Yes@3', 'x.Yes@8']);
});
test('a loop stops and says so', () => {
  const { d, u } = load(relay(2, 'a', [['OnTrigger', 'b', 'Trigger']], { spawnflags: '2' }), relay(3, 'b', [['OnTrigger', 'a', 'Trigger']], { spawnflags: '2' }));
  const r = follow(d, { uid: u('a'), output: 'OnTrigger' });
  expect(r.hits).toHaveLength(400); expect(r.stopped).toMatch(/loop/); expect(r.hits[5].step).toBe(5);
});
test('wires go around nodes, never behind them', () => {
  const box = (x: number, y: number) => ({ x, y, w: NODE.w, h: 100 }), a = box(0, 0), b = box(400, 0), c = box(800, 0), all = [a, b, c, box(400, 120), box(400, -120)];
  for (const [p, q, from, to] of [[{ x: 800 + NODE.w, y: 60 }, { x: 0, y: 60 }, c, a], [{ x: NODE.w, y: 60 }, { x: 800, y: 60 }, a, c], [{ x: NODE.w, y: 60 }, { x: 0, y: 60 }, a, a]] as const) for (let n = 0; n < 4; n++) {
    const r = around(p, q, from, to, all, n);
    expect(blocked(r, { ...a, x: -9e3 }, { ...a, x: -9e3 }, all.map((s) => ({ ...s, x: s.x + 6, w: s.w - 12, y: s.y + 6, h: s.h - 12 })))).toBe(false);
    expect(r.at(0)).toEqual(p); expect(r.at(1).x).toBeCloseTo(q.x);
  }
});

const gate = (mode: number, more: Record<string, string> = {}) => load(ent(2, { classname: 'logic_gate', targetname: 'g', mode: String(mode), ...more }, [['OnResultTrue', 'yes', 'Trigger'], ['OnResultFalse', 'no', 'Trigger']]), relay(3, 'yes', [['OnTrigger', 'end', 'Trigger']]), relay(4, 'no', [['OnTrigger', 'fin', 'Trigger']]), relay(5, 'end', []), relay(6, 'fin', []),
  ...[0, 1, 2, 3].map((n) => relay(10 + n, 's' + n, [['OnTrigger', 'g', 'SetStateA', String(n & 1), 0], ['OnTrigger', 'g', 'SetStateB', String(n >> 1), 1]])));
/** What a gate last answered for inputs A and B. */
const answer = (mode: number, n: number) => { const { d, u } = gate(mode), l = trail(d, follow(d, { uid: u('s' + n), output: 'OnTrigger' })).filter((x) => /^(yes|no)\./.test(x)); return l.length ? l[l.length - 1].startsWith('yes') : null; };
test('logic gates answer as in the game', () => {
  const table: [number, boolean[]][] = [[0, [false, false, false, true]], [1, [false, true, true, true]], [3, [true, true, true, false]], [4, [true, false, false, false]], [5, [false, true, true, false]], [6, [true, false, false, true]]];
  // A gate speaks only when its answer changes, so silence means it is still what it was with both off.
  for (const [mode, want] of table) { want.forEach((w, n) => expect([mode, n, answer(mode, n) ?? want[0]]).toEqual([mode, n, w])); expect(answer(mode, 0)).toBeNull(); }
});
test('two branches and a listener work as AND, OR and XOR in Portal 2', () => {
  const heard = (a: string, b: string) => {
    const { d, u } = load(relay(2, 'go', [['OnTrigger', 'g_a', 'SetValue', a, 0], ['OnTrigger', 'g_b', 'SetValue', b, 1]]), ent(3, { classname: 'logic_branch', targetname: 'g_a', initialvalue: '0' }), ent(4, { classname: 'logic_branch', targetname: 'g_b', initialvalue: '0' }),
      ent(5, { classname: 'logic_branch_listener', targetname: 'g', branch01: 'g_a', branch02: 'g_b' }, [['OnAllTrue', 'and', 'Trigger'], ['OnMixed', 'xor', 'Trigger']]), relay(6, 'and', []), relay(7, 'xor', []));
    return trail(d, follow(d, { uid: u('go'), output: 'OnTrigger' })).filter((x) => /^(and|xor)/.test(x));
  };
  expect(heard('0', '0')).toEqual([]); expect(heard('1', '0')).toEqual(['xor.Trigger@0']); expect(heard('1', '1')).toEqual(['xor.Trigger@0', 'and.Trigger@1']);
});

test('wires side by side stay the same distance apart, and blocks sit on the dots', () => {
  const { d, u } = load(relay(2, 'a', [['OnTrigger', 'b', 'Enable'], ['OnUser1', 'b', 'Disable'], ['OnTrigger', 'c', 'Enable'], ['OnUser1', 'c', 'Disable']]), relay(3, 'b', []), relay(4, 'c', [])), g = graph(d), at = new Map([[keyFor(u('a')), { x: 0, y: 0 }], [keyFor(u('b')), { x: 360, y: 0 }], [keyFor(u('c')), { x: 360, y: 192 }]]);
  const r = routeAll(g, at), [p, q] = g.wires.filter((w) => w.to === keyFor(u('c'))).map((w) => r.get(w.key)!), l = Array.from({ length: 401 }, (_, i) => q.at(i / 400));
  for (let i = 40; i <= 360; i += 10) { const s = p.at(i / 400), far = Math.min(...l.map((z) => Math.hypot(z.x - s.x, z.y - s.y))); expect(Math.abs(far - NODE.row)).toBeLessThan(3); }
  for (const s of layout(g).values()) expect([s.x % GRID, s.y % GRID].map(Math.abs)).toEqual([0, 0]);
});
test('a pulled wire goes where it was put and still joins its ports', () => {
  const { d, u } = load(relay(2, 'a', [['OnTrigger', 'b', 'Enable'], ['OnUser1', 'b', 'Enable']]), relay(3, 'b', [])), g = graph(d), at = new Map([[keyFor(u('a')), { x: 0, y: 0 }], [keyFor(u('b')), { x: 480, y: 240 }]]), first = wireId(d, g.wires[0]);
  for (const bend of [{ x: 48, y: 96 }, { x: 120, y: -96 }, { x: 120, y: 400 }, { x: 900, y: 60 }]) {
    const r = routeAll(g, at, (w) => (wireId(d, w) === first ? bend : undefined)).get(g.wires[0].key)!, grip = r.grip!; expect(grip.y).toBe(60 + bend.y); expect(r.at(0)).toEqual({ x: NODE.w, y: 60 }); expect([r.at(1).x, r.at(1).y].map(Math.round)).toEqual([480, 300]);
    expect(Math.min(...Array.from({ length: 401 }, (_, i) => r.at(i / 400)).map((p) => Math.hypot(p.x - grip.x, p.y - grip.y)))).toBeLessThan(6);
  }
  const l = [...routeAll(g, at).values()].map((r) => r.label!); expect(Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y)).toBeGreaterThan(14);
});

test('blocks of one frame stay together and frames do not overlap', () => {
  const { d } = load(relay(2, 'door_open', [['OnTrigger', 'door_a', 'Trigger'], ['OnTrigger', 'lift_go', 'Trigger']]), relay(3, 'door_a', [['OnTrigger', 'door_b', 'Trigger']]), relay(4, 'door_b', []), relay(5, 'lift_go', [['OnTrigger', 'lift_b', 'Trigger']]), relay(6, 'lift_b', []), relay(7, 'alone', []));
  const g = graph(d), key = (n: string) => g.nodes.find((x) => x.title === n)!.key, by = new Map(g.nodes.map((n) => [n.key, n])), frames = [['door_open', 'door_a', 'door_b'].map(key), ['lift_go', 'lift_b'].map(key)], at = layoutFramed(g, frames); expect(at.size).toBe(g.nodes.length);
  const box = (l: string[]) => { const s = l.map((k) => ({ ...at.get(k)!, h: nodeH(by.get(k)!) })); return [Math.min(...s.map((q) => q.x)) - 24, Math.min(...s.map((q) => q.y)) - 72, Math.max(...s.map((q) => q.x + NODE.w)) + 24, Math.max(...s.map((q) => q.y + q.h)) + 24]; }, hit = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const [a, b] = frames.map(box), c = at.get(key('alone'))!, alone = [c.x, c.y, c.x + NODE.w, c.y + nodeH(by.get(key('alone'))!)]; expect([hit(a, b), hit(a, alone), hit(b, alone)]).toEqual([false, false, false]);
  expect(clusters(g).map((x) => x.length).sort()).toEqual([1, 5]); expect(commonName(['door_open', 'door_a', 'door_b'])).toBe('Door'); expect(commonName(['a', 'b'])).toBe('');
});
