import type { Visgroup } from './model';

// Changing the tree of visgroups. All of these return a new one.

const each = (l: Visgroup[], f: (g: Visgroup) => Visgroup[]): Visgroup[] => l.flatMap((g) => f(g).map((x) => ({ ...x, kids: each(x.kids, f) })));
export const flat = (l: Visgroup[], n = 0): [Visgroup, number][] => l.flatMap((g) => [[g, n] as [Visgroup, number], ...flat(g.kids, n + 1)]);
export const idsOf = (g: Visgroup): number[] => flat([g]).map(([x]) => x.id);
export const change = (l: Visgroup[], id: number, to: Partial<Visgroup>) => each(l, (g) => [g.id === id ? { ...g, ...to } : g]);
/** Without a group. Those inside it move up. */
export const drop = (l: Visgroup[], id: number): Visgroup[] => l.flatMap((g) => (g.id === id ? g.kids : [{ ...g, kids: drop(g.kids, id) }]));
const cut = (l: Visgroup[], id: number): Visgroup[] => l.flatMap((g) => (g.id === id ? [] : [{ ...g, kids: cut(g.kids, id) }]));
/** Moves a group into another, or to the top. A group cannot go into itself. */
export function under(l: Visgroup[], id: number, to: number | null): Visgroup[] {
  const g = flat(l).find(([x]) => x.id === id)?.[0]; if (!g || (to !== null && idsOf(g).includes(to))) return l;
  const rest = cut(l, id); return to === null ? [...rest, g] : each(rest, (x) => [x.id === to ? { ...x, kids: [...x.kids, g] } : x]);
}
export const parentOf = (l: Visgroup[], id: number) => flat(l).find(([g]) => g.kids.some((k) => k.id === id))?.[0] ?? null;
/** Without the groups that hold nothing, and none inside that do. */
export const purge = (l: Visgroup[], used: ReadonlySet<number>): Visgroup[] => l.flatMap((g) => { const kids = purge(g.kids, used); return kids.length || used.has(g.id) ? [{ ...g, kids }] : []; });
