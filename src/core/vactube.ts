import { add, anglesToMat, applyPoint, applyVec, compose, dist, dot, len, type Mat, matToAngles, mul, parseVec, rotation, sub, translation, type Vec3, vecStr } from './math';
import { classOf, type Entity, keyOf } from './model';

/** An opening of a tube: where it is, and the way out through it. */
interface End { p: Vec3; d: Vec3 }
/** What HammerAddons needs where an object comes in through one opening: a junction, placed from the tube's own origin. Straight tubes need none. */
interface Turn { model: string; at?: Vec3; turn?: Mat; skin?: 1 }
interface Shape { ends: End[]; turns?: Turn[] }
const E = (p: Vec3, d: Vec3): End => ({ p, d }), S = Math.SQRT1_2, FLIP = rotation(1, 180), BACK = rotation(2, 180), RIGHT = rotation(2, -90), LEFT = rotation(2, 90);
const straight = (from: number, to: number): Shape => ({ ends: [E([0, from, 0], [0, -1, 0]), E([0, to, 0], [0, 1, 0])] });

/** The tube a model is, going by where its openings are. */
function shapeOf(model: string): Shape | null {
  const n = /[^\\/]+$/.exec(model.toLowerCase().trim())?.[0].replace(/\.mdl$/, '').replace(/_(frame|glass|inside)$/, '') ?? ''; let m;
  if (n === 'vacum_scanner_b') return straight(-51, 51); if (n === 'vacumpipe_straight_a') return straight(-64, 64); if (n === 'vacum_flange_a') return straight(-51, 31); if (n === 'vacum_entrance_a') return straight(-51, 13);
  if ((m = /^vactube_(128|256|512)_straight(_b|_45deg)?$/.exec(n))) { const l = +m[1], k = l / 2; return m[2] !== '_45deg' ? straight(0, l) : { ends: [E([-k, k, 0], [-S, S, 0]), E([k, -k, 0], [S, -S, 0])] }; }
  if ((m = /^vactube_90deg_0([1-6])$/.exec(n))) { const r = +m[1] * 64, model = `curve_${m[1]}`; return { ends: [E([0, 0, 0], [0, -1, 0]), E([0, r, -r], [0, 0, -1])], turns: [{ model }, { model, skin: 1 }] }; }
  if ((m = /^vactube_curve_45deg(_mirror)?$/.exec(n))) { const y = m[1] ? -1 : 1, model = 'diag_curve' + (m[1] ?? ''); return { ends: [E([0, 128 * y, 0], [0, y, 0]), E([64, -64 * y, 0], [S, -S * y, 0])], turns: [{ model }, { model, skin: 1 }] }; }
  if ((m = /^vactube_tjunction(_128)?$/.exec(n))) return { ends: [E([0, 0, 0], [0, -1, 0]), E([0, 128, 0], [0, 1, 0]), E([m[1] ? -64 : -192, 64, 0], [-1, 0, 0])], turns: [{ model: 'splitter_straight', turn: FLIP }, { model: 'splitter_straight', at: [0, 128, 0], turn: BACK }, { model: 'splitter_sides', at: [-64, 64, 0], turn: RIGHT }] };
  if (n === 'vactube_crossroads') { const model = 'splitter_triple'; return { ends: [E([0, 0, 0], [0, -1, 0]), E([0, 128, 0], [0, 1, 0]), E([-192, 64, 0], [-1, 0, 0]), E([192, 64, 0], [1, 0, 0])], turns: [{ model }, { model, at: [0, 128, 0], turn: BACK }, { model, at: [-64, 64, 0], turn: RIGHT }, { model, at: [64, 64, 0], turn: LEFT }] }; }
  return null;
}
export const isTube = (e: Entity) => shapeOf(keyOf(e, 'model') ?? '') !== null && !/^comp_/i.test(classOf(e));

interface Tube { uid: number; m: Mat; shape: Shape; ends: End[] }
const tubeOf = (e: Entity): Tube | null => {
  const shape = shapeOf(keyOf(e, 'model') ?? ''), o = keyOf(e, 'origin'); if (!shape || !o || /^comp_/i.test(classOf(e))) return null;
  const m = compose(translation(parseVec(o)), anglesToMat(parseVec(keyOf(e, 'angles')))); return { uid: e.uid, m, shape, ends: shape.ends.map((x) => ({ p: applyPoint(m, x.p), d: applyVec(m, x.d) })) };
};
/** How far apart two openings are when they face each other, or Infinity. Rings and small gaps between tubes are fine. */
const gap = (a: End, b: End) => { if (dot(a.d, b.d) > -0.98) return Infinity; const v = sub(b.p, a.p), along = dot(v, a.d); return along < -20 || along > 24 || len(sub(v, mul(a.d, along))) > 8 ? Infinity : Math.abs(along) + len(v) * 0.01; };

export interface NewNode { cls: string; keys: [string, string][] }
/** Models that travel through the tubes when the map names none, with their middles and the picture a scanner shows. */
const THINGS: [string, Vec3, string][] = [['models/props_vac_anim/metal_box_lowres.mdl', [0, 0, 0], '3'], ['models/props_vac_anim/turret_lowres.mdl', [0, 29, 0], '5'], ['models/props_vac_anim/turret_box_lowres.mdl', [0, 24, 0], '6']];
const along = (d: Vec3): string => vecStr([-Math.asin(Math.max(-1, Math.min(1, d[2]))) * 180 / Math.PI, Math.hypot(d[0], d[1]) < 1e-6 ? 0 : (Math.atan2(d[1], d[0]) * 180 / Math.PI + 360) % 360, 0]);
const LOGIC = /^(comp_vactube_(start|junction|end|spline)|path_track|func_tracktrain)$/i;

/**
 * The entities that send objects through the line of tubes that `uid` belongs to. Objects enter at the open end nearest to it.
 * Null when there is no such line or something already runs through it, and a text when the line cannot be used.
 */
export function vactubePath(ents: Iterable<Entity>, uid: number): NewNode[] | string | null {
  const all: Tube[] = [], logic: Vec3[] = [], things: Entity[] = []; let me: Tube | null = null;
  for (const e of ents) {
    const c = classOf(e); if (LOGIC.test(c)) { logic.push(parseVec(keyOf(e, 'origin'))); continue; } if (/^comp_vactube_object$/i.test(c)) { things.push(e); continue; }
    const t = tubeOf(e); if (!t) continue; if (t.uid === uid) me = t; all.push(t);
  }
  if (!me) return null;
  // The frame and the glass of a tube can be two props in one place.
  const picked = me, tubes = [picked, ...all.filter((t) => t !== picked)].filter((t, i, l) => !l.slice(0, i).some((o) => o.ends.length === t.ends.length && t.ends.every((a) => o.ends.some((b) => dist(a.p, b.p) < 2 && dot(a.d, b.d) > 0.98))));
  const next = (t: Tube, i: number): [Tube, number] | null => { let best: [Tube, number] | null = null, d = Infinity; for (const o of tubes) if (o !== t) o.ends.forEach((x, j) => { const g = gap(t.ends[i], x); if (g < d) { d = g; best = [o, j]; } }); return best; };
  const line = new Set<Tube>([picked]), open: [Tube, number][] = [];
  for (const t of line) t.ends.forEach((_, i) => { const n = next(t, i); if (n) line.add(n[0]); else open.push([t, i]); });
  if (line.size < 2) return null;
  const middle = (t: Tube) => mul(t.ends.reduce<Vec3>((s, x) => add(s, x.p), [0, 0, 0]), 1 / t.ends.length);
  for (const t of line) { const c = middle(t); for (const p of logic) { if (dist(p, c) < 40) return null; for (const x of t.ends) for (let k = 0, n = Math.ceil(dist(x.p, c) / 32); k <= n; k++) if (dist(p, add(x.p, mul(sub(c, x.p), k / Math.max(1, n)))) < 40) return null; } }
  if (open.length < 2) return 'This line of tubes is closed, so there is no place where objects can enter.';
  const home = middle(picked); open.sort((a, b) => dist(a[0].ends[a[1]].p, home) - dist(b[0].ends[b[1]].p, home));
  const [first, way] = open[0], from = first.ends[way], flow = mul(from.d, -1), group = things.length ? keyOf(things[0], 'group') ?? '' : '';
  const out: NewNode[] = [{ cls: 'comp_vactube_start', keys: [['origin', vecStr(from.p)], ['angles', along(flow)], ['group', group]] }], seen = new Set<Tube>(), todo: [Tube, number][] = [[first, way]];
  while (todo.length) {
    const [t, i] = todo.shift()!; if (seen.has(t)) return 'This line of tubes runs back into itself, so its direction is not clear.'; seen.add(t);
    const turn = t.shape.turns?.[i]; if (turn) { const m = compose(t.m, compose(translation(turn.at ?? [0, 0, 0]), turn.turn ?? rotation(2, 0))); out.push({ cls: 'comp_vactube_junction', keys: [['origin', vecStr([m[3], m[7], m[11]])], ['angles', vecStr(matToAngles(m))], ['model', `models/editor/vactubes/${turn.model}.mdl`], ['skin', turn.skin ? '1' : '0']] }); }
    t.ends.forEach((x, j) => { if (j === i) return; const n = next(t, j); if (n) todo.push(n); else out.push({ cls: 'comp_vactube_end', keys: [['origin', vecStr(x.p)], ['angles', along(mul(x.d, -1))]] }); });
  }
  if (!things.length) THINGS.forEach(([model, mid, tv], i) => { const p = add(from.p, mul(flow, 32 * (i + 1))); out.push({ cls: 'comp_vactube_object', keys: [['origin', vecStr(p)], ['model', model], ['offset', vecStr(add(p, mid))], ['weight', '1'], ['tv_skin', tv], ['group', group]] }); });
  return out;
}
