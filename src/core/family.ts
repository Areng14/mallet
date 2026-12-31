import type { Doc } from './doc';
import { keyOf } from './model';

/** Everything attached to these objects through `parentname`, and what is attached to that in turn, with the brushes that belong to it. `skip` leaves some out, and so whatever hangs on them. */
export function childrenOf(d: Doc, uids: Iterable<number>, skip: (uid: number) => boolean = () => false): Set<number> {
  const from = d.leaves(uids), kids = new Map<number, number[]>(), out = new Set<number>();
  for (const e of d.entities()) { const name = (keyOf(e, 'parentname') ?? '').split(',')[0].trim(), p = name ? d.named(name)[0]?.uid : undefined; if (p !== undefined && p !== e.uid) { const l = kids.get(p); if (l) l.push(e.uid); else kids.set(p, [e.uid]); } }
  if (!kids.size) return out;
  const todo = [...from]; for (let u = todo.pop(); u !== undefined; u = todo.pop()) for (const k of kids.get(u) ?? []) if (!from.has(k) && !out.has(k) && !skip(k)) { out.add(k); todo.push(k); }
  return out.size ? new Set([...d.leaves(out)].filter((u) => !from.has(u))) : out;
}
