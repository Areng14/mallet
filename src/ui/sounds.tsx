import { useEffect, useMemo, useState } from 'react';
import { Pencil, Play, Search, Square } from 'lucide-react';
import { openCues } from '../core/cuefile';
import type { Editor } from '../view/editor';
import { Button, Dialog, match, Segment, VList } from './kit';

/** Every sound the game has, to listen to and pick. */
export function SoundBrowser({ ed, arg, onClose }: { ed: Editor; arg: { value: string; onPick(v: string): void }; onClose(): void }) {
  const a = ed.lib.audio, [ready, setReady] = useState(false), [kind, setKind] = useState<'scripts' | 'files'>(/\.(wav|mp3)$/i.test(arg.value) ? 'files' : 'scripts'), [q, setQ] = useState(''), [sel, setSel] = useState(arg.value.toLowerCase());
  useEffect(() => { void a.load().then(() => setReady(true)); return () => a.stop(); }, []);
  const list = useMemo(() => match(kind === 'files' ? ed.lib.sounds : [...a.cues.keys()].sort(), q), [ready, kind, q]);
  const file = !sel ? undefined : /\.(wav|mp3)$/i.test(sel) ? 'sound/' + sel : a.from.get(sel), edit = () => { onClose(); void ed.project.openAsset(file!).then(() => { if (file!.startsWith('sound/')) return; const f = ed.project.tab(file!), i = f?.text ? openCues(f.text)?.find((c) => c.name.toLowerCase() === sel)?.from : undefined; if (f && i !== undefined) { f.spot = i; f.turn++; ed.notify(); } }); };
  const play = (n: string) => { if (n) void a.play(n).then((m) => { if (m) ed.say(m, true); }); }, use = (n: string) => { arg.onPick(n); onClose(); }, step = (n: number) => { const i = Math.max(0, Math.min(list.length - 1, list.indexOf(sel) + n)); if (list[i]) { setSel(list[i]); play(list[i]); } };
  return <Dialog title="Sound browser" wide="huge" onClose={onClose} foot={<><span className="grow path" title={sel}>{sel}</span><Button icon={Play} disabled={!sel} onClick={() => play(sel)}>Play</Button><Button icon={Square} onClick={() => a.stop()}>Stop</Button><Button icon={Pencil} disabled={!file} title={kind === 'files' ? 'Opens this sound in a tab.' : 'Opens the script this sound is in, in a tab.'} onClick={edit}>Edit</Button><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!sel} onClick={() => use(sel)}>Use sound</Button></>}>
    <div className="line"><div className="find grow"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find a sound" placeholder={`Find in ${list.length.toLocaleString()} sounds`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); step(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); } else if (e.key === 'Enter' && sel) use(sel); }} /></div>
      <Segment<'scripts' | 'files'> label="Which sounds" value={kind} options={[['scripts', 'Game sounds'], ['files', 'Files']]} tips={{ scripts: 'Named sounds with their own volume and variations.', files: 'Single sound files.' }} onChange={setKind} /><label className="loud" title="How loud Mallet plays sounds. Maps do not change.">Volume<input type="range" min={0} max={1} step={0.05} value={ed.prefs.volume} onChange={(e) => ed.set('volume', Number(e.target.value))} /></label></div>
    <div className="fill">{list.length ? <VList count={list.length} row={32} focus={list.indexOf(sel)} render={(i) => <button type="button" className="step" aria-current={list[i] === sel} title={list[i]} onClick={() => { setSel(list[i]); play(list[i]); }} onDoubleClick={() => use(list[i])}>{list[i]}</button>} /> : <p className="none">{ready ? 'None found.' : 'Loading…'}</p>}</div>
  </Dialog>;
}
