import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { Brush, FilePlus2, FolderInput, FolderPlus, MoreHorizontal, PackageOpen, Search } from 'lucide-react';
import { Doc } from '../core/doc';
import { withKey } from '../core/model';
import type { Editor } from '../view/editor';
import { UNSURE } from '../view/project';
import type { Ui } from './commands';
import { Thumb } from './browsers';
import { type MapInfo, scriptKey } from '../script/check';
import { Button, Dialog, MenuButton, Row, VList } from './kit';

/** The code editor is big, so it is only loaded with the first script. */
const Code = lazy(() => import('./code'));
const GROUPS: [string, RegExp][] = [['Scripts', /^scripts\//i], ['Materials', /^materials\/.*\.vmt$/i], ['Models', /^models\/.*\.mdl$/i], ['Sounds', /^sound\//i], ['Particles', /^particles\//i], ['Instances', /^instances\//i]];
const nameOf = (p: string) => p.split('/').pop()!, plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
/** Opens a map, or unpacks a project and opens that. */
export async function openAny(ed: Editor, file?: string) {
  if (file && /\.nut$/i.test(file)) { await ed.project.openScript(file); return; }
  if (file && !/\.(mallet|zip)$/i.test(file)) { await ed.open(file); return; }
  try { const r = await window.api.importProject(file); if (!r) return; await ed.open(r.map); ed.say(r.left.length ? `Imported ${r.name}, without ${r.left.length === 1 ? r.left[0] : `${r.left.length} files`} that cannot be in a project.` : `Imported ${r.name}.`, r.left.length > 0); } catch (e) { ed.say('The project was not imported: ' + plain(e), true); }
}
export async function exportProject(ed: Editor) { try { await ed.project.flush(); if (ed.doc.dirty && !await ed.save()) return; const f = await window.api.exportProject(); if (f) ed.say(`Saved ${f.split(/[\\/]/).pop()}.`); } catch (e) { ed.say('The project was not exported: ' + plain(e), true); } }

/** The project's maps and everything made for them. */
export function Files({ ed, ui }: { ed: Editor; ui: Ui }) {
  const p = ed.project, q = p.query, [more, setMore] = useState(false), [row, setRow] = useState<string | null>(null), input = useRef<HTMLInputElement>(null);
  if (!p.info) return <div className="empty"><p className="none">This map is not in a project.</p><div className="stack"><Button icon={FolderPlus} disabled={!ed.game} onClick={() => ui.open({ id: 'project', arg: 'new' })}>New project…</Button><Button icon={PackageOpen} disabled={!ed.game} onClick={() => void openAny(ed)}>Import project…</Button><Button icon={FolderInput} disabled={!ed.game} onClick={() => ui.open({ id: 'project' })}>Turn this map into one…</Button></div></div>;
  const w = q.toLowerCase(), maps = p.maps.filter((m) => !w || m.path.toLowerCase().includes(w)), rows: ({ group: string } | { path: string })[] = [...(maps.length ? [{ group: 'Maps' }, ...maps.map((m) => ({ path: m.path }))] : []), ...GROUPS.flatMap(([group, is]) => { const l = p.files.filter((f) => is.test(f.path) && (!w || f.path.toLowerCase().includes(w) || p.scripts.get(f.path)?.text.toLowerCase().includes(w))); return l.length ? [{ group }, ...l.map((f) => ({ path: f.path }))] : []; })];
  const front = (path: string) => (p.at === null ? p.isOpen(path) : p.at === path);
  return <div className="project" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) void p.add([...e.dataTransfer.files]); }}>
    <div className="line pad"><Button icon={FilePlus2} onClick={() => ui.open({ id: 'newfile', arg: 'Script' })}>New script</Button><Button icon={FolderInput} onClick={() => input.current!.click()}>Add files…</Button>
      <MenuButton className="btn square plain" align="right" aria-label="More" title="More" open={more} setOpen={setMore} items={[{ name: 'New map…', run: () => ui.open({ id: 'newfile', arg: 'Map' }) }, { name: 'Add a map…', run: () => void window.api.pickOpen().then((f) => { if (f) void p.bringMap(f); }) }, null, { name: 'Show in folder', run: () => void window.api.reveal(p.info!.map) }, { name: 'Export project…', run: () => void exportProject(ed) }]}><MoreHorizontal size={16} aria-hidden /></MenuButton>
      <input ref={input} type="file" multiple hidden onChange={(e) => { const l = [...e.target.files ?? []]; e.target.value = ''; if (l.length) void p.add(l); }} /></div>
    <div className="find padx"><Search size={14} aria-hidden /><input type="search" aria-label="Find a file" placeholder="Find a file" value={q} onChange={(e) => { p.query = e.target.value; ed.notify(); }} /></div>
    {rows.length ? <VList count={rows.length} row={32} render={(i) => { const r = rows[i]; return 'group' in r ? <h3 className="group">{r.group}</h3> : <div className="filerow" onContextMenu={(e) => { e.preventDefault(); setRow(r.path); }}><button type="button" className="file" aria-current={front(r.path)} title={r.path} onClick={() => void p.show(r.path)}><span>{nameOf(r.path)}</span>{p.unused.has(r.path) && <i title={p.maps.length > 1 ? 'None of the maps use this file.' : 'Nothing in the map uses this file.'}>Not used</i>}</button>
      <MenuButton className="btn square plain small" align="right" aria-label={`More for ${nameOf(r.path)}`} title="More" open={row === r.path} setOpen={(o) => setRow(o ? r.path : null)} items={[{ name: 'Show in folder', run: () => void window.api.reveal(p.placeOf(r.path)) }, { name: 'Delete', danger: true, off: p.isMap(r.path) && !!ed.openDoc(p.placeOf(r.path)), run: () => void p.remove(r.path) }]}><MoreHorizontal size={16} aria-hidden /></MenuButton></div>; }} /> : <p className="none pad">None found.</p>}
  </div>;
}
/** The files open in tabs. Each keeps its own undo and place while another is in front. */
export function FilePane({ ed }: { ed: Editor }) {
  const p = ed.project;
  return <div className="filepane" hidden={p.at === null}>{[...p.tabs.values(), ...p.loose.values()].map((f) => <div key={(f.loose ? '' : p.info?.root ?? '') + f.path} className="filepage" hidden={f.path !== p.at}><Page ed={ed} path={f.path} text={f.text} spot={f.spot} turn={f.turn} info={p.all} locked={f.locked} front={f.path === p.at && !ed.prefsTab.front} /></div>)}</div>;
}
const Page = memo(function Page({ ed, path, text, spot, turn, info, locked, front }: { ed: Editor; locked?: boolean; front: boolean; path: string; text: string | null; spot?: number; turn: number; info: MapInfo }) {
  const p = ed.project, mat = /^materials\/(.*)\.vmt$/i.exec(path)?.[1];
  if (mat) return <><div className="line pad"><Button icon={Brush} onClick={() => { p.leave(); ed.useMaterial(mat); ed.setTool('face'); }}>Use texture</Button></div><div className="bigthumb"><Thumb ed={ed} name={mat.toLowerCase()} /></div></>;
  if (text === null) { const f = p.files.find((f) => f.path === path); return /\.(nut|txt|cfg)$/i.test(path) || !f ? null : <p className="none pad">{`${Math.max(1, Math.round(f.size / 1024)).toLocaleString()} KB`}</p>; }
  const plain = !/\.nut$/i.test(path);
  return <Suspense fallback={<p className="none pad">Loading…</p>}><Code value={text} onChange={(v) => p.type(path, v)} info={info} path={plain ? nameOf(path) : scriptKey(path)} plain={plain} locked={locked ? 'This script comes with the game, so it can only be read.' : undefined} at={spot} turn={turn} front={front} onEntity={(n) => void p.goTo(n)} onOpen={(n, at) => void p.openScript(n, at)} /></Suspense>;
});
/** A new script can be for entities, which then run it. */
export interface ScriptFor { name: string; uids: number[] }
export function NewFile({ ed, kind, onClose }: { ed: Editor; kind: 'Script' | 'Map' | ScriptFor; onClose(): void }) {
  const own = typeof kind === 'object' ? kind : null, [name, setName] = useState(own?.name ?? '');
  const go = () => { onClose(); if (kind === 'Map') void ed.project.newMap(name); else void ed.project.newScript(name).then((n) => { if (n && own) ed.doc.edit('Add script', (t) => { for (const u of own.uids) { const e = t.get(u); if (e?.kind === 'entity') t.set(withKey(e, 'vscripts', n)); } }); }); };
  return <Dialog title={kind === 'Map' ? 'New map' : 'New script'} onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!name.trim()} onClick={go}>{kind === 'Map' ? 'Make map' : 'Make script'}</Button></>}><div className="rows"><Row label="Name" htmlFor="nname"><input id="nname" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { e.preventDefault(); go(); } }} /></Row></div></Dialog>;
}

/** Starts an empty project, or makes one out of the open map. */
export function MakeProject({ ed, fresh, onClose }: { ed: Editor; fresh?: boolean; onClose(): void }) {
  const [name, setName] = useState(ed.path && !fresh ? ed.fileName.replace(/\.\w+$/, '') : ''), [dir, setDir] = useState(ed.game?.mapDir ?? ''), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), box = useRef<HTMLInputElement>(null);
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
