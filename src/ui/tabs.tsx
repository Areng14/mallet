import { useEffect, useRef, useState } from 'react';
import { AudioLines, Box, FileCode2, FileText, Image, Map as MapIcon, Package, Plus, Settings as Gear, Sparkles, X } from 'lucide-react';
import type { Editor, Sheet } from '../view/editor';
import { type Ui } from './commands';
import { type Item, MenuButton } from './kit';

export interface Tab { id: string; name: string; tip: string; icon: typeof X; front: boolean; unsaved: boolean; show(): void; close(): void }
const nameOf = (p: string) => p.split(/[\\/]/).pop()!;
const ICONS: [RegExp, typeof X][] = [[/\.(nut|qci?)$/i, FileCode2], [/\.mdl$/i, Box], [/\.(vmt|vtf)$/i, Image], [/\.(wav|mp3)$|scripts\/(.+\/)?[^/]*sound[^/]*\.txt$/i, AudioLines], [/\.pcf$/i, Sparkles], [/\.vpk$/i, Package]], iconOf = (f: string) => ICONS.find(([r]) => r.test(f))?.[1] ?? FileText;
/** The open maps, each project's scripts and textures after its last map. */
export function tabsOf(ed: Editor, ui: Ui): Tab[] {
  const p = ed.project, out: Tab[] = [], pref = ed.prefsTab;
  ed.sheets.forEach((s: Sheet, i) => {
    out.push({ id: `m${s.id}`, name: s.path ? nameOf(s.path) : s.name ?? 'Untitled', tip: s.path ?? s.name ?? 'Untitled', icon: MapIcon, front: s === ed.sheet && !ed.away, unsaved: s.doc.dirty, show: () => void ed.go(s), close: () => ui.close(s) });
    const root = s.root; if (!root || ed.sheets.slice(i + 1).some((x) => x.root === root)) return;
    for (const f of p.filesIn(root)) out.push({ id: `f${root}/${f}`, name: nameOf(f), tip: f, icon: iconOf(f), front: !pref.front && root === p.info?.root && p.at === f, unsaved: false,
      show: () => void (root === p.info?.root ? Promise.resolve() : ed.go(s)).then(() => p.show(f)), close: () => p.closeFile(root, f) });
  });
  for (const f of p.loose.values()) out.push({ id: 'l' + f.path, name: nameOf(f.path), tip: f.path.replace(/^game:/, ''), icon: iconOf(f.path), front: !pref.front && p.at === f.path, unsaved: false, show: () => p.front(f), close: () => p.closeTab(f.path) });
  if (pref.open) out.push({ id: 'settings', name: 'Settings', tip: 'Settings', icon: Gear, front: pref.front, unsaved: false, show: () => ed.showSettings(), close: () => ed.closeSettings() });
  return out;
}
export function Tabs({ ed, ui, add }: { ed: Editor; ui: Ui; add: (Item | null)[] }) {
  const l = tabsOf(ed, ui), at = l.findIndex((t) => t.front), [open, setOpen] = useState(false), list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [at, l.length]);
  const key = (e: React.KeyboardEvent, i: number) => { const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1; if (!l[n]) return; e.preventDefault(); e.stopPropagation(); l[n].show(); (list.current!.children[n].firstElementChild as HTMLElement).focus(); };
  return <div className="filetabs"><div className="tablist" role="tablist" aria-label="Open files" ref={list} onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY || e.deltaX; }}>
    {l.map((t, i) => <div key={t.id} role="presentation" className={`tab ${t.unsaved ? 'unsaved' : ''}`} onAuxClick={(e) => { if (e.button === 1) t.close(); }} onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}>
      <button type="button" role="tab" aria-selected={t.front} tabIndex={t.front ? 0 : -1} title={t.unsaved ? `${t.tip}\nNot saved` : t.tip} onClick={t.show} onKeyDown={(e) => key(e, i)}><t.icon size={14} aria-hidden /><span>{t.name}</span>{t.unsaved && <span className="sr">, not saved</span>}</button>
      <button type="button" className="shut" aria-label={`Close ${t.name}`} title="Close" onClick={t.close}><X size={14} aria-hidden /></button></div>)}
  </div><MenuButton className="btn square plain small" aria-label="New or open" title="New or open" open={open} setOpen={setOpen} items={add}><Plus size={16} aria-hidden /></MenuButton></div>;
}
