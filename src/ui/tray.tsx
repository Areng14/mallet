import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { PrefabFile } from '../api';
import type { Editor } from '../view/editor';
import { isStock } from '../core/stock';
import { pictureOf } from '../view/ghost';
import { Button, IconButton } from './kit';
import { folderOf, MovePrefab, shortOf } from './prefabs';

/** What is dragged from the panel into a view. */
export const CARRIED = 'text/mallet-prefab';
/** Saved pieces along the bottom of the map. Click one or drag it into a view. */
export function Tray({ ed, onSave }: { ed: Editor; onSave(): void }) {
  const [l, setL] = useState<PrefabFile[] | null>(null), [q, setQ] = useState(''), [dir, setDir] = useState(''), [over, setOver] = useState<string | null>(null), [edit, setEdit] = useState(''), box = useRef<HTMLElement>(null), held = ed.tool.id === 'prefab' ? ed.tools.prefab.name : '';
  useEffect(() => {
    let on = true, n = 0;
    const load = async () => {
      const turn = ++n, all = await window.api.prefabs(); if (!on || turn !== n) return; setL(all);
      for (const p of all) if (!p.picture && on && turn === n) try { const picture = await pictureOf(ed.gl!, ed.lib, await window.api.readPrefab(p.name)); await window.api.savePrefab(p.name, null, picture); if (on) setL((x) => x!.map((y) => (y.name === p.name ? { ...y, picture } : y))); ed.redraw(); } catch { /* shown without a picture */ }
    };
    const again = () => void load(); again(); window.addEventListener('prefabs', again); return () => { on = false; window.removeEventListener('prefabs', again); };
  }, []);
  const all = l ?? [], dirs = [...new Set(all.map((p) => folderOf(p.name)).filter(Boolean))].sort((a, b) => a.localeCompare(b)), at = dirs.includes(dir) ? dir : '';
  const show = all.filter((p) => (!at || folderOf(p.name) === at) && p.name.toLowerCase().includes(q.toLowerCase())), set = (h: number) => ed.set('tray', { open: true, high: Math.round(Math.max(136, Math.min(h, innerHeight * 0.6))) });
  const use = (name: string) => ed.tools.prefab.use(name).catch((e) => ed.say((e as Error).message, true));
  const drop = async () => { const name = held; ed.setTool('select'); await window.api.dropPrefab(name); setL((x) => x!.filter((p) => p.name !== name)); ed.say('Prefab moved to the Recycle Bin.'); };
  const into = async (name: string, to: string) => { if (folderOf(name) === to || isStock(name) || isStock(to)) return; ed.setTool('select'); try { await window.api.movePrefab(name, (to ? to + '/' : '') + shortOf(name)); } catch (e) { ed.say((e as Error).message, true); } window.dispatchEvent(new Event('prefabs')); };
  const folder = (d: string, name: string, n: number) => <button type="button" key={d} aria-pressed={at === d} data-over={over === d || undefined} title={d ? `${name}\nDrop a prefab here to move it into this folder.` : 'Drop a prefab here to take it out of its folder.'} onClick={() => setDir(d)} onDragOver={(e) => { if (e.dataTransfer.types.includes(CARRIED)) { e.preventDefault(); setOver(d); } }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(null); void into(e.dataTransfer.getData(CARRIED), d); }}><span className="grow">{name}</span><span>{n}</span></button>;
  return <section ref={box} className="tray" aria-label="Prefabs" style={{ height: ed.prefs.tray.high }}>
    <div className="edge flat" role="separator" aria-orientation="horizontal" aria-label="Panel height" tabIndex={0} title="Drag to resize" onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) set(box.current!.getBoundingClientRect().bottom - e.clientY); }} onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? 16 : e.key === 'ArrowDown' ? -16 : 0; if (d) { e.preventDefault(); e.stopPropagation(); set(ed.prefs.tray.high + d); } }} />
    <div className="line"><h3>Prefabs</h3><div className="find"><Search size={14} aria-hidden /><input type="search" aria-label="Find a prefab" placeholder="Find a prefab" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && show[0]) { e.currentTarget.blur(); void use(show[0].name); } }} /></div><span className="grow" /><Button icon={Plus} disabled={!ed.doc.selection.size} onClick={onSave}>Save selection</Button><IconButton icon={Pencil} label={held ? `Rename or move ${shortOf(held)}` : 'Rename or move the picked prefab'} disabled={!held || isStock(held)} onClick={() => setEdit(held)} /><IconButton icon={Trash2} label={held ? `Delete ${shortOf(held)}` : 'Delete the picked prefab'} disabled={!held || isStock(held)} onClick={() => void drop()} /><IconButton icon={X} label="Close" className="plain" onClick={() => ed.set('tray', { ...ed.prefs.tray, open: false })} /></div>
    <div className="shelf">{dirs.length > 0 && <div className="folders" role="group" aria-label="Folders">{folder('', 'All', all.length)}{dirs.map((d) => folder(d, d, all.filter((p) => folderOf(p.name) === d).length))}</div>}
    <div className="prefabs">{l && !show.length ? <p className="none">{l.length ? 'None found.' : 'No prefabs yet.'}</p> : show.map((p) => <button type="button" key={p.name} draggable aria-pressed={p.name === held} title={`${shortOf(p.name)}\nClick it and then click in a view, or drag it there.`} onClick={() => (p.name === held ? ed.setTool('select') : void use(p.name))}
      onDragStart={(e) => { e.dataTransfer.setData(CARRIED, p.name); e.dataTransfer.effectAllowed = 'copy'; void use(p.name); }} onDragEnd={(e) => { if (e.dataTransfer.dropEffect === 'none') ed.setTool('select'); }}>{p.picture ? <img src={p.picture} alt="" draggable={false} /> : <span className="blank" />}<span>{shortOf(p.name)}</span></button>)}</div></div>
    {edit && <MovePrefab ed={ed} name={edit} onClose={() => setEdit('')} />}
  </section>;
}
