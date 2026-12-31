import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { Doc } from '../src/core/doc';
import { parseFGD } from '../src/core/fgd';
import { API, GLOBALS, membersOf, scriptClass } from '../src/script/api';
import { check, checkCalls, complete, definition, functionsOf, hover, mapInfo, type MapInfo, namesIn, NO_MAP, scriptKey } from '../src/script/check';
import { lex, localsAt, parse } from '../src/script/lang';

const E = '\x1b', ent = (id: number, keys: Record<string, string>, out: string[][] = []) => `entity\n{\n"id" "${id}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n${out.length ? `connections\n{\n${out.map(([n, ...r]) => `"${n}" "${r.join(E)}"`).join('\n')}\n}\n` : ''}}\n`;
const world = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n';
const fgd = parseFGD(`@BaseClass = Targetname [ input Kill(void) : "" ]
@SolidClass base(Targetname) = func_door : "" [ input Open(void) : "Opens the door." input Close(void) : "" input SetSpeed(float) : "" output OnOpen(void) : "" output OnFullyOpen(void) : "" ]
@PointClass base(Targetname) = logic_relay : "" [ input Trigger(void) : "" output OnTrigger(void) : "" ]
@PointClass base(Targetname) = logic_script : "" [ ]
@PointClass base(Targetname) = env_entity_maker : "" [ input ForceSpawn(void) : "" ]
@PointClass = func_instance : "" [ ]
@PointClass = info_player_start : "" [ ]`, () => null);
const base = world + ent(2, { classname: 'func_door', targetname: 'exit_door' }) + ent(3, { classname: 'func_door', targetname: 'door_1' }) + ent(4, { classname: 'logic_relay', targetname: 'door_relay' })
  + ent(5, { classname: 'logic_script', targetname: 'brain', vscripts: 'chamber/main.nut', Group00: 'exit_door', Group01: 'door_relay' }) + ent(6, { classname: 'func_instance', targetname: 'lift', file: 'instances/lift.vmf' });
const info = (more = '', opts = {}) => mapInfo(Doc.load(base + more), fgd, opts), M = info(), P = 'chamber/main.nut';
const says = (t: string, i: MapInfo = M, p = P) => check(t, i, p).map((x) => x.text);
/** The | marks the cursor. */
const at = (t: string) => ({ text: t.replace('|', ''), at: t.indexOf('|') });
const offers = (t: string, i: MapInfo = M) => { const c = at(t); return complete(c.text, c.at, i, P)?.items.map((x) => x.name) ?? []; };

test('reads the language, comments and all', () => {
  const s = parse('// Opens it.\nfunction Open(who, delay = 0.5) { local n = who; return n }\nCount <- 0; ::Shared <- function(a, ...) { }\nclass Thing extends Base { x = 1; constructor(a) { x = a } function Go() {} }\nenum Mode { A, B = 4 }\nconst LIMIT = 10;\nTable <- { a = 1, function b() {}, ["c"] = [1, 2, { d = 3 }] }\nfunction Thing::More() {}');
  expect(s.faults).toEqual([]);
  expect(s.slots.map((x) => [x.name, x.kind])).toEqual([['Open', 'function'], ['Count', 'variable'], ['Shared', 'function'], ['Thing', 'class'], ['Mode', 'enum'], ['LIMIT', 'const'], ['Table', 'variable']]);
  expect(functionsOf(s.text).map((f) => [f.name, f.params, f.help])).toEqual([['Open', ['who', 'delay = 0.5'], 'Opens it.'], ['Shared', ['a', '...'], '']]);
  expect(s.parts.map((x) => x.of + '.' + x.sym.name)).toEqual(['Thing.More']);
});
test('accepts every shape the game accepts', () => {
  for (const t of ['local a = 1, b', 'if (a) b(); else c()', 'for (;;) { break }', 'for (local i = 0; i < 3; i++) print(i)', 'foreach (k, v in t) { }', 'switch (x) { case 1: case 2: go(); break; default: stop() }', 'try { a() } catch (e) { throw e }', 'do { a() } while (b)', 'local f = function(t) return t', 'f(function(t) return t)', 'local f = @(a, b) a + b', 'x = a ? b : c', 'delegate a : b', 'delete t.x', 'local s = @"a\nb""c"', "local c = 'a' + '\\n'", 'x = "a\\"b\\\\"', 'if ("self" in this && !(a instanceof B)) {}', 'function f() : (a, b) {}', 'local t = { a = 1 b = 2 }', 'x = vargv[0] + vargc', 'a <- 0x1F + 1.5e-3 + .5.tointeger()'.replace(' + .5.tointeger()', ''), 'x.constructor(1)', 'a.b["c"].d <- 1', 'function a(\n b,\n c,\n) {}', 'class A { static x = 1; </ note = "hi" /> y = 2 }', 'yield 1', 'local a = resume g', 'return', 'x = typeof a == "string"', 'EntFire("a", "b")\n(function() {})()'])
    expect([t, parse(t).faults]).toEqual([t, []]);
});
test('says what is wrong, once, where it is', () => {
  const one = (t: string) => { const f = parse(t).faults; expect([t, f.length]).toEqual([t, 1]); return [f[0].text, t.slice(f[0].from, f[0].to)]; };
  expect(one('function Go() {\n  EntFire("a", "b"\n}\nfunction Next() {}')).toEqual(['This ( is never closed.', '(']);
  expect(one('function Go() {\n  if (x) {\n}\n')).toEqual(['This { is never closed.', '{']);
  expect(one('a <- 1\n}')).toEqual(['This } has no matching {.', '}']);
  expect(one('local x = "abc\nlocal y = 1')).toEqual(['This text has no closing quote.', '"abc']);
  expect(one('local function f() {}')[0]).toContain('does not work in Portal 2');
  expect(one('local class = 1')[0]).toContain('is a word the language uses itself');
  expect(one('x = ;\ny = 1')[0]).toBeTruthy();
  expect(one('go() stop()')[0]).toContain('cannot follow on the same line');
  expect(one('go() = 1')[0]).toContain('cannot be given a value');
  expect(one('EntFire("a" "b")')).toEqual(['A comma is missing after this.', '"']);
  expect(functionsOf('function Go() {\n  EntFire("a", \n}\nfunction Next() {}').map((f) => f.name)).toEqual(['Go', 'Next']);
});
test('never throws or hangs on broken text', () => {
  const src = 'function Go(a, b = 1) {\n  local x = { a = [1, "two"], b = function() { return a ? b : c } }\n  foreach (i, v in x) if (v != null) EntFire("door_" + i, "Open", "", 0.5)\n  switch (a) { case 1: break; default: x.y <- class { z = 1 } }\n}\n', marks = '(){}[]"\'.,;:=<-?@/*\n\\ ';
  let seed = 7; const r = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n, start = performance.now();
  for (let i = 0; i <= src.length; i++) { parse(src.slice(0, i)); parse(src.slice(i)); }
  for (let i = 0; i < 3000; i++) { let t = src; for (let k = 0; k < 4; k++) { const p = r(t.length); t = t.slice(0, p) + (r(2) ? marks[r(marks.length)] : '') + t.slice(p + r(6)); } parse(t); const p = r(t.length); check(t, M, P); complete(t, p, M, P); hover(t, p, M, P); definition(t, p, M, P); }
  for (const c of ['(', '{', '[', 'a.', 'function(', '{a=', '!', 'if(', 'x?', '"', '/*', 'class ', '-', 'a(', 'switch(a){case ']) parse(c.repeat(20000));
  expect(performance.now() - start).toBeLessThan(15000);
});
test('is quick enough to run while typing', () => {
  const big = Array.from({ length: 1000 }, (_, i) => `function Step${i}(a) {\n  local d = Entities.FindByName(null, "door_1")\n  EntFire("exit_door", "Open", "", ${i})\n  if (a > ${i}) printl("step " + a)\n}`).join('\n'), t: number[] = [], c: number[] = [];
  for (let i = 0; i < 12; i++) { let a = performance.now(); parse(big + ' '.repeat(i)); t.push(performance.now() - a); a = performance.now(); check(big + ' '.repeat(i), M, P); c.push(performance.now() - a); }
  console.log(`5,000 lines: read in ${t.sort((a, b) => a - b)[6].toFixed(1)} ms, checked in ${c.sort((a, b) => a - b)[6].toFixed(1)} ms`);
  expect(t[6]).toBeLessThan(60); expect(c[6]).toBeLessThan(150);
});
test('knows which locals can be used where', () => {
  const t = 'function A(p) { local x = 1; if (x) { local y = 2; \n } local f = function(q) { \t } }', s = parse(t), names = (o: number) => localsAt(s, o).map((v) => v.name);
  expect(names(t.indexOf('\n'))).toEqual(['y', 'x', 'p']); expect(names(t.indexOf('\t'))).toEqual(['q']);
});

test('warns about names and inputs that do not exist', () => {
  expect(says('EntFire("exit_dor", "Open")')).toEqual(['No entity in the map is named "exit_dor". Did you mean "exit_door"?']);
  expect(says('EntFire("exit_door", "Opne")')).toEqual(['"exit_door" has no input "Opne". Did you mean "Open"?']);
  expect(says('local d = Entities.FindByName(null, "exit_door")\nEntFireByHandle(d, "Trigger", "", 0, null, null)')).toEqual(['"exit_door" has no input "Trigger".']);
  expect(says('EntFireByHandle(EntityGroup[1], "Open", "", 0, null, null)')).toEqual(['"door_relay" has no input "Open".']);
  expect(says('local d = Entities.FindByName(null, "func_door")')).toEqual(['"func_door" is a class, not a name. Use Entities.FindByClassname to find it.']);
  expect(says('EntFire("door_1", "SetParent", "exit_dor")')).toHaveLength(1);
  const p = check('EntFire("exit_door", "Opne")', M, P)[0]; expect(p.fix).toBe('Open'); expect('EntFire("exit_door", "Opne")'.slice(p.from, p.to)).toBe('Opne');
});
test('says nothing when it cannot be sure', () => {
  for (const t of ['EntFire("EXIT_DOOR", "open")', 'EntFire("door_*", "Close")', 'EntFire("nothing_*", "Close")', 'EntFire("!self", "RunScriptCode", "x()")', 'EntFire("!activator", "Whatever")', 'EntFire("func_door", "Close")', 'EntFire("info_player_start", "Enable")', 'EntFire("lift-door", "Open")', 'EntFire("@global", "Open")', 'EntFire("door_" + 3, "Open")', 'local n = "x"; EntFire(n, "Opne")',
    'EntFire("exit_door", "AddOutput", "targetname other"); EntFire("other", "Trigger")', 'EntFire("made_3", "Open"); x.__KeyValueFromString("targetname", "made_" + 3)', 'if (Entities.FindByName(null, "maybe")) x()', 'local m = Entities.FindByName(null, "maybe"); if (m != null) m.Destroy()', 'EntFire("player", "SetHealth", "1")', 'EntFire("exit_door", "FireUser1")', 'function EntFire(a, b) {}\nEntFire("gone", "x")', 'if (GetMapName() == "a") EntFire("gone", "x")', 'if (self.GetClassname() == "func_rotating") EntFireByHandle(self, "Start", "", 0, null, null)', 'EntFire("exit_', 'EntFire("exit_door", "Op'])
    expect([t, check(t, M, P).filter((x) => x.level === 'warning')]).toEqual([t, []]);
  const bad = 'EntFire("gone", "Open")';
  expect(says(bad, NO_MAP)).toEqual([]); expect(says(bad, info('', { partial: true }))).toEqual([]); expect(says(bad, info(ent(9, { classname: 'func_instance', file: 'x.vmf' })))).toEqual([]);
  expect(says(bad, info('', { path: 'C:\\maps\\instances\\lift.vmf' }))).toEqual([]); expect(says(bad)).toHaveLength(1);
});
test('knows the names inside instances when it may read them', () => {
  const lift = Doc.load(world + ent(2, { classname: 'func_door', targetname: 'door' }) + ent(3, { classname: 'logic_relay', targetname: '@go' }) + ent(4, { classname: 'logic_relay', targetname: '$who' })), i = info(ent(9, { classname: 'func_instance', targetname: 'b', file: 'x.vmf', fixup_style: '1', replace01: '$who bob' }), { instance: () => lift });
  expect(i.entities.filter((e) => e.inside).map((e) => e.name)).toEqual(['lift-door', '@go', 'lift-$who', 'door-b', '@go', 'bob-b']);
  expect(offers('EntFire("lift-|")', i)).toContain('lift-door'); expect(says('EntFire("lift-door", "Opne")', { ...i, loose: false })).toEqual(['"lift-door" has no input "Opne". Did you mean "Open"?']);
});
test('reports a slip in one of the game\'s own functions, and nothing else', () => {
  expect(says('EntFireByHandel(self, "Trigger", "", 0, null, null)')).toEqual(['There is no function "EntFireByHandel". Did you mean "EntFireByHandle"?']);
  expect(says('self.GetOrgin()')).toEqual(['There is no function "GetOrgin". Did you mean "GetOrigin"?']); expect(says('Entities.FindByname(null, "exit_door")')).toEqual(['There is no function "FindByname". Did you mean "FindByName"?']);
  expect(says('OpenTheGates(); thing.GetOrgin(); self.Fly()')).toEqual([]); expect(says('IncludeScript("lib.nut"); prinl("x")')).toEqual([]); expect(says('CBaseEntity.GetOrgin <- function() {}; self.GetOrgin()')).toEqual([]);
});
test('reports outputs that run a function no script has', () => {
  const more = ent(20, { classname: 'logic_relay', targetname: 'start' }, [['OnTrigger', 'brain', 'RunScriptCode', 'Begin(1); printl(`hi`)', '0', '-1'], ['OnTrigger', 'brain', 'CallScriptFunction', 'Finish', '0', '-1'], ['OnTrigger', 'brain', 'RunScriptCode', 'Other()', '0', '-1']]) + ent(21, { classname: 'logic_script', targetname: 'other', vscripts: 'other.nut' });
  const read = (s: string) => ({ 'chamber/main': 'function Begn(n) {}\nfunction Finish() {}', other: '::Other <- function() {}' })[scriptKey(s)] ?? null, i = info(more, { read });
  expect(i.calls.map((c) => [c.from, c.fn, c.script, c.by])).toEqual([['start', 'Begin', P, 'OnTrigger'], ['start', 'Finish', P, 'OnTrigger'], ['start', 'Other', P, 'OnTrigger']]);
  expect(checkCalls(i)).toEqual([{ level: 'warning', text: '"start" runs "Begin" on "brain" with OnTrigger, but its script has no such function.', uids: [i.calls[0].uid] }]);
  expect(says(read(P)!, i)).toEqual(['"start" runs "Begin" on "brain" with OnTrigger, but its script has no such function. Did you mean "Begn"?']);
  expect(checkCalls(info(more, { read: (s: string) => scriptKey(s) === 'other' ? null : read(s) }))).toEqual([]);
});

test('suggests what fits the place', () => {
  expect(offers('EntFire("|")').slice(0, 5)).toEqual(['brain', 'door_1', 'door_relay', 'exit_door', 'lift']);
  expect(offers('EntFire("ex|')).toEqual(['exit_door']); expect(offers('Entities.FindByName(null, "door|")')).toEqual(['door_1', 'door_relay', 'exit_door']);
  const i = offers('EntFire("exit_door", "|'); expect(i.slice(0, 4)).toEqual(['Close', 'Kill', 'Open', 'SetSpeed']); expect(i).not.toContain('Trigger');
  expect(offers('EntFire("door_*", "|")')).toEqual(expect.arrayContaining(['Open', 'Trigger'])); expect(offers('EntFire(name, "|")')[0]).toBe('Kill');
  expect(offers('EntFireByHandle(EntityGroup[1], "Tr|", "", 0, null, null)')).toEqual(['Trigger']);
  expect(offers('function A(where) {\n  wh|\n}')).toEqual(['where', 'while']); expect(offers('EntF|')).toEqual(['EntFire', 'EntFireByHandle', 'DoEntFire']);
  expect(offers('Entities.|')).toContain('FindByName'); expect(offers('Entities.|')).not.toContain('GetOrigin'); expect(offers('self.GetOr|')).toEqual(['GetOrigin']); expect(offers('self.GetOrigin().L|')).toEqual(expect.arrayContaining(['Length', 'LengthSqr']));
  expect(offers('T <- { speed = 1, function run() {} }\nT.|')).toEqual(['speed', 'run']); expect(offers('local d = Entities.FindByName(null, "exit_door")\nd.ConnectOutput("|')).toEqual(['OnFullyOpen', 'OnOpen', 'OnUser1', 'OnUser2', 'OnUser3', 'OnUser4']);
  expect(offers('// EntF|')).toEqual([]); expect(offers('local x = 5|')).toEqual([]); expect(offers('printl("exit|")')).toEqual([]); expect(offers('function On|')).toEqual(['OnPostSpawn']);
  const c = at('EntFire("exit_door", "Op|en")'); expect(complete(c.text, c.at, M, P)).toMatchObject({ from: 22, to: 26 });
});
test('explains and finds things', () => {
  const h = (t: string) => { const c = at(t); return hover(c.text, c.at, M, P); }, d = (t: string) => { const c = at(t); return definition(c.text, c.at, M, P); };
  expect(h('Ent|Fire("a")')?.code).toBe('void EntFire(string target, string input, string value?, float delay?, handle activator?)');
  expect(h('EntFire("exit|_door")')).toMatchObject({ code: 'exit_door', text: 'An entity in the map, func_door.' }); expect(h('EntFire("exit_door", "Op|en")')).toMatchObject({ code: 'Open', text: 'Opens the door.' });
  expect(h('se|lf')?.text).toContain('"brain", logic_script'); expect(h('// Starts.\nfunction Go(a) {}\nG|o()')).toMatchObject({ code: 'function Go(a)', text: 'Starts.' });
  const uid = M.entities.find((e) => e.name === 'exit_door')!.uid;
  expect(d('EntFire("exit|_door")')).toEqual({ kind: 'entity', name: 'exit_door', uids: [uid] }); expect(d('function Go() {}\nG|o()')).toEqual({ kind: 'script', path: P, offset: 9 }); expect(d('IncludeScript("li|b")')).toEqual({ kind: 'file', path: 'lib' });
  expect(d('function A(p) { return p| }')).toEqual({ kind: 'script', path: P, offset: 11 }); expect(d('printl|("x")')).toBeNull();
});
test('lists the names a script uses', () => {
  const t = 'EntFire("exit_door", "SetParent", "door_1")\nlist <- ["door_relay", "x"]\nSendToConsole("ent_fire exit_door Open")\nEntFire("door_*", "Open"); EntFire("!self", "x")';
  expect(namesIn(t).map((n) => n.name)).toEqual(['exit_door', 'door_1', 'exit_door']); const all = namesIn(t, ['door_relay']); expect(all.map((n) => [n.name, n.sure])).toContainEqual(['door_relay', false]);
  for (const n of all) expect(t.slice(n.from, n.to)).toBe(n.name);
});
test('the list of functions holds together', () => {
  expect(new Set(API.map((f) => (f.of ?? '') + '.' + f.name)).size).toBe(API.length); expect(API.every((f) => f.help.endsWith('.'))).toBe(true);
  expect(GLOBALS.has('EntFire')).toBe(true); expect(membersOf(scriptClass('player')).map((f) => f.name)).toEqual(expect.arrayContaining(['TurnOnPotatos', 'IsNoclipping', 'GetOrigin'])); expect(lex('a`b`', true).count).toBe(3);
});

const P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2', nuts = (d: string): string[] => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((f) => f.isDirectory() ? nuts(path.join(d, f.name)) : /\.nut$/i.test(f.name) ? [path.join(d, f.name)] : []) : [];
test.skipIf(!existsSync(P2))('reads every script in the Portal 2 folder without a false error', () => {
  const files = ['portal2', 'portal2_dlc1', 'portal2_dlc2', 'update', 'bee2', 'dev_assets', 'hammer'].flatMap((m) => nuts(`${P2}/${m}/scripts`)), bad = files.flatMap((f) => check(readFileSync(f, 'latin1'), NO_MAP, f).filter((p) => p.level === 'error').map((p) => `${f}: ${p.text}`));
  console.log(`${files.length} scripts`); expect(bad).toEqual([]);
});
