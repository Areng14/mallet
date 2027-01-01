import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, CopyPlus, FilePlus2, Folder, MapPin, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { type DAttr, type Dmx, type DVal, writeDMX } from '../core/dmx';
import { addChild, addEffect, addPart, attr, childrenOf, copyEffect, dropEffect, dropPart, effectsIn, freeEffect, type List, LISTS, movePart, nameEffect, openEffects, partsOf, playable, plays, setAttr, workOf } from '../core/effectedit';
import { ALWAYS, PARTS, type Setting, WHOLE } from '../core/effectparts';
import type { Editor } from '../view/editor';
import { ColorPick } from './color';
import { useSteps, useTools } from './filetools';
import { Axes, Button, Dialog, Field, IconButton, match, Num, Row, Segment, Select, VList } from './kit';
import { homeOf, plain, useAge } from './material';
import { MakeFile } from './newfile';
import { EffectView } from './particles';
import { CopyButton, type FilePageProps } from './soundpage';

const GROUPS: Record<List, [string, string]> = {
  emitters: ['Emission', 'How many particles appear, and when.'], initializers: ['Start', 'What each particle is like when it appears.'], operators: ['Over time', 'How each particle moves and changes while it lives.'],
  forces: ['Forces', 'What pushes or pulls the particles.'], constraints: ['Limits', 'Where the particles are allowed to go.'], renderers: ['Look', 'How the particles are drawn.'] };
const words = (s: string) => { const t = s.replace(/^(operator|visibility) /i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/ [A-Z](?=[a-z])/g, (x) => x.toLowerCase()); return t[0].toUpperCase() + t.slice(1); };
/** Settings of a whole effect, by what they are about. What is left over goes in the last group. */
const ABOUT: [string, string[]][] = [['Each particle', ['radius', 'color', 'rotation', 'rotation_speed', 'sequence_number', 'sequence_number 1', 'normal', 'group id']], ['Reach', ['bounding_box_min', 'bounding_box_max', 'bounding_box_control_point', 'cull_radius', 'cull_cost', 'cull_control_point', 'cull_replacement_definition', 'maximum draw distance', 'time to sleep when not drawn']]];
const numbers = (v: DVal | undefined, n: number): number[] => { const a = typeof v === 'object' && v && 'length' in v ? Array.from(v as ArrayLike<number>) : []; return Array.from({ length: n }, (_, i) => (Number.isFinite(a[i]) ? Math.round(a[i] * 1e5) / 1e5 : 0)); };

/** One setting, with a box that fits what it holds. */
function Setter({ ed, id, s: [key, kind, def], at, off, set }: { ed: Editor; id: string; s: Setting; at: DAttr | undefined; off: boolean; set(v: DVal, quick?: boolean): void }) {
  const k = at?.kind ?? kind, v = (at?.value ?? def) as DVal, label = words(key), name = id + key.replace(/\W+/g, '-'), shown = Array.isArray(def) ? def.join(' ') : typeof def === 'boolean' ? (def ? 'on' : 'off') : def === '' ? 'nothing' : String(def), tip = `${label}. The file calls this ${key}. The game uses ${shown} when it is not set.`;
  const row = (c: React.ReactNode) => <Row label={label} tip={tip} htmlFor={name}>{c}</Row>;
  if (k === 4) return <div className="row whole"><label className="check" title={tip}><input id={name} type="checkbox" disabled={off} checked={!!v} onChange={(e) => set(e.target.checked)} />{label}</label></div>;
  if (k === 2 || k === 3) return row(<Num id={name} disabled={off} value={Math.round(Number(v) * 1e5) / 1e5} step={k === 2 ? 1 : 0.1} onCommit={(n) => set(k === 2 ? Math.round(n) : n, true)} />);
  if (k === 8) { const c = numbers(v, 4); return row(<><span inert={off} className="ctl"><ColorPick ed={ed} name={label} label={label} value={c.join(' ')} unit={255} onCommit={(t) => set(numbers(t.split(' ').map(Number), 4), true)} /></span><label className="axis">Alpha<Num id={name} disabled={off} value={c[3]} min={0} max={255} step={5} onCommit={(n) => set([c[0], c[1], c[2], Math.round(n)], true)} /></label></>); }
  if (k === 10) { const c = numbers(v, 3), box = (i: number) => <Num key={i} id={i ? undefined : name} aria-label={`${label} ${'XYZ'[i]}`} disabled={off} value={c[i]} onCommit={(n) => set(c.map((x, j) => (j === i ? n : x)), true)} />; return row(<Axes>{[box(0), box(1), box(2)]}</Axes>); }
  if (k === 9 || k === 11 || k === 12) { const n = k === 9 ? 2 : k === 11 ? 4 : 3, c = numbers(v, n); return row(<Field id={name} disabled={off} value={c.join(' ')} onCommit={(t) => { const l = t.trim().split(/[\s,]+/).map(Number); if (l.length === n && l.every(Number.isFinite)) set(l); }} />); }
  if (k === 5) return row(<Field id={name} disabled={off} value={String(v ?? '')} onCommit={(t) => set(t.replace(/\0/g, ''))} />);
  return null;
}
/** What is known about a part, with anything more that its file says. */
const settingsOf = (known: Setting[], at: DAttr[], skip: RegExp) => { const has = new Set(known.map((s) => s[0].toLowerCase())); return [...known, ...at.filter((a) => a.kind > 1 && a.kind < 13 && !(a.value instanceof Uint8Array) && !has.has(a.key.toLowerCase()) && !skip.test(a.key)).map((a): Setting => [a.key, a.kind, a.kind === 4 ? false : a.kind === 5 ? '' : a.kind < 4 ? 0 : []])]; };

export function AddPart({ onPick, onClose }: { onPick(l: List, name: string): void; onClose(): void }) {
  const [q, setQ] = useState(''), [sel, setSel] = useState<[List, string] | null>(null);
  const rows = useMemo(() => LISTS.flatMap((l): ({ group: List } | { list: List; name: string })[] => { const hit = new Set(match(Object.keys(PARTS[l]).map(words), q)), n = Object.keys(PARTS[l]).filter((x) => hit.has(words(x))).sort((a, b) => words(a).localeCompare(words(b))); return n.length ? [{ group: l }, ...n.map((name) => ({ list: l, name }))] : []; }), [q]);
  const add = (x = sel) => { if (x) { onPick(...x); onClose(); } };
  return <Dialog title="Add part" wide="wide" onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!sel} onClick={() => add()}>Add part</Button></>}>
    <div className="find"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find a part" placeholder="Find a part" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { const r = rows.find((r) => 'name' in r); add(sel && q === '' ? sel : r && 'name' in r ? [r.list, r.name] : null); } }} /></div>
    <div className="partpick">{rows.length ? <VList count={rows.length} row={32} render={(i) => { const r = rows[i]; return 'group' in r ? <h3 className="group" title={GROUPS[r.group][1]}>{GROUPS[r.group][0]}</h3> : <button type="button" className="step" aria-current={sel?.[0] === r.list && sel[1] === r.name} title={`The file calls this ${r.name}.`} onClick={() => setSel([r.list, r.name])} onDoubleClick={() => add([r.list, r.name])}>{words(r.name)}</button>; }} /> : <p className="none">None found.</p>}</div>
  </Dialog>;
}

/** A file of particle effects. The one picked plays beside its settings. */
export function EffectPage({ ed, ui, path, locked, front, turn: asked }: FilePageProps) {
  const age = useAge(), [f, setF] = useState<Dmx | null>(null), [bad, setBad] = useState(''), [pos, setPos] = useState(0), [side, setSide] = useState<'whole' | 'parts'>('whole'), [part, setPart] = useState<[List, number] | null>(null), [turn, setTurn] = useState(0), [dlg, setDlg] = useState<'add' | 'copy' | null>(null);
  const late = useRef<{ t: number; body: Uint8Array | null }>({ t: 0, body: null }), wrote = useRef<Uint8Array | null>(null);
  const flush = () => { const l = late.current, b = l.body; clearTimeout(l.t); l.body = null; if (b) { wrote.current = b; void window.api.writeAsset(path, b).catch((e) => ed.say('The effects were not saved: ' + plain(e), true)); } };
  const save = (v: Dmx) => { setF(v); const l = late.current; clearTimeout(l.t); l.body = writeDMX(v); l.t = window.setTimeout(flush, 400); }, off = !!locked || !f, steps = useSteps<Dmx>(front, off, save);
  useEffect(() => () => flush(), []); useEffect(() => { if (!front) flush(); }, [front]);
  useEffect(() => {
    let live = true; void window.api.asset(path).then((x) => { if (!live || late.current.body) return; if (!x) { setBad('This file is missing.'); return; } const d = wrote.current; if (d && d.length === x.data.length && d.every((v, i) => v === x.data[i])) return; const v = openEffects(x.data); setBad(''); wrote.current = x.data; steps.start(v); setF(v); }).catch((e) => live && setBad(plain(e))); return () => { live = false; };
  }, [path, age]);
  const all = useMemo(() => (f ? effectsIn(f) : []), [f]), at = all[Math.min(pos, all.length - 1)], me = f?.els[at], own = useMemo(() => (f ? playable(f) : []), [f]), rows = useMemo(() => (f && me ? LISTS.flatMap((l) => partsOf(f, at, l).map((e, n) => ({ l, n, e }))) : []), [f, at]);
  // Opened from the browser: the effect picked there is shown.
  useEffect(() => { const t = ed.project.tab(path), want = t?.pick?.toLowerCase(); if (!f || !want) return; t!.pick = undefined; const i = all.findIndex((n) => f.els[n].name.toLowerCase() === want); if (i >= 0) { setPos(i); setPart(null); } }, [asked, !!f]);
  const cur = part ? rows.find((r) => r.l === part[0] && r.n === part[1]) : undefined, push = steps.push;
  const go = (r: { file: Dmx; at: number }) => { push(r.file); setPos(effectsIn(r.file).indexOf(r.at)); setPart(null); };
  const use = () => { ed.project.leave(); ed.set('entClass', 'info_particle_system'); ed.setTool('entity'); ed.tools.entity.effect = me!.name; ed.say('Click where the effect should be.'); };
  useTools(ed, path, [{ id: 'use', name: 'Use', icon: MapPin, tip: 'Goes back to the map with this effect in hand. Click where it should be.', off: !me, run: use }, { id: 'again', name: 'Replay', icon: RotateCcw, tip: 'Plays the effect from its start.', off: !me, run: () => setTurn(turn + 1) }, ...steps.tools,
    { id: 'part', name: 'Add part', icon: Plus, tip: 'Adds something the effect does, such as a force, a fade or a way to appear.', off: off || !me, run: () => setDlg('add') }, { id: 'new', name: 'New effect', icon: FilePlus2, tip: 'Adds an effect of soft puffs to this file, ready to be changed.', off, run: () => go(addEffect(f!, freeEffect(f!, `${homeOf(ed)}_effect`))) }, { id: 'twin', name: 'Duplicate', icon: CopyPlus, tip: 'Adds a second effect with the same settings to this file.', off: off || !me, run: () => go(copyEffect(f!, at, freeEffect(f!, me!.name))) },
    { id: 'del', name: 'Delete', icon: Trash2, tip: 'Takes this effect out of the file. Undo brings it back.', off: off || !me, run: () => { push(dropEffect(f!, at)); setPart(null); } }, { id: 'copy', name: 'Copy file', icon: Copy, tip: 'Saves a copy of all these effects under names of your own and opens it.', off: !f, run: () => { flush(); setDlg('copy'); } }]);
  // The game knows effects by name alone, so the ones in a copy get new names.
  const copied = () => { let g = f!; for (const i of effectsIn(g)) g = nameEffect(g, i, freeEffect(g, `${homeOf(ed)}_${g.els[i].name}`)); return writeDMX(g); };
  const put = (e: number, s: Setting) => (v: DVal, quick?: boolean) => push(setAttr(f!, e, s[0], s[1], v), quick), rest = (e: number, l: Setting[], id: string) => l.map((s) => <Setter key={e + s[0]} ed={ed} id={id} s={s} at={attr(f!.els[e], s[0])} off={off} set={put(e, s)} />);
  const whole = me ? settingsOf(WHOLE, me.at, /^(material|max_particles|initial_particles)$/i).filter((s) => !/^(material|max_particles|initial_particles)$/.test(s[0])) : [], used = new Set(ABOUT.flatMap(([, l]) => l)), pick = (l: string[]) => l.flatMap((k) => whole.filter((s) => s[0] === k)), mat = me ? String(attr(me, 'material')?.value ?? 'vgui/white').replace(/\\/g, '/').replace(/\.vmt$/i, '') : '';
  const kids = f && me ? childrenOf(f, at) : [], free = f && me ? all.filter((i) => i !== at && !plays(f, i, at) && !kids.some((k) => k.to === i)) : [];
  const work = cur && f ? workOf(f.els[cur.e]) : '', known = cur ? Object.entries(PARTS[cur.l]).find(([n]) => n.toLowerCase() === work.toLowerCase())?.[1] : undefined, count = (l: List) => (f && me ? partsOf(f, at, l).length : 0);
  return <div className="matpage"><div className="line pad"><span className="grow path" title={path}>{path.replace(/^particles\//i, '')}</span>{locked && <CopyButton what="file" off={!f} run={() => setDlg('copy')} />}</div>
    <div className="matbody"><div className="matview">{bad ? <p className="bad pad">{bad}</p> : <><EffectView ed={ed} name={me?.name ?? ''} turn={turn} own={own} rest={!front} />{all.length > 0 && <div className="viewpick shapepick"><Select aria-label="Effect" value={String(all.indexOf(at))} options={all.map((i, n) => [String(n), f!.els[i].name])} onChange={(v) => { setPos(Number(v)); setPart(null); }} /></div>}</>}</div>
      <div className="matside fxside"><div className="line pad"><Segment<'whole' | 'parts'> label="Show" value={side} options={[['whole', 'Effect'], ['parts', 'Parts']]} tips={{ whole: 'Settings of the whole effect.', parts: 'What the effect is made of, step by step.' }} onChange={setSide} /></div>
        {!f || !me ? <p className="none pad">{bad ? '' : f ? 'There are no effects in this file.' : 'Loading…'}</p> : side === 'whole' ? <div className="matform">
          <section><h3>Effect</h3><div className="rows"><Row label="Name" htmlFor="fxname" tip="What the map calls it."><Field id="fxname" disabled={off} value={me.name} onCommit={(v) => { const n = v.trim(); if (!n) return; if (all.some((i) => i !== at && f.els[i].name.toLowerCase() === n.toLowerCase())) ed.say('Another effect in this file has that name.', true); else push(nameEffect(f, at, n)); }} /></Row>
            <Row label="Material" htmlFor="fxmat" tip="The picture that each particle shows."><Field id="fxmat" disabled={off} value={mat} onCommit={(v) => push(setAttr(f, at, 'material', 5, v.replace(/\//g, '\\') + '.vmt'))} /><IconButton icon={Folder} label="Browse materials" disabled={off} onClick={() => ui.open({ id: 'materials', arg: { value: mat, onPick: (v: string) => push(setAttr(f, at, 'material', 5, v.replace(/\//g, '\\') + '.vmt')) } })} /></Row>
            {rest(at, WHOLE.filter((s) => /^(max_particles|initial_particles)$/.test(s[0])), 'fx-')}</div></section>
          <section><h3>Plays along</h3><div className="rows">{kids.map((k) => <Row key={k.at} label={k.name} tip={`${k.name} starts together with this effect, after the delay in seconds.`}><label className="axis">Delay<Num aria-label={`Delay of ${k.name} in seconds`} disabled={off} value={Math.round(k.delay * 1000) / 1000} min={0} step={0.1} onCommit={(v) => push(setAttr(f, k.at, 'delay', 3, v), true)} /></label><IconButton icon={Trash2} label={`Stop playing ${k.name}`} disabled={off} onClick={() => push(dropPart(f, at, 'children', k.at))} /></Row>)}
            <Row label="Add" htmlFor="fxkid" tip="Another effect of this file that starts together with this one."><Select id="fxkid" disabled={off || !free.length} value="" options={[['', free.length ? 'Choose an effect' : 'None left'], ...free.map((i): [string, string] => [String(i), f.els[i].name])]} onChange={(v) => { if (v) push(addChild(f, at, Number(v))); }} /></Row></div></section>
          {ABOUT.map(([n, l]) => <section key={n}><h3>{n}</h3><div className="rows">{rest(at, pick(l), 'fx-')}</div></section>)}<section><h3>Drawing and speed</h3><div className="rows">{rest(at, whole.filter((s) => !used.has(s[0])), 'fx-')}</div></section>
        </div> : <><div className="partlist">{LISTS.filter(count).map((l) => <div key={l}><h3 className="group" title={GROUPS[l][1]}>{GROUPS[l][0]}</h3>{rows.filter((r) => r.l === l).map((r) => <button key={r.e} type="button" className="step" aria-current={cur?.e === r.e} title={`The file calls this ${workOf(f.els[r.e])}.`} onClick={() => setPart([l, r.n])}>{words(workOf(f.els[r.e]))}</button>)}</div>)}{!rows.length && <p className="none pad">None yet.</p>}</div>
          {cur ? <div className="matform"><section><div className="parthead"><h3 className="grow">{words(work)}</h3><IconButton icon={ArrowUp} label="Earlier" disabled={off || cur.n === 0} onClick={() => { push(movePart(f, at, cur.l, cur.e, -1)); setPart([cur.l, cur.n - 1]); }} /><IconButton icon={ArrowDown} label="Later" disabled={off || cur.n === count(cur.l) - 1} onClick={() => { push(movePart(f, at, cur.l, cur.e, 1)); setPart([cur.l, cur.n + 1]); }} /><IconButton icon={Trash2} label="Remove part" disabled={off} onClick={() => { push(dropPart(f, at, cur.l, cur.e)); setPart(null); }} /></div>
            <div className="rows">{(() => { const l = settingsOf(known?.[1] ?? [], f.els[cur.e].at, /^(functionname|operator |visibility )/i); return l.length ? rest(cur.e, l, 'pt-') : <p className="none">This part has no settings of its own.</p>; })()}</div></section>
            <section><h3 title="When this part works during the effect, and how strongly.">Timing and strength</h3><div className="rows">{rest(cur.e, ALWAYS.filter((s) => /^operator /.test(s[0])), 'al-')}</div></section>
            <section><h3 title="Lets the part react to how much of a point can be seen.">Visibility</h3><div className="rows">{rest(cur.e, ALWAYS.filter((s) => /^visibility /i.test(s[0])), 'vi-')}</div></section></div> : rows.length ? <p className="none pad">Pick a part to change it.</p> : null}</>}
      </div></div>
    {dlg === 'add' && f && me && <AddPart onClose={() => setDlg(null)} onPick={(l, n) => { const g = addPart(f, at, l, n, PARTS[l][n][2]); push(g); setSide('parts'); setPart([l, partsOf(g, at, l).length - 1]); }} />}{dlg === 'copy' && f && <MakeFile ed={ed} kind="effect" from={{ path, body: copied }} onClose={() => setDlg(null)} />}</div>;
}
