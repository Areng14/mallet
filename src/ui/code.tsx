import { useEffect, useRef, useState } from 'react';
import type { MapInfo, ScriptProblem } from '../script/check';
import { ABOUT, editor, look, Range, Uri } from './monaco';
import './code.css';

export interface CodeProps {
  value: string; onChange(v: string): void; info: MapInfo; /** The script's name inside scripts/vscripts, or the name of another kind of file. */ path: string; plain?: boolean;
  /** Why it cannot be changed, if it cannot. */ locked?: string;
  /** Ctrl+click on the name of an entity. */ onEntity(name: string): void;
  /** Ctrl+click on something in another script. */ onOpen(path: string, offset: number): void;
  /** Puts the cursor here, again each time `turn` changes. */ at?: number; turn?: number; /** Gets a way to run one of the editor's own commands by name. */ act?: { current: (id: string) => void }; /** It is the tab in front. */ front: boolean;
}
let count = 0;
/** A box for writing scripts. */
export default function Code({ value, onChange, info, path, plain, locked, onEntity, onOpen, at, turn, act, front }: CodeProps) {
  const box = useRef<HTMLDivElement>(null), code = useRef<editor.IStandaloneCodeEditor | null>(null), last = useRef(value), timer = useRef(0), now = useRef({ onChange, onEntity, onOpen }); now.current = { onChange, onEntity, onOpen };
  const [probs, setProbs] = useState<ScriptProblem[]>([]), [caret, setCaret] = useState({ line: 1, column: 1, at: 0 });
  useEffect(() => {
    const m = editor.createModel(value, plain ? 'keyvalues' : 'squirrel', Uri.from({ scheme: 'mallet', path: `/${++count}/${path}${plain ? '' : '.nut'}` })); m.detectIndentation(false, 4); m.updateOptions({ bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false } });
    if (!plain) ABOUT.set(m, { info, path, probs: [], onEntity: (n) => now.current.onEntity(n), onOpen: (p, o) => now.current.onOpen(p, o) });
    const e = code.current = editor.create(box.current!, {
      model: m, theme: 'mallet', automaticLayout: true, fixedOverflowWidgets: true, readOnly: !!locked, readOnlyMessage: locked ? { value: locked } : undefined, ariaLabel: plain ? path : `Script ${path}`, editContext: false,
      fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 13, lineHeight: 20, minimap: { enabled: false }, scrollBeyondLastLine: false, padding: { top: 4, bottom: 4 }, lineNumbersMinChars: 4, wordBasedSuggestions: 'off', quickSuggestions: plain ? false : { other: true, strings: true, comments: false }, quickSuggestionsDelay: 50, acceptSuggestionOnCommitCharacter: false,
      suggest: { insertMode: 'replace', showStatusBar: false }, bracketPairColorization: { enabled: false }, occurrencesHighlight: 'singleFile', overviewRulerBorder: false, hideCursorInOverviewRuler: true, renderLineHighlight: 'all', scrollbar: { verticalScrollbarSize: 12, horizontalScrollbarSize: 12 },
    });
    if (act) act.current = (id) => { e.focus(); if (id === 'undo' || id === 'redo') e.trigger('tools', id, null); else void e.getAction(id)?.run(); };
    const inspect = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setProbs(look(m, !!locked)), 350); };
    m.onDidChangeContent(() => { last.current = m.getValue(); now.current.onChange(last.current); inspect(); });
    e.onDidChangeCursorPosition((x) => setCaret({ line: x.position.lineNumber, column: x.position.column, at: m.getOffsetAt(x.position) }));
    return () => { window.clearTimeout(timer.current); e.dispose(); m.dispose(); code.current = null; };
  }, []);
  // The text was changed from outside, such as by another program. Undo still goes back past it.
  useEffect(() => {
    const m = code.current?.getModel(); if (!m || value === last.current) return; last.current = value; const a = m.getValue(); if (a === value) return;
    let s = 0, e = 0; const n = Math.min(a.length, value.length); while (s < n && a[s] === value[s]) s++; while (e < n - s && a[a.length - 1 - e] === value[value.length - 1 - e]) e++;
    m.pushEditOperations(null, [{ range: Range.fromPositions(m.getPositionAt(s), m.getPositionAt(a.length - e)), text: value.slice(s, value.length - e) }], () => null);
  }, [value]);
  useEffect(() => { const m = code.current?.getModel(), a = m && ABOUT.get(m); if (!m || !a) return; a.info = info; a.path = path; setProbs(look(m, !!locked)); }, [info, path, locked]);
  useEffect(() => { const e = code.current, m = e?.getModel(); if (!e || !m || at === undefined) return; const p = m.getPositionAt(at); e.setPosition(p); e.revealPositionInCenterIfOutsideViewport(p); }, [at, turn]);
  useEffect(() => { if (front) code.current?.focus(); }, [front, turn]);
  // Ctrl+K is Mallet's own, everywhere. Monaco would wait for a second key.
  useEffect(() => { const b = box.current!, f = (e: KeyboardEvent) => { if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === 'KeyK') { e.preventDefault(); e.stopImmediatePropagation(); window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: true, bubbles: true, cancelable: true })); } }; b.addEventListener('keydown', f, true); return () => b.removeEventListener('keydown', f, true); }, []);
  const here = probs.find((p) => p.from <= caret.at && caret.at <= p.to);
  return <div className="code"><div className="code-view" ref={box} />
    <div className="code-foot">
      {plain || locked ? null : probs.length ? <button type="button" title="Go to the next problem (F8)" onClick={() => { const e = code.current!; e.focus(); void e.getAction('editor.action.marker.next')?.run(); }}>{probs.length === 1 ? '1 problem' : `${probs.length} problems`}</button> : <span className="none">No problems</span>}
      <span className={`grow ${here ? (here.level === 'error' ? 'bad' : 'warn') : ''}`} role="status" title={here?.text}>{here?.text ?? locked}</span>
      <span>Line {caret.line}, column {caret.column}</span>
    </div></div>;
}
