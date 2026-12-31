import { readCompiled } from '../core/flood';
import type { Vec3 } from '../core/math';
import { exitOf, type SealReport, voidFaces } from '../core/seal';
import type { Work } from '../mcp/more/leaks.worker';

// Looks for faces that only see the void apart from the window, since a big map takes seconds.
export type FoundFaces = { faces: [id: number, sides: number[]][]; sealed: boolean; report: SealReport; /** Where the first way out leaves the map, seen from inside. */ exit?: { at: Vec3; eye: Vec3 } } | { error: string };
onmessage = (e: MessageEvent<Work>) => {
  const w = e.data, say = (m: FoundFaces) => postMessage(m);
  try {
    const held = new Map(w.instances.map(([f, t]) => { try { return [f, t === null ? undefined : readCompiled(t)] as const; } catch { return [f, undefined] as const; } })), kinds = w.kinds && new Map(w.kinds);
    const data = readCompiled(w.text), r = voidFaces(data, { limit: w.limit, column: w.column, instance: (f) => held.get(f), ...(kinds ? { material: (n) => kinds.get(n) } : {}) });
    const way = r.report.holes.find((h) => h.path);
    say({ ...r, exit: way && exitOf(data, way.path!, { instance: (f) => held.get(f) }), faces: [...r.faces].map(([s, l]) => [s.id, l]) });
  } catch (x) { say({ error: (x as Error).message }); }
};
