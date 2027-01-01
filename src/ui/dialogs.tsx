import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Play, Search, Square } from 'lucide-react';
import type { Doc } from '../core/doc';
import type { Entity } from '../core/model';
import { type Where, modelsOf, replaceMaterial, replaceModel, replaceText } from '../core/replace';
import { freshNames } from '../core/prefab';
import type { CompileJob, Game, Recovery, Version } from '../api';
import type { Editor } from '../view/editor';
import { transformObj, copyText, pasteInto } from '../core/doc';
import { about, boxCenter, compose, rotation, scaling, translation, type Vec3 } from '../core/math';
import { classOf } from '../core/model';
import { type Limit, limitsOfBsp, part } from '../core/limits';
import { goToLeak } from '../view/leak';
import { applyTransform } from '../view/tools';
import { readVMF } from '../core/vmf';
import { hollow } from '../core/solid';
import { type Cmd, commands, doHollow, goTo, nameOf, TOOL_NAMES, toolKeys, type Ui } from './commands';
import { ownStyle } from '../core/expert';
import { lightNow, LightRow, lights, NOTES, Presets, Steps, ultraOk } from './expert';
import { Axes, Button, Combo, Dialog, match, MenuButton, Num, Row, Segment, Select } from './kit';

export function Games({ ed, onClose, first }: { ed: Editor; onClose(): void; first: boolean }) {
  const [g, set] = useState<Game[] | null>(null), [busy, setBusy] = useState(''), [q, setQ] = useState(''), l = g?.filter((x) => q.toLowerCase().split(/\s+/).every((w) => (x.name + ' ' + x.dir).toLowerCase().includes(w))) ?? [];
  useEffect(() => { void window.api.games().then(set); }, []);
  const pick = async (id: string) => { setBusy(id); if (await ed.openGame(id)) onClose(); setBusy(''); };
  return <Dialog title="Which game are you mapping for?" onClose={onClose} modal={!first || (g !== null && !g.length)}>
    {!g ? <p className="none">Looking for games…</p> : !g.length ? <p className="none">No Source games with map tools were found in Steam.</p> :
      <>{g.length > 8 && <div className="find"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find a game" placeholder={`Find in ${g.length} games`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && l[0] && !busy) void pick(l[0].id); }} /></div>}{!l.length && <p className="none">None found.</p>}<div className="games">{l.map((x, i) => <Fragment key={x.id}>{x.modOf && !l[i - 1]?.modOf && <h3>Mods</h3>}<button type="button" autoFocus={i === 0 && g.length <= 8} disabled={!!busy} aria-current={x.id === ed.settings.game} onClick={() => void pick(x.id)}><b>{x.name}</b><span title={x.dir}>{busy === x.id ? 'Loading…' : x.dir}</span></button></Fragment>)}</div></>}
  </Dialog>;
}
/** Which areas of the map a compile is about. */
function AreaRow({ ed, only, set, onClose }: { ed: Editor; only: boolean; set(v: boolean): void; onClose(): void }) {
  const t = ed.tools.area, { list } = t.areas, on = t.picked, [open, setOpen] = useState(false), many = on.length > 1;
  return <div className="line"><label className="check grow" title={many ? 'Compiles only what is inside the chosen areas, closed off all around, in a copy of the map. There is no wall where areas touch. Your map file and its full compile are not changed.' : 'Compiles only what is inside the area, closed off all around, in a copy of the map. Your map file and its full compile are not changed.'}><input type="checkbox" checked={only} disabled={!on.length} onChange={(e) => set(e.target.checked)} />{many ? 'Only these areas' : 'Only this area'}</label>
    {list.length > 1 && <MenuButton className="btn small" open={open} setOpen={setOpen} title="Tick the areas to compile together." items={[...list.map((a, i) => ({ name: a.name, on: on.includes(i), stay: true, run: () => t.toggle(i) })), null, { name: 'All areas', off: on.length === list.length, stay: true, run: () => t.pick(list.map((_, i) => i)) }]}>{!on.length ? 'No area' : many ? `${on.length} areas` : list[on[0]].name}<ChevronDown size={14} aria-hidden /></MenuButton>}<Button small onClick={() => { onClose(); ed.project.leave(); ed.setTool('area'); }}>{on.length ? 'Change area' : 'Choose area'}</Button></div>;
}
/** Playtests talk to the game in a way that only Portal 2 is known to understand. */
const isP2 = (ed: Editor) => !!ed.game && /[\\/]portal2$/i.test(ed.game.dir);
export function Compile({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const { list } = ed.tools.area.areas, [area, ...more] = ed.tools.area.picked.map((i) => list[i].box), only = !!area && !!ed.prefs.compile.part;
  const c = ed.prefs.compile, run = ed.compiling, [scratch, setScratch] = useState(false), end = useRef<HTMLDivElement>(null); useSyncExternalStore(run.subscribe, run.now);
  const set = (p: Partial<typeof c>) => ed.set('compile', { ...c, ...p });
  // What the last compile said stays readable, but only for the map it was about.
  const { running } = run, mine = running || run.mine, log = mine ? run.log : [], done = mine ? run.done : null, { stage } = run;
  // Once the map plays, what comes back from it shows in the editor.
  const plays = !!ed.playtest.map, was = useRef(plays); useEffect(() => { if (plays && !was.current) onClose(); was.current = plays; }, [plays]);
  useEffect(() => { run.watched = true; return () => { run.watched = false; }; }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [log]);
  // Simple runs with the usual settings, so nothing that is out of sight changes the result.
  const pro = c.advanced ?? [c.addons, c.mvis, c.mseal, c.mopt, c.mrad].includes(false), ents = c.onlyEnts && !only;
  const go = async () => {
    if (run.running || (ed.doc.dirty || !ed.path) && !await ed.save()) return;
    const eye = { at: [ed.eyes.eye[0], ed.eyes.eye[1], ed.eyes.eye[2] - 64], yaw: ed.eyes.yaw };
    const job: CompileJob = { map: ed.path!, vis: c.vis as 'fast', light: (c.light === 'best' && !ultraOk(c) ? 'full' : c.light) as 'fast', look: c.light === 'full' || c.light === 'best' ? c.look ?? 'mallet' : undefined, style: ownStyle(c.style), hdr: c.hdr, run: c.run, here: c.here && c.run ? eye : undefined, notes: !!c.notes && c.run && isP2(ed), ...(only ? { part: { ...area, ...(more.length ? { more } : {}), eye } } : {}), onlyEnts: ents, pack: c.pack,
      ...(pro ? { addons: c.addons, mvis: c.mvis !== false && !c.tools?.vvis, mbsp: c.mbsp !== false && !c.tools?.vbsp, mseal: c.mseal, mopt: c.mopt, mrad: c.mrad !== false && !c.tools?.vrad, scratch, own: c.own, tools: c.tools, more: { ...c.more, ...(c.mbsp !== false && !c.tools?.vbsp && !ents ? { vbsp: undefined } : {}), ...(c.mvis !== false && !c.tools?.vvis ? { vvis: undefined } : {}) } } : {}) };
    setScratch(false); await run.start(job, ed.path! + (only ? '|part' : ''));
  };
  const where = (l: string) => /\b(brush|entity|side)\s+(\d+)/i.exec(l)?.[0] ?? /\((-?[\d.]+[ ,]+-?[\d.]+[ ,]+-?[\d.]+)\)/.exec(l)?.[1];
  const errors = ed.problems.filter((p) => p.level === 'error').length;
  return <Dialog title="Compile" wide="wide" onClose={onClose} foot={<>
    <span className={`grow ${done ? (done.ok && !done.leak && !/, but/.test(done.message) ? 'good' : done.ok ? 'warn' : 'bad') : ''}`} role="status">{running ? stage + '…' : done?.message}</span>
    {done?.leak && <Button onClick={() => { onClose(); void goToLeak(ed); }}>Go to leak</Button>}
    {running ? <><Button title="The compile goes on, and the Compile button shows how far it is." onClick={onClose}>Keep editing</Button><Button kind="danger" icon={Square} onClick={() => void window.api.stopCompile()}>Stop</Button></> : <Button kind="primary" icon={Play} onClick={() => void go()}>{ed.doc.dirty || !ed.path ? 'Save and compile' : 'Compile'}</Button>}</>}>
    <div className="line modes"><Segment label="How much to show" value={pro ? 'pro' : 'simple'} options={[['simple', 'Simple'], ['pro', 'Advanced']]} onChange={(v) => { if (!running) set({ advanced: v === 'pro' }); }} /><span className="grow" />{pro && <Presets ed={ed} c={c} off={running} />}</div>
    {!pro && <fieldset disabled={running} className="rows opts">
      <Row label="Visibility" tip="Works out which areas can be seen from each other, so the game draws less. Fast is fine for testing." htmlFor="c-v"><Select id="c-v" value={c.vis} disabled={c.onlyEnts && !only} options={[['off', 'Skip'], ['fast', 'Fast'], ['full', 'Full']]} onChange={(v) => set({ vis: v })} /></Row>
      <div className="rows"><LightRow c={c} set={set} id="c-l" label="Lighting" tip="Full gives the finished look, and Ultra takes longer for finer shadows. Valve looks like Valve's own lighting. Mallet softens shadows, in a bigger map file. Fast and Mallet let the right amount of light through grates and glass. Skip leaves the map evenly lit." options={[['off', 'Skip'], ...lights(c)]} value={lightNow(c)} off={c.onlyEnts && !only} /></div>
      <label className="check"><input type="checkbox" checked={c.run} onChange={(e) => set({ run: e.target.checked })} />Play the map when done</label>
      <label className="check" title="You start where the 3D view's camera is now, in a copy of the map. Your map file is not changed."><input type="checkbox" checked={!!c.here} disabled={!c.run} onChange={(e) => set({ here: e.target.checked })} />Start at the camera</label>
      {isP2(ed) && <label className="check" title={NOTES}><input type="checkbox" checked={!!c.notes} disabled={!c.run} onChange={(e) => set({ notes: e.target.checked })} />Take notes while playing</label>}
      <label className="check" title="Keeps the last compiled brushes and lighting, and only updates entities. Much quicker when you changed logic alone."><input type="checkbox" checked={c.onlyEnts && !only} disabled={only} onChange={(e) => set({ onlyEnts: e.target.checked })} />Only update entities</label>
      <AreaRow ed={ed} only={only} set={(v) => set({ part: v })} onClose={onClose} />
      <label className="check" title="Lights the map for both HDR and standard displays."><input type="checkbox" checked={c.hdr} disabled={c.onlyEnts && !only} onChange={(e) => set({ hdr: e.target.checked })} />HDR lighting</label>
      <label className="check" title="Puts the custom materials, models, sounds and scripts the map uses into the map, so it works for other players. On by default with Full and Ultra lighting."><input type="checkbox" checked={c.pack ?? (c.light === 'full' || c.light === 'best')} onChange={(e) => set({ pack: e.target.checked })} />Pack custom files</label>
    </fieldset>}
    {pro && <Steps c={c} set={set} ents={ents} off={running} p2={isP2(ed)} />}
    {pro && <fieldset disabled={running} className="rows opts">
      <label className="check" title="Keeps the last compiled brushes and lighting, and only updates entities. Much quicker when you changed logic alone."><input type="checkbox" checked={c.onlyEnts && !only} disabled={only} onChange={(e) => set({ onlyEnts: e.target.checked })} />Only update entities</label>
      <AreaRow ed={ed} only={only} set={(v) => set({ part: v })} onClose={onClose} />
      <label className="check" title="Does every step again for the next compile, instead of reusing results that have not changed."><input type="checkbox" checked={scratch} disabled={ents} onChange={(e) => setScratch(e.target.checked)} />Compile from scratch</label></fieldset>}
    {errors > 0 && !running && !done && <p className="bad">{errors === 1 ? 'There is 1 error' : `There are ${errors} errors`} in the Problems panel that may stop this.</p>}
    {(running || done) && <div className="compiling"><div className="load" role="progressbar" aria-label="Compile progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(run.part * 100)}><i style={{ width: `${run.part * 100}%` }} /></div><span>{run.left}</span></div>}
    {log.length > 0 && <div className="log" tabIndex={0} aria-label="Compiler output">{log.map((l, i) => { const w = where(l), cls = /error|leaked|failed|\*\*\*\*/i.test(l) ? 'bad' : /warning/i.test(l) ? 'warn' : ''; return w ? <button key={i} type="button" className={cls} title="Go there" onClick={() => { if (goTo(ed, w)) onClose(); }}>{l}</button> : <div key={i} className={cls}>{l || '\u00a0'}</div>; })}<div ref={end} /></div>}
  </Dialog>;
}
/** How much of what the game allows the map uses. */
export function Limits({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const [built, setBuilt] = useState<Limit[] | null | undefined>();
  useEffect(() => { const n = ed.path?.split(/[\\/]/).pop()?.replace(/\.vmf$/i, ''); if (!n) { setBuilt(null); return; } void window.api.read(`maps/${n}.bsp`).then((b) => setBuilt(b && limitsOfBsp(b)), () => setBuilt(null)); }, []);
  const list = (l: Limit[]) => l.map((x) => { const k = part(x), c = k > 1 ? 'bad' : k >= 0.9 ? 'warn' : ''; return <div key={x.name} className="limit" title={x.tip}><span>{x.name}</span><div className={`meter ${c}`} role="meter" aria-label={x.name} aria-valuemin={0} aria-valuemax={x.max} aria-valuenow={x.used}><i style={{ width: `${Math.min(100, k * 100)}%` }} /></div><span className={c}>{`${x.used.toLocaleString()} of ${x.max.toLocaleString()}`}</span></div>; });
  return <Dialog title="Limits" onClose={onClose}><section className="limits"><h3>This map</h3>{list(ed.limits)}</section><section className="limits"><h3>Last compile</h3>{built ? list(built) : <p className="none">{built === null ? 'Not compiled yet.' : 'Loading…'}</p>}</section></Dialog>;
}
export function Palette({ ed, ui, onClose }: { ed: Editor; ui: Ui; onClose(): void }) {
  const [q, setQ] = useState(''), [i, setI] = useState(0);
  const all = useMemo(() => {
    const out: { name: string; note: string; find?: string; off?: boolean; run(): void }[] = [];
    for (const [m, l] of Object.entries(commands(ed, ui))) for (const c of l) if (c && c.id !== 'palette') out.push({ name: c.name, note: c.keys ?? m, find: c.find, off: c.off, run: c.run });
    for (const e of ed.doc.entities()) { const n = nameOf(e); if (n) out.push({ name: n, note: classOf(e), run: () => ed.goTo([e.uid]) }); }
    for (const c of ed.lib.fgd?.classes.values() ?? []) if (c.kind !== 'baseclass' && c.kind !== 'solidclass') out.push({ name: 'Place ' + c.name, note: 'Entity', run: () => { ed.set('entClass', c.name); ed.setTool('entity'); } });
    return out;
  }, []);
  const list = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return all.filter((x) => { const t = `${x.name} ${x.note} ${x.find ?? ''}`.toLowerCase(); return w.every((y) => t.includes(y)); })
    // What cannot be used right now stays in the list, below what can, so it is never "not there".
    .sort((a, b) => +!!a.off - +!!b.off || (w.length ? +b.name.toLowerCase().startsWith(w[0]) - +a.name.toLowerCase().startsWith(w[0]) || a.name.length - b.name.length : 0)).slice(0, 60); }, [q]);
  const run = (n: number) => { const x = list[n]; if (x && !x.off) { onClose(); x.run(); } };
  return <Dialog title="Find anything" onClose={onClose}><div className="find"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find a command, entity or class" placeholder="Command, entity name or class" value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(list.length - 1, i + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); } else if (e.key === 'Enter') { e.preventDefault(); run(i); } }} /></div>
    <div className="pal" role="listbox">{list.map((x, k) => <button key={k} type="button" role="option" aria-selected={k === i} disabled={x.off} ref={k === i ? (e) => e?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => run(k)}><span>{x.name}</span><i>{x.note}</i></button>)}{!list.length && <p className="none">None found.</p>}</div></Dialog>;
}
export function Duplicate({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const s = ed.bounds(ed.doc.selection), [n, setN] = useState(4), [by, setBy] = useState<Vec3>([Math.max(ed.prefs.grid, Math.round(s.max[0] - s.min[0])), 0, 0]), [turn, setTurn] = useState<Vec3>([0, 0, 0]), [grp, setGrp] = useState(false), [fresh, setFresh] = useState(false);
  const go = () => {
    const data = readVMF(copyText(ed.doc, ed.doc.selection)), c = ed.tools.select.h.center ?? boxCenter(s), known = new Map(ed.doc.objects), k = turn;
    ed.doc.edit(`Make ${n} copies`, (t) => {
      const sel = new Set(ed.doc.selection); let id: number | undefined;
      for (let i = 1; i <= n; i++) { const m = compose(translation(by.map((v) => v * i) as Vec3), about(compose(rotation(2, k[2] * i), compose(rotation(1, k[1] * i), rotation(0, k[0] * i))), c)); for (const u of pasteInto(t, fresh ? freshNames(data, { objects: known } as Doc) : data, (o) => transformObj(o, m, { lock: true, scaleLock: true }))) { sel.add(u); known.set(u, t.get(u)!); } }
      if (grp) { id = ed.doc.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; for (const u of sel) { const o = t.get(u)!; t.set({ ...o, ed: { ...o.ed, group: id } }); } }
      t.sel = sel;
    });
    onClose();
  };
  return <Dialog title="Repeat copies" onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>Make {n} copies</Button></>}><div className="rows">
    <Row label="Copies" htmlFor="d-n"><Num id="d-n" autoFocus min={1} max={500} value={n} onCommit={setN} /></Row>
    <Row label="Move each by"><Axes><Num aria-label="X" value={by[0]} onCommit={(v) => setBy([v, by[1], by[2]])} /><Num aria-label="Y" value={by[1]} onCommit={(v) => setBy([by[0], v, by[2]])} /><Num aria-label="Z" value={by[2]} onCommit={(v) => setBy([by[0], by[1], v])} /></Axes></Row>
    <Row label="Turn each by" tip="Degrees around each axis."><Axes>{(['X', 'Y', 'Z'] as const).map((x, i) => <Num key={x} aria-label={`Turn around ${x}`} step={15} value={turn[i]} onCommit={(v) => setTurn((o) => o.map((q, j) => (j === i ? v : q)) as Vec3)} />) as [ReactNode, ReactNode, ReactNode]}</Axes></Row>
    <label className="check" title="Copies get names of their own, and point at each other instead of at the originals."><input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />New names for each copy</label>
    <label className="check"><input type="checkbox" checked={grp} onChange={(e) => setGrp(e.target.checked)} />Group the result</label></div></Dialog>;
}
export function Transform({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const [how, setHow] = useState<'rotate' | 'scale' | 'move'>('rotate'), start = { rotate: [0, 0, 0], scale: [1, 1, 1], move: [0, 0, 0] } as Record<string, Vec3>, [v, set] = useState<Vec3>([0, 0, 0]);
  const go = () => {
    const c = ed.tools.select.h.center ?? boxCenter(ed.bounds(ed.doc.selection)), m = how === 'move' ? translation(v) : about(how === 'scale' ? scaling(v) : compose(rotation(2, v[2]), compose(rotation(1, v[1]), rotation(0, v[0]))), c);
    if (how === 'scale' && v.some((x) => !x)) { ed.say('A scale of 0 would flatten it.', true); return; }
    applyTransform(ed, m, { rotate: 'Rotate', scale: 'Resize', move: 'Move' }[how]); onClose();
  };
  return <Dialog title="Transform" onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>Apply</Button></>}><div className="rows">
    <Row label="Change"><Segment label="Change" value={how} options={[['rotate', 'Rotate'], ['scale', 'Scale'], ['move', 'Move']]} onChange={(h) => { setHow(h); set(start[h]); }} /></Row>
    <Row label={how === 'rotate' ? 'Degrees around' : how === 'scale' ? 'Times bigger on' : 'Units along'}><Axes>{(['X', 'Y', 'Z'] as const).map((n, i) => <Num key={how + n} aria-label={n} autoFocus={i === 0} step={how === 'rotate' ? 15 : how === 'scale' ? 0.25 : ed.prefs.grid} value={v[i]} onCommit={(x) => set((o) => o.map((q, k) => (k === i ? x : q)) as Vec3)} />) as [ReactNode, ReactNode, ReactNode]}</Axes></Row></div></Dialog>;
}
export function Hollow({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const solids = ed.doc.selectedSolids(), fits = (n: number) => solids.some((s) => hollow(s, n)?.length);
  const [w, set] = useState(() => { let n = Math.min(32, ed.prefs.grid); while (n > 1 && !fits(n)) n = Math.max(1, Math.floor(n / 2)); return n; }), [out, setOut] = useState('in'), ok = fits(out === 'in' ? w : -w);
  return <Dialog title="Hollow" onClose={onClose} foot={<><span className="grow">{!ok && <span className="bad" role="alert">The walls are too thick for {solids.length === 1 ? 'this brush' : 'these brushes'}.</span>}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ok} onClick={() => { doHollow(ed, out === 'in' ? w : -w); onClose(); }}>Hollow</Button></>}><div className="rows">
    <Row label="Wall thickness" htmlFor="h-w"><Num id="h-w" autoFocus min={1} value={w} onCommit={set} /></Row><Row label="Walls go" htmlFor="h-d"><Select id="h-d" value={out} options={[['in', 'Inside the brush'], ['out', 'Outside the brush']]} onChange={setOut} /></Row></div></Dialog>;
}
/** Finds and swaps materials, or text in entities. */
export function Replace({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const [tab, setTab] = useState<'mats' | 'models' | 'text'>('mats'), mdls = useMemo(() => modelsOf(ed.doc.entities()), []), [ma, setMa] = useState(() => ed.doc.selectedEntities().map((e) => modelsOf([e])[0]).find(Boolean) ?? mdls[0] ?? ''), [mb, setMb] = useState(''), used = useMemo(() => [...new Set([...ed.doc.objects.values()].flatMap((o) => o.kind === 'solid' ? o.sides.map((s) => s.material.toLowerCase()) : []))].sort(), []);
  const [a, setA] = useState(used[0] ?? ''), [b, setB] = useState(ed.prefs.material), [fa, setFa] = useState(''), [fb, setFb] = useState(''), [part, setPart] = useState(false), [where, setWhere] = useState<Where>('all'), [only, setOnly] = useState(ed.doc.selection.size > 0);
  const text = tab === 'text', scope = [...(only ? ed.doc.leaves() : ed.doc.objects.keys()), ...(only ? ed.doc.selectedEntities().map((e) => e.uid) : [])], objs = [...new Set(scope)].map((u) => ed.doc.objects.get(u)!).filter((o) => o && !ed.isLocked(o.uid));
  const ents = objs.filter((o): o is Entity => o.kind === 'entity'), models = tab === 'models', r = text ? replaceText(ents, { find: fa, to: fb, part }, where) : models ? (mb ? replaceModel(ents, { find: ma, to: mb, part }) : { objects: [], count: 0 }) : replaceMaterial(objs, { find: a, to: b, part }), n = r.count;
  const go = () => { ed.doc.edit(text ? 'Replace text' : models ? 'Replace model' : 'Replace texture', (t) => { for (const o of r.objects) t.set(o); }); ed.say(`Changed ${n} ${n === 1 ? 'place' : 'places'}.`, false, { name: 'Undo', run: () => ed.doc.undo() }); onClose(); };
  return <Dialog title="Replace" onClose={onClose} foot={<><span className="grow">{models && !mb ? '' : n === 1 ? '1 place' : `${n.toLocaleString()} places`}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!n} onClick={go}>Replace</Button></>}>
    <div className="tabs" role="tablist">{([['mats', 'Textures'], ['models', 'Models'], ['text', 'Entity text']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div><div className="rows">
    {text ? <><Row label="Find" htmlFor="r-c"><input id="r-c" autoFocus value={fa} onChange={(e) => setFa(e.target.value)} /></Row><Row label="Replace with" htmlFor="r-d"><input id="r-d" value={fb} onChange={(e) => setFb(e.target.value)} /></Row><Row label="Look in" htmlFor="r-w"><Select id="r-w" value={where} options={[['all', 'Properties and outputs'], ['keys', 'Properties'], ['outputs', 'Outputs']]} onChange={(v) => setWhere(v as Where)} /></Row></>
      : models ? <><Row label="Find" htmlFor="r-e"><Combo id="r-e" value={ma} options={() => mdls} onCommit={setMa} /></Row><Row label="Replace with" htmlFor="r-f"><Combo id="r-f" value={mb} options={() => match(ed.lib.models, '')} onCommit={setMb} /></Row></>
      : <><Row label="Find" htmlFor="r-a"><Combo id="r-a" value={a} options={() => used} onCommit={setA} /></Row><Row label="Replace with" htmlFor="r-b"><Combo id="r-b" value={b} options={() => match(ed.lib.materials, '')} onCommit={setB} /></Row></>}
    <label className="check"><input type="checkbox" checked={part} onChange={(e) => setPart(e.target.checked)} />{text ? 'Also inside longer text' : 'Also inside longer names'}</label>
    {ed.doc.selection.size > 0 && <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only in the selection</label>}</div></Dialog>;
}
export function GoTo({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const [q, set] = useState(''), [bad, setBad] = useState(false);
  const go = () => { if (goTo(ed, q)) onClose(); else setBad(true); };
  return <Dialog title="Go to" onClose={onClose} foot={<><span className="grow bad">{bad && 'Nothing in this map matches that.'}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>Go</Button></>}><input autoFocus aria-label="Number, name or coordinates" placeholder="Number, name or X Y Z" value={q} onChange={(e) => { set(e.target.value); setBad(false); }} onKeyDown={(e) => e.key === 'Enter' && go()} /></Dialog>;
}
export function Keys({ ed, ui, onClose }: { ed: Editor; ui: Ui; onClose(): void }) {
  const sec: [string, [string, string][]][] = [
    ['3D view', [['Look around', 'Hold right mouse'], ['Move', 'W A S D, or arrows'], ['Up and down while looking', 'Q E'], ['Fly faster', 'Shift'], ['Fly speed', 'Wheel while looking'], ['Scroll a flat view', 'Arrows, or hold Space'], ['Zoom a flat view', '0 to 9'], ['Resize the views', 'Drag the line between them'], ['Move in or out', 'Wheel'], ['Slide the view', 'Hold middle mouse'], ['Circle the selection', 'Alt right drag'], ['Keep this view', 'Ctrl+1 to 9'], ['Return to a kept view', '1 to 9'], ['View modes', 'Right click']]],
    ['Editing', [['Add to selection', 'Ctrl click'], ['Pick one part of a group', 'Alt click'], ['Select all you pass over in 3D', 'Ctrl drag'], ['Pull a new brush out of a face', 'Shift drag its arrow'], ['Next object underneath in 3D', 'Click again'], ['Change handles in a flat view', 'Click again'], ['Drag a copy', 'Shift drag'], ['Leave attached things behind', 'Shift once dragging'], ['Drag up and down in 3D', 'Alt drag'], ['Move, size or turn exactly', 'Type while dragging'], ['Rest on a surface', 'Hold Ctrl while dragging'], ['Join corner to corner', 'Hold V while dragging'], ['Nudge', 'Arrow keys'], ['Smaller or larger grid', '[ and ]'], ['Snap on or off', 'Shift+W'], ['Paint a face', 'Right click'], ['Pick up a texture', 'Alt click'], ['Apply a cut', 'Enter'], ['Change which side is kept', 'Tab']]],
    ['Tools', Object.entries(toolKeys(ed)).map(([k, v]) => [TOOL_NAMES[k as keyof typeof TOOL_NAMES] + ' tool', v] as [string, string]).concat([['Auto texture', 'Shift+U'], ['Decals', 'Shift+D'], ['Paths', 'Shift+P'], ['Next way to cut or grab', 'Same key again'], ['Split a face', 'Ctrl+F'], ['Scale corners', 'Alt+E']])],
    ['Commands', Object.values(commands(ed, ui)).flat().filter((c): c is Cmd => !!c?.keys && !c.id.startsWith('tool-')).map((c) => [c.id === 'undo' ? 'Undo' : c.id === 'redo' ? 'Redo' : c.name.replace('…', ''), c.keys!])]];
  return <Dialog title="Shortcuts" wide="wide" onClose={onClose} foot={<><span className="grow" /><Button onClick={() => { onClose(); ed.showSettings('keys'); }}>Change shortcuts</Button></>}><div className="keys">{sec.map(([t, l]) => <section key={t}><h3>{t}</h3>{l.map(([a, b]) => <div key={a}><span>{a}</span><kbd>{b}</kbd></div>)}</section>)}</div></Dialog>;
}
export function Recover({ ed, list, onClose }: { ed: Editor; list: Recovery[]; onClose(): void }) {
  const [l, set] = useState(list), next = (r: Recovery) => { const n = l.filter((x) => x !== r); set(n); if (!n.length) onClose(); };
  return <Dialog title="Unsaved work was found" onClose={onClose}><div className="games">{l.map((r) => <div key={r.id} className="rec"><div><b>{r.path?.split(/[\\/]/).pop() ?? 'Untitled'}</b><span>{new Date(r.time).toLocaleString()}</span></div><Button onClick={() => { void ed.recover(r.id, r.path); onClose(); }}>Recover</Button><Button kind="danger" onClick={() => { void window.api.dropRecovery(r.id); next(r); }}>Discard</Button></div>)}</div></Dialog>;
}
/** Earlier saves of the open map. */
export function Versions({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const [l, set] = useState<Version[] | null>(null), [at, setAt] = useState(0); useEffect(() => { void window.api.versions(ed.path!).then(set, () => set([])); }, []);
  const day = (t: number) => { const d = new Date(t), n = new Date(), days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000); return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }); };
  const go = (v: Version) => { onClose(); void ed.restore(v); };
  return <Dialog title={`Older versions of ${ed.fileName}`} onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!l?.length} title="The file does not change until you save, and you can undo." onClick={() => go(l![at])}>Go back to this</Button></>}>
    {!l ? <p className="none">Loading…</p> : !l.length ? <p className="none">None yet. Every save keeps the one before it.</p> : <div className="vers" role="listbox" aria-label="Versions">{l.map((v, i) => <button key={v.id} type="button" role="option" aria-selected={i === at} onClick={() => setAt(i)} onDoubleClick={() => go(v)}><span>{day(v.time)}</span><span>{new Date(v.time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span><span>{v.size < 1048576 ? `${Math.max(1, Math.round(v.size / 1024))} KB` : `${(v.size / 1048576).toFixed(1)} MB`}</span></button>)}</div>}
  </Dialog>;
}
export function Unsaved({ ed, then, onClose }: { ed: Editor; /** `saved` is false when the changes are to be dropped. */ then(saved: boolean): void; onClose(): void }) {
  return <Dialog title={`Save changes to ${ed.fileName}?`} onClose={onClose} foot={<><Button kind="danger" onClick={() => { onClose(); then(false); }}>Don't save</Button><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" autoFocus onClick={async () => { if (await ed.save()) { onClose(); then(true); } }}>Save</Button></>}><p>Your changes will be lost if you don't save them.</p></Dialog>;
}
