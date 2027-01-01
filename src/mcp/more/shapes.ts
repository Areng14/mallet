import { copyText, isPoint, newEntity, originOf, pasteInto, transformObj, type Tx } from '../../core/doc';
import { isBrushClass } from '../../core/fgd';
import { hiddenIn } from '../../core/gates';
import { carveAll, type Carved, join, joinAll } from '../../core/carve';
import { about, add, applyPoint, type Box, boxCenter, boxSize, compose, dist, dot, emptyBox, IDENT, len, type Mat, mul, norm, rotation, scaling, sub, translation, unionBox, type Vec3, vecStr } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD, withKey } from '../../core/model';
import { isOverlay, riders, transformOverlay } from '../../core/overlay';
import { convexParts, crosses, type P2, tidyOutline } from '../../core/polygon';
import { freshNames } from '../../core/prefab';
import { buildShape, type Shape } from '../../core/shapes';
import { childrenOf } from '../../core/family';
import { remember } from '../../core/reshape';
import { clipSolid, geoOf, hullSolid, merge, planeOf, pushFace, transformSolid, volume } from '../../core/solid';
import { readVMF } from '../../core/vmf';
import type { Hit } from '../../view/editor';
import { Falling } from '../../view/falling';
import { defaultKeys, foot as reach } from '../../view/tools';
import { type Args, type Claude, angles, facing, fix, name, round, type Run, SIDE, wait, within } from '../host';
import { Say } from '../say';
import { along } from '../shot';
import { unclaimed } from './entities';
import { ahead, calm, hits, type Kin, reattach, relay, remake, shell, sidesOf, split, swap, terrain, tidy, planeAt, whole } from './shapes.geo';
export { shared, hits, isBox, passes } from './shapes.geo';

const E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], MANY = 500;
const WAY: Record<string, Vec3> = { floor: [0, 0, -1], ceiling: [0, 0, 1], north: [0, 1, 0], south: [0, -1, 0], east: [1, 0, 0], west: [-1, 0, 0] };
const AT: Record<string, string> = { floor: 'below', ceiling: 'above', north: 'north of', south: 'south of', east: 'east of', west: 'west of' };
const plural = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const names = (c: Claude, l: Obj[], most = 12) => l.slice(0, most).map((o) => c.label(o)).join(', ') + (l.length > most ? ` and ${l.length - most} more` : '');

/** Stops when the user locked something, or it is a part inside a logic gate. */
export function free(c: Claude, uids: Iterable<number>, copies = false) {
  const d = c.d, l = [...uids], all = new Set(l), shut = copies ? [] : l.filter((u) => c.ed.isLocked(u)).map((u) => d.objects.get(u)!), part = l.find((u) => { const g = hiddenIn(d, u); return g && !all.has(g.main); });
  if (shut.length) throw new Say(`The user locked ${names(c, shut, 6)}, so nothing was changed. Ask them to unlock it, or leave it out.`);
  if (part !== undefined) throw new Say(`${c.label(d.objects.get(part)!)} is a hidden part of the logic gate ${c.label(d.objects.get(hiddenIn(d, part)!.main)!)}. Give the gate instead.`);
}
function brushes(c: Claude, r: unknown, what = 'target'): Solid[] {
  const l = c.resolve(r, what), all = c.d.leaves(l.map((o) => o.uid)), s = [...all].map((u) => c.d.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid');
  const bare = l.find((o) => o.kind === 'entity' && !c.d.kids.has(o.uid)); if (bare) throw new Say(`${c.label(bare)} is not made of brushes.`);
  const broken = s.find((o) => !geoOf(o).valid); if (broken) throw new Say(`${c.label(broken)} is a broken brush. problems says what is wrong with it.`);
  return s;
}
const newGroup = (c: Claude, t: Tx) => { const id = c.d.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; return id; };
const hung = (c: Claude, l: Entity[], notes: Set<string>) => { if (l.length) notes.add(`No surface is under ${names(c, l)} any more. Move or delete ${l.length === 1 ? 'it' : 'them'}.`); };
/** Things that move as one: an entity with its brushes, and what the user grouped. */
function units(c: Claude, uids: number[]): number[][] {
  const d = c.d, l: number[][] = [], had = new Set<number>(), want = new Set(uids);
  for (const u of uids) { if (had.has(u)) continue; const o = d.objects.get(u)!; if (o.kind === 'solid' && o.parent !== WORLD) { if (!want.has(o.parent)) { had.add(u); l.push([u]); } continue; } const x = d.whole(u).filter((q) => want.has(q)); x.forEach((q) => had.add(q)); l.push(x.length ? x : [u]); }
  return l;
}
/** The first surfaces in a direction, also those the user has hidden with a filter. */
function look(c: Claude, from: Vec3, dir: Vec3, skip: Set<number>): Hit[] { const ed = c.ed, was = ed.prefs; ed.prefs = { ...was, hide: [] }; try { return along(ed, from, dir, skip); } finally { ed.prefs = was; } }
/** How far a point entity reaches from its origin to the side it stands on. Models that start at their origin stand on that. */
function foot(c: Claude, e: Entity, ax: number, low: boolean): number {
  const m = reach(c.ed, e, ax, low); if (m !== null) return m;
  const k = c.ed.lib.cls(classOf(e)), b = c.ed.scene.entBox(e), o = originOf(e)[ax]; return k?.model || k?.modelFromKey ? 0 : low ? o - b.min[ax] : b.max[ax] - o;
}
const aimAt = (n: Vec3) => vecStr([-Math.asin(Math.max(-1, Math.min(1, n[2]))) * 180 / Math.PI, Math.hypot(n[0], n[1]) < 1e-6 ? 0 : (Math.atan2(n[1], n[0]) * 180 / Math.PI + 360) % 360, 0].map(fix) as Vec3);
function against(c: Claude, e: Entity, way: string, out: boolean): Entity {
  const at = originOf(e), h = look(c, at, WAY[way], new Set())[0]; if (!h) throw new Say(`there is nothing ${AT[way]} [${at.join(', ')}] to put it against. Surfaces made in this same call do not count yet.`);
  let r = withKey(e, 'origin', vecStr(h.point)); if (out) r = withKey(r, 'angles', aimAt(h.normal));
  const ax = [0, 1, 2].reduce((m, i) => (Math.abs(h.normal[i]) > Math.abs(h.normal[m]) + 1e-6 ? i : m), 0), q = [...h.point] as Vec3, up = h.normal[ax] > 0; q[ax] += (up ? 1 : -1) * foot(c, r, ax, up);
  return withKey(r, 'origin', vecStr(round(q)));
}

const TURNS: Record<string, [order: number[], m: Mat]> = {
  // Round shapes point along z. An arch that is stood up keeps its bend on top.
  x: [[1, 2, 0], [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0]], y: [[2, 0, 1], [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0]], archy: [[0, 2, 1], [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0]] };
const whole1 = (s: Solid) => geoOf(s).verts.every((v) => v.every((k) => Math.abs(k - Math.round(k)) < 1e-4));
/** The brushes one item describes: a shape in a box, a hull around corners, or a floor plan with a height. */
export function shapeOf(x: Args, m: string, whole = false): Solid[] {
  const kinds = [x.min || x.max, x.points, x.outline].filter(Boolean).length; if (kinds !== 1) throw new Say('give one of these: min and max, points, or outline with from and to.');
  if (x.points) {
    const p = (x.points as Vec3[]).map((q) => q.map((v) => Math.round(v * 1000) / 1000) as Vec3); if (p.length < 4 || p.length > 64) throw new Say(`a brush needs 4 to 64 corner points, not ${p.length}.`);
    const s = hullSolid(p, undefined, m); if (!s) throw new Say('those points do not make a solid shape. They need at least 4 that are not all on one plane.');
    const v = geoOf(s).verts, lost = p.find((q) => !v.some((k) => dist(q, k) < 0.06)); if (lost) throw new Say(`[${lost.join(', ')}] is not a corner, because it lies inside the shape the other points make or on one of its faces. A brush cannot have dents. Leave that point out, or use several brushes.`);
    return [s];
  }
  if (x.outline) {
    if (x.from === undefined || x.to === undefined || Math.abs(x.to - x.from) < 1) throw new Say('outline needs from and to, at least 1 unit apart.');
    if ((x.outline as number[][]).some((q) => q.length !== 2)) throw new Say('every corner of outline needs exactly two numbers.');
    const l = tidyOutline((x.outline as P2[]).map((q) => q.map((v) => Math.round(v * 1000) / 1000) as P2)); if (l.length < 3) throw new Say('the corners of that outline are all on one line.');
    if (crosses(l)) throw new Say('that outline crosses or touches itself.');
    const ax = 'xyz'.indexOf(x.axis ?? 'z'), [u, w] = [0, 1, 2].filter((i) => i !== ax), parts = convexParts(l), out = parts.flatMap((p) => { const s = hullSolid(p.flatMap((q) => [x.from, x.to].map((k: number) => { const v: Vec3 = [0, 0, 0]; v[u] = q[0]; v[w] = q[1]; v[ax] = k; return v; })), undefined, m); return s ? [s] : []; });
    if (!out.length || out.length !== parts.length) throw new Say('that outline could not be made into brushes. Its corners may be too close together.'); return out;
  }
  if (!x.min || !x.max) throw new Say('a brush needs both min and max.');
  if ([0, 1, 2].some((k) => x.max[k] - x.min[k] < 1)) throw new Say(`max must be at least 1 unit above min on every axis. min is [${x.min}], max is [${x.max}].`);
  const ring = x.shape === 'ring', shape = (ring ? 'torus' : x.shape ?? 'box') as Shape, opts = { sides: x.sides ?? 8, wall: x.wall ?? 16, arc: x.degrees ?? (ring ? 360 : 180), steps: x.steps ?? 8, from: x.start_degrees ?? 0, rise: x.rise ?? 0, facing: x.facing ? ['east', 'north', 'west', 'south'].indexOf(x.facing) : 0 }, b: Box = { min: x.min, max: x.max };
  if (x.axis && x.axis !== 'z' && !/^(cylinder|spike|sphere|arch|torus)$/.test(shape)) throw new Say('axis is for cylinder, spike, sphere, arch, ring and outline. Wedge and stairs take facing.');
  let l: Solid[];
  if (x.axis && x.axis !== 'z') {
    const [order, turn] = TURNS[(shape === 'arch' || ring) && x.axis === 'y' ? 'archy' : x.axis], c = boxCenter(b), h = mul(boxSize(b), 0.5), q = order.map((i) => h[i]) as Vec3;
    l = buildShape(shape, { min: sub(c, q), max: add(c, q) }, opts, m).map((s) => transformSolid(s, about(turn, c), { lock: false, scaleLock: false }));
  } else { const o = { ...opts, whole: !!(x.whole ?? whole) }; l = remember(buildShape(shape, b, o, m), { kind: shape, box: b, o, ax: 2, dir: 1 }); }
  // After turning, as a middle between two units would put the corners off again.
  if ((x.whole ?? whole) && /^(cylinder|spike|arch)$/.test(shape)) l = l.flatMap((s) => (whole1(s) ? [s] : hullSolid(geoOf(s).verts.map((v) => v.map(Math.round) as Vec3), undefined, m) ?? []));
  if (!l.length || l.some((s) => !geoOf(s).valid)) throw new Say('that shape does not fit in that space.'); return l;
}

const CHAIN = /^(path_track|path_corner|move_rope|keyframe_rope)$/i;
export async function create(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, notes = new Set<string>(), made: number[] = [], solids: Solid[] = [], parts = new Map<string, Entity>(), n = a.items.length;
  // How big a model is has to be known before something can stand on it.
  if (ed.lib.fgd) for (const x of a.items as Args[]) if (x.against && x.class) { const e = Object.entries(x.keys ?? {}).reduce((q, [k, v]) => (/^model$/i.test(k) ? withKey(q, k, String(v)) : q), newEntity(defaultKeys(ed, x.class, [0, 0, 0]))), f = ed.lib.modelOf(e); if (f) await Promise.race([ed.lib.loadModel(f), wait(8000)]).catch(() => {}); }
  await calm(c); if (d !== c.d) throw new Say('The user switched to another map in the meantime, so nothing was made.');
  const used = new Set(d.entities().map((e) => keyOf(e, 'targetname')?.toLowerCase())), all = new Set(used);
  c.edit(n === 1 ? `Create ${a.items[0].class ?? (a.items[0].points || a.items[0].outline ? 'brush' : a.items[0].shape ?? 'box')}` : `Create ${n} objects`, (t) => {
    a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
      const chain = x.points && CHAIN.test(x.class ?? ''), brush = x.min || x.max || x.outline || (x.points && !chain), k = x.class && !(x.part_of && parts.has(x.part_of)) ? c.cls(x.class) : null;
      if (brush && x.at) throw new Say('give either at (a point entity) or min and max (a brush), not both.');
      if (!brush && !x.class) throw new Say('give a class with at for an entity, or min and max for a brush.');
      const ent = (at?: Vec3, cls = k!.name, own?: string) => {
        let e = newEntity(defaultKeys(ed, cls, at));
        if (!own && x.name) { if (used.has(x.name.toLowerCase())) notes.add(`There is already something named ${x.name}; connections to that name reach all of them.`); unclaimed(c, name(x.name)); e = withKey(e, 'targetname', name(x.name)); all.add(x.name.toLowerCase()); }
        if (x.angles) e = withKey(e, 'angles', angles(x.angles));
        for (const [q, v] of c.keyvals(cls, x.keys, notes)) e = withKey(e, q, v);
        return own ? withKey(e, 'targetname', own) : e;
      };
      if (x.closed && !chain) throw new Say('closed is only for points of a path or rope.');
      if (!brush) {
        if (isBrushClass(k!)) throw new Say(`${k!.name} is made of brushes, so give it min and max instead of at.`);
        for (const q of ['material', 'faces', 'shape', 'part_of', 'texture_scale', 'whole', 'sides', 'steps', 'wall', 'degrees', 'start_degrees', 'rise', 'facing', 'axis', 'from', 'to']) if (x[q] !== undefined) throw new Say(`${q} is only for brushes.`);
        if (chain) {
          if (x.at || x.against || x.face_out) throw new Say('give points or at, not both. against and face_out go with at.'); if (x.points.length < 2) throw new Say('a path or rope needs at least 2 points.');
          const rope = /rope/i.test(k!.name), key = rope ? 'NextKey' : 'target', base = name(x.name ?? (rope ? 'rope' : 'path')).replace(/_?\d+$/, '') + '_', l: string[] = []; let m = 1;
          for (const _ of x.points) { while (all.has((base + m).toLowerCase())) m++; all.add((base + m).toLowerCase()); l.push(base + m); }
          x.points.forEach((p: Vec3, j: number) => { const cls = j && /^move_rope$/i.test(k!.name) ? c.cls('keyframe_rope').name : k!.name, to = l[j + 1] ?? (x.closed ? l[0] : undefined); let e = ent(p, cls, l[j]); if (to) e = withKey(e, key, to); made.push(t.add(e).uid); }); return;
        }
        if (!x.at) throw new Say(`${k!.name} needs at, the point where it goes.`);
        if (x.face_out && (!x.against || x.angles)) throw new Say(x.angles ? 'give angles or face_out, not both.' : 'face_out needs against.');
        const e = ent(x.at); made.push(t.add(x.against ? against(c, e, x.against, !!x.face_out) : e).uid); return;
      }
      for (const q of ['against', 'face_out']) if (x[q]) throw new Say(`${q} is only for point entities.`);
      if (k && !isBrushClass(k)) throw new Say(`${k.name} is a point entity, so give it at instead of ${x.points || x.outline ? 'corners' : 'min and max'}.`);
      if (x.angles) throw new Say('at and angles are only for point entities.');
      const m = x.material ? c.mat(x.material) : k && /^trigger_/i.test(k.name) ? 'tools/toolstrigger' : ed.prefs.material; let l = shapeOf(x, m, ed.prefs.whole);
      if (x.faces) { const f = Object.entries(x.faces as Record<string, string>).map(([q, v]) => { if (!SIDE[q.toLowerCase()]) throw new Say(`faces has no side "${q}". Use top, bottom, north, south, east or west.`); return [q.toLowerCase(), c.mat(v)] as const; }); l = l.map((s) => ({ ...s, sides: s.sides.map((q, j) => ({ ...q, material: f.find(([w]) => w === facing(geoOf(s).planes[j].n))?.[1] ?? q.material })) })); }
      // As the user's own new brushes are.
      const scale = x.texture_scale ?? ed.prefs.texScale; l = l.map((s) => ({ ...s, sides: s.sides.map((q) => ({ ...q, lightmap: ed.prefs.lightScale, u: { ...q.u, scale }, v: { ...q.v, scale } })) }));
      let parent = WORLD;
      if (x.part_of) { if (!parts.has(x.part_of)) { if (!k) throw new Say(`the first item of "${x.part_of}" needs a class.`); const e = t.add(ent()); parts.set(x.part_of, e); made.push(e.uid); } parent = parts.get(x.part_of)!.uid; } else if (k) { const e = t.add(ent()); parent = e.uid; made.push(e.uid); }
      const group = parent === WORLD && l.length > 1 ? newGroup(c, t) : undefined;
      for (const s of l) { const r = t.add({ ...s, parent, ed: { ...s.ed, group } }); solids.push(r); if (parent === WORLD) made.push(r.uid); }
    }));
  });
  const over = c.overlaps(solids.filter((s) => s.parent === WORLD)); if (over) notes.add(over);
  return c.done(`Added ${made.length} ${made.length === 1 ? 'object' : 'objects'}.`, made, notes);
}

const boxOf = (c: Claude, l: Obj[]): Box => { const b = emptyBox(), s = l.filter((o) => o.kind === 'solid'); for (const o of s.length ? s : l) unionBox(b, o.kind === 'solid' ? geoOf(o).box : c.ed.scene.entBox(o)); return b; };
export function transform(c: Claude, a: Args) {
  const ed = c.ed, d = c.d, notes = new Set<string>(); let l = c.resolve(a.target);
  if (a.whole_groups) l = [...new Set(l.flatMap((o) => (o.kind === 'solid' && o.parent !== WORLD ? [o.uid] : d.whole(o.uid))))].map((u) => d.objects.get(u)!);
  const uids = l.map((o) => o.uid), all = d.leaves(uids), copies = a.copies as number | undefined; free(c, all, !!copies);
  if (a.move && a.to) throw new Say('Give move or to, not both.');
  if (!['move', 'to', 'rotate', 'scale', 'size', 'bounds', 'lean', 'snap', 'rest_on'].some((k) => a[k])) throw new Say('Say what to do: move, to, rotate, scale, size, bounds, lean, snap or rest_on.');
  if ([a.scale, a.size, a.bounds].filter(Boolean).length > 1) throw new Say('Give only one of scale, size and bounds.');
  if (a.scale?.some((v: number) => !v)) throw new Say('scale cannot be 0. Use 1 to leave an axis alone.');
  if (a.hold && !a.size) throw new Say('hold goes with size.'); if (a.grid && !a.snap) throw new Say('grid goes with snap.');
  for (const k of ['new_names', 'turn_in_place', 'group_copies']) if (a[k] && !copies) throw new Say(`${k} only works with copies.`);
  if (copies) { for (const k of ['size', 'bounds', 'lean', 'snap', 'rest_on']) if (a[k]) throw new Say(`${k} does not work with copies. Make the copies first, then change them.`); if (all.size * copies > 5000) throw new Say(`That would make ${all.size * copies} objects. 5000 at a time is the most.`); }
  const solids = [...all].map((u) => d.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid'); if ((a.size || a.bounds || a.lean) && !solids.length) throw new Say(`${a.size ? 'size' : a.bounds ? 'bounds' : 'lean'} is only for brushes.`);
  // Overlays lie on brushes, so they go where those go.
  const ride = solids.length ? riders(d, all) : [], ids = new Set(solids.flatMap((s) => s.sides.map((x) => x.id)));
  if (ride.length) { if (!copies) for (const e of ride) all.add(e.uid); notes.add(`${plural(ride.length, 'overlay')} on ${solids.length === 1 ? 'it' : 'them'} went along: ${names(c, ride)}.`); }
  // What is attached rides along, as in the editor, but never stretches.
  const rides = !['scale', 'size', 'bounds', 'lean'].some((k) => a[k]) && !copies && a.snap !== 'corners'; if (a.with_attached && !rides) throw new Say('with_attached is for moving and rotating, without scale, size, bounds, lean, copies or snap corners.');
  const tow = rides && (a.with_attached ?? ed.prefs.children) ? childrenOf(d, uids, (u) => ed.isLocked(u)) : new Set<number>(); if (tow.size) { for (const e of riders(d, tow)) tow.add(e.uid); for (const u of tow) all.add(u); const up = [...tow].map((u) => d.objects.get(u)!).filter((o) => o.kind === 'entity'); notes.add(`Attached to it, so ${up.length === 1 ? 'this' : 'these'} moved along: ${names(c, up)}. with_attached false leaves ${up.length === 1 ? 'it' : 'them'} in place.`); }
  const box = ed.bounds(uids), one = l.length === 1 && l[0].kind === 'entity' && isPoint(d, l[0]) ? originOf(l[0]) : null, mid = one ?? boxCenter(box).map((v) => Math.round(v * 2) / 2) as Vec3, size = boxSize(box);
  let grow: Mat = IDENT, lean: Mat | null = null;
  if (a.scale) grow = about(scaling(a.scale), a.about ?? mid);
  if (a.size) { const f: Vec3 = [1, 1, 1]; (a.size as (number | null)[]).forEach((v, i) => { if (v === null) return; if (v <= 0 || size[i] < 0.01) throw new Say('every size must be above 0, or null to keep it.'); f[i] = v / size[i]; }); grow = about(scaling(f), a.hold === 'high' ? box.max : a.hold === 'middle' ? boxCenter(box) : box.min); }
  if (a.bounds) { const { min, max } = a.bounds as Box; if ([0, 1, 2].some((i) => max[i] - min[i] < 0.1 || size[i] < 0.01)) throw new Say('bounds needs max above min on every axis.'); grow = compose(translation(min), compose(scaling([0, 1, 2].map((i) => (max[i] - min[i]) / size[i]) as Vec3), translation(mul(box.min, -1)))); }
  if (a.lean) {
    const n = SIDE[a.lean.side], ax = n.findIndex((v) => v), s = n[ax]; if (a.lean.by[ax]) throw new Say(`The ${a.lean.side} side can only slide along itself, so by must be 0 on ${'xyz'[ax]}. Use size to change that.`);
    const lo = applyPoint(grow, box.min)[ax], hi = applyPoint(grow, box.max)[ax], m = [...IDENT] as Mat, span = Math.abs(hi - lo), hold = s > 0 ? Math.min(lo, hi) : Math.max(lo, hi); if (span < 0.01) throw new Say('That has no thickness to lean over.');
    for (const i of [0, 1, 2]) if (i !== ax) { m[i * 4 + ax] = a.lean.by[i] * s / span; m[i * 4 + 3] = -m[i * 4 + ax] * hold; } lean = m;
  }
  const first = lean ? compose(lean, grow) : grow, turn = a.rotate ? rotation('xyz'.indexOf(a.rotate.axis ?? 'z'), a.rotate.degrees) : IDENT, at0 = applyPoint(first, mid), spun = about(turn, a.about ?? at0), by: Vec3 = a.move ?? (a.to ? sub(a.to, applyPoint(spun, at0)) : [0, 0, 0]);
  const rest = compose(translation(by), spun), lock = { lock: a.keep_textures ?? (copies ? true : ed.prefs.lock), scaleLock: a.stretch_textures ?? (copies ? true : ed.prefs.scaleLock) };
  const check = <T extends Obj>(o: T): T => { if (o.kind === 'solid' && !geoOf(o).valid) throw new Say(`That would break brush #${o.id}. Nothing was changed.`); return o; };
  const word = [(a.size || a.bounds) && 'Resize', a.scale && 'Scale', a.lean && 'Lean', a.rotate && 'Rotate', (a.move || a.to) && 'Move', a.snap && 'Snap', a.rest_on && 'Rest'].filter(Boolean).join(' and ').replace(/ and (?=.* and )/g, ', ');
  if (copies) {
    const made: number[] = [], who = new Set(l.map((o) => (o.kind === 'entity' && keyOf(o, 'targetname')) || '').filter(Boolean)), once = compose(rest, grow), spin = compose(turn, a.scale ? scaling(a.scale) : IDENT); let loose = 0; const side0 = d.nextSide;
    c.edit(`Make ${copies} ${copies === 1 ? 'copy' : 'copies'}`, (t) => {
      const data = readVMF(copyText(d, [...uids, ...ride.map((e) => e.uid)])); let m = IDENT as Mat, s = IDENT as Mat;
      for (let i = 0; i < copies; i++) {
        if (a.turn_in_place) { s = compose(spin, s); m = compose(translation(mul(by, i + 1)), about(s, a.about ?? mid)); } else m = compose(once, m);
        const l2 = pasteInto(t, a.new_names ? freshNames(data, ahead(t)) : data, (o) => check(transformObj(o, m, lock))); made.push(...l2);
        for (const u of l2) { const e = t.get(u); if (isOverlay(e) && sidesOf(e).every((x) => x < side0) && !reattach(t, u)) loose++; }
      }
      if (a.group_copies) { const id = newGroup(c, t); for (const u of [...uids, ...made]) { const o = t.get(u); if (o && (o.kind === 'entity' || o.parent === WORLD)) t.set({ ...o, ed: { ...o.ed, group: id } }); } }
      if (!a.new_names && made.some((u) => { const o = t.get(u), n = o?.kind === 'entity' && keyOf(o, 'targetname'); return n && who.has(n); })) notes.add('The copies have the same names as the originals, so connections reach all of them. new_names gives each copy its own.');
    });
    const out = l.filter((o) => o.kind === 'solid' && o.parent !== WORLD); if (out.length) notes.add(`The copies of ${names(c, out, 6)} are world brushes, not parts of the entity. Copy the entity to get another one of it.`);
    if (loose) notes.add(`${plural(loose, 'copied overlay has', 'copied overlays have')} no surface under ${loose === 1 ? 'it' : 'them'}.`);
    const over = c.overlaps([...d.leaves(made)].map((u) => d.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid')); if (over) notes.add(over);
    return c.done(`Made ${copies} ${copies === 1 ? 'copy' : 'copies'}.`, made, notes);
  }
  // A point entity has no shape of its own to lean, only its place changes.
  const steps: ((o: Obj) => Obj)[] = lean ? [(o) => transformObj(o, grow, lock), (o) => { if (o.kind === 'solid' || isOverlay(o)) return transformObj(o, lean!, lock); const p = originOf(o); return keyOf(o, 'origin') === undefined ? o : transformObj(o, translation(sub(applyPoint(lean!, p), p)), lock); }, (o) => transformObj(o, rest, lock)] : [(o) => transformObj(o, compose(rest, grow), lock)];
  const now = new Map<number, Obj>(), had = hits(d, solids.length > MANY ? [] : solids), rested: object[] = []; for (const u of all) { const o = d.objects.get(u); if (o) now.set(u, check(steps.reduce((q, f) => f(q), o))); }
  const alone = (u: number[]) => { const o = u.length === 1 ? now.get(u[0]) : null; return o?.kind === 'entity' && isPoint(d, o) && !isOverlay(o) ? o : null; }, own1 = (u: number[]) => { const s = new Set(d.leaves(u)); for (const e of riders(d, s)) if (now.has(e.uid)) s.add(e.uid); return [...s].filter((x) => now.has(x)); };
  const shift = (u: number[], v: Vec3) => { if (len(v) > 1e-6) for (const x of new Set([...own1(u), ...(tow.size ? [...childrenOf(d, u)].filter((k) => tow.has(k)) : [])])) if (now.has(x)) now.set(x, check(transformObj(now.get(x)!, translation(v), { ...lock, scaleLock: true }))); };
  if (a.snap) {
    const g = a.grid ?? ed.prefs.grid, on = (p: Vec3) => p.map((v) => Math.round(v / g) * g + 0) as Vec3;
    if (a.snap === 'corners') {
      if (!solids.length) throw new Say('snap corners is only for brushes.');
      for (const s of solids) { const o = now.get(s.uid) as Solid, r = remake(o, geoOf(o).verts.map(on)); if (!r || Array.isArray(r)) throw new Say(`Brush #${s.id} would lose its shape on a grid of ${g}. Use a smaller grid.`); now.set(s.uid, r); }
      for (const [u, o] of now) if (o.kind === 'entity' && !isOverlay(o) && isPoint(d, o)) now.set(u, transformObj(o, translation(sub(on(originOf(o)), originOf(o))), lock));
    } else for (const u of a.snap === 'together' ? [uids] : units(c, uids)) { const e = alone(u), p = e ? originOf(e) : boxOf(c, own1(u).map((x) => now.get(x)!)).min; shift(u, sub(on(p), p)); }
  }
  if (a.rest_on) {
    const dir = WAY[a.rest_on], ax = dir.findIndex((v) => v), s = dir[ax], cross = [0, 1, 2].filter((i) => i !== ax), done: { b: Box; u: number[] }[] = [], none: Obj[] = [];
    const list = units(c, uids).filter((u) => u.some((x) => !isOverlay(now.get(x)))).map((u) => { const e = alone(u), b0 = boxOf(c, own1(u).map((x) => now.get(x)!)), b: Box = { min: [...b0.min], max: [...b0.max] }; if (e) { const o = originOf(e)[ax], f = foot(c, e, ax, s < 0); if (s < 0) b.min[ax] = o - f; else b.max[ax] = o + f; } return { u, b }; });
    if (!list.length) throw new Say('rest_on does not work on overlays. They already lie on a surface.');
    for (const { u, b } of list.sort((p, q) => (s < 0 ? p.b.min[ax] - q.b.min[ax] : q.b.max[ax] - p.b.max[ax]))) {
      const edge = s < 0 ? b.min[ax] : b.max[ax], inn = Math.min(Math.max(1, (b.max[ax] - b.min[ax]) / 2), 16), m = boxCenter(b), z = boxSize(b); let best = Infinity, on: Obj | undefined;
      for (const [p, q] of [[0, 0], [-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) { const o = [...m] as Vec3; o[cross[0]] += z[cross[0]] * p; o[cross[1]] += z[cross[1]] * q; o[ax] = edge - s * inn; const h = look(c, o, dir, all)[0]; if (h && h.t - inn < best) { best = h.t - inn; on = d.objects.get(h.uid); } }
      // Things moved in the same call can end up on each other.
      for (const x of done) if (cross.every((i) => x.b.max[i] > b.min[i] + 0.01 && x.b.min[i] < b.max[i] - 0.01)) { const t = ((s < 0 ? x.b.max[ax] : x.b.min[ax]) - edge) * s; if (t > -inn && t < best) { best = t; on = d.objects.get(x.u[0]); } }
      if (best === Infinity) { none.push(d.objects.get(u[0])!); continue; }
      const v: Vec3 = [0, 0, 0]; v[ax] = fix(best * s); shift(u, v); done.push({ u, b: { min: add(b.min, v), max: add(b.max, v) } }); rested.push({ object: c.label(d.objects.get(u[0])!), moved: fix(best), on: on ? c.label(on) : undefined });
    }
    if (!done.length) throw new Say(`There is nothing ${a.rest_on === 'floor' ? 'under' : AT[a.rest_on]} ${names(c, none, 6)} to rest on. Nothing was changed.`);
    if (none.length) notes.add(`Nothing is ${a.rest_on === 'floor' ? 'under' : AT[a.rest_on]} ${names(c, none)}, so ${none.length === 1 ? 'it did' : 'they did'} not rest on anything.`); if (ed.hidden.size) notes.add('Objects the user has hidden do not count as something to rest on.');
  }
  c.edit(word, (t) => {
    const kin: Kin = new Map(), changed: Solid[] = [], loose: Entity[] = [];
    for (const [u, o] of now) { const was = d.objects.get(u)!; if (o.kind === 'solid' && a.snap === 'corners') { swap(t, was as Solid, o, kin); changed.push(o); } else t.set(o); }
    if (changed.length) loose.push(...relay(t, kin, changed));
    // An overlay that moved without its brush is laid on what is under it now.
    for (const [u, o] of now) if (isOverlay(o) && !sidesOf(o).some((x) => ids.has(x)) && !reattach(t, u)) loose.push(o);
    hung(c, loose, notes);
  });
  const after = solids.length > MANY ? [] : solids.map((s) => d.objects.get(s.uid) as Solid), fresh = [...hits(d, after)].filter((u) => !had.has(u)).map((u) => d.objects.get(u)!); if (fresh.length) notes.add(`${solids.length === 1 ? 'It now overlaps' : 'They now overlap'} ${names(c, fresh)}.`);
  const off = after.filter((s, i) => !whole(s) && whole(solids[i])); if (off.length) notes.add(`${names(c, off, 6)} ${off.length === 1 ? 'has' : 'have'} corners that are not on whole numbers now, which can cause leaks. snap corners fixes that.`);
  if (terrain(after) < terrain(solids)) notes.add('Terrain on faces that lost their four corners is gone.');
  return { ...c.done(`${word} done.`, uids, notes), ...(rested.length ? { rested: rested.slice(0, 60) } : {}) };
}

/** The plane an AI describes, with its normal towards what it calls the higher side. */
function cutPlane(a: Args, box: Box): [Vec3, Vec3, Vec3] {
  const kinds = [a.axis, a.points, a.normal].filter(Boolean).length; if (kinds !== 1) throw new Say('Give one of these: axis (with at), points, or normal with through.');
  if (a.at !== undefined && !a.axis) throw new Say('at goes with axis.'); if (a.through && !a.normal) throw new Say('through goes with normal.');
  if (a.axis) { const i = 'xyz'.indexOf(a.axis), o = boxCenter(box); if (a.at !== undefined) o[i] = a.at; return planeAt(E[i], o); }
  if (a.normal) { if (len(a.normal) < 1e-6) throw new Say('normal cannot be 0 on every axis.'); return planeAt(norm(a.normal), a.through ?? boxCenter(box)); }
  const p = a.points as [Vec3, Vec3, Vec3], n = planeOf(p).n; if (len(n) < 0.5) throw new Say('Those three points are on one line. A plane needs three that are not.');
  const k = [2, 1, 0].reduce((m, i) => (Math.abs(n[i]) > Math.abs(n[m]) + 1e-6 ? i : m), 2); return n[k] > 0 ? p : [p[2], p[1], p[0]];
}
function cut(c: Claude, a: Args) {
  const l = brushes(c, a.target), keep = a.keep ?? 'both', m = a.material && c.mat(a.material), notes = new Set<string>(); free(c, l.map((s) => s.uid));
  const p = cutPlane(a, c.ed.bounds(l.map((s) => s.uid))), k = a.pieces ?? 2, n = planeOf(p).n;
  if (a.pieces && (keep !== 'both' || a.at !== undefined || a.through)) throw new Say('pieces cuts the whole into equal slices, so leave out keep, at and through.');
  const jobs: { s: Solid; parts: Solid[] }[] = [], missed: Solid[] = [], thin: Solid[] = [];
  if (a.pieces) {
    const ds = l.flatMap((s) => geoOf(s).verts.map((v) => dot(n, v))), lo = Math.min(...ds), step = (Math.max(...ds) - lo) / k, base = dot(n, p[0]);
    for (const s of l) { let rest: Solid | null = s; const parts: Solid[] = []; for (let i = 1; i < k && rest; i++) { const by = mul(n, lo + step * i - base), [back, front]: [Solid | null, Solid | null] = clipSolid(rest, p.map((q) => add(q, by)) as [Vec3, Vec3, Vec3], m); if (back) parts.push(back); rest = front; } if (rest) parts.push(rest); if (parts.length > 1) jobs.push({ s, parts }); else missed.push(s); }
  } else for (const s of l) { const ds = geoOf(s).verts.map((v) => dot(n, v) - planeOf(p).d); if (ds.every((v) => v <= 0.01) || ds.every((v) => v >= -0.01)) { missed.push(s); continue; } const [back, front] = clipSolid(s, p, m); if (!back || !front) thin.push(s); else jobs.push({ s, parts: keep === 'both' ? [back, front] : [keep === 'higher' ? front : back] }); }
  const lost = jobs.find(({ s, parts }) => Math.abs(parts.reduce((q, x) => q + volume(x), 0) - volume(s)) > volume(s) * 0.01 + 1); if (keep === 'both' && lost) throw new Say(`The slices of brush #${lost.s.id} would be too thin. Use fewer pieces.`);
  if (!jobs.length) throw new Say(a.pieces ? `${k} slices would be too thin. Use fewer pieces.` : thin.length ? 'The cut runs so close to a face that a piece would be too thin to be a brush.' : 'The cut does not pass through any of these brushes. inspect shows where their corners are.');
  if (jobs.reduce((q, j) => q + j.parts.length, 0) > MANY) throw new Say(`That would make more than ${MANY} pieces. Use fewer.`);
  const out: Solid[] = [];
  c.edit(a.pieces ? 'Slice' : 'Cut', (t) => { const kin: Kin = new Map(); for (const { s, parts } of jobs) out.push(...split(t, s, parts, kin)); hung(c, relay(t, kin, out), notes); });
  if (missed.length) notes.add(`The cut missed ${names(c, missed)}, so ${missed.length === 1 ? 'it was' : 'they were'} left alone.`); if (thin.length) notes.add(`${names(c, thin)} stayed whole, because a piece would be too thin.`);
  if (terrain(out) < terrain(jobs.map((j) => j.s))) notes.add('Terrain on the faces that were cut is gone.');
  return c.done(keep === 'both' ? `Cut ${plural(jobs.length, 'brush', 'brushes')} into ${out.length} pieces.` : `Cut ${plural(jobs.length, 'brush', 'brushes')} and kept the ${keep} side.`, out.map((s) => s.uid), notes);
}

function cutHole(c: Claude, a: Args) {
  const notes = new Set<string>(), by = a.by !== undefined ? brushes(c, a.by, 'by') : null, mine = new Set(by?.map((s) => s.uid)), l = brushes(c, a.target).filter((s) => !mine.has(s.uid)); free(c, [...l.map((s) => s.uid), ...(a.delete_cutter ? mine : [])]);
  if (by && (a.min || a.max || a.shape || a.material)) throw new Say('Give by, or min and max with a shape. material goes with min and max.'); if (a.delete_cutter && !by) throw new Say('delete_cutter goes with by.');
  if (!by && (!a.min || !a.max)) throw new Say('Say where the hole goes, with min and max, or by with brushes that have its shape.'); if (!l.length) throw new Say('target is the same as by.');
  const HOLE = '//hole', skin = a.material && c.mat(a.material), tool = by ?? shapeOf(a, skin ? HOLE : 'tools/toolsnodraw'); let n: Carved = { brushes: 0, gone: 0, pieces: 0, no: 0, terrain: 0 }; const made: number[] = [];
  c.edit('Cut hole', (t) => {
    n = carveAll(t, l, tool);
    if (!n.brushes && !n.gone) throw new Say(n.terrain ? 'The brush has terrain on it that would be lost, so it was left whole.' : n.no ? 'The pieces left around that hole would be too thin, so nothing was cut. Move or resize the hole a little.' : 'That does not reach into the target, so there is nothing to cut. measure and inspect show where it is.');
    if (n.pieces > MANY) throw new Say(`That would leave ${n.pieces} pieces. Use a simpler shape.`);
    // Carving gives tool materials the look of the wall, so a chosen one is only filled in now.
    for (const [u, o] of [...t.touched]) if (o?.kind === 'solid') { made.push(u); if (skin) t.set({ ...o, sides: o.sides.map((x) => (x.material === HOLE ? { ...x, material: skin } : x)) }); }
    const cut = made.map((u) => t.get(u) as Solid), kin: Kin = new Map(cut.flatMap((s) => s.sides.map((x) => [x.id, [x.id]] as [number, number[]]))), bare = [...t.touched.values()].filter((o): o is Entity => isOverlay(o) && !sidesOf(o).length);
    hung(c, [...bare, ...relay(t, kin, cut)], notes);
    if (a.delete_cutter) { for (const u of mine) t.remove(u); tidy(t, by!.map((s) => s.parent)); }
  });
  if (n.no) notes.add(`${plural(n.no, 'brush was', 'brushes were')} left whole, because the pieces would be too thin.`); if (n.terrain) notes.add(`${plural(n.terrain, 'brush was', 'brushes were')} left whole to keep the terrain on ${n.terrain === 1 ? 'it' : 'them'}.`);
  if (n.gone) notes.add(`${plural(n.gone, 'brush', 'brushes')} lay all inside the hole and ${n.gone === 1 ? 'is' : 'are'} gone.`);
  return { ...c.done(`Cut a hole in ${plural(n.brushes + n.gone, 'brush', 'brushes')}. ${plural(n.pieces, 'piece')} left.`, made, notes) };
}

const faceAt = (c: Claude, s: Solid, f: string | number): number => {
  const g = geoOf(s), t = String(f).toLowerCase(), i = s.sides.findIndex((x, k) => (SIDE[t] ? facing(g.planes[k].n) === t : String(x.id) === t));
  if (i < 0) throw new Say(`${c.label(s)} has no face "${f}". Its faces are ${s.sides.map((x, k) => `${x.id} (${facing(g.planes[k].n)})`).slice(0, 30).join(', ')}.`); return i;
};
function reshape(c: Claude, a: Args) {
  const d = c.d, act = a.action as string, l = brushes(c, a.target), notes = new Set<string>(), takes: Record<string, string[]> = { corners: ['moves', 'add'], push_face: ['face', 'by', 'to'], hollow: ['wall', 'outside', 'open'], merge: ['any_that_fit', 'ignore_materials'] }; free(c, l.map((s) => s.uid));
  for (const [k, v] of Object.entries(takes)) if (k !== act) for (const q of v) if (a[q] !== undefined && !takes[act].includes(q)) throw new Say(`${q} goes with action ${k}.`);
  const out: Solid[] = [], kin: Kin = new Map(), end = (text: string) => { if (terrain(out.map((s) => d.objects.get(s.uid) as Solid).filter(Boolean)) < terrain(l)) notes.add('Terrain on faces that changed shape is gone.'); return c.done(text, out.map((s) => s.uid), notes); };
  if (act === 'corners') {
    if (!a.moves && !a.add) throw new Say('Give moves or add.'); const moves = (a.moves ?? []) as { from: Vec3; to?: Vec3; by?: Vec3 }[], hit = moves.map(() => 0);
    moves.forEach((m, i) => { if (!m.to === !m.by) throw new Say(`Move ${i + 1} needs either to or by.`); }); if (a.add && l.length > 1) throw new Say('add works on one brush at a time.');
    const next = l.map((s) => {
      const v = geoOf(s).verts; let moved = false; const p = v.map((q) => { const i = moves.findIndex((m) => dist(m.from, q) < 0.1); if (i < 0) return q; hit[i]++; moved = true; return moves[i].to ?? add(q, moves[i].by!); });
      if (!moved && !a.add) return null; const r = remake(s, [...p, ...((a.add ?? []) as Vec3[])]);
      if (!r) throw new Say(`${c.label(s)} would become flat or broken.`); if (Array.isArray(r)) throw new Say(`In ${c.label(s)}, the corner at [${round(r).join(', ')}] would end up inside the brush or in the middle of a face. A brush cannot have dents.`); return { s, r };
    });
    const lost = hit.findIndex((n) => !n); if (lost >= 0) throw new Say(`No corner is at [${moves[lost].from.join(', ')}]. ${l.length === 1 ? 'Its corners are' : `The corners of ${c.label(l[0])} are`} ${geoOf(l[0]).verts.slice(0, 24).map((v) => `[${round(v).join(', ')}]`).join(' ')}.`);
    c.edit('Move corners', (t) => { for (const x of next) if (x) out.push(swap(t, x.s, x.r, kin)); hung(c, relay(t, kin, out), notes); });
    const more = next.filter((x) => x && x.r.sides.length > x.s.sides.length); if (more.length && !a.add) notes.add(`Some faces of ${names(c, more.map((x) => x!.s), 6)} were no longer flat, so they were split.`);
    return end(`Changed ${plural(out.length, 'brush', 'brushes')}.`);
  }
  if (act === 'push_face') {
    if (a.face === undefined || (a.by === undefined) === (a.to === undefined)) throw new Say('push_face needs face, and either by or to.');
    const next = l.map((s) => { const i = faceAt(c, s, a.face), p = geoOf(s).planes[i], ax = p.n.findIndex((v) => Math.abs(v) > 0.9999); if (a.to !== undefined && ax < 0) throw new Say('to only works on faces that are not slanted. Use by.'); const by = a.by ?? a.to * Math.sign(p.n[ax]) - p.d, r = pushFace(s, i, by); if (!r) throw new Say(`${c.label(s)} would lose a face or vanish. That face can only move less far.`); return { s, r, id: s.sides[i].id, v: mul(p.n, by) }; });
    if (next.every((x) => len(x.v) < 1e-6)) throw new Say('The face is already there.'); const had = hits(d, l);
    c.edit('Push face', (t) => { const gone = new Map<number, Vec3>(); for (const { s, r, id, v } of next) { t.set(r); out.push(r); gone.set(id, v); for (const x of s.sides) kin.set(x.id, [x.id]); } for (const e of d.entities()) if (isOverlay(e)) { const on = sidesOf(e), v = gone.get(on[0]); if (v && on.every((x) => { const w = gone.get(x); return w && dist(w, v) < 1e-3; })) t.set(transformOverlay(e, translation(v))); } hung(c, relay(t, kin, out), notes); });
    const fresh = [...hits(d, out)].filter((u) => !had.has(u)).map((u) => d.objects.get(u)!); if (fresh.length) notes.add(`Now overlaps ${names(c, fresh)}.`);
    return end(`Moved the face of ${plural(out.length, 'brush', 'brushes')}.`);
  }
  if (act === 'hollow') {
    if (!a.wall) throw new Say('hollow needs wall, the thickness of the walls.'); const open = ((a.open ?? []) as string[]).map((f) => SIDE[f]);
    const next = l.map((s) => { const g = geoOf(s); for (const f of a.open ?? []) if (!g.planes.some((p) => facing(p.n) === f)) throw new Say(`${c.label(s)} has no flat ${f} face to leave open.`); const r = shell(s, a.outside ? -a.wall : a.wall, (n) => open.some((o) => dot(o, n) > 0.999)); if (!r) throw new Say(`Walls of ${a.wall} do not fit in ${c.label(s)}, or everything would be open.`); return { s, r }; });
    const n = next.reduce((q, x) => q + x.r.length, 0); if (n > MANY) throw new Say(`That would make ${n} brushes. Use a shape with fewer sides.`);
    c.edit('Hollow', (t) => { for (const { s, r } of next) { const group = s.parent === WORLD ? newGroup(c, t) : s.ed.group; out.push(...split(t, s, r, kin, { ...s.ed, group })); } hung(c, relay(t, kin, out), notes); });
    return end(`Made ${plural(n, 'wall')}.`);
  }
  if (l.length < 2) throw new Say('merge needs two or more brushes.');
  const groups = new Map<number, Solid[]>(); for (const s of l) (groups.get(s.parent) ?? groups.set(s.parent, []).get(s.parent)!).push(s);
  let jobs: { r: Solid; from: Solid[] }[];
  if (a.any_that_fit) {
    jobs = [...groups.values()].flatMap((g) => {
      const list = g.map((s) => ({ r: s, from: [s] }));
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const r = join(list[i].r, list[j].r, !!a.ignore_materials); if (r) { list[i] = { r, from: [...list[i].from, ...list[j].from] }; list.splice(j, 1); i = -1; break; } }
      return list.filter((x) => x.from.length > 1);
    });
    if (!jobs.length) throw new Say(`No two of these can become one. Brushes only join when they share a whole face${a.ignore_materials ? '' : ' and their outer faces look the same (ignore_materials skips that)'}.`);
  } else {
    if (groups.size > 1) throw new Say('These brushes belong to different entities. Merge those of one at a time, or use any_that_fit.');
    const r = merge(l); if (!r) throw new Say('Together these brushes do not make one simple shape without dents or gaps. any_that_fit joins the ones that do.');
    if (!a.ignore_materials && !joinAll(l).some((x) => Math.abs(volume(x) - volume(r)) < 1)) { const f = r.sides.find((x) => { const p = planeOf(x.plane); return new Set(l.flatMap((s) => s.sides.filter((_, i) => { const q = geoOf(s).planes[i]; return dot(p.n, q.n) > 0.9999 && Math.abs(p.d - q.d) < 0.1; }).map((y) => y.material.toLowerCase()))).size > 1; }); if (f) throw new Say(`The ${facing(planeOf(f.plane).n)} face would lose one of its materials. Use ignore_materials to merge anyway.`); }
    jobs = [{ r, from: l }];
  }
  c.edit('Merge', (t) => {
    for (const { r, from } of jobs) {
      const x = swap(t, from[0], { ...r, uid: from[0].uid, id: from[0].id }, kin); out.push(x);
      for (const s of from) { if (s !== from[0]) t.remove(s.uid); s.sides.forEach((q, i) => { const p = geoOf(s).planes[i], y = x.sides.find((w) => { const z = planeOf(w.plane); return dot(z.n, p.n) > 0.9999 && Math.abs(z.d - p.d) < 0.1; }); kin.set(q.id, y ? [y.id] : []); }); }
    }
    hung(c, relay(t, kin, out), notes);
  });
  return end(`Merged ${plural(jobs.reduce((q, x) => q + x.from.length, 0), 'brush', 'brushes')} into ${out.length}.`);
}

function arrange(c: Claude, a: Args) {
  const d = c.d, ax = 'xyz'.indexOf(a.axis), notes = new Set<string>(), l = c.resolve(a.target); if (!a.line_up && !a.even_gaps && a.gap === undefined) throw new Say('Say how: line_up, even_gaps or gap.');
  if ([a.line_up, a.even_gaps, a.gap !== undefined].filter(Boolean).length > 1) throw new Say('Give only one of line_up, even_gaps and gap.'); if (a.to !== undefined && !a.line_up) throw new Say('to goes with line_up.');
  const goal = a.to === undefined ? null : c.spot(a.to), own = l.filter((o) => !goal?.uids.has(o.uid)); free(c, d.leaves(own.map((o) => o.uid)));
  const u = units(c, own.map((o) => o.uid)).map((uids) => { const o = uids.length === 1 ? d.objects.get(uids[0])! : null, p = o?.kind === 'entity' && isPoint(d, o) && a.line_up === 'middle' ? originOf(o)[ax] : null, b = c.ed.bounds(uids); return { uids, lo: b.min[ax], hi: b.max[ax], mid: p ?? (b.min[ax] + b.max[ax]) / 2, by: 0 }; });
  if (u.length < (a.line_up && a.to !== undefined ? 1 : a.even_gaps ? 3 : 2)) throw new Say(`That needs ${a.even_gaps ? 'three' : 'two'} or more things. Objects in one group count as one.`);
  if (a.line_up) {
    const lo = Math.min(...u.map((x) => x.lo)), hi = Math.max(...u.map((x) => x.hi)), line = goal ? (a.line_up === 'low' ? goal.box.min[ax] : a.line_up === 'high' ? goal.box.max[ax] : goal.at[ax]) : a.line_up === 'low' ? lo : a.line_up === 'high' ? hi : (lo + hi) / 2;
    for (const x of u) x.by = line - (a.line_up === 'low' ? x.lo : a.line_up === 'high' ? x.hi : x.mid);
  } else { u.sort((p, q) => p.lo + p.hi - q.lo - q.hi); const total = u.reduce((n, x) => n + x.hi - x.lo, 0), gap = a.gap ?? (Math.max(...u.map((x) => x.hi)) - u[0].lo - total) / (u.length - 1); let at = u[0].lo; for (const x of u) { x.by = at - x.lo; at += x.hi - x.lo + gap; } notes.add(`The gaps are ${fix(gap)} units${gap < -0.01 ? ', so they overlap' : ''}.`); }
  if (u.every((x) => Math.abs(x.by) < 1e-4)) return { done: 'They already are like that. Nothing was changed.' };
  c.edit(a.line_up ? 'Line up' : 'Space out', (t) => { for (const x of u) { const all = d.leaves(x.uids), v: Vec3 = [0, 0, 0]; v[ax] = x.by; for (const e of riders(d, all)) all.add(e.uid); for (const q of all) { const o = d.objects.get(q); if (o) t.set(transformObj(o, translation(v), { lock: c.ed.prefs.lock, scaleLock: true })); } } });
  return c.done(a.line_up ? 'Lined up.' : 'Spaced out.', u.flatMap((x) => x.uids), notes);
}

async function letFall(c: Claude, a: Args) {
  const d = c.d, ed = c.ed, l = c.resolve(a.target), uids = l.map((o) => o.uid), all = d.leaves(uids), notes = new Set<string>(); free(c, all); if (ed.falling.on) throw new Say('The user is letting things fall right now. Try again in a moment.');
  // One of its own, so the window does not run it as well. It reads the selection as soon as it starts.
  const f = new Falling(ed), sel = d.selection, was = d.lastStep; if (![...all].some((u) => { const o = d.objects.get(u)!; return o.kind === 'solid' || (!isOverlay(o) && /\.mdl$/i.test(ed.lib.modelOf(o) ?? '')); })) throw new Say('None of these can fall. It works for brushes and for entities with a model.');
  let go: Promise<void>; d.selection = new Set(uids); try { go = f.start(); } finally { d.selection = sel; }
  try {
    await go; if (!f.on) throw new Say('None of these have a solid shape, so they cannot fall.');
    const end = performance.now() + 35000; let ran = d.version;
    while (f.on) {
      if (c.d !== d || d.version !== ran) { f.stop(false); d.setPreview(null); throw new Say('The user changed something while things were falling, so it was stopped and nothing moved. Try again.'); }
      if (ed.busy) { if (performance.now() > end) throw new Say('The user is dragging something in the map right now. Nothing moved. Try again in a moment.'); await wait(50); continue; }
      if (performance.now() > end) { c.adopt('Drop with physics', null, () => f.stop(true)); notes.add('They were still moving after 35 seconds and were kept where they were.'); break; }
      c.adopt('Drop with physics', null, () => { for (const t0 = performance.now(); f.on && performance.now() - t0 < 30;) f.tick(0.05); }); if (f.on) ran = d.version; await wait(0);
    }
  } finally { if (f.on) { f.stop(false); d.setPreview(null); } }
  const step = d.lastStep !== was ? d.lastStep : null, moved = new Set(step?.changes.map(([u]) => u)), lay = d.entities().filter((e) => isOverlay(e) && moved.has(e.uid)); if (lay.length) notes.add(`${plural(lay.length, 'overlay')} on them went along: ${names(c, lay)}.`);
  const at = (o: Obj) => { const e = d.objects.get(o.uid) as Entity; return { id: o.id, ...(o.kind === 'entity' && isPoint(d, e) ? { at: round(originOf(e)), angles: keyOf(e, 'angles') } : { min: round(ed.bounds([o.uid]).min), max: round(ed.bounds([o.uid]).max) }) }; };
  const still = l.filter((o) => ![...d.leaves([o.uid])].some((u) => moved.has(u))); if (still.length) notes.add(`${names(c, still)} did not move. Either nothing is under ${still.length === 1 ? 'it' : 'them'}, or there is no solid shape to fall.`);
  if ([...moved].some((u) => { const o = d.objects.get(u); return o?.kind === 'solid' && !whole(o); })) notes.add('Brushes that fell are not on whole numbers now, which can cause leaks. This is best for props.');
  return { done: `${plural(l.length - still.length, 'object')} fell and came to rest.`, objects: l.filter((o) => !still.includes(o)).slice(0, 60).map(at), ...(notes.size ? { notes: [...notes] } : {}) };
}

/** What inspect adds: the real shape of a brush. */
export function aboutShape(_c: Claude, o: Obj) {
  if (o.kind !== 'solid') return null; const g = geoOf(o), n = g.verts.length;
  return { volume: Math.round(volume(o)), corners: g.verts.slice(0, 40).map(round), ...(n <= 40 ? { face_corners: Object.fromEntries(o.sides.map((x, k) => [x.id, g.faceVerts[k]])) } : { more_corners: n - 40 }) };
}
export const infoShapes = (c: Claude) => ({ textures_stay_put_when_moving: c.ed.prefs.lock, textures_stretch_when_resizing: c.ed.prefs.scaleLock });

export const shapesRun: Record<string, Run> = { cut, cut_hole: cutHole, reshape, arrange, let_fall: letFall };
