import { useEffect, useState } from 'react';
import type { Editor } from '../view/editor';
import { savePrefab } from '../view/prefabs';
import { Button, Combo, Dialog, Row } from './kit';

// A prefab in a folder is called "folder/name". A folder is there as long as something is in it.
export const folderOf = (name: string) => (name.includes('/') ? name.slice(0, name.indexOf('/')) : ''), shortOf = (name: string) => name.slice(name.indexOf('/') + 1);
const bad = (s: string) => /[\\/:*?"<>|]|^\.|\.$/.test(s);

function Ask({ title, was, busyText, go, onClose }: { title: string; was?: string; busyText: string; go(name: string): Promise<void>; onClose(): void }) {
  const [name, setName] = useState(was ? shortOf(was) : ''), [dir, setDir] = useState(was ? folderOf(was) : ''), [names, setNames] = useState<string[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState(''), n = name.trim(), d = dir.trim(), full = (d ? d + '/' : '') + n, taken = full.toLowerCase() !== was?.toLowerCase() && names.some((x) => x.toLowerCase() === full.toLowerCase()), wrong = bad(n) || bad(d), stop = !n || wrong || busy || (!!was && (taken || full === was));
  useEffect(() => { void window.api.prefabs().then((l) => setNames(l.map((p) => p.name))); }, []);
  const run = async () => { if (stop) return; setBusy(true); try { await go(full); onClose(); } catch (e) { setErr((e as Error).message.replace(/^Error invoking.*?Error: /, '')); setBusy(false); } };
  return <Dialog title={title} onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={stop} onClick={() => void run()}>{busy ? busyText : taken && !was ? 'Replace' : 'Save'}</Button></>}>
    <div className="rows"><Row label="Name" htmlFor="pf-n"><input id="pf-n" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !taken) void run(); }} /></Row>
      <Row label="Folder" tip="Pick a folder, or type a new name to make one. Leave it empty for no folder." htmlFor="pf-f"><Combo id="pf-f" value={dir} options={() => [...new Set(names.map(folderOf).filter(Boolean))].sort()} onCommit={setDir} /></Row></div>
    {wrong && <p className="error">{'Leave out \\ / : * ? " < > | and dots at the ends.'}</p>}{taken && <p className="note">A prefab with this name exists.</p>}{err && <p className="error">{err}</p>}
  </Dialog>;
}
export const SavePrefab = ({ ed, onClose }: { ed: Editor; onClose(): void }) => <Ask title="Save as prefab" busyText="Saving…" onClose={onClose} go={async (n) => { try { await savePrefab(ed, n); ed.say(`Saved ${shortOf(n)}.`); } finally { ed.redraw(); } }} />;
export const MovePrefab = ({ ed, name, onClose }: { ed: Editor; name: string; onClose(): void }) => <Ask title="Edit prefab" was={name} busyText="Saving…" onClose={onClose} go={async (n) => { ed.setTool('select'); await window.api.movePrefab(name, n); window.dispatchEvent(new Event('prefabs')); }} />;
