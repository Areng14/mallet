import { memo, type PointerEvent as RPointer, type KeyboardEvent as RKey, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Frame as FrameIcon, Maximize, Pause, Play, Plus, Search, Trash2, WandSparkles, X } from 'lucide-react';
import { isBrushClass } from '../core/fgd';
import { addInput, dropInput, gatesOf, type Kind, kindsFor, makeGate, setKind } from '../core/gates';
import { buildGraph, GATES, GRID, onGrid, routeAll, wireId, gateOf, type GNode, onOrOff, keyFor, clusters, commonName, FRAME, layoutFramed, neighbors, NODE, nodeH, portY, resolveAll, settle, type Spot, straight, type Wire } from '../core/graph';
import { freeName, missingTargets } from '../core/io';
import { add, mul, type Vec3 } from '../core/math';
import { newEntity } from '../core/doc';
import { classOf, type Entity, keyOf, type Output, withKey } from '../core/model';
import { follow, type Hit } from '../core/signal';
import type { Editor } from '../view/editor';
import { defaultKeys } from '../view/tools';
import { nameOf } from './commands';
import { EntIcon } from './icon';
import { Button, ContextMenu, IconButton, MenuButton, Segment } from './kit';
import { Edit, inputsOf, label, offers, outputsOf, short } from './links';

interface Choice { name: string; note?: string; group?: string; run(): void }
interface Ask { x: number; y: number; title: string; list: Choice[] }
interface Draft { uid: number; output: string; x: number; y: number; sticky: boolean; moved: boolean; sx: number; sy: number; again?: Wire }
type Drag = { kind: 'pan'; sx: number; sy: number; x: number; y: number; moved: boolean } | { kind: 'move'; key: string; sx: number; sy: number; at: Map<string, Spot>; moved: boolean; frame?: Frame } | { kind: 'box'; x: number; y: number; x2: number; y2: number } | { kind: 'wire' } | { kind: 'bend'; id: string; key: string; sx: number; sy: number; from: Spot; start: Spot; moved: boolean };
/** A named box around blocks. `ids` are entity numbers in the map. */
export interface Frame { name: string; tone: string; ids: number[] }
const TONES = ['Gray', 'Blue', 'Green', 'Yellow', 'Red', 'Purple'];
export const framed = new WeakMap<object, Frame[]>();
interface Beat { hit: Hit; key: string; a: number; b: number }
interface Show { beats: Beat[]; length: number; times: [number, number][]; note?: string }

const FIRST = ['logic_relay', 'logic_auto', 'logic_branch', 'logic_branch_listener', 'logic_timer', 'logic_case', 'logic_compare', 'math_counter', 'logic_playerproxy', 'logic_script', 'ambient_generic', 'env_fade', 'env_shake', 'env_entity_maker', 'point_servercommand', 'point_template', 'prop_dynamic', 'light'];
/** Graphs opened for one entity, as they were left. */
const scenes = new WeakMap<object, Map<string, { shown: Set<number>; off: Set<number>; at: Map<string, Spot> }>>();
/** Connections copied from the graph, to paste onto another block. */
let clip: Output[] = [];
/** Where wires were pulled to, counted from the port they leave. */
const pulled = new WeakMap<object, Map<string, Spot>>();
type Mode = 'sel' | 'all' | 'own';
/** Drags a finger could not hold still for. */
const SLOP = 4;
const serial = new WeakMap<object, number>(); let docs = 0;
export const docKey = (d: object) => serial.get(d) ?? (serial.set(d, ++docs), docs);

const GATE_HELP = ['True while both A and B are true', 'True while A or B is true', 'True while A is false', 'True unless both are true', 'True while both are false', 'True while exactly one is true', 'True while A and B match'];
/** Every zero-delay step gets its own moment, so the order things happen in can be seen. Real waits are kept, up to two seconds each. */
function choreograph(hits: Hit[], note?: string): Show {
  const id = (t: number, d: number) => t.toFixed(4) + '/' + d, moments = new Map<string, [number, number]>();
  for (const h of hits) { moments.set(id(h.t, h.step), [h.t, h.step]); moments.set(id(h.at, h.end), [h.at, h.end]); }
  const l = [...moments.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]), when = new Map<string, number>(), times: [number, number][] = [];
  let s = 0;
  l.forEach(([t, d], i) => { if (i) s += t - l[i - 1][0] < 1e-6 ? 0.55 : Math.min(2, Math.max(0.55, t - l[i - 1][0])); when.set(id(t, d), s); times.push([s, t]); });
  return { beats: hits.map((h) => ({ hit: h, key: h.from + '/' + h.i, a: when.get(id(h.t, h.step))!, b: when.get(id(h.at, h.end))! })), length: s + 0.6, times, note };
}
const gameTime = (s: Show, at: number) => { const i = s.times.findIndex(([x]) => x > at); if (i < 0) return s.times[s.times.length - 1]?.[1] ?? 0; if (!i) return 0; const [a, ta] = s.times[i - 1], [b, tb] = s.times[i]; return ta + (tb - ta) * (at - a) / (b - a); };

/** Pick from a list by typing. */
function Chooser({ ask, close, home }: { ask: Ask; close(): void; home: Document }) {
  const [q, setQ] = useState(''), [i, setI] = useState(0), box = useRef<HTMLDivElement>(null), w = home.defaultView!;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), list = ask.list.filter((c) => words.every((x) => (c.name + ' ' + (c.note ?? '')).toLowerCase().includes(x)));
  // What starts with the words comes first, then names holding them, then descriptions.
  const rank = (c: Choice) => { const n = c.name.toLowerCase(), k = q.trim().toLowerCase(); return !k || n === k ? 0 : n.startsWith(k) ? 1 : n.includes(k) ? 2 : 3; };
  if (q.trim()) list.sort((a, b) => rank(a) - rank(b)); list.length = Math.min(list.length, 150);
  useEffect(() => { const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) close(); }; w.addEventListener('pointerdown', out, true); return () => w.removeEventListener('pointerdown', out, true); }, []);
  useEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [i, q]);
  const go = (c?: Choice) => { if (c) { close(); c.run(); } };
  return createPortal(<div ref={box} className="menu chooser" role="dialog" aria-label={ask.title} style={{ position: 'fixed', left: Math.max(8, Math.min(ask.x, w.innerWidth - 308)), top: Math.max(8, Math.min(ask.y, w.innerHeight - 348)) }} onKeyDown={(e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close(); else if (e.key === 'ArrowDown') setI(Math.min(list.length - 1, i + 1)); else if (e.key === 'ArrowUp') setI(Math.max(0, i - 1)); else if (e.key === 'Enter') go(list[i]); else return;
    e.preventDefault(); }}>
    <div className="find"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label={ask.title} placeholder={ask.title} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} /></div>
    <ul role="listbox" aria-label={ask.title}>{list.map((c, k) => <li key={k} role="option" aria-selected={k === i} title={c.note ? `${c.name}\n${c.note}` : c.name} onPointerEnter={() => setI(k)} onClick={() => go(c)}>{c.group && c.group !== list[k - 1]?.group && <small>{c.group}</small>}<span>{c.name}</span>{c.note && <i>{c.note}</i>}</li>)}</ul>
    {!list.length && <p className="none">None found.</p>}
  </div>, home.body);
}

const say = (n: GNode, port: string) => n.names?.get(port.toLowerCase()) ?? short(port);
interface NodeProps { ed: Editor; n: GNode; x: number; y: number; picked: boolean; lit: boolean; e?: Entity }
const NodeBox = memo(function NodeBox({ ed, n, x, y, picked, lit, e }: NodeProps) {
  const rows = Math.max(n.ins.length, n.outs.length), real = n.uid !== undefined;
  return <div className={`gnode ${n.kind}`} data-node={n.key} data-picked={picked || undefined} data-lit={lit || undefined} style={{ left: x, top: y, width: NODE.w, height: nodeH(n) }} title={n.kind === 'special' ? 'The game decides who this is when it happens.' : undefined}>
    <header>{real && <EntIcon ed={ed} e={e} />}<span><b title={n.title}>{n.title}</b><i title={n.sub} className={n.kind === 'missing' ? 'bad' : ''}>{n.sub}</i></span></header>
    {Array.from({ length: rows }, (_, i) => <div key={i} className="gport">
      {n.ins[i] !== undefined ? <span className="gin" data-in={n.ins[i]} title={n.gate ? `Input ${n.ins[i]}` : short(n.ins[i])}><em /><span>{short(n.ins[i]) || 'No input'}</span>{!n.idle?.has('<' + n.ins[i].toLowerCase()) && <button type="button" className="grm" data-rm="in" tabIndex={-1} aria-label={`Remove ${short(n.ins[i]) || 'input'}`} title="Remove this input and what fires it" disabled={!!n.gate && n.gate.inputs.length < 2}><X size={16} aria-hidden /></button>}</span> : <span />}
      {n.outs[i] !== undefined && <span className="gout" data-out={n.outs[i]} title={`${say(n, n.outs[i])}\nDrag to another entity to connect it.`}>{real && !n.idle?.has('>' + n.outs[i].toLowerCase()) && <button type="button" className="grm" data-rm="out" tabIndex={-1} aria-label={`Remove ${say(n, n.outs[i])}`} title="Remove this output and its connections"><X size={16} aria-hidden /></button>}<span>{say(n, n.outs[i])}</span><em /></span>}</div>)}
    {real && <footer>
      {n.moreIn.length > 0 && <button type="button" data-more="in" title="Show what triggers this">{`${n.moreIn.length} more`}</button>}<span className="grow" />
      {n.moreOut.length > 0 && <button type="button" data-more="out" title="Show what this triggers">{`${n.moreOut.length} more`}</button>}
      {n.gate ? <button type="button" data-grow title="Add another input" disabled={n.gate.inputs.length >= (/^XN?OR$/.test(n.gate.kind ?? '') ? 2 : 16)}><Plus size={12} aria-hidden />Input</button> : <button type="button" data-add title="Connect another output"><Plus size={12} aria-hidden />Output</button>}</footer>}
    {n.kind === 'group' && n.moreOut.length > 0 && <button type="button" className="gall" data-more="out" title={`Show all ${n.moreOut.length}`}>Show</button>}
  </div>;
});

/** `of` puts the graph of those entities inside the Properties window, where a click must not change what is selected. */
export function Graph({ ed, of }: { ed: Editor; of?: number[] }) {
  const d = ed.doc, all = useMemo(() => resolveAll(d), [d, d.version]);
  const linked = useMemo(() => { const s = new Set<number>(); for (const l of all) { s.add(l.from.uid); if (l.to.length === 1) s.add(l.to[0].uid); } return s; }, [all]);
  const [mode, setMode] = useState<Mode>(() => (of ? 'own' : linked.size > 60 || [...d.selection].some((u) => d.objects.get(u)?.kind === 'entity' && !linked.has(u)) ? 'sel' : 'all')), [extra, setExtra] = useState<Set<number>>(new Set()), [seed, setSeed] = useState<Set<number>>(() => (of ? neighbors(all, of) : new Set())), [off, setOff] = useState<Set<number>>(new Set()), [spot, setSpot] = useState<{ x: number; y: number; uid: number; port?: { n: GNode; side: 'in' | 'out'; name: string } } | null>(null);
  const [view, setView] = useState({ x: 40, y: 40, z: 1 }), [size, setSize] = useState({ w: 900, h: 600 }), [wires, setWires] = useState<Set<string>>(new Set()), [ports, setPorts] = useState<[number, string][]>([]);
  const [draft, setDraft] = useState<Draft | null>(null), [ask, setAsk] = useState<Ask | null>(null), [menu, setMenu] = useState(false), [moves, bump] = useState(0), [box, setBox] = useState<Extract<Drag, { kind: 'box' }> | null>(null);
  const [show, setShow] = useState<Show | null>(null), [clock, setClock] = useState(0), [playing, setPlaying] = useState(false);
  const el = useRef<HTMLDivElement>(null), drag = useRef<Drag | null>(null), spots = useRef<Record<Mode, Map<string, Spot>>>({ sel: new Map(), all: new Map(), own: new Map() }), fit = useRef(true), /** Keeps everything in view while the window changes size, until the user moves the view. */ auto = useRef(true), restored = useRef(false);
  const live = useRef(view);
  const [naming, setNaming] = useState<Frame | null>(null), [fspot, setFspot] = useState<{ x: number; y: number; f: Frame } | null>(null), [fmenu, setFmenu] = useState(false), /** The frame that would take what is being dragged. */ [into, setInto] = useState<Frame | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number } | null>(null), /** The block picked in the Properties window, where the map's selection must stay as it is. */ [mine, setMine] = useState<number[]>([]); live.current = view;

  const chosen = d.selectedEntities().map((e) => e.uid), chosenKey = chosen.join();
  const shown = useMemo(() => new Set([...(mode === 'all' ? linked : seed), ...extra].filter((u) => d.objects.has(u) && !off.has(u))), [mode, linked, seed, extra, off, d.version]);
  // Opened for one entity: it, what it is wired to, and whatever gets added. The selection does not change it.
  const root = (of ?? ed.graphOf)?.filter((u) => d.objects.has(u)) ?? [], rootKey = root.join();
  const openOwn = () => { const old = scenes.get(d)?.get(rootKey); const away = new Set(old?.off); root.forEach((u) => away.delete(u)); spots.current.own = old?.at ?? new Map(); setOff(away); setExtra(new Set()); setPorts([]); setShow(null); setWires(new Set()); setSeed(new Set([...(old?.shown ?? []), ...neighbors(all, root)])); setMode('own'); fit.current = true; };
  useLayoutEffect(() => { if (root.length) openOwn(); }, [of ? rootKey : ed.graphOf]);
  useEffect(() => { const w = of && ed.wantOutput; if (!w) return; const k = w.uid + '/' + w.i; if (g.wires.some((x) => x.key === k)) { ed.wantOutput = null; setWires(new Set([k])); } });
  useEffect(() => { if (mode !== 'own') return; const l = scenes.get(d) ?? new Map(); scenes.set(d, l); l.set(rootKey, { shown, off, at: spots.current.own }); }, [mode, shown, off]);
  // Following the selection: picking something that is not on the graph starts the graph over around it.
  useEffect(() => { if (mode !== 'sel' || !chosen.length || chosen.every((u) => shown.has(u))) return; spots.current.sel = new Map(); setExtra(new Set()); setOff(new Set()); setPorts([]); setSeed(neighbors(all, chosen)); fit.current = true; }, [chosenKey, mode]);

  const files = d.entities().filter((e) => classOf(e).toLowerCase() === 'func_instance').map((e) => (ed.lib.instance(ed.path, keyOf(e, 'file') ?? '') ? 1 : 0)).join('');
  // Wider where words on the wires need the room.
  const gapOf = (g: ReturnType<typeof buildGraph>) => (of && !g.wires.some((w) => w.o.param.length > 3 || Number(w.o.delay)) ? 72 : 120);
  const g = useMemo(() => {
    const g = buildGraph(d, all, shown, (e) => offers(ed, e));
    for (const [u, o] of ports) { const n = g.nodes.find((x) => x.uid === u); if (n && !n.outs.some((x) => x.toLowerCase() === o.toLowerCase())) n.outs.push(o); }
    const at = spots.current[mode];
    if (mode === 'all' && !restored.current) { restored.current = true; const old = saved(ed); for (const n of g.nodes) { const p = n.uid !== undefined && old?.[(d.objects.get(n.uid) as Entity).id]; if (p) at.set(n.key, { x: p[0], y: p[1] }); } }
    settle(g, at, gapOf(g));
    return g;
  }, [all, shown, ports, mode, files]);
  /** The wire handle clicked last, to notice a double click. */
  const tapped = useRef({ id: '', t: 0 });
  const bends = pulled.get(d) ?? new Map(Object.entries((ed.path && (ed.settings.wires as Bends | undefined)?.[ed.path.toLowerCase()]) || {}).map(([k, [x, y]]) => [k, { x, y }])); pulled.set(d, bends);
  const at = spots.current[mode], by = useMemo(() => new Map(g.nodes.map((n) => [n.key, n])), [g]), miss = useMemo(() => missingTargets(d), [d, d.version]);
  const routes = useMemo(() => routeAll(g, at, (w) => bends.get(wireId(d, w))), [g, at, moves]);
  // ---- frames
  const frames = framed.get(d) ?? ((ed.path && (ed.settings.frames as Record<string, Frame[]> | undefined)?.[ed.path.toLowerCase()]) || []).map((f) => ({ ...f, ids: [...f.ids] })); framed.set(d, frames);
  const idOf = (u?: number) => (u === undefined ? undefined : d.objects.get(u)?.id), byId = useMemo(() => new Map(g.nodes.flatMap((n) => (n.uid !== undefined ? [[idOf(n.uid)!, n] as [number, GNode]] : []))), [g]);
  const inFrame = (f: Frame, but?: Map<string, Spot>) => f.ids.map((i) => byId.get(i)).filter((n): n is GNode => !!n && !but?.has(n.key));
  const frameBox = (f: Frame, but?: Map<string, Spot>) => { let l = inFrame(f, but); if (!l.length) l = inFrame(f); if (!l.length) return null; const p = l.map((n) => ({ ...at.get(n.key)!, h: nodeH(n) })), x = Math.min(...p.map((s) => s.x)) - FRAME.pad, y = Math.min(...p.map((s) => s.y)) - FRAME.pad; return { x, y, w: Math.max(...p.map((s) => s.x + NODE.w)) + FRAME.pad - x, h: Math.max(...p.map((s) => s.y + s.h)) + FRAME.pad - y }; };
  /** Keeps the frames with the map's other graph settings, without the ones that lost all their blocks. */
  const keepFrames = () => {
    const all = new Set(d.entities().map((e) => e.id)); for (let i = frames.length - 1; i >= 0; i--) { frames[i].ids = frames[i].ids.filter((x) => all.has(x)); if (!frames[i].ids.length) frames.splice(i, 1); }
    bump((n) => n + 1); if (!ed.path) return; const k = ed.path.toLowerCase(), old = (ed.settings.frames as Record<string, Frame[]> | undefined) ?? {};
    ed.settings.frames = Object.fromEntries([[k, frames], ...Object.entries(old).filter(([x]) => x !== k)].slice(0, 20)); ed.saveSettings();
  };
  const leaveFrames = (ids: Set<number>) => { for (const f of frames) f.ids = f.ids.filter((i) => !ids.has(i)); };
  const makeFrame = (uids: number[], name = '') => { const ids = [...new Set(uids.map((u) => idOf(u)!))]; if (!ids.length) return null; leaveFrames(new Set(ids)); const f: Frame = { name: name || commonName(uids.map((u) => nameOf(d.objects.get(u) as Entity))) || 'Frame', tone: TONES[1 + frames.length % (TONES.length - 1)], ids }; frames.push(f); return f; };
  const frameThese = (uids: number[]) => { const f = makeFrame(uids); if (f) { keepFrames(); setNaming(f); } };
  /** One frame for every set of three or more blocks that hang together and have none yet. */
  const frameAll = () => { const has = new Set(frames.flatMap((f) => f.ids)); let n = 0; for (const c of clusters(g)) { const l = c.map((k) => by.get(k)!).filter((x) => x.uid !== undefined); if (l.length < 3 || l.some((x) => has.has(idOf(x.uid)!))) continue; const head = l.find((x) => !g.wires.some((w) => w.to === x.key)) ?? l[0]; if (makeFrame(l.map((x) => x.uid!), commonName(l.map((x) => nameOf(d.objects.get(x.uid!) as Entity))) || head.title)) n++; } if (n) { keepFrames(); organize(); } else ed.say('Every linked group already has a frame.'); };
  /** The frame under the middle of a block that is being dragged. */
  const frameAt = (n: GNode, moving: Map<string, Spot>) => { const p = at.get(n.key)!, x = p.x + NODE.w / 2, y = p.y + nodeH(n) / 2; return [...frames].reverse().find((f) => { if (!inFrame(f, moving).length) return false; const b = frameBox(f, moving)!; return x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h; }); };
  const settleFrames = (moving: Map<string, Spot>) => {
    let any = false; for (const k of moving.keys()) { const n = by.get(k); if (n?.uid === undefined) continue; const id = idOf(n.uid)!, was = frames.find((f) => f.ids.includes(id)); if (was && !inFrame(was, moving).length) continue; const now = frameAt(n, moving); if (now === was) continue; if (was) was.ids = was.ids.filter((i) => i !== id); now?.ids.push(id); any = true; }
    if (any) keepFrames();
  };
  const organize = () => { unbend(g.wires); at.clear(); for (const [k, p] of layoutFramed(g, frames.map((f) => inFrame(f).map((n) => n.key)), gapOf(g))) at.set(k, p); if (mode === 'all') keep(ed, at, by); fit.current = true; bump((n) => n + 1); };
  const picked = g.wires.filter((w) => wires.has(w.key)), pickedKey = picked.map((w) => w.key).join();
  useEffect(() => { ed.marked = picked.map((w) => w.o); ed.redraw(); }, [pickedKey, d.version]);
  useEffect(() => () => { ed.marked = []; ed.redraw(); }, []);
  // The editor must not cover the two ends of the connection it is about.
  useEffect(() => { if (!picked.length || of) return; const v = live.current, l = picked.flatMap((w) => [w.from, w.to]).filter((k) => by.has(k)), right = Math.max(...l.map((k) => (at.get(k)!.x + NODE.w) * v.z + v.x)), over = right - (size.w - 356); if (over > 0) setView({ ...v, x: v.x - over }); }, [pickedKey]);

  useLayoutEffect(() => { const c = el.current!, o = new ResizeObserver(() => setSize({ w: c.clientWidth, h: c.clientHeight })); o.observe(c); return () => o.disconnect(); }, []);
  const frame = () => {
    const l = g.nodes.map((n) => { const p = at.get(n.key)!; return { x: p.x, y: p.y, w: NODE.w, h: nodeH(n) }; }); if (!l.length) return;
    for (const r of routes.values()) l.push(r.box); for (const f of frames) { const b = frameBox(f); if (b) l.push({ ...b, y: b.y - 32, h: b.h + 32 }); }
    const c = el.current!, w = c.clientWidth, edit = of ? c.querySelector<HTMLElement>('.gedit')?.offsetHeight ?? 0 : 0, h = c.clientHeight - 48 - (edit && edit + 12); if (w < 80 || h < 80) { fit.current = true; return; } auto.current = true; const x1 = Math.min(...l.map((r) => r.x)), y1 = Math.min(...l.map((r) => r.y)), x2 = Math.max(...l.map((r) => r.x + r.w)), y2 = Math.max(...l.map((r) => r.y + r.h));
    const z = Math.max(0.05, Math.min(1, (w - (of ? 32 : 64)) / (x2 - x1), (h - 64) / (y2 - y1)));
    setView({ z, x: (w - (x2 - x1) * z) / 2 - x1 * z, y: 48 + (h - (y2 - y1) * z) / 2 - y1 * z });
  };
  useLayoutEffect(() => { if (fit.current && g.nodes.length) { fit.current = false; frame(); } }, [g, moves]);
  useLayoutEffect(() => { if ((auto.current || fit.current) && g.nodes.length) { fit.current = false; frame(); } }, [size.w, size.h, of && pickedKey]);
  // Something picked in the map is brought into view if it is off the edge.
  useEffect(() => { const k = chosen.map(keyFor).find((x) => at.has(x) && by.has(x)); if (!k || drag.current || auto.current) return; const p = at.get(k)!, v = live.current, x = p.x * v.z + v.x, y = p.y * v.z + v.y; if (x < 0 || y < 0 || x + NODE.w * v.z > size.w || y + 60 * v.z > size.h) setView({ ...v, x: size.w / 2 - (p.x + NODE.w / 2) * v.z, y: size.h / 2 - (p.y + 40) * v.z }); }, [chosenKey]);

  // ---- editing
  const blank = (o: Partial<Output>): Output => ({ name: '', target: '', input: '', param: '', delay: '0', times: '-1', sep: all[0]?.o.sep ?? '\x1b', ...o });
  const reveal = (...u: number[]) => { setExtra((s) => new Set([...s, ...u])); setOff((s) => new Set([...s].filter((x) => !u.includes(x)))); };
  const connect = (from: { uid: number; output: string; again?: Wire }, to: GNode, input: string) => {
    let i = 0; const gin = to.gate?.inputs.find((x) => x.port === input); if (gin) input = 'SetValue';
    const src = d.objects.get(from.uid) as Entity | undefined; if (!src) return;
    d.edit(from.again ? 'Move connection' : 'Connect', (t) => {
      let target = to.target ?? '';
      if (gin) target = gin.name; else if (to.uid === from.uid) target = '!self';
      else if (to.uid !== undefined) { const e = t.get(to.uid) as Entity; target = nameOf(e); if (!target) { target = freeName(d, e); t.set(withKey(e, 'targetname', target)); } }
      const e = t.get(from.uid) as Entity;
      if (from.again) { i = from.again.i; t.set({ ...e, outputs: e.outputs.map((o, k) => (k === i ? { ...o, target, input, param: gin && !/^[01]$/.test(o.param) ? onOrOff(o.name) : o.param } : o)) }); } else { i = e.outputs.length; t.set({ ...e, outputs: [...e.outputs, blank({ name: from.output, target, input, param: gin || /^setstate[ab]$/i.test(input) ? onOrOff(from.output) : '' })] }); }
    });
    setPorts((l) => l.filter(([u, o]) => u !== from.uid || o !== from.output)); setWires(new Set([from.uid + '/' + i]));
  };
  const askInput = (from: { uid: number; output: string; again?: Wire }, to: GNode, x: number, y: number) => {
    const set = to.gate ?? (to.uid !== undefined ? gatesOf(d).main.get(to.uid) : undefined);
    if (set) { const l = set.inputs.map((p) => ({ name: `Input ${p.port}`, run: () => connect(from, { ...to, gate: set }, p.port) })); if (l.length === 1) l[0].run(); else setAsk({ x, y, title: 'Which input', list: l }); return; }
    const es = to.uid !== undefined ? [d.objects.get(to.uid) as Entity] : to.target ? d.named(to.target) : [], cls = es[0] && ed.lib.cls(classOf(es[0]));
    setAsk({ x, y, title: 'Which input', list: inputsOf(ed, es).map((n) => ({ name: short(n), note: cls?.inputs.find((i) => i.name === n)?.help || undefined, run: () => connect(from, to, n) })) });
  };
  const askOutput = (uid: number, x: number, y: number) => {
    const e = d.objects.get(uid) as Entity, cls = ed.lib.cls(classOf(e));
    setAsk({ x, y, title: 'Which output', list: outputsOf(ed, [e]).map((n) => ({ name: short(n), note: cls?.outputs.find((i) => i.name === n)?.help || undefined, run: () => setPorts((l) => [...l, [uid, n]]) })) });
  };
  const create = (cls: string, spot: Spot, near?: number, gate?: number): number => {
    let uid = 0;
    const v = ed.eyes, b = near !== undefined ? ed.bounds([near]) : null, place: Vec3 = b && Number.isFinite(b.min[0]) ? [(b.min[0] + b.max[0]) / 2 + 32, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] : add(v.eye, mul(v.forward, 128));
    d.edit('Add ' + cls, (t) => { let e = newEntity(defaultKeys(ed, cls, place.map(Math.round) as Vec3)); if (gate !== undefined) e = withKey(e, 'mode', String(gate)); uid = t.add(withKey(e, 'targetname', freeName(d, e, gateOf(e)?.toLowerCase()))).uid; if (!of) t.sel = new Set([uid]); });
    at.set(keyFor(uid), spot); reveal(uid); return uid;
  };
  const fresh = (cls: string) => newEntity(defaultKeys(ed, cls, [0, 0, 0]));
  /** A gate for games without logic_gate, such as Portal 2. It takes several entities, but is one thing here. */
  const createSet = (spot: Spot, kind: Kind): number => {
    const v = ed.eyes, at0 = add(v.eye, mul(v.forward, 128)).map(Math.round) as Vec3; let uid = 0;
    d.edit(`Add ${kind} gate`, (t) => {
      const main = newEntity(defaultKeys(ed, 'logic_branch_listener', at0)); uid = makeGate(d, t, kind, main, freeName(d, main, kind.toLowerCase()), fresh); if (!of) t.sel = new Set([uid]);
    });
    at.set(keyFor(uid), spot); reveal(uid); return uid;
  };
  /** Things that can go on the graph: entities already in the map, and new ones. */
  const askNode = (x: number, y: number, then?: (n: GNode) => void, near?: number) => {
    const spot = world(x, y), bare = (uid: number): GNode => ({ key: keyFor(uid), kind: 'entity', uid, title: '', sub: '', ins: [], outs: [], moreIn: [], moreOut: [] });
    const classes = [...(ed.lib.fgd?.classes.values() ?? [])].filter((c) => c.kind !== 'baseclass' && !isBrushClass(c)).map((c) => c.name).sort((a, b) => (FIRST.indexOf(a) + 1 || 99) - (FIRST.indexOf(b) + 1 || 99) || a.localeCompare(b));
    const { main: gateMain, owner } = gatesOf(d), here = d.entities().filter((e) => nameOf(e) && !owner.has(e.uid)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const gates = ed.lib.cls('logic_gate') ? GATES.map((n, k): Choice => ({ name: n, note: GATE_HELP[k], group: 'Logic gates', run: () => { const u = create('logic_gate', spot, near, k); then?.(bare(u)); } })) : ed.lib.cls('logic_branch_listener') ? GATES.map((n, k): Choice => ({ name: n, note: GATE_HELP[k], group: 'Logic gates', run: () => { const u = createSet(spot, n); then?.(bare(u)); } })) : [];
    setAsk({ x, y, title: 'Find or add an entity', list: [...gates, ...classes.slice(0, 12).map((c) => ({ name: c, group: 'New', run: () => { const u = create(c, spot, near); then?.(bare(u)); } })),
      ...here.map((e) => ({ name: nameOf(e), note: gateMain.has(e.uid) ? `${gateMain.get(e.uid)!.kind ?? 'Logic'} gate` : classOf(e), group: 'In this map', run: () => { const k = keyFor(e.uid); if (!at.has(k) || !by.has(k)) at.set(k, spot); reveal(e.uid); if (!of) d.select([e.uid]); then?.(bare(e.uid)); } })),
      ...classes.slice(12).map((c) => ({ name: c, group: 'New', run: () => { const u = create(c, spot, near); then?.(bare(u)); } }))] });
  };
  const cut = () => { if (!picked.length) return; d.edit(picked.length === 1 ? 'Remove connection' : `Remove ${picked.length} connections`, (t) => { for (const u of new Set(picked.map((w) => w.uid))) { const e = t.get(u) as Entity, gone = new Set(picked.filter((w) => w.uid === u).map((w) => w.i)); t.set({ ...e, outputs: e.outputs.filter((_, i) => !gone.has(i)) }); } }); setWires(new Set()); };
  /** Takes an output or input off a node, with every connection on it. */
  const removePort = (n: GNode, side: 'in' | 'out', port: string) => {
    const gin = side === 'in' && n.gate?.inputs.find((x) => x.port === port); if (gin && n.gate!.inputs.length > 1) { setWires(new Set()); d.edit('Remove input', (t) => dropInput(d, t, n.gate!, gin.uid)); return; }
    const same = (x: string) => x.toLowerCase() === port.toLowerCase(), gone = new Map<number, Set<number>>(), put = (u: number, i: number) => (gone.get(u) ?? gone.set(u, new Set()).get(u)!).add(i);
    if (side === 'out') (d.objects.get(n.uid!) as Entity).outputs.forEach((o, i) => { if (same(o.name)) put(n.uid!, i); }); else for (const w of g.wires) if (w.to === n.key && same(w.port)) put(w.uid, w.i);
    if (side === 'out') setPorts((l) => l.filter(([u, o]) => u !== n.uid || !same(o)));
    setWires(new Set()); if (gone.size) d.edit(side === 'out' ? 'Remove output' : 'Remove input', (t) => { for (const [u, at] of gone) { const e = t.get(u) as Entity; t.set({ ...e, outputs: e.outputs.filter((_, i) => !at.has(i)) }); } });
  };
  const grabbed = (of && mine.length ? mine : chosen).filter((u) => by.has(keyFor(u)));
  /** Deletes blocks from the map, and the connections that only went to them. */
  const erase = (uids: number[]) => {
    if (!uids.length) return; const gone = d.leaves(uids), cuts = new Map<number, Set<number>>();
    for (const l of all) if (!gone.has(l.from.uid) && l.to.length && l.to.every((e) => gone.has(e.uid))) (cuts.get(l.from.uid) ?? cuts.set(l.from.uid, new Set()).get(l.from.uid)!).add(l.i);
    setWires(new Set()); setMine([]);
    d.edit(uids.length === 1 ? `Delete ${label(d.objects.get(uids[0]) as Entity)}` : `Delete ${uids.length} entities`, (t) => { for (const u of gone) t.remove(u); for (const [u, i] of cuts) { const e = t.get(u) as Entity; t.set({ ...e, outputs: e.outputs.filter((_, k) => !i.has(k)) }); } });
  };
  /** Where a dragged block goes: on the dots, in line with another block while Shift is held, or anywhere with Alt. */
  const place = (key: string, moving: Map<string, Spot>, x: number, y: number, shift: boolean, alt: boolean): Spot => {
    if (alt) { setGuides(null); return { x: Math.round(x), y: Math.round(y) }; }
    const s = { x: onGrid(x), y: onGrid(y) }; if (!shift) { setGuides(null); return s; }
    const n = by.get(key)!, near = (v: number, l: number[]) => { let best: number | undefined; for (const q of l) if (Math.abs(q - v) < 48 && (best === undefined || Math.abs(q - v) < Math.abs(best - v))) best = q; return best; }, rest = g.nodes.filter((o) => !moving.has(o.key));
    // Level ports come first, since they make a wire straight.
    const level = g.wires.flatMap((w) => (w.from === key && !moving.has(w.to) ? [at.get(w.to)!.y + portY(by.get(w.to)!.ins, w.port) - portY(n.outs, w.o.name)] : w.to === key && !moving.has(w.from) ? [at.get(w.from)!.y + portY(by.get(w.from)!.outs, w.o.name) - portY(n.ins, w.port)] : []));
    const gx = near(x, rest.map((o) => at.get(o.key)!.x)), gy = near(y, level) ?? near(y, rest.flatMap((o) => { const t = at.get(o.key)!.y; return [t, t + nodeH(o) - nodeH(n)]; }));
    setGuides({ x: gx, y: gy }); return { x: gx ?? s.x, y: gy ?? s.y };
  };
  const copy = () => { clip = picked.map((w) => w.o); ed.say(clip.length === 1 ? 'Copied 1 connection.' : `Copied ${clip.length} connections.`); };
  const paste = (uids: number[]) => { if (clip.length && uids.length) d.edit('Paste connections', (t) => { for (const u of uids) { const e = t.get(u) as Entity; t.set({ ...e, outputs: [...e.outputs, ...clip.map((o) => ({ ...o }))] }); } }); };
  const unbend = (l: Wire[]) => { for (const w of l) bends.delete(wireId(d, w)); keepBends(ed, bends); bump((n) => n + 1); };
  const change = (name: string, f: (o: Output) => Output, key?: string) => d.edit(name, (t) => { for (const w of picked) { const e = t.get(w.uid) as Entity; t.set({ ...e, outputs: e.outputs.map((o, i) => (i === w.i ? f(o) : o)) }); } }, key && key + pickedKey);

  // ---- test run
  const run = (uid: number, output: string) => {
    const r = follow(d, { uid, output }), { owner } = gatesOf(d); r.hits = r.hits.filter((h) => !owner.has(h.from)); if (!r.hits.length) { ed.say(`Nothing is connected to ${short(output)}.`, true); return; }
    reveal(...new Set(r.hits.flatMap((h) => [h.from, ...(h.to.length === 1 ? h.to : [])]))); setWires(new Set()); setShow(choreograph(r.hits, r.stopped)); setClock(0); setPlaying(true);
  };
  useEffect(() => {
    if (!playing || !show) return;
    const w = el.current!.ownerDocument.defaultView!; let last = w.performance.now(), id = 0;
    const step = (now: number) => { const dt = Math.min(0.1, Math.max(0, now - last) / 1000); last = now; setClock((c) => { const n = Math.min(show.length, c + dt); if (n >= show.length) setPlaying(false); return n; }); id = w.requestAnimationFrame(step); };
    id = w.requestAnimationFrame(step); return () => w.cancelAnimationFrame(id);
  }, [playing, show]);
  useEffect(() => { setShow(null); setPlaying(false); }, [d.version]);
  const active = new Map<string, number>(), done = new Set<string>(), lit = new Set<string>();
  if (show) for (const b of show.beats) { const wire = g.wires.find((w) => w.key === b.key); if (!wire) continue; if (clock >= b.a) done.add(b.key); if (clock >= b.a && clock <= b.b) active.set(b.key, (clock - b.a) / Math.max(0.01, b.b - b.a)); if (clock >= b.a && clock < b.a + 0.3) lit.add(wire.from); if (clock >= b.b && clock < b.b + 0.5) lit.add(wire.to); }

  // ---- pointer
  const world = (x: number, y: number): Spot => { const r = el.current!.getBoundingClientRect(), v = live.current; return { x: (x - r.left - v.x) / v.z, y: (y - r.top - v.y) / v.z }; };
  const under = (x: number, y: number) => { const t = el.current!.ownerDocument.elementFromPoint(x, y); const n = t?.closest<HTMLElement>('[data-node]'); return { node: n ? by.get(n.dataset.node!) : undefined, input: t?.closest<HTMLElement>('[data-in]')?.dataset.in, inside: !!t && el.current!.contains(t) }; };
  const drop = (w: Draft, x: number, y: number) => {
    setDraft(null); const u = under(x, y), from = { uid: w.uid, output: w.output, again: w.again };
    if (u.node) { if (w.again && u.node.key === w.again.to && u.input !== undefined && u.input.toLowerCase() === w.again.port.toLowerCase()) return; if (u.input) connect(from, u.node, u.input); else askInput(from, u.node, x, y); } else if (u.inside) askNode(x, y, (n) => askInput(from, n, x, y), w.uid);
  };
  const down = (e: RPointer<HTMLDivElement>) => {
    // Menus are children here but float above, so their clicks arrive too.
    const t = e.target as HTMLElement; if (!el.current!.contains(t) || t.closest('.gbar, .gedit, .gplay')) return;
    if (draft?.sticky && e.button === 0) { e.preventDefault(); drop(draft, e.clientX, e.clientY); return; }
    if (draft) { setDraft(null); return; } if (t.closest('.gfname input')) return;
    el.current!.focus({ preventScroll: true });
    const node = t.closest<HTMLElement>('[data-node]'), n = node ? by.get(node.dataset.node!) : undefined, wire = t.closest<SVGElement>('[data-wire]')?.dataset.wire, grab = () => el.current!.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2) { e.preventDefault(); drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, x: view.x, y: view.y, moved: false }; grab(); return; }
    if (e.button !== 0) return;
    const grip = t.closest<SVGElement>('[data-grip]')?.dataset.grip, held = grip && g.wires.find((w) => w.key === grip);
    if (held && !e.ctrlKey) { const a = at.get(held.from)!, r = routes.get(held.key)!; drag.current = { kind: 'bend', id: wireId(d, held), key: held.key, sx: e.clientX, sy: e.clientY, from: { x: a.x + NODE.w, y: a.y + portY(by.get(held.from)!.outs, held.o.name) }, start: r.grip ?? r.at(0.5), moved: false }; grab(); return; }
    if (wire) { const s = new Set(e.ctrlKey ? wires : []); if (e.ctrlKey && s.has(wire)) s.delete(wire); else s.add(wire); setWires(s); return; }
    if (n) {
      const more = t.closest<HTMLElement>('[data-more]')?.dataset.more;
      if (more) { reveal(...(more === 'in' ? n.moreIn : n.moreOut)); return; }
      if (t.closest('[data-add]')) { e.preventDefault(); askOutput(n.uid!, e.clientX, e.clientY + 12); return; }
      if (t.closest('[data-grow]')) { e.preventDefault(); if (!t.closest('button')!.disabled) d.edit('Add input', (x) => addInput(d, x, n.gate!, fresh)); return; }
      const rm = t.closest<HTMLElement>('[data-rm]')?.dataset.rm as 'in' | 'out' | undefined; if (rm) { e.preventDefault(); if (t.closest('button')!.disabled) return; const p = t.closest<HTMLElement>('[data-in], [data-out]')!.dataset; removePort(n, rm, (rm === 'in' ? p.in : p.out)!); return; }
      const out = t.closest<HTMLElement>('[data-out]')?.dataset.out, input = t.closest<HTMLElement>('[data-in]')?.dataset.in, p = world(e.clientX, e.clientY);
      const here = input === undefined ? [] : g.wires.filter((w) => w.to === n.key && w.port.toLowerCase() === input.toLowerCase()), again = here.length === 1 ? here[0] : here.find((w) => wires.has(w.key));
      if (out !== undefined && n.uid !== undefined) { drag.current = { kind: 'wire' }; setDraft({ uid: n.uid, output: out, ...p, sticky: false, moved: false, sx: e.clientX, sy: e.clientY }); grab(); return; }
      if (again && t.closest('em')) { drag.current = { kind: 'wire' }; setDraft({ uid: again.uid, output: again.o.name, again, ...p, sticky: false, moved: false, sx: e.clientX, sy: e.clientY }); grab(); return; }
      setWires(new Set());
      let sel = chosen;
      if (of) { sel = n.uid !== undefined ? [n.uid] : []; setMine(sel); } else if (n.uid !== undefined) { if (e.ctrlKey) { sel = sel.includes(n.uid) ? sel.filter((u) => u !== n.uid) : [...sel, n.uid]; d.select(sel); } else if (!sel.includes(n.uid)) { sel = [n.uid]; d.select(sel); } }
      const keys = n.uid !== undefined ? sel.map(keyFor).filter((k) => by.has(k)) : [n.key];
      drag.current = { kind: 'move', key: n.key, sx: e.clientX, sy: e.clientY, at: new Map(keys.map((k) => [k, { ...at.get(k)! }])), moved: false }; grab(); return;
    }
    setWires(new Set()); setMine([]);
    const fr = t.closest<HTMLElement>('[data-frame]'), f0 = fr && frames[Number(fr.dataset.frame)], fl = f0 ? inFrame(f0) : [];
    if (f0 && fl.length) { drag.current = { kind: 'move', key: fl[0].key, sx: e.clientX, sy: e.clientY, at: new Map(fl.map((n) => [n.key, { ...at.get(n.key)! }])), moved: false, frame: f0 }; grab(); return; }
    if (e.shiftKey && !of) { const p = world(e.clientX, e.clientY); drag.current = { kind: 'box', x: p.x, y: p.y, x2: p.x, y2: p.y }; setBox({ ...drag.current }); } else drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, x: view.x, y: view.y, moved: false };
    grab();
  };
  const move = (e: RPointer<HTMLDivElement>) => {
    const g0 = drag.current, dx = g0 && 'sx' in g0 ? e.clientX - g0.sx : 0, dy = g0 && 'sy' in g0 ? e.clientY - g0.sy : 0;
    if (draft) { const p = world(e.clientX, e.clientY); setDraft({ ...draft, ...p, moved: draft.moved || Math.hypot(e.clientX - draft.sx, e.clientY - draft.sy) > SLOP }); return; }
    if (!g0) return;
    if (g0.kind === 'pan') { if (g0.moved || Math.hypot(dx, dy) > SLOP) { g0.moved = true; auto.current = false; setView({ ...view, x: g0.x + dx, y: g0.y + dy }); } }
    else if (g0.kind === 'move') { if (g0.moved || Math.hypot(dx, dy) > SLOP) { g0.moved = true; const o = g0.at.get(g0.key) ?? [...g0.at.values()][0], s = place(g0.key, g0.at, o.x + dx / view.z, o.y + dy / view.z, e.shiftKey, e.altKey); for (const [k, p] of g0.at) at.set(k, { x: p.x + s.x - o.x, y: p.y + s.y - o.y }); if (!g0.frame) { const n = by.get(g0.key); setInto((n?.uid !== undefined && frameAt(n, g0.at)) || null); } bump((n) => n + 1); } }
    else if (g0.kind === 'bend') { if (g0.moved || Math.hypot(dx, dy) > SLOP) { g0.moved = true; const f = (v: number) => (e.altKey ? Math.round(v) : Math.round(v / 12) * 12); bends.set(g0.id, { x: f(g0.start.x + dx / view.z) - g0.from.x, y: f(g0.start.y + dy / view.z) - g0.from.y }); bump((n) => n + 1); } }
    else if (g0.kind === 'box') { const p = world(e.clientX, e.clientY); g0.x2 = p.x; g0.y2 = p.y; setBox({ ...g0 }); }
  };
  const up = (e: RPointer<HTMLDivElement>) => {
    const g0 = drag.current; drag.current = null; setGuides(null); setInto(null); if (!g0) return;
    if (g0.kind === 'wire' && draft) { if (draft.moved) drop(draft, e.clientX, e.clientY); else setDraft({ ...draft, sticky: true }); return; }
    if (g0.kind === 'bend') { if (g0.moved) { auto.current = false; keepBends(ed, bends); return; } const l = tapped.current, now = performance.now(); if (l.id === g0.id && now - l.t < 400) { tapped.current = { id: '', t: 0 }; setWires(new Set()); unbend(g.wires.filter((w) => w.key === g0.key)); } else { tapped.current = { id: g0.id, t: now }; setWires(new Set([g0.key])); } return; }
    if (g0.kind === 'move' && g0.frame && !g0.moved) { if (!of) d.select(inFrame(g0.frame).map((n) => n.uid!)); return; }
    if (g0.kind === 'move' && g0.moved) { if (!g0.frame) settleFrames(g0.at); if (mode === 'all') keep(ed, at, by); return; }
    if (g0.kind === 'move' && !e.ctrlKey) { const k = [...g0.at.keys()], n = under(e.clientX, e.clientY).node; if (k.length > 1 && n?.uid !== undefined) d.select([n.uid]); }
    if (g0.kind === 'box') { const [x1, x2] = [Math.min(g0.x, g0.x2), Math.max(g0.x, g0.x2)], [y1, y2] = [Math.min(g0.y, g0.y2), Math.max(g0.y, g0.y2)]; setBox(null); d.select(g.nodes.filter((n) => { const p = at.get(n.key)!; return n.uid !== undefined && p.x < x2 && p.x + NODE.w > x1 && p.y < y2 && p.y + nodeH(n) > y1; }).map((n) => n.uid!)); }
    if (g0.kind === 'pan' && !g0.moved && e.button === 2) { const fr = el.current!.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-frame]')?.dataset.frame; if (fr) { setFspot({ x: e.clientX, y: e.clientY, f: frames[Number(fr)] }); return; } const n = under(e.clientX, e.clientY).node; if (n?.uid !== undefined) { if (!of && !chosen.includes(n.uid)) d.select([n.uid]); const q = el.current!.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-in], [data-out]')?.dataset, side = q?.out !== undefined ? 'out' : 'in', name = q?.out ?? q?.in; setSpot({ x: e.clientX, y: e.clientY, uid: n.uid, port: name === undefined ? undefined : { n, side, name } }); } else if (!n) askNode(e.clientX, e.clientY); }
  };
  // React cannot stop a wheel event from scrolling, so this one is attached by hand.
  useEffect(() => { const c = el.current!, f = (e: WheelEvent) => { if ((e.target as HTMLElement).closest('.gedit')) return; e.preventDefault(); const r = c.getBoundingClientRect(), v = live.current, z = Math.max(0.05, Math.min(2, v.z * Math.exp(-e.deltaY * 0.0014))), x = e.clientX - r.left, y = e.clientY - r.top; auto.current = false; setView({ z, x: x - (x - v.x) * z / v.z, y: y - (y - v.y) * z / v.z }); }; c.addEventListener('wheel', f, { passive: false }); return () => c.removeEventListener('wheel', f); }, []);
  const keys = (e: RKey) => {
    if (!el.current!.contains(e.target as Node) || (e.target as HTMLElement).matches('input, select')) return;
    if (e.key === 'Escape') { if (draft) setDraft(null); else if (show) setShow(null); else if (wires.size) setWires(new Set()); else return; } else if (e.key === 'Delete' && picked.length) cut(); else if (e.key === 'Delete' && grabbed.length) erase(grabbed); else if (e.ctrlKey && e.code === 'KeyC' && picked.length) copy(); else if (e.ctrlKey && e.code === 'KeyV' && clip.length && grabbed.length) paste(grabbed); else if (!e.ctrlKey && (e.key === 'f' || e.key === 'F')) frame(); else if (e.ctrlKey && e.code === 'KeyJ' && grabbed.length) frameThese(grabbed); else return;
    e.preventDefault(); e.stopPropagation();
  };

  // ---- drawing
  const seen = (x: number, y: number, w: number, h: number) => (x + w) * view.z + view.x > -40 && x * view.z + view.x < size.w + 40 && (y + h) * view.z + view.y > -40 && y * view.z + view.y < size.h + 40;
  const sel = new Set(chosen), one = chosen.length === 1 ? (d.objects.get(chosen[0]) as Entity) : null, tests = one ? [...new Map(one.outputs.map((o) => [o.name.toLowerCase(), o.name])).values()] : [];
  const lines = picked.map((w) => ({ key: w.key, o: w.o, from: d.objects.get(w.uid) as Entity, at: [{ uid: w.uid, i: w.i }] }));
  // Kept between zooms and drags of the view, which leave the wires themselves alone.
  const again = draft?.again?.key, far = view.z < 0.35, drawn = useMemo(() => g.wires.map((w) => { const c = routes.get(w.key)!; if (again === w.key) return null;
          const p = c.d, m = c.label ?? c.at(0.5), t = active.get(w.key), dot = t !== undefined && c.at(t), text = [by.get(w.to)?.gate && /^setvalue$/i.test(w.o.input) ? (w.o.param === '1' ? 'True' : w.o.param === '0' ? 'False' : w.o.param) : w.o.param.length > 18 ? w.o.param.slice(0, 17) + '…' : w.o.param, Number(w.o.delay) ? `${Number(w.o.delay)} s` : ''].filter(Boolean).join(', ');
          return <g key={w.key} data-wire={w.key} className={`gwire ${miss(w.o) || !w.o.input ? 'bad' : ''} ${done.has(w.key) ? 'done' : ''}`} data-picked={wires.has(w.key) || undefined} data-near={sel.has(w.uid) || undefined}><path className="ghit" d={p} /><path d={p} />{text && !far && <text x={m.x} y={m.y - 5}>{text}</text>}{dot && <circle cx={dot.x} cy={dot.y} r={6} />}</g>; }), [routes, wires, miss, chosenKey, show, show ? clock : 0, again, far]);
  let dots = GRID * view.z; while (dots < 14) dots *= 2;
  const gateSpot = spot && gatesOf(d).main.get(spot.uid);
  return <div className={of ? 'graph small' : 'graph'} ref={el} tabIndex={-1} data-wiring={!!draft || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setDraft(null); setBox(null); setGuides(null); }} onContextMenu={(e) => e.preventDefault()} onKeyDown={keys}
    onDoubleClick={(e) => { const fr = (e.target as HTMLElement).closest<HTMLElement>('[data-frame]')?.dataset.frame ?? el.current!.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-frame]')?.dataset.frame; if (fr) { setNaming(frames[Number(fr)]); return; } const n = under(e.clientX, e.clientY).node; if (n?.uid !== undefined && !(e.target as HTMLElement).closest('button, [data-in], [data-out]')) ed.goTo([n.uid]); }} style={{ backgroundPosition: `${view.x - dots / 2}px ${view.y - dots / 2}px`, backgroundSize: `${dots}px ${dots}px` }}>
    <div className="gworld" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
      {frames.map((f, i) => { const g0 = drag.current, b = frameBox(f, g0?.kind === 'move' && g0.moved && !g0.frame ? g0.at : undefined), big = Math.min(6, Math.max(1, 0.85 / view.z)); return b && seen(b.x, b.y - 60, b.w, b.h + 60) && <div key={i} className="gframe" data-tone={f.tone} data-into={into === f || undefined} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
        <div className="gfname" data-frame={i} style={{ fontSize: 14 * big, maxWidth: b.w }} title={naming === f ? undefined : `${f.name}\nDrag to move everything in it. Double-click to rename it.`}>{naming === f ? <input autoFocus spellCheck={false} aria-label="Frame name" defaultValue={f.name} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } e.stopPropagation(); }} onBlur={(e) => { f.name = e.currentTarget.value.trim() || f.name; setNaming(null); keepFrames(); }} /> : <span>{f.name}</span>}</div></div>; })}
      <svg className="gwires" aria-hidden>
        {g.members.map(([a, b]) => { const p = at.get(a)!, q = at.get(b)!; return <path key={a + b} className="gmember" d={straight({ x: p.x + NODE.w, y: p.y + 23 }, { x: q.x, y: q.y + 23 }).d} />; })}
        {drawn}
        {!far && g.wires.map((w) => { const c = routes.get(w.key)!, q = c.grip ?? c.at(0.5); return again === w.key ? null : <g key={w.key} className="ggrip" data-grip={w.key} data-picked={wires.has(w.key) || undefined}><title>Drag to move this wire. Double-click to put it back.</title><circle className="gpad" cx={q.x} cy={q.y} r={10} /><circle cx={q.x} cy={q.y} r={4} /></g>; })}
        {guides?.x !== undefined && <path className="gguide" d={`M${guides.x} -99999V99999`} />}{guides?.y !== undefined && <path className="gguide" d={`M-99999 ${guides.y}H99999`} />}
        {draft && (() => { const n = by.get(keyFor(draft.uid)), p = n && at.get(n.key); return p ? <path className="gdraft" d={straight({ x: p.x + NODE.w, y: p.y + portY(n!.outs, draft.output) }, draft).d} /> : null; })()}
      </svg>
      {g.nodes.map((n) => { const p = at.get(n.key)!; return seen(p.x, p.y, NODE.w, nodeH(n)) && <NodeBox key={n.key} ed={ed} n={n} x={p.x} y={p.y} e={n.uid !== undefined ? (d.objects.get(n.uid) as Entity) : undefined} picked={n.uid !== undefined && (of && mine.length ? mine.includes(n.uid) : sel.has(n.uid))} lit={lit.has(n.key)} />; })}
      {box && <div className="gbox" style={{ left: Math.min(box.x, box.x2), top: Math.min(box.y, box.y2), width: Math.abs(box.x2 - box.x), height: Math.abs(box.y2 - box.y) }} />}
    </div>
    <div className="gbar">{!of && <Segment label="What to show" value={mode} options={[...(root.length ? [['own', root.length > 1 ? `${root.length} entities` : label(d.objects.get(root[0]) as Entity)] as [Mode, string]] : []), ['sel', 'Selected'], ['all', 'Whole map']]} onChange={(m) => { if (m === 'own') { openOwn(); return; } setMode(m); setOff(new Set()); setExtra(new Set()); fit.current = true; if (m === 'sel' && chosen.length) { spots.current.sel = new Map(); setSeed(neighbors(all, chosen)); } }} />}
      <Button icon={Plus} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); askNode(r.left, r.bottom + 4); }}>Add</Button>
      <MenuButton className="btn" title={one ? 'Fire an output and watch where the signal goes.' : 'Select an entity to test one of its outputs.'} disabled={!tests.length} open={menu} setOpen={setMenu} items={tests.map((o) => ({ name: by.has(keyFor(one!.uid)) ? say(by.get(keyFor(one!.uid))!, o) : short(o), run: () => run(one!.uid, o) }))}><Play size={16} aria-hidden />Test</MenuButton>
      <MenuButton className="btn" title="Put a named box around blocks. Drag a block in or out to change what is in it." disabled={!g.nodes.length} open={fmenu} setOpen={setFmenu} items={[{ name: 'Frame selected', keys: 'Ctrl+J', off: !grabbed.length, run: () => frameThese(grabbed) }, { name: 'Frame every linked group', run: frameAll }, null, { name: 'Remove all frames', danger: true, off: !frames.length, run: () => { const old = [...frames]; frames.length = 0; keepFrames(); ed.say(old.length === 1 ? 'Removed 1 frame.' : `Removed ${old.length} frames.`); } }]}><FrameIcon size={16} aria-hidden />Frame</MenuButton>
      <span className="grow" /><Button icon={WandSparkles} title="Arrange every block left to right, in the order signals travel. When you drag one yourself, hold Shift to line it up with the others or Alt to move it freely." disabled={!g.nodes.length} onClick={organize}>Organize</Button><IconButton icon={Maximize} label="Show everything (F)" disabled={!g.nodes.length} onClick={() => frame()} />{of && <IconButton icon={ExternalLink} label="Open in its own window" onClick={() => ed.showGraph(true, of)} />}</div>
    {!g.nodes.length && <p className="none gnone">{mode === 'sel' ? 'Select an entity in the map.' : mode === 'own' ? 'Nothing here.' : 'No connections yet.'}</p>}
    {lines.length > 0 && !show && <aside className="gedit" aria-label="Connection"><header><h3 title={lines.length === 1 ? label(lines[0].from) : undefined}>{lines.length === 1 ? label(lines[0].from) : `${lines.length} connections`}</h3><IconButton icon={Trash2} label="Remove" className="danger" onClick={cut} /><IconButton icon={X} label="Close" className="plain" onClick={() => setWires(new Set())} /></header><Edit ed={ed} lines={lines} change={change} missing={miss} /></aside>}
    {show && <div className="gplay"><IconButton icon={playing ? Pause : Play} label={playing ? 'Pause' : 'Play'} onClick={() => { if (!playing && clock >= show.length) setClock(0); setPlaying(!playing); }} />
      <input type="range" aria-label="Time" min={0} max={show.length} step={0.01} value={clock} onChange={(e) => { setPlaying(false); setClock(Number(e.target.value)); }} /><output title="Time in the game">{`${gameTime(show, clock).toFixed(2)} s`}</output>
      <span className={show.note ? 'bad' : ''} title="Mallet follows logic entities. Doors, triggers and other things the running game decides end the trail.">{show.note ?? `${show.beats.length} ${show.beats.length === 1 ? 'connection' : 'connections'}`}</span><IconButton icon={X} label="Close" className="plain" onClick={() => setShow(null)} /></div>}
    {spot && el.current && <ContextMenu key={spot.x + ',' + spot.y} x={spot.x} y={spot.y} home={el.current.ownerDocument.body} close={() => setSpot(null)} items={[...(spot.port ? [{ name: `Remove ${spot.port.n.gate && spot.port.side === 'in' ? `input ${spot.port.name}` : say(spot.port.n, spot.port.name) || 'input'}`, off: (spot.port.side === 'in' && spot.port.n.gate?.inputs.length === 1) || spot.port.n.idle?.has((spot.port.side === 'in' ? '<' : '>') + spot.port.name.toLowerCase()), run: () => removePort(spot.port!.n, spot.port!.side, spot.port!.name) }, null] : []), ...(gateSpot ? [...kindsFor(d, gateSpot).map((k) => ({ name: `${k} gate`, on: k === gateSpot.kind, run: () => { if (k !== gateSpot.kind) d.edit(`Change to ${k} gate`, (t) => setKind(d, t, gateSpot, k, fresh)); } })), null] : []), { name: 'Go to in map', run: () => ed.goTo([spot.uid]) }, { name: 'Frame', keys: 'Ctrl+J', run: () => frameThese(!of && chosen.includes(spot.uid) ? grabbed : [spot.uid]) }, ...(frames.some((f) => f.ids.includes(idOf(spot.uid)!)) ? [{ name: 'Take out of frame', run: () => { leaveFrames(new Set((!of && chosen.includes(spot.uid) ? grabbed : [spot.uid]).map((u) => idOf(u)!))); keepFrames(); } }] : []), { name: 'Take off the graph', run: () => { const u = chosen.includes(spot.uid) ? chosen : [spot.uid]; setOff((s) => new Set([...s, ...u])); setExtra((s) => new Set([...s].filter((x) => !u.includes(x)))); } }, ...(clip.length ? [{ name: 'Paste connections', keys: 'Ctrl+V', run: () => paste([spot.uid]) }] : []), null, { name: 'Delete', keys: 'Delete', danger: true, run: () => erase(!of && chosen.includes(spot.uid) ? grabbed : [spot.uid]) }]} />}
    {fspot && el.current && <ContextMenu key={'f' + fspot.x + ',' + fspot.y} x={fspot.x} y={fspot.y} home={el.current.ownerDocument.body} close={() => setFspot(null)} items={[{ name: 'Rename', run: () => setNaming(fspot.f) }, null, ...TONES.map((t) => ({ name: t, on: fspot.f.tone === t, run: () => { fspot.f.tone = t; keepFrames(); } })), null, { name: 'Remove frame', danger: true, run: () => { frames.splice(frames.indexOf(fspot.f), 1); keepFrames(); } }]} />}
    {ask && el.current && <Chooser key={ask.title + ask.x + ask.y} ask={ask} home={el.current.ownerDocument} close={() => setAsk(null)} />}
  </div>;
}

// Where nodes were dragged to is kept with Mallet's settings, so the map file stays plain.
type Places = Record<string, Record<string, [number, number]>>;
const saved = (ed: Editor) => (ed.path ? (ed.settings.graphs as Places | undefined)?.[ed.path.toLowerCase()] : undefined);
type Bends = Record<string, Record<string, [number, number]>>;
function keepBends(ed: Editor, m: Map<string, Spot>) {
  if (!ed.path) return; const k = ed.path.toLowerCase(), old = (ed.settings.wires as Bends | undefined) ?? {};
  ed.settings.wires = Object.fromEntries([[k, Object.fromEntries([...m].map(([w, p]) => [w, [p.x, p.y]]))], ...Object.entries(old).filter(([x]) => x !== k)].slice(0, 20)); ed.saveSettings();
}
function keep(ed: Editor, at: Map<string, Spot>, by: Map<string, GNode>) {
  if (!ed.path) return;
  const me: Record<string, [number, number]> = {}, k = ed.path.toLowerCase(), old = (ed.settings.graphs as Places | undefined) ?? {};
  for (const n of by.values()) { const e = n.uid !== undefined ? (ed.doc.objects.get(n.uid) as Entity) : null, p = at.get(n.key); if (e?.id && p) me[e.id] = [p.x, p.y]; }
  ed.settings.graphs = Object.fromEntries([[k, me], ...Object.entries(old).filter(([x]) => x !== k)].slice(0, 20)); ed.saveSettings();
}
