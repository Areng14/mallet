import { useEffect, useState } from 'react';
import { type Editor, DEFAULTS, type Prefs, PREVIEWS, type Shade, SHADES } from '../view/editor';
import { QUALITIES, type Quality } from '../view/quality';
import type { Ui } from './commands';
import { KeysPage } from './keys';
import { AiPage } from '../mcp/ui';
import { Updates } from './updates';
import { Button, Num, Row, Select } from './kit';

const PAGES = [['general', 'General'], ['camera', 'Camera'], ['editing', 'Editing'], ['view', 'Views'], ['keys', 'Shortcuts'], ['ai', 'AI apps']] as const;
/** What each page changes, so that its reset button leaves the others alone. */
const OWN: Record<typeof PAGES[number][0], (keyof Prefs)[]> = { general: ['theme', 'zoom', 'start', 'backup', 'kept', 'updates'], camera: ['speed', 'look'], editing: ['turn', 'boxIn', 'snap', 'groups', 'children', 'lock', 'scaleLock', 'whole', 'texScale', 'lightScale'], view: ['shade', 'quality', 'previews', 'helpers', 'showLinks', 'showNotes', 'marker', 'grid3', 'showGrid', 'gridInk', 'names'], keys: ['keys'], ai: [] };

/** Whether Windows opens maps with Mallet. */
function OpensWith({ ed }: { ed: Editor }) {
  const [now, setNow] = useState<Awaited<ReturnType<typeof window.api.opensWith>> | null>(null), [busy, setBusy] = useState(false), ask = () => void window.api.opensWith().then(setNow);
  useEffect(() => { ask(); window.addEventListener('focus', ask); return () => window.removeEventListener('focus', ask); }, []);
  const set = async (on: boolean) => { setBusy(true); try { const r = await window.api.setOpensWith(on); setNow(r); if (on && r === 'picked') ed.say('Windows is set to open .vmf files with another program. Choose Mallet for .vmf on the page that opened.', true); } catch (e) { ed.say((e as Error).message.replace(/^Error invoking.*?Error: /, ''), true); } setBusy(false); };
  return <label className="check" title="Double-clicking a map or a project in Windows opens it in Mallet. Turning this off goes back to the program that opened them before."><input type="checkbox" checked={now === 'mallet'} disabled={!now || busy} onChange={(e) => void set(e.target.checked)} />Open .vmf and .mallet files with Mallet</label>;
}

/** The page behind the Settings tab. */
export function Settings({ ed, ui }: { ed: Editor; ui: Ui }) {
  const page = ed.prefsTab.page, setPage = (x: typeof page) => ed.showSettings(x), p = ed.prefs, k = p.look, look = (x: Partial<typeof k>) => ed.set('look', { ...k, ...x });
  const check = (label: string, on: boolean, set: (on: boolean) => void, tip?: string) => <label className="check" title={tip}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{label}</label>;
  const same = OWN[page].every((x) => JSON.stringify(p[x]) === JSON.stringify(DEFAULTS[x]));
  const go = (d: number) => { const i = PAGES.findIndex(([x]) => x === page), n = PAGES[(i + d + PAGES.length) % PAGES.length][0]; setPage(n); document.getElementById('set-' + n)?.focus(); };
  return <div className="prefpage" hidden={!ed.prefsTab.front}><div>
    <div className="tabs" role="tablist" onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); } }}>{PAGES.map(([id, n]) => <button key={id} id={'set-' + id} type="button" role="tab" aria-selected={page === id} tabIndex={page === id ? 0 : -1} onClick={() => setPage(id)}>{n}</button>)}</div>
    <div className="rows settings" role="tabpanel" aria-labelledby={'set-' + page}>
      {page === 'general' && <>
        <Row label="Game"><div className="line"><span className="grow" title={ed.game?.dir}>{ed.game?.name ?? 'None'}</span><Button onClick={() => ui.open({ id: 'games' })}>Change</Button></div></Row>
        <Row label="Colors" htmlFor="s-c"><Select id="s-c" value={p.theme} options={[['system', 'Match Windows'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(v) => ed.set('theme', v as Prefs['theme'])} /></Row>
        <Row label="Size" tip="How big text and buttons are, in every Mallet window." htmlFor="s-z"><Select id="s-z" value={String(p.zoom)} options={[0.9, 1, 1.1, 1.25, 1.5].map((x) => [String(x), `${Math.round(x * 100)}%`])} onChange={(v) => ed.set('zoom', +v)} /></Row>
        <Row label="When Mallet opens" htmlFor="s-o"><Select id="s-o" value={p.start} options={[['empty', 'Start with an empty map'], ['last', 'Open the last map']]} onChange={(v) => ed.set('start', v as Prefs['start'])} /></Row>
        <Row label="Recovery copy" tip="Mallet keeps a copy of unsaved work and offers it back if it closes unexpectedly. Your map file is only changed when you save." htmlFor="s-b"><Select id="s-b" value={String(p.backup)} options={[['15', 'Every 15 seconds'], ['60', 'Every minute'], ['300', 'Every 5 minutes'], ['0', 'Off']]} onChange={(v) => ed.set('backup', +v)} /></Row>
        <Row label="Older versions" tip="Each save keeps the map as it was before. Besides these, the newest of each day stays for 30 days. File, Older versions brings one back." htmlFor="s-k"><Select id="s-k" value={String(p.kept)} options={[10, 20, 50, 100].map((n) => [String(n), `Keep the last ${n}`])} onChange={(v) => ed.set('kept', +v)} /></Row>
        <OpensWith ed={ed} />
        <Updates ed={ed} ui={ui} /></>}
      {page === 'camera' && <>
        <Row label="Fly speed" tip="Map units a second. Scrolling while you fly changes it too." htmlFor="s-s"><Num id="s-s" value={p.speed} min={30} max={1500} step={30} onCommit={(v) => ed.set('speed', Math.round(v))} /></Row>
        <Row label="Speed with Shift" tip="How many times faster you fly while holding Shift." htmlFor="s-x"><Num id="s-x" value={k.boost} min={1} max={10} step={0.5} onCommit={(v) => look({ boost: v })} /></Row>
        <Row label="Wheel step" tip="Map units the 3D camera moves for each step of the mouse wheel. Shift makes it go further." htmlFor="s-w"><Num id="s-w" value={k.wheel} min={8} max={1024} step={16} onCommit={(v) => look({ wheel: Math.round(v) })} /></Row>
        <Row label="Mouse speed" tip="How far the camera turns when the mouse moves. 1 is normal." htmlFor="s-m"><Num id="s-m" value={k.speed} min={0.1} max={5} step={0.1} onCommit={(v) => look({ speed: v })} /></Row>
        <Row label="Field of view" tip="How much the 3D view shows from top to bottom, in degrees." htmlFor="s-f"><Num id="s-f" value={k.fov} min={40} max={110} step={5} onCommit={(v) => look({ fov: v })} /></Row>
        {check('Mouse up looks down', k.invert, (v) => look({ invert: v }))}
        {check('Start flying gently', k.ease, (v) => look({ ease: v }), 'The camera takes a moment to reach full speed, so a short tap moves it only a little.')}</>}
      {page === 'editing' && <>
        <Row label="Texture scale" tip="The texture size on new brushes. The usual size is 0.25." htmlFor="s-t"><Num id="s-t" value={p.texScale} min={0.01} max={16} step={0.05} onCommit={(v) => ed.set('texScale', v)} /></Row>
        <Row label="Lightmap scale" tip="Size of each lighting sample on new brushes, in map units. The usual size is 16." htmlFor="s-l"><Num id="s-l" value={p.lightScale} min={1} max={256} onCommit={(v) => ed.set('lightScale', Math.round(v))} /></Row>
        <Row label="Turn step" tip="Degrees between the stops when you turn something by its handles. Hold Alt while turning for single degrees." htmlFor="s-r"><Select id="s-r" value={String(p.turn)} options={[1, 5, 10, 15, 22.5, 30, 45, 90].map((x) => [String(x), `${x}°`])} onChange={(v) => ed.set('turn', +v)} /></Row>
        {check('Snap to the grid', p.snap, (v) => ed.set('snap', v))}
        {check('Clicking selects the whole group', p.groups, (v) => ed.set('groups', v))}
        {check('Attached things move with their parent', p.children, (v) => ed.set('children', v), 'Things whose parent is what you move or turn come along. Press Shift after you start dragging to leave them behind.')}
        {check('Textures move with brushes', p.lock, (v) => ed.set('lock', v))}
        {check('Textures stretch with brushes', p.scaleLock, (v) => ed.set('scaleLock', v))}
        {check('Round shapes on whole units', p.whole, (v) => ed.set('whole', v), 'New cylinders, cones and arches get every corner on a whole unit, which avoids tiny gaps and leaks.')}
        {check('Box select needs whole objects', p.boxIn, (v) => ed.set('boxIn', v), 'In flat views, dragging a box picks what it touches. With this on, it only picks what is fully inside. Hold Shift for the other way.')}</>}
      {page === 'view' && <>
        <Row label="Shading" htmlFor="s-h"><Select id="s-h" value={p.shade} options={SHADES} onChange={(v) => ed.set('shade', v as Shade)} /></Row>
        <Row label="3D quality" tip="Sharpness, smooth edges, shadows and reflections in the 3D view. Lower is quicker to draw, which helps with big maps and slow graphics cards. Compiled maps look the same either way." htmlFor="s-q"><Select id="s-q" value={p.quality} options={QUALITIES} onChange={(v) => ed.set('quality', v as Quality)} /></Row>
        <Row label="Grid lines" htmlFor="s-g"><Select id="s-g" value={p.gridInk} options={[['faint', 'Faint'], ['normal', 'Normal'], ['strong', 'Strong']]} onChange={(v) => ed.set('gridInk', v as Prefs['gridInk'])} /></Row>
        {PREVIEWS.map(([x, n]) => <div key={x}>{check(n, p.previews[x], (v) => ed.set('previews', { ...p.previews, [x]: v }))}</div>)}
        {check('Ranges and cones', p.helpers, (v) => ed.set('helpers', v), 'How far a selected light or sound reaches, the cone of a spotlight, and points such as the ends of a hinge.')}
        {check('Notes', p.showNotes, (v) => ed.set('showNotes', v))}
        {check('Directions in the 3D view', p.marker, (v) => ed.set('marker', v), 'Shows which way X, Y and Z go, and where the camera is, in the lower left corner.')}
        {check('Grid in flat views', p.showGrid, (v) => ed.set('showGrid', v))}
        {check('Grid in the 3D view', p.grid3, (v) => ed.set('grid3', v), 'Lies level with the bottom of what was last selected.')}
        {check('Names in flat views', p.names, (v) => ed.set('names', v))}
        {check('Output lines', p.showLinks, (v) => ed.set('showLinks', v), 'Lines between entities that send outputs to each other.')}</>}
      {page === 'keys' && <KeysPage ed={ed} ui={ui} />}
      {page === 'ai' && <AiPage ed={ed} />}
    </div>
    {page !== 'ai' && <Button disabled={same} title="Puts this page back to how Mallet came." onClick={() => { for (const x of OWN[page]) ed.set(x, structuredClone(DEFAULTS[x])); }}>Reset page</Button>}
  </div></div>;
}
