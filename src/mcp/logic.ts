/** Reads "door = (button AND laser) OR override" and plans the logic entities for it. No editor here, so it can be tested on its own. */
export type Expr = { op: 'var'; name: string; not: boolean } | { op: 'and' | 'or'; of: Expr[] };
const HOW = 'Write it like: exit_door = (button AND laser) OR override';

export function parseLogic(text: string): { target: string; expr: Expr } {
  const T: { t: string; q: boolean }[] = [];
  const re = /\s*(?:"([^"]*)"|(&&|\|\||[()=!])|([^\s()=!&|"]+))/gy;
  let m: RegExpExecArray | null, end = 0;
  while (end < text.trimEnd().length) { re.lastIndex = end; m = re.exec(text); if (!m) throw new Error(`Cannot read the logic at "${text.slice(end, end + 20)}". ${HOW}`); end = re.lastIndex; T.push(m[1] !== undefined ? { t: m[1], q: true } : { t: m[2] ?? m[3], q: false }); }
  let p = 0;
  const is = (...w: string[]) => !!T[p] && !T[p].q && w.includes(T[p].t.toUpperCase());
  const name = (): string => { const x = T[p]; if (!x || (!x.q && /^(AND|OR|NOT|XOR|&&|\|\||[()=!])$/i.test(x.t)) || !x.t) throw new Error(`Expected a name ${x ? `but found "${x.t}"` : 'at the end'}. ${HOW}`); p++; return x.t; };
  const target = name();
  if (!is('=')) throw new Error(`There is no "=" after "${target}". ${HOW}`);
  p++;
  const join = (op: 'and' | 'or', l: Expr[]): Expr => (l.length === 1 ? l[0] : { op, of: l.flatMap((x) => (x.op === op ? x.of : [x])) });
  // NOT is pushed down to the names, where it only swaps what counts as on.
  const flip = (e: Expr): Expr => (e.op === 'var' ? { ...e, not: !e.not } : { op: e.op === 'and' ? 'or' : 'and', of: e.of.map(flip) });
  const unit = (): Expr => { if (is('NOT', '!')) { p++; return flip(unit()); } if (is('(')) { p++; const e = or(); if (!is(')')) throw new Error(`A bracket is not closed. ${HOW}`); p++; return e; } return { op: 'var', name: name(), not: false }; };
  const and = (): Expr => { const l = [unit()]; while (is('AND', '&&')) { p++; l.push(unit()); } return join('and', l); };
  const or = (): Expr => { const l = [and()]; while (is('OR', '||')) { p++; l.push(and()); } return join('or', l); };
  const expr = or();
  if (p < T.length) throw new Error(is('XOR') ? `XOR is not supported. a XOR b is the same as (a AND NOT b) OR (NOT a AND b).` : `"${T[p].t}" was not expected there. Use AND, OR, NOT and brackets. ${HOW}`);
  return { target, expr };
}
export function namesIn(e: Expr): string[] { return [...new Set(e.op === 'var' ? [e.name] : e.of.flatMap(namesIn))]; }
/** Whether the condition holds while everything is off, as it is when the map starts. */
export const atStart = (e: Expr): boolean => (e.op === 'var' ? e.not : e.op === 'and' ? e.of.every(atStart) : e.of.some(atStart));

export interface Wire { from: string; output: string; to: string; input: string; param: string }
export interface Made { name: string; cls: string; keys: [string, string][] }
/** A signal: two outputs or inputs that mean on and off. */
export interface Pair { on: string; off: string | null }
/**
 * logic_branch remembers one yes or no, and logic_branch_listener watches several of them. Both exist in every
 * Portal 2 based game, unlike logic_gate. Sources are written as `@name`, the target as `@@`.
 */
export function planLogic(expr: Expr, base: string, signals: Map<string, Pair>, target: Pair): { made: Made[]; wires: Wire[] } {
  const made: Made[] = [], wires: Wire[] = [], leaves = new Map<string, string>(), count = { and: 0, or: 0 };
  const clean = (s: string) => s.replace(/[^\w-]+/g, '_'), taken = new Set<string>();
  const fresh = (n: string) => { let r = n; for (let i = 2; taken.has(r); i++) r = `${n}_${i}`; taken.add(r); return r; };
  const wire = (from: string, output: string | null, to: string, input: string | null, param = '') => { if (output && input) wires.push({ from, output, to, input, param }); };
  const branch = (name: string, on: boolean) => { made.push({ name, cls: 'logic_branch', keys: [['InitialValue', on ? '1' : '0']] }); return name; };
  const leaf = (e: Extract<Expr, { op: 'var' }>) => {
    const k = (e.not ? '!' : '') + e.name, old = leaves.get(k); if (old) return old;
    const n = branch(fresh(`${base}_${e.not ? 'not_' : ''}${clean(e.name)}`), e.not), s = signals.get(e.name)!;
    leaves.set(k, n); wire('@' + e.name, s.on, n, 'SetValue', e.not ? '0' : '1'); wire('@' + e.name, s.off, n, 'SetValue', e.not ? '1' : '0'); return n;
  };
  const node = (e: Expr, out: (listener: string, op: 'and' | 'or') => void) => {
    if (e.op === 'var') return;
    const kids = e.of.map((x) => { if (x.op === 'var') return leaf(x); const b = branch(fresh(`${base}_${x.op}_result`), atStart(x)); node(x, (l, op) => { wire(l, 'OnAllTrue', b, 'SetValue', '1'); wire(l, 'OnMixed', b, 'SetValue', op === 'or' ? '1' : '0'); wire(l, 'OnAllFalse', b, 'SetValue', '0'); }); return b; });
    const uniq = [...new Set(kids)];
    if (uniq.length > 16) throw new Error('One AND or OR can join at most 16 things. Split it with brackets.');
    const l = fresh(`${base}_${e.op}${++count[e.op] > 1 ? count[e.op] : ''}`);
    made.push({ name: l, cls: 'logic_branch_listener', keys: uniq.map((k, i) => [`Branch${String(i + 1).padStart(2, '0')}`, k]) });
    out(l, e.op);
  };
  if (expr.op === 'var') { const s = signals.get(expr.name)!; wire('@' + expr.name, expr.not ? s.off : s.on, '@@', target.on); wire('@' + expr.name, expr.not ? s.on : s.off, '@@', target.off); }
  else node(expr, (l, op) => { wire(l, 'OnAllTrue', '@@', target.on); wire(l, 'OnMixed', '@@', op === 'or' ? target.on : target.off); wire(l, 'OnAllFalse', '@@', target.off); });
  if (atStart(expr)) { const a = fresh(`${base}_start`); made.push({ name: a, cls: 'logic_auto', keys: [['spawnflags', '1']] }); wire(a, 'OnMapSpawn', '@@', target.on); }
  return { made, wires };
}

const ONS: [string, string][] = [['OnPressed', 'OnUnPressed'], ['OnPressed', 'OnButtonReset'], ['OnPowered', 'OnUnpowered'], ['OnPressed', 'OnOut'], ['OnStartTouchAll', 'OnEndTouchAll'], ['OnStartTouch', 'OnEndTouchAll'], ['OnStartTouch', 'OnEndTouch'], ['OnActivated', 'OnDeactivated'], ['OnFullyOpen', 'OnFullyClosed']];
const SETS: [string, string][] = [['Open', 'Close'], ['TurnOn', 'TurnOff'], ['Enable', 'Disable'], ['Activate', 'Deactivate'], ['Start', 'Stop'], ['StartForward', 'Stop']];
/** Picks the pair that means on and off out of what a class really has. */
export function guess(has: string[], what: 'outputs' | 'inputs'): Pair | null {
  const get = (n: string) => has.find((x) => x.toLowerCase() === n.toLowerCase());
  for (const [a, b] of what === 'outputs' ? ONS : SETS) { const on = get(a), off = get(b); if (on && off) return { on, off }; }
  return null;
}
