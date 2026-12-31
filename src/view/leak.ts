import { len, sub, type Vec3 } from '../core/math';
import { gather } from '../mcp/more/leaks';
import type { Work } from '../mcp/more/leaks.worker';
import type { Editor } from './editor';
import type { FoundFaces } from './voidfaces.worker';

const LIMIT = 60000;
export type Found = Exclude<FoundFaces, { error: string }>;
/** Where a map leaks. `path` leads from inside through the hole and out. */
export interface Leak { at: Vec3; size: Vec3; path?: Vec3[]; /** A place inside that sees it. */ eye?: Vec3 }
const search = (w: Work) => new Promise<Found>((done, fail) => {
  const x = new Worker(new URL('./voidfaces.worker.ts', import.meta.url), { type: 'module' }), end = () => { clearTimeout(late); x.terminate(); };
  const late = setTimeout(() => { end(); fail(new Error('This map is too big to search in a minute.')); }, LIMIT);
  x.onmessage = (e: MessageEvent<FoundFaces>) => { end(); if ('error' in e.data) fail(new Error(e.data.error)); else done(e.data); };
  x.onerror = (e) => { end(); fail(new Error(e.message || 'The search did not start.')); };
  x.postMessage(w);
});
/** Looks at the map as it is now: whether it is sealed, and which faces only see the void. `gone` is an instance that cannot be read. */
export async function lookOutside(ed: Editor): Promise<{ found: Found; gone?: string }> {
  const work = await gather({ ed, d: ed.doc }, 16, false, async () => true);
  return { found: await search(work), gone: work.instances.find(([, t]) => t === null)?.[0] };
}
/** The first leak of a search. The middle of a wide hole is only the narrowest spot, so there the place where the line leaves the map is used. */
export function leakOf({ report: { holes, patches }, exit }: Found): Leak | undefined {
  const h = holes.find((x) => x.path); if (!h) return holes[0] ?? patches[0];
  return exit ? { ...h, eye: exit.eye, ...(Math.max(...h.size) > 128 ? { at: exit.at, size: [64, 64, 64] as Vec3 } : {}) } : h;
}
/** Shows a hole in every view. The 3D view looks at it from inside. */
function show(ed: Editor, { at, size, path, eye }: Leak) {
  if (path) ed.setLeak(path);
  ed.frameBox({ min: at.map((x, i) => x - size[i] / 2 - 128) as Vec3, max: at.map((x, i) => x + size[i] / 2 + 128) as Vec3 });
  const way = eye && sub(at, eye), far = way ? len(way) : 0; if (!eye || !way || far < 1) return;
  for (const v of ed.views) if (!v.flat) { v.eye = [...eye]; v.yaw = (Math.atan2(way[1], way[0]) * 180 / Math.PI + 360) % 360; v.pitch = Math.max(-89, Math.min(89, -Math.asin(way[2] / far) * 180 / Math.PI)); }
  ed.redraw();
}
let busy = false;
/** Goes to a leak that was just found, or looks for it. A compile only leaves the line, which says that there is a hole but not where. */
export async function goToLeak(ed: Editor, leak?: Leak) {
  if (leak) { show(ed, leak); return; } if (busy) return;
  const d = ed.doc, line = ed.leak, all = () => { if (line) ed.frameBox({ min: [0, 1, 2].map((i) => Math.min(...line.map((p) => p[i]))) as Vec3, max: [0, 1, 2].map((i) => Math.max(...line.map((p) => p[i]))) as Vec3 }); };
  busy = true;
  try {
    const { found } = await lookOutside(ed); if (ed.doc !== d) return; const hole = leakOf(found);
    if (hole) show(ed, hole); else if (found.sealed) { ed.setLeak(undefined); ed.say('The map does not leak any more.'); } else all();
  } catch { if (ed.doc === d) all(); } finally { busy = false; }
}
