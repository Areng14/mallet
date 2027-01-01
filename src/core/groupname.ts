import type { Doc, Tx } from './doc';
import type { Fgd } from './fgd';
import { gatesOf } from './gates';
import { follow } from './io';
import { type Editor, type Entity, type Group, keyOf, withKey } from './model';

// A group can have a name. Every named entity in it ends with that name, such as relay_door in the group door.

const KEY = 'groupname';
export const nameOfGroup = (g: Group | undefined) => g?.ed.extra.find((x) => x.key === KEY)?.value ?? '';
export const withName = (ed: Editor, name: string): Editor => ({ ...ed, extra: [...ed.extra.filter((x) => x.key !== KEY), ...(name ? [{ key: KEY, value: name }] : [])] });
/** What was typed, as something the game takes in a name. */
export const cleanName = (v: string) => v.trim().replace(/\s+/g, '_').replace(/[^\w-]/g, '').replace(/^_+/, '');
const low = (s: string) => s.toLowerCase(), target = (e: Entity) => keyOf(e, 'targetname') ?? '', ends = (n: string, g: string) => !!g && n.length > g.length + 1 && low(n).endsWith('_' + low(g));

/** The one group that everything selected is in. */
export function groupOf(d: Doc): Group | undefined {
  let id: number | undefined; for (const u of d.selection) { const o = d.objects.get(u), g = d.topGroup(o?.kind === 'solid' && o.parent && d.objects.has(o.parent) ? o.parent : u); if (g === undefined || (id !== undefined && g !== id)) return undefined; id = g; }
  return d.meta.groups.find((g) => g.id === id);
}
/** The new names of the entities in a group, by uid, and the first one that is taken already. */
export function planNames(d: Doc, id: number, name: string): { names: Map<number, string>; taken?: string } {
  const old = nameOfGroup(d.meta.groups.find((g) => g.id === id)), names = new Map<number, string>(), mine = d.entities().filter((e) => d.topGroup(e.uid) === id);
  for (const e of mine) { const n = target(e); if (!n || /^[@!]/.test(n)) continue; const stem = ends(n, old) ? n.slice(0, -old.length - 1) : n; names.set(e.uid, name ? `${stem}_${name}` : stem); }
  // The hidden parts of a logic gate are named after the gate, and have to stay so.
  for (const g of gatesOf(d).main.values()) { const was = target(d.objects.get(g.main) as Entity), now = names.get(g.main); if (g.made && was && now) for (const u of g.parts) { const n = target(d.objects.get(u) as Entity); if (names.has(u) && low(n).startsWith(low(was) + '_')) names.set(u, now + n.slice(was.length)); } }
  const used = new Set(d.entities().filter((e) => !names.has(e.uid)).map((e) => low(target(e)))), from = new Map<string, string>();
  for (const [u, n] of names) { const was = low(target(d.objects.get(u) as Entity)); if (low(n) !== was && (used.has(low(n)) || (from.get(low(n)) ?? was) !== was)) return { names, taken: n }; from.set(low(n), was); }
  return { names };
}
/** Names a group, and with it what is inside. Connections follow. `pairs` are the names that nothing has any more, with the new ones. */
export function renameGroup(t: Tx, d: Doc, fgd: Fgd | null, id: number, name: string): { places: number; pairs: [string, string][] } {
  const { names } = planNames(d, id, name), to = new Map<string, string>(), pairs = new Map<string, [string, string]>();
  for (const [u, n] of names) { const was = target(d.objects.get(u) as Entity); if (n !== was) { to.set(low(was), n); pairs.set(low(was), [was, n]); } }
  const shared = new Set(d.entities().filter((e) => !names.has(e.uid)).map((e) => low(target(e))));
  let places = 0;
  for (const e of d.entities()) {
    // A copy of the group can still use the old names, and then what is outside means the copy.
    const inside = d.topGroup(e.uid) === id, r = follow(e, (n) => (inside || !shared.has(low(n)) ? to.get(low(n)) : undefined), fgd), own = names.get(e.uid); places += r.n;
    const now = own !== undefined && own !== target(e) ? withKey(r.e, 'targetname', own) : r.e; if (now !== e) t.set(now);
  }
  t.meta = { ...t.meta, groups: t.meta.groups.map((g) => (g.id === id ? { ...g, ed: withName(g.ed, name) } : g)) };
  // In an order in which no new name is an old one that still waits for its turn.
  return { places, pairs: [...pairs.values()].filter(([was]) => !shared.has(low(was))).sort(([a, x], [b]) => (x.length > a.length ? b.length - a.length : a.length - b.length)) };
}
