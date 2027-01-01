import { useEffect, useMemo, useState } from 'react';
import { FolderInput, FolderOpen, PackageOpen, Search, SquareArrowOutUpRight } from 'lucide-react';
import type { PackageFile } from '../api';
import type { Editor } from '../view/editor';
import { isAsset } from '../view/project';
import { useTools } from './filetools';
import { match, VList } from './kit';
import { plain } from './material';

const size = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024)).toLocaleString()} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** What is inside a .vpk file. */
export function PackagePage({ ed, path, files }: { ed: Editor; path: string; files: PackageFile[] }) {
  const [q, setQ] = useState(''), [sel, setSel] = useState<ReadonlySet<string>>(new Set()), [last, setLast] = useState(-1), [busy, setBusy] = useState(false), names = useMemo(() => files.map((f) => f.path), [files]), sizes = useMemo(() => new Map(files.map((f) => [f.path, f.size])), [files]), list = useMemo(() => match(names, q), [names, q]);
  useEffect(() => { setSel(new Set()); setLast(-1); }, [files]);
  const one = sel.size === 1 ? [...sel][0] : null, open = (n: string) => { if (isAsset(n)) void ed.project.openAsset(n); else ed.say('Mallet has no page for this kind of file. Extract it to open it elsewhere.', true); };
  const pick = (i: number, e: React.MouseEvent) => { const n = list[i]; if (e.shiftKey && last >= 0) setSel(new Set([...(e.ctrlKey ? sel : []), ...list.slice(Math.min(i, last), Math.max(i, last) + 1)])); else { if (e.ctrlKey) { const s = new Set(sel); if (!s.delete(n)) s.add(n); setSel(s); } else setSel(new Set([n])); setLast(i); } };
  const out = (l: string[], mine: boolean) => { setBusy(true); void window.api.unpack(path, l, mine).then((r) => { if (!r) return; const n = r.made === 1 ? 'one file' : `${r.made.toLocaleString()} files`; ed.say(`${r.made ? `${mine ? 'Added' : 'Saved'} ${n}${mine ? ' to the project' : ''}` : mine ? 'Nothing was added' : 'Nothing was saved'}.${r.left ? ` ${r.left === 1 ? 'One was' : `${r.left.toLocaleString()} were`} left out, because ${mine ? 'the project already has it or cannot hold it' : 'its name cannot be used here'}.` : ''}`, r.left > 0, mine ? undefined : { name: 'Show in folder', run: () => void window.api.reveal(r.dir) }); }).catch((e) => ed.say('The files were not taken out: ' + plain(e), true)).finally(() => setBusy(false)); };
  useTools(ed, path, [{ id: 'open', name: 'Open', icon: SquareArrowOutUpRight, tip: 'Opens the selected file in a tab. If the game has a file with the same name, the game\'s is shown.', off: !one || !isAsset(one), run: () => open(one!) }, { id: 'add', name: 'To project', icon: FolderInput, tip: 'Copies the selected files into the project, so they ship with the map.', off: busy || !sel.size || !ed.project.info, run: () => out([...sel], true) },
    { id: 'some', name: 'Extract', icon: FolderOpen, tip: 'Saves the selected files in a folder that you choose.', off: busy || !sel.size, run: () => out([...sel], false) }, { id: 'all', name: 'Extract all', icon: PackageOpen, tip: 'Saves every file of this package in a folder that you choose.', off: busy || !names.length, run: () => out(names, false) }]);
  return <div className="matpage packpage"><div className="line pad"><div className="find grow"><Search size={14} aria-hidden /><input type="search" aria-label="Find a file" placeholder={`Find in ${names.length.toLocaleString()} files`} value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
    {list.length ? <VList count={list.length} row={32} render={(i) => <button type="button" className="step packrow" aria-pressed={sel.has(list[i])} title={list[i]} onClick={(e) => pick(i, e)} onDoubleClick={() => open(list[i])}><span>{list[i]}</span><span>{size(sizes.get(list[i]) ?? 0)}</span></button>} /> : <p className="none pad">None found.</p>}</div>;
}
