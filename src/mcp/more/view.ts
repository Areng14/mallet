import { limitsOf } from '../../core/limits';
// Looking around: measuring, moving the user's own views, editor settings, and advice from the compile steps.
import { gatesOf } from '../../core/gates';
import { type Box, boxCenter, boxSize, len, norm, sub, type Vec3 } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD } from '../../core/model';
import { geoOf, raySolid } from '../../core/solid';
import { readVMF } from '../../core/vmf';
import { commands, type Ui } from '../../ui/commands';
import { type Editor, type HideKind, type Layout, type Prefs, rayBox, rayModel, type Shade } from '../../view/editor';
import { type Args, type Claude, facing, fix, near, round, type Run } from '../host';
import { NO_GAME, Say } from '../say';
import { aim, along, loaded, type Look, solidLook, standBack } from '../shot';
import { changesRun } from './changes';
import { compileFacts, compileRun } from './compile';
import { aroundView, filling, isInst, labelOf, openView, placed, warm } from './inside';

/** Names used for the parts of a map a view can leave out, and for the ways it can be drawn. */
const HIDE: Record<string, HideKind> = { tool_textures: 'tools', triggers: 'triggers', points: 'points', brush_entities: 'brushEnts', props: 'props', world: 'world' }, STYLE: Record<string, Shade> = { lit: 'lit', game: 'game', slopes: 'slopes', textured: 'textured', unshaded: 'plain', wireframe: 'wire', lightmap_grid: 'luxels' };
const back = <T extends string>(m: Record<string, T>, v: T) => Object.keys(m).find((k) => m[k] === v)!;
export const kinds = (l: string[]) => l.map((x) => HIDE[x]);
const marksOf = (ed: Editor) => ((ed.settings as { marks?: Record<string, Record<string, number[]>> }).marks ?? {})[(ed.path ?? '').toLowerCase()] ?? {};
/** Points a 3D view where one of the map's cameras or kept views looks. */
export function stand(c: Claude, v: { eye: Vec3; yaw: number; pitch: number }, a: Args): boolean {
  const ed = c.ed;
  if (a.camera !== undefined) { const l = ed.cameras(), k = l[a.camera - 1]; if (!k) throw new Say(`This map has ${l.length} ${l.length === 1 ? 'camera' : 'cameras'}, numbered from 1.`); aim(v as never, k.eye, k.look); return true; }
  if (a.kept_view !== undefined) { const all = marksOf(ed), m = all[a.kept_view]; if (!m) throw new Say(`The user kept no view under ${a.kept_view}.${Object.keys(all).length ? ` There are: ${Object.keys(all).join(', ')}.` : ''}`); v.eye = [m[0], m[1], m[2]]; v.yaw = m[3]; v.pitch = m[4]; return true; }
  return false;
}
/** What the extra arguments of screenshot ask for. */
export function lookOf(c: Claude, a: Args): Look {
  const set = (r: unknown, what: string, up: boolean) => { if (r === undefined) return undefined; const l = c.resolve(r, what), s = c.d.leaves(l.map((o) => o.uid)); if (up) for (const o of l) if (o.kind === 'solid' && o.parent !== WORLD) s.add(o.parent); return s; };
  const seen = Object.fromEntries((['fog', 'sky', 'effects'] as const).filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
  return { ...(a.style ? { style: STYLE[a.style] } : {}), ...(Object.keys(seen).length ? { previews: seen } : {}), ...(a.without ? { without: kinds(a.without) } : {}), only: set(a.only, 'only', true), leave: set(a.leave_out, 'leave_out', false), all: a.include_hidden || undefined, fov: a.fov, doc: c.d };
}
/** How many objects are out of sight, and why. */
export function hiddenFacts(c: Claude) {
  const ed = c.ed, l = [...c.d.objects.values()], file = l.filter((o) => !o.ed.shown).length, f = ed.prefs.hide.map((k) => back(HIDE, k));
  return ed.hidden.size || file || f.length ? { hidden: { ...(ed.hidden.size ? { by_user: ed.hidden.size } : {}), ...(file ? { in_the_file: file } : {}), ...(f.length ? { kinds_left_out_of_view: f } : {}) } } : {};
}

interface Met { t: number; name: string; point: Vec3; normal: Vec3; side?: number; material?: string }
/** What stands along a line, nearest first, each brush and model inside instances by its own number. */
function met(c: Claude, o: Vec3, way: Vec3, skip: Set<number>, around: Awaited<ReturnType<typeof aroundView>> | null): Met[] {
  const ed = c.ed, d = norm(way), v = openView(ed), out: Met[] = [], face = (s: Solid, i: number) => ({ side: s.sides[i].id, material: s.sides[i].material });
  for (const h of along(ed, o, d, new Set([...skip, ...c.d.entities().filter(isInst).map((e) => e.uid)]))) { const x = c.d.objects.get(h.uid)!; out.push({ t: h.t, name: c.label(x), point: h.point, normal: h.normal, ...(x.kind === 'solid' ? face(x, h.face ?? 0) : {}) }); }
  const one = (x: Obj, name: () => string) => {
    if (skip.has(x.uid) || x.kind === 'solid' && skip.has(x.parent)) return; const at = (t: number) => o.map((p, i) => p + d[i] * t) as Vec3;
    if (x.kind === 'solid') { if (!geoOf(x).valid || !rayBox(o, d, geoOf(x).box, 1)) return; const h = x.sides.some((q) => q.disp) ? ed.rayDisp(o, d, x) : raySolid(o, d, x), i = h?.face ?? 0; if (h && solidLook(x.sides[i].material)) out.push({ t: h.t, name: name(), point: at(h.t), normal: geoOf(x).planes[i].n, ...face(x, i) }); return; }
    const m = ed.lib.modelOf(x), q = m && !/^(models\/)?editor\//i.test(m) ? ed.scene.visual(x) : null, h = q?.model ? rayModel(o, d, q.mat, q.model.mdl.meshes) : null; if (h) out.push({ t: h.t, name: name(), point: at(h.t), normal: h.n });
  };
  for (const x of filling(ed)) if (!skip.has(x.top.uid)) one(x.o, () => `${labelOf(v, placed(ed), x.o)} in ${labelOf(v, null, x.top.e)}`);
  for (const x of around?.v.d.objects.values() ?? []) if (x.ed.shown) one(x, () => labelOf(around!.v, around!.p, x));
  return out.sort((a, b) => a.t - b.t);
}
const hitOf = (h: Met) => ({ object: h.name, distance: fix(h.t), at: round(h.point), faces: facing(h.normal), ...(h.side ? { side: h.side } : {}), ...(h.material ? { material: h.material } : {}) });
async function instances(c: Claude) { if (c.d.entities().some(isInst)) { await warm(c.ed); await loaded(c.ed, 8000); } }
const DIRS: [string, Vec3][] = [['up', [0, 0, 1]], ['down', [0, 0, -1]], ['north', [0, 1, 0]], ['south', [0, -1, 0]], ['east', [1, 0, 0]], ['west', [-1, 0, 0]]];
const gap = (a: Box, b: Box): Vec3 => [0, 1, 2].map((i) => Math.max(0, b.min[i] - a.max[i], a.min[i] - b.max[i])) as Vec3;

/** Where the user's views were before show moved them, per map. */
const before = new WeakMap<object, { eye: Vec3; yaw: number; pitch: number; center: Vec3; zoom: number }[]>();
const settingsOf = (ed: Editor) => { const p = ed.prefs; return { grid: p.grid, snap: p.snap, lock_textures: p.lock, stretch_textures: p.scaleLock, select_groups: p.groups, material: p.material, texture_scale: p.texScale, shading: back(STYLE, p.shade), left_out_of_view: p.hide.map((k) => back(HIDE, k)), ...p.previews, moving_textures: p.previews.motion, motion: undefined, show_grid: p.showGrid, show_connections: p.showLinks, box_picks_inside: p.boxIn, whole_corners: p.whole, lightmap_scale: p.lightScale, grid_in_3d: p.grid3, show_names: p.names, own_axes: p.local, proportional_props: p.keepShape, move_attached: p.children, show_directions: p.marker, show_ranges: p.helpers, show_notes: p.showNotes, layout: p.layout, fly_speed: p.speed, field_of_view: p.look.fov }; };
const NO_UI: Ui = { open() {}, guard() {}, close() {} };

export const viewRun: Record<string, Run> = {
  ...compileRun, ...changesRun,
  async measure(c, a) {
    const ed = c.ed, cam = a.from === 'user_camera', v = ed.views[0], doc = c.d; await instances(c); const round_ = a.around ? await aroundView(ed) : null; if (c.d !== doc) throw new Say('The user switched to another map just now. Try again.');
    if (a.to !== undefined && a.direction !== undefined) throw new Say('Give to or direction, not both.');
    if (a.to === 'user_camera') throw new Say('"user_camera" only works as from.');
    const p = cam ? { at: [...v.eye] as Vec3, uids: new Set<number>(), label: "the user's camera", box: { min: v.eye, max: v.eye } } : c.spot(a.from), dark = [...c.d.objects.values()].some((o) => !ed.isVisible(o.uid) && !gatesOf(c.d).owner.has(o.uid)) ? { note: 'Some objects are hidden, and were looked through as if they were not there.' } : {};
    if (a.direction !== undefined || cam && a.to === undefined) {
      const d = (a.direction ?? v.forward) as Vec3; if (len(d) < 1e-6) throw new Say('direction cannot be [0, 0, 0].');
      const l = met(c, p.at, d, p.uids, round_); return { from: p.label, measured_from: round(p.at), hit: l.length ? hitOf(l[0]) : 'nothing in the way', ...(l.length > 1 ? { behind_it: l.slice(1, 5).map((h) => hitOf(h)) } : {}), ...dark };
    }
    if (a.to === undefined) {
      const room = Object.fromEntries(DIRS.map(([n, dir]) => { const h = met(c, p.at, dir, p.uids, round_)[0]; return [n, h ? { units: fix(h.t), until: h.name } : 'nothing in the way']; }));
      return { of: p.label, ...(p.uids.size ? { size: round(boxSize(p.box)), min: round(p.box.min), max: round(p.box.max) } : {}), measured_from: round(p.at), free_space: room, ...dark };
    }
    const q = c.spot(a.to), diff = sub(q.at, p.at), far = len(diff), g = gap(p.box, q.box), block = far > 0.1 ? met(c, p.at, diff, new Set([...p.uids, ...q.uids]), round_).filter((h) => h.t < far - 0.5) : [], once = new Set<string>();
    return { from: p.label, to: q.label, distance: fix(far), difference: round(diff), gap_between_bounds: round(g), touching_or_overlapping: len(g) < 0.01, in_the_way: block.length ? block.filter((h) => !once.has(h.name) && once.add(h.name)).slice(0, 10).map(hitOf) : 'nothing', ...dark };
  },
  async show(c, a) {
    const ed = c.ed, doc = c.d, v = ed.views[0], out: Record<string, unknown> = {}, moves = [a.from, a.at, a.yaw, a.target, a.camera, a.kept_view].some((x) => x !== undefined);
    if (!moves && !a.back && !a.panel && a.script === undefined) throw new Say('Say what to show: from with at or yaw, target, camera, kept_view, panel, script or back.');
    if (a.back && (moves || a.add_camera)) throw new Say('back goes alone.');
    if (a.add_camera && !moves) throw new Say('add_camera keeps the view you move to, so say where that is.');
    if ([a.from !== undefined || a.at !== undefined && a.target === undefined, a.target !== undefined && a.from === undefined, a.camera !== undefined, a.kept_view !== undefined].filter(Boolean).length > 1) throw new Say('Choose one way to say where the camera goes.');
    if (a.pitch !== undefined && a.yaw === undefined) throw new Say('pitch goes with yaw.'); if (a.yaw !== undefined && !a.from) throw new Say('yaw goes with from.'); if (a.line !== undefined && a.script === undefined) throw new Say('line goes with script.');
    let script = '', spot = 0;
    if (a.script !== undefined) {
      const all = [...ed.project.scripts.keys()], w = String(a.script).replace(/\\/g, '/').toLowerCase(), l = all.filter((p) => p.toLowerCase() === w), m = l.length ? l : all.filter((p) => p.toLowerCase().endsWith('/' + w));
      if (m.length !== 1) throw new Say(m.length ? `Several scripts end that way: ${m.slice(0, 8).join(', ')}.` : `This project has no script "${a.script}".${near(w, all)}`); script = m[0];
      const text = ed.project.scripts.get(script)!.text.split('\n'); if (a.line > text.length) throw new Say(`${script} has only ${text.length} lines.`); spot = text.slice(0, (a.line ?? 1) - 1).reduce((n, l) => n + l.length + 1, 0);
    }
    const graph = a.panel === 'graph' && a.target !== undefined ? c.resolve(a.target).map((o) => o.uid) : undefined, held = () => { if (ed.moving || ed.busy) throw new Say('The user is moving the camera or dragging something right now. Try again in a moment.'); };
    held();
    const keep = () => ed.views.map((x) => ({ eye: [...x.eye] as Vec3, yaw: x.yaw, pitch: x.pitch, center: [...x.center] as Vec3, zoom: x.zoom }));
    if (a.back) { const l = before.get(doc); if (!l) throw new Say('You have not moved the views in this map, so there is nothing to go back to.'); ed.project.leave(); ed.views.forEach((x, i) => Object.assign(x, l[i])); before.delete(doc); ed.redraw(); ed.notify(); out.done = 'The views are back where they were.'; }
    if (moves) {
      const to = { eye: [...v.eye] as Vec3, yaw: v.yaw, pitch: v.pitch }; let box: Box | null = null;
      if (!stand(c, to, a)) {
        if (a.from) { const at = a.at ?? a.target; if (at !== undefined) { if (a.yaw !== undefined) throw new Say('Give at or yaw, not both.'); const p = c.spot(at); if (len(sub(p.at, a.from)) < 0.1) throw new Say('from and at are the same point.'); aim(to as never, a.from, p.at); box = p.box; } else if (a.yaw !== undefined) { to.eye = a.from; to.yaw = a.yaw; to.pitch = a.pitch ?? 0; } else throw new Say('Say where to look, with at, target or yaw.'); }
        else { await instances(c); if (c.d !== doc) throw new Say('The user switched to another map just now. Try again.'); held(); const t = c.spot(a.target ?? a.at), p = standBack(ed, t.box, t.uids, a.side); aim(to as never, p.eye, p.at); box = t.box; }
      }
      const was = keep(); if (!before.has(doc)) before.set(doc, was); ed.project.leave();
      if (a.add_camera) { const y = to.yaw * Math.PI / 180, p = to.pitch * Math.PI / 180; ed.addCamera({ eye: to.eye, look: [to.eye[0] + Math.cos(y) * Math.cos(p) * 256, to.eye[1] + Math.sin(y) * Math.cos(p) * 256, to.eye[2] - Math.sin(p) * 256] }); out.camera = ed.cameras().length; }
      Object.assign(v, to);
      if (a.flat_views !== false) for (const x of ed.views.slice(1)) { if (box && len(boxSize(box)) > 1) x.frame(box); else x.center = box ? boxCenter(box) : to.eye; }
      ed.redraw(); ed.notify(); out.done = 'The view moved. Use back to return the user to where they were.'; out.user_camera = { at: round(v.eye), yaw: Math.round(v.yaw), pitch: Math.round(v.pitch) };
      if (v.flat) out.note = 'The first view is showing a flat side now, so the user sees the new 3D position only after switching it back to 3D.';
    }
    if (a.panel === 'graph') ed.showGraph(true, graph); else if (a.panel === 'properties') ed.showProps(true); else if (a.panel) ed.set('panel', a.panel);
    if (script) { await ed.project.show(script, spot); out.script = script; }
    if (a.panel) out.opened = a.panel; return out;
  },
  async editor_settings(c, a) {
    const ed = c.ed;
    if (a.find_command !== undefined) {
      const w = a.find_command.toLowerCase().split(/\s+/).filter(Boolean), l = Object.entries(commands(ed, NO_UI)).flatMap(([menu, x]) => x.flatMap((k) => (k && w.every((q: string) => `${menu} ${k.name} ${k.find ?? ''} ${k.keys ?? ''}`.toLowerCase().includes(q)) ? [{ command: k.name, menu, ...(k.keys ? { keys: [k.keys, ...(k.also ?? [])].join(' or ') } : {}), ...(k.off ? { usable_now: false } : {}), ...(k.on !== undefined ? { on: k.on } : {}) }] : [])));
      if (!l.length) throw new Say('No command matches those words.'); return { commands: l.slice(0, 40), ...(l.length > 40 ? { not_shown: l.length - 40 } : {}) };
    }
    if (a.game !== undefined) {
      if (a.set) throw new Say('Change the game on its own, without set.');
      const l = await window.api.games(), w = String(a.game).trim().toLowerCase(), hit = l.filter((g) => g.name.toLowerCase() === w || g.id.toLowerCase() === w); if (hit.length !== 1) throw new Say(`${hit.length ? 'Several games have' : 'No installed game has'} that name. There are: ${l.map((g) => `${g.name} (${g.id})`).join(', ')}.`);
      const g = hit[0], was = ed.settings.game; if (was === g.id) throw new Say(`${g.name} is already the game.`);
      return c.permit(`game ${g.id}`, { title: `Let ${c.who} change the game to ${g.name}?`, text: [`Mallet works with ${ed.game?.name ?? 'no game'} now. Materials, models and entities will come from ${g.name}, for every map you open.`], yes: 'Change game' }, async () => { if (await ed.openGame(g.id)) return { done: `The game is ${g.name} now.` }; if (was) await ed.openGame(was); throw new Say(`${g.name} could not be loaded, so the game was not changed.`); });
    }
    if (a.set) {
      const s = a.set as Args, p = ed.prefs, put: { [K in keyof Prefs]?: Prefs[K] } = {}; if (!Object.keys(s).length) throw new Say('set is empty.');
      if (s.grid !== undefined && !Number.isInteger(Math.log2(s.grid))) throw new Say('grid must be 1, 2, 4, 8, 16, 32, 64, 128, 256, 512 or 1024.');
      const mat = s.material !== undefined ? c.mat(s.material) : null;
      for (const [k, to] of [['grid', 'grid'], ['snap', 'snap'], ['lock_textures', 'lock'], ['stretch_textures', 'scaleLock'], ['select_groups', 'groups'], ['texture_scale', 'texScale'], ['show_grid', 'showGrid'], ['show_connections', 'showLinks'], ['box_picks_inside', 'boxIn'], ['whole_corners', 'whole'], ['lightmap_scale', 'lightScale'], ['grid_in_3d', 'grid3'], ['show_names', 'names'], ['own_axes', 'local'], ['proportional_props', 'keepShape'], ['move_attached', 'children'], ['show_directions', 'marker'], ['show_ranges', 'helpers'], ['show_notes', 'showNotes'], ['fly_speed', 'speed']] as const) if (s[k] !== undefined) (put as Record<string, unknown>)[to] = s[k];
      if (s.shading) put.shade = STYLE[s.shading]; if (s.left_out_of_view) put.hide = [...new Set(kinds(s.left_out_of_view))]; if (s.layout) put.layout = s.layout as Layout; if (s.field_of_view) put.look = { ...p.look, fov: s.field_of_view };
      const see = Object.fromEntries((['effects', 'sky', 'fog'] as const).filter((k) => s[k] !== undefined).map((k) => [k, s[k]])); if (s.moving_textures !== undefined) see.motion = s.moving_textures; for (const [k, to] of [['gel', 'gel'], ['launch_paths', 'launch'], ['prop_animations', 'props']] as const) if (s[k] !== undefined) see[to] = s[k]; if (Object.keys(see).length) put.previews = { ...p.previews, ...see };
      for (const k of Object.keys(put) as (keyof Prefs)[]) ed.set(k, put[k] as never); if (mat) ed.useMaterial(mat);
      return { done: 'Changed. These settings stay for every map, so put them back if they were only for your own work.', settings: settingsOf(ed) };
    }
    return { settings: settingsOf(ed), game: ed.game?.name ?? 'None chosen', installed_games: (await window.api.games()).map((g) => ({ name: g.name, id: g.id })), recent_maps: ((ed.settings.recent ?? []) as string[]).slice(0, 12) };
  },
  async advise(c, a) {
    const ed = c.ed, d = c.d; if (!ed.game) throw new Say(NO_GAME); if (!d.objects.size) throw new Say('The map is empty.');
    if (a.what === 'limits') { const l = limitsOf(d.objects.values(), (f) => ed.lib.instance(ed.path, f), (ed as unknown as { strata: boolean }).strata).sort((x, y) => y.used / y.max - x.used / x.max); return { limits: l.map((x) => ({ name: x.name, used: x.used, most: x.max, ...(x.used > x.max ? { over: true } : {}) })), note: 'Counted without compiling. compile reports what the compiled map uses.' }; }
    const r = await window.api.mcpAdvise(ed.path, d.text(), a.what).catch((e: Error) => { throw new Say('That could not be worked out: ' + e.message.replace(/^Error invoking.*?Error: /, '')); });
    if (d !== c.d) throw new Say('The user switched to another map just now. Try again.');
    const byId = new Map<string, Obj>([...d.objects.values()].map((o) => [`${o.kind} ${o.id}`, o])), note = 'Nothing in the map was changed.', most = a.limit ?? 60;
    if (!r.text) return { result: r.message || (a.what === 'func_detail' ? 'No brush needs to become func_detail.' : 'No cubemap is missing.'), ...(/leaks/.test(r.message) ? { next: 'This only works in a map without leaks. Use find_leaks, close them and ask again.' } : {}), note };
    const l = readVMF(r.text).objects, ents = new Map(l.filter((o): o is Entity => o.kind === 'entity').map((e) => [e.uid, e]));
    if (a.what === 'cubemaps') { const old = new Set([...d.entities()].filter((e) => classOf(e) === 'env_cubemap').map((e) => e.id)), at = [...ents.values()].filter((e) => classOf(e) === 'env_cubemap' && !old.has(e.id)).map((e) => round((keyOf(e, 'origin') ?? '0 0 0').split(/\s+/).map(Number) as Vec3)); return { cubemaps_missing_at: at.slice(0, most), ...(at.length > most ? { not_shown: at.length - most } : {}), help: 'Place an env_cubemap at each of these points with create.', note }; }
    const got = l.filter((o): o is Solid => { const p = o.kind === 'solid' && ents.get(o.parent), was = byId.get(`solid ${o.id}`); return !!p && classOf(p) === 'func_detail' && was?.kind === 'solid' && was.parent === WORLD; });
    return { better_as_func_detail: got.slice(0, most).map((o) => ({ id: o.id, size: round(boxSize(geoOf(o).box)) })), ...(got.length > most ? { not_shown: got.length - most } : {}), help: 'These cut up visibility without closing anything off. The compile moves them in its own copy, unless optimize is off.', note };
  },
};
/** For map_info. */
export function viewFacts(c: Claude) {
  const ed = c.ed, p = ed.prefs, l = ed.limits ?? [], kept = Object.keys(marksOf(ed));
  return { ...compileFacts(c), limits: Object.fromEntries(l.map((x) => [x.name, `${x.used} of ${x.max}`])), ...hiddenFacts(c), ...(ed.cameras().length > 1 ? { cameras: ed.cameras().map((k, i) => ({ camera: i + 1, at: round(k.eye), ...(i === ed.cam ? { in_use: true } : {}) })) } : {}), ...(kept.length ? { kept_views: kept.map(Number) } : {}), snap_to_grid: p.snap };
}
