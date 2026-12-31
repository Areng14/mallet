import { useState } from 'react';
import { ArrowDown, ArrowUp, BoxSelect, ClipboardPaste, Combine, Copy, CopyPlus, Crosshair, Eye, EyeOff, File, FlipHorizontal2, FlipVertical2, FolderOpen, Grid3x3, Group, GripVertical, Hammer, Lock, type LucideIcon, Map, Maximize, Minus, Move3d, Package, PackageOpen, Pencil, Play, Plus, Redo2, RotateCcw, RotateCw, Ruler, Save, Search, Settings, Shapes, SquareDashedBottom, Trash2, TriangleAlert, Undo2, Ungroup, Workflow, Wrench } from 'lucide-react';
import type { Editor } from '../view/editor';
import type { Cmd } from './commands';
import { Button, Dialog, IconButton } from './kit';
import { TOOLS } from './rail';

/** Only Portal 2 and games made from it have these. */
const hasFizzlers = (ed: Editor) => ed.lib.hasMaterial('effects/fizzler_center');
type Cmds = Record<string, (Cmd | null)[]>;
/** One button of the toolbar: a tool, or any command. */
export interface Part { id: string; name: string; icon: LucideIcon; tip?: string; keys?: string; cmd?: Cmd; tool?: (typeof TOOLS)[number][0] }
const ICONS: Record<string, LucideIcon> = { undo: Undo2, redo: Redo2, save: Save, open: FolderOpen, new: File, copy: Copy, paste: ClipboardPaste, twin: Copy, dup: CopyPlus, delete: Trash2, group: Group, ungroup: Ungroup, all: BoxSelect, carve: Shapes, hollow: SquareDashedBottom, merge: Combine, transform: Move3d, aim: Crosshair, rotl: RotateCcw, rotr: RotateCw, flipx: FlipHorizontal2, flipy: FlipVertical2, flipz: FlipVertical2, drop: ArrowDown, raise: ArrowUp, saveprefab: Package, prefabs: Package, instance: Package, collapse: PackageOpen, hide: EyeOff, hideo: EyeOff, show: Eye, lockit: Lock, lock: Lock, frame: Maximize, big: Maximize, grid: Grid3x3, snap: Grid3x3, compile: Hammer, playhere: Play, area: BoxSelect, measure: Ruler, graph: Workflow, links: Workflow, problems: TriangleAlert, settings: Settings, palette: Search, props: Pencil };
const MENU: Record<string, LucideIcon> = { File, Edit: Pencil, Shape: Shapes, Tools: Wrench, View: Eye, Map };
/** The everyday tools. The others are in the Tools menu and under More tools. */
const usual = (): string[] => ['select', 'entity', 'brush', 'face', 'overlay', 'clip', 'vertex', 'sculpt'].map((t) => 'tool-' + t);
/** Everything the toolbar can hold, tools first. */
export function partsOf(cmds: Cmds, keys: Record<string, string>, ed: Editor): Map_ {
  const out: Map_ = new globalThis.Map(TOOLS.filter(([t]) => t !== 'barrier' || hasFizzlers(ed)).map(([t, name, icon, tip]) => ['tool-' + t, { id: 'tool-' + t, name, icon, tip, keys: keys[t], tool: t }]));
  for (const [menu, l] of Object.entries(cmds)) for (const c of l) if (c?.id && !out.has(c.id)) out.set(c.id, { id: c.id, name: c.name.replace('…', ''), icon: ICONS[c.id] ?? MENU[menu] ?? Shapes, keys: c.keys, cmd: c });
  return out;
}
type Map_ = globalThis.Map<string, Part>;
/** What is on the toolbar now, in order. */
export const shownOf = (ed: Editor, parts: Map_) => (ed.prefs.rail ?? usual()).flatMap((id) => parts.get(id) ?? []);

/** Choosing what is on the toolbar, and in which order. Changes show at once. */
export function EditToolbar({ ed, parts, onClose }: { ed: Editor; parts: Map_; onClose(): void }) {
  const on = shownOf(ed, parts), have = new Set(on.map((p) => p.id)), [q, setQ] = useState(''), [held, setHeld] = useState<string | null>(null), [over, setOver] = useState<number | null>(null);
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), rest = [...parts.values()].filter((p) => !have.has(p.id) && w.every((x) => p.name.toLowerCase().includes(x)));
  const set = (l: string[]) => ed.set('rail', l.join() === usual().join() ? null : l), ids = on.map((p) => p.id);
  /** Puts one at a place in the list, wherever it was before. */
  const put = (id: string, at: number) => { const was = ids.indexOf(id), l = ids.filter((x) => x !== id); l.splice(was >= 0 && was < at ? at - 1 : at, 0, id); set(l); };
  const off = (id: string) => set(ids.filter((x) => x !== id)), end = () => { setHeld(null); setOver(null); };
  const where = (e: React.DragEvent, i: number) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY > r.top + r.height / 2 ? i + 1 : i; };
  const row = (p: Part, i: number | null) => <li key={p.id} draggable data-line={i !== null && held && over === i ? 'top' : i !== null && held && over === i + 1 && i === on.length - 1 ? 'end' : undefined} data-held={held === p.id || undefined}
    onDragStart={(e) => { e.dataTransfer.setData('text/plain', p.name); e.dataTransfer.effectAllowed = 'move'; setHeld(p.id); }} onDragEnd={end} onDragOver={i === null ? undefined : (e) => { e.preventDefault(); e.stopPropagation(); setOver(where(e, i)); }} onDrop={i === null ? undefined : (e) => { e.preventDefault(); e.stopPropagation(); if (held) put(held, where(e, i)); end(); }}>
    <GripVertical size={14} aria-hidden /><p.icon size={16} aria-hidden /><span className="grow" title={p.name}>{p.name}</span>
    {i !== null ? <><IconButton icon={ArrowUp} label={`Move ${p.name} up`} className="plain" disabled={!i} onClick={() => put(p.id, i - 1)} /><IconButton icon={ArrowDown} label={`Move ${p.name} down`} className="plain" disabled={i === on.length - 1} onClick={() => put(p.id, i + 2)} /><IconButton icon={Minus} label={`Take ${p.name} off the toolbar`} className="plain" onClick={() => off(p.id)} /></>
      : <IconButton icon={Plus} label={`Add ${p.name} to the toolbar`} className="plain" onClick={() => set([...ids, p.id])} />}</li>;
  return <Dialog title="Edit toolbar" wide="wide" onClose={onClose} foot={<><Button icon={RotateCcw} disabled={!ed.prefs.rail} onClick={() => ed.set('rail', null)}>Restore usual</Button><span className="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
    <div className="barlists"><section><h3>Toolbar</h3><ul aria-label="Toolbar" onDragOver={(e) => { e.preventDefault(); setOver(on.length); }} onDrop={(e) => { e.preventDefault(); if (held) put(held, on.length); end(); }}>{on.map(row)}{!on.length && <li className="none">Empty.</li>}</ul></section>
      <section><div className="line"><h3>Extra tools</h3><div className="find grow"><Search size={14} aria-hidden /><input type="search" aria-label="Find a tool or command" placeholder="Find a tool or command" value={q} onChange={(e) => setQ(e.target.value)} /></div></div><ul aria-label="Extra tools" onDragOver={(e) => { e.preventDefault(); setOver(null); }} onDrop={(e) => { e.preventDefault(); if (held) off(held); end(); }}>{rest.map((p) => row(p, null))}{!rest.length && <li className="none">None found.</li>}</ul></section></div>
  </Dialog>;
}
