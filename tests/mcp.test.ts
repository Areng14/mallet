import { expect, test } from 'vitest';
import { atStart, type Expr, guess, namesIn, parseLogic, planLogic } from '../src/mcp/logic';
import { lean, type Schema } from '../src/mcp/schema';
import { TOOLS, wrong } from '../src/mcp/tools';

const truth = (e: Expr, on: Set<string>): boolean => (e.op === 'var' ? on.has(e.name) !== e.not : e.op === 'and' ? e.of.every((x) => truth(x, on)) : e.of.some((x) => truth(x, on)));
/** Runs planned logic the way the game does: branches remember, listeners compare. */
function machine(expr: Expr) {
  const { made, wires } = planLogic(expr, 'x', new Map(namesIn(expr).map((n) => [n, { on: 'On', off: 'Off' }])), { on: 'Open', off: 'Close' });
  const val = new Map(made.filter((m) => m.cls === 'logic_branch').map((m) => [m.name, m.keys[0][1] === '1'])); let door = false;
  const fire = (from: string, output: string) => { for (const w of wires.filter((q) => q.from === from && q.output === output)) { if (w.to === '@@') { door = w.input === 'Open'; continue; } if (val.get(w.to) === (w.param === '1')) continue; val.set(w.to, w.param === '1'); for (const l of made.filter((m) => m.keys.some(([k, v]) => k.startsWith('Branch') && v === w.to))) { const s = l.keys.map(([, v]) => val.get(v)); fire(l.name, s.every(Boolean) ? 'OnAllTrue' : s.some(Boolean) ? 'OnMixed' : 'OnAllFalse'); } } };
  for (const m of made) if (m.cls === 'logic_auto') fire(m.name, 'OnMapSpawn');
  return { made, door: () => door, fire };
}
test('planned logic always agrees with the condition, whatever order things are pressed in', () => {
  for (const s of ['a', 'NOT a', 'a AND b', 'a or b', 'a && !b', 'NOT (a OR b) OR c', '(a AND b) OR (b AND NOT c)', 'a AND (b OR (c AND NOT d))', '(a AND NOT b) OR (NOT a AND b)']) {
    const { expr } = parseLogic('door = ' + s), names = namesIn(expr), m = machine(expr), on = new Set<string>();
    expect(m.door(), s + ' at the start').toBe(atStart(expr));
    for (let i = 0, r = 7; i < 200; i++) { r = (r * 1103515245 + 12345) % 2147483648; const n = names[(r >> 8) % names.length]; if (on.has(n)) { on.delete(n); m.fire('@' + n, 'Off'); } else { on.add(n); m.fire('@' + n, 'On'); } expect(m.door(), `${s} with ${[...on]}`).toBe(truth(expr, on)); }
  }
});
test('logic that cannot be read says how to write it', () => {
  for (const s of ['', 'door', 'door =', 'door = a AND', 'door = (a', 'door = a b', 'door = a XOR b', '= a']) expect(() => parseLogic(s), s).toThrow(/Write it like|is the same as/);
  expect(parseLogic('"my door" = "button 1" and not B')).toEqual({ target: 'my door', expr: { op: 'and', of: [{ op: 'var', name: 'button 1', not: false }, { op: 'var', name: 'B', not: true }] } });
});
test('on and off are picked from what the class has', () => {
  expect(guess(['OnUser1', 'OnPressed', 'OnUnPressed'], 'outputs')).toEqual({ on: 'OnPressed', off: 'OnUnPressed' });
  expect(guess(['Kill', 'Open', 'Close'], 'inputs')).toEqual({ on: 'Open', off: 'Close' });
  expect(guess(['Trigger'], 'inputs')).toBeNull();
});
test('what is sent to the apps stays small and loses no argument', () => {
  expect(JSON.stringify(TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: lean(t.input) }))).length).toBeLessThan(76000);
  const names = (x: Schema): string[] => [...Object.entries(x.properties ?? {}).flatMap(([k, v]) => [k, ...names(v)]), ...(x.items ? names(x.items) : []), ...(typeof x.additionalProperties === 'object' ? names(x.additionalProperties) : [])];
  for (const t of TOOLS) { expect(names(lean(t.input) as Schema), t.name).toEqual(names(t.input)); expect(t.description.length, t.name).toBeGreaterThan(20); }
  expect(lean({ type: 'number', description: 'Default 0.5.', minimum: 0, maximum: 1 })).toEqual({ type: 'number', default: 0.5, maximum: 1 }); expect(lean({ type: 'string', description: 'Default box.', enum: ['box', 'arch'] })).toEqual({ type: 'string', default: 'box', enum: ['box', 'arch'] });
});
test('bad arguments are explained', () => {
  const t = (n: string) => TOOLS.find((x) => x.name === n)!.input;
  expect(wrong({}, t('inspect'))).toMatch(/needs "target"/);
  expect(wrong({ target: 5, colour: 1 }, t('inspect'))).toMatch(/no "colour".*target/);
  expect(wrong({ items: [{ at: [1, 2] }] }, t('create'))).toMatch(/items\[0\]\.at needs exactly 3 numbers/);
  expect(wrong({ min: [0, 0, 'a'], max: [1, 1, 1] }, t('build_room'))).toMatch(/min\[2\] must be a number/);
  expect(wrong({ quality: 'best' }, { type: 'object', properties: t('compile').properties })).toMatch(/check, fast, full/);
  expect(wrong({ target: ['a', 12] }, t('select'))).toBeNull();
});
