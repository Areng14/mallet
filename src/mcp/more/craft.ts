import { putBarrier, spanAt, upFor } from '../../view/barriertool';
import { bevel, cutHole as openWalls, type Edges, evenBox, growFrom, tile } from '../../core/craft';
import { newEntity, originOf, transformObj } from '../../core/doc';
import { flights, launches, limits } from '../../core/launch';
import { about, add, type Box, boxCenter, compose, dist, type Mat, rotation, sub, translation, type Vec3, vecStr } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD } from '../../core/model';
import { riders } from '../../core/overlay';
import { boxesMeet, boxMeets, inBox, meet, wired, within as fits } from '../../core/pick';
import { modelsOf, replaceMaterial, replaceModel, replaceText } from '../../core/replace';
import { editsOf, reshape as rebuild, shapeOf } from '../../core/reshape';
import type { ShapeOpts } from '../../core/shapes';
import { geoOf } from '../../core/solid';
import { childrenOf } from '../../core/family';
import { CurveTool } from '../../view/curvetool';
import type { Editor, Prefs } from '../../view/editor';
import { isNote, noteOf, withNote } from '../../view/notes';
import { PathTool } from '../../view/pathtool';
import { cleanName } from '../../core/propper';
import { fromProps, isProp, toProp } from '../../view/props';
import { nodrawOutside } from '../../view/voidfaces';
import { type Claude, facing, fix, round, type Run } from '../host';
import { Say } from '../say';
import { free } from './shapes';

const lots = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const solidsOf = (c: Claude, l: Obj[]) => [...c.d.leaves(l.map((o) => o.uid))].map((u) => c.d.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid');
const brushesOf = (c: Claude, r: unknown) => { const l = solidsOf(c, c.resolve(r)); if (!l.length) throw new Say('That has no brushes.'); free(c, l.map((s) => s.uid)); return l; };
/** The editor as one of its own tools sees it, but with other settings, and with what it would tell the user kept for the AI. The user's tool and settings stay as they are. */
function quiet(c: Claude, prefs: Partial<Prefs>, own = false): { ed: Editor; said: string[] } {
  const said: string[] = [], look = <T extends object>(on: T, over: Record<string, unknown>) => new Proxy(on, { get: (o, k) => { if (typeof k === 'string' && k in over) return over[k]; const v = Reflect.get(o, k, o) as unknown; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v; } });
  const doc = own ? look(c.d, { edit: (n: string, f: Parameters<Claude['edit']>[1]) => c.edit(n, f) }) : c.d;
  return { said, ed: look(c.ed, { doc, prefs: { ...c.ed.prefs, ...prefs }, say: (t: string) => { said.push(t); }, setTool: () => {}, setLeak: () => {} }) as Editor };
}
/** Runs one of the editor's own tools on some objects and says what became of them. */
function by(c: Claude, name: string, uids: number[], f: () => void, said: string[], notes: Set<string>) {
  const was = new Map(c.d.objects); if (!c.adopt(name, uids, f)) throw new Say(said.at(-1) ?? 'That changed nothing.');
  const made = [...c.d.objects.values()].filter((o) => was.get(o.uid) !== o && (o.kind === 'entity' || o.parent === WORLD)).map((o) => o.uid);
  for (const t of said) notes.add(t); return made;
}

const TAKES: Record<string, string[]> = { bevel: ['size', 'steps', 'edges', 'corners'], grow: ['face', 'by'], tiles: ['tile', 'from'], opening: [], random: ['turn', 'lean', 'shift', 'lift', 'seed'], change_shape: ['sides', 'wall', 'degrees', 'start_degrees', 'rise', 'steps', 'facing'], to_prop: ['name', 'kind', 'origin', 'solid'], from_prop: [], nodraw_outside: [] };
const craft: Run = async (c, a) => {
  const act = a.action as string, d = c.d, ed = c.ed, notes = new Set<string>(); for (const k of Object.keys(a)) if (a[k] !== undefined && k !== 'action' && k !== 'target' && !TAKES[act].includes(k)) throw new Say(`${act} does not use ${k}.${TAKES[act].length ? ` It takes ${TAKES[act].join(', ')}.` : ''}`);
  if (act === 'nodraw_outside') {
    if (a.target !== undefined) throw new Say('nodraw_outside works on the whole map, so leave out target.'); const q = quiet(c, {}, true), step = d.lastStep; await nodrawOutside(q.ed); const t = q.said.at(-1) ?? 'It is already running.';
    if (d.lastStep === step) throw new Say(t); return { done: t };
  }
  if (a.target === undefined) throw new Say(`${act} needs target.`);
  if (act === 'opening') {
    const l = c.resolve(a.target), mine = d.leaves(l.map((o) => o.uid)), hole = evenBox(ed.bounds(l.map((o) => o.uid)), Math.min(8, Math.max(1, ed.prefs.grid)));
    const walls = [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid' && !mine.has(o.uid) && ed.isVisible(o.uid) && !ed.isLocked(o.uid) && (o.parent === WORLD || /^func_detail$/i.test(classOf(d.objects.get(o.parent) as Entity))));
    let r = { cut: 0, whole: 0 }; c.edit('Cut an opening', (t) => { r = openWalls(t, walls, hole); }); if (!r.cut) throw new Say(r.whole ? 'The walls here would fall into pieces that are too thin, or are terrain, so they stay whole.' : 'The target does not stand in a wall that can be cut.');
    if (r.whole) notes.add(`${lots(r.whole, 'brush', 'brushes')} stayed whole.`); return { done: `Cut an opening in ${lots(r.cut, 'brush', 'brushes')}.`, opening: hole, ...(notes.size ? { notes: [...notes] } : {}) };
  }
  if (act === 'from_prop') {
    const l = c.resolve(a.target).filter((o): o is Entity => o.kind === 'entity' && isProp(o)); if (!l.length) throw new Say('That has no props with a model.'); free(c, l.map((e) => e.uid));
    const got = await fromProps(l); if (ed.doc !== d) throw new Say('The user switched to another map, so nothing was changed.'); if (!got) throw new Say('Only props that Mallet made from brushes can be turned back.'); let made: number[] = []; c.edit('Turn prop into brushes', (t) => { made = got.put(t); });
    if (!made.length) throw new Say('Those props are gone.'); if (got.made < l.length) notes.add(`${lots(l.length - got.made, 'prop')} stayed, not being made from brushes.`); return c.done(`Turned ${lots(got.made, 'prop')} back into brushes.`, made, notes);
  }
  if (act === 'random') {
    if (![a.turn, a.lean, a.shift, a.lift].some(Boolean)) throw new Say('random needs turn, lean, shift or lift.');
    const l = c.resolve(a.target), done = new Set<number>(), units: number[][] = []; for (const o of l) { if (done.has(o.uid)) continue; const u = (o.ed.group === undefined ? [o.uid] : d.whole(o.uid)).filter((x) => l.some((y) => y.uid === x)); for (const x of u) done.add(x); units.push(u); }
    let seed = (a.seed ?? 1) | 0; const r = (v: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1) * (v || 0); };
    const work = new Map<number, Mat>(); for (const u of units) { const o = u.length === 1 ? d.objects.get(u[0])! : null, mid = o?.kind === 'entity' && !d.kids.has(o.uid) ? originOf(o) : boxCenter(ed.bounds(u)), m = compose(translation([r(a.shift), r(a.shift), r(a.lift)]), about(compose(rotation(1, r(a.lean)), compose(rotation(0, r(a.lean)), rotation(2, r(a.turn)))), mid)), all = new Set(d.leaves(u)); if (ed.prefs.children) for (const x of childrenOf(d, u, (x) => ed.isLocked(x) || done.has(x))) all.add(x); for (const e of riders(d, all)) all.add(e.uid); for (const x of all) work.set(x, m); }
    free(c, work.keys()); c.edit('Random changes', (t) => { for (const [u, m] of work) { const o = d.objects.get(u); if (o) t.set(transformObj(o, m, { lock: ed.prefs.lock, scaleLock: true })); } });
    return c.done(`Changed ${lots(units.length, 'thing')}. Another seed gives another result.`, l.map((o) => o.uid), notes);
  }
  const l = brushesOf(c, a.target), uids = (x: Iterable<number>) => [...new Set([...x].map((u) => { const o = d.objects.get(u); return o?.kind === 'solid' && o.parent !== WORLD ? o.parent : u; }))];
  if (act === 'to_prop') {
    const map = cleanName((ed.path?.split(/[\\/]/).pop() ?? 'untitled').replace(/\.\w+$/, '')) || 'untitled', have = new Set(ed.lib.models), taken = async (m: string) => have.has(m) || !!await window.api.propSource(m); let name = cleanName(a.name ?? '');
    if (a.name !== undefined && !name) throw new Say('name needs letters or digits.'); if (name && await taken(name)) throw new Say(`There is a model called ${name} already. Pick another name.`); if (!name) { let i = 1; while (await taken(`${map}/prop_${i}`)) i++; name = `${map}/prop_${i}`; }
    const swap = await toProp(ed, l, { name, kind: `prop_${(a.kind ?? 'static') as 'static'}`, at: a.origin ?? 'bottom', solid: a.solid !== false }).catch((e: Error) => { throw new Say(e.message.replace(/^Error invoking.*?Error: /, '')); }); let made = 0; c.edit('Turn into prop', (t) => { made = swap(t); });
    return c.done(`Made models/${name}.mdl out of ${lots(l.length, 'brush', 'brushes')}. from_prop turns it back.`, [made], notes);
  }
  if (act === 'bevel') {
    if (a.edges && a.corners) throw new Say('Give edges or corners, not both.'); if ((a.steps ?? 1) > 16) throw new Say('bevel takes at most 16 steps.'); if (a.corners && a.corners.length < 2) throw new Say('corners needs both ends of an edge, so at least two.');
    const flat = l.filter((s) => !s.sides.some((x) => x.disp)), out = flat.map((s) => bevel(s, a.size ?? 8, Math.round(a.steps ?? 1), a.corners ? 'picked' : (a.edges ?? 'upright') as Edges, a.corners ?? [])), n = out.filter(Boolean).length; if (!n) throw new Say(a.corners ? 'No edge runs between those corners, or size is too much for it. inspect lists the corners.' : 'No such edge could be cut. size may be too much for these brushes.');
    if (n < l.length) notes.add(`${lots(l.length - n, 'brush', 'brushes')} stayed as ${l.length - n === 1 ? 'it was' : 'they were'}.`); c.edit('Bevel', (t) => { for (const r of out) if (r) t.set(t.fill(r)); }); return c.done(`Beveled ${lots(n, 'brush', 'brushes')}.`, uids(out.flatMap((r) => (r ? [r.uid] : []))), notes);
  }
  if (act === 'grow') {
    if (a.face === undefined || a.by === undefined) throw new Say('grow needs face and by.'); const f = String(a.face).toLowerCase(), made: number[] = [], jobs = l.flatMap((s) => { const g = geoOf(s); return s.sides.flatMap((x, i) => (f === String(x.id) || f === facing(g.planes[i].n) ? [{ s, i }] : [])); }); if (!jobs.length) throw new Say(`These brushes have no face "${a.face}". Use top, bottom, north, south, east, west, or a side number from inspect.`);
    c.edit('Grow a brush', (t) => { for (const { s, i } of jobs) { const r = growFrom(s, i, a.by); if (!r) throw new Say(`Nothing could grow out of that face of brush #${s.id}.`); const n = t.add({ ...r, parent: s.parent }); made.push(n.uid); } }); const over = c.overlaps(made.map((u) => d.objects.get(u) as Solid)); if (over) notes.add(over); return c.done(`Made ${lots(made.length, 'brush', 'brushes')}.`, made, notes);
  }
  if (act === 'tiles') {
    if (!a.tile || !a.tile.some((v: number) => v > 0) || a.tile.some((v: number) => v < 0 || (v > 0 && v < 1))) throw new Say('tiles needs tile, with sizes of at least 1, or 0 to leave an axis whole.'); const lost = l.some((s) => s.sides.some((x) => x.disp)); let r: ReturnType<typeof tile> = null;
    c.edit('Split into tiles', (t) => { r = tile(t, l, a.tile, a.from ?? ed.bounds(l.map((s) => s.uid)).min); }); const got = r as ReturnType<typeof tile>; if (!got) throw new Say('That would make more than 4000 pieces. Use bigger tiles.'); if (!got.pieces || got.sel.length <= 1 && l.length === 1 && l[0].parent === WORLD) throw new Say('These brushes are no bigger than one tile, so nothing was cut.'); if (lost) notes.add('Terrain on brushes that were split is gone. undo brings it back.');
    return c.done(`There are ${got.pieces} pieces now.`, got.sel, notes);
  }
  const live = shapeOf(l); if (!live) throw new Say('These brushes are not one whole shape that Mallet made and nobody changed by hand. Give all brushes of one shape, such as its group.');
  const FROM: Record<string, keyof ShapeOpts> = { sides: 'sides', wall: 'wall', degrees: 'arc', start_degrees: 'from', rise: 'rise', steps: 'steps', facing: 'facing' }, may = editsOf(live.made.kind), o: Partial<ShapeOpts> = {};
  for (const [k, to] of Object.entries(FROM)) if (a[k] !== undefined) { if (!may.includes(to)) throw new Say(`This shape has no ${k}. It takes ${Object.entries(FROM).filter(([, x]) => may.includes(x)).map(([x]) => x).join(', ')}.`); o[to] = (k === 'facing' ? ['east', 'north', 'west', 'south'].indexOf(a[k]) : a[k]) as never; }
  if (!Object.keys(o).length) throw new Say(`Say what to change: ${Object.entries(FROM).filter(([, x]) => may.includes(x)).map(([x]) => x).join(', ')}.`); const r = rebuild(live, o); if (!r) throw new Say('The shape cannot be made that way.'); const out: number[] = [];
  c.edit('Change shape', (t) => { for (const s of r.set) { t.set(t.fill(s)); out.push(s.uid); } for (const s of r.add) out.push(t.add(s).uid); for (const s of r.drop) t.remove(s.uid); }); return c.done(`The shape has ${lots(out.length, 'brush', 'brushes')} now.`, uids(out), notes);
};

const followPath: Run = (c, a) => {
  const l = c.resolve(a.target), uids = l.map((o) => o.uid), notes = new Set<string>(), bend = a.action === 'bend', pts = a.points as Vec3[]; free(c, c.d.leaves(uids), !bend);
  for (const k of bend ? ['every', 'smooth', 'facing', 'fit'] : ['pieces', 'repeat', 'upright', 'long_axis']) if (a[k] !== undefined) throw new Say(`${a.action} does not use ${k}.`);
  if (bend) {
    if (pts.length < 2) throw new Say('bend needs at least two points: where the line starts and ends.'); if (!solidsOf(c, l).length) throw new Say('bend needs brushes. For entities alone use copies.');
    const q = quiet(c, { bend: { pieces: a.pieces ?? 0, repeat: !!a.repeat, upright: a.upright !== false } }), t = new CurveTool(q.ed);
    const made = by(c, 'Curve', uids, () => { t.enter(); if (a.long_axis) t.setAxis('xyz'.indexOf(a.long_axis)); t.points = pts; t.update(); if (t.bad) { c.d.setPreview(null); throw new Say('The curve is too tight for something this wide. Use a wider curve, more pieces or a narrower thing.'); } if (!t.ready) { c.d.setPreview(null); throw new Say('It lies along that line already.'); } t.make(); }, q.said, notes); return c.done('Bent it along the line.', made, notes);
  }
  const p = c.ed.prefs.along, q = quiet(c, { along: { ...p, curve: a.smooth ?? true, facing: a.facing ?? 'turn', fit: a.fit ?? false } }), t = new PathTool(q.ed);
  try { const made = by(c, 'Copy along path', uids, () => { if (a.every) t.every = a.every; const one = l.length === 1 && l[0].kind === 'entity' && !c.d.kids.has(l[0].uid) ? originOf(l[0]) : null, s = t.source?.start; /* A lone entity follows the line with its origin. */ t.points = one && s ? pts.map((q) => add(q, sub(s, one))) : pts; if (!t.copies().length) throw new Say('The line is shorter than the distance between two copies. Give a smaller every, or points further away.'); t.make(); }, q.said, notes); return c.done('Placed the copies.', made, notes); } finally { t.leave(); }
};

const replace: Run = (c, a) => {
  if (!a.find.trim()) throw new Say('find is empty.'); if (a.where && a.kind !== 'text') throw new Say('where goes with kind text.');
  const all = a.target === undefined ? [...c.d.objects.values()] : [...c.d.leaves(c.resolve(a.target).flatMap((o) => (o.kind === 'solid' ? [o.uid] : [o.uid, ...(c.d.kids.get(o.uid) ?? [])])))].map((u) => c.d.objects.get(u)!), open = all.filter((o) => !c.ed.isLocked(o.uid)), ents = open.filter((o): o is Entity => o.kind === 'entity'), clean = (m: string) => m.trim().replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.vmt$/i, '');
  const s = a.kind === 'material' ? { find: clean(a.find), to: a.part ? clean(a.to) : c.mat(a.to), part: !!a.part } : { find: a.find as string, to: a.to as string, part: !!a.part }, notes = new Set<string>();
  const r: { objects: Obj[]; count: number } = a.kind === 'material' ? replaceMaterial(open, s) : a.kind === 'model' ? replaceModel(ents, s) : replaceText(ents, s, a.where ?? 'all');
  if (!r.count) throw new Say(`"${a.find}" was not found${a.part ? '' : ' as a whole value. part also looks inside longer ones'}.`);
  if (a.kind === 'model') { const was = new Set(modelsOf(ents)), none = modelsOf(r.objects as Entity[]).filter((m) => !was.has(m) && !c.ed.lib.hasModel(m)); if (none.length) throw new Say(`The game has no model ${none.slice(0, 5).join(', ')}, so nothing was changed. Use search_assets to find one.`); }
  if (a.kind === 'material' && a.part) { const none = new Set(r.objects.flatMap((o) => (o.kind === 'solid' ? o.sides.map((x) => x.material) : []))), was = new Set(open.flatMap((o) => (o.kind === 'solid' ? o.sides.map((x) => x.material.toLowerCase()) : []))), bad = [...none].filter((m) => !was.has(m.toLowerCase()) && !c.ed.lib.hasMaterial(m)); if (bad.length) throw new Say(`The game has no material ${bad.slice(0, 5).join(', ')}, so nothing was changed.`); }
  if (open.length < all.length) notes.add('Objects the user locked were left alone.'); if (a.only_count) return { found: r.count, in_objects: r.objects.length, objects: r.objects.slice(0, 40).map((o) => c.brief(o)) };
  c.edit('Replace', (t) => { for (const o of r.objects) t.set(o); }); return c.done(`Replaced ${lots(r.count, 'time')} in ${lots(r.objects.length, 'object')}.`, r.objects.map((o) => o.uid), notes);
};

const launchPaths: Run = (c, a) => {
  const d = c.d, l = (a.target === undefined ? d.entities() : c.entities(a.target)).filter(launches); if (!l.length) throw new Say(a.target === undefined ? 'The map has no trigger_catapult or trigger_push.' : 'Those are not trigger_catapult or trigger_push.'); const walls = c.ed.scene.walls();
  return { launches: l.slice(0, 20).map((e) => {
    const box = c.ed.bounds([e.uid]), aim = keyOf(e, 'launchtarget'), t = aim ? d.named(aim)[0] : undefined, to = t ? originOf(t) : null, f = flights(e, box, to, walls), lim = Number(keyOf(e, 'usethresholdcheck')) === 1 ? limits(e, box, to, walls) : [];
    return { from: c.label(e), ...(aim ? { target: to ? { name: aim, at: round(to) } : `${aim} (missing)` } : {}), ...(f.length ? {} : { note: 'It throws nothing. Check its speeds, direction and flags.' }), paths: f.map((x) => ({ who: x.who, ...(x.way ? { exact_solution: x.way === 1 ? 'high' : 'low' } : {}), ...(x.other ? { only_sometimes: true } : {}), start: round(x.path[0]), speed: fix(x.speeds[0]), seconds: fix((x.path.length - 1) / 60), highest: fix(Math.max(...x.path.map((p) => p[2]))), ...(x.lands ? { lands_at: round(x.path.at(-1)!), landing_speed: fix(x.speeds[Math.max(0, x.speeds.length - 2)]) } : { still_flying_at: round(x.path.at(-1)!) }), ...(to ? { nearest_to_target: fix(Math.min(...x.path.map((p) => dist(p, to)))) } : {}) })), ...(lim.length ? { needs_speed: lim.map((x) => ({ who: x.who, from: fix(x.min), to: fix(x.max) })) } : {}) };
  }), ...(l.length > 20 ? { not_shown: l.length - 20 } : {}), about: 'Places are of the middle of the player or prop.' };
};

const barrier: Run = (c, a) => {
  const ed = c.ed; if (!ed.lib.hasMaterial('effects/fizzler_center')) throw new Say('This game has no fizzlers. Only Portal 2 does.'); const k = 'xyz'.indexOf(a.along), along: Vec3 = [0, 0, 0]; along[k] = 1; const rows = Math.max(1, Math.round((a.height ?? 128) / 128)), kind = a.kind === 'fizzler' ? 'fizzler' as const : 'laser' as const;
  const s = spanAt(ed, a.at, along, upFor(along, !!a.flat), rows); if (!s) throw new Say(`There are no two walls along ${a.along} around that point, 32 to 4096 apart.`); const uids = putBarrier(ed, kind, rows, s, (t, f) => c.edit(t, f)); return { ...c.done(`Added a ${kind === 'fizzler' ? 'fizzler' : 'laser field'}, ${s.wide} wide.`, uids, new Set()) };
};

const note: Run = (c, a) => {
  const act = a.action ?? 'list', d = c.d, row = (e: Entity) => ({ id: e.id, at: round(originOf(e)), text: noteOf(e) });
  if (act === 'list') { const l = d.entities().filter(isNote); return { notes: l.slice(0, 100).map(row), ...(l.length > 100 ? { not_shown: l.length - 100 } : {}) }; }
  if (!a.text?.trim()) throw new Say(`${act} needs text.`);
  if (act === 'add') {
    if (!a.at) throw new Say('add needs at.'); const e = newEntity([['classname', 'info_null'], ['origin', vecStr(a.at)]]); let made = 0; c.edit('Add note', (t) => { made = t.add(withNote({ ...e, ed: { ...e.ed, extra: [...e.ed.extra, { key: 'mallet_note', value: '1' }] } }, a.text)).uid; }); return { done: 'Added the note.', note: row(d.objects.get(made) as Entity) };
  }
  if (a.target === undefined) throw new Say('change needs target.'); const l = c.resolve(a.target).filter(isNote); if (l.length !== 1) throw new Say('target must be one note. action list shows them.'); free(c, [l[0].uid]); c.edit('Change note', (t) => t.set(withNote(l[0], a.text))); return { done: 'Changed the note.', note: row(d.objects.get(l[0].uid) as Entity) };
};

/** What "touching:5", "inside:5", "connected:5" and "attached:5" mean. What they are about is not among them. */
export function near(c: Claude, how: string, of: Obj[], d = c.d): Obj[] {
  const mine = new Set(of.flatMap((o) => (o.kind === 'solid' && o.parent !== WORLD ? [o.uid, o.parent] : [o.uid]))), pick = (l: Iterable<number>) => [...l].map((u) => d.objects.get(u)).filter((o): o is Obj => !!o && !mine.has(o.uid) && (o.kind === 'entity' || o.parent === WORLD));
  if (how === 'connected') return pick(wired(d, [...mine])); if (how === 'attached') return pick(childrenOf(d, mine));
  const parts = (o: Obj): Solid[] => (o.kind === 'solid' ? [o] : d.childrenOf(o.uid)), box = (u: number): Box => c.ed.bounds([u]), solids = of.flatMap(parts), points = of.filter((o) => !parts(o).length).map((o) => box(o.uid));
  return pick(d.objects.keys()).filter((o) => {
    const p = parts(o); if (how === 'touching') return p.length ? p.some((x) => solids.some((s) => meet(x, s)) || points.some((b) => boxMeets(x, b))) : solids.some((s) => boxMeets(s, box(o.uid))) || points.some((b) => boxesMeet(b, box(o.uid)));
    return p.length ? p.every((x) => solids.some((s) => fits(x, s))) : solids.some((s) => { const b = box(o.uid), m = boxCenter(b); return boxMeets(s, { min: m, max: m }) && inBox(b, geoOf(s).box); });
  });
}

export const craftRun: Record<string, Run> = { craft, follow_path: followPath, replace, launch_paths: launchPaths, barrier, note };
