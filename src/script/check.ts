import type { Fgd } from '../core/fgd';
import { aimsAt } from '../core/io';
import { classOf, type Entity, keyOf } from '../core/model';
import { ENTITY_METHODS, ENTITY_TYPES, GLOBALS, HOOKS, membersOf, MEMBERS, scriptClass, VALUES } from './api';
import { type Call, KEYWORDS, localsAt, type Node, parse, type Script, type StrNode, type Sym, T, tokenAt } from './lang';

export interface MapEntity { name: string; cls: string; uid?: number; scripts: string[]; /** Names in EntityGroup[0], [1] and on. */ group: string[]; /** It lives in an instance, so it cannot be selected in this map. */ inside?: boolean }
/** A script function that something in the map runs. `scripts` are those of the entity it runs on; `script` is set when there is exactly one. */
export interface MapCall { from: string; uid?: number; fn: string; script?: string; scripts: string[]; /** The output or property that runs it. */ by: string; on: string }
export interface MapInfo {
  entities: MapEntity[];
  /** Null when the class is not known. */
  inputs(cls: string): { name: string; type: string; help?: string }[] | null;
  outputs(cls: string): string[];
  calls: MapCall[];
  /** Part of the map could not be read, so nothing is ever called missing. */
  partial: boolean;
  /** Entity names here may be longer in the game, or come from an instance unchanged. */
  loose?: boolean;
  /** Names that a script or output gives to entities while the game runs, in small letters. A * stands for a part worked out at run time. */
  made?: Set<string>;
  /** Every name the map's scripts declare. Null when one of them could not be read. Not set when nobody looked. */
  declared?: Set<string> | null;
}
export interface ScriptProblem { level: 'error' | 'warning'; text: string; from: number; to: number; /** Replacing the range with this repairs it. */ fix?: string; /** The entity to show, for problems that are in the map. */ uid?: number }
export type ItemKind = 'entity' | 'input' | 'output' | 'function' | 'class' | 'variable' | 'constant' | 'word' | 'script' | 'property';
export interface Item { name: string; kind: ItemKind; detail?: string; help?: string }
export interface Completion { from: number; to: number; items: Item[] }
export interface Hover { from: number; to: number; code: string; text: string }
export type Definition = { kind: 'script'; path: string; offset: number } | { kind: 'entity'; name: string; uids: number[] } | { kind: 'file'; path: string };
export interface NameUse { name: string; from: number; to: number; /** False when the text only happens to match a name. */ sure: boolean }
export interface ScriptFn { name: string; params: string[]; from: number; to: number; end: number; help: string }

export const NO_MAP: MapInfo = { entities: [], inputs: () => null, outputs: () => [], calls: [], partial: true };
const low = (s: string) => s.trim().toLowerCase();
/** One way to write a script's name: inside scripts/vscripts, small letters, no ending. */
export const scriptKey = (p: string) => p.trim().replace(/\\/g, '/').replace(/^.*?scripts\/vscripts\//i, '').replace(/^\/+/, '').replace(/\.nut$/i, '').toLowerCase();
const sameScript = (a: string, b: string) => scriptKey(a) === scriptKey(b);

/** Inputs every entity takes, or that the game's class list leaves out. The first part is the same as in the map check. */
const ANY = /^(kill|killhierarchy|addoutput|fireuser[1-4]|use|setparent\w*|clearparent|runscript\w*|callscriptfunction|playscript\w*|disabledraw|enabledraw|skin|color|alpha|dispatcheffect|dispatchresponse|addcontext|removecontext|clearcontext|setteam|enableshadow|disableshadow|enablereceivingflashlight|disablereceivingflashlight|disabledrawinfastreflection|enabledrawinfastreflection|enabledamageforces|disabledamageforces|setlocalangles|setlocalorigin|setlocalangularvelocity|setabsangles|setabsorigin|ignite\w*|becomeragdoll|setlightingorigin\w*|setbodygroup|setmodelscale)$/i;
const BASIC: Item[] = ([['Kill', '', 'Removes the entity.'], ['KillHierarchy', '', 'Removes the entity and everything attached to it.'], ['AddOutput', 'string', 'Changes a property or adds an output, such as "targetname door2".'], ['SetParent', 'target_destination', 'Attaches the entity to another one.'], ['ClearParent', '', 'Lets go of the parent.'], ['RunScriptCode', 'string', "Runs a line of script in the entity's scope."], ['RunScriptFile', 'string', "Runs a script file in the entity's scope."], ['CallScriptFunction', 'string', "Runs one function of the entity's script."], ['FireUser1', '', 'Fires the OnUser1 output.'], ['FireUser2', '', 'Fires the OnUser2 output.'], ['FireUser3', '', 'Fires the OnUser3 output.'], ['FireUser4', '', 'Fires the OnUser4 output.']] as const).map(([name, detail, help]) => ({ name, kind: 'input', detail, help }));
/** Entities that only exist while the game runs. */
const LIVE = /^(instanceauto.*|player|worldspawn|prop_portal|weapon_\w+|viewmodel|predicted_viewmodel|physicsshadowclone|portalsimulator_collisionentity|env_fire|entityflame|instanced_scripted_scene|player_manager|scene_manager|soundent|beam|projected_\w+|paint_\w+|npc_\w+|.*gamerules\w*)$/;

export interface MapOptions {
  /** Gives a script's text by its name in the map, or null. With it, names and functions made by other scripts are known too. */
  read?(script: string): string | null;
  /** Gives the contents of an instance file, or null. With it, names inside instances are known and can be suggested. */
  instance?(file: string): { entities(): Entity[] } | null;
  /** Where the map is. A map in an instances folder has names that the game makes longer. */
  path?: string | null;
  /** True when the map could not be read in full. */
  partial?: boolean;
}
export function mapInfo(doc: { entities(): Entity[] }, fgd: Fgd | null, { read, instance, path, partial = false }: MapOptions = {}): MapInfo {
  const es = doc.entities(), made = new Set<string>(), entities: MapEntity[] = [], ofEnt = new Map<Entity, MapEntity>(), byName = new Map<string, Entity[]>(), inside: Entity[] = [];
  let loose = !!path && /[\\/]instances[^\\/]*[\\/]/i.test(path), files: string[] = [], part = false, start = false;
  for (const e of es) {
    const cls = classOf(e), c = cls.toLowerCase();
    if (c === 'func_instance_parms' || c === 'func_instance_io_proxy') part = true; else if (c.startsWith('info_player_start') || c.startsWith('info_coop_spawn')) start = true;
    if (c === 'func_instance') inside.push(e);
    const x: MapEntity = { name: keyOf(e, 'targetname') ?? '', cls, uid: e.uid, scripts: (keyOf(e, 'vscripts') ?? '').split(/[\s,;]+/).filter(Boolean), group: groupOf(e) };
    entities.push(x); ofEnt.set(e, x);
    for (const k of new Set([x.name.toLowerCase(), c])) if (k) (byName.get(k) ?? byName.set(k, []).get(k)!).push(e);
  }
  // These also stay behind when an instance is taken apart, so a map with a player start is still a whole map.
  if (part && !start) loose = true;
  // What the instances bring in, with the names the compiler will give them.
  const open = (e: Entity, fix: (n: string) => string, deep: number) => {
    const style = keyOf(e, 'fixup_style') ?? '0', own = keyOf(e, 'targetname') ?? '', file = keyOf(e, 'file'), d = file && deep < 8 && entities.length < 50000 ? instance?.(file) : null;
    // Unread names could be anything, unless a named instance puts its own name in front or behind.
    if (!d) { if (file && (style === '2' || !own)) loose = true; return; }
    const swap = e.keys.filter(([k]) => /^replace\d+$/i.test(k)).map(([, v]) => { const m = /^\s*(\$\S+)\s+(.*)$/.exec(v); return m ? [m[1].toLowerCase(), m[2].trim()] : ['', '']; }).filter(([k]) => k).sort((a, b) => b[0].length - a[0].length);
    const plain = (v: string) => v.includes('$') ? swap.reduce((t, [k, to]) => { for (let i = t.toLowerCase().indexOf(k); i >= 0; i = t.toLowerCase().indexOf(k, i + to.length)) t = t.slice(0, i) + to + t.slice(i + k.length); return t; }, v) : v;
    const name = (n: string) => { const v = plain(n); if (!v || v[0] === '@' || v[0] === '!') return v; return fix(style === '2' ? v : !own ? 'InstanceAuto-' + v : style === '1' ? `${v}-${own}` : `${own}-${v}`); };
    for (const x of d.entities()) {
      const cls = classOf(x), n = name(keyOf(x, 'targetname') ?? '');
      if (n.includes('$')) loose = true;
      if (cls.toLowerCase() === 'func_instance') { open(x, name, deep + 1); continue; }
      entities.push({ name: n, cls, scripts: plain(keyOf(x, 'vscripts') ?? '').split(/[\s,;]+/).filter(Boolean), group: groupOf(x).map(name), inside: true });
      for (const o of x.outputs) spy(o);
    }
  };
  const spy = (o: Entity['outputs'][number]) => { if (/^runscriptfile$/i.test(o.input)) files.push(o.param); else if (/^addoutput$/i.test(o.input)) { const m = /^\s*targetname[\s:]+(\S+)/i.exec(o.param); if (m) made.add(m[1].toLowerCase()); } };
  for (const e of inside) open(e, (n) => n, 0);
  // A logic_script shares its group with every entity in it.
  const shared = new Map<string, string[] | null>();
  for (const x of entities) if (x.group.length) for (const g of x.group) { const k = low(g); if (k) shared.set(k, shared.has(k) ? null : x.group); }
  for (const x of entities) if (!x.group.length) x.group = shared.get(low(x.name)) ?? [];
  const aimed = (t: string, from: Entity) => { const k = low(t); return k === '!self' ? [from] : k.endsWith('*') ? es.filter((e) => aimsAt(k, e)) : byName.get(k) ?? []; };
  const calls: MapCall[] = [];
  const call = (from: Entity, on: Entity, fn: string, by: string) => {
    const a = ofEnt.get(from)!, b = ofEnt.get(on)!;
    calls.push({ from: a.name || a.cls, uid: a.uid, fn, script: b.scripts.length === 1 ? b.scripts[0] : undefined, scripts: b.scripts, by, on: b.name || b.cls });
  };
  for (const e of es) {
    const think = keyOf(e, 'thinkfunction')?.trim();
    if (think && ofEnt.get(e)!.scripts.length) call(e, e, think, 'thinkfunction');
    for (const o of e.outputs) {
      const input = o.input.toLowerCase(), code = input === 'runscriptcode';
      spy(o);
      if (!code && input !== 'callscriptfunction') continue;
      // BEE2 and its tools write text with ` inside a map, since a map cannot hold a double quote there.
      const fns = code ? codeCalls(o.param) : o.param.trim() ? [o.param.trim()] : [];
      if (fns.length) for (const on of aimed(o.target, e)) for (const fn of fns) call(e, on, fn, o.name);
    }
  }
  let declared: Set<string> | null | undefined;
  if (read) {
    declared = new Set();
    const seen = new Set<string>(), todo = [...entities.flatMap((x) => x.scripts), ...files];
    // The game runs this one in every map when it is there.
    const own = read('mapspawn.nut'); if (own !== null) todo.push('mapspawn.nut');
    let whole = true;
    while (todo.length) {
      const f = todo.pop()!, k = scriptKey(f); if (!k || seen.has(k)) continue; seen.add(k);
      const text = read(f); if (text === null) { whole = false; continue; }
      const s = parse(text), m = madeNames(s);
      if (m.unsure) loose = true; m.names.forEach((n) => made.add(n)); s.names.forEach((n) => declared!.add(n));
      if (s.dynamic) whole = false;
      for (const i of s.includes) if (i.file === null) whole = false; else todo.push(i.file);
    }
    if (!whole) declared = null;
  }
  return {
    entities, calls, partial, loose, made, declared,
    inputs: (c) => fgd?.classes.get(c.toLowerCase())?.inputs ?? null, outputs: (c) => fgd?.classes.get(c.toLowerCase())?.outputs.map((o) => o.name) ?? [],
  };
}
const groupOf = (e: Entity): string[] => {
  const group: string[] = []; if (classOf(e).toLowerCase() !== 'logic_script') return group;
  for (const [k, v] of e.keys) { const m = /^group(\d\d)$/i.exec(k); if (m) group[+m[1]] = v; }
  return Array.from(group, (g) => g ?? '');
};
/** Plain functions a line of script calls. */
function codeCalls(code: string): string[] {
  const s = parse(code, true), out = new Set<string>();
  if (s.faults.some((f) => !f.soft)) return [];
  for (const c of s.calls) if (c.fn.k === 'id' && !GLOBALS.has(c.fn.name) && !s.names.has(c.fn.name)) out.add(c.fn.name);
  return [...out];
}
/** Names a script gives to entities. `unsure` when it makes one up as it runs. */
function madeNames(s: Script): { names: Set<string>; unsure: boolean } {
  const names = new Set<string>(); let unsure = false;
  if (!/targetname|ent_setname/i.test(s.text)) return { names, unsure };
  const known = new Set<StrNode>();
  // "arrow_" + i is remembered as arrow_*
  const give = (n: Node | undefined) => {
    const a = n?.k === 'op' && n.op === '+' ? n.kids[0] : undefined, z = n?.k === 'op' && n.op === '+' ? n.kids[n.kids.length - 1] : undefined;
    if (n?.k === 'str') names.add(low(n.value)); else if (a?.k === 'str' && a.value.length > 1) names.add(low(a.value) + '*'); else if (z?.k === 'str' && z.value.length > 1) names.add('*' + low(z.value)); else unsure = true;
  };
  for (const c of s.calls) for (let i = 0; i < c.args.length; i++) {
    const a = c.args[i], b = c.args[i + 1]; if (a.k !== 'str') continue;
    if (low(a.value) === 'targetname' && c.fn.k === 'dot' && /keyvalue/i.test(c.fn.name)) { known.add(a); give(b); }
    else { const m = /^\s*targetname[\s:]+([^\s"]+)\s*$/i.exec(a.value); if (m) { known.add(a); names.add(m[1].toLowerCase()); } }
  }
  const slots = (list: Sym[]) => { for (const x of list) { if (low(x.name) === 'targetname') { give(x.value); } if (x.kids) slots(x.kids); } };
  slots(s.slots); slots(s.parts.map((p) => p.sym));
  for (const x of s.strings) if (!known.has(x) && /targetname|ent_setname/i.test(x.value)) unsure = true;
  // A table inside a function is not among the slots, so any other mention counts as unsure.
  if (/\btargetname\s*(=[^=]|<-)/i.test(s.text)) unsure = true;
  return { names, unsure };
}

/** Whether a name is in a list that may hold arrow_* and *_arrow. */
const has = (l: Set<string> | undefined, k: string) => !!l && (l.has(k) || [...l].some((p) => p.endsWith('*') ? k.startsWith(p.slice(0, -1)) : p[0] === '*' && k.endsWith(p.slice(1))));
/** The closest of some names to a mistyped one. */
export function closest(word: string, list: Iterable<string>, most = Math.min(3, Math.max(1, Math.floor(word.length / 3)))): string | undefined {
  const a = word.toLowerCase(), n = a.length; let best: string | undefined, d = most + 1;
  for (const w of list) {
    if (Math.abs(w.length - n) >= d) continue;
    const b = w.toLowerCase(); let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= n; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) { row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1); }
      two = one; one = row;
    }
    if (one[b.length] < d) { d = one[b.length]; best = w; }
  }
  return best;
}

type Role = 'target' | 'name' | 'aim' | 'class' | 'entity' | 'input' | 'param' | 'output' | 'function' | 'script' | 'key' | 'value' | '';
const ENTFIRE: Role[] = ['target', 'input', 'param'], CALLS: Record<string, Role[]> = { EntFire: ENTFIRE, DoEntFire: ENTFIRE, EntFireByHandle: ['entity', 'input', 'param'], IncludeScript: ['script'], DoIncludeScript: ['script'], CreateProp: ['class'] };
const FINDS: Record<string, Role[]> = { FindByName: ['', 'name'], FindByNameNearest: ['name'], FindByNameWithin: ['', 'name'], FindByTarget: ['', 'aim'], FindByClassname: ['', 'class'], FindByClassnameNearest: ['class'], FindByClassnameWithin: ['', 'class'], CreateByClassname: ['class'] };
const METHODS: Record<string, Role[]> = { ConnectOutput: ['output', 'function'], DisconnectOutput: ['output', 'function'], SpawnEntityAtNamedEntityOrigin: ['name'], __KeyValueFromString: ['key', 'value'] };
/** What each value passed to a call means. Functions the script makes itself mean nothing here. */
function roles(s: Script, c: Call): Role[] {
  if (c.fn.k === 'id') return Object.hasOwn(CALLS, c.fn.name) && !s.names.has(c.fn.name) ? CALLS[c.fn.name] : [];
  if (c.fn.k !== 'dot') return [];
  if (c.fn.of.k === 'id' && c.fn.of.name === 'Entities') return Object.hasOwn(FINDS, c.fn.name) ? FINDS[c.fn.name] : [];
  return Object.hasOwn(METHODS, c.fn.name) ? METHODS[c.fn.name] : [];
}

/** The answers that need both the script and the map. */
class Look {
  runners: MapEntity[]; made: { names: Set<string>; unsure: boolean }; private names = new Map<string, MapEntity[]>(); private classes = new Map<string, MapEntity[]>(); private fixups: string[] = [];
  /** The script asks which map it is in, so it is shared and may name things from other maps. */
  many: boolean;
  /** It looks at what class an entity is, so an input may be meant for another class. */
  picky: boolean;
  constructor(readonly s: Script, readonly info: MapInfo, readonly path: string) {
    this.runners = info.entities.filter((e) => e.scripts.some((x) => sameScript(x, path))); this.made = madeNames(s); this.many = s.calls.some((c) => c.fn.k === 'id' && c.fn.name === 'GetMapName'); this.picky = s.calls.some((c) => c.fn.k === 'dot' && c.fn.name === 'GetClassname');
    for (const e of info.entities) {
      const n = low(e.name), c = e.cls.toLowerCase(), put = (m: Map<string, MapEntity[]>, k: string) => (m.get(k) ?? m.set(k, []).get(k)!).push(e);
      if (n) put(this.names, n); put(this.classes, c); if (c === 'func_instance' && n) this.fixups.push(n);
    }
  }
  /** The entities a name means, or null when it cannot be known. */
  named(t: string, classes: boolean): MapEntity[] | null {
    const k = low(t); if (!k) return null;
    if (k === '!self') return this.self();
    if (k[0] === '!' || k.includes('$')) return null;
    if (k.endsWith('*') && k.indexOf('*') === k.length - 1) { const p = k.slice(0, -1), l = this.info.entities.filter((e) => e.name && low(e.name).startsWith(p)); return l.length ? l : null; }
    const l = [...this.names.get(k) ?? [], ...(classes ? this.classes.get(k) ?? [] : [])]; return l.length ? l : null;
  }
  self(): MapEntity[] | null { return this.runners.length && !this.s.names.has('self') ? this.runners : null; }
  /** Certain that no entity can have this name. */
  missing(t: string, classes: boolean): boolean {
    const k = low(t), { info } = this;
    if (!k || info.partial || info.loose || this.made.unsure || this.many || /^[!@$]/.test(k) || /[*$%&]/.test(k) || this.names.has(k) || has(this.made.names, k) || has(info.made, k)) return false;
    if (this.fixups.some((f) => k.startsWith(f + '-') || k.endsWith('-' + f)) || LIVE.test(k)) return false;
    return !classes || (!this.classes.has(k) && info.inputs(k) === null);
  }
  /** The one value a name is ever given. */
  value(name: string, at: number): Node | null {
    if (this.s.sets.get(name) !== 1) return null;
    const l = localsAt(this.s, at).find((x) => x.name === name); if (l) return l.kind === 'local' ? l.value ?? null : null;
    return this.s.slots.find((x) => x.name === name)?.value ?? null;
  }
  /** The entities an expression gives, or null when that depends on the running game. */
  entity(n: Node | undefined, deep = 0): MapEntity[] | null {
    if (!n || deep > 6) return null;
    if (n.k === 'id') return n.name === 'self' ? this.self() : (() => { const v = this.value(n.name, n.from); return v ? this.entity(v, deep + 1) : null; })();
    if (n.k === 'idx' && n.of.k === 'id' && n.of.name === 'EntityGroup' && n.by?.k === 'num' && !this.s.names.has('EntityGroup')) {
      const i = Number(n.by.text), out: MapEntity[] = []; if (!this.runners.length) return null;
      for (const r of this.runners) { const l = r.group[i] ? this.named(r.group[i], false) : null; if (!l) return null; out.push(...l); }
      return out;
    }
    if (n.k !== 'call') return null;
    if (n.fn.k === 'id' && n.fn.name === 'GetPlayer') return [{ name: '', cls: 'player', scripts: [], group: [] }];
    const r = roles(this.s, n), i = r.findIndex((x) => x === 'name' || x === 'class'), a = n.args[i];
    if (n.fn.k !== 'dot' || !/^(Find|Create)/.test(n.fn.name) || a?.k !== 'str') return null;
    return r[i] === 'name' ? this.named(a.value, false) : [{ name: '', cls: a.value, scripts: [], group: [] }];
  }
  /** Who gets the input that a call sends. */
  aimed(c: Call, r: Role[]): MapEntity[] | null { const a = c.args[0]; return r[0] === 'target' ? a?.k === 'str' ? this.named(a.value, true) : null : r[0] === 'entity' ? this.entity(a) : null; }
  /** Null when anything about the entities is not certain. */
  inputs(es: MapEntity[] | null): { name: string; type: string; help?: string }[] | null {
    if (!es?.length) return null;
    const out = new Map<string, { name: string; type: string; help?: string }>();
    for (const c of new Set(es.map((e) => e.cls.toLowerCase()))) { const l = this.info.inputs(c); if (!l) return null; for (const i of l) if (!out.has(i.name.toLowerCase())) out.set(i.name.toLowerCase(), i); }
    return [...out.values()];
  }
  label(es: MapEntity[], t?: string) { return t && t[0] !== '!' ? t : es[0].name || es[0].cls; }
  /** The kind of thing an expression gives, for what can follow a dot. */
  type(n: Node, deep = 0): string | Sym[] | null {
    if (deep > 6) return null;
    const es = this.entity(n); if (es?.length) { const t = new Set(es.map((e) => scriptClass(e.cls))); return t.size === 1 ? [...t][0] : 'CBaseEntity'; }
    switch (n.k) {
      case 'str': return 'string'; case 'arr': return 'array'; case 'fn': return 'function'; case 'num': return /[.e]/i.test(n.text) && !/^0x/i.test(n.text) ? 'float' : 'int';
      case 'table': return n.cls ? null : n.kids;
      case 'id': {
        const l = localsAt(this.s, n.from).find((x) => x.name === n.name), y = l ?? this.s.slots.find((x) => x.name === n.name);
        if (!y) return VALUES.find((v) => v.name === n.name)?.type ?? null;
        if (y.kind === 'function') return 'function';
        const parts = this.s.parts.filter((p) => p.of === n.name).map((p) => p.sym);
        if (y.kids || parts.length) return [...y.kids ?? [], ...parts];
        return y.value && y.value !== n ? this.type(y.value, deep + 1) : null;
      }
      case 'op': return n.op === '+' && n.kids.some((k) => k.k === 'str') ? 'string' : /^[+*-]$/.test(n.op ?? '') && n.kids.some((k) => this.type(k, deep + 1) === 'Vector') ? 'Vector' : null;
      case 'call': {
        if (n.fn.k === 'id') {
          const own = this.s.slots.find((x) => x.name === (n.fn as { name: string }).name);
          if (own) return own.kids ? own.kids : null;
          const g = GLOBALS.get(n.fn.name)?.gives; return g === 'handle' ? 'CBaseEntity' : g === 'any' || !g ? null : g;
        }
        if (n.fn.k !== 'dot') return null;
        const t = this.type(n.fn.of, deep + 1); if (!t || typeof t !== 'string') return null;
        const f = membersOf(t).find((m) => m.name === (n.fn as { name: string }).name), g = f?.gives;
        return g === 'handle' ? /^(GetModelKeyValues|FindKey|GetFirstSubKey|GetNextKey)$/.test(f!.name) ? 'CScriptKeyValues' : /Scene/.test(f!.name) ? 'CSceneEntity' : 'CBaseEntity' : g === 'any' || g === 'void' || !g ? null : g;
      }
    }
    return null;
  }
}
/** A short memory, since typing asks for checks, suggestions and hints on the same text and map. */
let last: Look | null = null;
function look(text: string, info: MapInfo, path: string): Look { const s = parse(text); return last && last.s === s && last.info === info && last.path === path ? last : last = new Look(s, info, path); }
const maybe = (s: string | undefined) => (s ? ` Did you mean "${s}"?` : '');

/** Everything wrong with a script that is certain. Mistakes in the language are errors, the rest are warnings. */
export function check(text: string, info: MapInfo, path: string): ScriptProblem[] {
  const L = look(text, info, path), { s } = L, out: ScriptProblem[] = s.faults.map((f) => ({ level: f.soft ? 'warning' : 'error', text: f.text, from: f.from, to: f.to }));
  const names = () => new Set(info.entities.map((e) => e.name).filter(Boolean)), warn = (n: { in: [number, number] } | { at: [number, number] }, t: string, fix?: string) => { const [from, to] = 'in' in n ? n.in : n.at; out.push({ level: 'warning', text: t, from, to, fix }); };
  const lost = (n: StrNode, classes: boolean) => {
    if (n.open || !n.plain || !L.missing(n.value, classes)) return;
    const near = closest(low(n.value), names());
    if (!classes && info.entities.some((e) => e.cls.toLowerCase() === low(n.value))) warn(n, `"${n.value}" is a class, not a name. Use Entities.FindByClassname to find it.`);
    else warn(n, `No entity in the map is named "${n.value}".${maybe(near)}`, near);
  };
  // A script that looks whether something was found is ready for it to be missing.
  const tested = (c: Call) => {
    if (c.fn.k !== 'dot' || !c.fn.name.startsWith('Find')) return false;
    const held = s.gives.get(c);
    return [...s.tests].some((t) => t === c || ((t.k === 'id' || t.k === 'dot') && t.name === held));
  };
  const others = !s.includes.length && !s.dynamic && info.declared !== null, known = (n: string) => s.names.has(n) || !!info.declared?.has(n);
  for (const c of s.calls) {
    const r = roles(s, c), [a, b, d] = c.args;
    c.args.forEach((x, i) => { if (x.k === 'str' && (r[i] === 'target' || r[i] === 'name') && !tested(c)) lost(x, r[i] === 'target'); });
    if (r[1] === 'input') {
      if (b?.k === 'str' && b.plain && !b.open && b.value.trim()) {
        const es = L.aimed(c, r), l = info.partial || info.loose || L.many || L.picky ? null : L.inputs(es), w = low(b.value);
        if (es && l && !ANY.test(w) && !l.some((i) => i.name.toLowerCase() === w) && !known('Input' + b.value.trim()) && ![...info.declared ?? []].some((n) => n.toLowerCase() === 'input' + w)) {
          const near = closest(w, [...l.map((i) => i.name), ...BASIC.map((i) => i.name)]);
          warn(b, `"${L.label(es, a.k === 'str' ? a.value : undefined)}" has no input "${b.value}".${maybe(near)}`, near);
        }
        if (w === 'setparent' && d?.k === 'str') lost(d, false);
      }
    } else if (r[0] === 'output' && c.fn.k === 'dot') {
      const es = L.entity(c.fn.of), all = es?.length && !info.partial ? es.map((e) => info.inputs(e.cls) ? info.outputs(e.cls) : null) : [];
      if (a?.k === 'str' && a.plain && !a.open && all.length && all.every((x) => x) && !all.some((x) => x!.some((o) => o.toLowerCase() === low(a.value))) && !/^onuser[1-4]$/i.test(a.value)) {
        // The class list misses some outputs, so only a near miss is worth a word.
        const near = closest(a.value, all.flatMap((x) => x!)); if (near) warn(a, `"${L.label(es!)}" has no output "${a.value}".${maybe(near)}`, near);
      }
      if (b?.k === 'str' && b.plain && !b.open && others && b.value && !known(b.value) && c.fn.of.k === 'id' && c.fn.of.name === 'self') { const near = closest(b.value, functionsOf(text).map((f) => f.name)); if (near) warn(b, `This script has no function "${b.value}".${maybe(near)}`, near); }
    }
    if (c.fn.k === 'id' && others && !known(c.fn.name) && !GLOBALS.has(c.fn.name) && !VALUES.some((v) => v.name === (c.fn as { name: string }).name) && c.fn.name.length > 3) {
      // Another script may well define it, so only a slip in one of the game's own names is reported.
      const near = closest(c.fn.name, GLOBALS.keys(), c.fn.name.length > 7 ? 2 : 1);
      if (near) warn({ at: [c.fn.to - c.fn.name.length, c.fn.to] }, `There is no function "${c.fn.name}".${maybe(near)}`, near);
    }
  }
  for (const d of s.dots) {
    if (!d.name || !others || known(d.name)) continue;
    const own = d.of.k === 'id' && d.of.name === 'Entities' && !s.names.has('Entities') ? 'Entities' : L.entity(d.of) || (d.of.k === 'id' && d.of.name === 'self' && !s.names.has('self')) ? 'self' : null;
    if (!own) continue;
    const list = own === 'self' ? ENTITY_METHODS : new Set(MEMBERS.get('CEntities')!.keys());
    if (list.has(d.name) || /^(weakref|tostring|getclass|constructor)$/.test(d.name)) continue;
    const near = closest(d.name, list, 2); if (near) warn(d, `There is no function "${d.name}".${maybe(near)}`, near);
  }
  if (path && others && !info.partial && !s.faults.some((f) => !f.soft)) { const lost = new Map<string, MapCall[]>(); for (const c of info.calls) {
    if (c.script === undefined || !sameScript(c.script, path) || !lostCall(c, info, s)) continue;
    // Without the other scripts, one of them could have put the function in the root table.
    if (info.declared === undefined && info.entities.some((e) => e.scripts.some((x) => !sameScript(x, path)))) continue;
    lost.set(c.fn, [...lost.get(c.fn) ?? [], c]);
  }
    // Many entities can call the same missing function. That is one problem in the script.
    for (const [fn, [c, ...more]] of lost) {
      const near = closest(fn, functionsOf(text).map((f) => f.name)), at = near ? functionsOf(text).find((f) => f.name === near) : undefined, n = new Set(more.map((m) => m.uid ?? m.from)); n.delete(c.uid ?? c.from);
      out.push({ level: 'warning', text: callText(c) + (near ? ` Did you mean "${near}"?` : '') + (n.size ? ` ${n.size} more ${n.size === 1 ? 'entity does' : 'entities do'} the same.` : ''), from: at?.from ?? 0, to: at?.to ?? 0, uid: c.uid });
    }
  }
  return out.sort((x, y) => x.from - y.from);
}
const callText = (c: MapCall) => c.by === 'thinkfunction' ? `"${c.from}" has the think function "${c.fn}", but its script has no such function.` : `"${c.from}" runs "${c.fn}" on "${c.on}" with ${c.by}, but ${c.scripts.length > 1 ? 'none of its scripts has' : 'its script has no'} such function.`;
const lostCall = (c: MapCall, info: MapInfo, s?: Script) => info.declared !== null && !s?.names.has(c.fn) && !info.declared?.has(c.fn) && !GLOBALS.has(c.fn) && /^\w+$/.test(c.fn);
/** The other way round: outputs and think functions that run something no script of the map defines. It needs a map read with `read`. */
export function checkCalls(info: MapInfo): { level: 'warning'; text: string; uids: number[] }[] {
  if (info.partial || !info.declared) return [];
  const out = new Map<string, { level: 'warning'; text: string; uids: number[] }>();
  for (const c of info.calls) if (c.scripts.length && lostCall(c, info)) { const text = callText(c), o = out.get(text) ?? out.set(text, { level: 'warning', text, uids: [] }).get(text)!; if (c.uid !== undefined && !o.uids.includes(c.uid)) o.uids.push(c.uid); }
  return [...out.values()];
}

/** The comment lines right above an offset. */
function above(text: string, at: number): string {
  const out: string[] = []; let e = text.lastIndexOf('\n', at - 1);
  while (e >= 0 && out.length < 12) { const a = text.lastIndexOf('\n', e - 1) + 1, l = text.slice(a, e).trim(), m = /^\/\/+\s?(.*)$/.exec(l); if (!m) break; if (/\w/.test(m[1])) out.unshift(m[1].trim()); e = a - 1; }
  return out.join('\n');
}
/** The functions a script gives its entity, in the order they appear. */
export function functionsOf(text: string): ScriptFn[] {
  const s = parse(text), seen = new Map<string, ScriptFn>();
  for (const f of s.slots) if (f.kind === 'function') seen.set(f.name, { name: f.name, params: f.params ?? [], from: f.from, to: f.to, end: f.end, help: above(text, f.from) });
  return [...seen.values()].sort((a, b) => a.from - b.from);
}
/** Every text in a script that names an entity. With `names`, any whole text that equals one of them is listed too, marked as not sure. */
export function namesIn(text: string, names?: Iterable<string>): NameUse[] {
  const s = parse(text), out: NameUse[] = [], used = new Set<StrNode>();
  const put = (n: StrNode) => { if (used.has(n) || !n.plain || !n.value || /^[!]/.test(n.value) || n.value.includes('*')) return; used.add(n); out.push({ name: n.value, from: n.in[0], to: n.in[1], sure: true }); };
  for (const c of s.calls) {
    const r = roles(s, c);
    c.args.forEach((a, i) => { if (a.k === 'str' && (r[i] === 'target' || r[i] === 'name' || r[i] === 'aim')) put(a); });
    const [, b, d] = c.args;
    if (r[1] === 'input' && b?.k === 'str' && /^setparent$/i.test(b.value) && d?.k === 'str') put(d);
    if (r[0] === 'key' && c.args[0]?.k === 'str' && /^(targetname|parentname|target)$/i.test(c.args[0].value) && b?.k === 'str') put(b);
    const f = c.args[0];
    if (c.fn.k === 'id' && c.fn.name === 'SendToConsole' && f?.k === 'str' && f.plain) for (const m of f.value.matchAll(/\bent_fire\s+([^\s;!*"]+)/gi)) { used.add(f); const at = f.in[0] + m.index + m[0].length - m[1].length; out.push({ name: m[1], from: at, to: at + m[1].length, sure: true }); }
  }
  if (names) { const set = new Set([...names].map((n) => n.toLowerCase())); for (const n of s.strings) if (!used.has(n) && n.plain && !n.open && n.value && set.has(n.value.toLowerCase())) out.push({ name: n.value, from: n.in[0], to: n.in[1], sure: false }); }
  return out.sort((a, b) => a.from - b.from);
}

const SORTS: Record<string, ItemKind> = { function: 'function', class: 'class', const: 'constant', enum: 'constant' };
const symItem = (x: Sym): Item => ({ name: x.name, kind: SORTS[x.kind] ?? 'variable', detail: x.kind === 'function' || x.params ? `(${(x.params ?? []).join(', ')})` : undefined });
/** Puts names that begin with what was typed first, then those that contain it. */
function rank(items: Item[], typed: string): Item[] {
  const q = typed.toLowerCase(), a: Item[] = [], b: Item[] = [], seen = new Set<string>();
  for (const i of items) { const k = i.name.toLowerCase(), id = i.kind + i.name; if (!i.name || seen.has(id)) continue; seen.add(id); if (k.startsWith(q)) a.push(i); else { const at = k.indexOf(q); if (at > 0 && (q.length > 2 || /[^a-z0-9]/i.test(i.name[at - 1]) || /[A-Z]/.test(i.name[at]))) b.push(i); } }
  return [...a, ...b].slice(0, 300);
}
/** Suggestions for the place the cursor is in, or null where there are none. */
export function complete(text: string, offset: number, info: MapInfo, path: string): Completion | null {
  const L = look(text, info, path), { s } = L, t = s.tokens, i = tokenAt(t, offset);
  const done = (from: number, to: number, items: Item[]): Completion | null => { const l = rank(items, text.slice(from, offset)); return l.length ? { from, to, items: l } : null; };
  if (i >= 0 && t.kind[i] === T.Note && offset > t.from[i] && (offset < t.to[i] || text[t.from[i] + 1] !== '*')) return null;
  if (i >= 0 && t.kind[i] === T.Num && offset > t.from[i]) return null;
  if (i >= 0 && t.kind[i] === T.Str && offset > t.from[i]) {
    const n = s.strings.find((x) => x.from === t.from[i]); if (!n || offset < n.in[0] || offset > n.in[1]) return null;
    const c = s.calls.find((x) => x.args.includes(n)); if (!c) return null;
    const r = roles(s, c), k = r[c.args.indexOf(n)]; let to = n.in[1]; if (n.open) { to = offset; while (/[\w@!$*.-]/.test(text[to] ?? '')) to++; }
    return done(n.in[0], to, inText(L, c, r, k));
  }
  let from = offset; while (from > 0 && /\w/.test(text[from - 1])) from--;
  if (/\d/.test(text[from] ?? '') && from < offset) return null;
  let to = offset; while (/\w/.test(text[to] ?? '')) to++;
  let p = from; while (p > 0 && /\s/.test(text[p - 1])) p--;
  if (text[p - 1] === '.' && text[p - 2] !== '.') {
    const d = s.dots.find((x) => x.at[0] <= offset && offset <= Math.max(x.at[1], from) && x.of.to <= p - 1 + 1 && x.of.to >= 0 && (x.at[0] === from || x.at[0] === p)); if (!d) return null;
    const ty = L.type(d.of);
    if (Array.isArray(ty)) return done(from, to, ty.map(symItem));
    // For something unknown, the methods of entities, positions, lists and texts are the likely ones.
    const list = ty ? membersOf(ty) : ['CBaseEntity', 'Vector', 'array', 'string', 'table'].flatMap(membersOf);
    return done(from, to, list.map((f) => ({ name: f.name, kind: f.sig.includes('(') ? 'function' : 'variable', detail: f.sig, help: f.help })));
  }
  const before = /\bfunction\s+$/.test(text.slice(Math.max(0, from - 20), from));
  if (before) return done(from, to, [...HOOKS.filter((h) => !s.names.has(h.name)).map((h): Item => ({ name: h.name, kind: 'function', detail: `(${h.takes})`, help: h.help })), ...info.calls.filter((c) => c.script !== undefined && sameScript(c.script, path) && !s.names.has(c.fn)).map((c): Item => ({ name: c.fn, kind: 'function', help: `"${c.from}" runs this.` })), ...(L.inputs(L.self()) ?? []).map((x): Item => ({ name: 'Input' + x.name, kind: 'function', detail: '()', help: `Runs before the input ${x.name}. Return false to stop the input.` }))]);
  if (from === offset || /\b(local|class|const|enum)\s+$/.test(text.slice(Math.max(0, from - 20), from))) return null;
  return done(from, to, [
    ...localsAt(s, offset).filter((x) => x.to < offset || x.from > offset).map(symItem),
    ...s.slots.filter((x) => x.to < from || x.from > offset).map(symItem),
    ...VALUES.map((v): Item => ({ name: v.name, kind: 'variable', detail: v.type, help: v.help })),
    ...[...GLOBALS.values()].map((f): Item => ({ name: f.name, kind: 'function', detail: f.sig, help: f.help })),
    ...KEYWORDS.map((w): Item => ({ name: w, kind: 'word' }))]);
}
/** Names of the entities in the map, each once. */
function entityItems(info: MapInfo): Item[] {
  const by = new Map<string, MapEntity[]>(); for (const e of info.entities) if (e.name) (by.get(e.name) ?? by.set(e.name, []).get(e.name)!).push(e);
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([name, l]) => { const c = [...new Set(l.map((e) => e.cls))]; return { name, kind: 'entity', detail: c.length === 1 ? c[0] + (l.length > 1 ? `, ${l.length} of them` : '') : `${l.length} entities` }; });
}
const classItems = (info: MapInfo): Item[] => [...new Set(info.entities.map((e) => e.cls))].sort().map((name) => ({ name, kind: 'class' }));
const SPECIAL: Item[] = [{ name: '!self', kind: 'entity', help: 'The entity that runs this script.' }, { name: '!activator', kind: 'entity', help: 'What set off the chain of outputs.' }, { name: '!caller', kind: 'entity', help: 'The entity that fired the output.' }, { name: '!player', kind: 'entity', help: 'The player.' }];
function inText(L: Look, c: Call, r: Role[], k: Role | undefined): Item[] {
  const { info, s } = L;
  switch (k) {
    case 'target': return [...entityItems(info), ...SPECIAL, ...classItems(info)];
    case 'name': case 'aim': return entityItems(info);
    case 'class': return classItems(info);
    case 'input': {
      const l = L.inputs(L.aimed(c, r)); if (!l) return BASIC;
      const have = new Set(l.map((x) => x.name.toLowerCase()));
      return [...l.map((x): Item => ({ name: x.name, kind: 'input', detail: x.type === 'void' ? '' : x.type, help: x.help })).sort((a, b) => a.name.localeCompare(b.name)), ...BASIC.filter((x) => !have.has(x.name.toLowerCase()))];
    }
    case 'param': {
      const b = c.args[1], w = b?.k === 'str' ? low(b.value) : '';
      if (w === 'setparent') return entityItems(info);
      const es = L.aimed(c, r); return w === 'callscriptfunction' && es && es === L.self() ? functionsOf(s.text).map((f) => ({ name: f.name, kind: 'function', detail: `(${f.params.join(', ')})` })) : [];
    }
    case 'output': { const es = c.fn.k === 'dot' ? L.entity(c.fn.of) : null; return [...new Set([...(es ?? []).flatMap((e) => info.outputs(e.cls)), 'OnUser1', 'OnUser2', 'OnUser3', 'OnUser4'])].sort().map((name) => ({ name, kind: 'output' })); }
    case 'function': return functionsOf(s.text).map((f) => ({ name: f.name, kind: 'function', detail: `(${f.params.join(', ')})` }));
    case 'script': return [...new Set(info.entities.flatMap((e) => e.scripts))].filter((x) => !sameScript(x, L.path)).sort().map((name) => ({ name, kind: 'script' }));
    case 'value': return c.args[0]?.k === 'str' && /^(target|parentname)$/i.test(c.args[0].value) ? entityItems(info) : [];
  }
  return [];
}
/** What is under an offset, as a line of code and a sentence. */
export function hover(text: string, offset: number, info: MapInfo, path: string): Hover | null {
  const L = look(text, info, path), { s } = L, t = s.tokens, i = tokenAt(t, offset); if (i < 0) return null;
  const from = t.from[i], to = t.to[i], say = (code: string, line = ''): Hover => ({ from, to, code, text: line });
  if (t.kind[i] === T.Str) {
    const n = s.strings.find((x) => x.from === from), c = n && s.calls.find((x) => x.args.includes(n)); if (!n) return null;
    const r = c ? roles(s, c) : [], k = c ? r[c.args.indexOf(n)] : '';
    if (c && k === 'input') { const x = L.inputs(L.aimed(c, r))?.find((y) => y.name.toLowerCase() === low(n.value)) ?? BASIC.find((y) => y.name.toLowerCase() === low(n.value)); if (!x) return null; const ty = 'type' in x ? x.type : (x as Item).detail; return say(x.name + (ty && ty !== 'void' ? ` (${ty})` : ''), x.help ?? ''); }
    if (k === 'class' || k === 'output' || k === 'function' || k === 'script' || k === 'key') return null;
    const es = L.named(n.value, k === 'target'); if (!es) return null;
    const cls = [...new Set(es.map((e) => e.cls))], sc = [...new Set(es.flatMap((e) => e.scripts))];
    return say(n.value, `${es.length === 1 ? `An entity in the map, ${cls[0]}.` : `${es.length} entities in the map, ${cls.slice(0, 4).join(', ')}${cls.length > 4 ? ' and more' : ''}.`}${sc.length ? ` Runs ${sc.join(', ')}.` : ''}`);
  }
  if (t.kind[i] !== T.Id) return null;
  const w = text.slice(from, to), d = s.dots.find((x) => x.at[0] === from);
  if (d) {
    const ty = L.type(d.of);
    if (Array.isArray(ty)) { const x = ty.find((y) => y.name === w); return x ? say(sign(x), above(text, x.from)) : null; }
    const all = ty ? membersOf(ty) : [], f = all.find((m) => m.name === w) ?? (ty ? undefined : one(ENTITY_TYPES.concat('Vector').flatMap(membersOf).filter((m) => m.name === w)));
    return f ? say(f.sig, f.help) : null;
  }
  const y = localsAt(s, offset).find((x) => x.name === w) ?? s.slots.find((x) => x.name === w);
  if (y) { const es = y.value ? L.entity(y.value) : null, h = HOOKS.find((x) => x.name === w); return say(sign(y), above(text, y.from) || (es ? `Holds "${L.label(es)}", ${es[0].cls}.` : h?.help ?? '')); }
  const g = GLOBALS.get(w); if (g) return say(g.sig, g.help);
  const v = VALUES.find((x) => x.name === w); if (!v) return null;
  const es = w === 'self' ? L.self() : null;
  return say(`${v.type} ${w}`, v.help + (es ? ` Here it is ${es.length === 1 ? `"${L.label(es)}", ${es[0].cls}` : `any of ${es.length} entities`}.` : ''));
}
const one = <X extends { name: string }>(l: X[]) => l[0];
const sign = (x: Sym) => `${x.kind === 'variable' ? '' : x.kind + ' '}${x.name}${x.params ? `(${x.params.join(', ')})` : ''}`;
/** Where the thing under an offset is made: in this script, in the map, or in another file. */
export function definition(text: string, offset: number, info: MapInfo, path: string): Definition | null {
  const L = look(text, info, path), { s } = L, t = s.tokens, i = tokenAt(t, offset); if (i < 0) return null;
  const from = t.from[i], here = (x: Sym): Definition => ({ kind: 'script', path, offset: x.from }), ent = (es: MapEntity[] | null): Definition | null => es?.some((e) => e.uid !== undefined) ? { kind: 'entity', name: L.label(es), uids: es.flatMap((e) => e.uid ?? []) } : null;
  if (t.kind[i] === T.Str) {
    const n = s.strings.find((x) => x.from === from), c = n && s.calls.find((x) => x.args.includes(n)); if (!n) return null;
    const r = c ? roles(s, c) : [], k = c ? r[c.args.indexOf(n)] : '';
    if (k === 'script') return { kind: 'file', path: n.value };
    if (k === 'function' || (k === 'param' && c?.args[1]?.k === 'str' && low(c.args[1].value) === 'callscriptfunction')) { const f = s.slots.find((x) => x.name === n.value); return f ? here(f) : null; }
    if (k === 'input' || k === 'output' || k === 'class' || k === 'key') return null;
    return ent(L.named(n.value, k === 'target'));
  }
  if (t.kind[i] !== T.Id) return null;
  const w = text.slice(from, t.to[i]), d = s.dots.find((x) => x.at[0] === from);
  if (d) { const ty = L.type(d.of), x = Array.isArray(ty) ? ty.find((y) => y.name === w) : undefined; if (x) return here(x); if (d.of.k !== 'lit' || d.of.text !== 'this') return null; }
  const y = localsAt(s, offset).find((x) => x.name === w) ?? s.slots.find((x) => x.name === w); if (y) return here(y);
  return w === 'self' ? ent(L.self()) : null;
}
