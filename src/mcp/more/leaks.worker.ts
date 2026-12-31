import { readCompiled } from '../../core/flood';
import type { Solid } from '../../core/model';
import { seal, type SealKind, type SealReport } from '../../core/seal';

// Looks for leaks apart from the window, since a big map takes seconds.
export interface Work { text: string; instances: [string, string | null][]; kinds: [string, SealKind][] | null; limit: number; leaks: boolean; column: number }
export type Found = { report: SealReport; added: Solid[] } | { error: string };
onmessage = (e: MessageEvent<Work>) => {
  const w = e.data, say = (m: Found) => postMessage(m);
  try {
    const data = readCompiled(w.text), held = new Map(w.instances.map(([f, t]) => { try { return [f, t === null ? undefined : readCompiled(t)] as const; } catch { return [f, undefined] as const; } })), kinds = w.kinds && new Map(w.kinds), had = new Set(data.objects);
    const r = seal(data, { limit: w.limit, leaks: w.leaks, column: w.column, instance: (f) => held.get(f), ...(kinds ? { material: (n) => kinds.get(n) } : {}) });
    say({ report: r.report, added: r.data.objects.filter((o): o is Solid => o.kind === 'solid' && !had.has(o)) });
  } catch (x) { say({ error: (x as Error).message }); }
};
