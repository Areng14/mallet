import { useEffect, useRef } from 'react';
import { type Box, MessageSquareCode, Redo2, Replace, Search, TriangleAlert, Undo2 } from 'lucide-react';
import type { Editor } from '../view/editor';

/** A tool that belongs to one open file, shown down the left side while that file is in front. */
export interface FileTool { id: string; name: string; icon: typeof Box; tip: string; keys?: string; /** Chosen out of several. Left out for tools that just do something. */ on?: boolean; off?: boolean; run(): void }
/** The tools of a page with text, which the code editor carries out. */
export const textTools = (act: { current: (id: string) => void }, locked?: boolean, code?: boolean): FileTool[] => {
  const t = (id: string, name: string, icon: typeof Box, tip: string, keys: string, does: string, off?: boolean): FileTool => ({ id, name, icon, tip, keys, off, run: () => act.current(does) });
  return [t('undo', 'Undo', Undo2, 'Takes back the last change to this file.', 'Ctrl+Z', 'undo', locked), t('redo', 'Redo', Redo2, 'Brings back what was undone.', 'Ctrl+Y', 'redo', locked), t('find', 'Find', Search, 'Finds text in this file.', 'Ctrl+F', 'actions.find'), t('replace', 'Replace', Replace, 'Finds text in this file and puts other text in its place.', 'Ctrl+H', 'editor.action.startFindReplaceAction', locked),
    ...(code ? [t('comment', 'Comment', MessageSquareCode, 'Turns the selected lines into comments, which the game skips, or back into code.', 'Ctrl+/', 'editor.action.commentLine', locked), t('problem', 'Problem', TriangleAlert, 'Goes to the next problem in this script.', 'F8', 'editor.action.marker.next')] : [])];
};
/** Steps back and forth through the versions of a file, for pages that are not text. */
export function useSteps<T>(front: boolean, locked: boolean | undefined, apply: (v: T) => void) {
  const past = useRef<{ back: T[]; fwd: T[]; at: number }>({ back: [], fwd: [], at: 0 }), go = useRef(apply), cur = useRef<T | null>(null); go.current = apply;
  const step = (redo: boolean) => { const h = past.current, x = (redo ? h.fwd : h.back).pop(); if (x === undefined || cur.current === null) return; (redo ? h.back : h.fwd).push(cur.current); h.at = 0; cur.current = x; go.current(x); };
  useEffect(() => {
    if (!front || locked) return;
    const f = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (!e.ctrlKey || e.altKey || !/^Key[ZY]$/.test(e.code) || t.closest?.('input:not([type=checkbox]), textarea, .code, dialog')) return; e.preventDefault(); e.stopImmediatePropagation(); step(e.code === 'KeyY' || e.shiftKey); };
    window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true);
  }, [front, locked]);
  const h = past.current, off = !!locked;
  return {
    /** The file as it was read. Forgets the steps. */ start: (v: T) => { past.current = { back: [], fwd: [], at: 0 }; cur.current = v; },
    /** A change. Quick ones after each other count as one. */ push: (v: T, quick = false) => { const h = past.current, now = performance.now(); if (cur.current !== null && !(quick && now - h.at < 600)) { h.back.push(cur.current); if (h.back.length > 100) h.back.shift(); } h.at = now; h.fwd = []; cur.current = v; go.current(v); },
    tools: [{ id: 'undo', name: 'Undo', icon: Undo2, tip: 'Takes back the last change to this file.', keys: 'Ctrl+Z', off: off || !h.back.length, run: () => step(false) }, { id: 'redo', name: 'Redo', icon: Redo2, tip: 'Brings back what was undone.', keys: 'Ctrl+Y', off: off || !h.fwd.length, run: () => step(true) }] as FileTool[],
  };
}
/** Puts a page's tools on the bar while the page is open. */
export function useTools(ed: Editor, path: string, tools: FileTool[]) {
  const now = useRef(tools); now.current = tools; const sign = tools.map((t) => `${t.id}${t.on ? '+' : ''}${t.off ? '-' : ''}`).join();
  useEffect(() => { ed.fileTools.set(path, now.current.map((t) => ({ ...t, run: () => now.current.find((x) => x.id === t.id)?.run() }))); ed.notify(); }, [path, sign]);
  useEffect(() => () => { ed.fileTools.delete(path); }, [path]);
}
