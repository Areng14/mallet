import { useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { Editor } from '../view/editor';
import { type Cmd, comboOf, commands, TOOL_NAMES, toolKeys, type Ui } from './commands';
import { IconButton } from './kit';

/** Every command with its key. Click a key to change it. */
export function KeysPage({ ed, ui }: { ed: Editor; ui: Ui }) {
  const [q, setQ] = useState(''), [at, setAt] = useState<string | null>(null), tk = toolKeys(ed);
  const all: { id: string; name: string; keys?: string }[] = [...(Object.keys(TOOL_NAMES) as (keyof typeof TOOL_NAMES)[]).map((k) => ({ id: 'tool-' + k, name: TOOL_NAMES[k] + ' tool', keys: tk[k] })), ...Object.values(commands(ed, ui)).flat().filter((c): c is Cmd => !!c?.id).map((c) => ({ id: c.id, name: c.name.replace('…', ''), keys: c.keys }))];
  const seen = new Set<string>(), w = q.toLowerCase().split(/\s+/).filter(Boolean), l = all.filter((x) => !seen.has(x.id) && !!seen.add(x.id) && w.every((y) => `${x.name} ${x.keys ?? ''}`.toLowerCase().includes(y)));
  const put = (id: string, k: string | undefined) => { const was = k ? all.find((x) => x.id !== id && x.keys === k) : undefined, n = { ...ed.prefs.keys }; if (k === undefined) delete n[id]; else n[id] = k; if (was) n[was.id] = ''; ed.set('keys', n); setAt(null); if (was) ed.say(`${was.name} no longer has a key.`); };
  return <><div className="find"><Search size={14} aria-hidden /><input type="search" aria-label="Find a shortcut" placeholder="Find a command or key" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="keylist">{l.map((x) => <div key={x.id}><span>{x.name}</span>
      <button type="button" className="btn small" title="Click, then press the new keys. Backspace leaves it without one." aria-label={`Key for ${x.name}: ${x.keys || 'none'}`} aria-pressed={at === x.id} onClick={() => setAt(at === x.id ? null : x.id)} onBlur={() => setAt((a) => (a === x.id ? null : a))} onKeyDown={(e) => {
        if (at !== x.id) return; e.preventDefault(); e.nativeEvent.stopPropagation(); if (/^(Control|Shift|Alt|Meta)$/.test(e.key)) return; if (e.key === 'Escape') { setAt(null); return; } if (e.key === 'Backspace') { put(x.id, ''); return; }
        const k = comboOf(e.nativeEvent); if (/^(W|A|S|D|Q|E|\d|Arrow\w+|Tab|Enter|Delete| )$/.test(k)) { ed.say(`${k.trim() || 'Space'} is needed for moving around. Add Ctrl, Shift or Alt.`, true); return; } put(x.id, k);
      }}>{at === x.id ? 'Press keys' : x.keys || 'None'}</button>
      <IconButton icon={RotateCcw} className="small" label={`Usual key for ${x.name}`} disabled={ed.prefs.keys[x.id] === undefined} onClick={() => put(x.id, undefined)} /></div>)}{!l.length && <p className="none">None found.</p>}</div></>;
}
