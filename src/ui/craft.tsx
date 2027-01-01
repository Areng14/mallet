import { type ReactNode, useMemo, useState } from 'react';
import { bevel, type Edges, tile } from '../core/craft';
import { copyText, type Doc, pasteInto, transformObj } from '../core/doc';
import { about, boxCenter, compose, rotation, scaling, translation, type Vec3 } from '../core/math';
import { freshNames } from '../core/prefab';
import { cleanName, type PropKind } from '../core/propper';
import { readVMF } from '../core/vmf';
import type { Editor } from '../view/editor';
import { toProp } from '../view/props';
import type { Trace } from '../view/tracing';
import { changeUnits } from './commands';
import { Axes, Button, Dialog, Field, Num, Row, Segment, Select } from './kit';

const XYZ = ['X', 'Y', 'Z'] as const, some = (n: number, one: string, more = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : more}`;

export function Bevel({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const corners = ed.tool.id === 'vertex' ? ed.tools.vertex.picked : [], [size, setSize] = useState(Math.min(16, Math.max(1, ed.prefs.grid))), [steps, setSteps] = useState(1), [which, setWhich] = useState<Edges>(corners.length > 1 ? 'picked' : 'upright');
  const l = ed.doc.selectedSolids().filter((s) => !s.sides.some((x) => x.disp)), out = useMemo(() => l.map((s) => bevel(s, size, steps, which, corners)), [size, steps, which]), n = out.filter(Boolean).length;
  const go = () => { ed.doc.edit('Bevel', (t) => { for (const r of out) if (r) t.set(t.fill(r)); }); onClose(); };
  return <Dialog title="Bevel" onClose={onClose} foot={<><span className="grow">{!n ? 'That is too much for these brushes.' : n < l.length ? `${some(l.length - n, 'brush', 'brushes')} will stay as they are.` : ''}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!n} onClick={go}>Bevel</Button></>}><div className="rows">
    <Row label="Edges" htmlFor="b-e"><Select id="b-e" value={which} options={[...(corners.length > 1 ? [['picked', 'The picked edges'] as [string, string]] : []), ['upright', 'Upright edges'], ['top', 'Around the top'], ['all', 'All edges']]} onChange={(v) => setWhich(v as Edges)} /></Row>
    <Row label="Size" tip="How far from the edge the cut starts, in units." htmlFor="b-s"><Num id="b-s" autoFocus min={0.5} step={ed.prefs.grid} value={size} onCommit={setSize} /></Row>
    <Row label="Steps" tip="1 makes one flat cut. More steps make the edge round." htmlFor="b-n"><Num id="b-n" min={1} max={16} value={steps} onCommit={(v) => setSteps(Math.round(v))} /></Row></div></Dialog>;
}

export function Tiles({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const l = ed.doc.selectedSolids(), b = ed.bounds(l.map((s) => s.uid)), [size, set] = useState<Vec3>(() => { const s = b.max.map((v, i) => v - b.min[i]), thin = s.indexOf(Math.min(...s)); return [0, 1, 2].map((i) => (i === thin ? 0 : 128)) as Vec3; }), [from, setFrom] = useState<'corner' | 'map'>('corner');
  const count = l.reduce((n, s) => { const x = ed.bounds([s.uid]); return n + size.reduce((k, z, i) => { if (z <= 0) return k; const o = from === 'corner' ? b.min[i] : 0; return k * Math.max(1, Math.ceil((x.max[i] - o) / z - 1e-3) - Math.floor((x.min[i] - o) / z + 1e-3)); }, 1); }, 0);
  const go = () => {
    let r: ReturnType<typeof tile> = null; ed.doc.edit('Split into tiles', (t) => { r = tile(t, l, size, from === 'corner' ? b.min : [0, 0, 0]); if (r) t.sel = new Set(r.sel); }); const n = (r as ReturnType<typeof tile>)?.pieces ?? 0;
    if (n && l.some((s) => s.sides.some((x) => x.disp))) ed.say('Terrain on brushes that were split is gone. Undo brings it back.', true); onClose();
  };
  return <Dialog title="Split into tiles" onClose={onClose} foot={<><span className="grow">{count > 4000 ? 'That is too many pieces.' : some(count, 'piece')}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={count > 4000 || count <= l.length} onClick={go}>Split</Button></>}><div className="rows">
    <Row label="Tile size" tip="Leave a box empty to keep that direction whole."><Axes>{XYZ.map((x, i) => <Num key={x} aria-label={x} min={1} step={ed.prefs.grid} autoFocus={i === 0} value={size[i] || null} onClear={() => set((o) => o.map((q, k) => (k === i ? 0 : q)) as Vec3)} onCommit={(v) => set((o) => o.map((q, k) => (k === i ? v : q)) as Vec3)} />) as [ReactNode, ReactNode, ReactNode]}</Axes></Row>
    <Row label="Start at" htmlFor="t-f"><Select id="t-f" value={from} options={[['corner', 'Corner of the selection'], ['map', 'Middle of the map']]} onChange={(v) => setFrom(v as 'corner')} /></Row></div></Dialog>;
}

const KINDS: [PropKind, string][] = [['prop_static', 'Static'], ['prop_dynamic', 'Dynamic'], ['prop_physics', 'Physics']];
export function MakeProp({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const l = ed.doc.selectedSolids(), have = new Set(ed.lib.models), [name, setName] = useState(() => { const map = cleanName((ed.path?.split(/[\\/]/).pop() ?? 'untitled').replace(/\.\w+$/, '')) || 'untitled'; let n = 1; while (have.has(`${map}/prop_${n}`)) n++; return `${map}/prop_${n}`; });
  const [kind, setKind] = useState<PropKind>('prop_static'), [at, setAt] = useState<'bottom' | 'middle'>('bottom'), [solid, setSolid] = useState(true), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), good = cleanName(name);
  const go = async () => {
    setBusy(true); setBad('');
    try {
      const swap = await toProp(ed, l, { name: good, kind, at, solid }); ed.doc.edit('Turn into prop', (t) => { t.sel = new Set([swap(t)]); }); onClose();
    } catch (e) { setBad((e as Error).message.replace(/^Error invoking.*?Error: /, '')); setBusy(false); }
  };
  return <Dialog title="Turn into prop" onClose={onClose} foot={<><span className="grow">{bad ? <span className="bad" role="alert">{bad}</span> : have.has(good) ? 'This prop exists already. It will change everywhere it is used.' : ''}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good || busy} onClick={() => void go()}>{busy ? 'Making…' : 'Make prop'}</Button></>}><div className="rows">
    <Row label="Name" tip="Where the model goes inside the models folder." htmlFor="p-n"><Field id="p-n" autoFocus value={name} onCommit={(v) => setName(cleanName(v))} /></Row>
    <Row label="Type" tip="Static props never move and are the cheapest. Dynamic props can be moved by other entities. Physics props can be pushed and picked up."><Segment label="Type" value={kind} options={KINDS} onChange={(v) => setKind(v as PropKind)} /></Row>
    <Row label="Origin" tip="The point the prop turns around and is placed by."><Segment label="Origin" value={at} options={[['bottom', 'Bottom'], ['middle', 'Middle']]} onChange={(v) => setAt(v as 'bottom')} /></Row>
    <label className="check" title="Players and objects bump into the shape of the brushes."><input type="checkbox" checked={solid || kind === 'prop_physics'} disabled={kind === 'prop_physics'} onChange={(e) => setSolid(e.target.checked)} />Solid</label></div></Dialog>;
}

export function Mirror({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const b = ed.bounds(ed.doc.selection), [axis, setAxis] = useState(0), [at, setAt] = useState<'max' | 'min' | 'mid' | 'spot'>('max'), [spot, setSpot] = useState(0), [keep, setKeep] = useState(true), [fresh, setFresh] = useState(true);
  const go = () => {
    const c: Vec3 = [0, 0, 0]; c[axis] = at === 'spot' ? spot : at === 'mid' ? (b.min[axis] + b.max[axis]) / 2 : b[at][axis]; const k: Vec3 = [1, 1, 1]; k[axis] = -1; const m = about(scaling(k), c), lock = { lock: true, scaleLock: true }, data = readVMF(copyText(ed.doc, ed.doc.selection)), names = fresh && keep;
    ed.doc.edit('Mirror', (t) => { const was = new Set(ed.doc.selection); if (!keep) for (const u of ed.doc.leaves()) t.remove(u); t.sel = new Set([...(keep ? was : []), ...pasteInto(t, names ? freshNames(data, ed.doc as Doc) : data, (o) => transformObj(o, m, lock))]); }); onClose();
  };
  return <Dialog title="Mirror" onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" autoFocus onClick={go}>Mirror</Button></>}><div className="rows">
    <Row label="Direction"><Segment label="Direction" value={String(axis) as '0'} options={XYZ.map((x, i) => [String(i) as '0', x])} onChange={(v) => setAxis(+v)} /></Row>
    <Row label="Mirror stands at" htmlFor="m-a"><Select id="m-a" value={at} options={[['max', `Highest ${XYZ[axis]} of the selection`], ['min', `Lowest ${XYZ[axis]} of the selection`], ['mid', 'Middle of the selection'], ['spot', 'A place in the map']]} onChange={(v) => setAt(v as 'max')} /></Row>
    {at === 'spot' && <Row label={`${XYZ[axis]} in the map`} htmlFor="m-s"><Num id="m-s" step={ed.prefs.grid} value={spot} onCommit={setSpot} /></Row>}
    <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Keep the original</label>
    <label className="check" title="The copy gets names of its own, and its connections point at the copy instead of at the original."><input type="checkbox" checked={fresh && keep} disabled={!keep} onChange={(e) => setFresh(e.target.checked)} />New names for the copy</label></div></Dialog>;
}

export function Vary({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const [turn, setTurn] = useState(180), [lean, setLean] = useState(0), [shift, setShift] = useState(0), [up, setUp] = useState(0);
  const go = () => { const r = (v: number) => (Math.random() * 2 - 1) * v; changeUnits(ed, 'Random changes', (l) => l.map(({ box, origin }) => compose(translation([r(shift), r(shift), r(up)]), about(compose(rotation(1, r(lean)), compose(rotation(0, r(lean)), rotation(2, r(turn)))), origin ?? boxCenter(box))))); };
  const num = (id: string, label: string, tip: string, v: number, set: (v: number) => void, max?: number) => <Row label={label} tip={tip} htmlFor={id}><Num id={id} min={0} max={max} value={v} onCommit={set} /></Row>;
  return <Dialog title="Random changes" onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Close</Button><Button kind="primary" disabled={!turn && !lean && !shift && !up} title="Each press starts from how things are now." onClick={go}>Apply</Button></>}><div className="rows">
    {num('v-t', 'Turn up to', 'The most degrees an object turns, to the left or right. Every object gets its own amount.', turn, setTurn, 180)}{num('v-l', 'Lean up to', 'The most degrees an object leans away from upright.', lean, setLean, 90)}{num('v-m', 'Sideways up to', 'The most units an object moves along X and Y.', shift, setShift)}{num('v-u', 'Height up to', 'The most units an object moves along Z.', up, setUp)}</div></Dialog>;
}

/** A picture behind one of the flat views. Changes show at once. */
export function Reference({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const s = ed.tracing, t = s.now, pic = t && s.picture(t.file), put = (x: Partial<Trace>) => t && s.set({ ...t, ...x });
  const pick = async () => { const f = await window.api.pickPicture(); if (!f) return; const v = ed.shown.find((x) => x.flat); if (t) { s.set({ ...t, file: f }); return; } const [r, u] = v?.axes ?? [0, 1]; s.set({ file: f, view: (v?.kind ?? 'top') as Trace['view'], x: Math.round(v?.center[r] ?? 0), y: Math.round(v?.center[u] ?? 0), width: 1024, strength: 50 }); };
  return <Dialog title="Reference picture" onClose={onClose} foot={<>{t && <Button kind="danger" onClick={() => s.set(null)}>Remove</Button>}<span className="grow bad">{pic === 'gone' ? 'This picture cannot be read.' : ''}</span><Button kind={t ? 'primary' : undefined} onClick={onClose}>Done</Button></>}><div className="rows">
    <Row label="Picture"><span className="value grow" title={t?.file}>{t ? t.file.split(/[\\/]/).pop() : 'None'}</span><Button kind={t ? undefined : 'primary'} onClick={() => void pick()}>Choose…</Button></Row>
    {t && <><Row label="View" htmlFor="t-v"><Select id="t-v" value={t.view} options={[['top', 'Top'], ['front', 'Front'], ['side', 'Side']]} onChange={(v) => put({ view: v as Trace['view'] })} /></Row>
      <Row label="Width" tip="How wide the picture is in the map, in units." htmlFor="t-w"><Num id="t-w" min={1} step={64} value={t.width} onCommit={(width) => put({ width })} /></Row>
      <Row label="Middle" tip="Where the middle of the picture is, to the right and up in that view."><Num aria-label="Middle, to the right" step={16} value={t.x} onCommit={(x) => put({ x })} /><Num aria-label="Middle, up" step={16} value={t.y} onCommit={(y) => put({ y })} /></Row>
      <Row label="Strength" tip="100 shows the picture fully. Lower numbers let the background through." htmlFor="t-s"><Num id="t-s" min={5} max={100} step={5} value={t.strength} onCommit={(strength) => put({ strength })} /></Row></>}</div></Dialog>;
}
