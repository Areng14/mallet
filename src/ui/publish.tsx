import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Camera, ImagePlus, Plus, Square, Upload } from 'lucide-react';
import { missing, ownTags, TAGS, withTags } from '../core/workshop';
import type { Editor } from '../view/editor';
import { pictureOf } from '../view/publishing';
import { Button, Dialog, Row, Segment, Select } from './kit';

const when = (t: number) => { const d = new Date(t), day = d.toDateString() === new Date().toDateString(); return day ? `today at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
const mb = (n: number) => `${Math.max(1, Math.round(n / 1e6))} MB`;

export function Publish({ ed, onClose, compile }: { ed: Editor; onClose(): void; compile(): void }) {
  const p = ed.publishing, file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [tag, setTag] = useState(''), [, again] = useState(0), [mine, setMine] = useState<string[]>([]); useSyncExternalStore(p.subscribe, p.now);
  useEffect(() => { p.watched = true; if (ed.path) void p.load(ed.path); return () => { p.watched = false; }; }, []);
  const d = p.draft, was = p.was, off = p.running || p.loading, why = d ? missing(d, was, !!p.bsp) ?? (ed.prefs.terms ? null : 'Accept the Workshop agreement.') : null, pic = d?.picture ?? (was?.picture || null);
  const take = async (f: () => Promise<Blob | string>) => { setBad(''); setBusy(true); try { p.set({ picture: await pictureOf(await f()) }); } catch { setBad('That picture could not be used.'); } setBusy(false); };
  const shot = () => take(async () => { const { newView, shoot } = await import('../mcp/shot'), v = newView('3d'), e = ed.eyes; v.eye = [...e.eye]; v.yaw = e.yaw; v.pitch = e.pitch; return 'data:image/jpeg;base64,' + await shoot(ed, v, true, false, 1600, { style: 'game' }); });
  // A tag of the user's own stays in the list when it is turned off, so that it can be turned on again.
  const own = [...new Set([...mine, ...ownTags(d?.tags ?? [])])], add = () => { if (!d || !tag.trim()) return; const l = withTags(d.tags, tag); setMine([...new Set([...own, ...ownTags(l)])]); setTag(''); p.set({ tags: l }); };
  const status = p.running ? `${p.step}${p.part >= 0 && p.part < 1 ? ` ${Math.round(p.part * 100)}%` : ''}…` : bad || p.error || (p.done?.terms ? 'Accept the Workshop agreement so that others can see the map.' : p.done?.text) || (d && !p.loading ? why ?? '' : '');
  return <Dialog title="Publish to Workshop" wide="wide" onClose={onClose} foot={<>
    <span className={`grow ${!p.running && (bad || p.error) ? 'bad' : p.done?.terms ? 'warn' : p.done && !p.running ? 'good' : ''}`} role="status">{status}</span>
    {p.done && !p.running && <Button onClick={() => void window.api.workshopPage(p.done!.terms ? null : p.done!.id)}>{p.done.terms ? 'Open agreement' : 'View page'}</Button>}
    {p.running ? <><Button title="The upload goes on, and you are told when it is done." onClick={onClose}>Keep editing</Button><Button kind="danger" icon={Square} onClick={() => void window.api.stopPublish()}>Stop</Button></>
      : p.error && !p.items ? <Button kind="primary" onClick={() => ed.path && void p.load(ed.path)}>Try again</Button>
      : <Button kind="primary" icon={Upload} disabled={!d || off || busy || !!why} title={why ?? undefined} onClick={() => void p.send()}>{was ? 'Update' : 'Publish'}</Button>}</>}>
    {!d ? <p className="none">{p.loading ? 'Asking Steam for your maps…' : ''}</p> : <fieldset className="publish" disabled={off}>
      <div className="rows">
        <div className="shotbox">{pic ? <img src={pic} alt="The map's picture" /> : <span className="none">No picture yet.</span>}</div>
        <div className="line"><Button icon={Camera} disabled={busy} title="Takes a picture of what the 3D view shows, the way the game draws it." onClick={() => void shot()}>Use 3D view</Button><Button icon={ImagePlus} disabled={busy} onClick={() => file.current!.click()}>Choose file…</Button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/bmp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(async () => f); }} /></div>
        {p.bsp ? <><Row label="Map file"><span className="value" title={p.bsp.name + '.bsp'}>{p.bsp.name}.bsp, {mb(p.bsp.size)}</span></Row><Row label="Compiled"><span className="value">{when(p.bsp.time)}</span></Row>{p.bsp.old && <p className="warn">The map was saved after this compile.</p>}</> : <Row label="Map file"><span className="value">Not compiled yet</span></Row>}
        {(!p.bsp || p.bsp.old) && <div className="line"><Button onClick={compile}>Compile…</Button></div>}
        {was && <label className="check" title="Players get the new map the next time they start the game. Turn this off to change only the details."><input type="checkbox" checked={d.map} disabled={!p.bsp} onChange={(e) => p.set({ map: e.target.checked })} />Send the compiled map</label>}
      </div>
      <div className="rows">
        <Row label="Item" htmlFor="w-i"><Select id="w-i" value={d.id} options={[['', 'New map'], ...(p.items ?? []).map((i) => [i.id, i.title || 'No title'] as [string, string])]} onChange={(v) => p.pick(v)} /></Row>
        <Row label="Title" htmlFor="w-t"><input id="w-t" spellCheck value={d.title} onChange={(e) => p.set({ title: e.target.value })} /></Row>
        <div className="row tall"><label htmlFor="w-d">Description</label><textarea id="w-d" className="notetext" spellCheck value={d.description} onChange={(e) => p.set({ description: e.target.value })} /></div>
        {was && <Row label="What is new" tip="Shown in the item's change notes." htmlFor="w-n"><input id="w-n" spellCheck value={d.note} onChange={(e) => p.set({ note: e.target.value })} /></Row>}
        <Row label="Visible to" htmlFor="w-v"><Select id="w-v" value={String(d.visible)} options={[['0', 'Everyone'], ['1', 'Friends'], ['2', 'Only me']]} onChange={(v) => p.set({ visible: Number(v) })} /></Row>
        <Row label="Made for"><Segment label="Made for" value={d.tags.includes('Cooperative') ? 'Cooperative' : 'Singleplayer'} options={[['Singleplayer', 'One player'], ['Cooperative', 'Co-op']]} onChange={(v) => p.set({ tags: [v, ...d.tags.filter((t) => t !== 'Singleplayer' && t !== 'Cooperative')] })} /></Row>
        <div className="row tall"><span className="dim">Tags</span><div className="tags">{[...TAGS, ...own].map((t) => <label key={t} className="check"><input type="checkbox" checked={d.tags.includes(t)} onChange={(e) => p.set({ tags: e.target.checked ? [...d.tags, t] : d.tags.filter((x) => x !== t) })} /><span title={t}>{t}</span></label>)}</div></div>
        <Row label="Own tag" htmlFor="w-o"><span className="line"><input id="w-o" className="grow" maxLength={200} value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} /><Button icon={Plus} disabled={!tag.trim()} onClick={add}>Add</Button></span></Row>
        <div className="line"><label className="check"><input type="checkbox" checked={ed.prefs.terms} onChange={(e) => { ed.set('terms', e.target.checked); again((n) => n + 1); }} />I accept the Steam Workshop agreement</label><button type="button" className="textlink" onClick={() => void window.api.workshopPage(null)}>Read it</button></div>
      </div>
    </fieldset>}
  </Dialog>;
}
