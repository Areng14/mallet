import { originOf } from '../../core/doc';
import { dispFlat, newDisp } from '../../core/disp';
import { add, type Box, dist, dot, mul, sub, type Vec3 } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD } from '../../core/model';
import { looksOf, PATH } from '../../core/looks';
import { hang } from '../../core/rope';
import { geoOf } from '../../core/solid';
import { ground, makeTerrain, sew, subdivide } from '../../core/terrain';
import { type Args, type Claude, facing, fix, round, type Run, SIDE, within } from '../host';
import { Say } from '../say';
import { type Face, facesOf, finish, type Heights, heights, looker, range, resample, slopes, square, steepness, stroke, type Stroke } from './land';
import { findLeaks } from './leaks';
import { calm } from './shapes.geo';
import { scatter } from './scatter';

type Notes = Set<string>;
const MOST = 2048, FAR = 16384;
const solidsOf = (c: Claude) => [...c.d.objects.values()].filter((o): o is Solid => o.kind === 'solid');
const isLand = (s: Solid) => s.sides.some((x) => x.disp);
const free = (c: Claude, s: Solid) => c.ed.isVisible(s.uid) && !c.ed.isLocked(s.uid);
const some = (l: string[], n = 12) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '');
const ids = (l: { id: number }[]) => some(l.map((s) => '#' + s.id));
const lots = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The brushes a call is about. The user's locked ones are never changed. */
function brushes(c: Claude, target: unknown): Solid[] {
  const l = c.resolve(target).flatMap((o) => (o.kind === 'solid' ? [o] : c.d.childrenOf(o.uid))); if (!l.length) throw new Say('The target has no brushes.');
  const shut = l.filter((s) => c.ed.isLocked(s.uid)); if (shut.length) throw new Say(`The user has locked ${ids(shut)}, so it cannot be changed.`);
  return [...new Set(l)];
}
function land(c: Claude, target: unknown, notes?: Notes): Solid[] {
  if (target !== undefined) { const l = brushes(c, target), bare = l.filter((s) => !isLand(s)); if (bare.length) throw new Say(`No terrain on ${ids(bare)}. Use action make on one of its faces first.`); return l; }
  const all = solidsOf(c).filter(isLand); if (!all.length) throw new Say('This map has no terrain. Start with action ground, or make on a brush face.');
  const l = all.filter((s) => free(c, s)); if (!l.length) throw new Say('All terrain in this map is hidden or locked by the user.');
  if (l.length < all.length) notes?.add(`${lots(all.length - l.length, 'terrain brush').replace('brushs', 'brushes')} hidden or locked by the user were left alone.`);
  return l;
}
const beside = (a: Box, b: Box) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] + 1 && a.max[i] >= b.min[i] - 1);
const around = (c: Claude, from: Iterable<Solid>, all = false) => { const l = [...from], mine = new Set(l.map((s) => s.uid)), boxes = l.map((s) => geoOf(s).box); return solidsOf(c).filter((s) => isLand(s) && !mine.has(s.uid) && (all || free(c, s)) && boxes.some((b) => beside(b, geoOf(s).box))); };
/** Whether a point lies on the border of one of these faces. */
const onEdge = (p: Vec3, polys: Vec3[][]) => polys.some((l) => l.some((a, i) => { const d = sub(l[(i + 1) % l.length], a), t = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d))); return dist(p, add(a, mul(d, t))) < 0.5; }));
/** What sewing may change on one piece. Seams away from the work that were open before (`open` has them closed) stay as they are, and paint never moves points. */
function part(was: Solid, now: Solid, open: Solid | undefined, polys: Vec3[][], shape: boolean): Solid | undefined {
  const fs = facesOf(was), to = facesOf(now), old = open && facesOf(open);
  fs.forEach((f, k) => {
    const flat = dispFlat(f.s.sides[f.i].disp!, f.poly), pts = f.pts.slice(), g = to[k], o = old?.[k];
    f.pts.forEach((p, j) => {
      if (o && (dist(o.pts[j], p) > 0.01 || Math.abs(o.al[j] - f.al[j]) > 0.5) && !onEdge(flat[j], polys)) return;
      if (shape && dist(g.pts[j], p) > 0.01) { pts[j] = g.pts[j]; f.ch = true; } if (Math.abs(g.al[j] - f.al[j]) > 0.5) { f.al[j] = g.al[j]; f.ch = true; }
    }); f.pts = pts;
  });
  return finish(fs)[0];
}
/** Joins changed pieces to each other and to what is beside them. The map itself is only written to in one go afterwards. */
function join(c: Claude, work: Map<number, Solid>, on: boolean, notes: Notes, shape = true) {
  if (!work.size) return;
  const n = work.size, adj = around(c, work.values(), true), own = [...work.values()];
  if (on) {
    const near = adj.filter((s) => free(c, s)), poly = own.flatMap(facesOf).map((f) => f.poly), before = new Map(sew([...own.flatMap((s) => (c.d.objects.get(s.uid) as Solid | undefined) ?? []), ...near]).map((s) => [s.uid, s]));
    for (const s of sew([...own, ...near])) { const r = part(work.get(s.uid) ?? near.find((x) => x.uid === s.uid)!, s, work.has(s.uid) ? undefined : before.get(s.uid), poly, shape); if (r) work.set(s.uid, r); }
    if (work.size > n) notes.add(`The edges of ${lots(work.size - n, 'piece')} beside it were moved to meet it.`.replace('moved', shape ? 'moved' : 'painted'));
  }
  if (sew([...work.values(), ...adj.filter((s) => !work.has(s.uid))]).length) notes.add(on && adj.every((s) => free(c, s)) ? 'Some edges near it were open before and still are. Action sew closes them.' : on ? 'An edge beside terrain that is locked or hidden is still open.' : 'Some edges between pieces are open now. Use action sew to close them.');
}
const wild = (l: Face[]) => { for (const f of l) for (const p of f.pts) if (p.some((v) => !Number.isFinite(v) || Math.abs(v) > FAR)) throw new Say(`That would move terrain to [${round(p).join(', ')}], outside the map, which ends at ${FAR} units from the middle. Nothing was changed.`); };
const span = (l: Face[]) => { const r = range(l.flatMap((f) => f.pts.map((p) => p[2]))); return { min: fix(r.min), max: fix(r.max) }; };
const report = (c: Claude, done: string, uids: number[], notes: Notes) => {
  const l = uids.map((u) => c.d.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid'), fs = l.flatMap(facesOf);
  return { done, ...(fs.length ? { height: span(fs) } : {}), pieces: l.slice(0, 40).map((s) => { const f = facesOf(s); return { id: s.id, ...(f.length ? { height: span(f) } : {}) }; }), ...(l.length > 40 ? { more_pieces: l.length - 40 } : {}), ...(notes.size ? { notes: [...notes] } : {}) };
};
const write = (c: Claude, name: string, work: Map<number, Solid>) => c.edit(name, (t) => work.forEach((s) => t.set(s)));
/** Which faces of a brush are meant, by side number or direction. */
function sidesOf(s: Solid, faces: unknown[]): number[] {
  const g = geoOf(s), want = faces.map((f) => String(f).toLowerCase());
  return s.sides.flatMap((x, i) => (want.includes(String(x.id)) || want.includes(facing(g.planes[i].n)) ? [i] : []));
}
function checkFaces(l: Solid[], faces: unknown[]) { for (const f of faces) { const q = String(f).toLowerCase(); if (!SIDE[q] && !l.some((s) => s.sides.some((x) => String(x.id) === q))) throw new Say(`These brushes have no face "${f}". Use top, bottom, north, south, east, west, or a side number from inspect.`); } }
const blends = async (c: Claude, name: string) => { const m = c.ed.lib.material(name); await m.ready; return !!m.vmt?.base2; };
const boxOf = (a: Args | undefined) => { if (!a) return undefined; if (a.min[0] >= a.max[0] || a.min[1] >= a.max[1]) throw new Say('area: max must be above min on both axes.'); return a as { min: [number, number]; max: [number, number] }; };

const TAKES: Record<string, string[]> = { ground: ['area', 'z', 'thickness', 'material', 'texture_scale', 'sew'], make: ['target', 'faces', 'material', 'power'], sculpt: ['target', 'strokes', 'seed', 'sew'], heights: ['target', 'area', 'heights', 'seed', 'sew'], paint: ['target', 'area', 'strokes', 'fill', 'material', 'sew'], sew: ['target'], curve: ['target'], remove: ['target', 'faces'], resample: ['target', 'faces', 'power', 'sew'] };
const terrain: Run = async (c, a) => {
  const act = a.action as string, notes: Notes = new Set(), work = new Map<number, Solid>(), sewn = a.sew !== false, doc = c.d;
  for (const k of Object.keys(a)) if (k !== 'action' && a[k] !== undefined && !TAKES[act].includes(k)) throw new Say(`${act} does not use ${k}. It takes ${TAKES[act].join(', ')}.`);
  const need = (...l: string[]) => { for (const k of l) if (a[k] === undefined) throw new Say(`${act} needs ${k}.`); };
  const box = boxOf(a.area), count = () => solidsOf(c).reduce((n, s) => n + s.sides.filter((x) => x.disp).length, 0);

  if (act === 'ground') {
    need('area', 'z');
    if (box!.max[0] - box!.min[0] < 32 || box!.max[1] - box!.min[1] < 32) throw new Say('The area must be at least 32 units wide on both axes.');
    if ([...box!.min, ...box!.max, a.z, a.z - (a.thickness ?? 16)].some((v) => Math.abs(v) > FAR)) throw new Say(`The map ends at ${FAR} units from the middle on every axis.`);
    const m = a.material ? c.mat(a.material) : /^tools[\\/]/i.test(c.ed.prefs.material) ? 'dev/dev_measuregeneric01b' : c.ed.prefs.material;
    const l = ground([...box!.min, 0], [...box!.max, 0], a.z, m, a.texture_scale ?? c.ed.prefs.texScale, a.thickness), made: Solid[] = [];
    if (!l.length) throw new Say('No ground could be made there.');
    if (count() + l.length > MOST) throw new Say(`A map can hold ${MOST} terrain pieces. This one has ${count()} and the new ground needs ${l.length}.`);
    c.edit('New terrain', (t) => {
      let group: number | undefined;
      if (l.length > 1) { group = doc.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id: group, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; }
      for (const s of l) { const r = t.add({ ...s, parent: WORLD, ed: { ...s.ed, group } }); made.push(r); work.set(r.uid, r); }
      join(c, work, sewn, notes); work.forEach((s) => t.set(s));
    });
    const over = c.overlaps(made); if (over) notes.add(over);
    notes.add('Terrain does not seal the map. If this is an outer floor, keep a normal brush below it.');
    return report(c, `Made ground from ${lots(l.length, 'piece')}, with squares about ${Math.round(square(facesOf(made[0])[0]))} units wide.`, made.map((s) => s.uid), notes);
  }

  if (act === 'make') {
    need('target', 'faces'); const l = brushes(c, a.target), m = a.material && c.mat(a.material); let n = 0; checkFaces(l, a.faces);
    for (const s of l) {
      const who = `Brush #${s.id}`, g = geoOf(s), want = sidesOf(s, a.faces); if (!want.length) continue;
      if (s.parent !== WORLD) throw new Say(`${who} belongs to an entity. Only world brushes can be terrain.`);
      let r = s;
      for (const i of want) {
        const face = `${who}, face ${facing(g.planes[i].n)} (${s.sides[i].id})`;
        if (s.sides[i].disp) throw new Say(`${face} is terrain already. Use resample to change its grid.`);
        if (g.faces[i].length !== 4) throw new Say(`${face} has ${g.faces[i].length} corners. Only faces with exactly four can be terrain.`);
        if (!m && /^tools[\\/]/i.test(s.sides[i].material)) throw new Say(`${face} has the tool texture ${s.sides[i].material}. Give a material for it.`);
        r = makeTerrain(r, i); if (a.power || m) r = { ...r, sides: r.sides.map((x, k) => (k === i ? { ...x, material: m || x.material, disp: a.power ? newDisp(g.faces[i], a.power) : x.disp } : x)) }; n++;
      }
      work.set(s.uid, r);
    }
    if (!n) throw new Say('None of these brushes has such a face. inspect shows the faces.');
    if (count() + n > MOST) throw new Say(`A map can hold ${MOST} terrain pieces, and this one has ${count()} already.`);
    write(c, 'Make terrain', work); notes.add('In the game only the terrain faces of these brushes are left. The other faces are gone, and the brush no longer seals the map.');
    return report(c, `${lots(n, 'face')} ${n === 1 ? 'is' : 'are'} terrain now, flat so far.`, [...work.keys()], notes);
  }

  if (act === 'remove' || act === 'resample') {
    need('target', ...(act === 'resample' ? ['power'] : [])); const l = land(c, a.target); let n = 0; if (a.faces) checkFaces(l, a.faces);
    for (const s of l) {
      const g = geoOf(s), want = (a.faces ? sidesOf(s, a.faces) : s.sides.map((_, i) => i)).filter((i) => s.sides[i].disp && (act === 'remove' || g.faces[i].length === 4 && s.sides[i].disp!.power !== a.power)); if (!want.length) continue; n += want.length;
      if (act === 'resample' && want.some((i) => s.sides[i].disp!.power > a.power)) notes.add('A coarser grid cannot hold small details, so some may be gone.');
      work.set(s.uid, { ...s, sides: s.sides.map((x, i) => (!want.includes(i) ? x : { ...x, disp: act === 'remove' ? undefined : resample(x.disp!, g.faces[i], g.planes[i].n, a.power) })) });
    }
    if (!n) throw new Say(act === 'remove' ? 'Those faces are not terrain.' : `Those faces have power ${a.power} already.`);
    if (act === 'resample') join(c, work, sewn, notes); else notes.add('The shape and paint of those faces are gone. undo brings them back.');
    write(c, act === 'remove' ? 'Remove terrain' : 'Resample terrain', work); return report(c, act === 'remove' ? `${lots(n, 'face')} made flat again.` : `${lots(n, 'face')} resampled to ${2 ** a.power} squares a side.`, [...work.keys()], notes);
  }

  const l = land(c, a.target, notes);
  if (act === 'sew') { const r = sew(a.target === undefined ? l : [...l, ...around(c, l)]); if (!r.length) return { done: 'No open edges were found, so nothing was changed. Only edges whose flat brush faces meet can be joined.' }; for (const s of r) work.set(s.uid, s); write(c, 'Sew terrain', work); return report(c, `Closed the edges of ${lots(r.length, 'piece')}.`, [...work.keys()], notes); }

  if (act === 'curve') {
    need('target'); const r = subdivide(l); if (!r.length) throw new Say('None of these have terrain with four corners. Use make first.'); for (const s of r) work.set(s.uid, s); wild(r.flatMap(facesOf));
    write(c, 'Smooth into terrain curve', work); notes.add('Whatever was sculpted on them is gone. undo brings it back.'); return report(c, `Curved ${lots(r.reduce((n, s) => n + facesOf(s).length, 0), 'face')}. Faces that touch flow into each other, and the outer corners stayed.`, [...work.keys()], notes);
  }

  const faces = l.flatMap(facesOf), all = { x: range(faces.flatMap((f) => f.pts.map((p) => p[0]))), y: range(faces.flatMap((f) => f.pts.map((p) => p[1]))) }, reach = `This terrain spans x ${fix(all.x.min)} to ${fix(all.x.max)} and y ${fix(all.y.min)} to ${fix(all.y.max)}, with grid squares up to ${Math.round(Math.max(...faces.map(square)))} units wide.`;
  if (!faces.length) throw new Say('Those terrain faces do not have four corners, so they cannot be changed.');
  let painted = false;
  if (act === 'heights') {
    need('heights'); const h = a.heights, kinds = ['set', 'slope', 'grid'].filter((k) => h[k] !== undefined);
    if (kinds.length > 1) throw new Say(`Give one of set, slope and grid, not ${kinds.join(' and ')}.`);
    if (!kinds.length && !h.noise && h.add === undefined) throw new Say('heights needs set, slope, grid, noise or add.');
    if (h.relative !== undefined && !h.grid) throw new Say('relative goes with grid.');
    if (h.grid && !box) throw new Say('grid needs area, the part of the map it is spread over.');
    if (h.grid && (h.grid.length < 2 || h.grid.some((r: unknown[]) => r.length !== h.grid[0].length || r.length < 2))) throw new Say('grid needs at least 2 rows of at least 2 numbers, all equally long.');
    if (h.slope && Math.hypot(h.slope.to[0] - h.slope.from[0], h.slope.to[1] - h.slope.from[1]) < 1) throw new Say('slope: from and to must be at different places seen from above.');
    if (h.fade && !box && !h.slope?.width) throw new Say('fade needs area, or slope with width.');
    if (!faces.some((f) => f.up)) throw new Say('heights only works on ground. Use strokes with action sculpt on walls and ceilings.');
    if (!heights(faces, { ...h, noise: h.noise && { size: 512, ...h.noise, seed: a.seed ?? 1 } } as Heights, box, h.fade ?? 0)) throw new Say(`No point of the terrain is in there. ${reach}`);
    if (h.grid) { const f = faces.find((x) => x.ch), step = Math.min((box!.max[0] - box!.min[0]) / (h.grid[0].length - 1), (box!.max[1] - box!.min[1]) / (h.grid.length - 1)); if (f && step < square(f) * 0.75) notes.add(`The numbers are ${fix(step)} units apart, but the terrain only has a point every ${Math.round(square(f))}, so small details are lost.`); }
  } else {
    if (act === 'paint' && !a.strokes === !a.fill) throw new Say('paint needs strokes or fill, not both.');
    if (act === 'sculpt') need('strokes'); if (box && !a.fill) throw new Say('area goes with fill. Strokes say their own place.');
    (a.strokes ?? []).forEach((x: Args, i: number) => within(`Stroke ${i + 1}`, () => {
      const p = /^(paint|erase)$/.test(x.mode), path = x.path ?? (x.at && [x.at]); if (!path || x.path && x.at) throw new Say('give at or path.');
      if (act === 'paint' && !p) throw new Say(`${x.mode} belongs to action sculpt.`);
      if (path.some((q: number[]) => q.length !== path[0].length)) throw new Say('give all points of the path two numbers, or all three.');
      if (x.level !== undefined && x.mode !== 'flatten') throw new Say('level is only for flatten.');
      if (x.amount !== undefined && x.mode === 'flatten') throw new Say('flatten takes level, not amount.');
      if (x.mode === 'smooth' && x.amount > 50) throw new Say('smooth takes at most 50 passes.');
      const n = stroke(faces, { mode: x.mode, path, radius: x.radius ?? 128, hard: x.hard ?? 0, level: x.level, seed: a.seed ?? 1, amount: x.amount ?? (p ? 255 : x.mode === 'smooth' ? 10 : 32) } as Stroke); if (p) painted = true;
      if (!n) throw new Say(`it reaches no point of the terrain. ${reach}${path[0].length === 3 ? ' With three numbers the point must be close to the surface as it is now; leave z out for ground.' : ' Two numbers only find ground; walls and ceilings need three.'}`);
    }));
    if (a.fill) {
      const q = a.fill; let n = 0; painted = true;
      for (const f of faces) { const sl = slopes(f), al = f.al.map((v, i) => { const p = f.pts[i]; if (box && (p[0] < box.min[0] - 0.05 || p[0] > box.max[0] + 0.05 || p[1] < box.min[1] - 0.05 || p[1] > box.max[1] + 0.05) || sl[i] < (q.min_slope ?? 0) - 0.01 || sl[i] > (q.max_slope ?? 180) + 0.01 || p[2] < (q.min_z ?? -Infinity) - 0.01 || p[2] > (q.max_z ?? Infinity) + 0.01) return v; n++; return q.amount as number; }); if (al.some((v, i) => v !== f.al[i])) { f.al = al; f.ch = true; } }
      if (!n) throw new Say(`No point of the terrain fits. ${reach} terrain_info shows slopes and heights.`);
    }
  }
  const done = faces.filter((f) => f.ch);
  if (painted && done.length) {
    const more = [a.strokes?.some((x: Args) => x.mode === 'paint'), a.fill?.amount].some(Boolean), m = a.material && c.mat(a.material), has = new Map<string, boolean>();
    if (m && !await blends(c, m)) throw new Say(`${m} has no second texture, so there is nothing to paint with. Look for one with search_assets, for example kind material and query blend.`);
    if (!m && more) for (const n of new Set(done.map((f) => f.s.sides[f.i].material))) has.set(n, await blends(c, n));
    const no = [...has].filter(([, y]) => !y).map(([n]) => n); if (no.length) throw new Say(`${some(no, 4)} has no second texture, so paint would not show. Give material, a blend material: search_assets finds them, for example with kind material and query blend.`);
    await calm(c); if (c.d !== doc || l.some((s) => doc.objects.get(s.uid) !== s)) throw new Say('The map changed in the meantime. Nothing was painted. Call this again.');
    if (m) { const by = new Map<Solid, Solid>(); for (const f of done) { const s = by.get(f.s) ?? f.s; by.set(f.s, { ...s, sides: s.sides.map((x, i) => (i === f.i ? { ...x, material: m } : x)) }); } for (const f of faces) f.s = by.get(f.s) ?? f.s; }
  }
  wild(done); for (const s of finish(faces)) work.set(s.uid, s);
  const own = [...work.keys()]; join(c, work, sewn, notes, act !== 'paint');
  if (!work.size || !write(c, act === 'paint' ? 'Paint terrain' : 'Shape terrain', work)) return { done: 'The terrain was like that already, so nothing was changed.', ...(notes.size ? { notes: [...notes] } : {}) };
  return report(c, `${act === 'paint' ? 'Painted' : 'Shaped'} ${lots(own.length, 'piece')}.`, own, notes);
};

const facts = (f: Face) => { const sl = range(slopes(f)), al = range(f.al), p = f.s.sides[f.i]; return { side: p.id, faces: facing(f.n), power: p.disp!.power, squares: f.w - 1, height: span([f]), ...(f.up ? { steepest: fix(sl.max) } : {}), painted: { min: Math.round(al.min), max: Math.round(al.max), average: Math.round(f.al.reduce((a, b) => a + b, 0) / f.al.length) } }; };
const info: Run = (c, a) => {
  const box = boxOf(a.area), notes: Notes = new Set(); let l = a.target !== undefined ? c.resolve(a.target).filter((o): o is Solid => o.kind === 'solid' && isLand(o)) : solidsOf(c).filter(isLand);
  if (!l.length) throw new Say(a.target !== undefined ? 'The target has no terrain.' : 'This map has no terrain. The terrain tool can make some.');
  if (a.show && !a.grid) throw new Say('show goes with grid.');
  let faces = l.flatMap(facesOf); const xs = (f: Face) => range(f.pts.map((p) => p[0])), ys = (f: Face) => range(f.pts.map((p) => p[1]));
  if (box) { faces = faces.filter((f) => xs(f).max >= box.min[0] && xs(f).min <= box.max[0] && ys(f).max >= box.min[1] && ys(f).min <= box.max[1]); if (!faces.length) throw new Say('There is no terrain in that area.'); }
  if (!faces.length) throw new Say('Those terrain faces do not have four corners, so they cannot be read.');
  l = [...new Set(faces.map((f) => f.s))]; const out = l.filter((s) => !free(c, s)); if (out.length) notes.add(`Hidden or locked by the user: ${ids(out)}.`);
  const near = [...l, ...around(c, l, true)], open = sew(near), see = looker(faces), x = range(faces.map((f) => xs(f).min).concat(faces.map((f) => xs(f).max))), y = range(faces.map((f) => ys(f).min).concat(faces.map((f) => ys(f).max)));
  const at = (px: number, py: number) => see(px, py); let grid: object | undefined;
  if (a.grid) {
    const b = box ?? { min: [x.min, y.min], max: [x.max, y.max] }, size = [b.max[0] - b.min[0], b.max[1] - b.min[1]]; if (Math.min(...size) < 1) throw new Say('This terrain stands upright, so there is no height map of it.');
    const big = Math.max(...size), n = size.map((s) => Math.max(2, Math.round(s / big * (a.grid - 1)) + 1)), rows = Array.from({ length: n[1] }, (_, j) => Array.from({ length: n[0] }, (_, i) => at(b.min[0] + size[0] * i / (n[0] - 1), b.max[1] - size[1] * j / (n[1] - 1))));
    const layer = (f: (s: NonNullable<ReturnType<typeof at>>) => number) => rows.map((r) => r.map((s) => (s ? f(s) : null)));
    grid = { area: { min: b.min.map(fix), max: b.max.map(fix) }, order: 'The first row is the north edge, and rows run from west to east. null: no terrain.', step: [fix(size[0] / (n[0] - 1)), fix(size[1] / (n[1] - 1))], heights: layer((s) => fix(s.z)), ...(a.show?.includes('slope') ? { slope: layer((s) => Math.round(steepness(s.n))) } : {}), ...(a.show?.includes('paint') ? { paint: layer((s) => Math.round(s.a)) } : {}) };
  }
  return { faces: faces.length, spans: { x: [fix(x.min), fix(x.max)], y: [fix(y.min), fix(y.max)] }, height: span(faces), open_seams: open.length ? { brushes: open.slice(0, 40).map((s) => s.id), help: 'Edges of these do not meet the pieces beside them. terrain with action sew closes them.' } : 'none',
    ...(a.points ? { points: a.points.map((p: number[]) => { const s = at(p[0], p[1]); return { at: p, ...(s ? { height: fix(s.z), slope: Math.round(steepness(s.n)), paint: Math.round(s.a), brush: s.f.s.id } : { height: null }) }; }) } : {}), ...(grid ? { grid } : {}),
    pieces: faces.slice(0, 40).map((f) => ({ id: f.s.id, ...facts(f), material: f.s.sides[f.i].material })), ...(faces.length > 40 ? { more_pieces: faces.length - 40 } : {}), ...(notes.size ? { notes: [...notes] } : {}) };
};

const mapFacts = (c: Claude) => { const l = solidsOf(c).filter(isLand); return l.length ? { terrain_pieces: l.reduce((n, s) => n + s.sides.filter((x) => x.disp).length, 0) } : null; };
export const terrainInfo = [mapFacts];
const way = (l: Vec3[]) => l.reduce((n, p, i) => (i ? n + dist(p, l[i - 1]) : 0), 0);
/** What inspect adds for terrain, ropes and the points of a path. */
export function aboutTerrain(c: Claude, o: Obj): object | null {
  if (o.kind === 'solid') return isLand(o) ? { terrain: facesOf(o).map(facts) } : null;
  const k = classOf(o).toLowerCase(), find = (n: string) => c.d.named(n)[0], gone = (key: string) => { const n = keyOf(o, key); return n && !find(n) ? { broken: `${key} names ${n}, and nothing has that name.` } : null; };
  if (k === 'move_rope' || k === 'keyframe_rope') {
    const r = looksOf(o, originOf, find)[0]; if (r?.k !== 'rope') { const g = gone('NextKey'); return g && { rope: g }; }
    const p = hang(r.a, r.b, r.slack, 32, r.free), low = p.reduce((a, b) => (b[2] < a[2] ? b : a)), h = c.ed.rayDown(low, new Set());
    return { rope: { to: c.label(find(keyOf(o, 'NextKey')!)), length: fix(way(p)), ...(r.free ? { hangs_loose: true } : {}), lowest_point: round(low), ...(h !== null ? { above_ground: fix(h) } : {}) } };
  }
  if (!PATH.test(k)) return null;
  const l: Entity[] = [o]; let next = find(keyOf(o, 'target') ?? ''); while (next && !l.includes(next) && l.length < 500) { l.push(next); next = find(keyOf(next, 'target') ?? ''); }
  const last = l[l.length - 1], lost = keyOf(last, 'target'), pts = l.map(originOf); if (l.length === 1 && !lost) return null; if (next === o) pts.push(pts[0]);
  return { path: { from_here: l.slice(0, 40).map((e) => c.label(e)), ...(l.length > 40 ? { more: l.length - 40 } : {}), length: fix(way(pts)), closed: next === o, ...(next && next !== o ? { runs_back_to: c.label(next) } : lost && !next ? { broken: `target of ${c.label(last)} names ${lost}, and nothing has that name.` } : {}) } };
}

// Called late: these files import each other, and which one is ready first depends on who asks.
export const terrainRun: Record<string, Run> = { terrain, terrain_info: info, scatter: (c, a) => scatter(c, a), find_leaks: (c, a) => findLeaks(c, a) };
