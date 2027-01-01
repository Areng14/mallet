import { useEffect, useRef, useState } from 'react';
import { addCue } from '../core/cuefile';
import { writeDMX } from '../core/dmx';
import { addEffect, newFile } from '../core/effectedit';
import { addScape } from '../core/scapefile';
import { lengthOf, mono, readWave, type Wave, writeWave } from '../core/wave';
import type { Editor } from '../view/editor';
import { Button, Dialog, Row, Select } from './kit';
import { homeOf, plain } from './material';

const KINDS = { sound: ['sound', '.wav', 'sound'], cues: ['scripts', '.txt', 'sound script'], scapes: ['scripts', '.txt', 'soundscape file'], effect: ['particles', '.pcf', 'effect file'], text: ['', '.txt', 'text file'] } as const;
export type Kind = keyof typeof KINDS;
const tidy = (s: string) => s.toLowerCase().replace(/\\/g, '/').replace(/[^a-z0-9_\-/.]+/g, '_').replace(/\/+/g, '/').replace(/^\/|\/$/g, '').replace(/\.(wav|mp3|ogg|flac|m4a|txt|pcf|res)$/, '');
/** Any sound file as plain samples, at the speed the game mixes at. */
export async function decode(b: Uint8Array): Promise<Wave> {
  const w = readWave(b); if (w && [11025, 22050, 44100].includes(w.rate)) return w;
  try { const a = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(b.slice().buffer as ArrayBuffer); return { rate: 44100, loop: w?.loop != null ? Math.min(a.length - 1, Math.round(w.loop * 44100 / w.rate)) : null, channels: Array.from({ length: Math.min(2, a.numberOfChannels) }, (_, c) => a.getChannelData(c).slice()) }; } catch { throw new Error('This sound is in a form Mallet cannot read.'); }
}
/** Asks for a name and makes a file of some kind: an empty one, one from a file of this computer, or a copy. */
export function MakeFile({ ed, kind, file, from, onClose }: { ed: Editor; kind: Kind; /** A sound to start with. */ file?: string; from?: { path: string; body: () => Uint8Array } | null; onClose(): void }) {
  const [dir0, ext0, what] = KINDS[kind], dir = from ? from.path.split('/')[0].toLowerCase() : dir0, ext = kind === 'text' && from ? /\.\w+$/.exec(from.path)![0].toLowerCase() : ext0, home = homeOf(ed);
  const start = (n: string) => (kind === 'sound' ? `${home}/${n}` : kind === 'cues' ? n || `${home}_sounds` : kind === 'scapes' ? n || `soundscapes_${home}` : kind === 'effect' ? n || `${home}_effects` : n), base = (p: string) => tidy(p.split(/[\\/]/).pop()!);
  const [name, setName] = useState(from ? (kind === 'sound' ? start(base(from.path)) : `${home}_${base(from.path)}`) : start(file ? base(file) : '')), [src, setSrc] = useState(file ?? null), [near, setNear] = useState('place'), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), box = useRef<HTMLInputElement>(null);
  const to = tidy(name), wants = kind === 'sound' && !from, odd = kind === 'cues' && to && !/sound/.test(to.split('/').pop()!) ? 'The name needs the word sound in it, so the game and Mallet can find it.' : kind === 'scapes' && to && !/soundscape/.test(to.split('/').pop()!) ? 'The name needs the word soundscape in it, so the game and Mallet can find it.' : '', good = !!to && !/\/$/.test(name.trim()) && (!wants || !!src) && !odd;
  useEffect(() => { const b = box.current!; b.focus(); b.setSelectionRange(name.lastIndexOf('/') + 1, name.length); }, []);
  const pick = () => void window.api.pickSound().then((f) => { if (!f) return; setSrc(f); if (!name || /\/$/.test(name)) setName(start(base(f))); });
  const go = async () => {
    setBusy(true); setBad('');
    try {
      let body: Uint8Array;
      if (from) body = from.body(); else if (kind === 'sound') { const b = await window.api.readSound(src!); if (!b) throw new Error('This sound cannot be read.'); const w = await decode(b); if (!lengthOf(w)) throw new Error('This sound is empty.'); body = writeWave(near === 'place' ? mono(w) : w); }
      else if (kind === 'effect') body = writeDMX(addEffect(newFile(), to.split('/').pop()!).file); else body = new TextEncoder().encode(kind === 'cues' ? addCue('', `${home}.NewSound`) : kind === 'scapes' ? addScape('', `${home}.NewPlace`) : '');
      const path = `${dir}/${to}${ext}`; await window.api.writeAsset(path, body, true); onClose(); await ed.project.openAsset(path);
    } catch (e) { setBad(plain(e)); setBusy(false); }
  };
  return <Dialog title={from ? 'Make a copy' : `New ${what}`} onClose={onClose} foot={<><span className="grow bad" role="alert">{bad || odd}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good || busy} onClick={() => void go()}>{from ? 'Make copy' : `Make ${what}`}</Button></>}><div className="rows">
    {wants && <Row label="File" tip="A WAV, MP3, OGG, FLAC or M4A file. Mallet turns it into a WAV file that the game plays."><span className="grow path" title={src ?? undefined}>{src?.split(/[\\/]/).pop() ?? 'None'}</span><Button onClick={pick}>Choose…</Button></Row>}
    <Row label="Name" htmlFor="filename" tip={`The name inside the ${dir} folder.`}><input id="filename" ref={box} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && good && !busy) { e.preventDefault(); void go(); } }} /></Row>
    {wants && <Row label="Heard" htmlFor="filenear" tip="Only a sound with one channel can come from a place in the map. Music and wind keep both channels and are heard everywhere."><Select id="filenear" value={near} options={[['place', 'From its place'], ['all', 'Everywhere']]} onChange={setNear} /></Row>}
  </div></Dialog>;
}
