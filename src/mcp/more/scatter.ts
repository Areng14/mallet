import { boundsOf, copyText, Doc, isPoint, newEntity, originOf, pasteInto, transformObj } from '../../core/doc';
import { add, applyPoint, type Box, boxCenter, boxCorners, compose, cross, dist, type Mat, matToAngles, mul, norm, translation, type Vec3, vecStr } from '../../core/math';
import { classOf, type Entity, isTool, keyOf, type Obj, type Solid, withKey, WORLD } from '../../core/model';
import { hiddenIn } from '../../core/gates';
import { isBrushClass } from '../../core/fgd';
import { freshNames } from '../../core/prefab';
import { geoOf, raySolid } from '../../core/solid';
import { type MapData, readVMF } from '../../core/vmf';
import { boxDist, MARK, SKIP } from '../../view/sprinkle';
import { defaultKeys } from '../../view/tools';
import { type Claude, fix, near, type Run } from '../host';
import { Say } from '../say';
import { calm } from './shapes.geo';
import { dice, type Face, facesOf, looker, steepness } from './land';

const FAR = 16384, STATIC = 1 << 4;
const isProp = (e: Entity) => /^prop_/i.test(classOf(e)), modelOf = (e: Entity) => (keyOf(e, 'model') ?? '').toLowerCase().replace(/\\/g, '/');
interface Piece { name: string; data: MapData; box: Box; reach: number; brushes: boolean }
type Item = { model: string; box: Box; like?: Entity } | Piece;
/** Groups made by scattering, here or with the Sprinkle tool, by their outermost group. */
function scattered(c: Claude) {
  const d = c.d, up = new Map(d.meta.groups.map((g) => [g.id, g])), groups = new Map<number, { name: string; uids: number[] }>(), top = new Map<number, number>(), own = new Set<number>();
  for (const g of d.meta.groups) { const seen = new Set<number>(); for (let x: typeof g | undefined = g; x && !seen.has(x.id); x = x.ed.group === undefined ? undefined : up.get(x.ed.group)) { seen.add(x.id); const m = x.ed.extra.find((e) => e.key === MARK); if (m) { top.set(g.id, x.id); groups.set(x.id, { name: m.value ?? '', uids: [] }); } } }
  if (top.size) for (const o of d.objects.values()) if (o.ed.group !== undefined && (o.kind === 'entity' || o.parent === WORLD)) { const t = top.get(o.ed.group); if (t !== undefined) { groups.get(t)!.uids.push(o.uid); own.add(o.uid); } }
  return { groups, own, top };
}
/** How far to lift a model so it stands on the ground. One that starts at its origin stands on that, as leaves of a fern may hang lower. */
const lift = (b: Box) => { const r = -b.min[2], h = b.max[2] - b.min[2]; return r > 8 && r / h <= 0.4 ? 0 : r; };
const pathOf = (v: string) => 'models/' + v.toLowerCase().replace(/\\/g, '/').replace(/^models\//, '');
const nameFor = (l: Obj[]) => (l.length > 1 ? `Group of ${l.length}` : l[0].kind === 'entity' ? keyOf(l[0], 'targetname') || classOf(l[0]) : 'Brush');
const whole = (c: Claude, o: Obj) => c.d.whole(o.uid);

export const scatter: Run = async (c, a) => {
  const ed = c.ed, d = c.d, erase = a.action === 'erase';
  if (!a.area === !a.around) throw new Say('Say where: give area, or around with at and radius.');
  if (a.area && (a.area.min[0] >= a.area.max[0] || a.area.min[1] >= a.area.max[1])) throw new Say('area: max must be above min on both axes.');
  const mid: Vec3 | null = a.around?.at ?? null, R = a.around?.radius ?? 0, zone = mid ? { min: [mid[0] - R, mid[1] - R], max: [mid[0] + R, mid[1] + R] } : a.area as { min: number[]; max: number[] };
  const low = a.min_z ?? (mid ? mid[2] - R : -Infinity), high = a.max_z ?? (mid ? mid[2] + R : Infinity);
  if (low > high) throw new Say('max_z must be above min_z.');
  const within = (x: number, y: number) => (mid ? Math.hypot(x - mid[0], y - mid[1]) <= R : x >= zone.min[0] && x <= zone.max[0] && y >= zone.min[1] && y <= zone.max[1]);
  const marks = scattered(c);

  if (erase) {
    for (const k of ['on', 'count', 'gap', 'avoid', 'class', 'keys', 'random_turn', 'follow_slope', 'max_slope', 'paint', 'seed']) if (a[k] !== undefined) throw new Say(`${k} is only for placing.`);
    const models = new Set<string>(), names = new Set<string>();
    for (const x of a.items ?? []) if (typeof x === 'string' && /\.mdl$/i.test(x.trim())) models.add(pathOf(x.trim())); else for (const o of c.resolve(x, 'items')) { if (o.kind === 'entity' && isProp(o)) models.add(modelOf(o)); names.add(nameFor(whole(c, o).map((u) => d.objects.get(u)!))); const t = o.ed.group !== undefined && marks.top.get(o.ed.group); if (t !== undefined && t !== false) names.add(marks.groups.get(t)!.name); }
    // By its origin or by what it stands on, so what was placed with the same limits is found again.
    const here = (p: Vec3, uids: number[]) => within(p[0], p[1]) && [p[2], ed.bounds(uids).min[2]].some((z) => z >= low - 0.1 && z <= high + 0.1); let kept = 0;
    const can = (us: number[]) => { const ok = us.every((u) => ed.isVisible(u) && !ed.isLocked(u)); if (!ok) kept++; return ok; };
    const props = d.entities().filter((e) => isProp(e) && !marks.own.has(e.uid) && isPoint(d, e) && (a.items ? models.has(modelOf(e)) : /^prop_static$/i.test(classOf(e)) && !keyOf(e, 'targetname')) && here(originOf(e), [e.uid]) && can([e.uid]));
    const groups = [...marks.groups].filter(([, g]) => g.uids.length && (!a.items || names.has(g.name)) && here(boxCenter(ed.bounds(g.uids)), g.uids) && can([...d.leaves(g.uids)].filter((u) => { const o = d.objects.get(u); return o && !(o.kind === 'entity' && hiddenIn(d, u)); })));
    const note = kept ? { notes: [`${kept} hidden or locked by the user were left alone.`] } : {};
    if (!props.length && !groups.length) return { done: 'Nothing to erase was found there, so nothing was changed.', ...note };
    const was = new Map<string, number>(); for (const e of props) was.set(modelOf(e), (was.get(modelOf(e)) ?? 0) + 1); for (const [, g] of groups) was.set(g.name, (was.get(g.name) ?? 0) + 1);
    c.edit('Erase scattered', (t) => {
      for (const e of props) t.remove(e.uid); for (const [, g] of groups) for (const u of d.leaves(g.uids)) t.remove(u);
      const gone = new Set(groups.map(([id]) => id)); if (gone.size) t.meta = { ...t.meta, groups: t.meta.groups.filter((g) => !gone.has(marks.top.get(g.id) ?? -1)) };
    });
    return { done: `Erased ${props.length + groups.length}.`, erased: Object.fromEntries([...was].slice(0, 40)), ...note };
  }

  // ---- what to place
  if (!a.items) throw new Say('Say what to place in items: model paths ending in .mdl, or objects in the map.');
  const cls = c.cls(a.class ?? 'prop_static'), notes = new Set<string>(), items: Item[] = [];
  if (isBrushClass(cls)) throw new Say(`${cls.name} is made of brushes, so models cannot be placed as it. Use a class such as prop_static or prop_dynamic.`);
  const extra = c.keyvals(cls.name, a.keys, notes).filter(([k]) => { if (/^(origin|angles|model|targetname)$/i.test(k)) throw new Say(`${k} is set by scatter itself, so leave it out of keys.`); return true; });
  const load = async (path: string) => { const m = await ed.lib.loadModel(path); if (!m) throw new Say(`${path} could not be read.`); return m.mdl; };
  for (const x of a.items) {
    const s = String(x).trim();
    if (/\.mdl$/i.test(s)) {
      const path = pathOf(s); if (!ed.lib.hasModel(path)) throw new Say(`The game has no model "${path}".${near(path.split('/').pop()!, ed.lib.models, (q) => q.split('/').pop()!)} Use search_assets to find one.`);
      const m = await load(path);
      if (/^prop_static$/i.test(cls.name)) { const b = await window.api.read(path); if (b && b.length > 156 && !(new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(152, true) & STATIC)) throw new Say(`${path} is not made for prop_static, so the game would leave it out. Use another model, or class prop_dynamic.`); }
      items.push({ model: path, box: { min: m.min, max: m.max } }); continue;
    }
    for (const o of c.resolve(x, 'items')) {
      const one = o.kind === 'solid' && o.parent !== WORLD ? d.objects.get(o.parent)! : o;
      if (one.kind === 'entity' && hiddenIn(d, one.uid)) throw new Say(`${c.label(one)} is a part inside a logic gate and cannot be copied by itself.`);
      if (one.kind === 'entity' && isProp(one) && one.ed.group === undefined && /\.mdl$/.test(modelOf(one)) && isPoint(d, one)) { const m = await load(modelOf(one)); items.push({ model: modelOf(one), box: { min: m.min, max: m.max }, like: { ...one, keys: one.keys.filter(([k]) => k.toLowerCase() !== 'targetname'), outputs: [] } }); continue; }
      const uids = whole(c, one), data = readVMF(copyText(d, uids)), t = one.ed.group !== undefined ? marks.top.get(one.ed.group) : undefined;
      for (const g of data.meta.groups) g.ed.extra = g.ed.extra.filter((e) => e.key !== MARK);
      // Each copy gets a group of its own, so the one around the original is not needed.
      const outer = data.meta.groups.filter((g) => g.ed.group === undefined);
      if (outer.length === 1) { const id = outer[0].id; data.meta.groups = data.meta.groups.filter((g) => g !== outer[0]); for (const q of [...data.meta.groups, ...data.objects]) if (q.ed.group === id) q.ed.group = undefined; }
      const own = new Doc(); own.reset(data); const box = boundsOf(own, own.objects.keys(), ed.scene.entBox);
      items.push({ name: t !== undefined ? marks.groups.get(t)!.name : nameFor(uids.map((u) => d.objects.get(u)!)), data, box, reach: Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1]) / 2, brushes: data.objects.some((q) => q.kind === 'solid') });
    }
  }
  if (items.length > 40) throw new Say(`That is ${items.length} different things. Give at most 40.`);
  await calm(c); if (d !== c.d) throw new Say('The user opened another map in the meantime, so nothing was placed.');

  // ---- where it may go
  const only = a.on !== undefined ? new Set(d.leaves(c.resolve(a.on, 'on').map((o) => o.uid))) : null, walls: { s: Solid; box: Box; see: ReturnType<typeof looker> | null }[] = [];
  for (const o of d.objects.values()) {
    if (o.kind !== 'solid' || marks.own.has(o.uid) || marks.own.has(o.parent) || !ed.isVisible(o.uid) || o.sides.every((x) => SKIP.test(x.material)) || o.parent !== WORLD && /^trigger_/i.test(classOf(d.objects.get(o.parent) as Entity))) continue;
    const g = geoOf(o); if (!g.valid) continue; const fs: Face[] = facesOf(o); walls.push({ s: o, box: g.box, see: o.sides.some((x) => x.disp) ? looker(fs) : null });
  }
  const over = walls.filter(({ box, see }) => see || box.max[0] >= zone.min[0] && box.min[0] <= zone.max[0] && box.max[1] >= zone.min[1] && box.min[1] <= zone.max[1]);
  const solid = walls.filter((w) => !w.see), inside = (p: Vec3) => solid.some(({ s, box }) => p.every((v, i) => v > box.min[i] + 0.1 && v < box.max[i] - 0.1) && geoOf(s).planes.every((q) => q.n[0] * p[0] + q.n[1] * p[1] + q.n[2] * p[2] < q.d - 0.1));
  const down = (x: number, y: number) => {
    let best: { p: Vec3; n: Vec3; a: number | null; uid: number } | null = null; const top = high < FAR * 2 ? high + 0.01 : FAR * 2; // A top right at max_z counts too.
    for (const { s, box, see } of over) {
      if (see) { const h = see(x, y, high); if (h && h.n[2] > 0 && (!best || h.z > best.p[2])) best = { p: [x, y, h.z], n: h.n, a: h.a, uid: s.uid }; continue; }
      if (x < box.min[0] || x > box.max[0] || y < box.min[1] || y > box.max[1] || best && box.max[2] <= best.p[2]) continue;
      const h = raySolid([x, y, top], [0, 0, -1], s); if (!h || isTool(s.sides[h.face].material)) continue; const z = top - h.t;
      if (!best || z > best.p[2]) best = { p: [x, y, z], n: geoOf(s).planes[h.face].n, a: null, uid: s.uid };
    }
    return best;
  };
  /** Under terrain without room to stand: the ground there is meant to be solid. */
  const buried = (p: Vec3) => over.some(({ box, see }) => { if (!see || box.min[2] > p[2] + 64) return false; const h = see(p[0], p[1]); return !!h && h.n[2] > 0 && h.z > p[2] + 0.1; });
  const gap = a.gap ?? 64, want = a.count ?? 50, roll = dice(a.seed ?? 1), steep = a.max_slope ?? 60, avoid = a.avoid !== undefined ? c.resolve(a.avoid, 'avoid').map((o) => ed.bounds([o.uid])) : [];
  const points: Vec3[] = d.entities().filter((e) => isProp(e) && !marks.own.has(e.uid) && ed.isVisible(e.uid)).map(originOf), boxes: Box[] = [...[...marks.groups.values()].filter((g) => g.uids.length).map((g) => ed.bounds(g.uids)), ...avoid];
  const no = { 'no ground': 0, 'too steep': 0, 'outside min_z, paint or on': 0, 'too close to something': 0, 'in a wall': 0 }, plan: { it: Item; at: Vec3; m: Mat }[] = [], turn = a.random_turn !== false, tries = Math.min(20000, want * 40 + 200);
  // The clock is only looked at to give up, so it cannot change where things go unless a map is huge.
  for (let i = 0, end = performance.now() + 15000; i < tries && plan.length < want; i++) {
    if (i % 100 === 99 && performance.now() > end) { notes.add('Stopped early, because this map has a lot of brushes. Use a smaller area.'); break; }
    const u = roll(), v = roll(), pick = roll(), spin = roll(); let x = fix(mid ? mid[0] + Math.sqrt(u) * R * Math.cos(v * 2 * Math.PI) : zone.min[0] + u * (zone.max[0] - zone.min[0])), y = fix(mid ? mid[1] + Math.sqrt(u) * R * Math.sin(v * 2 * Math.PI) : zone.min[1] + v * (zone.max[1] - zone.min[1]));
    const it = items[Math.floor(pick * items.length)], piece = 'data' in it ? it : null; if (piece?.brushes) { x = Math.round(x); y = Math.round(y); }
    const h = down(x, y); if (!h || buried(h.p)) { no['no ground']++; continue; }
    if (steepness(h.n) > steep) { no['too steep']++; continue; }
    if (h.p[2] < low || only && !only.has(h.uid) || a.paint && (h.a === null || h.a < (a.paint.min ?? 0) || h.a > (a.paint.max ?? 255))) { no['outside min_z, paint or on']++; continue; }
    const reach = piece?.reach ?? 0; if (points.some((q) => dist(q, h.p) < gap + reach) || boxes.some((b) => boxDist(h.p, b) < gap + reach)) { no['too close to something']++; continue; }
    // Brushes stay square to the grid, so they keep clean edges.
    const yaw = !turn ? 0 : piece?.brushes ? Math.floor(spin * 4) * Math.PI / 2 : spin * Math.PI * 2, up: Vec3 = a.follow_slope && !piece?.brushes ? h.n : [0, 0, 1], side = norm(cross(up, Math.abs(up[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0])), ahead = cross(side, up), f = add(mul(ahead, Math.cos(yaw)), mul(side, Math.sin(yaw))), l = cross(up, f);
    const turned = [f[0], l[0], up[0], 0, f[1], l[1], up[1], 0, f[2], l[2], up[2], 0].map((v) => Math.round(v * 1e9) / 1e9) as Mat, b = it.box, c0 = boxCenter(b);
    const at = piece ? (piece.brushes ? h.p.map(Math.round) as Vec3 : h.p) : add(h.p, mul(up, lift(b))).map(fix) as Vec3, m = compose(translation(at), piece ? compose(turned, translation([-c0[0], -c0[1], -b.min[2]])) : turned);
    const half: Box = { min: [b.min[0], b.min[1], (b.min[2] + b.max[2]) / 2], max: b.max };
    if (inside(add(h.p, [0, 0, 1])) || [applyPoint(m, [c0[0], c0[1], half.min[2]]), ...boxCorners(half).map((p) => applyPoint(m, p))].some(inside)) { no['in a wall']++; continue; }
    if (piece) boxes.push(boxOver(b, m)); else points.push(h.p); plan.push({ it, at, m });
  }
  const why = Object.entries(no).filter(([, n]) => n).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} (${n})`).join(', ');
  if (!plan.length) throw new Say(`Nothing could be placed there. Reasons, by tries: ${why || 'the area is too small'}.`);
  const made: number[] = [];
  c.edit(`Scatter ${plan.length}`, (t) => {
    for (const { it, at, m } of plan) {
      if ('model' in it) { let e = withKey(withKey(withKey(it.like ? { ...it.like, ed: newEntity([]).ed } : newEntity(defaultKeys(ed, cls.name, at)), 'model', it.model), 'origin', vecStr(at)), 'angles', vecStr(matToAngles(m).map(fix) as Vec3)); if (!it.like) for (const [k, v] of extra) e = withKey(e, k, v); made.push(t.add(e).id); continue; }
      // Names used by copies made a moment ago count as taken too.
      const now = new Map(d.objects); for (const [u, o] of t.touched) if (o) now.set(u, o); const old = new Set(t.meta.groups.map((g) => g.id)), uids = pasteInto(t, freshNames(it.data, { objects: now } as Doc), (o) => transformObj(o, m, { lock: true, scaleLock: true })), id = d.nextId++;
      t.meta = { ...t.meta, groups: [...t.meta.groups.map((g) => (old.has(g.id) || g.ed.group !== undefined ? g : { ...g, ed: { ...g.ed, group: id } })), { id, ed: { visgroups: [], shown: true, color: '0 180 0', extra: [{ key: MARK, value: it.name }] } }] };
      for (const u of uids) { const o = t.get(u)!; if (o.ed.group === undefined) t.set({ ...o, ed: { ...o.ed, group: id } }); made.push(o.id); }
    }
  });
  if (!/^prop_(static|detail)$/i.test(cls.name) && plan.some((p) => 'model' in p.it && !p.it.like) && plan.length > 100) notes.add(`The game can hold about 2048 entities. ${cls.name} counts, prop_static does not.`);
  const zs = plan.map((p) => p.at[2]);
  return { done: `Placed ${plan.length}${plan.length < want ? ` of ${want}` : ''}.`, ...(plan.length < want ? { why_not_more: `Places that did not fit: ${why}.` } : {}), ids: made.slice(0, 500), ...(made.length > 500 ? { more_ids: made.length - 500 } : {}), height: { min: fix(Math.min(...zs)), max: fix(Math.max(...zs)) }, seed: a.seed ?? 1, ...(notes.size ? { notes: [...notes] } : {}) };
};
function boxOver(b: Box, m: Mat): Box { const l = boxCorners(b).map((p) => applyPoint(m, p)); return { min: [0, 1, 2].map((i) => Math.min(...l.map((p) => p[i]))) as Vec3, max: [0, 1, 2].map((i) => Math.max(...l.map((p) => p[i]))) as Vec3 }; }
