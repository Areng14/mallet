import { useEffect, useLayoutEffect } from 'react';
import { Copy, Save } from 'lucide-react';
import { Button, Dialog, IconButton, Row } from '../ui/kit';
import type { AiApp } from '../api';
import type { Editor } from '../view/editor';
import { claudeFor } from './host';
import { AiLogo } from './logos';

const names = (l: string[]) => (l.length < 2 ? l[0] : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const status = (c: ReturnType<typeof claudeFor>) => (!c.on ? 'Off' : !c.connected.length ? 'Waiting for an AI app' : c.busy ? `${c.who} is working` : `${names(c.connected)} connected`);
const APPS: [AiApp, string, string][] = [
  ['code', 'Claude Code', 'Claude in a terminal, an editor or the Code tab.'], ['desktop', 'Claude Desktop', 'The Claude app for Windows.'], ['chatgpt', 'ChatGPT', 'The ChatGPT app for Windows and Codex. ChatGPT Classic cannot connect.'],
  ['cursor', 'Cursor', 'The Cursor code editor.'], ['copilot', 'Copilot', 'GitHub Copilot in VS Code and in a terminal.'], ['gemini', 'Gemini', 'Gemini CLI and Antigravity.']];

/** In the status bar while AI apps are let in, so it is never a secret. */
export function ClaudeSign({ ed }: { ed: Editor }) {
  const c = claudeFor(ed);
  return c.on ? <button type="button" title="AI apps can see and change this map." onClick={() => ed.showSettings('ai')}>{status(c)}</button> : null;
}
/** One click on an app sets it up. What came of it is said below them all. */
function Apps({ ed }: { ed: Editor }) {
  const c = claudeFor(ed), l = c.last, name = APPS.find((a) => a[0] === l?.app)?.[1];
  return <>
    <div className="aiapps" role="group" aria-label="Set up">{APPS.map(([app, label, tip]) => { const s = c.apps?.[app]; return <button key={app} type="button" title={tip} aria-disabled={!!c.hooking} onClick={() => void c.hook(app)}>
      <AiLogo app={app} /><b>{label}</b><span className={s === 'ready' ? 'good' : ''}>{c.hooking === app ? 'Setting up…' : s === 'ready' ? 'Ready' : s === 'missing' ? 'Not installed' : 'Click to set up'}</span></button>; })}</div>
    <div role="status">{l && !l.error && <p>{l.app === 'code' ? 'Claude Code is set up. Start a new session to use it.' : `${name} is set up. Quit it and open it again to use it.`}</p>}</div>
    {l?.error && <p className="bad" role="alert">{l.error}</p>}
    {l?.error && l.app === 'code' && <Row label="Setup command" tip="Run this once in a terminal to add Mallet yourself." htmlFor="claude-cmd"><input id="claude-cmd" readOnly value={c.command} title={c.command} onFocus={(e) => e.currentTarget.select()} /><IconButton icon={Copy} label="Copy" onClick={() => { void window.api.copy(c.command); ed.say('Copied.'); }} /></Row>}
  </>;
}
/** The page in Settings where AI apps are let in. */
export function AiPage({ ed }: { ed: Editor }) {
  const c = claudeFor(ed);
  return <>
    <label className="check"><input type="checkbox" checked={c.on} onChange={(e) => void c.set(e.target.checked)} />Let AI apps connect</label>
    <p>They can see and change the open map while this is on. They save to their own copy beside your map, and ask before saving over yours.</p>
    <Row label="Status"><span role="status">{status(c)}</span></Row>
    <Apps ed={ed} /></>;
}
/** The question before saving. */
export function ClaudeWindows({ ed, ready }: { ed: Editor; ready: boolean }) {
  const c = claudeFor(ed);
  useEffect(() => c.start(), []);
  // This can pop up while the user is typing. No button has the focus, so a stray Enter or Space answers nothing.
  useLayoutEffect(() => { if (c.ask || c.question) { const d = document.querySelector<HTMLElement>('dialog[aria-label^="Let "]'); if (d) { d.tabIndex = -1; d.style.outline = 'none'; d.focus(); } } }, [c.ask, c.question]);
  useEffect(() => { if (ready && ed.settings.claude === true) void c.set(true); else if (ready) void window.api.mcpSet(false); }, [ready]);
  return <>
    {c.ask && <Dialog title={`Let ${c.ask.who} save ${ed.fileName}?`} onClose={() => c.ask?.answer(false)} foot={<><span className="grow" /><Button onClick={() => c.ask?.answer(false)}>Don't save</Button><Button kind="primary" icon={Save} onClick={() => c.ask?.answer(true)}>{ed.path ? 'Save' : 'Save as…'}</Button></>}>
      {c.ask.reason && <p>{`${c.ask.who} says: ${c.ask.reason}`}</p>}<p>{ed.path ? 'This writes over the file on disk.' : 'You choose where it goes next.'}</p></Dialog>}
    {c.question && <Dialog title={c.question.title} onClose={() => c.question?.answer(false)} foot={<><span className="grow" /><Button onClick={() => c.question?.answer(false)}>Cancel</Button><Button kind={c.question.danger ? 'danger' : 'primary'} onClick={() => c.question?.answer(true)}>{c.question.yes}</Button></>}>
      {c.question.text.map((t, i) => <p key={i}>{t}</p>)}</Dialog>}
  </>;
}
