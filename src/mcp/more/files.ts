import { copyText, Doc, newEntity, pasteInto, transformObj, type Tx } from '../../core/doc';
import { flatten } from '../../core/instances';
import { allLinks, exposed, targetsOf } from '../../core/io';
import { boxCenter, compose, emptyBox, type Mat, rotation, sub, translation, unionBox, type Vec3, vecStr } from '../../core/math';
import { classOf, type Entity, keyOf, type Obj, type Output, type Visgroup, WORLD, withKey } from '../../core/model';
import { freshNames } from '../../core/prefab';
import { withQuotes } from '../../core/quotes';
import { geoOf } from '../../core/solid';
import { blankMeta, type MapData, readVMF, writeVMF } from '../../core/vmf';
import { API, HOOKS, VALUES } from '../../script/api';
import { check, functionsOf, scriptKey } from '../../script/check';
import type { Editor } from '../../view/editor';
import type { Args, Claude, Run } from '../host';
import { fix, near, round, wait } from '../host';
import { NO_GAME, Say } from '../say';
import { guard, ownVis } from './entities';
import { keyLinks } from './look';
import { boxOf, isInst, labelOf, look, nameOf, openView, placed, warm } from './inside';
import { allow, askedView, dirOf, findMap, free, maySoon, nameIn, plain, reading, same, tabOf, under, whole } from './paths';

// Opening maps, moving pieces between them, instances as files, and the project's files.

const LOCK = { lock: true, scaleLock: true };
async function still(c: Claude) { for (let i = 0; c.ed.busy && i < 30; i++) await wait(100); if (c.ed.busy) throw new Say('The user is dragging something in the map right now. Try again in a moment.'); }
/** The answer after another map came to the front. */
async function front(c: Claude, done: string) { c.here(); await warm(c.ed); return { done, note: 'All tools now work on this map. Numbers from the map before do not mean the same here.', map: await c.do_map_info() }; }
/** Tabs an AI opened, which it may also close. */
const opened = new WeakSet<object>();
const toast = (ed: Editor) => (ed.toast?.error ? ' ' + ed.toast.text.replace(/Error invoking.*?Error: /, '') : '');

async function openFile(c: Claude, path: string, done = `Opened ${nameIn(path)}.`): Promise<unknown> {
  const ed = c.ed, had = ed.sheets.some((s) => same(s.path, path)); await ed.open(path);
  if (!same(ed.path, path)) throw new Say(`${path} could not be opened.${toast(ed)}`);
  if (!had) opened.add(ed.sheet); return front(c, done);
}
async function openMap(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed, given = ['file', 'tab', 'instance', 'back', 'close', 'recovery'].filter((k) => a[k] !== undefined && a[k] !== false); if (given.length !== 1) throw new Say('Give exactly one of file, tab, instance, back, close or recovery.');
  await still(c);
  if (a.close !== undefined) {
    const s = tabOf(ed, a.close); if (!s) throw new Say(`No open tab is called ${a.close}. map_info lists the tabs.`);
    if (!opened.has(s)) throw new Say('That tab was not opened by an AI, so only the user closes it.'); if (s.doc.dirty) throw new Say('That tab has unsaved changes, which closing would lose. Save it first with save and original, or leave it open.');
    const was = ed.sheet; await ed.close(s); return ed.sheet === was ? { done: 'Closed the tab.' } : front(c, 'Closed the tab. The next one is in front now.');
  }
  if (a.tab !== undefined) { const s = tabOf(ed, a.tab); if (!s) throw new Say(`No open tab is called ${a.tab}. map_info lists the tabs.`); await ed.go(s); return front(c, `Brought ${s.path ? nameIn(s.path) : 'the unsaved map'} to the front.`); }
  if (a.back) { const p = ed.parent; if (!p) throw new Say('The open map was not entered as an instance, so there is nothing to go back to. Use tab or file.'); const s = ed.sheet, dirty = s.doc.dirty; await ed.leaveInstance(); if (ed.sheet === s) throw new Say(`${p.name} could not be opened.${toast(ed)}`); return { ...await front(c, `Back in ${p.name}.`), ...(dirty ? { unsaved: `The instance still has unsaved changes in its tab. ${p.name} shows it as it was last saved.` } : {}) }; }
  if (a.recovery !== undefined) {
    const l = await window.api.recoveries(), r = l.find((x) => x.id === a.recovery); if (!r) throw new Say(`There is no kept work with that id. ${l.length ? 'map_info lists it.' : 'Nothing is waiting to be recovered.'}`);
    if (r.path && ed.sheets.some((s) => same(s.path, r.path))) throw new Say(`${nameIn(r.path)} is already open. It cannot be recovered into a second tab.`);
    return c.permit('recover ' + r.id, { title: `Let ${c.who} open unsaved work?`, text: [`Mallet kept unsaved work on ${r.path ?? 'a map that was never saved'} from ${new Date(r.time).toLocaleString()}.`, 'It opens in a new tab. The saved file does not change.'], yes: 'Open it' }, async () => { const was = ed.sheet; await ed.recover(r.id, r.path); if (ed.sheet === was) throw new Say(`It could not be read.${toast(ed)}`); return front(c, 'Opened the unsaved work in a new tab. It is not saved yet.'); });
  }
  if (a.instance !== undefined) {
    if (!ed.path) throw new Say('This map has no file yet, so there would be no way back into it from the instance. The user must save it first.');
    const v = openView(ed), t = look(c, v, placed(ed, v), a.instance), e = t[0]?.o; if (t.length !== 1 || !isInst(e)) throw new Say(t.length > 1 ? `That is ${t.length} objects. Give one func_instance.` : `${labelOf(v, placed(ed, v), e)} is not a func_instance.`);
    if (t[0].inst?.up) throw new Say('That instance is inside another one. Open the outer one first, then this one from there.');
    const file = keyOf(e, 'file') ?? '', m = file ? await window.api.readInstance(ed.path, file) : null; if (!m) throw new Say(`The instance file ${file || '(none set)'} was not found.`);
    if (same(m.path, ed.path)) throw new Say('That instance is this same map.');
    const enter = async () => { const had = ed.sheets.some((s) => same(s.path, m.path)); await ed.openInstance(e.uid); if (!same(ed.path, m.path)) throw new Say(`The instance could not be opened.${toast(ed)}`); if (!had) opened.add(ed.sheet);
    return front(c, `Opened the file of ${labelOf(v, null, e)}. Places are now as in that file. Changes reach the other map only once the user's file is saved (save with original), or through your own copy with instance and use_copy.`); };
    return await maySoon(ed, ed.path, file) ? enter() : reading(c, m.path, 'open this map', enter);
  }
  const t = tabOf(ed, a.file); if (t) { await ed.go(t); return front(c, 'It was open already. Brought it to the front.'); }
  const path = await findMap(ed, a.file); return reading(c, path, 'open this map', () => openFile(c, path));
}
async function newMap(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed; await still(c);
  if (a.from !== undefined) {
    if (!ed.project.info) throw new Say('from copies a map into the open project, and this map is not in one. Use open_map to open it where it is.');
    const path = await findMap(ed, a.from);
    return reading(c, path, 'copy this map into the project', async () => { let r; try { r = await window.api.addMap(a.name ?? nameIn(path).replace(/\.\w+$/, ''), (await window.api.readMap(path)).text, path); } catch (e) { throw new Say(plain(e)); } const { map, ...rest } = await openFile(c, r.map, `Copied it into the project as ${nameIn(r.map)}, with ${r.copied} files it uses.`) as Record<string, unknown>; return { ...rest, ...(r.kept.length ? { kept: r.kept.slice(0, 40), kept_note: 'The project has its own versions of these, which differ and were left alone.' } : {}), ...(r.unsure ? { unsure: "Some of the copied files may be the game's own." } : {}), map }; });
  }
  if (a.name === undefined) { await ed.newMap(); opened.add(ed.sheet); return front(c, 'Opened an empty map in a new tab. It has no file until it is saved.'); }
  if (!ed.project.info) throw new Say('A name needs a project to put the map in. Leave name out for an unsaved map, or use save with name.');
  let r; try { r = await window.api.addMap(a.name, new Doc().text(), null); } catch (e) { throw new Say(plain(e)); } return openFile(c, r.map, `Made ${nameIn(r.map)} in the project.`);
}

// ---- pieces of maps
const clipHas = (t: string) => t.length < 60e6 && /\b(solid|entity)\b/.test(t) && t.includes('{');
async function paste(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed, ways = ['from_map', 'vmf', 'from_clipboard', 'copy'].filter((k) => a[k] !== undefined && a[k] !== false); if (ways.length !== 1) throw new Say('Give exactly one of from_map, vmf, from_clipboard or copy.');
  if (a.copy !== undefined) { if (a.at || a.move || a.yaw) throw new Say('at, move and yaw are for pasting.'); const l = c.resolve(a.copy, 'copy'); await window.api.copy(copyText(c.d, l.map((o) => o.uid))); return { done: `Copied ${l.length} ${l.length === 1 ? 'object' : 'objects'} to the clipboard. The user can paste with Ctrl+V.` }; }
  if (a.at && a.move) throw new Say('Give at or move, not both.'); if (a.target !== undefined && !a.from_map) throw new Say('target goes with from_map.');
  let text: string, from = '', vis: Visgroup[] | null = null;
  if (a.from_map !== undefined) { if (a.target === undefined) throw new Say('Say what to copy from that map with target, such as {"inside": {"min": [...], "max": [...]}}.'); const doc = c.d, v = await askedView(c, a.from_map); if ('waiting' in v) return v; if (doc !== c.d) throw new Say('The user opened another map in the meantime, so nothing was pasted.'); text = copyText(v.d, c.resolve(a.target, 'target', v.d).map((o) => o.uid)); from = v.path ? ' from ' + nameIn(v.path) : ''; vis = v.d.meta.visgroups; }
  else text = a.vmf ?? await window.api.paste();
  if (!clipHas(text)) throw new Say(a.from_clipboard ? 'There are no map objects on the clipboard.' : 'vmf has no solid or entity blocks in it.');
  let data: MapData; try { data = readVMF(text); } catch (e) { throw new Say(a.from_clipboard ? 'There are no map objects on the clipboard.' : `That is not map text: ${(e as Error).message}`); }
  if (!data.objects.length) throw new Say('There is nothing to paste in it.'); const bad = data.objects.filter((o) => o.kind === 'solid' && !geoOf(o).valid); if (bad.length) throw new Say(`${bad.length} of the brushes are broken, such as number ${bad[0].id}, so nothing was pasted. A brush needs at least 4 sides that close a shape, with plane points in clockwise order seen from outside.`);
  vis ??= data.meta.visgroups.length ? data.meta.visgroups : null; if (vis) data = { ...data, objects: ownVis(c.d, data.objects, vis) };
  withQuotes(data); const notes = new Set<string>(data.repairs ?? []), names = new Set(c.d.entities().map((e) => nameOf(e).toLowerCase()).filter(Boolean)), clash = [...new Set(data.objects.map((o) => nameOf(o)).filter((n) => n && names.has(n.toLowerCase())))];
  if (clash.length) { if (a.keep_names) notes.add(`These names are now used more than once: ${clash.slice(0, 12).join(', ')}.`); else { data = freshNames(data, c.d); notes.add('Names the map already used got a number added, also in the pasted connections.'); } }
  const es = data.objects.filter((o) => o.kind === 'entity') as Entity[], odd = ed.lib.fgd ? [...new Set(es.map(classOf))].filter((x) => !ed.lib.cls(x)) : []; if (odd.length) notes.add(`The game has no class ${odd.slice(0, 12).join(', ')}.`);
  const mats = ed.lib.game ? [...new Set(data.objects.flatMap((o) => (o.kind === 'solid' ? o.sides.map((s) => s.material) : [])))].filter((m) => !ed.lib.hasMaterial(m)) : []; if (mats.length) notes.add(`The game has no material ${mats.slice(0, 12).join(', ')}.`);
  // A point entity written without a place stands at 0 0 0, and needs the key to be moved.
  if (a.at || a.move) { const held = new Set(data.objects.map((o) => (o.kind === 'solid' ? o.parent : 0))); data = { ...data, objects: data.objects.map((o) => (o.kind === 'entity' && !held.has(o.uid) && keyOf(o, 'origin') === undefined ? withKey(o, 'origin', '0 0 0') : o)) }; }
  let made: number[] = [];
  c.edit('Paste', (t) => {
    const b = emptyBox(); for (const o of data.objects) unionBox(b, o.kind === 'solid' ? geoOf(o).box : !data.objects.some((k) => k.kind === 'solid' && k.parent === o.uid) ? ed.scene.entBox(o) : { min: b.min, max: b.max });
    const mid = data.objects.length === 1 && es.length === 1 && keyOf(es[0], 'origin') ? keyOf(es[0], 'origin')!.split(/\s+/).map(Number) as Vec3 : boxCenter(b).map((x) => Math.round(x)) as Vec3; if (data.objects.length > 1 || !es.length) mid[2] = b.min[2];
    let m: Mat = translation(sub([0, 0, 0], mid)); if (a.yaw) m = compose(rotation(2, a.yaw), m); m = compose(translation(a.at ?? (a.move ? mid.map((x, i) => x + a.move[i]) as Vec3 : mid)), m);
    made = pasteInto(t, data, (o) => transformObj(o, m, LOCK));
  });
  return c.done(`Pasted ${made.length} ${made.length === 1 ? 'object' : 'objects'}${from}.`, made, notes);
}

// ---- instances
/** The way a map names a file, or null when an instance could not find it. */
async function wayTo(ed: Editor, path: string): Promise<string | null> {
  const dirs: string[] = []; if (ed.path) { let d = dirOf(ed.path); for (let i = 0; i < 6; i++) { dirs.push(d); const up = dirOf(d); if (up === d || !/[\\/]/.test(up)) break; d = up; } } if (ed.game) dirs.push(ed.game.mapDir);
  for (const d of dirs) { const r = under(d, path); if (r && same((await window.api.readInstance(ed.path, r))?.path, path)) return r; } return null;
}
const again = (ed: Editor) => { ed.lib.forgetInstances(); ed.scene.rebuildAll(); ed.redraw(); };
async function instance(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed, d = c.d, l = c.resolve(a.target), notes = new Set<string>();
  if (a.action !== 'make' && a.name !== undefined || a.action === 'collapse' && a.file !== undefined) throw new Say('name is only for make, and file only for make and use_copy.');
  if (a.action === 'make') {
    if (!a.file) throw new Say('make needs file, the name of the new instance file.'); if (!ed.path) throw new Say('This map has no file yet, so an instance could not be found from it. The user must save it first.');
    const up = new Map<number, Obj>(); for (const o of l) { const p = o.kind === 'solid' && o.parent !== WORLD ? d.objects.get(o.parent)! : o; up.set(p.uid, p); } const uids = [...up.keys()], all = d.leaves(uids); guard(c, [...all].map((u) => d.objects.get(u)!));
    if (![...all].every((u) => { const o = d.objects.get(u)!; return o.kind === 'entity' || geoOf(o).valid; })) throw new Say('One of these brushes is broken. Run problems first.');
    const at = a.origin as Vec3 ?? boxCenter(ed.bounds(uids)).map((v) => ed.snapTo(v)) as Vec3, data = readVMF(copyText(d, uids)), text = writeVMF({ objects: data.objects.map((o) => transformObj(o, translation(sub([0, 0, 0], at)), LOCK)), meta: { ...blankMeta(), groups: data.meta.groups, visgroups: usedVis(d.meta.visgroups, new Set(data.objects.flatMap((o) => o.ed.visgroups))) } });
    let rel = String(a.file).trim().replace(/\\/g, '/').replace(/\.vmf$/i, '') + '.vmf'; if (!rel.includes('/')) rel = 'instances/' + rel;
    const inside = (e: Entity) => all.has(e.uid), cross = allLinks(d).flatMap((x) => { const to = targetsOf(d, x.from, x.o), some = to.filter((e) => inside(e) !== inside(x.from)); return some.length ? [`${c.label(x.from)} ${x.o.name} > ${x.o.target} ${x.o.input}`] : []; }), keyed = keyLinks(c, d).filter((x) => inside(x.from) !== inside(x.to)).map((x) => `${c.label(x.from)} ${x.key} = ${nameOf(x.to)}`);
    let path: string; try { path = await window.api.mcpCreate(ed.path, rel, text); } catch (e) { throw new Say(`The instance file was not made: ${plain(e)}`); }
    if (c.d !== d) throw new Say(`The user opened another map in the meantime. The file ${path} was made, but the map was not changed.`);
    again(ed); let made = 0; c.edit('Make instance', (t) => { for (const u of all) t.remove(u); made = t.add(newEntity([['classname', 'func_instance'], ...(a.name ? [['targetname', instName(a.name)] as [string, string]] : []), ['file', rel], ['fixup_style', '0'], ['angles', '0 0 0'], ['origin', vecStr(at)]])).uid; t.sel = new Set([made]); }); await warm(ed);
    if (cross.length) notes.add('These connections went between the instance and the rest of the map, and do not reach any more. To mend them, open_map with this instance and add a func_instance_io_proxy with a name. Out: connect the entity inside to the proxy with input ProxyRelay, then back in this map connect from the instance with output instance:NAME;OnPressed. In: connect the proxy with output OnProxyRelay to the entity inside, then fire at the instance with input instance:NAME;Trigger.'); if (keyed.length) notes.add(`These keys name something on the other side of the instance, and do not find it any more: ${keyed.slice(0, 20).join(', ')}${keyed.length > 20 ? ` and ${keyed.length - 20} more` : ''}.`); if (a.name && d.named(a.name).length > 1) notes.add(`Something else is named ${a.name} too.`); if (!a.name) notes.add('It has no name. Give it one with edit if anything outside is to fire at what is inside.');
    return { ...c.done(`Moved ${uids.length} ${uids.length === 1 ? 'object' : 'objects'} into ${rel}.`, [made], notes), file: path, ...(cross.length ? { broken_connections: cross.slice(0, 40), ...(cross.length > 40 ? { more_broken: cross.length - 40 } : {}) } : {}), undo: 'Undo brings the objects back. The new file stays.' };
  }
  const insts = l.filter(isInst); if (insts.length !== l.length) throw new Say(`${c.label(l.find((o) => !isInst(o))!)} is not a func_instance.`); guard(c, insts);
  if (a.action === 'use_copy') {
    const files = new Set(insts.map((e) => (keyOf(e, 'file') ?? '').toLowerCase().replace(/\\/g, '/'))); if (files.size > 1) throw new Say('These instances use different files. Do them one file at a time.');
    const now = await window.api.readInstance(ed.path, keyOf(insts[0], 'file') ?? ''); let path: string | null = null;
    if (a.file !== undefined) path = await findMap(ed, a.file); else if (now) { const s = ed.sheets.find((x) => same(x.path, now.path)); path = (s && c.copies.get(s.doc)?.get(c.who)) ?? null; }
    if (!path) throw new Say('You have not saved a copy of this instance yet. Go into it with open_map, change it, call save, and come back. Or give file.');
    if (c.d !== d) throw new Say('The user opened another map in the meantime, so nothing was changed.');
    const rel = await wayTo(ed, path); if (!rel) throw new Say(`${path} is not in the map's folder or the game's maps folder, so this map could not find it.`); if (same(path, ed.path)) throw new Say('A map cannot hold itself.');
    ed.lib.forgetInstances(); const did = c.edit('Use instance copy', (t) => { for (const e of insts) t.set(withKey(t.get(e.uid) as Entity, 'file', rel)); }); again(ed); await warm(ed);
    return c.done(did ? `${insts.length === 1 ? 'It uses' : `${insts.length} instances use`} ${rel} now.` : 'It used that file already.', insts.map((e) => e.uid), notes);
  }
  return collapse(c, insts, notes);
}
const instName = (n: string) => { const s = n.trim(); if (!s || /["\s,*!@/;]/.test(s)) throw new Say(`"${n}" cannot be a name. Use letters, numbers and _ without spaces.`); return s; };
/** Only the visgroups something is in, with those around them. */
const usedVis = (l: Visgroup[], ids: Set<number>): Visgroup[] => l.flatMap((g) => { const kids = usedVis(g.kids, ids); return kids.length || ids.has(g.id) ? [{ ...g, kids }] : []; });
/** Puts what an instance holds into the map itself, placed and named as the game would have it. */
function collapse(c: Claude, insts: Entity[], notes: Set<string>) {
  const ed = c.ed, d = c.d, KEEP = 'mallet_kept_instance', mine = new Set(insts.map((e) => e.uid)), used = new Set(d.entities().map((e) => nameOf(e).toLowerCase())), p = placed(ed);
  const lost = p.insts.find((i) => !i.data && (() => { for (let u: typeof i | null = i; u; u = u.up) if (mine.has(u.uid)) return true; return false; })()); if (lost) throw new Say(lost.odd ? `${lost.file} holds itself or too much, so the instance cannot be taken apart.` : `The file ${lost.file || '(none set)'} was not found, so the instance cannot be taken apart.${p.note ? " " + p.note : ""}`);
  const dark = insts.filter((e) => !e.ed.shown).length; if (dark && dark < insts.length) throw new Say('Some of these instances are hidden in the map and some are not. Take them apart in separate calls.');
  // The other instances stay as they are, but their connections into these are followed.
  const objects = [...d.objects.values()].map((o): Obj => { if (!isInst(o)) return o; if (!mine.has(o.uid)) return withKey(o, 'classname', KEEP); if (nameOf(o) || Number(keyOf(o, 'fixup_style')) === 2) return o; let i = 1; while (used.has(`instance_${i}`)) i++; used.add(`instance_${i}`); notes.add(`An instance without a name was called instance_${i} for this, so its things start with that.`); return withKey(o, 'targetname', `instance_${i}`); });
  // Each file once per instance: its groups get numbers of their own, inner instances without a name one that is free, and hidden ones stay whole.
  const groups: MapData['meta']['groups'] = []; let auto = 0;
  const ask = (f: string): MapData | undefined => {
    const m = ed.lib.instance(ed.path, f); if (!m) return undefined; const to = new Map(m.meta.groups.map((g) => [g.id, groups.length + 1 + m.meta.groups.indexOf(g)])), group = (g: number | undefined) => (g === undefined ? undefined : to.get(g));
    groups.push(...m.meta.groups.map((g) => ({ id: to.get(g.id)!, ed: { ...g.ed, group: group(g.ed.group) } })));
    return { ...m, objects: ownVis(d, m.objects, m.meta.visgroups).map((o): Obj => { o = { ...o, ed: { ...o.ed, group: group(o.ed.group) } }; if (!isInst(o)) return o; if (!o.ed.shown) return withKey(o, 'classname', KEEP); if (nameOf(o)) return o; while ([...used].some((n) => n.includes(`instanceauto${auto}`))) auto++; return withKey(o, 'targetname', `InstanceAuto${auto++}`); }) };
  };
  const r = flatten({ objects, meta: blankMeta() }, ask, ed.lib.fgd); let first = 0; for (const o of d.objects.values()) first = Math.max(first, o.uid);
  const proxies = new Map<string, Output[]>(); for (const o of r.data.objects) if (o.uid > first && o.kind === 'entity' && /^func_instance_io_proxy$/i.test(classOf(o))) proxies.set(nameOf(o).toLowerCase(), [...proxies.get(nameOf(o).toLowerCase()) ?? [], ...o.outputs]);
  const fan = (x: Output, deep = 0): Output[] => { const l = /^OnProxyRelay\d+$/i.test(x.input) && deep < 16 ? proxies.get(x.target.toLowerCase())?.filter((o) => o.name.toLowerCase() === x.input.toLowerCase()) : null; return l?.length ? l.flatMap((o) => fan({ ...x, target: o.target, input: o.input, param: o.param || x.param, delay: String(fix((Number(x.delay) || 0) + (Number(o.delay) || 0))), times: Number(o.times) === 1 ? '1' : x.times }, deep + 1)) : /^(On)?ProxyRelay\d*$/i.test(x.input) && proxies.has(x.target.toLowerCase()) ? [] : [x]; };
  const straight = (e: Entity): Entity => ({ ...e, outputs: e.outputs.flatMap((x) => fan(x)) }), fresh = structuredClone(r.data.objects.filter((o) => o.uid > first && !(o.kind === 'entity' && /^func_instance_io_proxy$/i.test(classOf(o))))).map((o) => (o.kind !== 'entity' ? o : straight(classOf(o) === KEEP ? withKey(o, 'classname', 'func_instance') : o))), off = new Map(fresh.filter((o) => dark || !o.ed.shown).map((o) => [o.uid, dark > 0 || o.hidden])), bare = (o: Output[]) => JSON.stringify(o);
  if (!fresh.length) throw new Say('That instance holds nothing.'); if (off.size) notes.add(`${off.size} of them ${off.size === 1 ? 'was' : 'were'} hidden and still ${off.size === 1 ? 'is' : 'are'}.`); const inGroup = new Set(fresh.map((o) => o.ed.group)), used1 = (g: number, n = 0): boolean => inGroup.has(g) || (n < 16 && groups.some((x) => x.ed.group === g && used1(x.id, n + 1))); let made: number[] = [], rewired = 0;
  c.edit(insts.length === 1 ? 'Collapse instance' : `Collapse ${insts.length} instances`, (t: Tx) => {
    for (const o of r.data.objects) if (o.uid <= first && o.kind === 'entity') { const was = d.objects.get(o.uid) as Entity, now = straight(o).outputs; if (!mine.has(o.uid) && bare(was.outputs) !== bare(now)) { t.set({ ...was, outputs: now }); rewired++; } }
    for (const e of insts) t.remove(e.uid); made = pasteInto(t, { objects: fresh, meta: { ...blankMeta(), groups: groups.filter((g) => used1(g.id)) } }, (o) => (off.has(o.uid) ? { ...o, hidden: off.get(o.uid)!, ed: { ...o.ed, shown: false } } : o));
  });
  if (rewired) notes.add(`${rewired} ${rewired === 1 ? 'entity outside now fires' : 'entities outside now fire'} straight at what was inside.`);
  const twice = [...new Set(made.map((u) => nameOf(c.d.objects.get(u)!)).filter((n) => n && used.has(n.toLowerCase())))]; if (twice.length) notes.add(`These names were in the map already: ${twice.slice(0, 12).join(', ')}.`);
  return c.done(`Replaced ${insts.length === 1 ? 'the instance' : `${insts.length} instances`} with ${made.length} objects. The file stays.`, made, notes);
}

// ---- saving
/** What to say after saving a map that is an instance in another one. */
export function beforeSave(c: Claude, copy: boolean): object {
  const ed = c.ed, up = ed.parent, name = ed.path && nameIn(ed.path).toLowerCase(), users = !name ? [] : up ? [up.name] : ed.sheets.filter((s) => s !== ed.sheet && s.doc.entities().some((e) => isInst(e) && (keyOf(e, 'file') ?? '').toLowerCase().replace(/\\/g, '/').replace(/\.vmf$/, '').split('/').pop() === name.replace(/\.vmf$/, ''))).map((s) => (s.path ? nameIn(s.path) : 'an unsaved map'));
  if (!users.length) return {}; if (!copy) return { instance: `${users.join(' and ')} uses this file as an instance and has the change now.` };
  return { instance: `This map is an instance in ${users.join(' and ')}, which still uses the user's file and not your copy. To make it use the copy, go there with open_map (${up ? 'back' : 'tab'}) and call instance with action use_copy. To change the instance for every map, save with original.` };
}
/** Saves the map to a new file under a name the AI chose, beside the user's. */
export async function saveAs(c: Claude, name: string) {
  const ed = c.ed, n = name.trim().replace(/\.vmf$/i, ''); if (!n || /[\\/]/.test(n)) throw new Say('name is a file name only, such as room_v2. The file goes in the same folder as the map.'); if (!c.d.objects.size) throw new Say('The map is empty, so there is nothing to save.');
  let file: string; try { file = await window.api.mcpCreate(ed.path, n + '.vmf', ed.mapText()); } catch (e) { throw new Say(`It was not saved: ${plain(e)}`); }
  ed.say(`${c.who} saved ${nameIn(file)}`); return { saved: true, file, note: `The window stays on ${ed.path ? nameIn(ed.path) : 'the unsaved map'}. Open the new file with open_map to go on in it.`, ...beforeSave(c, true) };
}

// ---- the project's files
const KIND: [string, RegExp][] = [['map', /^[^/]+\.vmf$/i], ['instance', /^instances\//i], ['script', /\.nut$/i], ['material', /^materials\//i], ['model', /^models\//i], ['sound', /^sound\//i], ['particle', /^particles\//i]];
const kindOf = (p: string) => KIND.find(([, r]) => r.test(p))?.[0] ?? 'other', TEXT = /\.(nut|vmt|txt|cfg|res)$/i;
const tidy = (p: string) => p.trim().replace(/\\/g, '/').replace(/^\.?\/+/, '');
/** A project file by its path, whatever its capitals, with or without the folder a script sits in. */
function mineAt(c: Claude, path: string) { const pr = c.ed.project; let p = tidy(path); if (pr.info) { const w = whole(path), r = w && under(pr.info.root, w); if (r) p = r; } const all = [...pr.maps, ...pr.files], low = p.toLowerCase(); return { p, f: all.find((x) => x.path.toLowerCase() === low) ?? all.find((x) => x.path.toLowerCase() === 'scripts/vscripts/' + low.replace(/\.nut$/, '') + '.nut') }; }
async function textOf(c: Claude, path: string): Promise<string> { await c.ed.project.flush(); const s = c.ed.project.scripts.get(path); if (s) return s.text; try { return await window.api.readProject(path); } catch (e) { throw new Say(`${path} could not be read: ${plain(e)}`); } }
/** Mistakes in a script, by line. */
const wrongs = (c: Claude, path: string, text: string) => check(text, c.ed.project.all, scriptKey(path)).map((x) => { const before = text.slice(0, x.from).split('\n'); return { level: x.level, line: before.length, column: before[before.length - 1].length + 1, text: x.text, ...(x.fix !== undefined ? { fix: `Replace "${text.slice(x.from, x.to).slice(0, 80)}" with "${x.fix.slice(0, 200)}"` } : {}) }; });
async function files(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed, pr = ed.project, q = (a.text ?? '').toLowerCase().split(/\s+/).filter(Boolean), at = a.offset ?? 0, most = a.limit ?? 100;
  if (a.action === 'list') {
    let l: { file: string; size: number; time: number; kind: string; path?: string }[];
    if (pr.info) { await pr.sweep(); l = [...pr.maps, ...pr.files].map((f) => ({ file: f.path, size: f.size, time: f.time, kind: kindOf(f.path) })); } else {
      if (a.unused) throw new Say('unused works only in a project.'); l = (await window.api.mcpMaps(ed.path)).map((f) => ({ file: f.file, path: f.path, size: f.size, time: f.time, kind: /(^|\/)instances?\//i.test(f.file) ? 'instance' : 'map' }));
    }
    if (a.unused) l = l.filter((f) => pr.unused.has(f.file)); if (a.kind) l = l.filter((f) => f.kind === a.kind); if (q.length) l = l.filter((f) => q.every((w: string) => f.file.toLowerCase().includes(w)));
    const some = l.slice(at, at + most), count: Record<string, number> = {}; for (const f of l) count[f.kind] = (count[f.kind] ?? 0) + 1;
    return { ...(pr.info ? { project: pr.info.name, folder: pr.info.root } : { project: 'This map is not in a project. These are the map files near it and in the game.' }), found: l.length, kinds: count, ...(l.length > at + some.length ? { more: `Use offset ${at + some.length} for the rest.` } : {}), files: some.map((f) => ({ file: f.file, kind: f.kind, kb: Math.max(1, Math.round(f.size / 1024)), changed: new Date(f.time).toISOString().slice(0, 16), ...(pr.unused.has(f.file) ? { unused: true } : {}), ...(f.path && !ed.path ? { path: f.path } : {}) })) };
  }
  if (a.action === 'search') {
    if (!q.length) throw new Say('search needs text.'); if (!pr.info) throw new Say('search goes through the scripts and text files of a project, and this map is not in one.');
    await pr.flush(); const want = a.text.toLowerCase(), out: { file: string; line: number; text: string }[] = []; let found = 0, skipped = 0;
    for (const f of pr.files.filter((x) => TEXT.test(x.path) && (!a.path || x.path.toLowerCase().startsWith(tidy(a.path).toLowerCase())))) { if (f.size > 2e6) { skipped++; continue; } const t = await textOf(c, f.path).catch(() => ''); t.split(/\r?\n/).forEach((s, i) => { if (s.toLowerCase().includes(want) && ++found > at && out.length < most) out.push({ file: f.path, line: i + 1, text: s.trim().slice(0, 200) }); }); }
    return { found, ...(found > at + out.length ? { more: `Use offset ${at + out.length} for the rest.` } : {}), ...(skipped ? { too_big: `${skipped} very big files were not searched.` } : {}), lines: out };
  }
  if (a.action === 'script_help') {
    const l = API.filter((x) => q.every((w: string) => `${x.of ?? ''} ${x.name} ${x.sig} ${x.help}`.toLowerCase().includes(w))).sort((x, y) => +(y.name.toLowerCase() === (a.text ?? '').toLowerCase()) - +(x.name.toLowerCase() === (a.text ?? '').toLowerCase())), some = l.slice(at, at + most);
    const extra = at ? [] : [...VALUES.map((x) => ({ name: x.name, use: x.type, help: x.help })), ...HOOKS.map((x) => ({ name: x.name, use: `function ${x.name}(${x.takes}), which the game calls`, help: x.help }))].filter((x) => q.length && q.every((w: string) => `${x.name} ${x.help}`.toLowerCase().includes(w)));
    return { found: l.length + extra.length, ...(l.length > at + some.length ? { more: `Use offset ${at + some.length} for the rest.` } : {}), functions: [...extra, ...some.map((x) => ({ name: x.name, ...(x.of ? { of: x.of } : {}), use: x.sig, help: x.help }))] };
  }
  if (!a.path) throw new Say(`${a.action} needs path.`); const { p, f } = mineAt(c, a.path);
  if (a.action === 'check') { if (!f || !/\.nut$/i.test(f.path)) throw new Say(`${p} is not a script of the project.${near(nameIn(p), pr.files.map((x) => x.path).filter((x) => /\.nut$/i.test(x)), nameIn)}`); ed.check(); const l = wrongs(c, f.path, await textOf(c, f.path)); return { file: f.path, found: l.length, problems: l.slice(at, at + most) }; }
  if (/\.vm[fx]$/i.test(f?.path ?? p)) return readMapFile(c, f && pr.info ? pr.placeOf(f.path) : a.path);
  let text: string, from = 'the project';
  if (f) { if (!TEXT.test(f.path)) return { file: f.path, kind: kindOf(f.path), bytes: f.size, note: 'Not a text file. asset_info tells about materials, models and sounds.' }; text = await textOf(c, f.path); }
  else {
    const g = p.toLowerCase(), tries = [g, 'scripts/vscripts/' + g.replace(/\.nut$/, '') + '.nut']; if (/^[a-z]:|^\/|(^|\/)\.\.(\/|$)/i.test(p)) throw new Say('Only files of the project and of the game can be read. Give the path inside them, such as scripts/vscripts/door.nut.'); if (!TEXT.test(g) && /\.\w+$/.test(g)) throw new Say('Only text files can be read: nut, vmt, txt, cfg and res.');
    let b: Uint8Array | null = null; for (const t of tries) if (!b && TEXT.test(t)) b = await window.api.read(t); if (!b) throw new Say(`Neither the project nor the game has ${p}.${near(nameIn(p), pr.files.map((x) => x.path), nameIn)}`); text = new TextDecoder('latin1').decode(b); from = 'the game. It cannot be changed; a project file at the same path is used instead of it';
  }
  const lines = text.split(/\r?\n/), start = (a.from_line ?? 1) - 1, some = lines.slice(start, start + (a.lines ?? 400)); let cut = some.length; for (let i = 0, n = 0; i < some.length; i++) if ((n += some[i].length + 1) > 60000) { cut = Math.max(1, i); break; }
  const now = some.slice(0, cut).map((s) => s.slice(0, 4000)), nut = /\.nut$/i.test(f?.path ?? p);
  return { file: f?.path ?? p, from, lines: lines.length, ...(start || cut < lines.length ? { shown: `${start + 1} to ${start + now.length}` } : {}), ...(start + now.length < lines.length ? { more: `Use from_line ${start + now.length + 1} for the rest.` } : {}), ...(nut && !start ? { functions: functionsOf(text).slice(0, 80).map((x) => `${x.name}(${x.params.join(', ')}) line ${text.slice(0, x.from).split('\n').length}`) } : {}), text: now.join('\n') };
}
/** What a map file is, in short, without opening it. */
async function readMapFile(c: Claude, path: string): Promise<unknown> {
  const v = await askedView(c, path); if ('waiting' in v) return v; await warm(c.ed, v); const p = placed(c.ed, v), es = v.d.entities(), solids = [...v.d.objects.values()].filter((o) => o.kind === 'solid'), b = emptyBox(); for (const o of v.d.objects.values()) if (o.kind === 'solid' || isInst(o)) unionBox(b, boxOf(c.ed, v, p, o));
  const x = exposed({ objects: [...v.d.objects.values()], meta: v.d.meta }), count = new Map<string, number>(); for (const e of es) count.set(classOf(e), (count.get(classOf(e)) ?? 0) + 1);
  const parms = es.filter((e) => /^func_instance_parms$/i.test(classOf(e))).flatMap((e) => e.keys.filter(([k]) => /^parm\d+$/i.test(k)).map(([, s]) => s)), way = v.path ? await wayTo(c.ed, v.path) : null;
  return { file: v.path, ...(way ? { use_as_instance: way } : {}), brushes: solids.length, entities: es.length, ...(b.min[0] <= b.max[0] ? { bounds: { min: round(b.min), max: round(b.max) } } : {}), classes: Object.fromEntries([...count].sort((q, r) => r[1] - q[1]).slice(0, 60)), ...(x.inputs.length || x.outputs.length ? { passes_in: x.inputs, passes_out: x.outputs } : {}), ...(parms.length ? { parameters: parms.slice(0, 60) } : {}), ...(p.missing.length ? { instance_files_not_found: p.missing.slice(0, 20) } : {}), next: 'find and inspect with map set to this file read its objects. paste with from_map copies them.' };
}
async function writeFile(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed, pr = ed.project; if (!pr.info) throw new Say('Scripts and other files need a project, and this map is not in one. project with action create makes one.');
  if ((a.text === undefined) === (a.replace === undefined)) throw new Say('Give either text, the whole file, or replace, the parts to change.');
  const { p, f } = mineAt(c, a.path); let path = f?.path ?? p; if (!f && /\.nut$/i.test(path) && !path.includes('/')) path = 'scripts/vscripts/' + path;
  if (!/^(scripts|materials|resource)\/.*\.(nut|vmt|txt|cfg)$/i.test(path)) throw new Say('Only nut, vmt, txt and cfg files in the scripts, materials and resource folders of the project can be written.');
  const checked = (text: string) => { ed.check(); return /\.nut$/i.test(path) ? { problems: wrongs(c, path, text).slice(0, 30) } : {}; };
  if (!f) {
    if (a.replace) throw new Say(`The project has no file ${path}.${near(nameIn(path), pr.files.map((x) => x.path), nameIn)}`); path = path.toLowerCase(); if (/[^a-z0-9_./-]/.test(path)) throw new Say('Use only letters, numbers, _ and - in the name of a new file.');
    try { await window.api.mcpCreate(pr.placeOf('project.json'), path, a.text); } catch (e) { throw new Say(plain(e)); }
    for (let i = 0; i < 60 && !pr.files.some((x) => x.path.toLowerCase() === path); i++) await wait(50); if (/\.nut$/i.test(path)) for (let i = 0; i < 40 && !pr.scripts.has(path); i++) await wait(50);
    return { done: `Made ${path}.`, file: path, ...checked(a.text), undo: 'Undo does not take back files.' };
  }
  const was = await textOf(c, path); if (was.includes('\ufffd')) throw new Say('That file has letters in an old encoding, which writing it would destroy. Leave it to the user.');
  const crlf = /\r\n/.test(was), lf = (s: string) => s.replace(/\r\n/g, '\n'); let now = lf(a.text ?? was);
  for (const [i, r] of (a.replace ?? []).entries()) { const old = lf(r.old), n = old ? now.split(old).length - 1 : 0; if (n !== 1) throw new Say(`Part ${i + 1}: that text is ${n ? `there ${n} times. Give more of the text around it` : 'not in the file. Read it again with files'}. Nothing was changed.`); now = now.replace(old, () => lf(r.new)); }
  if (crlf) now = now.replace(/\n/g, '\r\n'); if (now === was) return { done: 'The file already says that.', file: path, ...checked(now) };
  const a1 = lf(was).split('\n'), b1 = lf(now).split('\n'); let top = 0, end = 0; while (top < a1.length && a1[top] === b1[top]) top++; while (end < a1.length - top && end < b1.length - top && a1[a1.length - 1 - end] === b1[b1.length - 1 - end]) end++;
  return c.permit('write ' + JSON.stringify([path, a.text, a.replace]), { title: `Let ${c.who} change ${nameIn(path)}?`, text: [`${path}, line ${top + 1}: ${a1.length - top - end} ${a1.length - top - end === 1 ? 'line' : 'lines'} replaced by ${b1.length - top - end}.`, 'Undo in Mallet does not bring the old text back.'], yes: 'Change it' }, async () => {
    if (await textOf(c, path) !== was) throw new Say('The file changed in the meantime, so nothing was written. Read it again with files.');
    if (pr.tabs.has(path)) { pr.type(path, now); await pr.flush(); if (pr.tabs.get(path)?.unsaved) throw new Say(`${path} could not be written.${toast(ed)}`); }
    else { try { await window.api.writeProject(path, now); } catch (e) { throw new Say(`${path} could not be written: ${plain(e)}`); } const s = pr.scripts.get(path); if (s) s.text = now; }
    return { done: `Changed ${path}.`, file: path, ...checked(now), ...(was.length < 20000 ? { text_before: was } : { note: 'The old text was too long to give back.' }) };
  });
}
async function project(c: Claude, a: Args): Promise<unknown> {
  const ed = c.ed, pr = ed.project, need = () => { if (!pr.info) throw new Say('This map is not in a project. Use action create first.'); return pr.info; };
  if (a.action === 'create') {
    const g = ed.game; if (!g) throw new Say(NO_GAME); if (!a.name) throw new Say('create needs name.'); await still(c);
    const make = async (text: string, from: string | null) => { try { return await window.api.makeProject(g.mapDir, a.name, text, from); } catch (e) { throw new Say(plain(e)); } };
    if (!a.from_open_map) { const r = await make(new Doc().text(), null); return openFile(c, r.map, `Made the project in ${dirOf(r.map)}, with an empty map.`); }
    if (pr.info) throw new Say('The open map is in a project already.');
    return c.permit('project ' + a.name, { title: `Let ${c.who} turn this map into a project?`, text: [`A folder named ${a.name} is made in ${g.mapDir}, with a copy of the map as it is now and of the custom files it uses.`, `This tab then goes on in the copy. ${ed.path ? `${nameIn(ed.path)} stays as it was last saved.` : ''}`], yes: 'Make project' }, async () => { const r = await make(ed.mapText(), ed.path); await ed.adopt(r.map); return { ...await front(c, `Made the project in ${dirOf(r.map)} and copied ${r.copied} files into it. The open tab is the copy in the project now.`), ...(r.unsure ? { unsure: "Some of the copied files may be the game's own." } : {}) }; });
  }
  if (a.action === 'import') {
    if (!ed.game) throw new Say(NO_GAME); const path = a.file && whole(a.file); if (!path || !/\.(mallet|zip)$/i.test(path)) throw new Say('import needs file, the full path of a .mallet or .zip file.'); await still(c);
    return c.permit('import ' + path.toLowerCase(), { title: `Let ${c.who} import a project?`, text: [path, `It is unpacked into a new folder in ${ed.game.mapDir} and opened. Nothing is written over.`], yes: 'Import' }, async () => { let r; try { r = await window.api.importProject(path); } catch (e) { throw new Say(/ENOENT/.test(String(e)) ? `There is no file ${path}.` : plain(e)); } if (!r) throw new Say('Nothing was imported.'); return { ...await openFile(c, r.map, `Imported ${r.name} with ${r.files} files.`) as object, ...(r.left.length ? { left_out: r.left.slice(0, 40) } : {}) }; });
  }
  const info = need();
  if (a.action === 'export') {
    await pr.flush(); const to = a.file === undefined ? null : whole(a.file); if (a.file !== undefined && (!to || !/\.(mallet|zip)$/i.test(to))) throw new Say('file must be a full path that ends in .mallet or .zip. Leave it out to put it in the project folder.');
    const act = async () => { let f; try { f = await window.api.mcpExport(to); } catch (e) { throw new Say(plain(e)); } const open = ed.sheets.filter((s) => s.root === info.root && s.doc.dirty).map((s) => nameIn(s.path!)); return { done: 'Exported the project.', file: f, ...(open.length ? { note: `${open.join(', ')} ${open.length === 1 ? 'has' : 'have'} unsaved changes, which are not in it.` } : {}) }; };
    return !to || under(info.root, to) !== null ? act() : c.permit('export ' + to.toLowerCase(), { title: `Let ${c.who} export the project?`, text: [`The whole project ${info.name} is packed into a new file:`, to], yes: 'Export' }, act);
  }
  if (a.action === 'add') {
    const l = (a.files as string[] | undefined)?.map((f) => { const w = whole(f); if (!w) throw new Say(`"${f}" is not a full path.`); if (!/\.(wav|mp3|nut|vmt|vtf|mdl|vvd|vtx|phy|ani|pcf|vmf)$/i.test(w)) throw new Say(`${nameIn(w)} is not a kind of file a map uses. Use add_texture for pictures.`); return w; }); if (!l?.length) throw new Say('add needs files, full paths on this computer.');
    const act = async () => { for (const f of l) allow(f, c.who); const had = new Set(pr.files.map((f) => f.path)); let left: string[]; try { left = await window.api.addFiles(l); } catch (e) { throw new Say(/ENOENT/.test(String(e)) ? 'One of these files does not exist. Those before it in the list were added.' : plain(e)); } const n = l.length - left.length; for (let i = 0; n && i < 60 && !pr.files.some((f) => !had.has(f.path)); i++) await wait(50); return { done: `Added ${n} of ${l.length} files.`, added: pr.files.filter((f) => !had.has(f.path)).map((f) => f.path).slice(0, 60), ...(left.length ? { not_added: left, why: 'A file with that name is there already.' } : {}), note: "A material keeps the texture path it had, and a model its material paths, so check that they fit the new place." }; };
    return l.every((f) => free(ed, f, c.who)) ? act() : c.permit('add ' + l.join('|').toLowerCase(), { title: `Let ${c.who} add files to the project?`, text: [`${l.length === 1 ? 'This file is' : `${l.length} files are`} copied into ${info.name}:`, ...l.slice(0, 12), ...(l.length > 12 ? [`and ${l.length - 12} more`] : [])], yes: 'Add' }, act);
  }
  // delete
  if (!a.file) throw new Say('delete needs file, a file of the project.'); const { p, f } = mineAt(c, a.file); if (!f) throw new Say(`The project has no file ${p}.${near(nameIn(p), pr.files.map((x) => x.path), nameIn)}`);
  if (/\.vmf$/i.test(f.path) && ed.openDoc(pr.placeOf(f.path))) throw new Say('That map is open in a tab, so it is not deleted.'); if (/\.vmf$/i.test(f.path) && !f.path.includes('/') && pr.maps.length < 2) throw new Say('That is the only map of the project.');
  await pr.sweep(); const used = !pr.unused.has(f.path) && !pr.isMap(f.path);
  return c.permit('delete ' + f.path.toLowerCase(), { title: `Let ${c.who} delete ${nameIn(f.path)}?`, text: [`${f.path} goes to the Recycle Bin.`, ...(used ? ['A map of the project uses it.'] : [])], yes: 'Delete', danger: true }, async () => { try { await window.api.dropProject(f.path); } catch (e) { throw new Say(plain(e)); } if (pr.tabs.has(f.path)) pr.closeFile(info.root, f.path); for (let i = 0; i < 60 && [...pr.maps, ...pr.files].some((x) => x.path === f.path); i++) await wait(50); return { done: `${f.path} is in the Recycle Bin.` }; });
}

/** A call repeated while the user decides only waits for that. By then the files may have changed already, so it must not start over. */
let held: { sig: string; key: string } | null = null;
const calm = (name: string, f: (c: Claude, a: Args) => Promise<unknown>): Run => async (c, a) => {
  const sig = name + JSON.stringify(a); if (held?.sig === sig && c.wish?.key === held.key) return c.permit(held.key, { title: '', text: [], yes: '' }, () => {});
  const r = await f(c, a); if ((r as { waiting?: boolean } | null)?.waiting && c.wish) held = { sig, key: c.wish.key }; return r;
};
export const filesRun: Record<string, Run> = Object.fromEntries(Object.entries({ open_map: openMap, new_map: newMap, paste, instance, files, write_file: writeFile, project }).map(([k, f]) => [k, calm(k, f)]));
