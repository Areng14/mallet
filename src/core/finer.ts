import { keyOf, type Obj, type Side, type Solid, withKey } from './model';
import { geoOf } from './solid';
import type { MapData } from './vmf';

/** Above this a mapper meant it: such faces are never looked at closely, or should stay evenly lit. */
const MEANT = 64;
/** vbsp and the game stop at 126 light samples along a displacement. A little room is left for the slope. */
const ACROSS = 100;

/** The longest edge of a side. The three points a map keeps for its plane need not be corners. */
function longest(o: Solid, i: number): number {
  const f = geoOf(o).faces[i] ?? [], p = f.length > 2 ? f : o.sides[i].plane; let most = 0;
  p.forEach((v, k) => { const w = p[(k + 1) % p.length]; most = Math.max(most, Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2])); }); return most;
}
/** Asks vbsp for light samples `to` units apart, wherever they are further apart now. Tool brushes stay as they are, and `finerParts` sees to instances. */
export function finer(data: MapData, to: number): { data: MapData; sides: number } {
  let sides = 0;
  const side = (s: Side, edge: () => number): Side => {
    if (/^tools[\\/]/i.test(s.material) || !(s.lightmap > to) || s.lightmap > MEANT) return s;
    let want = to;
    if (s.disp) want = Math.max(to, Math.ceil(edge() / ACROSS));
    if (want >= s.lightmap) return s;
    sides++; return { ...s, lightmap: want };
  };
  const solid = (o: Obj): Obj => { if (o.kind !== 'solid') return o; const own = o.sides.map((s, i) => side(s, () => longest(o, i))); return own.some((s, i) => s !== o.sides[i]) ? { ...o, sides: own } : o; };
  const objects = data.objects.map(solid);
  return { data: sides ? { ...data, objects } : data, sides };
}

/**
 * The same for the maps behind a map's instances, which are shared with other maps and so must not change: copies are made, and the map points to those.
 * `held` has every instance file by its name as written, also those inside others. `name` gives the copy's name, seen from the main map as vbsp does for all of them.
 */
export function finerParts(data: MapData, held: Map<string, MapData | undefined>, to: number, name: (n: number) => string) { return changeParts(data, held, (d) => finer(d, to).data, name); }
/** The same for any change to a map. `change` gives back what it got where there is nothing to do. */
export function changeParts(data: MapData, held: Map<string, MapData | undefined>, change: (d: MapData) => MapData, name: (n: number) => string, /** These get a copy in any case. */ far = new Set<string>()): { data: MapData; parts: { name: string; data: MapData }[] } {
  const thin = new Map<string, MapData>(), uses = new Map<string, Set<string>>(), fileOf = (o: Obj) => (o.kind === 'entity' && /^func_instance$/i.test(keyOf(o, 'classname') ?? '') ? keyOf(o, 'file') : undefined);
  for (const [f, d] of held) if (d) { thin.set(f, change(d)); uses.set(f, new Set(d.objects.map(fileOf).filter((x): x is string => !!x))); }
  // An instance needs a copy when it changed itself or holds one that did.
  const copy = new Set([...thin].filter(([f, d]) => far.has(f) || d !== held.get(f)).map(([f]) => f));
  for (let more = true; more;) { more = false; for (const [f, u] of uses) if (!copy.has(f) && [...u].some((x) => copy.has(x))) { copy.add(f); more = true; } }
  const names = new Map([...copy].map((f, i) => [f, name(i)])), point = (d: MapData): MapData => {
    let any = false; const objects = d.objects.map((o) => { const f = fileOf(o), n = f && names.get(f); if (!n || o.kind !== 'entity') return o; any = true; return withKey(o, 'file', n); });
    return any ? { ...d, objects } : d;
  };
  return { data: point(data), parts: [...names].map(([f, n]) => ({ name: n, data: point(thin.get(f)!) })) };
}
