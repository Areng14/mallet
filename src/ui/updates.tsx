import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateState } from '../api';
import type { Editor } from '../view/editor';
import type { Ui } from './commands';
import { Button, Row } from './kit';

const restart = (ed: Editor, ui: Ui) => ui.guard(() => void window.api.restartToUpdate(ed.path));
/** Says once that a new version is ready. */
export function sayUpdates(ed: Editor, ui: Ui) {
  let said = ''; const hear = (s: UpdateState) => { if (s.step === 'ready' && s.next && said !== s.next) { said = s.next; ed.say(`Mallet ${s.next} is ready.`, false, { name: 'Restart', run: () => restart(ed, ui) }); } };
  void window.api.updates().then(hear); return window.api.onUpdate(hear);
}
/** What the updater is doing now. */
function useUpdates() {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => { void window.api.updates().then(setS); return window.api.onUpdate(setS); }, []);
  return s;
}
/** Stays in the top bar for as long as a new version waits. */
export function UpdateButton({ ed, ui }: { ed: Editor; ui: Ui }) {
  const s = useUpdates(); if (s?.step !== 'ready' || !s.next) return null;
  return <Button small icon={Download} title={`Closes Mallet, updates it from ${s.version} to ${s.next} and opens it again. It asks about unsaved maps first.`} onClick={() => restart(ed, ui)}>{`Update to ${s.next}`}</Button>;
}
/** Which version this is, and what is new. */
export function Updates({ ed, ui }: { ed: Editor; ui: Ui }) {
  const s = useUpdates(); if (!s) return null;
  const words = s.problem ?? { none: '', idle: '', checking: 'Checking…', latest: 'This is the newest version.', loading: `Downloading version ${s.next}, ${Math.floor(s.part * 100)}%`, ready: `Version ${s.next} is ready.` }[s.step];
  return <>
    <Row label="Version"><div className="line"><span className="grow">{s.version}</span>
      {s.step !== 'none' && (s.step === 'ready' ? <Button onClick={() => restart(ed, ui)}>Restart and update</Button> : <Button disabled={s.step !== 'idle' && s.step !== 'latest'} onClick={() => void window.api.checkUpdates()}>Check for updates</Button>)}
      <span className={s.problem ? 'bad' : ''} role="status">{words}</span></div></Row>
    {s.step !== 'none' && <label className="check" title="Mallet downloads new versions from GitHub and puts them in place when you close it. AI apps that use Mallet have to be restarted after that."><input type="checkbox" checked={ed.prefs.updates} onChange={(e) => ed.set('updates', e.target.checked)} />Update by itself</label>}
  </>;
}
