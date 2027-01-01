import type { Doc } from './doc';
import { nameOfGroup, withName } from './groupname';
import type { Mat } from './math';
import { applyVec, det } from './math';
import type { Obj } from './model';
import type { MapData } from './vmf';

/** Undoes a move and turn. */
export function undone(m: Mat): Mat {
  const k = 1 / Math.max(1e-12, Math.abs(det(m)) ** (2 / 3)), r: Mat = [m[0] * k, m[4] * k, m[8] * k, 0, m[1] * k, m[5] * k, m[9] * k, 0, m[2] * k, m[6] * k, m[10] * k, 0], t = applyVec(r, [m[3], m[7], m[11]]);
  r[3] = -t[0]; r[7] = -t[1]; r[11] = -t[2]; return r;
}

const nameOf = (o: Obj) => (o.kind === 'entity' ? o.keys.find(([k]) => k.toLowerCase() === 'targetname')?.[1] ?? '' : '');
/** Gives new names to things whose name the map already uses, and follows them inside the piece, so two copies work apart. */
export function freshNames(data: MapData, doc: Doc): MapData {
  const taken = new Set<string>(); for (const o of doc.objects.values()) { const n = nameOf(o).toLowerCase(); if (n) taken.add(n); }
  const mine = [...new Set(data.objects.map(nameOf).filter((n) => n && !/^[@!]/.test(n)).map((n) => n.toLowerCase()))]; if (!mine.some((n) => taken.has(n))) return data;
  let i = 2; while (mine.some((n) => taken.has(`${n}_${i}`))) i++;
  const all = new Set(mine), swap = (v: string) => (all.has(v.toLowerCase()) ? `${v}_${i}` : v), start = (v: string) => (/\*$/.test(v) && mine.some((n) => n.startsWith(v.slice(0, -1).toLowerCase())) ? v : swap(v));
  // A named group keeps matching the names in it.
  return { ...data, meta: { ...data.meta, groups: data.meta.groups.map((g) => { const n = nameOfGroup(g); return n ? { ...g, ed: withName(g.ed, `${n}_${i}`) } : g; }) }, objects: data.objects.map((o) => (o.kind !== 'entity' ? o : { ...o, keys: o.keys.map(([k, v]) => [k, /^(classname|model|file|origin|angles|message|comment)$/i.test(k) ? v : swap(v)] as [string, string]), outputs: o.outputs.map((x) => ({ ...x, target: start(x.target), param: swap(x.param) })) })) };
}
