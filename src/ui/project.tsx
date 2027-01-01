import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { Captions, FilePlus2, FolderInput, FolderPlus, Hammer, MoreHorizontal, PackageOpen, Search } from 'lucide-react';
import { packCaptions, readCaptions } from '../core/captions';
import { isCues, isScapes } from '../view/library';
import { EffectPage } from './effectpage';
import { PackagePage } from './packagepage';
import { ScapePage } from './scapepage';
import { CuePage, SoundPage } from './soundpage';
import { Doc } from '../core/doc';
import { withKey } from '../core/model';
import type { Editor } from '../view/editor';
import { isAsset, UNSURE } from '../view/project';
import type { Ui } from './commands';
import { textTools, useTools } from './filetools';
import { AssetPage } from './material';
import { type MapInfo, scriptKey } from '../script/check';
import { Button, Dialog, MenuButton, Row, VList } from './kit';

/** The code editor is big, so it is only loaded with the first script. */
const Code = lazy(() => import('./code'));
const GROUPS: [string, RegExp][] = [['Scripts', /^scripts\/.*\.nut$/i], ['Sound scripts', /^scripts\/(.+\/)?[^/]*sound[^/]*\.txt$/i], ['Other scripts', /^scripts\/(?!.*\.nut$)(?!(.+\/)?[^/]*sound[^/]*\.txt$)/i], ['Materials', /^materials\/.*\.vmt$/i], ['Models', /^models\/.*\.mdl$/i], ['Sounds', /^sound\//i], ['Particles', /^particles\//i], ['Instances', /^instances\//i], ['Text', /^resource\//i]];
const nameOf = (p: string) => p.split(/[\\/]/).pop()!, why = (e: unknown) => plain(e), plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
/** Opens a map, or unpacks a project and opens that. */
export async function openAny(ed: Editor, file?: string, ui?: Ui) {
  if (file && /\.bsp$/i.test(file)) { await ed.openCompiled(file, ui && ed.game ? () => ui.open({ id: 'project' }) : undefined); return; }
  if (file && /\.nut$/i.test(file)) { await ed.project.openScript(file); return; }
  if (file && /\.(vmt|vtf|mdl|pcf)$/i.test(file)) { await ed.project.openAsset(file); return; }
  if (file && /\.vpk$/i.test(file)) { await ed.project.openPackage(file); return; }
  if (file && /\.(qci?|cfg|txt|res|vdf|fgd|rad)$/i.test(file)) { await ed.project.openText(file); return; }
  // A sound that the game already plays opens as it is. Any other one is brought in first.
  if (file && /\.(wav|mp3|ogg|flac|m4a)$/i.test(file)) { if (/[\\/]sound[\\/].+\.(wav|mp3)$/i.test(file) && await window.api.asset(file).then((a) => !!a, () => false)) await ed.project.openAsset(file); else if (ui && ed.game) ui.open({ id: 'makefile', arg: { kind: 'sound', file } }); return; }
  if (file && /\.(glb|fbx|obj|smd)$/i.test(file)) { if (ui && ed.game) ui.open({ id: 'newmodel', arg: file }); return; }
  if (file && !/\.(mallet|zip)$/i.test(file)) { await ed.open(file); return; }
  try { const r = await window.api.importProject(file); if (!r) return; await ed.open(r.map); ed.say(r.left.length ? `Imported ${r.name}, without ${r.left.length === 1 ? r.left[0] : `${r.left.length} files`} that cannot be in a project.` : `Imported ${r.name}.`, r.left.length > 0); } catch (e) { ed.say('The project was not imported: ' + plain(e), true); }
}
export async function exportProject(ed: Editor) { try { await ed.project.flush(); if (ed.doc.dirty && !await ed.save()) return; const f = await window.api.exportProject(); if (f) ed.say(`Saved ${f.split(/[\\/]/).pop()}.`); } catch (e) { ed.say('The project was not exported: ' + plain(e), true); } }

export async function exportPackage(ed: Editor) { try { await ed.project.flush(); const f = await window.api.makePackage(); if (f) ed.say(`Saved ${f.split(/[\\/]/).pop()}.`, false, { name: 'Show in folder', run: () => void window.api.reveal(f) }); } catch (e) { ed.say('The package was not made: ' + plain(e), true); } }
/** The kinds of files that can be started from nothing besides scripts, materials and models. */
export const newItems = (ed: Editor, ui: Ui) => ([['sound', 'New sound…'], ['cues', 'New sound script…'], ['scapes', 'New soundscapes…'], ['effect', 'New effect file…']] as const).map(([kind, name]) => ({ name, off: !ed.game, run: () => ui.open({ id: 'makefile', arg: { kind } }) }));
/** The project's maps and everything made for them. */
export function Files({ ed, ui }: { ed: Editor; ui: Ui }) {
  const p = ed.project, q = p.query, [more, setMore] = useState(false), [row, setRow] = useState<string | null>(null), input = useRef<HTMLInputElement>(null);
  if (!p.info) return <div className="empty"><p className="none">This map is not in a project.</p><div className="stack"><Button icon={FolderPlus} disabled={!ed.game} onClick={() => ui.open({ id: 'project', arg: 'new' })}>New project…</Button><Button icon={PackageOpen} disabled={!ed.game} onClick={() => void openAny(ed)}>Import project…</Button><Button icon={FolderInput} disabled={!ed.game} onClick={() => ui.open({ id: 'project' })}>Turn this map into one…</Button></div></div>;
  const w = q.toLowerCase(), maps = p.maps.filter((m) => !w || m.path.toLowerCase().includes(w)), rows: ({ group: string } | { path: string })[] = [...(maps.length ? [{ group: 'Maps' }, ...maps.map((m) => ({ path: m.path }))] : []), ...GROUPS.flatMap(([group, is]) => { const l = p.files.filter((f) => is.test(f.path) && (!w || f.path.toLowerCase().includes(w) || p.scripts.get(f.path)?.text.toLowerCase().includes(w))); return l.length ? [{ group }, ...l.map((f) => ({ path: f.path }))] : []; })];
  const front = (path: string) => (p.at === null ? p.isOpen(path) : p.at === path);
  return <div className="project" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) void p.add([...e.dataTransfer.files]); }}>
    <div className="line pad"><Button icon={FilePlus2} onClick={() => ui.open({ id: 'newfile', arg: 'Script' })}>New script</Button><Button icon={FolderInput} onClick={() => input.current!.click()}>Add files…</Button>
      <MenuButton className="btn square plain" align="right" aria-label="More" title="More" open={more} setOpen={setMore} items={[{ name: 'New material…', run: () => ui.open({ id: 'newmaterial' }) }, { name: 'New model…', run: () => ui.open({ id: 'newmodel' }) }, ...newItems(ed, ui), { name: 'New map…', run: () => ui.open({ id: 'newfile', arg: 'Map' }) }, { name: 'Add a map…', run: () => void window.api.pickOpen().then((f) => { if (f) void p.bringMap(f); }) }, null, { name: 'Show in folder', run: () => void window.api.reveal(p.info!.map) }, { name: 'Export project…', run: () => void exportProject(ed) }, { name: 'Export as VPK…', tip: 'Packs the materials, models, sounds and scripts into one file that the game can load.', run: () => void exportPackage(ed) }]}><MoreHorizontal size={16} aria-hidden /></MenuButton>
      <input ref={input} type="file" multiple hidden onChange={(e) => { const l = [...e.target.files ?? []]; e.target.value = ''; if (l.length) void p.add(l); }} /></div>
    <div className="find padx"><Search size={14} aria-hidden /><input type="search" aria-label="Find a file" placeholder="Find a file" value={q} onChange={(e) => { p.query = e.target.value; ed.notify(); }} /></div>
    {rows.length ? <VList count={rows.length} row={32} render={(i) => { const r = rows[i]; return 'group' in r ? <h3 className="group">{r.group}</h3> : <div className="filerow" onContextMenu={(e) => { e.preventDefault(); setRow(r.path); }}><button type="button" className="file" aria-current={front(r.path)} title={r.path} onClick={() => void p.show(r.path)}><span>{nameOf(r.path)}</span>{p.unused.has(r.path) && <i title={p.maps.length > 1 ? 'None of the maps use this file.' : 'Nothing in the map uses this file.'}>Not used</i>}</button>
      <MenuButton className="btn square plain small" align="right" aria-label={`More for ${nameOf(r.path)}`} title="More" open={row === r.path} setOpen={(o) => setRow(o ? r.path : null)} items={[{ name: 'Show in folder', run: () => void window.api.reveal(p.placeOf(r.path)) }, { name: 'Delete', danger: true, off: p.isMap(r.path) && !!ed.openDoc(p.placeOf(r.path)), run: () => void p.remove(r.path) }]}><MoreHorizontal size={16} aria-hidden /></MenuButton></div>; }} /> : <p className="none pad">None found.</p>}
  </div>;
}
/** The files open in tabs. Each keeps its own undo and place while another is in front. */
export function FilePane({ ed, ui }: { ed: Editor; ui: Ui }) {
  const p = ed.project;
  return <div className="filepane" hidden={p.at === null || ed.prefsTab.front}>{[...p.tabs.values(), ...p.loose.values()].map((f) => <div key={(f.loose ? '' : p.info?.root ?? '') + f.path} className="filepage" hidden={f.path !== p.at}>{f.files ? <PackagePage ed={ed} path={f.path} files={f.files} /> : isAsset(f.path) ? <GamePage ed={ed} ui={ui} path={f.path} text={f.text} locked={f.locked} turn={f.turn} front={f.path === p.at && !ed.prefsTab.front} /> : <Page ed={ed} path={f.path} text={f.text} spot={f.spot} turn={f.turn} info={p.all} locked={f.locked} front={f.path === p.at && !ed.prefsTab.front} />}</div>)}</div>;
}
const Page = memo(function Page({ ed, path, text, spot, turn, info, locked, front }: { ed: Editor; locked?: boolean; front: boolean; path: string; text: string | null; spot?: number; turn: number; info: MapInfo }) {
  const p = ed.project;
  if (text === null) { const f = p.files.find((f) => f.path === path); return /\.(nut|txt|cfg)$/i.test(path) || !f ? null : <p className="none pad">{`${Math.max(1, Math.round(f.size / 1024)).toLocaleString()} KB`}</p>; }
  return <ScriptPage ed={ed} path={path} text={text} spot={spot} turn={turn} info={info} locked={locked} front={front} />;
});
/** Each kind of game file has a page, and the rest are shown as text. */
function GamePage(p: React.ComponentProps<typeof AssetPage>) {
  if (/\.(wav|mp3)$/i.test(p.path)) return <SoundPage {...p} />; if (/\.pcf$/i.test(p.path)) return <EffectPage {...p} />; if (isCues(p.path)) return <CuePage {...p} />; if (isScapes(p.path)) return <ScapePage {...p} />;
  return /\.(txt|res)$/i.test(p.path) ? p.text === null ? null : <ScriptPage ed={p.ed} path={p.path} text={p.text} turn={p.turn} info={p.ed.project.all} locked={p.locked} front={p.front} /> : <AssetPage {...p} />;
}
/** Scripts bring their own tools, which the code editor carries out. */
function ScriptPage({ ed, path, text, spot, turn, info, locked, front }: { ed: Editor; locked?: boolean; front: boolean; path: string; text: string; spot?: number; turn: number; info: MapInfo }) {
  const p = ed.project, plain = !/\.nut$/i.test(path), act = useRef<(id: string) => void>(() => {}), [busy, setBusy] = useState(false), [log, setLog] = useState<string | null>(null), says = /^resource\/(closecaption|subtitles)_.+\.txt$/i.test(path), model = /\.qc$/i.test(path);
  const build = async () => {
    setBusy(true); setLog(null);
    try { await p.flush(); const r = await window.api.buildModel(path), m = r.files.find((f) => f.endsWith('.mdl')); if (m) { ed.say(`Made ${m.replace(/^models\//, '')}.`); await p.openAsset(m); } else setLog(r.said.trim() || 'The model tool said nothing.'); } catch (e) { ed.say('The model was not made: ' + why(e), true); } setBusy(false);
  };
  const pack = async () => { try { const l = readCaptions(text), to = path.replace(/\.txt$/i, '.dat'); await window.api.writeAsset(to, packCaptions(l)); ed.say(`Built ${nameOf(to)} with ${l.length === 1 ? 'one caption' : `${l.length.toLocaleString()} captions`}.`); } catch (e) { ed.say('The captions were not built: ' + why(e), true); } };
  useTools(ed, path, [...(model ? [{ id: 'build', name: busy ? 'Building…' : 'Build', icon: Hammer, tip: 'Makes the model that this script describes, with the game\'s own tool, and opens it.', off: busy || !ed.game, run: () => void build() }] : []), ...(says ? [{ id: 'captions', name: 'Build', icon: Captions, tip: 'Writes the .dat file next to this one. That is the file the game reads captions from.', off: locked, run: () => void pack() }] : []), ...textTools(act, locked, !plain)]);
  return <><Suspense fallback={<p className="none pad">Loading…</p>}><Code value={text} onChange={(v) => p.type(path, v)} info={info} path={plain ? nameOf(path) : scriptKey(path)} plain={plain} locked={locked ? 'This file comes with the game, so it can only be read.' : undefined} at={spot} turn={turn} front={front} act={act} onEntity={(n) => void p.goTo(n)} onOpen={(n, at) => void p.openScript(n, at)} /></Suspense>
    {log !== null && <div className="toollog"><div className="line pad"><span className="grow bad">The model was not made.</span><Button small onClick={() => setLog(null)}>Close</Button></div><pre tabIndex={0} aria-label="What the model tool said">{log}</pre></div>}</>;
}
/** A new script can be for entities, which then run it. */
export interface ScriptFor { name: string; uids: number[] }
export function NewFile({ ed, kind, onClose }: { ed: Editor; kind: 'Script' | 'Map' | ScriptFor; onClose(): void }) {
  const own = typeof kind === 'object' ? kind : null, [name, setName] = useState(own?.name ?? '');
  const go = () => { onClose(); if (kind === 'Map') void ed.project.newMap(name); else void ed.project.newScript(name).then((n) => { if (n && own) ed.doc.edit('Add script', (t) => { for (const u of own.uids) { const e = t.get(u); if (e?.kind === 'entity') t.set(withKey(e, 'vscripts', n)); } }); }); };
  return <Dialog title={kind === 'Map' ? 'New map' : 'New script'} onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!name.trim()} onClick={go}>{kind === 'Map' ? 'Make map' : 'Make script'}</Button></>}><div className="rows"><Row label="Name" htmlFor="nname"><input id="nname" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { e.preventDefault(); go(); } }} /></Row></div></Dialog>;
}

/** Starts an empty project, or makes one out of the open map. */
export function MakeProject({ ed, fresh, onClose }: { ed: Editor; fresh?: boolean; onClose(): void }) {
  const [name, setName] = useState((ed.path || ed.sheet.name) && !fresh ? ed.fileName.replace(/\.\w+$/, '') : ''), [dir, setDir] = useState(ed.game?.mapDir ?? ''), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.select(); }, []);
  const go = async () => {
    setBusy(true); setBad('');
    if (fresh) { try { const r = await window.api.makeProject(dir, name, new Doc().text(), null); onClose(); await ed.open(r.map); ed.set('panel', 'files'); ed.say('Made the project.'); } catch (e) { setBad(plain(e)); setBusy(false); } return; }
    try { const r = await window.api.makeProject(dir, name, ed.mapText(), ed.path); await ed.adopt(r.map); onClose(); ed.set('panel', 'files'); ed.say(r.copied ? `Made the project and copied ${r.copied === 1 ? 'one file' : r.copied + ' files'} into it.${r.unsure ? UNSURE : ''}` : 'Made the project.', !!r.unsure && r.copied > 0); } catch (e) { setBad(plain(e)); setBusy(false); }
  };
  return <Dialog title={fresh ? 'New project' : 'Turn into project'} onClose={onClose} foot={<><span className="grow bad" role="alert">{bad}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" icon={fresh ? FolderPlus : FolderInput} disabled={!name.trim() || !dir || busy} onClick={() => void go()}>{busy ? (fresh ? 'Making project…' : 'Copying files…') : 'Make project'}</Button></>}><div className="rows">
    <Row label="Name" htmlFor="pname"><input id="pname" ref={box} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && !busy) void go(); }} /></Row>
    <Row label="Folder" tip="The project gets a folder of its own in here. The game's compilers can only work inside the game's own folder."><span className="grow path" title={dir}>{dir}</span><Button onClick={() => void window.api.pickFolder(dir).then((d) => { if (d) setDir(d); })}>Change…</Button></Row></div>
    {!fresh && <p>{ed.path ? 'Your original map stays where it is. From now on you will be editing the copy.' : 'The map is saved in the new folder.'}</p>}</Dialog>;
}
