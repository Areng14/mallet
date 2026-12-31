import { type Box, boxCenter, boxSize, type Vec3, vecStr } from './math';
import { classOf, type Entity, keyOf, type Meta, type Obj, type Solid, withKey, WORLD } from './model';
import type { KV } from './kv';
import { type AskInstance, gather, type Placed } from './flood';
import { cutBehind, geoOf, makeSolid, newSide } from './solid';
import type { MapData } from './vmf';

const WALL = 16;
/** Entities that work from anywhere, so they stay with a part of the map even when they stand outside it. */
const ANYWHERE = /^(logic_|math_|filter_|game_|comp_(?!prop|entity_finder|pack)|light_environment$|light_directional$|env_(fog_controller|tonemap_controller|sun$|wind$|global$|cascade_light$|texturetoggle)|shadow_control|color_correction$|postprocess_controller|water_lod_control|point_(template|servercommand|clientcommand|broadcastclientcommand|gamestats_counter)|info_game_event_proxy)/i;
/** Brush entities that are only one with the world, so cutting them does no harm. */
const PLAIN = /^(func_detail|func_viscluster|func_ladder|func_clip_vphysics)$/i;
const inside = (b: Box, p: Vec3, by = 1) => p.every((x, i) => x > b.min[i] + by && x < b.max[i] - by);
const overlap = (a: Box, b: Box, by = 0) => a.min.every((x, i) => x < b.max[i] - by && a.max[i] > b.min[i] + by);
const same = (a: Vec3, b: Vec3) => a.every((x, i) => x === b[i]);

const isCordon = (k: KV) => /^cordons?$/i.test(k.key);
const NEW: Box = { min: [-1024, -1024, -1024], max: [1024, 1024, 1024] };
/** The part of the map chosen for compiling. It is kept where Hammer keeps its cordon. */
export function areaOf(meta: Meta): Box | null {
  const k = [...meta.tail, ...meta.head].find((x) => /^cordon$/i.test(x.key)), at = (n: string) => k?.kids?.find((x) => x.key.toLowerCase() === n)?.value?.match(/-?[\d.]+(e-?\d+)?/gi)?.map(Number) as Vec3 | undefined;
  const min = at('mins'), max = at('maxs');
  // Every new map has a cordon of the same size in it, which nobody chose.
  return min?.length === 3 && max?.length === 3 && min.every((x, i) => x < max[i]) && !(same(min, NEW.min) && same(max, NEW.max)) ? { min, max } : null;
}
export function withArea(meta: Meta, b: Box | null): Meta {
  const c = b ?? NEW, v = (p: Vec3) => `(${vecStr(p)})`, block: KV = { key: 'cordon', kids: [{ key: 'mins', value: v(c.min) }, { key: 'maxs', value: v(c.max) }, { key: 'active', value: '0' }] }, out = (l: KV[]) => l.filter((k) => !/^cordon$/i.test(k.key));
  return { ...meta, head: out(meta.head), tail: [...out(meta.tail), block] };
}

/** A part of the map that was given a name, to compile it again later. */
export interface Area { name: string; box: Box }
const LIST = 'mallet_areas';
/** The named parts, and which one is chosen (-1 for none). A map from Hammer can have a chosen part with no name yet. */
export function areasOf(meta: Meta): { list: Area[]; at: number } {
  const at = (k: KV, n: string) => k.kids?.find((x) => x.key.toLowerCase() === n)?.value ?? '', vec = (s: string) => s.split(' ').map(Number) as unknown as Vec3;
  const list = ([...meta.tail, ...meta.head].find((k) => k.key === LIST)?.kids ?? []).flatMap((k): Area[] => { const min = vec(at(k, 'mins')), max = vec(at(k, 'maxs')); return min.length === 3 && max.length === 3 && min.every((x, i) => x < max[i]) ? [{ name: at(k, 'name') || 'Area', box: { min, max } }] : []; });
  const now = areaOf(meta); if (!now) return { list, at: -1 }; const i = list.findIndex((a) => same(a.box.min, now.min) && same(a.box.max, now.max)); return i >= 0 ? { list, at: i } : { list: [...list, { name: freeName(list), box: now }], at: list.length };
}
/** The first "Area 1", "Area 2" and so on that is not taken. */
export function freeName(list: Area[]): string { for (let i = 1; ; i++) if (!list.some((a) => a.name.toLowerCase() === `area ${i}`)) return `Area ${i}`; }
export function withAreas(meta: Meta, list: Area[], at: number): Meta {
  const m = withArea(meta, list[at]?.box ?? null), out = (l: KV[]) => l.filter((k) => k.key !== LIST);
  return { ...m, head: out(m.head), tail: [...out(m.tail), ...(list.length ? [{ key: LIST, kids: list.map((a) => ({ key: 'area', kids: [{ key: 'name', value: a.name.replace(/"/g, "'") }, { key: 'mins', value: vecStr(a.box.min) }, { key: 'maxs', value: vecStr(a.box.max) }] })) }] : [])] };
}

/** A box-shaped face pointing along one axis. */
function wallSide(axis: number, sign: number, at: number, material: string) {
  const u = (axis + 1) % 3, v = (axis + 2) % 3, p = (a: number, b: number): Vec3 => { const q: Vec3 = [0, 0, 0]; q[axis] = at; q[u] = a; q[v] = b; return q; };
  return newSide(sign > 0 ? [p(0, 64), p(64, 64), p(64, 0)] : [p(64, 0), p(64, 64), p(0, 64)], material);
}
export function boxSolid(b: Box, look: (axis: number, sign: number) => string): Solid {
  return makeSolid([0, 1, 2].flatMap((i) => [wallSide(i, 1, b.max[i], look(i, 1)), wallSide(i, -1, b.min[i], look(i, -1))]));
}
/** What is left of a brush inside a box. Terrain stays whole. */
export function clipTo(s: Solid, b: Box): Solid | null {
  const g = geoOf(s); if (!g.valid || !overlap(g.box, b, 0.01)) return null;
  if (s.sides.some((x) => x.disp)) return s;
  let r: Solid | null = s;
  for (let i = 0; i < 3 && r; i++) { if (g.box.max[i] > b.max[i] + 0.01) r = cutBehind(r, wallSide(i, 1, b.max[i], 'TOOLS/TOOLSNODRAW')); if (r && g.box.min[i] < b.min[i] - 0.01) r = cutBehind(r, wallSide(i, -1, b.min[i], 'TOOLS/TOOLSNODRAW')); }
  return r;
}
const size = (b: Box) => boxSize(b).reduce((a, x) => a * Math.max(1, x), 1);
/** Where an instance is, or null when it cannot be looked into. */
function boundsOf(e: Entity, data: MapData, ask: AskInstance): Box | null {
  const out: Placed = { solids: [], points: [] }, lost: { file: string }[] = [], b: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  gather({ ...data, objects: [e] }, ask, () => false, out, undefined, 0, lost);
  const take = (p: Vec3) => p.forEach((x, i) => { b.min[i] = Math.min(b.min[i], x); b.max[i] = Math.max(b.max[i], x); });
  for (const { s } of out.solids) { const g = geoOf(s); if (g.valid) { take(g.box.min); take(g.box.max); } }
  for (const p of out.points) take(p.at);
  return b.min[0] <= b.max[0] ? b : null;
}

export interface Part { data: MapData; /** The area that was used. It grows when an instance reaches out of it, as those can't be cut. */ box: Box; grew: boolean; /** Where the player can stand, when no start is inside. */ start: Vec3 | null }
/** A map with only what is in the box, closed off all around. */
export function partOf(data: MapData, area: Box, ask: AskInstance): Part {
  const ents = new Map<number, Entity>(), box: Box = { min: [...area.min], max: [...area.max] }, on = (o: Obj) => o.ed.shown && !(o.kind === 'entity' && o.hidden);
  for (const o of data.objects) if (o.kind === 'entity') ents.set(o.uid, o);
  const at = (e: Entity): Vec3 | null => { const o = keyOf(e, 'origin')?.trim().split(/\s+/).map(Number); return o?.length === 3 && o.every(Number.isFinite) ? o as Vec3 : null; };
  // Instances come whole or not at all. One that is mostly in brings the rest of itself along.
  const insts = [...ents.values()].filter((e) => on(e) && /^func_instance$/i.test(classOf(e))).map((e) => ({ e, b: boundsOf(e, data, ask) })), keep = new Set<Entity>();
  for (let more = true; more;) {
    more = false;
    for (const { e, b } of insts) {
      if (keep.has(e)) continue; const o = at(e);
      if (!b) { if (o && inside(box, o)) keep.add(e); continue; }
      if (!overlap(b, box, 1)) continue;
      const cut: Box = { min: b.min.map((x, i) => Math.max(x, box.min[i])) as Vec3, max: b.max.map((x, i) => Math.min(x, box.max[i])) as Vec3 };
      if (size(cut) < size(b) * 0.25 && !inside(box, boxCenter(b), 0)) continue;
      keep.add(e); if (cut.min.some((x, i) => x !== b.min[i]) || cut.max.some((x, i) => x !== b.max[i])) { for (let i = 0; i < 3; i++) { box.min[i] = Math.min(box.min[i], Math.floor(b.min[i])); box.max[i] = Math.max(box.max[i], Math.ceil(b.max[i])); } more = true; }
    }
  }
  const out: Obj[] = [], left = new Map<number, Solid[]>(), sides = new Set<number>(); let uid = 0, id = data.meta.worldId, side = 0;
  for (const o of data.objects) { uid = Math.max(uid, o.uid); id = Math.max(id, o.id); if (o.kind === 'solid') for (const x of o.sides) side = Math.max(side, x.id); }
  for (const s of data.objects) {
    if (s.kind !== 'solid' || !on(s)) continue; const e = s.parent === WORLD ? null : ents.get(s.parent); if (e === undefined || e && !on(e)) continue;
    const cls = e ? classOf(e) : '', g = geoOf(s); if (!g.valid) continue;
    let r: Solid | null = null;
    if (!e || PLAIN.test(cls)) r = clipTo(s, box);
    // A portal between two areas only works whole, and one through the edge has nothing behind it.
    else if (/^func_areaportal/i.test(cls)) r = g.box.min.every((x, i) => x > box.min[i] - 0.1 && g.box.max[i] < box.max[i] + 0.1) ? s : null;
    else { const o = at(e); r = overlap(g.box, box, 1) && (!o || same(o, [0, 0, 0]) || inside(box, o, 0)) ? s : null; }
    if (r) (left.get(s.parent) ?? left.set(s.parent, []).get(s.parent)!).push(r === s ? s : { ...r, sides: r.sides.map((x) => (x.id ? x : { ...x, id: ++side })) });
  }
  for (const l of left.values()) for (const s of l) for (const x of s.sides) sides.add(x.id);
  const world = left.get(WORLD) ?? [], stand = () => spot({ ...data, objects: [...world, ...[...left].filter(([p]) => p !== WORLD).flatMap(([p, l]) => (/^(trigger_|func_(areaportal|illusionary))/i.test(classOf(ents.get(p)!)) ? [] : l.map((s) => ({ ...s, parent: WORLD })))), ...keep] }, box, ask), moved: Entity[] = [];
  const had = new Set<number>(); for (const o of data.objects) if (o.kind === 'solid') had.add(o.parent);
  let start = false;
  for (const e of ents.values()) {
    if (!on(e)) continue; const cls = classOf(e), o = at(e);
    if (/^func_instance$/i.test(cls)) { if (keep.has(e)) out.push(e); continue; }
    if (had.has(e.uid)) { if (left.has(e.uid)) out.push(e); continue; }
    if (/^info_overlay/i.test(cls)) { const l = (keyOf(e, 'sides') ?? '').split(/\s+/).filter((x) => sides.has(Number(x))); if (l.length && (!o || inside(box, o, -1))) out.push(withKey(e, 'sides', l.join(' '))); continue; }
    if (o && inside(box, o)) { if (/^info_player_start$/i.test(cls)) start = true; out.push(keyOf(e, 'sides') ? withKey(e, 'sides', keyOf(e, 'sides')!.split(/\s+/).filter((x) => sides.has(Number(x))).join(' ')) : e); continue; }
    if (!o || ANYWHERE.test(cls)) moved.push(e);
  }
  if (!start) { const p: Placed = { solids: [], points: [] }; gather({ ...data, objects: [...keep] }, ask, () => false, p, undefined, 0, []); start = p.points.some((x) => /^info_player_start$/i.test(x.cls) && inside(box, x.at)); }
  // Anything left standing outside would count as a leak, so it moves in with the rest.
  const safe = start && !moved.some(at) ? null : stand();
  for (const e of moved) out.push(at(e) && safe ? withKey(e, 'origin', vecStr([safe[0], safe[1], safe[2] + 36])) : e);
  for (const l of left.values()) out.push(...l);
  for (let i = 0; i < 3; i++) for (const k of [1, -1]) {
    const b: Box = { min: box.min.map((x) => x - WALL) as Vec3, max: box.max.map((x) => x + WALL) as Vec3 };
    if (k > 0) b.min[i] = box.max[i]; else b.max[i] = box.min[i];
    const s = boxSolid(b, (a, sign) => (a === i && sign === -k ? 'TOOLS/TOOLSBLACK' : 'TOOLS/TOOLSNODRAW')); out.push({ ...s, uid: ++uid, id: ++id, sides: s.sides.map((x) => ({ ...x, id: ++side })) });
  }
  const none = (l: KV[]) => l.filter((k) => !isCordon(k));
  return { data: { ...data, objects: out, meta: { ...data.meta, head: none(data.meta.head), tail: none(data.meta.tail) } }, box, grew: !same(box.min, area.min) || !same(box.max, area.max), start: start ? null : safe };
}

const LOOSE = /^tools[\\/]tools(trigger|clip|playerclip|npcclip|areaportal|hint|skip|skybox|invisibleladder|fog|occluder|blocklight|blocklos|dotted|origin)/i;
/** A place with room for the player, as near the middle as there is one, and inside a room if it can be. */
function spot(data: MapData, box: Box, ask: AskInstance): Vec3 {
  const p: Placed = { solids: [], points: [] }; gather(data, ask, (s) => s.sides.some((x) => LOOSE.test(x.material)), p, undefined, 0, []);
  const l = p.solids.filter(({ s, cls }) => geoOf(s).valid && !/^trigger_/i.test(cls ?? '') && !s.sides.some((x) => LOOSE.test(x.material))).map(({ s }) => geoOf(s)), c = boxCenter(box), step = Math.max(48, Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1]) / 24);
  const ray = (o: Vec3, axis: number, sign: number) => {
    let best = Infinity; const d: Vec3 = [0, 0, 0]; d[axis] = sign;
    for (const g of l) {
      if (g.box.min.some((x, i) => i !== axis && (o[i] < x || o[i] > g.box.max[i])) || (sign > 0 ? g.box.max[axis] < o[axis] : g.box.min[axis] > o[axis])) continue;
      let a = 0, b = Infinity; for (const q of g.planes) { const k = q.n[axis] * sign, h = q.d - (q.n[0] * o[0] + q.n[1] * o[1] + q.n[2] * o[2]); if (Math.abs(k) < 1e-9) { if (h < 0) { a = 1; b = 0; break; } } else if (k > 0) b = Math.min(b, h / k); else a = Math.max(a, h / k); }
      if (a <= b && a < best) best = a;
    }
    return best;
  };
  const free = (q: Vec3) => { const lo: Vec3 = [q[0] - 17, q[1] - 17, q[2] + 0.5], hi: Vec3 = [q[0] + 17, q[1] + 17, q[2] + 73]; return lo.every((x, i) => x > box.min[i]) && hi.every((x, i) => x < box.max[i]) && !l.some((g) => g.box.min.every((x, i) => x < hi[i] && g.box.max[i] > lo[i]) && g.planes.every((k) => k.n.reduce((a, x, i) => a + x * (x > 0 ? lo[i] : hi[i]), 0) < k.d)); };
  const spots: { q: Vec3; d: number }[] = [];
  for (let x = c[0] % step + Math.ceil((box.min[0] - c[0] % step) / step) * step; x < box.max[0]; x += step) for (let y = c[1] % step + Math.ceil((box.min[1] - c[1] % step) / step) * step; y < box.max[1]; y += step) {
    const tops = new Set<number>([box.min[2]]);
    for (const g of l) { if (x < g.box.min[0] || x > g.box.max[0] || y < g.box.min[1] || y > g.box.max[1]) continue; let z = Infinity; for (const k of g.planes) if (k.n[2] > 0.7) z = Math.min(z, (k.d - k.n[0] * x - k.n[1] * y) / k.n[2]); if (Number.isFinite(z)) tops.add(z); }
    for (const z of tops) spots.push({ q: [x, y, z], d: Math.hypot(x - c[0], y - c[1], z - c[2]) });
  }
  let best: Vec3 | null = null, most = -1;
  for (const { q } of spots.sort((a, b) => a.d - b.d)) {
    if (!free(q)) continue; const o: Vec3 = [q[0], q[1], q[2] + 36]; let n = 0; for (let i = 0; i < 3; i++) for (const s of [1, -1]) if (ray(o, i, s) < Infinity) n++;
    if (n > most) { most = n; best = q; if (n === 6) break; }
  }
  return (best ?? [c[0], c[1], box.min[2] + 1]).map((x, i) => (i === 2 ? Math.ceil(x) + 1 : Math.round(x))) as Vec3;
}
