import { exportProject, openAny } from './project';
import { subdivide, sew } from '../core/terrain';
import { relink, track } from '../core/carve';
import { type Editor, type HideKind, type Layout, PREVIEWS, SHADES, type Sheet } from '../view/editor';
import { copyText, newEntity, pasteInto, transformObj } from '../core/doc';
import { riders } from '../core/overlay';
import { about, anglesToMat, applyPoint, type Box, boxCenter, boxSize, compose, cross, norm, rotation, scaling, sub, tilted, translation, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD, withKey } from '../core/model';
import { type Carved, carveAll } from '../core/carve';
import { childrenOf } from '../core/family';
import { geoOf, hollow, merge } from '../core/solid';
import { blankMeta, type MapData, readVMF, writeVMF } from '../core/vmf';
import { collapse, place } from '../core/collapse';
import { aimable } from './aim';
import { applyTransform, brushKeys, changeClass } from '../view/tools';
import { isBrushClass } from '../core/fgd';
import { VIEW_NAMES } from '../view/viewport';
import { fromProps, isProp } from '../view/props';
import { nodrawOutside } from '../view/voidfaces';
import { cutHole, evenBox } from '../core/craft';
import { boxesMeet, boxMeets, inBox, meet, wired, within } from '../core/pick';
import { parseVec } from '../core/math';

export type DialogId = 'makefile' | 'newmaterial' | 'newmodel' | 'effects' | 'prop' | 'reference' | 'bevel' | 'tiles' | 'mirror' | 'vary' | 'toolbar' | 'hotspots' | 'saveprefab' | 'aim' | 'transform' | 'open' | 'materials' | 'models' | 'compile' | 'publish' | 'games' | 'palette' | 'duplicate' | 'hollow' | 'replace' | 'keys' | 'goto' | 'recover' | 'unsaved' | 'limits' | 'versions' | 'sounds' | 'project' | 'newfile' | 'look';
export interface DialogState { id: DialogId; arg?: unknown }
export interface Cmd { id: string; name: string; /** Other words people search for. */ find?: string; keys?: string; /** Other keys that do the same. */ also?: string[]; /** Works by key and search, but stays out of the menu because a control on screen does it. */ quiet?: boolean; run(): void; off?: boolean; on?: boolean; danger?: boolean; /** What it does, for names that do not say it all. */ tip?: string }
export interface Ui { open(d: DialogState): void; /** Asks about every map that is not saved, then goes on. */ guard(then: () => void): void; /** Closes a map, asking first when it is not saved. */ close(s: Sheet): void }

export const HIDES: [HideKind, string][] = [['tools', 'Tool textures'], ['triggers', 'Triggers'], ['brushEnts', 'Other brush entities'], ['props', 'Props'], ['points', 'Other point entities'], ['world', 'World brushes']];

export async function paste(ed: Editor, inPlace: boolean) {
  const text = await window.api.paste();
  if (!/\b(solid|entity)\b/.test(text)) { ed.say('There is nothing from a map on the clipboard.', true); return; }
  let data; try { data = readVMF(text); } catch { ed.say('The clipboard does not hold map objects.', true); return; }
  if (!data.objects.length) return;
  const lock = { lock: true, scaleLock: true };
  let uids: number[] = [];
  const h = ed.hover;
  ed.doc.edit('Paste', (t) => { uids = pasteInto(t, data); t.sel = new Set(uids); });
  if (!inPlace && h) {
    const b = ed.bounds(ed.doc.selection), c = boxCenter(b);
    let at: Vec3 = c;
    if (h.vp.flat) at = h.vp.unproject(h.x, h.y, c); else { const sel = new Set(ed.doc.leaves()), hit = ed.pickAll(h).find((x) => !sel.has(x.uid)); if (hit) at = [hit.point[0], hit.point[1], hit.point[2] + (c[2] - b.min[2])]; }
    const d = sub(at, c).map((x, i) => ed.snapTo(b.min[i] + x) - b.min[i]) as Vec3;
    // Fold the move into the paste so one undo takes back both.
    ed.doc.undo();
    ed.doc.edit('Paste', (t) => { t.sel = new Set(pasteInto(t, data, (o) => transformObj(o, translation(d), lock))); });
  }
  ed.setTool('select');
}
/** Everything of the same class and model, or brushes that share the first one's main texture. */
export function selectSame(ed: Editor) {
  const d = ed.doc, look = (o: Obj): string => { if (o.kind === 'entity') return classOf(o).toLowerCase() + '|' + (keyOf(o, 'model') ?? '').toLowerCase().replace(/^\*.*/, ''); const n = new Map<string, number>(); for (const s of o.sides) { const k = s.material.toLowerCase(); n.set(k, (n.get(k) ?? 0) + (/^tools[\\/]toolsnodraw/.test(k) ? 0 : 1)); } return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''; };
  const want = new Set([...d.selection].flatMap((u) => { const o = d.objects.get(u); return o ? [o.kind + look(o)] : []; })), all = [...d.objects.values()].filter((o) => ed.isVisible(o.uid) && !ed.isLocked(o.uid) && (o.kind === 'entity' || o.parent === WORLD) && want.has(o.kind + look(o))).map((o) => o.uid);
  d.select(all); ed.say(`${all.length} selected.`);
}
/** Writes what the 3D view shows into a picture file. */
async function savePicture(ed: Editor) {
  try {
    const { newView, shoot } = await import('../mcp/shot'), e = ed.shown.find((x) => !x.flat) ?? ed.eyes, v = newView('3d'), style = ed.shadeOf(e); v.eye = [...e.eye]; v.yaw = e.yaw; v.pitch = e.pitch;
    const file = await window.api.savePicture((ed.path ?? 'Untitled').replace(/^.*[\\/]|\.vm[fx]$/gi, '') + '.jpg', await shoot(ed, v, style === 'game' || style === 'lit', false, 3840, { style })); if (file) ed.say('Saved the picture.', false, { name: 'Show in folder', run: () => void window.api.reveal(file) });
  } catch (x) { ed.say((x as Error).message, true); }
}
/** What can be selected: whole entities, and brushes of the world. */
const free = (ed: Editor) => [...ed.doc.objects.values()].filter((o) => ed.isVisible(o.uid) && !ed.isLocked(o.uid) && (o.kind === 'entity' || o.parent === WORLD));
const whole = (ed: Editor, l: Iterable<number>) => new Set([...l].flatMap((u) => (ed.prefs.groups ? ed.doc.whole(u) : [u])));
function pickOthers(ed: Editor, how: 'rest' | 'touch' | 'in' | 'wired') {
  const d = ed.doc, was = new Set(d.selection), mine = new Set([...was].flatMap((u) => { const o = d.objects.get(u); return o?.kind === 'solid' && o.parent !== WORLD ? [u, o.parent] : [u]; })), l = free(ed).filter((o) => !mine.has(o.uid));
  const parts = (u: number) => { const o = d.objects.get(u); return !o ? [] : o.kind === 'solid' ? [o] : d.childrenOf(u); }, box = (u: number) => ed.bounds([u]);
  if (how === 'rest') { d.select(l.map((o) => o.uid)); return; }
  if (how === 'wired') { const n = wired(d, d.selectedEntities().map((e) => e.uid)), more = [...n].filter((u) => !mine.has(u) && !ed.isLocked(u) && ed.isVisible(u)); if (!more.length) ed.say('Nothing is connected to the selection.', true); else { d.select([...was, ...more]); ed.say(`${more.length} connected ${more.length === 1 ? 'thing' : 'things'} added.`); } return; }
  const solids = [...mine].flatMap(parts), points = [...mine].filter((u) => !parts(u).length).map(box);
  const hit = l.filter((o) => { const p = parts(o.uid); if (how === 'touch') return p.length ? p.some((x) => solids.some((s) => meet(x, s)) || points.some((b) => boxMeets(x, b))) : solids.some((s) => boxMeets(s, box(o.uid))) || points.some((b) => boxesMeet(b, box(o.uid)));
    const all = solids.length ? null : ed.bounds(was); return p.length ? p.every((x) => (all ? inBox(ed.bounds([x.uid]), all) : solids.some((s) => within(x, s)))) : all ? inBox(box(o.uid), all) : solids.some((s) => { const b = box(o.uid), c = boxCenter(b); return boxMeets(s, { min: c, max: c }, 0.1) && inBox(b, ed.bounds([s.uid])); }); });
  if (!hit.length) { ed.say(how === 'touch' ? 'Nothing touches the selection.' : 'Nothing is inside the selection.', true); return; } const n = whole(ed, hit.map((o) => o.uid)); d.select(how === 'touch' ? [...was, ...n] : [...n].filter((u) => !was.has(u))); ed.say(`${n.size} ${how === 'touch' ? 'added' : 'selected'}.`);
}
/** Opens the walls that the selection stands in, in its own size. */
function holeFor(ed: Editor) {
  const d = ed.doc, mine = d.leaves(), hole = evenBox(ed.bounds(d.selection), Math.min(8, Math.max(1, ed.prefs.grid))), walls = [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid' && !mine.has(o.uid) && ed.isVisible(o.uid) && !ed.isLocked(o.uid) && (o.parent === WORLD || classOf(d.objects.get(o.parent) as Entity).toLowerCase() === 'func_detail')); let n = { cut: 0, whole: 0 };
  d.edit('Cut a hole', (t) => { n = cutHole(t, walls, hole); }); ed.say(n.cut ? `Cut an opening in ${n.cut === 1 ? '1 brush' : n.cut + ' brushes'}.` : n.whole ? 'The walls here would fall into pieces that are too thin, so they stay whole.' : 'The selection does not stand in a wall.', !n.cut);
}
/** The last copied entity's settings, without what makes it that one entity. */
let kept: Entity | null = null; export const OWN = /^(classname|targetname|origin|angles|id|hammerid|parentname|attachparent|sides|basisorigin|basisu|basisv|basisnormal|uv[0-3])$/i;
export function copyProps(ed: Editor) { kept = ed.doc.selectedEntities()[0] ?? null; if (kept) ed.say('Properties copied.'); ed.notify(); }
export function pasteProps(ed: Editor) {
  const from = kept, l = ed.doc.selectedEntities(); if (!from) return;
  // Between different classes, only what both have.
  ed.doc.edit('Paste properties', (t) => { for (const e of l) { const own = ed.lib.cls(classOf(e)), same = classOf(e).toLowerCase() === classOf(from).toLowerCase(), has = new Set(own?.props.map((p) => p.name.toLowerCase())); let n = e; for (const [k, v] of from.keys) if (!OWN.test(k) && (same ? !(e.keys.some(([x, y]) => x === 'model' && /^\*/.test(y)) && k === 'model') : has.has(k.toLowerCase()))) n = withKey(n, k, v); t.set(n); } });
}
export function remove(ed: Editor) {
  const u = ed.doc.leaves();
  if (!u.size) return;
  ed.doc.edit(u.size === 1 ? 'Delete' : `Delete ${ed.doc.selection.size} objects`, (t) => {
    const parents = new Set<number>();
    for (const x of u) { const o = ed.doc.objects.get(x); if (o?.kind === 'solid' && o.parent !== WORLD) parents.add(o.parent); t.remove(x); }
    // An entity whose last brush went away goes with it.
    for (const p of parents) if (ed.doc.childrenOf(p).every((s) => u.has(s.uid))) t.remove(p);
  });
}
export function tieToEntity(ed: Editor, cls = ed.prefs.brushClass) {
  const s = ed.doc.selectedSolids();
  if (!s.length) { ed.say('Select some brushes first.', true); return; }
  if (!isBrushClass(ed.lib.cls(cls))) { ed.say(`${cls} cannot be made from brushes.`, true); return; }
  ed.doc.edit('Turn into ' + cls, (t) => {
    const old = new Set(s.map((x) => x.parent).filter((p) => p !== WORLD)), base = ed.doc.objects.get([...old][0]), mid = boxCenter(ed.bounds(s.map((x) => x.uid)));
    // Brushes that already make up an entity keep its name, properties and outputs.
    const whole = base?.kind === 'entity' && ed.doc.childrenOf(base.uid).every((x) => s.some((y) => y.uid === x.uid)), was = whole ? changeClass(ed, base, cls) : null, e = was ?? t.add(newEntity(brushKeys(ed, cls, mid)));
    if (was) { const at = brushKeys(ed, cls, mid).find(([k]) => k === 'origin'); t.set(at && keyOf(was, 'origin') === undefined ? withKey(was, 'origin', at[1]) : was); old.delete(was.uid); }
    for (const x of s) t.set({ ...x, parent: e.uid });
    for (const p of old) if (ed.doc.childrenOf(p).every((x) => s.includes(ed.doc.objects.get(x.uid) as Solid))) t.remove(p);
    t.sel = new Set([e.uid]);
  });
  ed.set('brushClass', cls);
}
export function toWorld(ed: Editor) {
  const es = ed.doc.selectedEntities().filter((e) => ed.doc.kids.has(e.uid));
  if (!es.length) return;
  ed.doc.edit('Move to world', (t) => { const sel = new Set<number>(); for (const e of es) { for (const s of ed.doc.childrenOf(e.uid)) { t.set({ ...s, parent: WORLD }); sel.add(s.uid); } t.remove(e.uid); } t.sel = sel; });
}
function doCarve(ed: Editor) {
  const cut = ed.doc.selectedSolids(), ids = new Set(cut.map((s) => s.uid));
  if (!cut.length) return;
  const targets: Solid[] = []; let n: Carved | undefined;
  for (const o of ed.doc.objects.values()) if (o.kind === 'solid' && !ids.has(o.uid) && !ed.locked.has(o.uid) && !ed.locked.has(o.parent) && ed.isVisible(o.uid)) targets.push(o);
  ed.doc.edit('Carve', (t) => { n = carveAll(t, targets, cut); });
  const { brushes, gone, pieces, no, terrain } = n!, l: string[] = [];
  if (brushes) l.push(`Carved ${brushes === 1 ? '1 brush' : brushes + ' brushes'} into ${pieces === 1 ? '1 piece' : pieces + ' pieces'}.`);
  if (gone) l.push(`Removed ${gone === 1 ? '1 brush' : gone + ' brushes'} inside the selection.`);
  if (terrain) l.push(`${terrain === 1 ? '1 brush was' : terrain + ' brushes were'} left whole to keep the terrain on ${terrain === 1 ? 'it' : 'them'}.`);
  if (no) l.push(`${no === 1 ? '1 brush was' : no + ' brushes were'} left whole, since the pieces would be too thin.`);
  ed.say(l.join(' ') || 'Nothing overlaps the selection.', !brushes && !gone || no + terrain > 0);
}
export function doHollow(ed: Editor, wall: number) {
  const out = ed.doc.selectedSolids().map((s) => [s, hollow(s, wall)] as const), ok = out.filter(([, r]) => r?.length);
  if (!ok.length) { ed.say('The walls are too thick for that brush.', true); return; }
  const land = ok.some(([s]) => s.sides.some((x) => x.disp));
  ed.doc.edit('Hollow', (t) => {
    const sel = new Set<number>(), ids = new Map<number, number[]>();
    for (const [s, r] of ok) { const g = ed.doc.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id: g, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; t.remove(s.uid); const rest = r!.map((x) => { const now = t.add({ ...x, ed: { ...x.ed, group: s.parent === WORLD ? g : x.ed.group } }); sel.add(now.uid); return { was: x, now }; }); track(ids, s, null, rest); if (s.parent !== WORLD) sel.add(s.parent); }
    relink(t, ids); t.sel = sel;
  });
  if (land) ed.say('The terrain on it was removed. Undo brings it back.', true);
}
function doMerge(ed: Editor) {
  const s = ed.doc.selectedSolids();
  if (s.length < 2) { ed.say('Select two or more brushes to merge.', true); return; }
  const r = merge(s);
  if (!r) { ed.say('Together those brushes do not make one simple shape, so they stay apart.', true); return; }
  ed.doc.edit('Merge', (t) => {
    s.slice(1).forEach((x) => t.remove(x.uid)); const one = t.fill(r); t.set(one); t.sel = new Set([r.uid]);
    // Every face that ended up on a face of the new brush hands its overlays over to it.
    const g = geoOf(one), ids = new Map<number, number[]>();
    for (const x of s) geoOf(x).planes.forEach((p, i) => { const k = g.planes.findIndex((q) => q.n[0] * p.n[0] + q.n[1] * p.n[1] + q.n[2] * p.n[2] > 0.9999 && Math.abs(q.d - p.d) < 0.1); ids.set(x.sides[i].id, k < 0 ? [] : [one.sides[k].id]); });
    relink(t, ids);
  });
  if (s.some((x) => x.sides.some((y) => y.disp))) ed.say('The terrain on those brushes was removed. Undo brings it back.', true);
}
export function group(ed: Editor) {
  const u = [...ed.doc.selection].filter((x) => { const o = ed.doc.objects.get(x); return o && (o.kind === 'entity' || o.parent === WORLD); });
  if (u.length < 2) { ed.say('Select two or more objects to group.', true); return; }
  ed.doc.edit('Group', (t) => { const id = ed.doc.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] }; const tops = new Set(u.map((x) => ed.doc.topGroup(x)).filter((g) => g !== undefined)); if (tops.size) t.meta = { ...t.meta, groups: t.meta.groups.map((g) => (tops.has(g.id) ? { ...g, ed: { ...g.ed, group: id } } : g)) }; for (const x of u) { const o = t.get(x)!; if (o.ed.group === undefined || !t.meta.groups.some((g) => g.id === o.ed.group)) t.set({ ...o, ed: { ...o.ed, group: id } }); } });
}
/** Takes off the outermost group, so the groups inside it stay together. */
export function ungroup(ed: Editor) { ed.doc.edit('Ungroup', (t) => { const tops = new Set([...ed.doc.selection].map((x) => ed.doc.topGroup(x))); for (const x of ed.doc.selection) { const o = t.get(x); if (o?.ed.group !== undefined && tops.has(o.ed.group)) t.set({ ...o, ed: { ...o.ed, group: undefined } }); } t.meta = { ...t.meta, groups: t.meta.groups.filter((g) => !tops.has(g.id) || [...ed.doc.objects.keys()].some((x) => t.get(x)?.ed.group === g.id)).map((g) => (tops.has(g.ed.group) && g.ed.group !== undefined ? { ...g, ed: { ...g.ed, group: undefined } } : g)) }; }); }
/** How a map names an instance file, or null when it is not under a folder the game looks in. */
export function instancePath(ed: Editor, to: string): string | null {
  const low = to.toLowerCase().replace(/\//g, '\\');
  for (const dir of [ed.path?.replace(/[\\/][^\\/]*$/, ''), ed.game?.mapDir]) if (dir && low.startsWith(dir.toLowerCase().replace(/\//g, '\\') + '\\')) return to.slice(dir.length + 1).replace(/\\/g, '/');
  return null;
}
/** Replaces instances with what is inside them. */
async function collapseInstances(ed: Editor) {
  const d = ed.doc, l = d.selectedEntities().filter((e) => classOf(e) === 'func_instance'), read = new Map<string, MapData | null>(), key = (f: string) => f.toLowerCase().replace(/\\/g, '/');
  for (const e of l) { const f = keyOf(e, 'file') ?? ''; if (!f || read.has(key(f))) continue; const r = await window.api.readInstance(ed.path, f).catch(() => null); read.set(key(f), r ? readVMF(r.text) : null); }
  if (ed.doc !== d || !l.length) return; const c = collapse(d, l.map((e) => e.uid), (f) => read.get(key(f)), ed.lib.fgd); if (typeof c === 'string') { ed.say(`The instance file ${c} was not found.`, true); return; }
  d.edit(l.length === 1 ? 'Collapse instance' : 'Collapse instances', (t) => { t.sel = new Set(place(t, c)); });
}
/** Puts back the brushes that props were made of. */
async function unprop(ed: Editor) {
  const l = ed.doc.selectedEntities().filter(isProp), got = await fromProps(l); if (!got) { ed.say('Only props that Mallet made from brushes can be turned back.', true); return; }
  ed.doc.edit('Turn prop into brushes', (t) => { t.sel = new Set(got.put(t)); }); const n = l.length - got.made; if (n) ed.say(`${n === 1 ? '1 prop was' : `${n} props were`} not made from brushes, and stayed.`);
}
async function makeInstance(ed: Editor) {
  if (!ed.path) { ed.say('Save the map first, so the instance can be found from it.', true); return; }
  const dir = ed.path.replace(/[\\/][^\\/]*$/, ''), to = await window.api.pickSave(dir + '\\instances\\untitled.vmf');
  if (!to) return;
  const c = boxCenter(ed.bounds(ed.doc.selection)).map((v) => ed.snapTo(v)) as Vec3, data = readVMF(copyText(ed.doc, ed.doc.selection)), lock = { lock: true, scaleLock: true };
  const text = writeVMF({ objects: data.objects.map((o) => transformObj(o, translation(sub([0, 0, 0], c)), lock)), meta: { ...blankMeta(), groups: data.meta.groups } });
  try { await window.api.saveMap(to, text); } catch (e) { ed.say((e as Error).message, true); return; }
  const file = instancePath(ed, to);
  if (!file) { ed.say('Saved, but instances must sit under the map folder for the map to use them.', true); return; }
  ed.lib.forgetInstances();
  ed.doc.edit('Make instance', (t) => { for (const u of ed.doc.leaves()) t.remove(u); t.sel = new Set([t.add(newEntity([['classname', 'func_instance'], ['file', file], ['fixup_style', '0'], ['angles', '0 0 0'], ['origin', vecStr(c)]])).uid]); });
}

/** Whole things in the selection: a group counts as one. */
function units(ed: Editor): number[][] { const l: number[][] = []; for (const u of ed.doc.selection) { if (l.some((x) => x.includes(u))) continue; l.push(ed.prefs.groups ? ed.doc.whole(u).filter((x) => ed.doc.selection.has(x) || ed.doc.whole(u).length === 1) : [u]); } return l.filter((x) => x.length); }
const moveUnits = (ed: Editor, name: string, by: (l: { uids: number[]; box: Box }[]) => Vec3[]) => changeUnits(ed, name, (l) => by(l).map(translation));
/** Moves or turns each whole thing in the selection on its own. */
export function changeUnits(ed: Editor, name: string, by: (l: { uids: number[]; box: Box; /** Where a lone entity stands. */ origin?: Vec3 }[]) => ReturnType<typeof translation>[]) {
  const d = ed.doc, l = units(ed).map((uids) => { const o = uids.length === 1 ? d.objects.get(uids[0]) : undefined, at = o?.kind === 'entity' && !d.kids.has(o.uid) ? keyOf(o, 'origin') : undefined; return { uids, box: ed.bounds(uids), origin: at === undefined ? undefined : parseVec(at) }; }), m = by(l), still = translation([0, 0, 0]); if (!m.some((v) => v.some((x, i) => Math.abs(x - still[i]) > 1e-4))) return;
  d.edit(name, (t) => l.forEach((u, i) => { const all = new Set(u.uids.flatMap((x) => [x, ...(d.kids.get(x) ?? [])])); if (ed.prefs.children) for (const x of childrenOf(d, u.uids, (x) => ed.isLocked(x) || d.selection.has(x))) all.add(x); for (const e of riders(d, all)) all.add(e.uid); for (const x of all) { const o = d.objects.get(x); if (o) t.set(transformObj(o, m[i], { lock: ed.prefs.lock, scaleLock: true })); } }));
}
export function lineUp(ed: Editor, axis: number, where: 'min' | 'mid' | 'max' | 'space') {
  moveUnits(ed, where === 'space' ? 'Space out' : 'Line up', (l) => {
    const E3 = (x: number): Vec3 => [0, 0, 0].map((_, i) => (i === axis ? x : 0)) as Vec3, mid = (b: Box) => (b.min[axis] + b.max[axis]) / 2;
    if (where === 'space') { const s = l.map((x, i) => ({ i, b: x.box })).sort((a, b) => mid(a.b) - mid(b.b)), total = s.reduce((a, x) => a + x.b.max[axis] - x.b.min[axis], 0), gap = (Math.max(...s.map((x) => x.b.max[axis])) - s[0].b.min[axis] - total) / Math.max(1, s.length - 1), out: Vec3[] = l.map(() => [0, 0, 0]); let at = s[0].b.min[axis]; for (const x of s) { out[x.i] = E3(at - x.b.min[axis]); at += x.b.max[axis] - x.b.min[axis] + gap; } return out; }
    const lo = Math.min(...l.map((x) => x.box.min[axis])), hi = Math.max(...l.map((x) => x.box.max[axis])); return l.map((x) => E3(where === 'min' ? lo - x.box.min[axis] : where === 'max' ? hi - x.box.max[axis] : (lo + hi) / 2 - mid(x.box)));
  });
}
/** Lowers each selected thing until it rests on what is under it, or raises it to what is above. */
export function drop(ed: Editor, up = false) {
  let miss = 0;
  moveUnits(ed, up ? 'Raise to ceiling' : 'Drop to floor', (l) => l.map(({ uids, box }) => {
    const mine = new Set(uids.flatMap((x) => [x, ...(ed.doc.kids.get(x) ?? [])])), c = boxCenter(box), s = boxSize(box); let best = Infinity;
    for (const [x, y] of [[0, 0], [-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) { const h = ed.rayDown([c[0] + s[0] * x, c[1] + s[1] * y, up ? box.max[2] - 1 : box.min[2] + 1], mine, up); if (h !== null) best = Math.min(best, h - 1); }
    // Sunk a little into the floor or ceiling, it comes back out.
    if (best === Infinity) { const k = Math.min(16, s[2] / 2), h = ed.rayDown([c[0], c[1], up ? box.max[2] - k : box.min[2] + k], mine, up); if (h !== null && h < k) best = h - k; }
    if (best === Infinity) { miss++; return [0, 0, 0]; }
    // An entity rests on its lowest point; with no model, on its box.
    return [0, 0, (up ? 1 : -1) * Math.round(best * 100) / 100];
  }));
  if (miss) ed.say(miss === 1 ? ed.doc.selection.size === 1 ? `There is nothing ${up ? 'above' : 'under'} it.` : `There is nothing ${up ? 'above' : 'under'} one of them.` : `There is nothing ${up ? 'above' : 'under'} ${miss} of them.`, true);
}

/** Drops each selected thing and leans it with the ground it lands on, keeping the way it faces. */
export function lay(ed: Editor) {
  let miss = 0; const still = translation([0, 0, 0]);
  changeUnits(ed, 'Drop and tilt to ground', (l) => l.map(({ uids, box, origin }) => {
    const mine = new Set(uids.flatMap((x) => [x, ...(ed.doc.kids.get(x) ?? [])])), c = boxCenter(box), s = boxSize(box), k = Math.min(16, s[0] * 0.35, s[1] * 0.35), under = (x: number, y: number, out?: { n: Vec3 }): Vec3 | null => { const z = box.min[2] + Math.min(16, s[2] / 2), t = ed.rayDown([x, y, z], mine, false, out); return t === null ? null : [x, y, z - t]; };
    const hit = { n: [0, 0, 1] as Vec3 }, at = under(c[0], c[1], hit); if (!at) { miss++; return still; }
    // Over uneven ground, the slope between points around it counts for more than the one spot under its middle.
    const p = [under(c[0] - k, c[1]), under(c[0] + k, c[1]), under(c[0], c[1] - k), under(c[0], c[1] + k)]; let n = hit.n;
    if (p.every((q) => q && Math.abs(q[2] - at[2]) < k * 2)) n = norm(cross(sub(p[1]!, p[0]!), sub(p[3]!, p[2]!)));
    const o = ed.doc.objects.get(uids[0]), e = o?.kind === 'entity' && origin ? o : null, v = e && ed.scene.visual(e), turns = !e || !!v?.model || keyOf(e, 'angles') !== undefined || !!ed.lib.cls(classOf(e))?.props.some((q) => q.name.toLowerCase() === 'angles');
    const foot: Vec3 = v?.model ? applyPoint(v.mat, [0, 0, v.box.min[2]]) : [c[0], c[1], box.min[2]], u = e ? anglesToMat(parseVec(keyOf(e, 'angles'))) : translation([0, 0, 0]), b = tilted([u[2], u[6], u[10]]), upright: ReturnType<typeof translation> = [b[0], b[4], b[8], 0, b[1], b[5], b[9], 0, b[2], b[6], b[10], 0];
    const ground = under(foot[0], foot[1]) ?? at; return compose(translation(sub(ground, foot)), turns ? about(compose(tilted(n), upright), foot) : still);
  }));
  if (miss) ed.say(miss === 1 ? (ed.doc.selection.size === 1 ? 'There is nothing under it.' : 'There is nothing under one of them.') : `There is nothing under ${miss} of them.`, true);
}

export function commands(ed: Editor, ui: Ui) {
  const d = ed.doc, has = d.selection.size > 0, solids = has && d.selectedSolids().length > 0, mid = () => ed.tools.select.h.center ?? boxCenter(ed.bounds(d.selection)).map((v) => Math.round(v * 2) / 2) as Vec3;
  const act = (name: string, m: ReturnType<typeof translation>) => () => applyTransform(ed, about(m, mid()), name);
  const axis = () => (ed.active.flat ? ed.active.axes[2] : 2);
  const c = (id: string, name: string, run: () => void, o: Partial<Cmd> = {}): Cmd => ({ id, name, run, ...o });
  const layout = (l: Layout, name: string) => c('layout-' + l, name, () => ed.set('layout', l), { on: ed.prefs.layout === l, quiet: true });
  const tk = toolKeys(ed);
  const all: Record<string, (Cmd | null)[]> = {
    File: [
      c('new', ed.project.info ? 'New map…' : 'New map', () => { if (ed.project.info) ui.open({ id: 'newfile', arg: 'Map' }); else void ed.newMap(); }, { keys: 'Ctrl+N' }),
      c('newproject', 'New project…', () => ui.open({ id: 'project', arg: 'new' }), { off: !ed.game, find: 'create make folder scripts' }),
      c('open', 'Open…', () => void window.api.pickOpen().then((p) => { if (p) void openAny(ed, p, ui); }), { keys: 'Ctrl+O', find: 'bsp decompile compiled map' }),
      null,
      c('save', 'Save', () => { if (ed.project.at === null || ed.prefsTab.front) void ed.save(); else void ed.project.flush().then(() => ed.say('Saved.')); }, { keys: 'Ctrl+S' }),
      c('saveas', 'Save as…', () => void ed.save(true), { keys: 'Ctrl+Shift+S' }),
      c('versions', 'Older versions…', () => ui.open({ id: 'versions' }), { off: !ed.path, find: 'backup history restore previous' }),
      null,
      c('toproject', 'Turn map into project…', () => ui.open({ id: 'project' }), { off: !ed.game || !!ed.project.info }),
      c('zip', 'Export project…', () => void exportProject(ed), { off: !ed.project.info, find: 'zip share mallet send' }),
      c('import', 'Import project…', () => void openAny(ed), { off: !ed.game, find: 'mallet zip open' }),
      c('reveal', 'Show in folder', () => void window.api.reveal(ed.path!), { off: !ed.path }),
      null,
      c('settings', 'Settings', () => ed.showSettings(), { keys: 'Ctrl+,' }),
      c('claude', 'AI apps', () => ed.showSettings('ai'), { quiet: true, find: 'mcp claude chatgpt cursor connect settings' }),
      c('closetab', 'Close tab', () => { const at = ed.project.at; if (ed.prefsTab.front) ed.closeSettings(); else if (at !== null) ed.project.closeTab(at); else ui.close(ed.sheet); }, { keys: 'Ctrl+F4' }),
      c('exit', 'Exit', () => ui.guard(() => window.api.closeNow())),
    ],
    Edit: [
      c('undo', d.lastStep ? `Undo ${low(d.lastStep.name)}` : 'Undo', () => d.undo(), { keys: 'Ctrl+Z', also: ['Alt+Backspace'], off: !d.lastStep }),
      c('redo', d.redoSteps.length ? `Redo ${low(d.redoSteps[d.redoSteps.length - 1].name)}` : 'Redo', () => d.redo(), { keys: 'Ctrl+Y', off: !d.redoSteps.length }),
      null,
      c('cut', 'Cut', () => { void window.api.copy(copyText(d, d.selection)); remove(ed); }, { keys: 'Ctrl+X', also: ['Shift+Delete'], off: !has }),
      c('copy', 'Copy', () => { void window.api.copy(copyText(d, d.selection)); ed.say('Copied.'); }, { keys: 'Ctrl+C', also: ['Ctrl+Insert'], off: !has }),
      c('paste', 'Paste at pointer', () => void paste(ed, false), { keys: 'Ctrl+V', also: ['Shift+Insert'] }),
      c('pastein', 'Paste in place', () => void paste(ed, true), { keys: 'Ctrl+Alt+V' }),
      c('twin', 'Duplicate', () => duplicate(ed), { keys: 'Ctrl+D', off: !has }),
      c('dup', 'Repeat copies…', () => ui.open({ id: 'duplicate' }), { keys: 'Ctrl+Shift+V', off: !has, tip: 'Makes several copies in a row, each moved and turned by the same step.' }),
      c('delete', 'Delete', () => remove(ed), { keys: 'Delete', off: !has, danger: true }),
      null,
      c('copyprops', 'Copy properties', () => copyProps(ed), { keys: 'Ctrl+Alt+C', off: d.selectedEntities().length !== 1 }),
      c('pasteprops', 'Paste properties', () => pasteProps(ed), { keys: 'Ctrl+Alt+B', off: !kept || !d.selectedEntities().length }),
      c('props', 'Properties', () => { const on = !ed.propsShown; ed.showProps(on); window.api.showPane('props', on, true); }, { keys: 'Alt+Enter', on: ed.propsShown }),
      null,
      c('group', 'Group', () => group(ed), { keys: 'Ctrl+G', off: d.selection.size < 2 }),
      c('ungroup', 'Ungroup', () => ungroup(ed), { keys: 'Ctrl+U', off: ![...d.selection].some((x) => d.objects.get(x)?.ed.group !== undefined) }),
    ],
    Select: [
      c('all', 'Select all', () => d.select([...d.objects.values()].filter((o) => ed.isVisible(o.uid) && !ed.isLocked(o.uid) && (o.kind === 'entity' || o.parent === WORLD)).map((o) => o.uid)), { keys: 'Ctrl+A', find: 'select' }),
      c('rest', 'Select everything else', () => pickOthers(ed, 'rest'), { off: !has, find: 'select invert opposite selection' }),
      c('before', 'Previous selection', () => ed.lastSelection(), { keys: 'Alt+Q', off: !ed.hadSelection, find: 'select previous last selection back' }),
      c('none', 'Clear selection', () => d.select([]), { keys: 'Shift+Q', off: !has, find: 'deselect clear selection' }),
      null,
      c('same', 'Select same kind', () => selectSame(ed), { keys: 'Shift+N', off: !has, find: 'select', tip: 'Selects everything with the same class and model, or the same texture for brushes.' }),
      c('touching', 'Select touching', () => pickOthers(ed, 'touch'), { off: !has, find: 'select overlapping next to neighbors' }),
      c('inside', 'Select inside', () => pickOthers(ed, 'in'), { off: !has, find: 'select contained within' }),
      c('wired', 'Select connected', () => pickOthers(ed, 'wired'), { off: !d.selectedEntities().length, find: 'select linked outputs targets logic', tip: 'Selects the entities that send outputs to the selection or get them from it.' }),
      null,
      c('ignore', 'Select whole groups', () => ed.set('groups', !ed.prefs.groups), { keys: 'Ctrl+W', on: ed.prefs.groups, find: 'select groups', tip: 'When on, clicking one part of a group selects all of it.' }),
      null,
      c('hide', 'Hide selection', () => ed.hide(d.leaves()), { keys: 'H', off: !has }),
      c('hideo', 'Hide everything else', () => { const s = new Set(d.leaves()); for (const e of d.selectedEntities()) s.add(e.uid); ed.hide([...d.objects.keys()].filter((u) => !s.has(u))); }, { keys: 'Ctrl+H', off: !has }),
      c('show', 'Show all hidden', () => ed.showAll(), { keys: 'U', off: !ed.hidden.size && !ed.buried().length }),
      c('lockit', 'Lock selection', () => { for (const u of d.selection) ed.locked.add(u); ed.say(`Locked ${d.selection.size}. Clicks now pass through.`); d.select([]); }, { keys: 'K', off: !has }),
      c('unlock', 'Unlock all', () => { ed.locked.clear(); ed.notify(); }, { keys: 'Alt+K', off: !ed.locked.size }),
    ],
    Shape: [
      c('hollow', 'Hollow…', () => ui.open({ id: 'hollow' }), { off: !solids, tip: 'Turns a solid brush into a room with walls.' }),
      c('carve', 'Carve', () => doCarve(ed), { keys: 'Ctrl+Shift+C', off: !solids, tip: 'Cuts the shape of the selected brushes out of every brush they touch.' }),
      c('hole', 'Cut hole to fit', () => holeFor(ed), { off: !has, find: 'door opening window wall doorway frame', tip: 'Opens the wall behind the selected door, window or frame.' }),
      c('merge', 'Merge', () => doMerge(ed), { keys: 'Ctrl+J', off: d.selection.size < 2 || !solids, tip: 'Joins the selected brushes into one where the result stays a simple solid shape.' }),
      c('bevel', 'Bevel…', () => ui.open({ id: 'bevel' }), { off: !solids, find: 'chamfer round edges corner' }),
      c('tiles', 'Split into tiles…', () => ui.open({ id: 'tiles' }), { off: !solids, find: 'grid panels cut slice pieces', tip: 'Cuts brushes into even pieces.' }),
      c('apply', 'Apply current texture', () => applyCurrent(ed), { keys: 'Shift+T', off: !solids && !ed.tools.face.faces.length }),
      null,
      c('round', 'Smooth into terrain curve', () => { const l = d.selectedSolids().filter((o) => o.sides.some((s) => s.disp)), r = subdivide(l); d.edit('Smooth into terrain curve', (t) => r.forEach((s) => t.set(s))); }, { off: !solids || !d.selectedSolids().some((o) => o.sides.some((s) => s.disp)), find: 'subdivide terrain round displacement', tip: 'Rounds sharp corners between pieces of terrain.' }),
      c('sew', 'Sew terrain', () => { const l = [...(solids ? d.selectedSolids() : d.objects.values())].filter((o): o is Solid => o.kind === 'solid' && o.sides.some((s) => s.disp)), r = sew(l); if (r.length) d.edit('Sew terrain', (t) => r.forEach((s) => t.set(s))); ed.say(r.length ? 'Terrain edges joined.' : 'No open edges found.'); }, { tip: 'Closes the gaps between pieces of terrain that sit side by side.' }),
      null,
      c('tie', 'Turn into entity', () => tieToEntity(ed), { keys: 'Ctrl+T', off: !solids, tip: 'Makes one entity out of the selected brushes, such as a door or a trigger.' }),
      c('world', 'Move to world', () => toWorld(ed), { keys: 'Ctrl+Shift+W', off: !d.selectedEntities().some((e) => d.kids.has(e.uid)), tip: 'Turns the brushes of an entity back into plain walls and floors.' }),
      c('attach', 'Attach to…', () => ed.ties.start(d.selectedEntities()), { off: !d.selectedEntities().length, tip: 'Makes the selection follow another entity when it moves.' }),
      c('detach', 'Detach', () => ed.ties.set(d.selectedEntities().map((e) => e.uid), null), { off: !d.selectedEntities().some((e) => keyOf(e, 'parentname')) }),
      null,
      c('prop', 'Turn into prop…', () => ui.open({ id: 'prop' }), { off: !solids, find: 'propper model mdl static brush convert', tip: 'Makes a model out of the selected brushes. The game draws models faster.' }),
      c('unprop', 'Turn prop into brushes', () => void unprop(ed), { off: !d.selectedEntities().some(isProp), find: 'propper model brushes back', tip: 'Makes brushes again out of a model that was made from brushes.' }),
      c('saveprefab', 'Save as prefab…', () => ui.open({ id: 'saveprefab' }), { off: !has, tip: 'Keeps the selection in the Prefabs list, to place again in any map.' }),
      c('instance', 'Make instance…', () => void makeInstance(ed), { off: !has, tip: 'Moves the selection into a map file of its own, which can be placed many times. Changing that file changes every copy.' }),
      c('collapse', 'Collapse instance', () => void collapseInstances(ed), { off: !d.selectedEntities().some((e) => classOf(e) === 'func_instance'), find: 'explode expand unpack', tip: 'Puts what is inside the instance into this map, so you can edit it here.' }),
    ],
    Arrange: [
      c('transform', 'Transform…', () => ui.open({ id: 'transform' }), { keys: 'Ctrl+M', off: !has }),
      c('aim', 'Point at…', () => ui.open({ id: 'aim', arg: aimable(ed) }), { off: !has || !aimable(ed), find: 'aim face direction angles arrow rotate', tip: 'Turns the selection so its front faces a spot you choose.' }),
      c('mirror', 'Mirror…', () => ui.open({ id: 'mirror' }), { off: !has, find: 'symmetry copy reflect other side', tip: 'Makes a mirrored copy, or mirrors the selection itself.' }),
      c('vary', 'Random changes…', () => ui.open({ id: 'vary' }), { off: !has, find: 'randomize scatter jitter vary turn', tip: 'Turns and moves each selected thing by a random amount.' }),
      null,
      c('rotl', 'Turn left', () => act('Rotate', rotation(axis(), 90))(), { keys: 'Ctrl+[', off: !has }),
      c('rotr', 'Turn right', () => act('Rotate', rotation(axis(), -90))(), { keys: 'Ctrl+]', off: !has }),
      c('flipx', 'Flip on X', act('Flip', scaling([-1, 1, 1])), { keys: 'Ctrl+L', off: !has }),
      c('flipy', 'Flip on Y', act('Flip', scaling([1, -1, 1])), { keys: 'Ctrl+I', off: !has }),
      c('flipz', 'Flip on Z', act('Flip', scaling([1, 1, -1])), { off: !has }),
      null,
      c('drop', 'Drop to floor', () => drop(ed), { keys: 'End', off: !has }),
      c('lay', 'Drop and tilt to ground', () => lay(ed), { keys: 'Shift+End', off: !has, find: 'align tilt slope surface drop', tip: 'Puts the selection on what is below it, tilted to match the slope.' }),
      c('fall', ed.falling.on ? 'Stop falling' : 'Drop with physics', () => { if (ed.falling.on) ed.falling.stop(true); else void ed.falling.start(); }, { keys: 'Ctrl+End', off: !has && !ed.falling.on, find: 'let fall simulate physics', tip: 'Lets the selected props fall and settle, then keeps them where they landed.' }),
      c('raise', 'Raise to ceiling', () => drop(ed, true), { keys: 'Home', off: !has }),
      null,
      c('snap', 'Snap to grid', () => { const b = ed.bounds(d.selection); applyTransform(ed, translation(b.min.map((v) => Math.round(v / ed.prefs.grid) * ed.prefs.grid - v) as Vec3), 'Snap to grid'); }, { keys: 'Ctrl+B', off: !has }),
      c('snapeach', 'Snap each to grid', () => moveUnits(ed, 'Snap each to grid', (l) => l.map(({ box }) => box.min.map((v) => Math.round(v / ed.prefs.grid) * ed.prefs.grid - v) as Vec3)), { keys: 'Ctrl+Shift+B', off: !has, tip: 'Moves every selected thing to the grid by itself, instead of all together.' }),
      c('lock', 'Texture lock', () => { ed.set('lock', !ed.prefs.lock); ed.say(ed.prefs.lock ? 'Texture lock is on.' : 'Texture lock is off.'); }, { keys: 'Shift+L', on: ed.prefs.lock, quiet: true }),
    ],
    Tools: [
      ...(Object.keys(TOOL_NAMES) as (keyof typeof TOOL_NAMES)[]).filter((t) => t !== 'barrier' || ed.lib.hasMaterial('effects/fizzler_center')).map((t) => c('tool-' + t, TOOL_NAMES[t], () => ed.setTool(t), { keys: tk[t] || undefined, on: ed.tool.id === t, find: 'tool' })),
      c('measure', 'Measure', () => ed.setTool(ed.tool.id === 'measure' ? 'select' : 'measure'), { keys: 'Shift+M', on: ed.tool.id === 'measure' }),
      c('area', 'Compile area', () => ed.setTool(ed.tool.id === 'area' ? 'select' : 'area'), { on: ed.tool.id === 'area', find: 'cordon part region box only' }),
      null,
      c('texbrowse', 'Texture browser…', () => ui.open({ id: 'materials', arg: { value: ed.prefs.material, onPick: (m: string) => ed.useMaterial(m) } }), { keys: 'Alt+F8' }),
      c('modbrowse', 'Model browser…', () => ui.open({ id: 'models', arg: { value: ed.tools.entity.model, onPick: (m: string) => placeModel(ed, m) } }), { keys: 'Ctrl+Shift+M' }),
      c('effectbrowse', 'Particle browser…', () => ui.open({ id: 'effects', arg: { value: ed.tools.entity.effect, onPick: (s: string) => { ed.set('entClass', 'info_particle_system'); ed.setTool('entity'); ed.tools.entity.effect = s; ed.say('Click where the effect should be.'); } } }), { find: 'effects smoke sparks particle system' }),
      c('soundbrowse', 'Sound browser…', () => ui.open({ id: 'sounds', arg: { value: ed.tools.entity.sound, onPick: (s: string) => { ed.set('entClass', 'ambient_generic'); ed.setTool('entity'); ed.tools.entity.sound = s; ed.say('Click where the sound should come from.'); } } })),
      null,
      c('replace', 'Replace…', () => ui.open({ id: 'replace' }), { find: 'material texture text find entity', keys: 'Ctrl+Shift+R' }),
      c('inscripts', 'Find in scripts', () => { const o = d.objects.get([...d.selection][0]), n = o?.kind === 'entity' && nameOf(o); if (n) void ed.project.find(n); }, { off: d.selection.size !== 1 || !ed.project.scripts.size || !(() => { const o = d.objects.get([...d.selection][0]); return o?.kind === 'entity' && nameOf(o); })() }),
      c('voidfaces', 'Nodraw outside faces', () => void nodrawOutside(ed), { off: ![...d.objects.values()].some((o) => o.kind === 'solid'), find: 'void hidden unseen texture optimize sealed' }),
      c('reload', 'Reload game files', () => { if (ed.game) void ed.openGame(ed.game.id); }, { off: !ed.game, find: 'refresh materials models' }),
      null,
      c('toolbar', 'Edit toolbar…', () => ui.open({ id: 'toolbar' }), { find: 'customize rail buttons tools' }),
    ],
    View: [
      layout('single', '3D only'), layout('split', '3D and one flat view'), layout('four', 'Four views'),
      c('prefabs', 'Prefabs', () => ed.set('tray', { ...ed.prefs.tray, open: !ed.prefs.tray.open }), { keys: 'Ctrl+Shift+D', on: ed.prefs.tray.open }),
      c('big', 'Fill the window with this view', () => ed.toggleBig(), { keys: 'Shift+Z', on: !!ed.big }),
      ...([['top', 'F2'], ['side', 'F3'], ['front', 'F4']] as const).map(([k, key]) => c('to-' + k, `Show ${VIEW_NAMES[k].toLowerCase()}`, () => ed.setKind(ed.hover?.vp ?? ed.active, k), { keys: key, quiet: true })),
      null,
      c('center', 'Center flat views on selection', () => ed.centerFlats(), { keys: 'Ctrl+E' }),
      c('center3', 'Center 3D view on selection', () => ed.center3D(), { keys: 'Ctrl+Shift+E' }),
      c('frame', 'Zoom to selection', () => ed.frameSelection(), { quiet: true }),
      c('fly', 'Fly with the mouse', () => ed.toggleFly(), { keys: 'Z' }),
      null,
      c('look', 'Show and hide…', () => ui.open({ id: 'look' }), { find: 'visible display dev textures tool triggers props filter' }),
      c('grid', 'Grid', () => ed.set('showGrid', !ed.prefs.showGrid), { on: ed.prefs.showGrid, keys: 'Shift+R' }),
      c('reference', 'Reference picture…', () => ui.open({ id: 'reference' }), { off: !ed.path, on: !!ed.tracing.now, find: 'image background blueprint sketch trace layout' }),
      c('savepic', 'Save a picture…', () => void savePicture(ed), { find: 'screenshot image photo export' }),
      ...SHADES.map(([k, n]) => c('shade-' + k, n, () => { const v = ed.hover?.vp ?? ed.active; if (v.flat && !ed.shown.some((x) => !x.flat)) { ed.setKind(v, '3d'); return; } const t = v.flat ? ed.shown.find((x) => !x.flat)! : v; ed.setShade(t, ed.shadeOf(t) !== k ? k : k === 'lit' ? 'textured' : k === 'wire' ? 'lit' : k); }, { on: ed.shadeOf(ed.hover && !ed.hover.vp.flat ? ed.hover.vp : ed.eyes) === k, keys: k === 'textured' ? 'F5' : k === 'lit' ? 'Shift+F5' : k === 'wire' ? 'Alt+F5' : undefined, quiet: true })),
      ...PREVIEWS.map(([k, n]) => c('see-' + k, n, () => ed.set('previews', { ...ed.prefs.previews, [k]: !ed.prefs.previews[k] }), { on: ed.prefs.previews[k], quiet: true })),
      c('grid3', 'Grid in the 3D view', () => ed.set('grid3', !ed.prefs.grid3), { on: ed.prefs.grid3, quiet: true }),
      c('marker', 'Directions in the 3D view', () => ed.set('marker', !ed.prefs.marker), { on: ed.prefs.marker, find: 'axis gizmo xyz compass position', quiet: true }),
      c('names', 'Names in flat views', () => ed.set('names', !ed.prefs.names), { on: ed.prefs.names, quiet: true }),
      c('around', 'Map around an open instance', () => { ed.set('around', !ed.prefs.around); void ed.showAround(); }, { on: ed.prefs.around, quiet: true }),
      c('shownotes', 'Notes', () => ed.set('showNotes', !ed.prefs.showNotes), { on: ed.prefs.showNotes, quiet: true }),
      c('helpers', 'Ranges and cones', () => ed.set('helpers', !ed.prefs.helpers), { on: ed.prefs.helpers, quiet: true }),
      c('linelinks', 'Output lines', () => ed.set('showLinks', !ed.prefs.showLinks), { on: ed.prefs.showLinks, quiet: true }),
      ...HIDES.map(([k, n]) => c('f-' + k, n, () => ed.set('hide', ed.prefs.hide.includes(k) ? ed.prefs.hide.filter((x) => x !== k) : [...ed.prefs.hide, k]), { on: !ed.prefs.hide.includes(k), find: k === 'tools' ? 'hide show dev developer nodraw clip hint' : 'hide show', quiet: true })),
    ],
    Map: [
      c('playhere', 'Play from here', () => { ed.set('compile', { ...ed.prefs.compile, run: true, here: true }); ui.open({ id: 'compile' }); }, { keys: 'Shift+F9' }),
      c('compile', 'Compile…', () => ui.open({ id: 'compile' }), { keys: 'F9' }),
      c('playtest', 'Playtest', () => void (async () => {
        const last = ed.path && !ed.doc.dirty ? await window.api.compiledMap(ed.path) : null; if (!last || last.old) { ed.set('compile', { ...ed.prefs.compile, run: true, notes: true }); ui.open({ id: 'compile' }); return; }
        ed.say('Starting the game…'); await window.api.playtest(ed.path!).catch((e: Error) => ed.say(e.message, true));
      })(), { off: !!ed.playtest.map || !ed.game || !/[\\/]portal2$/i.test(ed.game.dir), find: 'play game notes test feedback walk record' }),
      c('publish', 'Publish to Workshop…', () => ui.open({ id: 'publish' }), { off: !ed.path || !ed.game || !/[\\/]portal2$/i.test(ed.game.dir), find: 'steam upload share update tags' }),
      c('leak', ed.leak ? 'Hide leak line' : 'Show last leak line', () => { if (ed.leak) ed.setLeak(undefined); else void ed.showLeak(); }, { off: !ed.leak && !ed.path }),
      c('walk', 'Walked path', () => void ed.playtest.toggle(), { on: ed.playtest.shown, off: !ed.path, find: 'playtest player line' }),
      c('portals', 'Visibility portals', () => void ed.showPortals(), { on: ed.portals, off: !ed.path, find: 'portal file prt vvis leaves' }),
      null,
      c('limits', 'Limits', () => ui.open({ id: 'limits' }), { find: 'budget max brushes entities count statistics' }),
      c('mapprops', 'Map properties', () => { ed.setTool('select'); d.select([]); ed.showProps(true); }),
      c('links', 'Connections', () => ed.set('panel', 'links'), { quiet: true }),
      c('project', 'Project files', () => ed.set('panel', 'files'), { keys: 'Ctrl+Shift+P', quiet: true }),
      c('graph', 'Connection graph', () => { const on = !ed.graph; ed.showGraph(on); }, { keys: 'Ctrl+Shift+I', on: ed.graph }),
      c('problems', 'Problems', () => ed.set('panel', 'problems'), { keys: 'Alt+P', quiet: true }),
      c('copyview', 'Copy view position', () => { const v = ed.eyes, r = (x: number) => Math.round(x * 100) / 100; void window.api.copy(`setpos ${v.eye.map(r).join(' ')}; setang ${r(v.pitch)} ${r(((v.yaw + 180) % 360 + 360) % 360 - 180)} 0`); ed.say('Copied. Paste it into the game console.'); }),
      c('goto', 'Go to number or place…', () => ui.open({ id: 'goto' }), { keys: 'Ctrl+Shift+G' }),
      null,
      c('palette', 'Find anything…', () => ui.open({ id: 'palette' }), { keys: 'Ctrl+K', also: ['Ctrl+Shift+F'] }),
      c('keys', 'Shortcuts', () => ui.open({ id: 'keys' }), { keys: 'F1' }),
    ],
  };
  // Keys the user changed. A key given to something else is taken from what usually has it.
  const own = ed.prefs.keys, taken = new Set(Object.values(own).filter(Boolean));
  if (Object.keys(own).length) for (const x of Object.values(all).flat()) if (x) { const k = own[x.id]; if (k !== undefined) { x.keys = k || undefined; x.also = undefined; } else { if (x.keys && taken.has(x.keys)) x.keys = undefined; x.also = x.also?.filter((y) => !taken.has(y)); } }
  // With a script in front, the map's own commands wait until the map is back.
  if (ed.away) for (const k of Object.keys(all)) all[k] = all[k].map((x) => (x && !WITH_FILE.has(x.id) ? { ...x, off: true } : x));
  return all;
}
const WITH_FILE = new Set(['new', 'newproject', 'open', 'save', 'toproject', 'zip', 'import', 'settings', 'claude', 'closetab', 'exit', 'compile', 'playhere', 'links', 'project', 'graph', 'problems', 'palette', 'keys']);
const low = (s: string) => s[0].toLowerCase() + s.slice(1);
export const TOOL_KEYS = { select: 'Shift+S', camera: 'Shift+C', entity: 'Shift+E', brush: 'Shift+B', face: 'Shift+A', overlay: 'Shift+O', clip: 'Shift+X', vertex: 'Shift+V', sculpt: 'Shift+G', sprinkle: 'Shift+J', path: 'Shift+Y', curve: 'Shift+I', barrier: 'Shift+F', note: 'Shift+K' } as const;
export const TOOL_NAMES: Record<keyof typeof TOOL_KEYS, string> = { select: 'Select', camera: 'Camera', entity: 'Entity', brush: 'Brush', face: 'Texture', overlay: 'Overlay', clip: 'Clip', vertex: 'Vertex', sculpt: 'Terrain', sprinkle: 'Sprinkle', path: 'Path', curve: 'Curve', barrier: 'Fizzler', note: 'Note' };
/** The key of each tool, with the user's changes. */
export function toolKeys(ed: Editor): Record<keyof typeof TOOL_KEYS, string> { const own = ed.prefs.keys, taken = new Set(Object.values(own).filter(Boolean)); return Object.fromEntries(Object.entries(TOOL_KEYS).map(([t, k]) => [t, own['tool-' + t] ?? (taken.has(k) ? '' : k)])) as Record<keyof typeof TOOL_KEYS, string>; }
/** Picks a tool by its key. Pressing it again steps through what the tool can do, as in Hammer. */
export function toolKey(ed: Editor, k: string): boolean {
  const keys = toolKeys(ed), t = (Object.keys(TOOL_KEYS) as (keyof typeof TOOL_KEYS)[]).find((x) => keys[x] === k); if (!t && Object.values(ed.prefs.keys).includes(k)) return false;
  if (t) { /* below */ } else if (k === 'Shift+U') { ed.tools.face.setMode('auto'); ed.setTool('face'); return true; }
  if (k === 'Shift+D') { ed.set('overlay', { ...ed.prefs.overlay, decal: true }); ed.setTool('overlay'); return true; }
  if (k === 'Shift+P') { if (!/^path_(track|corner)/i.test(ed.prefs.entClass)) ed.set('entClass', 'path_track'); ed.setTool('entity'); return true; }
  if (!t) return false;
  if (t === 'overlay' && ed.prefs.overlay.decal) ed.set('overlay', { ...ed.prefs.overlay, decal: false });
  if (ed.tool.id !== t) { ed.setTool(t); return true; }
  if (t === 'face') ed.setTool('select'); else if (t === 'clip') ed.tools.clip.cycle(); else if (t === 'vertex') { const v = ed.tools.vertex, l = ['all', 'corner', 'edge', 'face'] as const; v.grabs = l[(l.indexOf(v.grabs) + 1) % 4]; ed.redraw(); ed.notify(); }
  return true;
}
/** Copies the selection one grid step to the side, in the plane of the view in use, and selects the copy. */
export function duplicate(ed: Editor) {
  if (!ed.doc.selection.size) return; const v = ed.hover?.vp ?? ed.active, [r, u] = v.flat ? v.axes : [0, 1], by: Vec3 = [0, 0, 0], step = Math.max(16, ed.prefs.grid); by[r] = step; by[u] = -step;
  applyTransform(ed, translation(by), 'Duplicate', true);
}
/** Puts the current texture on the picked faces, or on every face of the selected brushes. */
export function applyCurrent(ed: Editor) {
  const m = ed.prefs.material, f = ed.tools.face; if (ed.tool.id === 'face' && f.faces.length) { f.edit('Apply texture', (s) => ({ ...s, material: m })); ed.useMaterial(m); return; }
  const l = ed.doc.selectedSolids(); if (!l.length) { ed.say('Select some brushes first.', true); return; }
  ed.doc.edit('Apply texture', (t) => { for (const s of l) t.set({ ...s, sides: s.sides.map((x) => ({ ...x, material: m })) }); }); ed.useMaterial(m);
}
export function placeModel(ed: Editor, model: string) { if (!/^prop_/i.test(ed.prefs.entClass)) ed.set('entClass', 'prop_static'); ed.setTool('entity'); ed.tools.entity.model = model; ed.say('Click where it should go.'); }

export function comboOf(e: KeyboardEvent): string {
  const k = e.code.startsWith('Key') ? e.code.slice(3) : e.code === 'BracketLeft' ? '[' : e.code === 'BracketRight' ? ']' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt', k].filter(Boolean).join('+');
}
export function stepGrid(ed: Editor, up: boolean) { const g = up ? Math.min(1024, ed.prefs.grid * 2) : Math.max(0.125, ed.prefs.grid / 2); ed.set('grid', g); }
/** Moves to a brush or entity number, or to coordinates. */
export function goTo(ed: Editor, q: string): boolean {
  const n = (q.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  if (n.length >= 5 && /setang/i.test(q)) { const a = n[3] * Math.PI / 180, b = n[4] * Math.PI / 180; ed.setCamera({ eye: [n[0], n[1], n[2]], look: [n[0] + 256 * Math.cos(a) * Math.cos(b), n[1] + 256 * Math.cos(a) * Math.sin(b), n[2] - 256 * Math.sin(a)] }); return true; }
  if (n.length >= 3) { ed.frameBox({ min: [n[0] - 64, n[1] - 64, n[2] - 64], max: [n[0] + 64, n[1] + 64, n[2] + 64] }); return true; }
  if (n.length === 1) {
    const all = [...ed.doc.objects.values()], hit = all.find((o) => o.id === n[0] && (!/entity/i.test(q) || o.kind === 'entity') && (!/brush/i.test(q) || o.kind === 'solid')) ?? all.find((o) => o.kind === 'solid' && o.sides.some((s) => s.id === n[0]));
    if (hit) { ed.goTo([hit.uid]); return true; }
  }
  const e = q.trim() && ed.doc.named(q.trim());
  if (e && e.length) { ed.goTo(e.map((x) => x.uid)); return true; }
  return false;
}
export const nameOf = (keys: { keys: [string, string][] }) => keyOf(keys, 'targetname') ?? '';
