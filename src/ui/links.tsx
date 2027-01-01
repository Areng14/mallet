import { useMemo, useRef, useState } from 'react';
import { ArrowRight, Crosshair, Search, Workflow } from 'lucide-react';
import type { Doc } from '../core/doc';
import { gatesOf, hiddenIn } from '../core/gates';
import { allLinks, exposed, freeName, linksTo, missingTargets, targetsOf } from '../core/io';
import { classOf, type Entity, keyOf, type Output, withKey } from '../core/model';
import type { Editor } from '../view/editor';
import { nameOf } from './commands';
import { Button, Combo, Field, IconButton, Num, Row, Select, Toggle, VList } from './kit';

/** What reaches an entity, or for a gate, any of its inputs. */
export const into = (d: Doc, e: Entity) => { const g = gatesOf(d).main.get(e.uid), l = linksTo(d, e); return g ? [...l, ...g.inputs.flatMap((x) => linksTo(d, d.objects.get(x.uid) as Entity))].filter((x) => !g.parts.includes(x.from.uid)) : l; };
export const label = (e: Entity) => nameOf(e) || classOf(e);
export const short = (s: string) => s.replace(/^instance:/i, '');
const names = (ed: Editor) => [...new Set(ed.doc.entities().filter((e) => { const g = hiddenIn(ed.doc, e.uid); return !g || g.inputs.some((x) => x.uid === e.uid); }).map(nameOf).filter(Boolean))].sort((a, b) => a.localeCompare(b));
/** Hands over an entity's name, giving it one first if it has none. */
function nameFor(ed: Editor, e: Entity, then: (name: string) => void) {
  let n = nameOf(e);
  if (!n) { n = freeName(ed.doc, e); ed.doc.edit('Name entity', (t) => t.set(withKey(t.get(e.uid) as Entity, 'targetname', n))); ed.say(`Named it ${n}.`); }
  then(n);
}
/** Click an entity in the map to use its name. */
export function PickButton({ ed, onPick }: { ed: Editor; onPick(name: string): void }) {
  const mine = useRef<unknown>(null), on = !!ed.picking && ed.picking === mine.current;
  return <IconButton icon={Crosshair} label="Click it in the map" aria-pressed={on} onClick={() => { ed.aim = null; ed.picking = on ? null : (e: Entity) => nameFor(ed, e, onPick); mine.current = ed.picking; ed.notify(); }} />;
}
/** What an instance offers through its proxy, or null while its file loads or has none. */
export function offers(ed: Editor, e: Entity) { if (classOf(e).toLowerCase() !== 'func_instance') return null; const m = ed.lib.instance(ed.path, keyOf(e, 'file') ?? ''); return m ? exposed(m) : null; }
const shared = new WeakMap<object, Set<string>>();
/** Puts what nearly every entity has, like FireUser1 and Kill, after what only this kind can do. */
function ownFirst(ed: Editor, l: string[]): string[] {
  const f = ed.lib.fgd; if (!f) return l; let s = shared.get(f);
  if (!s) { const n = new Map<string, number>(); let all = 0; for (const c of f.classes.values()) { all++; for (const x of [...c.inputs, ...c.outputs]) n.set(x.name, (n.get(x.name) ?? 0) + 1); } shared.set(f, s = new Set([...n].filter(([, k]) => k > all / 2).map(([x]) => x))); }
  const own = l.filter((x) => !s.has(x)); return own.length === l.length ? l : [...own, ...l.filter((x) => s.has(x))];
}
export function outputsOf(ed: Editor, es: Entity[]): string[] {
  const l = es.map((e) => [...(offers(ed, e)?.outputs ?? []), ...(ed.lib.cls(classOf(e))?.outputs ?? []).map((x) => x.name)]);
  return ownFirst(ed, (l[0] ?? []).filter((n) => l.every((x) => x.includes(n))));
}
export function inputsOf(ed: Editor, to: Entity[]): string[] {
  const s = new Set<string>(), first = to.flatMap((e) => offers(ed, e)?.inputs ?? []);
  for (const x of to) ed.lib.cls(classOf(x))?.inputs.forEach((i) => s.add(i.name));
  if (!s.size && !first.length) for (const x of ed.lib.fgd?.classes.values() ?? []) x.inputs.forEach((i) => s.add(i.name));
  return [...new Set([...first, ...ownFirst(ed, [...s].sort())])];
}
/** Why a connection cannot work, in words, or nothing. */
function fault(ed: Editor, o: Output, missing: (o: Output) => boolean, to: Entity[]): { target?: string; input?: string } {
  if (missing(o)) return { target: o.target ? `Nothing in this map is named ${o.target}.` : 'No target chosen.' };
  if (!o.input) return { input: 'No input chosen.' };
  if (to.length === 1 && /^instance:/i.test(o.input)) { const x = offers(ed, to[0]); if (x && !x.inputs.some((i) => i.toLowerCase() === o.input.toLowerCase())) return { input: `That instance does not pass ${short(o.input)} through its proxy.` }; }
  return {};
}

interface Line { key: string; o: Output; from: Entity; at: { uid: number; i: number }[] }
export function Edit({ ed, lines, change, missing }: { ed: Editor; lines: Line[]; change(name: string, f: (o: Output) => Output, key?: string): void; missing(o: Output): boolean }) {
  const d = ed.doc, same = (k: keyof Output) => (lines.every((l) => l.o[k] === lines[0].o[k]) ? lines[0].o[k] : undefined);
  const name = same('name'), target = same('target'), input = same('input'), param = same('param'), delay = same('delay'), times = same('times');
  const put = (p: Partial<Output>, k: string) => change('Change connection', (o) => ({ ...o, ...p }), 'io' + k);
  const from = lines.map((l) => l.from), to = target === undefined ? [] : targetsOf(d, from[0], lines[0].o), bad = lines.length === 1 ? fault(ed, lines[0].o, missing, to) : {};
  const outHelp = ed.lib.cls(classOf(from[0]))?.outputs.find((x) => x.name.toLowerCase() === name?.toLowerCase())?.help;
  const def = to.map((x) => ed.lib.cls(classOf(x))?.inputs.find((i) => i.name.toLowerCase() === input?.toLowerCase())).find(Boolean), type = def?.type.toLowerCase();
  const once = new Map([['-1', 'Every time'], ['1', 'Only once']]);
  // A gate says True and False, whatever its entities call it.
  const gates = gatesOf(d), typed = from.every((f) => gates.main.get(f.uid)?.kind) && /^onall(true|false)$/i.test(name ?? ''), gin = to.length > 0 && to.every((x) => gates.owner.get(x.uid)?.inputs.some((i) => i.uid === x.uid)) && /^setvalue$/i.test(input ?? '') && /^[01]$/.test(param ?? '');
  if (times !== undefined && !once.has(times)) once.set(times, `${times} times`);
  return <div className="ioedit"><div className="rows">
    <Row label="Output" tip={outHelp ?? 'What has to happen to this entity.'} htmlFor="o-n">{typed ? <Select id="o-n" value={/true$/i.test(name!) ? 'OnAllTrue' : 'OnAllFalse'} options={[['OnAllTrue', 'True'], ['OnAllFalse', 'False']]} onChange={(v) => put({ name: v }, 'n')} /> : <Combo id="o-n" value={name ?? ''} mixed={name === undefined} options={() => outputsOf(ed, from)} onCommit={(v) => v && put({ name: v }, 'n')} />}</Row>
    <Row label="Target" tip="The name of the entity to act on. A name ending in * matches several." htmlFor="o-t"><Combo id="o-t" value={target ?? ''} mixed={target === undefined} options={() => [...names(ed), '!self', '!activator', '!caller', '!player']} onCommit={(v) => put({ target: v }, 't')} />
      <PickButton ed={ed} onPick={(n) => put({ target: n }, 't')} /><IconButton icon={ArrowRight} label="Go to target" disabled={!to.length} onClick={() => ed.goTo(to.map((x) => x.uid))} /></Row>
    {bad.target && target && <p className="bad iofault">{bad.target}</p>}
    {gin ? <Row label="Set to" tip="What this input of the gate becomes." htmlFor="o-g"><Select id="o-g" value={param!} options={[['1', 'True'], ['0', 'False']]} onChange={(v) => put({ param: v }, 'p')} /></Row> : <><Row label="Input" tip={def?.help || 'What the target should do.'} htmlFor="o-i"><Combo id="o-i" value={input ?? ''} mixed={input === undefined} options={() => inputsOf(ed, to)} onCommit={(v) => put({ input: v }, 'i')} /></Row>
    {bad.input && input && <p className="bad iofault">{bad.input}</p>}
    <Row label="Value" tip={type === 'void' ? 'This input takes no value.' : 'Sent along with the input.'} htmlFor="o-p">{type === 'bool' && (param === '' || param === '0' || param === '1') ? <Select id="o-p" value={param} options={[['', 'None'], ['1', 'Yes'], ['0', 'No']]} onChange={(v) => put({ param: v }, 'p')} />
      : type === 'target_destination' ? <Combo id="o-p" value={param ?? ''} mixed={param === undefined} options={() => names(ed)} onCommit={(v) => put({ param: v }, 'p')} /> : <Field id="o-p" value={param ?? ''} mixed={param === undefined} disabled={type === 'void' && param === ''} placeholder={type === 'void' ? 'Takes none' : undefined} onCommit={(v) => put({ param: v }, 'p')} />}</Row></>}
    <Row label="Delay" tip="Seconds to wait first." htmlFor="o-d"><Num id="o-d" min={0} step={0.1} value={delay === undefined ? null : Number(delay) || 0} onCommit={(v) => put({ delay: String(v) }, 'd')} /></Row>
    <Row label="Repeat" tip="How many times this connection may fire." htmlFor="o-r"><Select id="o-r" value={times ?? ''} options={[...(times === undefined ? [['', 'Different values'] as [string, string]] : []), ...once]} onChange={(v) => v && put({ times: v }, 'o')} /></Row>
  </div></div>;
}

/** Every connection in the map. */
export function Connections({ ed }: { ed: Editor }) {
  const [q, setQ] = useState(''), [broken, setBroken] = useState(false), d = ed.doc;
  const all = useMemo(() => { const miss = missingTargets(d); return allLinks(d).map((l) => ({ ...l, bad: miss(l.o), text: `${label(l.from)} ${classOf(l.from)} ${l.o.name} ${l.o.target} ${l.o.input} ${l.o.param}`.toLowerCase() })); }, [d, d.version]);
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), list = all.filter((l) => (!broken || l.bad) && w.every((x) => l.text.includes(x))), n = all.filter((l) => l.bad).length;
  return <div className="column">
    <div className="line pads"><div className="find grow"><Search size={14} aria-hidden /><input type="search" aria-label="Find a connection" placeholder={`Find in ${all.length.toLocaleString()}`} value={q} onChange={(e) => setQ(e.target.value)} /></div><Button icon={Workflow} onClick={() => ed.showGraph(true)}>Open graph</Button></div>
    {(n > 0 || broken) && <div className="padx"><Toggle on={broken} tip="Shows only connections whose target is not in this map." onClick={() => setBroken(!broken)}>{`Missing targets ${n}`}</Toggle></div>}
    {list.length ? <VList count={list.length} row={44} render={(i) => { const l = list[i]; return <button type="button" className="ent" aria-pressed={ed.marked.includes(l.o)} title={`${label(l.from)}\n${l.o.name}\n${l.o.target}\n${l.o.input}`} onClick={() => { ed.propTab = 'io'; ed.wantOutput = { uid: l.from.uid, i: l.i }; ed.goTo([l.from.uid]); ed.set('props', true); }}><b>{label(l.from)}<i>{short(l.o.name)}</i></b><span className={l.bad ? 'bad' : ''}><ArrowRight size={12} aria-hidden />{l.o.target || 'No target'}<i>{short(l.o.input) || 'No input'}</i></span></button>; }} /> : <p className="none pad">None found.</p>}
  </div>;
}
