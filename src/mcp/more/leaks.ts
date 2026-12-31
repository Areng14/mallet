import { readCompiled } from '../../core/flood';
import { type Vec3 } from '../../core/math';
import { classOf, keyOf, type Solid, WORLD } from '../../core/model';
import { sealKind, type SealKind } from '../../core/seal';
import { readVMT } from '../../core/vmt';
import { type Claude, fix, round, type Run } from '../host';
import { Say } from '../say';
import { maySoon } from './paths';
import { calm } from './shapes.geo';
import type { Found, Work } from './leaks.worker';

const LIMIT = 40000, text = (b: Uint8Array | null) => (b ? new TextDecoder('latin1').decode(b) : null);
/** Everything the search needs, read the way a compile reads it. `may` tells which instance files may be looked into. */
export async function gather(c: Pick<Claude, 'ed' | 'd'>, limit: number, leaks: boolean, may: (map: string | null, file: string) => Promise<boolean> = (m, f) => maySoon(c.ed, m, f)): Promise<Work> {
  const ed = c.ed, map = c.d.text(), path = ed.path, g = ed.game, ce = !!g && /p2ce|strata|momentum|revolution/i.test(g.dir + (g.exe ?? '')), names = new Set<string>(), held = new Map<string, string | null>(), todo = [map];
  while (todo.length) for (const o of readCompiled(todo.pop()!).objects) {
    if (o.kind === 'solid') { for (const s of o.sides) names.add(s.material); continue; }
    const f = /^func_instance$/i.test(classOf(o)) ? keyOf(o, 'file') : undefined; if (!f || held.has(f)) continue;
    held.set(f, null); const m = await window.api.readInstance(path, f).catch(() => null); if (m && await may(path, f)) { held.set(f, m.text); try { readCompiled(m.text); todo.push(m.text); } catch { held.set(f, null); } }
  }
  const kinds: [string, SealKind][] = [];
  if (g) await Promise.all([...names].map(async (n) => {
    const all: string[] = [], read = async (p: string) => { const t = text(await window.api.read(p)); if (t) all.push(t); return t; };
    try { const t = await read(`materials/${n.replace(/\\/g, '/').toLowerCase()}.vmt`); if (t) kinds.push([n, sealKind(await readVMT(t, read), all.join('\n'), ce)]); } catch { /* the name decides */ }
  }));
  return { text: map, instances: [...held], kinds: g ? kinds : null, limit, leaks, column: ce ? 4096 : 1024 };
}
const search = (w: Work) => new Promise<Exclude<Found, { error: string }>>((done, fail) => {
  const x = new Worker(new URL('./leaks.worker.ts', import.meta.url), { type: 'module' }), end = () => { clearTimeout(late); x.terminate(); };
  const late = setTimeout(() => { end(); fail(new Say('This map is too big or leaks in too many places to search in 40 seconds. Use compile, which reports one leak at a time.')); }, LIMIT);
  x.onmessage = (e: MessageEvent<Found>) => { end(); if ('error' in e.data) fail(new Error(e.data.error)); else done(e.data); };
  x.onerror = (e) => { end(); fail(new Error(e.message || 'The search did not start.')); };
  x.postMessage(w);
});

export const findLeaks: Run = async (c, a) => {
  const d = c.d, version = d.version; if (!d.objects.size) throw new Say('The map is empty.');
  const { report: r, added } = await search(await gather(c, a.limit ?? 16, !!a.thin)); if (a.add_brushes) await calm(c);
  if (c.d !== d || a.add_brushes && d.version !== version) throw new Say('The map changed while it was being searched. Nothing was added. Call this again.');
  if (/^Leaks were not looked for/.test(r.message)) throw new Say(`${r.message}${/nothing marks/.test(r.message) ? ' Put an entity such as info_player_start or a light inside, with some space around it, and try again.' : ''}`);
  const sealed = r.message === 'The map does not leak.', by = new Map([...d.objects.values()].map((o) => [o.id, o])), path = r.holes.find((h) => h.path)?.path;
  c.ed.setLeak(path); let ids: number[] | undefined;
  if (a.add_brushes && added.length) { ids = []; c.edit(added.length === 1 ? 'Close a leak' : `Close leaks with ${added.length} brushes`, (t) => { for (const s of added as Solid[]) ids!.push(t.add({ ...s, parent: WORLD }).id); }); }
  const box = (p: { at: Vec3; size: Vec3 }) => ({ at: round(p.at), size: round(p.size) });
  const message = ids ? r.message : r.message.replace(/^One small gap was closed\./, 'The map leaks through one small gap. One brush would close it.').replace(/^Small gaps were closed with (\d+) brushes\./, 'The map leaks through small gaps. $1 brushes would close them.').replace(/, and nothing was changed/, '');
  return {
    sealed, message, ...(ids ? { added: ids } : {}),
    ...(r.patches.length ? { small_gaps: r.patches.slice(0, 40).map((p) => ({ ...box(p), brush: p.sky ? 'tools/toolsskybox' : 'tools/toolsnodraw' })), ...(r.patches.length > 40 ? { more_gaps: r.patches.length - 40 } : {}) } : {}),
    ...(r.holes.length ? { holes: r.holes.slice(0, 8).map((h) => ({ ...box(h), ...(h.path ? { way_out: [...h.path.slice(0, 12), ...(h.path.length > 12 ? [h.path[h.path.length - 1]] : [])].map(round) } : {}), ...(h.missing ? { beside_unreadable_instance: h.missing } : {}) })), holes_help: 'at is the narrowest spot on the way out that stops the leak when closed, not always the missing brush. way_out runs from inside to outside and is drawn in red in the user\'s views.' } : {}),
    ...(r.outside.length ? { outside: r.outside.slice(0, 40).map((o) => { const e = by.get(o.id); return { entity: e ? c.label(e) : `${o.classname} #${o.id}`, at: round(o.at), ...(o.wall ? { why: 'It is inside, but too close to a thin wall.' } : {}) }; }), ...(r.outside.length > 40 ? { more_outside: r.outside.length - 40 } : {}) } : {}),
    ...(ids || !r.patches.length ? {} : { next: 'Call again with add_brushes to add these brushes, or close the gaps yourself.' }),
    ...(a.add_brushes && !ids && !sealed ? { note: 'No brushes were added.' } : {}), limit: fix(a.limit ?? 16) };
};
