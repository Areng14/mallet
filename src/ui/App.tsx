import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, AlignVerticalJustifyCenter, ArrowDownToLine, ArrowUpFromLine, Box, ChevronDown, Magnet, MountainSnow, Paintbrush, Play, Search, SquarePlus, Maximize2, RotateCw, FlipHorizontal2, FlipVertical2, BringToFront, SendToBack, Crosshair, Layers2, Waves, X } from 'lucide-react';
import type { Recovery } from '../api';
import { SHAPES } from '../core/shapes';
import { boxSize } from '../core/math';
import { classOf, keyOf } from '../core/model';
import { type Limit, part } from '../core/limits';
import { Rail } from './rail';
import { EffectBrowser } from './particles';
import { SoundBrowser } from './sounds';
import { PAGES, type Editor, type Layout, type Shade, SHADES, type Sheet } from '../view/editor';
import { Aim } from './aim';
import { SavePrefab } from './prefabs';
import { CARRIED, Tray } from './tray';
import type { FaceTool, Mode, TerrainMode } from '../view/tools';
import { angleOf, sizeOf } from '../view/overlaytool';
import { VIEW_NAMES, type ViewKind } from '../view/viewport';
import { isBrushClass } from '../core/fgd';
import { type Cmd, comboOf, commands, type DialogState, lineUp, stepGrid, toolKey, toolKeys, type Ui } from './commands';
import { hintFor, Look } from './look';
import { Button, Combo, ContextMenu, Field, IconButton, MenuButton, Num, Segment, Select, Star, Toggle } from './kit';
import { History, Outline, Problems, Properties } from './panels';
import { Connections } from './links';
import { docKey, Graph } from './graph';
import { subject } from './icon';
import logo from './mallet.svg';
import { Materials, Models, Thumb } from './browsers';
import { ClaudeSign, ClaudeWindows } from '../mcp/ui';
import { claudeFor } from '../mcp/host';
import { FilePane, Files, MakeProject, NewFile, newItems, openAny, type ScriptFor } from './project';
import { type Kind, MakeFile } from './newfile';
import { MakeMaterial } from './material';
import { MakeModel } from './model';
import { Tabs, tabsOf } from './tabs';
import { Settings } from './settings';
import { EditToolbar, partsOf } from './toolbar';
import { isNote } from '../view/notes';
import { HotspotEditor } from './hotspots';
import { Publish } from './publish';
import { UpdateButton } from './updates';
import { Bevel, MakeProp, Mirror, Reference, Tiles, Vary } from './craft';
import { Compile, Duplicate, Games, GoTo, Hollow, Keys, Limits, Palette, Recover, Replace, Transform, Unsaved, Versions } from './dialogs';

export function App({ ed }: { ed: Editor }) {
  useSyncExternalStore(ed.subscribe, () => ed.tick);
  const [dlg, setDlg] = useState<DialogState | null>(null), [menu, setMenu] = useState<string | null>(null), [ready, setReady] = useState(false);
  const ui: Ui = useMemo(() => ({
    open: (d) => { ed.hover = ed.hover; setDlg(d); },
    guard: (then) => {
      const left = new Set<Sheet>(), next = () => {
        const s = ed.sheets.find((x) => x.doc.dirty && !left.has(x));
        if (s) void ed.go(s).then(() => setDlg({ id: 'unsaved', arg: (saved: boolean) => { if (!saved) left.add(s); next(); } }));
        else void Promise.all([ed.project.flush(), ...[...left].map((x) => window.api.dropRecovery(x.recoverId).catch(() => {}))]).then(then);
      };
      next();
    },
    close: (s) => { if (s.doc.dirty) void ed.go(s).then(() => setDlg({ id: 'unsaved', arg: () => void ed.close(s) })); else void ed.close(s); },
  }), []);
  const keyRef = useRef<(e: KeyboardEvent, apart?: boolean) => void>(() => {});
  const cmds = commands(ed, ui), live = useRef({ cmds, dlg }); live.current = { cmds, dlg };

  useEffect(() => {
    void ed.start().then(async () => {
      setReady(true); for (const f of await window.api.startFiles()) await openAny(ed, f, ui);
      const r = await window.api.recoveries();
      // Maps with unsaved work come back through the recovery list instead.
      if (ed.settings.game && ed.prefs.start === 'tabs' && !ed.path && !ed.doc.objects.size) for (const f of [...ed.settings.tabs ?? []]) if (!r.some((x) => x.path?.toLowerCase() === f.toLowerCase())) await ed.open(f);
      if (!ed.settings.game) setDlg({ id: 'games', arg: true }); else if (r.length) setDlg({ id: 'recover', arg: r });
      // A map the user opened Mallet with comes before the last one.
      else if (ed.prefs.start === 'last' && ed.settings.recent[0] && !ed.path && !ed.doc.objects.size) await ed.open(ed.settings.recent[0]);
    });
    const a = window.api.onClose(() => ui.guard(() => window.api.closeNow())), b = window.api.onOpenFile((p) => void openAny(ed, p, ui));
    const inst = (e: Event) => { const u = (e as CustomEvent<number>).detail; void ed.openInstance(u); };
    window.addEventListener('open-instance', inst);
    const drop = (e: DragEvent) => e.preventDefault();
    const put = (e: DragEvent) => { if (e.defaultPrevented) return; e.preventDefault(); const l = [...e.dataTransfer?.files ?? []]; if (l.length === 1 && /\.(vmf|bsp|vmt|vtf|mdl|glb|fbx|obj|smd|pcf|vpk|qci?|wav|mp3|ogg|flac|m4a|txt|res|cfg|vdf|fgd|rad)$/i.test(l[0].name)) void openAny(ed, window.api.pathOf(l[0]), ui); else if (l.length && !ed.project.info && l.every((f) => /\.nut$/i.test(f.name))) void (async () => { for (const f of l) await ed.project.openScript(window.api.pathOf(f)); })(); else if (l.length) void ed.project.add(l); };
    window.addEventListener('dragover', drop); window.addEventListener('drop', put);
    const c = window.api.onPaneClosed((n) => (n === 'graph' ? ed.showGraph(false) : ed.showProps(false)));
    const key = (e: KeyboardEvent, apart = false) => {
      if (live.current.dlg || e.isComposing) return;
      const t = e.target as HTMLElement, typing = t.matches?.('input:not([type=checkbox]):not([type=color]), textarea, select');
      const k = comboOf(e);
      if (typing && !/^(Ctrl\+(S|O|N|K|F4|Shift\+S|(Shift\+)?Tab)|F\d+|Alt\+Enter)$/.test(k)) return;
      const front = ed.away && !apart;
      if (t.closest?.('[role=menu]')) return;
      if (k === 'Ctrl+Tab' || k === 'Ctrl+Shift+Tab') { e.preventDefault(); const l = tabsOf(ed, ui), i = l.findIndex((x) => x.front); l[(i + (e.shiftKey ? l.length - 1 : 1)) % l.length].show(); return; }
      if (typing && !front) t.blur();
      if (apart && ed.faces.on && e.key === 'Escape') { ed.faces.stop(); return; }
      if (apart && ed.picking && e.key === 'Escape') { ed.picking = ed.aim = null; ed.redraw(); ed.notify(); return; }
      if (!typing && !apart && !front && ed.keyDown(e)) { e.preventDefault(); return; }
      if (ed.busy) return;
      if (!front) {
      if (toolKey(ed, k)) { e.preventDefault(); return; }
      if (Object.values(ed.prefs.keys).includes(k)) { /* The user's own, below. */ } else {
      if (k === 'Alt+A' || k === 'Alt+S') { stepGrid(ed, k === 'Alt+S'); return; }
      if (k === '[' || k === ']') { stepGrid(ed, k === ']'); return; }
      if (k === 'Shift+W') { ed.set('snap', !ed.prefs.snap); return; }
      if (k === 'Ctrl+Shift+Z') { ed.doc.redo(); return; }
      } }
      const c = Object.values(live.current.cmds).flat().find((x): x is Cmd => x?.keys === k || !!x?.also?.includes(k));
      if (c) { e.preventDefault(); if (!c.off) c.run(); }
    };
    keyRef.current = key; window.addEventListener('keydown', key as (e: KeyboardEvent) => void);
    return () => { a(); b(); c(); window.removeEventListener('keydown', key as (e: KeyboardEvent) => void); window.removeEventListener('open-instance', inst); window.removeEventListener('dragover', drop); window.removeEventListener('drop', put); };
  }, []);

  const [sysDark, setSys] = useState(matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'), f = () => setSys(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const dark = ed.prefs.theme === 'dark' || (ed.prefs.theme === 'system' && sysDark);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; window.api.setTheme(dark); ed.redraw(); }, [dark]);
  // The window's own buttons keep their size, so the room left for them does too.
  useEffect(() => { document.documentElement.style.setProperty('--zoom', String(ed.prefs.zoom)); }, [ed.prefs.zoom]);

  const picked = ed.doc.selection.size > 0;
  useEffect(() => { if (picked) ed.mapProps = false; }, [picked]);
  const file = ed.away, showProps = ready && ed.propsShown && !file && !dlg && !claudeFor(ed).up, face = ed.tool.id === 'face';
  useEffect(() => { window.api.showPane('props', showProps, false); }, [showProps]);
  // The graph window is made the first time it is wanted, and only drawn while it is open.
  const showGraph = ready && ed.graph && !dlg && !claudeFor(ed).up, hadGraph = useRef(false); hadGraph.current ||= showGraph;
  useEffect(() => { window.api.showPane('graph', showGraph, showGraph); }, [showGraph]);
  // The texture tool cannot be used without its panel.
  useEffect(() => { if (face) ed.set('props', true); }, [face]);
  const flat = (id: string) => Object.values(cmds).flat().find((x): x is Cmd => x?.id === id) ?? null;
  const close = () => setDlg(null), recent = ed.settings.recent;
  const items = (n: string, l: (Cmd | null)[]) => n !== 'File' || !recent.length ? l : [...l.slice(0, 3), null, ...recent.slice(0, 6).map((p) => ({ name: p.split(/[\\/]/).pop()!, run: () => void ed.open(p) })), ...l.slice(3)];
  const errs = ed.problems.length, about = subject(ed);
  return <div className="app" style={ed.prefs.side ? { gridTemplateColumns: `72px minmax(0, 1fr) ${ed.prefs.side}px` } : undefined}>
    <header className="bar"><Logo /><nav aria-label="Menu">{Object.entries(cmds).map(([n, all]) => [n, all.filter((x) => !x?.quiet).filter((x, i, l) => x || (i > 0 && l[i - 1]))] as const).map(([n, l]) => <MenuButton key={n} className="menubtn" items={items(n, l)} open={menu === n} setOpen={(o) => setMenu(o ? n : null)} onHoverSwitch={() => menu && menu !== n && setMenu(n)}>{n}</MenuButton>)}</nav>
      <div className="title">{ed.parent && !file && <Button small icon={ArrowLeft} onClick={() => void ed.leaveInstance()}>{`Back to ${ed.parent.name.replace(/\.vmf$/i, '')}`}</Button>}</div>
      <Button small icon={Search} title="Find any command, setting or entity (Ctrl+K)" onClick={() => setDlg({ id: 'palette' })}>Find</Button><CompileButton ed={ed} open={() => setDlg({ id: 'compile' })} /></header>
    <Rail ed={ed} file={file} cmds={cmds} edit={() => setDlg({ id: 'toolbar' })} />
    <main><Tabs ed={ed} ui={ui} add={[flat('new'), { name: 'New script…', off: !ed.project.info, run: () => setDlg({ id: 'newfile', arg: 'Script' }) }, { name: 'New material…', off: !ed.game, run: () => setDlg({ id: 'newmaterial' }) }, { name: 'New model…', off: !ed.game, run: () => setDlg({ id: 'newmodel' }) }, ...newItems(ed, ui), null, flat('newproject'), flat('open')]} /><div className="front"><div className="mapside" inert={file}><Options ed={ed} ui={ui} /><Views ed={ed} ready={ready} />{ready && ed.prefs.tray.open && <Tray ed={ed} onSave={() => setDlg({ id: 'saveprefab' })} />}</div><FilePane ed={ed} ui={ui} />{ed.prefsTab.open && <Settings ed={ed} ui={ui} />}</div></main>
    <aside className="side"><PanelEdge ed={ed} /><div className="tabs top" role="tablist">{([['files', 'Files'], ['outline', 'Outline'], ['links', 'Connections'], ['problems', errs ? `Problems ${errs > 99 ? '99+' : errs}` : 'Problems'], ['history', 'History']] as const).map(([k, n]) => <button key={k} role="tab" aria-selected={ed.prefs.panel === k} onClick={() => ed.set('panel', k)}>{n}</button>)}</div>
      <div className="panel" role="tabpanel">{ed.prefs.panel === 'files' ? <Files ed={ed} ui={ui} /> : ed.prefs.panel === 'links' ? <Connections ed={ed} /> : ed.prefs.panel === 'outline' ? <Outline ed={ed} /> : ed.prefs.panel === 'problems' ? <Problems ed={ed} /> : <History ed={ed} />}</div></aside>
    <Status ed={ed} ui={ui} />
    <ClaudeWindows ed={ed} ready={ready} />
    {hadGraph.current && <Apart name="graph" title="Connections" dark={dark} onKey={(e) => keyRef.current(e, true)} onClose={() => ed.showGraph(false)}>{ed.graph && <Graph key={docKey(ed.doc)} ed={ed} />}</Apart>}
    <Apart name="props" title={about.name} icon={about.icon} dark={dark} onKey={(e) => keyRef.current(e, true)} onClose={() => ed.showProps(false)}><Properties ed={ed} ui={ui} /></Apart>
    {ed.menuAt && <ContextMenu key={ed.menuAt.x + ',' + ed.menuAt.y} x={ed.menuAt.x} y={ed.menuAt.y} close={() => { ed.menuAt = null; ed.notify(); }} items={[...(ed.menuAt.flat ? [] : [...SHADES.map(([k]) => flat('shade-' + k)), null, flat('f-tools'), flat('see-fog'), null]), flat('props'), flat('frame'), flat('aim'), flat('hide'), flat('show'), flat('lockit'), null, flat('collapse'), flat('attach'), flat('detach'), null, flat('copy'), flat('paste'), flat('delete')]} />}
    {!dlg && ed.lib.audio.caption && <div className="saying" role="status">{ed.lib.audio.caption}</div>}
    {ed.toast && <div className={`toast ${ed.toast.error ? 'error' : ''}`} role={ed.toast.error ? 'alert' : 'status'}><span>{ed.toast.text}</span>{ed.toast.act && <button type="button" className="btn small" onClick={() => { const a = ed.toast!.act!; ed.toast = null; ed.notify(); a.run(); }}>{ed.toast.act.name}</button>}<IconButton icon={X} label="Dismiss" className="plain" onClick={() => { ed.toast = null; ed.notify(); }} /></div>}
    {dlg?.id === 'games' && <Games ed={ed} first={!!dlg.arg} onClose={close} />}
    {dlg?.id === 'materials' && <Materials ed={ed} arg={dlg.arg as never} onClose={close} />}
    {dlg?.id === 'models' && <Models ed={ed} arg={dlg.arg as never} onClose={close} />}
    {dlg?.id === 'publish' && <Publish ed={ed} onClose={close} compile={() => ui.open({ id: 'compile' })} />}
    {dlg?.id === 'compile' && <Compile ed={ed} onClose={close} />}{dlg?.id === 'effects' && <EffectBrowser ed={ed} arg={dlg.arg as Parameters<typeof EffectBrowser>[0]['arg']} onClose={close} />}{dlg?.id === 'sounds' && <SoundBrowser ed={ed} arg={dlg.arg as Parameters<typeof SoundBrowser>[0]['arg']} onClose={close} />}{dlg?.id === 'versions' && <Versions ed={ed} onClose={close} />}
    {dlg?.id === 'hotspots' && <HotspotEditor ed={ed} name={dlg.arg as string} onClose={close} />}
    {dlg?.id === 'project' && <MakeProject ed={ed} fresh={dlg.arg === 'new'} onClose={close} />}
    {dlg?.id === 'newfile' && <NewFile ed={ed} kind={dlg.arg as 'Script' | 'Map' | ScriptFor} onClose={close} />}
    {dlg?.id === 'makefile' && <MakeFile ed={ed} {...(dlg.arg as { kind: Kind; file?: string })} onClose={close} />}{dlg?.id === 'newmaterial' && <MakeMaterial ed={ed} onClose={close} />}{dlg?.id === 'newmodel' && <MakeModel ed={ed} ui={ui} file={dlg.arg as string | undefined} onClose={close} />}
    {dlg?.id === 'toolbar' && <EditToolbar ed={ed} parts={partsOf(cmds, toolKeys(ed), ed)} onClose={close} />}
    {dlg?.id === 'look' && <Look ed={ed} onClose={close} />}
    {dlg?.id === 'limits' && <Limits ed={ed} onClose={close} />}
    {dlg?.id === 'palette' && <Palette ed={ed} ui={ui} onClose={close} />}
    {dlg?.id === 'duplicate' && <Duplicate ed={ed} onClose={close} />}
    {dlg?.id === 'aim' && <Aim ed={ed} arg={dlg.arg as never} onClose={close} />}
    {dlg?.id === 'transform' && <Transform ed={ed} onClose={close} />}
    {dlg?.id === 'reference' && <Reference ed={ed} onClose={close} />}
    {dlg?.id === 'bevel' && <Bevel ed={ed} onClose={close} />}
    {dlg?.id === 'prop' && <MakeProp ed={ed} onClose={close} />}
    {dlg?.id === 'tiles' && <Tiles ed={ed} onClose={close} />}
    {dlg?.id === 'mirror' && <Mirror ed={ed} onClose={close} />}
    {dlg?.id === 'vary' && <Vary ed={ed} onClose={close} />}
    {dlg?.id === 'hollow' && <Hollow ed={ed} onClose={close} />}
    {dlg?.id === 'replace' && <Replace ed={ed} onClose={close} />}
    {dlg?.id === 'saveprefab' && <SavePrefab ed={ed} onClose={close} />}
    {dlg?.id === 'goto' && <GoTo ed={ed} onClose={close} />}
    {dlg?.id === 'keys' && <Keys ed={ed} ui={ui} onClose={close} />}
    {dlg?.id === 'recover' && <Recover ed={ed} list={dlg.arg as Recovery[]} onClose={close} />}
    {dlg?.id === 'unsaved' && <Unsaved ed={ed} then={dlg.arg as (saved: boolean) => void} onClose={close} />}
  </div>;
}

function Options({ ed, ui }: { ed: Editor; ui: Ui }) {
  const p = ed.prefs, t = ed.tool.id, h = ed.tools.select.h, o = p.shapeOpts, set = (x: Partial<typeof o>) => ed.set('shapeOpts', { ...o, ...x });
  const mat = <button type="button" className="btn mat" title={p.material} onClick={() => ui.open({ id: 'materials', arg: { value: p.material, onPick: (m: string) => ed.useMaterial(m) } })}><Thumb ed={ed} name={p.material} /><span>{p.material.split('/').pop()}</span></button>;
  const points = () => [...(ed.lib.fgd?.classes.values() ?? [])].filter((c) => c.kind !== 'baseclass' && !isBrushClass(c)).map((c) => c.name).sort();
  return <OptBar of={t} end={<>
    <Toggle on={p.snap} aria-label="Snap" tip={'Moves in whole grid steps.\nShift+W'} onClick={() => ed.set('snap', !p.snap)}><Magnet size={16} aria-hidden /><span>Snap</span></Toggle>
    <span className="opt" title={'The size of one grid step in map units.\n[ and ]'}><Select aria-label="Grid size" value={String(p.grid)} options={[0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024].map((n) => [String(n), String(n)])} onChange={(v) => ed.set('grid', +v)} /></span>
    <Select aria-label="View layout" value={p.layout} options={[['single', '3D only'], ['split', 'Two views'], ['four', 'Four views']]} onChange={(v) => ed.set('layout', v as Layout)} />
  </>}>
    {t === 'select' && <><Segment<Mode> label="Handles" value={h.fixed && h.mode !== 'rotate' && !(h.mode === 'resize' && h.scales) ? 'move' : h.mode} off={h.fixed ? { ...(h.scales ? {} : { resize: 'The game cannot resize this. Brushes and props with a Model Scale can be resized.' }), skew: 'Only brushes can be skewed.' } : undefined} options={[['move', 'Move'], ['resize', 'Resize'], ['rotate', 'Rotate'], ['skew', 'Skew']]} onChange={(m) => { h.back = null; h.mode = m; ed.redraw(); ed.notify(); }} />
      {h.mode === 'rotate' && ed.doc.selection.size > 0 && <><label className="opt around" title={'The point the selection turns around.\nIt can also be dragged in any view.'}><span>Turn around</span><Select value={h.around} options={[...h.arounds.map((k) => [k, k === 'origin' ? 'Origin' : 'Middle'] as [string, string]), ...(h.around === 'point' ? [['point', 'Picked point'] as [string, string]] : [])]} onChange={(k) => { if (k !== 'point') h.turnAround(k as 'origin' | 'middle'); }} /></label><IconButton icon={Crosshair} label="Pick the point to turn around" aria-pressed={!!h.placing} onClick={() => h.place(!h.placing)} /></>}
      <Toggle on={p.lock} disabled={ed.doc.selection.size > 0 && !ed.doc.selectedSolids().length} tip="Textures stay in place on a brush while it moves or turns." onClick={() => ed.set('lock', !p.lock)}>Texture lock</Toggle>
      {h.mode === 'resize' && h.scales ? <Toggle on={p.keepShape || !h.bends} disabled={!h.bends} tip={h.bends ? 'Props grow evenly. Turn this off to stretch a prop in one direction.' : 'Only a single prop without moving parts can be stretched in one direction.'} onClick={() => ed.set('keepShape', !p.keepShape)}>Keep shape</Toggle> : h.mode === 'resize' && <Toggle on={p.scaleLock} disabled={h.fixed} tip="Textures stretch with a brush when you resize it." onClick={() => ed.set('scaleLock', !p.scaleLock)}>Stretch textures</Toggle>}{h.owned && <Toggle on={p.local} tip="The arrows and rings in the 3D view follow the way this entity faces." onClick={() => ed.set('local', !p.local)}>Own axes</Toggle>}<LineUp ed={ed} /></>}
    {t === 'camera' && <><span className="opt">{`Camera ${ed.cam + 1} of ${ed.cameras().length}`}</span><Button title={'Keeps this camera and makes another from the same place.\nShift drag in a flat view does the same.'} onClick={() => { const c = ed.cameras()[ed.cam]; ed.addCamera({ ...c }); ed.notify(); }}>Add</Button><Button title="PgDn" disabled={ed.cameras().length < 2} onClick={() => { ed.useCamera((ed.cam + 1) % ed.cameras().length); ed.notify(); }}>Next</Button><Button kind="danger" disabled={ed.cameras().length < 2} onClick={() => { ed.dropCamera(); ed.notify(); }}>Remove</Button></>}
    {t === 'brush' && <><Select aria-label="Shape" value={p.shape} options={SHAPES.map((s) => [s.id, s.name])} onChange={(v) => ed.set('shape', v as typeof p.shape)} />
      {['cylinder', 'spike', 'sphere', 'arch', 'torus'].includes(p.shape) && <label className={p.shape === 'arch' || p.shape === 'torus' ? 'opt tight' : 'opt'}>Sides<Num value={o.sides} min={3} max={p.shape === 'sphere' ? 16 : 128} onCommit={(v) => set({ sides: Math.round(v) })} /></label>}
      {(p.shape === 'arch' || p.shape === 'torus') && <><label className="opt tight">{p.shape === 'torus' ? 'Thickness' : 'Wall'}<Num value={o.wall} min={1} onCommit={(v) => set({ wall: v })} /></label><label className="opt tight">Degrees<Num value={o.arc} min={10} max={360} step={15} onCommit={(v) => set({ arc: v })} /></label><label className="opt tight" title="Where around the circle the arch begins, in degrees.">Start<Num value={o.from ?? 0} step={15} onCommit={(v) => set({ from: v })} /></label>{p.shape === 'arch' && <label className="opt tight" title="How much higher each piece is than the one before. Makes a spiral.">Climb<Num value={o.rise ?? 0} step={8} onCommit={(v) => set({ rise: v })} /></label>}</>}
      {p.shape === 'stairs' && <label className="opt">Steps<Num value={o.steps} min={2} max={128} onCommit={(v) => set({ steps: Math.round(v) })} /></label>}
      {['wedge', 'stairs'].includes(p.shape) && <Select aria-label="Rises toward" value={String(o.facing)} options={[['0', 'Rises to +X'], ['1', 'Rises to +Y'], ['2', 'Rises to -X'], ['3', 'Rises to -Y']]} onChange={(v) => set({ facing: +v })} />}
      {p.shape === 'box' && <><Toggle on={p.room.on} tip="Builds six walls with space inside instead of a solid block." onClick={() => ed.set('room', { ...p.room, on: !p.room.on })}>Room</Toggle>{p.room.on && <label className="opt">Wall<Num value={p.room.wall} min={1} onCommit={(v) => ed.set('room', { ...p.room, wall: v })} /></label>}</>}{mat}</>}
    {t === 'entity' && <><label className="opt wide">Class<Combo value={p.entClass} options={() => [...new Set([...p.place.recent, ...points()])]} starred={p.fav.classes} onCommit={(v) => ed.set('entClass', v)} /></label><Star className="solo" on={p.fav.classes.includes(p.entClass)} name={p.entClass} onClick={() => ed.star('classes', p.entClass)} /></>}
    {t === 'entity' && <><label className="opt" title={'Which way it faces when placed.\nR turns it 45 degrees.'}>Turn<Num value={p.place.yaw} step={15} onCommit={(v) => ed.set('place', { ...p.place, yaw: ((v % 360) + 360) % 360 })} /></label>
      <Placing ed={ed} random /></>}
    {t === 'prefab' && <><span className="opt">{ed.tools.prefab.name.split('/').pop()}</span><label className="opt" title={'Which way it faces when placed.\nR turns it 90 degrees.'}>Turn<Num value={ed.tools.prefab.turn} step={15} onCommit={(v) => { ed.tools.prefab.turn = ((v % 360) + 360) % 360; ed.redraw(); ed.notify(); }} /></label><Placing ed={ed} cuts /></>}
    {t === 'measure' && <MeasureOptions ed={ed} />}{t === 'note' && <NoteOptions ed={ed} />}
    {t === 'face' && <><Segment<FaceTool['mode']> label="What the Texture tool does" value={ed.tools.face.mode} options={[['push', 'Push'], ['slide', 'Slide'], ['scale', 'Scale'], ['turn', 'Turn'], ['auto', 'Auto']]} tips={{ auto: 'Click or drag over walls to cover them with a mix of textures.' }} onChange={(v) => ed.tools.face.setMode(v)} />
      {ed.tools.face.mode === 'auto' ? <><Button title="Choose which textures to mix. Plain ones are used more than busy ones, and names with floor, wall or ceiling go where they say." onClick={() => ui.open({ id: 'materials', arg: { value: '', many: p.mix.set, onMany: (l: string[]) => ed.set('mix', { ...p.mix, set: l }) } })}>{p.mix.set.length ? `${p.mix.set.length} textures` : 'Choose textures'}</Button>
      <Toggle on={p.mix.cut} tip="Cuts the wall where textures meet, so it can have many of them. When off, every brush face gets one texture." onClick={() => ed.set('mix', { ...p.mix, cut: !p.mix.cut })}>Cut wall</Toggle><Button disabled={!ed.tools.face.auto.again} title="Mixes the last wall again." onClick={() => ed.tools.face.auto.shuffle()}>Shuffle</Button></> : <>
      <Toggle on={!ed.tools.face.marks} tip="Hides the orange marks, so you can see the texture." onClick={() => { ed.tools.face.marks = !ed.tools.face.marks; ed.redraw(); ed.notify(); }}>Hide marks</Toggle>{mat}</>}</>}
    {t === 'clip' && <><Segment label="Keep" value={ed.tools.clip.keep} options={[['front', 'One side'], ['back', 'Other side'], ['both', 'Both']]} onChange={(v) => { ed.tools.clip.keep = v; ed.redraw(); ed.notify(); }} /><label className="opt" title="Cuts into this many equal pieces, side by side.">Pieces<Num value={ed.tools.clip.slices} min={1} max={64} onCommit={(v) => { ed.tools.clip.slices = Math.round(v); ed.redraw(); ed.notify(); }} /></label>
      <span className="opt" title="Puts the cut through the middle of the selection.">Middle<span className="segment">{['X', 'Y', 'Z'].map((x, i) => <button key={x} type="button" aria-label={`Cut through the middle on ${x}`} disabled={!ed.doc.selectedSolids().length} onClick={() => { ed.tools.clip.through(i); ed.redraw(); ed.notify(); }}>{x}</button>)}</span></span>
      <Toggle on={ed.tools.clip.skin} tip="Puts the current texture on the new faces." onClick={() => { ed.tools.clip.skin = !ed.tools.clip.skin; ed.redraw(); ed.notify(); }}>Texture cut</Toggle><Button kind="primary" disabled={!ed.tools.clip.ready} onClick={() => { ed.tools.clip.apply(); ed.redraw(); }}>Cut</Button></>}
    {t === 'vertex' && <VertexOptions ed={ed} />}
    {t === 'overlay' && <OverlayOptions ed={ed} ui={ui} />}
    {t === 'sculpt' && <><Toggle on={p.sculpt.sew} tip="Joins the edges of terrain pieces that sit side by side while you shape them, so no gaps open." onClick={() => ed.set('sculpt', { ...p.sculpt, sew: !p.sculpt.sew })}>Auto-sew</Toggle><Toggle on={p.sculpt.make} tip="Turns a normal face into terrain when you brush over it." onClick={() => ed.set('sculpt', { ...p.sculpt, make: !p.sculpt.make })}>Auto-make</Toggle><Shaping ed={ed} /><Button aria-pressed={ed.propsShown} title="Detail, collision, bumps and other changes to whole pieces of terrain." onClick={() => { const on = !ed.propsShown; ed.showProps(on); window.api.showPane('props', on, true); }}>Whole pieces</Button>
      {p.sculpt.mode === 'flatten' && <label className="opt" title="Which way the ground moves while it is leveled.">Direction<Select aria-label="Direction" value={p.sculpt.way} options={[['face', 'Out of face'], ['z', 'Up and down'], ['x', 'Along X'], ['y', 'Along Y']]} onChange={(v) => ed.set('sculpt', { ...p.sculpt, way: v as typeof p.sculpt.way })} /></label>}
      {p.sculpt.mode === 'flatten' && <label className="opt" title="The height to level the ground to. Leave it empty to use the height where you start.">Height<Num aria-label="Height" value={p.sculpt.to} onCommit={(v) => ed.set('sculpt', { ...p.sculpt, to: v, way: p.sculpt.way === 'face' ? 'z' : p.sculpt.way })} onClear={() => ed.set('sculpt', { ...p.sculpt, to: null })} /></label>}{mat}</>}
    {t === 'sprinkle' && <SprinkleOptions ed={ed} />}
    {t === 'path' && <PathOptions ed={ed} />}{t === 'curve' && <CurveOptions ed={ed} />}{t === 'barrier' && <BarrierOptions ed={ed} />}
    {t === 'area' && <><AreaPick ed={ed} /><Button disabled={!ed.doc.selection.size} title="Puts the area around what is selected." onClick={() => ed.tools.area.fit()}>Fit selection</Button><Button disabled={!ed.tools.area.box} onClick={() => ed.tools.area.set(null)}>Remove area</Button><Button kind="primary" icon={Play} disabled={!ed.tools.area.box} onClick={() => { ed.set('compile', { ...p.compile, part: true }); ui.open({ id: 'compile' }); }}>{ed.tools.area.picked.length > 1 ? 'Compile areas' : 'Compile area'}</Button></>}
  </OptBar>;
}
/** The bar over the views. What does not fit is a click away, in rows below it. */
function OptBar({ of, end, children }: { /** The tool it is for. */ of: string; end: ReactNode; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), tail = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null), [tight, setTight] = useState(false), [open, setOpen] = useState(false);
  const fit = () => {
    const l = list.current, b = bar.current, e = tail.current; if (!l || !b || !e) return; const kids = [...l.children] as HTMLElement[], btn = more.current ? more.current.offsetWidth + 8 : 0;
    const full = kids.reduce((n, k) => n + k.offsetWidth + 8, 8) > b.clientWidth - (e.offsetWidth - btn); setTight(full); if (!full) setOpen(false);
  };
  useLayoutEffect(fit);
  useEffect(() => { const o = new ResizeObserver(fit); if (bar.current) o.observe(bar.current); return () => o.disconnect(); }, []);
  useEffect(() => setOpen(false), [of]);
  useEffect(() => {
    if (!open) return; const out = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.menu, [popover], dialog')) setOpen(false); }, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); more.current?.focus(); } };
    addEventListener('pointerdown', out, true); addEventListener('keydown', key, true); return () => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true); };
  }, [open]);
  return <div className="options" ref={bar}><div className="optroom"><div className={open ? 'optlist open' : 'optlist'} ref={list} onFocus={(e) => { const l = e.currentTarget; if (l.scrollTop) { l.scrollTop = 0; setOpen(true); } }}>{children}</div></div>
    <div className="optend" ref={tail}>{tight && <button type="button" className="btn square" ref={more} aria-label="More options" title="Shows the options that do not fit here." aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={16} aria-hidden /></button>}{end}</div></div>;
}
const LAND: [TerrainMode, string, typeof Box, string][] = [['new', 'New', SquarePlus, 'Drag on the ground to make a flat piece of terrain.'], ['raise', 'Pull', ArrowUpFromLine, 'Pulls the ground up. Hold Ctrl to push instead.'], ['lower', 'Push', ArrowDownToLine, 'Pushes the ground down. Hold Ctrl to pull instead.'],
  ['smooth', 'Smooth', Waves, 'Evens out bumps while you drag. One click rounds a sharp corner into a curve as wide as the brush. Hold Shift with any brush to smooth.'], ['flatten', 'Flatten', AlignVerticalJustifyCenter, 'Levels the ground to the height where you start.'], ['rough', 'Roughen', MountainSnow, 'Adds natural bumps.'], ['paint', 'Paint', Paintbrush, 'Paints the second texture of a blend material. Hold Ctrl to erase.']];
/** The terrain brushes, over the bottom of the 3D view. */
function TerrainBar({ ed }: { ed: Editor }) {
  const v = ed.shown.find((x) => !x.flat), s = ed.prefs.sculpt, set = (x: Partial<typeof s>) => ed.set('sculpt', { ...s, ...x });
  if (!v) return null;
  // The size slider moves in even steps from 16 to 2048, so small brushes are as easy to set as big ones.
  return <div className="landbar" role="toolbar" aria-label="Terrain brushes" style={{ left: v.x + v.w / 2, bottom: `calc(100% - ${v.y + v.h - 12}px)`, maxWidth: v.w - 16 }}>
    <div>{LAND.map(([k, n, I, tip]) => <button key={k} type="button" aria-pressed={s.mode === k} title={tip} onClick={() => set({ mode: k })}><I size={20} aria-hidden /><span>{n}</span></button>)}</div>
    <div className="sliders"><label title={'Width of the brush in map units.\n[ and ]'}>Size<input type="range" disabled={s.mode === 'new'} min={4} max={11} step={0.1} value={Math.log2(s.radius)} onChange={(e) => set({ radius: Math.round(2 ** Number(e.target.value)) })} /></label><label title="How fast the brush works.">Strength<input type="range" disabled={s.mode === 'new'} min={1} max={24} value={s.strength} onChange={(e) => set({ strength: Number(e.target.value) })} /></label></div></div>;
}
/** What can be done to the overlay being edited, over the bottom of the 3D view. */
function OverlayBar({ ed }: { ed: Editor }) {
  const v = ed.shown.find((x) => !x.flat), o = ed.tools.overlay, w = o.data, run = (f: () => void) => () => { f(); ed.redraw(); ed.notify(); };
  if (!v || !w) return null;
  const b = (n: string, I: typeof Box, tip: string, f: () => void, on?: boolean, off = false) => <button type="button" title={tip} aria-pressed={on} disabled={!w || off} onClick={run(f)}><I size={20} aria-hidden /><span>{n}</span></button>;
  return <div className="landbar" role="toolbar" aria-label="Overlay" style={{ left: v.x + v.w / 2, bottom: `calc(100% - ${v.y + v.h - 12}px)`, maxWidth: v.w - 16 }}><div>
    {b('Fit', Maximize2, 'Fills the whole face it sits on.', () => o.fit())}{b('Turn', RotateCw, 'Turns it a quarter to the right.', () => o.turn(-90))}{b('Flip X', FlipHorizontal2, 'Mirrors the picture left to right.', () => o.flip(true))}{b('Flip Y', FlipVertical2, 'Mirrors the picture top to bottom.', () => o.flip(false))}
    {b('Forward', BringToFront, 'Draws it over the overlays it touches.', () => o.layer(1), undefined, w?.order === 3)}{b('Back', SendToBack, 'Draws it under the overlays it touches.', () => o.layer(-1), undefined, w?.order === 0)}{b('Surfaces', Layers2, 'Click faces to choose which ones show the overlay. Mallet picks them for you until you change them.', () => { o.surfaces = !o.surfaces; }, o.surfaces)}</div></div>;
}
function OverlayOptions({ ed, ui }: { ed: Editor; ui: Ui }) {
  const o = ed.tools.overlay, w = o.data, p = ed.prefs.overlay, m = w?.material || o.material, s = w ? sizeOf(w).map((x) => Math.round(x * 100) / 100) : null;
  const kind = <Segment label="What to place" value={p.decal ? 'decal' : 'overlay'} options={[['overlay', 'Overlay'], ['decal', 'Decal']]} onChange={(v) => { ed.doc.select([]); ed.set('overlay', { ...p, decal: v === 'decal' }); }} />;
  return <>{kind}<button type="button" className="btn mat" title={m} onClick={() => ui.open({ id: 'materials', arg: { value: m, pictures: true, onPick: (x: string) => o.setMaterial(x) } })}><Thumb ed={ed} name={m} /><span>{m.split('/').pop()}</span></button>
    {!p.decal && w && s && <><label className="opt">Width<Num value={s[0]} min={1} onCommit={(v) => o.setSize(v / s[0], 1)} /></label><label className="opt">Height<Num value={s[1]} min={1} onCommit={(v) => o.setSize(1, v / s[1])} /></label><label className="opt">Angle<Num value={angleOf(w)} step={15} onCommit={(v) => o.turn(v - angleOf(w))} /></label></>}
    {!p.decal && <Toggle on={p.tile} tip="Resizing repeats the picture instead of stretching it." onClick={() => ed.set('overlay', { ...p, tile: !p.tile })}>Repeat</Toggle>}</>;
}
/** How copies follow the path. */
function PathOptions({ ed }: { ed: Editor }) {
  const t = ed.tools.path, o = ed.prefs.along, set = (x: Partial<typeof o>) => ed.set('along', { ...o, ...x }), has = ed.doc.selection.size > 0, n = has ? t.copies().length : 0;
  return <><label className="opt" title="The distance from one copy to the next. It starts at the size of what is copied, so copies touch.">Every<Num value={t.step} min={1} step={8} disabled={!has} onCommit={(v) => { t.every = v; ed.redraw(); ed.notify(); }} /></label>
    <Toggle on={o.curve} tip="Bends smoothly through the points instead of going straight from one to the next." onClick={() => set({ curve: !o.curve })}>Curve</Toggle><Toggle on={o.fit} tip="Changes the distance a little, so the last copy sits exactly on the last point." onClick={() => set({ fit: !o.fit })}>Fit to end</Toggle>
    <Select aria-label="Which way copies face" value={o.facing} options={[['same', 'Keep facing'], ['turn', 'Turn with path'], ['tilt', 'Turn and tilt']]} onChange={(v) => set({ facing: v as typeof o.facing })} />
    <Button kind="primary" disabled={!n} title="Enter" onClick={() => t.make()}>{n === 1 ? 'Make 1 copy' : n ? `Make ${n} copies` : 'Make copies'}</Button></>;
}
/** What fills the gap between two walls. */
function BarrierOptions({ ed }: { ed: Editor }) {
  const o = ed.prefs.barrier, set = (x: Partial<typeof o>) => { ed.set('barrier', { ...o, ...x }); ed.redraw(); };
  return <><Segment label="Kind" value={o.kind} options={[['fizzler', 'Fizzler'], ['laser', 'Laser field']]} tips={{ fizzler: 'Removes portals and cubes that go through it.', laser: 'Kills the player.' }} onChange={(kind) => set({ kind })} />
    <label className="opt" title="Each emitter is 128 units tall. A taller field gets more of them, one above the other.">Height<Num aria-label="Height" value={o.rows * 128} min={128} max={1024} step={128} onCommit={(v) => set({ rows: Math.max(1, Math.round(v / 128)) })} /></label>
    <Toggle on={o.flat} tip="Lays the field flat instead of standing it up. Press R to switch." onClick={() => set({ flat: !o.flat })}>Flat</Toggle></>;
}
/** How a thing is bent. */
const PICK = 'Select a wall, ramp or hallway first.';
/** How far apart two places are. */
function MeasureOptions({ ed }: { ed: Editor }) {
  const m = ed.tools.measure, has = !!m.text;
  return <><Button disabled={!has} title="Copies the length, so it can be pasted into a setting." onClick={() => { void window.api.copy(String(m.length)); ed.say('Copied the length.'); }}>Copy length</Button><Button disabled={!has} title="Esc" onClick={() => { m.from = m.to = null; ed.redraw(); ed.notify(); }}>Clear</Button><span className="opt" role="status">{m.text}</span></>;
}
/** Goes through the notes of the map. */
function NoteOptions({ ed }: { ed: Editor }) {
  const d = ed.doc, l = [...d.entities()].filter((e) => isNote(e) && ed.isVisible(e.uid)), at = l.findIndex((e) => d.selection.has(e.uid)), go = (by: number) => { const e = l[at < 0 ? (by > 0 ? 0 : l.length - 1) : (at + by + l.length) % l.length]; d.select([e.uid]); ed.frameSelection(); ed.notify(); };
  return <><span className="opt">{!l.length ? 'No notes' : at >= 0 ? `Note ${at + 1} of ${l.length}` : l.length === 1 ? '1 note' : `${l.length} notes`}</span><Button disabled={!l.length} title="Goes to the note before this one." onClick={() => go(-1)}>Previous</Button><Button disabled={!l.length} title="Goes to the note after this one." onClick={() => go(1)}>Next</Button><Button disabled={at < 0} title="Opens the selected note to change what it says." onClick={() => { ed.showProps(true); window.api.showPane('props', true, true); }}>Edit</Button>
    <Button kind="danger" disabled={at < 0} title="Undo brings it back." onClick={() => d.edit('Delete note', (t) => { t.remove(l[at].uid); t.sel = new Set(); })}>Remove</Button><Toggle on={ed.prefs.showNotes} tip="Shows the notes in the views." onClick={() => ed.set('showNotes', !ed.prefs.showNotes)}>Show notes</Toggle></>;
}
function CurveOptions({ ed }: { ed: Editor }) {
  const t = ed.tools.curve, o = ed.prefs.bend, set = (x: Partial<typeof o>) => { ed.set('bend', { ...o, ...x }); t.update(); ed.redraw(); }, f = t.source, off = !f;
  return <><Segment label="Long side" value={String(f?.axis ?? '') as '0'} off={off ? { 0: PICK, 1: PICK, 2: PICK } : undefined} options={[['0', 'X'], ['1', 'Y'], ['2', 'Z']]} tips={{ 0: 'Bends it along X.', 1: 'Bends it along Y.', 2: 'Bends it along Z.' }} onChange={(v) => t.setAxis(+v)} />
    <label className="opt" title="How many pieces the curve is made of. Leave it empty to get more pieces where it turns more.">Pieces<Num aria-label="Pieces" value={o.pieces || null} min={1} max={96} onClear={() => set({ pieces: 0 })} onCommit={(v) => set({ pieces: Math.round(v) })} /></label>
    <Toggle on={o.repeat} tip="Repeats it along the curve in its own length. When off, one is stretched over the whole curve." onClick={() => set({ repeat: !o.repeat })}>Repeat</Toggle><Toggle on={o.upright} tip="Walls stay straight up where the curve climbs. Turn it off to tilt it with the curve, as for pipes and loops." onClick={() => set({ upright: !o.upright })}>Keep upright</Toggle>
    <Button kind="primary" disabled={!t.ready} title="Enter" onClick={() => t.make()}>Bend</Button></>;
}
/** The named parts of the map, one of which is chosen. */
function AreaPick({ ed }: { ed: Editor }) {
  const t = ed.tools.area, { list, at } = t.areas; if (!list.length) return null;
  return <><Select aria-label="Area" value={String(at)} options={[...list.map((a, i) => [String(i), a.name] as [string, string]), ['-1', at < 0 ? 'New area' : 'New area…']]} onChange={(v) => t.choose(+v)} />{at >= 0 && <label className="opt name">Name<Field aria-label="Area name" value={list[at].name} onCommit={(v) => t.rename(v)} /></label>}</>;
}
/** What the sprinkle tool places, and how. */
function SprinkleOptions({ ed }: { ed: Editor }) {
  const [open, setOpen] = useState(false), t = ed.tools.sprinkle, o = t.o, set = (x: Partial<typeof o>) => ed.set('sprinkle', { ...o, ...x }), l = t.items;
  return <><Toggle on={t.asking} tip="Click an object in the map to sprinkle copies of it." onClick={() => t.ask(!t.asking)}>Add</Toggle><MenuButton className="btn" disabled={!l.length} open={open} setOpen={setOpen} title="One of these is picked at random for each spot." items={l.map((x) => ({ name: `Remove ${x.name}`, run: x.drop }))}>{l.length === 1 ? '1 object' : `${l.length} objects`}</MenuButton>
    <label className="opt" title={'Width of the brush in map units.\n[ and ]'}>Size<Num value={o.radius} min={16} max={2048} step={16} onCommit={(v) => set({ radius: v })} /></label><label className="opt" title="The least space between two of them.">Gap<Num value={o.gap} min={4} max={2048} step={8} onCommit={(v) => set({ gap: v })} /></label>
    <Toggle on={o.turn} tip="Each one faces a different way. Ones with brushes turn 90 degrees at a time." onClick={() => set({ turn: !o.turn })}>Random turn</Toggle><Toggle on={o.lean} tip="They tilt with the ground instead of standing upright." onClick={() => set({ lean: !o.lean })}>Follow slope</Toggle></>;
}
function VertexOptions({ ed }: { ed: Editor }) {
  const v = ed.tools.vertex, l = v.picked, at = (i: number) => (l.length && l.every((p) => Math.abs(p[i] - l[0][i]) < 0.01) ? l[0][i] : null), done = () => { ed.redraw(); ed.notify(); };
  return <><Segment<typeof v.grabs> label="What can be grabbed" value={v.grabs} options={[['all', 'All'], ['corner', 'Corners'], ['edge', 'Edges'], ['face', 'Faces']]} onChange={(g) => { v.grabs = g; done(); }} />
    {(['X', 'Y', 'Z'] as const).map((n, i) => <label key={n} className="opt coord">{n}<Num placeholder={l.length ? 'Mixed' : undefined} aria-label={`${n} of the picked corners`} disabled={!l.length} value={at(i)} onCommit={(x) => { v.remap('Move corners', (p) => p.map((q, k) => (k === i ? x : q)) as typeof p); done(); }} /></label>)}
    <Button disabled={!l.length} title="Moves each picked corner to the nearest grid point." onClick={() => { const g = ed.prefs.grid; v.remap('Snap corners', (p) => p.map((q) => Math.round(q / g) * g) as typeof p); done(); }}>Snap to grid</Button>
    <label className="opt" title={'Spreads the picked corners from their middle.\nAlt+E'}>Scale %<Num id="v-scale" disabled={l.length < 2} value={100} min={1} onCommit={(x) => { v.scale(x / 100); done(); }} /></label>
    <Button title={'Adds an edge between two picked edges of one face. Pull it outward to fold the face.\nCtrl+F'} disabled={l.length < 3} onClick={() => v.split()}>Split</Button></>;
}
/** How things land when they are placed. */
function Shaping({ ed }: { ed: Editor }) {
  const [open, setOpen] = useState(false), o = ed.prefs.sculpt, row = (k: 'only' | 'hard', name: string, tip: string) => ({ name, tip, on: o[k], stay: true, run: () => ed.set('sculpt', { ...o, [k]: !o[k] }) });
  return <MenuButton className="btn drop" open={open} setOpen={setOpen} items={[row('only', 'Selected only', 'Only changes the terrain you have selected.'), row('hard', 'Hard edge', 'Works the same all the way across the brush instead of fading out toward the rim.')]}>Shaping<ChevronDown size={14} aria-hidden /></MenuButton>;
}
function Placing({ ed, random, cuts }: { ed: Editor; random?: boolean; cuts?: boolean }) {
  const [open, setOpen] = useState(false), o = ed.prefs.place, row = (k: 'random' | 'lean' | 'keep', name: string, tip: string) => ({ name, tip, on: !!o[k], stay: true, run: () => ed.set('place', { ...o, [k]: !o[k] }) });
  return <MenuButton className="btn drop" open={open} setOpen={setOpen} items={[...(random ? [row('random', 'Random turn', 'Each one placed faces a different way.')] : []), ...(cuts ? [{ name: 'Cut a hole', tip: 'Doors, lights, droppers and other pieces made for a wall cut their own hole in it.', on: o.cut !== false, stay: true, run: () => ed.set('place', { ...o, cut: o.cut === false }) }] : []), row('lean', 'Follow slope', 'Things tilt with the slope or wall they are placed on.'), row('keep', 'Keep placing', 'Stay in this tool after placing. Hold Shift to do it once.')]}>Placing<ChevronDown size={14} aria-hidden /></MenuButton>;
}
/** Lines the selected things up with each other. */
function LineUp({ ed }: { ed: Editor }) {
  const [open, setOpen] = useState(false), n = ed.doc.selection.size, f = ed.active.flat ? ed.active.axes : [0, 1, 2], l = (['X', 'Y', 'Z'] as const).map((x, i) => [x, i] as const).filter(([, i]) => !ed.active.flat || i !== f[2]);
  return <MenuButton className="btn drop" disabled={n < 2} open={open} setOpen={setOpen} title="Lines selected things up, or spaces them out evenly." items={l.flatMap(([x, i], k) => [...(k ? [null] : []), { name: `Lowest ${x}`, run: () => lineUp(ed, i, 'min') }, { name: `Middle on ${x}`, run: () => lineUp(ed, i, 'mid') }, { name: `Highest ${x}`, run: () => lineUp(ed, i, 'max') }, { name: `Even gaps on ${x}`, run: () => lineUp(ed, i, 'space'), off: n < 3 }])}>Line up<ChevronDown size={14} aria-hidden /></MenuButton>;
}
/** Click it and it swings. */
function Logo() {
  const [n, hit] = useState(0);
  return <span className="logo"><img key={n} className={n ? 'slam' : ''} src={logo} alt="" draggable={false} onClick={() => { hit(n + 1); document.querySelector('.app')?.animate([{ translate: '0 0' }, { translate: '0 0', offset: 0.42 }, { translate: '0 5px', offset: 0.46 }, { translate: '0 -3px', offset: 0.56 }, { translate: '0 1px', offset: 0.66 }, { translate: '0 0' }], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 650 }); }} /></span>;
}
/** A window of its own, drawn from here so it always shows the live map. */
function Apart({ name, title, icon, dark, onKey, onClose, children }: { name: string; title: string; icon?: ReactNode; dark: boolean; onKey(e: KeyboardEvent): void; onClose(): void; children: ReactNode }) {
  const [doc, setDoc] = useState<Document | null>(null);
  useEffect(() => {
    const w = window.open('about:blank', name + Date.now());
    if (!w) return;
    for (const s of document.querySelectorAll<HTMLElement>('link[rel=stylesheet], style')) { const c = w.document.createElement(s.tagName); if (s instanceof HTMLLinkElement) { (c as HTMLLinkElement).rel = 'stylesheet'; (c as HTMLLinkElement).href = s.href; } else c.textContent = s.textContent; w.document.head.append(c); }
    w.document.documentElement.lang = 'en'; w.addEventListener('keydown', onKey);
    setDoc(w.document); PAGES.add(w.document); const d = w.document;
    return () => { PAGES.delete(d); w.close(); };
  }, []);
  useEffect(() => { if (doc) { doc.title = title; doc.documentElement.dataset.theme = dark ? 'dark' : 'light'; } }, [doc, title, dark]);
  return doc && createPortal(<div className="apart"><header>{icon}<h2 title={title}>{title}</h2><IconButton icon={X} label="Close" className="plain" onClick={onClose} /></header>{children}</div>, doc.body);
}
function Views({ ed, ready }: { ed: Editor; ready: boolean }) {
  const gl = useRef<HTMLCanvasElement>(null), grid = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null);
  useEffect(() => { ed.mount(gl.current!, grid.current!, over.current!); }, []);
  const n = ed.shown.length;
  return <div className="views" onDragOver={(e) => { if (e.dataTransfer.types.includes(CARRIED)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; ed.carry(e.nativeEvent); } }} onDrop={(e) => { if (e.dataTransfer.types.includes(CARRIED)) { e.preventDefault(); ed.carry(e.nativeEvent, true); } }}><canvas ref={grid} aria-hidden /><canvas ref={gl} aria-hidden /><canvas ref={over} aria-label="Map views" />
    {ed.shown.map((v, i) => <span key={i} className="viewpick" style={{ left: v.x + 8, top: v.y + 8 }}><Select aria-label={`View ${i + 1}`} value={v.flat ? v.kind : '3d ' + ed.shadeOf(v)} options={[...SHADES.map(([k, n]) => ['3d ' + k, `3D | ${n}`] as [string, string]), ...Object.entries(VIEW_NAMES).filter(([k]) => k !== '3d')]} onChange={(k) => { const [kind, shade] = k.split(' '); ed.setKind(v, kind as ViewKind); if (shade) ed.setShade(v, shade as Shade); }} /></span>)}
    <Busy ed={ed} ready={ready} />
    {n > 1 && ed.shown.includes(ed.active) && <span className="viewactive" style={{ left: ed.active.x, top: ed.active.y, width: ed.active.w, height: ed.active.h }} />}
    {ed.tool.id === 'sculpt' && <TerrainBar ed={ed} />}{ed.tool.id === 'overlay' && !ed.prefs.overlay.decal && <OverlayBar ed={ed} />}
    {ed.falling.on && <div className="pickbar" role="status"><span>Falling</span><Button small onClick={() => ed.falling.stop(true)}>Stop here</Button><Button small onClick={() => ed.falling.stop(false)}>Cancel</Button></div>}
    {ed.tools.sprinkle.asking && <div className="pickbar" role="status"><span>Click an object to sprinkle</span><Button small onClick={() => ed.tools.sprinkle.ask(false)}>Cancel</Button></div>}
    {ed.tools.select.h.placing && <div className="pickbar" role="status"><span>Click the point to turn around</span><Button small onClick={() => ed.tools.select.h.place(false)}>Cancel</Button></div>}
    {ed.faces.on && <div className="pickbar" role="status"><span>Click faces to add or remove them</span><Button small onClick={() => ed.faces.stop()}>Done</Button></div>}
    {ed.picking && <div className="pickbar" role="status"><span>{ed.ties.active ? 'Click what to attach to, or one of its points' : 'Click an entity in any view'}</span><Button small onClick={() => { ed.picking = ed.aim = null; ed.redraw(); ed.notify(); }}>Cancel</Button></div>}</div>;
}
/** Starts a compile, and shows how far it is while it runs. */
function CompileButton({ ed, open }: { ed: Editor; open(): void }) {
  const r = ed.compiling; useSyncExternalStore(r.subscribe, r.now); useEffect(() => { r.open = open; }); useEffect(() => r.listen(), []); useEffect(() => ed.publishing.listen(), []); useEffect(() => ed.playtest.listen(), []);
  return r.running ? <Button small className="going" style={{ '--part': `${Math.round(r.part * 100)}%` } as React.CSSProperties} title={r.stage} onClick={open}>{`Compiling ${Math.round(r.part * 100)}%`}</Button> : <Button kind="primary" icon={Play} small disabled={!ed.game} title={`Compile ${ed.fileName}`} onClick={open}>Compile</Button>;
}
/** Drag to resize the side panel. Double click puts it back. */
function PanelEdge({ ed }: { ed: Editor }) {
  const el = useRef<HTMLDivElement>(null), width = () => el.current!.parentElement!.getBoundingClientRect().width;
  const to = (w: number) => ed.set('side', Math.round(Math.max(260, Math.min(w, innerWidth - 560, 760))));
  return <div ref={el} className="edge" role="separator" aria-orientation="vertical" aria-label="Panel width" tabIndex={0} title="Drag to resize"
    onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) to(innerWidth - e.clientX); }}
    onDoubleClick={() => ed.set('side', 0)} onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? 16 : e.key === 'ArrowRight' ? -16 : 0; if (d) { e.preventDefault(); e.stopPropagation(); to(width() + d); } }} />;
}
function Status({ ed, ui }: { ed: Editor; ui: Ui }) {
  const most = ed.limits.reduce<Limit | null>((a, l) => (!a || part(l) > part(a) ? l : a), null), full = most ? part(most) : 0;
  const d = ed.doc, n = d.selection.size, p = ed.hover, s = n ? boxSize(ed.bounds(d.selection)).map((v) => Math.round(v * 100) / 100) : null;
  let pos = '';
  if (p?.vp.flat) { const q = p.vp.unproject(p.x, p.y), [r, u] = p.vp.axes; pos = `${'XYZ'[r]} ${ed.snapTo(q[r])}  ${'XYZ'[u]} ${ed.snapTo(q[u])}`; }
  const one = n === 1 ? d.objects.get([...d.selection][0]) : null, name = one && one.kind === 'entity' && keyOf(one, 'targetname'), what = !one ? null : one.kind === 'solid' ? `Brush with ${one.sides.length} faces` : isNote(one) ? 'Note' : name ? `${name} (${classOf(one)})` : classOf(one);
  const at = n && s ? (() => { const b = ed.bounds(d.selection); return b.min.map((v, i) => Math.round((v + b.max[i]) / 2 * 10) / 10).join(' '); })() : '';
  const away = new Set([...ed.hidden, ...ed.buried()]).size, hint = ed.away ? null : hintFor(ed);
  return <footer className="status"><button type="button" aria-pressed={ed.prefs.tray.open} title={`${ed.prefs.tray.open ? 'Hide' : 'Show'} the prefabs (Ctrl+Shift+D)`} onClick={() => ed.set('tray', { ...ed.prefs.tray, open: !ed.prefs.tray.open })}>Prefabs</button><span className={hint?.bad ? 'grow say bad' : 'grow say'}>{hint ? hint.text : n ? (what ?? `${n.toLocaleString()} objects selected`) : d.objects.size === 1 ? '1 object' : `${d.objects.size.toLocaleString()} objects`}</span><Relight ed={ed} /><span className="pos">{ed.moving ? `Camera speed ${Math.round(ed.prefs.speed)}` : pos}</span>{(p?.vp ?? ed.active).flat && <span className="pos zoom">{`Zoom ${Number(((p?.vp ?? ed.active).zoom * 100).toPrecision(3))}%`}</span>}{s && <><span title="Size">{`${s[0]} x ${s[1]} x ${s[2]}`}</span><span title="Center">{`at ${at}`}</span></>}{away > 0 && <button type="button" onClick={() => ed.showAll()}>{`Show ${away.toLocaleString()} hidden`}</button>}{most && <button type="button" className={`gauge ${full > 1 ? 'bad' : full >= 0.9 ? 'warn' : ''}`} title={`${most.name}: ${most.used.toLocaleString()} of ${most.max.toLocaleString()}. Click to see all limits.`} onClick={() => ui.open({ id: 'limits' })}><span>Limits</span><span className="meter"><i style={{ width: `${Math.min(100, full * 100)}%` }} /></span><span>{`${Math.round(full * 100)}%`}</span></button>}<ClaudeSign ed={ed} /><UpdateButton ed={ed} ui={ui} /></footer>;
}

/** Later light arrives by itself, so it only gets a few words in the bar at the bottom. */
function Relight({ ed }: { ed: Editor }) {
  const [on, setOn] = useState(false);
  useEffect(() => { let since = 0; const t = setInterval(() => { if (!ed.bounce.working || !ed.bounce.ready) { since = 0; setOn(false); return; } since ||= performance.now(); if (performance.now() - since > 700) setOn(true); }, 200); return () => clearInterval(t); }, [ed]);
  return on ? <span className="pos" role="status">Updating light</span> : null;
}
/** Says what the views are waiting for, near the bottom of the 3D view. The bar is one endless CSS sweep that never restarts, because the page itself can be too busy to move it. */
function Busy({ ed, ready }: { ed: Editor; ready: boolean }) {
  const [text, setText] = useState<string | null>('Starting');
  useEffect(() => {
    let since = 0, quiet = 0;
    const look = () => {
      const w = ed.lib.work, /* An empty map waits for nothing, even while pictures of prefabs are made. */ left = w.all > w.done && ed.doc.objects.size > 0, now = performance.now(), wait = ed.loading || !ready ? 0 : left ? 200 : 1500;
      if (!ed.loading && ready && !left && !ed.bounce.ready && ed.bounce.busy && !ed.bounce.working) return;
      const next = ed.loading ?? (!ready ? 'Starting' : left ? 'Loading textures and models' : ed.bounce.working && !ed.bounce.ready ? 'Working out light' : null);
      // Short waits show nothing, and a short pause between two waits does not take the bar away.
      if (!next) { since = 0; quiet ||= now; if (now - quiet > 400) setText(null); return; }
      quiet = 0; since ||= now; setText((o) => (o || now - since >= wait ? next : o));
    };
    look(); const t = setInterval(look, 120); return () => clearInterval(t);
  }, [ed, ready]);
  const v = ed.shown.find((x) => !x.flat) ?? ed.shown[0];
  if (!text) return null;
  return <div className="busy" role="status" style={v?.w ? { left: v.x + v.w / 2, top: v.y + v.h / 2 } : undefined}><span>{text}</span><div className="load" role="progressbar" aria-label={text}><i /></div></div>;
}
