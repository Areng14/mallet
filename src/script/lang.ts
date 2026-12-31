/** Reads Squirrel 2.2, the language of Portal 2's scripts. Half-typed text is normal here: it never throws, and what it could read is always returned. */
export const enum T { End, Id, Word, Num, Str, Op, Note }
export const KEYWORDS = ['break', 'case', 'catch', 'class', 'clone', 'const', 'constructor', 'continue', 'default', 'delegate', 'delete', 'do', 'else', 'enum', 'extends', 'false', 'for', 'foreach', 'function', 'if', 'in', 'instanceof', 'local', 'null', 'parent', 'resume', 'return', 'static', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'vargc', 'vargv', 'while', 'yield'];
const WORDS = new Set(KEYWORDS), STARTS = new Set(['break', 'class', 'const', 'continue', 'do', 'enum', 'for', 'foreach', 'if', 'local', 'return', 'switch', 'throw', 'try', 'while', 'yield']);

export interface Fault { from: number; to: number; text: string; /** The game reads it anyway. */ soft?: boolean }
export interface Tokens { kind: Uint8Array; from: Int32Array; to: Int32Array; /** A new line starts before this token. */ line: Uint8Array; count: number; faults: Fault[] }

const isId = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || (c >= 48 && c <= 57), isNum = (c: number) => c >= 48 && c <= 57;
const OPS3 = new Set(['...', '<=>', '>>>']), OPS2 = new Set(['<-', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '::', '<<', '>>', '</', '/>']);

/** Comments are kept, as `T.Note`, so the same tokens can color the text. `tick` lets ` stand for a quote, as it does inside a map. */
export function lex(s: string, tick = false): Tokens {
  let cap = 256 + (s.length >> 2), kind = new Uint8Array(cap), from = new Int32Array(cap), to = new Int32Array(cap), line = new Uint8Array(cap), count = 0, i = 0, nl = 1;
  const n = s.length, faults: Fault[] = [];
  const put = (k: T, a: number, b: number) => {
    if (count === cap) { cap *= 2; const g = <A extends Uint8Array | Int32Array>(o: A): A => { const x = new (o.constructor as new (n: number) => A)(cap); x.set(o); return x; }; kind = g(kind); from = g(from); to = g(to); line = g(line); }
    kind[count] = k; from[count] = a; to[count] = b; line[count++] = nl; if (k !== T.Note) nl = 0;
  };
  while (i < n) {
    const c = s.charCodeAt(i), a = i;
    if (c === 10) { nl = 1; i++; continue; }
    if (c <= 32 || c === 0xfeff || c === 160) { i++; continue; }
    if (isNum(c)) {
      if (c === 48 && (s.charCodeAt(i + 1) | 32) === 120) { i += 2; while (i < n && /[0-9a-f]/i.test(s[i])) i++; } else {
        while (isNum(s.charCodeAt(i))) i++;
        if (s[i] === '.' && !(isId(s.charCodeAt(i + 1)) && !isNum(s.charCodeAt(i + 1))) && s[i + 1] !== '.') { i++; while (isNum(s.charCodeAt(i))) i++; }
        if ((s.charCodeAt(i) | 32) === 101 && /[0-9+-]/.test(s[i + 1] ?? '')) { i += 2; while (isNum(s.charCodeAt(i))) i++; }
      }
      put(T.Num, a, i); continue;
    }
    if (isId(c)) { while (i < n && isId(s.charCodeAt(i))) i++; put(WORDS.has(s.slice(a, i)) ? T.Word : T.Id, a, i); continue; }
    if (c === 47 && s[i + 1] === '/' || c === 35) { while (i < n && s.charCodeAt(i) !== 10) i++; put(T.Note, a, i); continue; }
    if (c === 47 && s[i + 1] === '*') {
      const e = s.indexOf('*/', i + 2); i = e < 0 ? n : e + 2;
      if (e < 0) faults.push({ from: a, to: a + 2, text: 'This comment is never closed. Add */ where it should end.' });
      put(T.Note, a, i); if (s.slice(a, i).includes('\n')) nl = 1; continue;
    }
    if (c === 34 || (tick && c === 96)) {
      i++;
      while (i < n && s.charCodeAt(i) !== c && s.charCodeAt(i) !== 10) i += s.charCodeAt(i) === 92 && i + 1 < n && s.charCodeAt(i + 1) !== 10 ? 2 : 1;
      if (i < n && s.charCodeAt(i) === c) i++; else { if (i > n) i = n; if (s.charCodeAt(i - 1) === 13) i--; faults.push({ from: a, to: i, text: 'This text has no closing quote.' }); }
      put(T.Str, a, i); continue;
    }
    if (c === 64 && s[i + 1] === '"') {
      i += 2;
      for (;;) { const e = s.indexOf('"', i); if (e < 0) { i = n; faults.push({ from: a, to: a + 2, text: 'This text has no closing quote.' }); break; } i = e + 1; if (s[i] !== '"') break; i++; }
      put(T.Str, a, i); continue;
    }
    if (c === 39) {
      const m = /^'(?:\\x[0-9a-f]+|\\.|[^'\\\n])'/i.exec(s.slice(i, i + 12));
      if (m) i += m[0].length; else { i++; while (i < n && s[i] !== "'" && s[i] !== '\n') i++; if (s[i] === "'") i++; faults.push({ from: a, to: i, text: "Single quotes hold exactly one character. Use double quotes for text." }); }
      put(T.Num, a, i); continue;
    }
    i += OPS3.has(s.slice(i, i + 3)) ? 3 : OPS2.has(s.slice(i, i + 2)) ? 2 : 1;
    if (i === a + 1 && !'{}[]()<>=+-*/%!&|^~?:;,.@'.includes(s[a])) { faults.push({ from: a, to: i, text: `The character ${s[a]} is not allowed here.` }); continue; }
    put(T.Op, a, i);
  }
  put(T.End, n, n);
  return { kind, from, to, line, count, faults };
}

interface At { from: number; to: number }
export type Node = At & (
  | { k: 'id'; name: string; /** Written with :: in front. */ root?: boolean }
  | { k: 'str'; value: string; /** Where the text inside the quotes is. Null when escapes make the two differ. */ in: [number, number]; plain: boolean; open: boolean }
  | { k: 'num' | 'lit'; text: string }
  | { k: 'dot'; of: Node; name: string; at: [number, number] }
  | { k: 'idx'; of: Node; by: Node | null }
  | Call
  | { k: 'fn'; fn: Sym }
  | { k: 'table'; kids: Sym[]; cls: boolean; base?: Node }
  | { k: 'arr' | 'op'; kids: Node[]; op?: string });
export type Call = At & { k: 'call'; fn: Node; args: Node[]; /** Just after "(" and just before ")". */ in: [number, number]; commas: number[] };
export type StrNode = Extract<Node, { k: 'str' }>;
export type DotNode = Extract<Node, { k: 'dot' }>;
export type SymKind = 'function' | 'class' | 'variable' | 'const' | 'enum' | 'param' | 'local';
export interface Sym { name: string; kind: SymKind; /** The name itself. */ from: number; to: number; /** End of the whole declaration. */ end: number; params?: string[]; value?: Node; kids?: Sym[]; /** Made while the file is read, not later when a function runs. */ top: boolean }
export interface Scope { from: number; to: number; /** Functions do not see the locals around them. */ fn: boolean; vars: Sym[]; kids: Scope[] }
export interface Script {
  text: string; tokens: Tokens; faults: Fault[];
  /** Everything the script adds to its own scope or to the root table. */
  slots: Sym[]; /** Added to something else: `Thing.part <- 1`. */ parts: { of: string; sym: Sym }[];
  scope: Scope; calls: Call[]; dots: DotNode[]; strings: StrNode[]; includes: { file: string | null; node: Node }[];
  /** How often each plain name is given a value, declarations included. */ sets: Map<string, number>;
  /** Every name the file declares anywhere. */ names: Set<string>;
  /** The name each value is stored under. */
  gives: Map<Node, string>;
  /** Expressions the script tests, so it is ready for them to be null. */
  tests: Set<Node>;
  /** Names are made at run time, so a missing one proves nothing. */ dynamic: boolean;
}

const BIN = new Set(['+', '-', '*', '/', '%', '==', '!=', '<', '>', '<=', '>=', '<=>', '&&', '||', '&', '|', '^', '<<', '>>', '>>>', 'in', 'instanceof']), SET = new Set(['=', '<-', '+=', '-=', '*=', '/=', '%=']), DEEP = 300;

class Parser {
  t: Tokens; i = 0; end = 0; panic = false; quiet = false; deep = 0; inFn = 0;
  faults: Fault[] = []; slots: Sym[] = []; parts: Script['parts'] = []; calls: Call[] = []; dots: DotNode[] = []; strings: StrNode[] = []; includes: Script['includes'] = [];
  sets = new Map<string, number>(); names = new Set<string>(); dynamic = false; tests = new Set<Node>(); gives = new Map<Node, string>(); scope: Scope;
  k = T.End; v = ''; a = 0; nl = false;
  constructor(readonly s: string, tick: boolean) { this.t = lex(s, tick); this.scope = { from: 0, to: s.length, fn: true, vars: [], kids: [] }; this.i = -1; this.next(); this.end = 0; }
  next() {
    const t = this.t; if (this.i >= 0) this.end = t.to[this.i];
    if (this.i < t.count - 1) this.i++;
    while (t.kind[this.i] === T.Note) this.i++;
    this.k = t.kind[this.i]; this.a = t.from[this.i]; this.nl = t.line[this.i] === 1;
    this.v = this.k === T.Str || this.k === T.Num ? '' : this.s.slice(this.a, t.to[this.i]);
  }
  /** The next token is this word or sign. */
  is(v: string) { return this.v === v && (this.k === T.Op || this.k === T.Word); }
  eat(v: string) { if (!this.is(v)) return false; this.next(); return true; }
  to() { return this.t.to[this.i]; }
  fail(text: string, from = this.a, to = this.to()) { if (!this.panic && !this.quiet) this.faults.push({ from, to: Math.max(to, from), text }); this.panic = true; }
  /** Marks the end of what came before, where something is missing. */
  lack(text: string) { this.fail(text, Math.max(0, this.end - 1), this.end || 1); }
  need(v: string, text: string) { if (this.eat(v)) return true; this.lack(text); return false; }
  seen() { return this.k === T.End ? 'the end of the file' : this.k === T.Str ? 'this text' : this.k === T.Num ? this.s.slice(this.a, this.to()) : this.v; }

  note(name: string) { this.names.add(name); this.sets.set(name, (this.sets.get(name) ?? 0) + 1); }
  sym(name: string, kind: SymKind, from: number, to: number, more: Partial<Sym> = {}): Sym { return { name, kind, from, to, end: this.end, top: !this.inFn, ...more }; }
  /** Reads a name being declared. */
  name(what: string): { name: string; from: number; to: number } | null {
    if (this.k === T.Id) { const r = { name: this.v, from: this.a, to: this.to() }; this.next(); return r; }
    if (this.k === T.Word && !this.nl) this.fail(`"${this.v}" is a word the language uses itself, so it cannot be ${what}.`); else this.lack(`A name is missing here. This needs ${what}.`);
    return null;
  }
  local(kind: 'param' | 'local', at: { name: string; from: number; to: number }, value?: Node) { const s = this.sym(at.name, kind, at.from, at.to, { value }); this.note(at.name); this.scope.vars.push(s); return s; }
  within<R>(fn: boolean, from: number, run: () => R): R {
    const up = this.scope; this.scope = { from, to: this.s.length, fn, vars: [], kids: [] }; up.kids.push(this.scope); if (fn) this.inFn++;
    const r = run(); this.scope.to = this.k === T.End && this.panic ? this.s.length : this.end; this.scope = up; if (fn) this.inFn--; return r;
  }

  file(): Script {
    while (this.k !== T.End) {
      const at = this.i;
      this.statement();
      if (this.i === at) { if (this.is('}')) this.fail('This } has no matching {.'); else this.fail(`"${this.seen()}" does not belong here.`); this.next(); this.panic = false; this.quiet = true; }
    }
    const { tokens = this.t, ...o } = this as unknown as Script;
    return { text: this.s, tokens, faults: [...this.t.faults, ...o.faults].sort((x, y) => x.from - y.from), slots: o.slots, parts: o.parts, scope: o.scope, calls: o.calls, dots: o.dots, strings: o.strings, includes: o.includes, sets: o.sets, names: o.names, dynamic: o.dynamic, tests: o.tests, gives: o.gives };
  }
  /** After a mistake, goes on at the next line or statement. */
  sync() {
    while (this.k !== T.End && !this.is('}') && !this.is('{')) { if (this.eat(';')) break; this.next(); if (this.nl) break; }
    this.panic = false; this.quiet = true;
  }
  statement() {
    if (++this.deep > DEEP) this.fail('This is nested too deeply to read.');
    else {
      this.panic = false; const at = this.i;
      this.inner();
      if (this.panic) { if (this.i === at && !this.is('}')) this.next(); this.sync(); } else if (this.i !== at) this.quiet = false;
    }
    this.deep--;
  }
  /** One statement must end before the next begins on the same line. */
  stop() { if (this.panic || this.eat(';') || this.nl || this.k === T.End || this.is('}') || this.s[this.end - 1] === '}' || (this.inFn && (this.is(')') || this.is(',') || this.is(']')))) return; this.fail(`"${this.seen()}" cannot follow on the same line. A comma, an operator or a ; is missing before it.`); }
  body() { this.statement(); }
  block(from: number) {
    while (!this.is('}') && this.k !== T.End) { const at = this.i; this.statement(); if (this.i === at) { if (!this.is('}')) { this.fail(`"${this.seen()}" does not belong here.`); this.next(); this.panic = false; this.quiet = true; } } }
    if (!this.eat('}')) this.fail('This { is never closed.', from, from + 1);
  }
  group(what: string) { if (!this.need('(', `"${what}" needs a ( after it.`)) return; const from = this.end - 1; if (this.is(')')) this.fail(`"${what}" needs something between ( and ).`); else this.tests.add(this.comma()); this.close(from); }
  close(from: number) { if (this.panic || this.eat(')')) return; if (this.nl || this.k === T.End || this.is('}') || this.is(';')) this.fail('This ( is never closed.', from, from + 1); else this.fail(`A ) or an operator is missing before "${this.seen()}".`); }
  comma() { let e = this.expr(); while (!this.panic && this.eat(',')) e = this.expr(); return e; }

  inner(): void {
    const v = this.k === T.Word || this.k === T.Op ? this.v : '', from = this.a;
    switch (v) {
      case ';': this.next(); return;
      case '{': this.next(); this.within(false, from, () => this.block(from)); return;
      case '}': return;
      case 'if': this.next(); this.group('if'); if (this.panic) return; this.within(false, this.end, () => this.body()); if (this.eat('else')) this.within(false, this.end, () => this.body()); return;
      case 'while': this.next(); this.group('while'); if (!this.panic) this.within(false, this.end, () => this.body()); return;
      case 'do': this.next(); this.within(false, this.end, () => this.body()); if (this.need('while', '"do" needs "while (...)" after its block.')) { this.group('while'); this.stop(); } return;
      case 'for': this.next(); this.within(false, from, () => {
        if (!this.need('(', '"for" needs a ( after it.')) return;
        const at = this.end - 1;
        if (this.is('local')) this.locals(); else if (!this.is(';')) this.comma();
        if (this.panic || !this.need(';', '"for" needs two ; between its parts.')) return;
        if (!this.is(';')) this.comma();
        if (this.panic || !this.need(';', '"for" needs two ; between its parts.')) return;
        if (!this.is(')')) this.comma();
        this.close(at); if (!this.panic) this.body();
      }); return;
      case 'foreach': this.next(); this.within(false, from, () => {
        if (!this.need('(', '"foreach" needs a ( after it.')) return;
        const at = this.end - 1, one = this.name('a name for each item'); if (!one) return;
        this.local('local', one);
        if (this.eat(',')) { const two = this.name('a name for each item'); if (!two) return; this.local('local', two); }
        if (!this.need('in', '"foreach" needs "in" and then the list to go through.')) return;
        this.expr(); this.close(at); if (!this.panic) this.body();
      }); return;
      case 'switch': this.next(); this.group('switch'); if (this.panic || !this.need('{', '"switch" needs a { after it.')) return; this.within(false, this.end - 1, () => {
        const open = this.end - 1;
        while (!this.is('}') && this.k !== T.End) {
          const at = this.i;
          if (this.eat('case')) { this.expr(); if (!this.panic) this.need(':', '"case" needs a : after its value.'); if (this.panic) this.sync(); }
          else if (this.eat('default')) { this.need(':', '"default" needs a : after it.'); if (this.panic) this.sync(); } else this.statement();
          if (this.i === at) this.next();
        }
        if (!this.eat('}')) this.fail('This { is never closed.', open, open + 1);
      }); return;
      case 'local': this.locals(); this.stop(); return;
      case 'return': case 'yield': this.next(); if (!this.nl && !this.is(';') && !this.is('}') && this.k !== T.End) this.comma(); this.stop(); return;
      case 'break': case 'continue': this.next(); this.stop(); return;
      case 'throw': this.next(); this.comma(); this.stop(); return;
      case 'try': this.next(); this.within(false, this.end, () => this.body()); if (!this.need('catch', '"try" needs a "catch (error)" after its block.')) return;
        this.within(false, this.end, () => { if (!this.need('(', '"catch" needs a ( after it.')) return; const at = this.end - 1, n = this.name('a name for the error'); if (!n) return; this.local('local', n); this.close(at); if (!this.panic) this.body(); }); return;
      case 'const': { this.next(); const n = this.name('a name for the constant'); if (!n || !this.need('=', 'A constant needs = and a value.')) return; const value = this.expr(); this.note(n.name); this.slots.push(this.sym(n.name, 'const', n.from, n.to, { value })); this.stop(); return; }
      case 'enum': { this.next(); const n = this.name('a name for the enum'); if (!n || !this.need('{', 'An enum needs a { after its name.')) return; const open = this.end - 1, kids: Sym[] = [];
        while (!this.panic && this.k === T.Id) { const m = this.name('a name')!; let value: Node | undefined; if (this.eat('=')) value = this.expr(); this.names.add(m.name); kids.push(this.sym(m.name, 'const', m.from, m.to, { value })); this.eat(','); }
        if (!this.panic && !this.eat('}')) this.fail(this.k === T.End ? 'This { is never closed.' : `"${this.seen()}" does not belong in an enum.`, this.k === T.End ? open : undefined, this.k === T.End ? open + 1 : undefined);
        this.note(n.name); this.slots.push(this.sym(n.name, 'enum', n.from, n.to, { kids })); return; }
      case 'function': this.fnStatement(); return;
      case 'class': { this.next(); const n = this.name('a name for the class'); if (!n) return; let last = n, of = '';
        while (this.is('.') || this.is('::')) { this.next(); const m = this.name('a name'); if (!m) return; of = last.name; last = m; }
        this.note(last.name); const s = this.sym(last.name, 'class', last.from, last.to); if (of) this.parts.push({ of, sym: s }); else this.slots.push(s);
        const c = this.klass(from); s.value = c; s.kids = c.k === 'table' ? c.kids : []; s.end = this.end; return; }
    }
    this.comma(); this.stop();
  }
  locals() {
    this.next();
    do {
      // `local function` came with a later Squirrel than the game's.
      if (this.is('function')) { this.fail('"local function" does not work in Portal 2. Write "local name = function (...)" instead.'); return; }
      const n = this.name('a name for the variable'); if (!n) return;
      const s = this.local('local', n);
      if (this.eat('=')) { s.value = this.expr(); s.end = this.end; this.gives.set(s.value, s.name); if (s.value.k === 'fn') s.params = s.value.fn.params; }
    } while (!this.panic && this.eat(','));
  }
  fnStatement() {
    const from = this.a; this.next();
    let of = ''; this.eat('::');
    let n = this.is('constructor') ? { name: 'constructor', from: this.a, to: this.to() } : null; if (n) this.next(); else n = this.name('a name for the function');
    if (!n) return;
    while (this.eat('::')) { of = n!.name; const m = this.is('constructor') ? { name: 'constructor', from: this.a, to: this.to() } : null; if (m) { this.next(); n = m; } else n = this.name('a name for the function'); if (!n) return; }
    if (of) this.names.add(n.name); else this.note(n.name);
    const s = this.sym(n.name, 'function', n.from, n.to, { params: [] });
    // It goes in the list first so that a half-typed function is still known.
    if (of) this.parts.push({ of, sym: s }); else this.slots.push(s);
    this.fnRest(s, from);
  }
  /** From the ( of a function to the end of its body. */
  fnRest(s: Sym, from: number, short = false) {
    this.within(true, from, () => {
      if (!this.need('(', 'A function needs a ( after its name.')) return;
      const at = this.end - 1;
      s.params = [];
      while (!this.panic && !this.is(')')) {
        if (this.eat('...')) { s.params.push('...'); break; }
        const p = this.name('a name for the value passed in'); if (!p) return;
        const l = this.local('param', p); s.params.push(p.name);
        if (this.eat('=')) { l.value = this.expr(); s.params[s.params.length - 1] += ' = ' + this.s.slice(l.value.from, l.value.to).slice(0, 40); }
        if (!this.eat(',')) break;
      }
      this.close(at); if (this.panic) return;
      if (short) { this.expr(); s.end = this.end; return; }
      if (this.eat(':')) { if (!this.need('(', 'A ( is missing here.')) return; const open = this.end - 1; while (!this.is(')')) { const p = this.name('a variable to keep'); if (!p) return; this.local('param', p); if (!this.eat(',')) break; } this.close(open); if (this.panic) return; }
      this.body(); s.end = this.end;
    });
  }
  klass(from: number): Node {
    let base: Node | undefined;
    if (this.eat('extends')) base = this.unary();
    if (this.eat('</')) this.attrs();
    if (this.panic || !this.need('{', 'A class needs a { after its name.')) return { k: 'table', cls: true, kids: [], base, from, to: this.end };
    return this.members(from, true, base);
  }
  attrs() { while (!this.panic && !this.is('/>') && this.k !== T.End) this.next(); this.need('/>', 'These attributes need a /> at the end.'); }
  members(from: number, cls: boolean, base?: Node): Node {
    const kids: Sym[] = [], open = this.end - 1;
    while (!this.is('}') && this.k !== T.End) {
      const at = this.i;
      if (this.eat('</')) this.attrs();
      if (cls) this.eat('static');
      const a = this.a, put = (s: Sym) => { this.names.add(s.name); kids.push(s); return s; };
      if (this.is('function') || this.is('constructor')) {
        const own = this.is('constructor'); let n = { name: this.v, from: this.a, to: this.to() }; this.next();
        if (!own) { if (this.is('constructor')) { n = { name: this.v, from: this.a, to: this.to() }; this.next(); } else { const m = this.name('a name for the function'); if (m) n = m; } }
        if (!this.panic) { const s = put(this.sym(n.name, 'function', n.from, n.to, { params: [] })); this.fnRest(s, a); }
      } else if (this.eat('[')) { this.expr(); if (!this.panic) this.need(']', 'A ] is missing here.'); if (!this.panic && this.need('=', 'This needs = and a value.')) this.expr(); }
      else if (this.k === T.Str) { const n = this.str(); this.next(); if (this.need(':', 'This needs a : and a value.')) { const value = this.expr(); put(this.sym(n.value, 'variable', n.from, n.to, { value })); } }
      else {
        const n = this.name(cls ? 'a name for the member' : 'a name for the value');
        if (n) { const s = put(this.sym(n.name, 'variable', n.from, n.to)); if (this.need('=', `"${n.name}" needs = and a value.`)) { s.value = this.expr(); this.shape(s); s.end = this.end; } }
      }
      if (this.panic) { while ((this.k as T) !== T.End && !this.is('}') && !this.is(',') && !(this.nl && this.i !== at)) this.next(); this.panic = false; this.quiet = true; }
      if (!this.eat(',') && !this.eat(';') && !this.nl && !this.is('}') && (this.k as T) !== T.End && this.s[this.end - 1] !== '}' && cls) { this.fail(`A ; or a new line is missing before "${this.seen()}".`); this.panic = false; }
      if (this.i === at) this.next();
    }
    if (!this.eat('}')) this.fail('This { is never closed.', open, open + 1);
    return { k: 'table', kids, cls, base, from, to: this.end };
  }
  /** A name that holds a function, table or class is shown as one. */
  shape(s: Sym) { const v = s.value; if (v?.k === 'fn') { s.kind = 'function'; s.params = v.fn.params; } else if (v?.k === 'table') { s.kids = v.kids; if (v.cls) s.kind = 'class'; } }

  expr(): Node {
    if (++this.deep > DEEP) { this.fail('This is nested too deeply to read.'); this.deep--; return this.none(); }
    const from = this.a; let e = this.binary();
    if (!this.panic && this.k === T.Op) {
      if (SET.has(this.v)) {
        const op = this.v;
        if (e.k !== 'id' && e.k !== 'dot' && e.k !== 'idx' && !(e.k === 'lit' && /^(this|parent|vargv)$/.test(e.text))) this.fail(`This cannot be given a value with ${op}.`, e.from, e.to);
        else { this.next(); const r = this.expr(); this.assign(e, op, r); e = { k: 'op', op, kids: [e, r], from, to: this.end }; }
      } else if (this.eat('?')) { this.tests.add(e); const x = this.expr(); if (!this.panic && this.need(':', 'A ? needs a : and a second value.')) { const y = this.expr(); e = { k: 'op', op: '?', kids: [e, x, y], from, to: this.end }; } }
    }
    this.deep--; return e;
  }
  assign(e: Node, op: string, value: Node) {
    if (e.k === 'id' || e.k === 'dot') this.gives.set(value, e.name);
    const slot = (name: string, from: number, to: number) => { const s = this.sym(name, 'variable', from, to, { value }); this.shape(s); return s; };
    const own = (n: Node) => (n.k === 'lit' && n.text === 'this') || (n.k === 'call' && n.fn.k === 'id' && n.fn.name === 'getroottable');
    if (e.k === 'id') { this.note(e.name); if (op === '<-') this.slots.push(slot(e.name, e.root ? e.to - e.name.length : e.from, e.to)); return; }
    const of = e.k === 'dot' || e.k === 'idx' ? e.of : null; if (!of) return;
    const key = e.k === 'dot' ? { name: e.name, from: e.at[0], to: e.at[1] } : e.k === 'idx' && e.by?.k === 'str' && e.by.plain ? { name: e.by.value, from: e.by.in[0], to: e.by.in[1] } : null;
    if (!key) { if (own(of)) this.dynamic = true; return; }
    this.names.add(key.name); if (own(of)) this.note(key.name);
    if (op !== '<-') return;
    if (own(of)) this.slots.push(slot(key.name, key.from, key.to)); else if (of.k === 'id') this.parts.push({ of: of.name, sym: slot(key.name, key.from, key.to) });
  }
  binary(): Node {
    const from = this.a, first = this.unary(); if (this.panic || !(this.k === T.Op || this.k === T.Word) || !BIN.has(this.v)) return first;
    const kids = [first], op = this.v; let mixed = false;
    while (!this.panic && (this.k === T.Op || this.k === T.Word) && BIN.has(this.v)) { if (this.v !== op) mixed = true; this.next(); kids.push(this.unary()); }
    if (mixed || /^(==|!=|&&|\|\|)$/.test(op)) for (const k of kids) this.tests.add(k);
    return { k: 'op', op: mixed ? 'mixed' : op, kids, from, to: this.end };
  }
  unary(): Node {
    const from = this.a, pre: string[] = [];
    while ((this.k === T.Op && /^(-|!|~|\+\+|--)$/.test(this.v)) || (this.k === T.Word && /^(typeof|clone|resume|delete)$/.test(this.v))) { pre.push(this.v); this.next(); }
    const e = this.postfix(); if (pre.includes('!')) this.tests.add(e); return pre.length ? { k: 'op', op: pre[0], kids: [e], from, to: this.end } : e;
  }
  none(): Node { return { k: 'lit', text: '', from: this.end, to: this.end }; }
  postfix(): Node {
    const from = this.a; let e = this.primary();
    while (!this.panic && this.k === T.Op) {
      if (this.v === '.') {
        this.next(); let name = '', at: [number, number] = [this.end, this.end];
        if ((this.k as T) === T.Id || ((this.k as T) === T.Word && !this.nl && /^(constructor|parent)$/.test(this.v))) { name = this.v; at = [this.a, this.to()]; this.next(); }
        else if ((this.k as T) === T.Word && !this.nl && this.a === this.end) this.fail(`"${this.v}" is a word the language uses itself, so it cannot be used after a dot. Write ["${this.v}"] instead.`);
        else this.lack('A name is missing after this dot.');
        const d: DotNode = { k: 'dot', of: e, name, at, from, to: at[1] }; this.dots.push(d); e = d;
      } else if (this.v === '[') {
        if (this.nl) { this.fail('A line cannot begin with [ here. A comma or a ; is missing before it.'); break; }
        const open = this.a; this.next(); const by = this.expr();
        if (!this.panic && !this.eat(']')) this.fail('This [ is never closed.', open, open + 1);
        e = { k: 'idx', of: e, by: this.panic ? null : by, from, to: this.end };
      } else if (this.v === '(') e = this.call(e, from);
      else if ((this.v === '++' || this.v === '--') && !this.nl) { if (e.k === 'id') this.note(e.name); this.next(); e = { k: 'op', op: 'step', kids: [e], from, to: this.end }; } else break;
    }
    return e;
  }
  /** How far in the line that holds this offset begins. */
  column(at: number) { let a = this.s.lastIndexOf('\n', at - 1) + 1, n = 0; while (a < at && (this.s[a] === ' ' || this.s[a] === '\t')) { n += this.s[a] === '\t' ? 4 : 1; a++; } return n; }
  call(fn: Node, from: number): Node {
    const open = this.a; this.next();
    const c: Call = { k: 'call', fn, args: [], in: [open + 1, this.s.length], commas: [], from, to: this.s.length }; this.calls.push(c);
    while (!this.panic && !this.is(')')) {
      if (this.k === T.End || this.is('}') || this.is(';') || (this.nl && this.k === T.Word && STARTS.has(this.v))) { this.fail('This ( is never closed.', open, open + 1); break; }
      c.args.push(this.expr()); if (this.panic) break;
      if (this.is(',')) { c.commas.push(this.a); this.next(); if (this.is(')')) this.fail('Something is missing after this comma.', this.end - 1, this.end); } else if (!this.is(')')) {
        // The game reads f(a b) as f(a, b), so a forgotten comma only deserves a hint. Text further out than the call's own line is a new statement.
        if ((this.k as T) === T.End || this.is('}') || this.is(';') || (this.nl && this.column(this.a) <= this.column(from))) this.fail('This ( is never closed.', open, open + 1);
        else if (this.k === T.Op && !/^(\{|\[|\(|::|@|-|!|~)$/.test(this.v)) this.fail(`A comma or a ) is missing before "${this.seen()}".`);
        else if (!this.quiet) this.faults.push({ from: Math.max(0, this.end - 1), to: this.end, text: 'A comma is missing after this.', soft: true });
      }
    }
    if (!this.panic && this.is(')')) { c.in[1] = this.a; this.next(); } else {
      // A half-typed call reaches to the end of its line, or as far as it was read.
      const nl = this.s.indexOf('\n', open); c.in[1] = Math.max(this.end, nl < 0 ? this.s.length : nl);
    }
    c.to = Math.max(this.end, open + 1);
    const f = fn.k === 'id' || fn.k === 'dot' ? fn.name : '';
    if (f === 'IncludeScript' || f === 'DoIncludeScript') { const x = c.args[0]; if (x) this.includes.push({ file: x.k === 'str' ? x.value : null, node: x }); }
    else if (f === 'compilestring' || f === 'setroottable' || f === 'rawset') this.dynamic = true;
    return c;
  }
  str(): StrNode {
    const from = this.a, to = this.to(), raw = this.s.slice(from, to), verb = raw[0] === '@', lead = verb ? 2 : 1, q = raw[lead - 1], open = raw.length <= lead || raw[raw.length - 1] !== q || (!verb && /[^\\](?:\\\\)*\\$/.test(raw.slice(0, -1)));
    const inner = raw.slice(lead, open ? undefined : -1), plain = verb ? !inner.includes('""') : !inner.includes('\\');
    const value = plain ? inner : verb ? inner.replace(/""/g, '"') : inner.replace(/\\(x[0-9a-f]{1,4}|.)/gi, (_, c: string) => c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : ({ n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', v: '\v', f: '\f', 0: '\0' } as Record<string, string>)[c] ?? c);
    const n: StrNode = { k: 'str', value, plain, open, in: [from + lead, open ? to : to - 1], from, to }; this.strings.push(n); return n;
  }
  primary(): Node {
    const from = this.a, k = this.k, v = this.v;
    if (k === T.Id) { this.next(); return { k: 'id', name: v, from, to: this.end }; }
    if (k === T.Num) { this.next(); return { k: 'num', text: this.s.slice(from, this.end), from, to: this.end }; }
    if (k === T.Str) { const n = this.str(); this.next(); return n; }
    if (k === T.Word) switch (v) {
      case 'null': case 'true': case 'false': case 'this': case 'parent': case 'vargc': case 'vargv': this.next(); return { k: 'lit', text: v, from, to: this.end };
      case 'constructor': this.next(); return { k: 'id', name: v, from, to: this.end };
      case 'function': { this.next(); const s = this.sym('', 'function', from, from, { params: [] }); this.fnRest(s, from); return { k: 'fn', fn: s, from, to: this.end }; }
      case 'class': this.next(); return this.klass(from);
      case 'delegate': { this.next(); const a = this.expr(); if (this.panic || !this.need(':', '"delegate" needs a : and then the table.')) return this.none(); const b = this.expr(); return { k: 'op', op: 'delegate', kids: [a, b], from, to: this.end }; }
    }
    if (k === T.Op) switch (v) {
      case '::': { this.next(); const n = this.name('a name'); return n ? { k: 'id', name: n.name, root: true, from, to: this.end } : this.none(); }
      case '(': { this.next(); if (this.is(')')) { this.fail('There is nothing between ( and ).'); return this.none(); } const e = this.comma(); this.close(from); return e.k === 'str' || e.k === 'op' ? e : { ...e }; }
      case '{': this.next(); return this.members(from, false);
      case '@': { this.next(); const s = this.sym('', 'function', from, from, { params: [] }); this.fnRest(s, from, true); return { k: 'fn', fn: s, from, to: this.end }; }
      case '[': {
        this.next(); const kids: Node[] = [];
        while (!this.panic && !this.is(']')) { if (this.k === T.End || this.is('}') || this.is(';')) { this.fail('This [ is never closed.', from, from + 1); break; } kids.push(this.expr()); if (!this.panic) this.eat(','); }
        if (!this.panic) this.next(); return { k: 'arr', kids, from, to: this.end };
      }
    }
    if (k === T.End || this.nl || v === ')' || v === '}' || v === ']' || v === ';' || v === ',') this.lack('Something is missing after this.'); else this.fail(`"${this.seen()}" does not belong here.`);
    return this.none();
  }
}

const recent: Script[] = [];
/** The last few texts are remembered, so asking several things about one text costs one reading. */
export function parse(text: string, tick = false): Script {
  if (tick) return new Parser(text, true).file();
  const at = recent.findIndex((x) => x.text === text); if (at === 0) return recent[0];
  const s = at > 0 ? recent.splice(at, 1)[0] : new Parser(text, false).file();
  recent.unshift(s); if (recent.length > 6) recent.pop();
  return s;
}
/** The token that touches an offset, or -1. A name or text that ends there wins over a sign that begins there. */
export function tokenAt(t: Tokens, at: number): number {
  let lo = 0, hi = t.count - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t.from[m] <= at) lo = m; else hi = m - 1; }
  if (lo > 0 && t.from[lo] === at && t.to[lo - 1] === at && t.kind[lo - 1] !== T.Op && (t.kind[lo] === T.Op || t.kind[lo] === T.End)) return lo - 1;
  return t.from[lo] <= at && at <= t.to[lo] ? lo : -1;
}
/** Locals and parameters that can be used at an offset, nearest first. */
export function localsAt(s: Script, at: number): Sym[] {
  const chain: Scope[] = []; let c: Scope | undefined = s.scope;
  while (c) { chain.unshift(c); c = c.kids.find((k) => k.from <= at && at <= k.to && !(at === k.to && s.text[at - 1] === '}')); }
  const out: Sym[] = [];
  for (const x of chain) { for (let i = x.vars.length - 1; i >= 0; i--) if (x.vars[i].from <= at) out.push(x.vars[i]); if (x.fn) break; }
  return out;
}
