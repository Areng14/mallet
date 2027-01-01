import { anglesOf, type Doc, newEntity, originOf } from './doc';
import { type EntClass, type Fgd, isBrushClass } from './fgd';
import { anglesToMat, cross, dot, len, norm, type Vec3, vecStr } from './math';
import { classOf, type Entity, keyOf, type Solid, withKey, WORLD } from './model';
import { type MadeFor, misfit } from './propuse';
import { paintReady, paints, readyPaint } from './paintmap';
import { isOverlay, readOverlay, under, writeOverlay } from './overlay';
import { fixAxes, geoOf } from './solid';

export interface Problem { level: 'error' | 'warning'; text: string; uids: number[]; fix?: { name: string; run: () => void }; /** The script it is in, and where. */ open?: { path: string; at: number } }
export interface CheckEnv { fgd: Fgd | null; hasMaterial(name: string): boolean; hasModel(name: string): boolean; missingInstance(file: string): boolean; /** Whether an instance has something in it that makes paint. */ paintsInside?(file: string): boolean; /** What a model is made for, once it is loaded. */ madeFor?(model: string): MadeFor | undefined; /** A scene of the game, null when it has none by that name, and undefined while they are being read. */ scene?(file: string): { actors: string[]; /** How many lines there are, and how many have a sound. */ lines: number; heard: number } | null | undefined; /** Whether something in an instance has this name. */ namedInside?(name: string): boolean }

/** Wall devices whose front looks along their angles. */
const FRONTED = /^(prop_indicator_panel|env_portal_laser|prop_laser_catcher|prop_wall_projector|prop_tractor_beam)$/i;
/** True when the wall is in front of it and the open air behind. */
function backwards(e: Entity, walls: Solid[]): boolean {
  const o = originOf(e), m = anglesToMat(anglesOf(e)), at = (k: number): Vec3 => [o[0] + m[0] * k, o[1] + m[4] * k, o[2] + m[8] * k];
  const inside = (p: Vec3) => walls.some((s) => { const g = geoOf(s); return g.valid && g.planes.every((q) => dot(q.n, p) <= q.d + 0.01); });
  return inside(at(4)) && !inside(at(-4)) && !inside(at(-24));
}
/** Things that are in the same place as an equal thing, leaving out the first of each. Terrain is left alone. */
export function doubles(d: Doc, solids: Solid[], ents: Entity[]): number[] {
  const seen = new Set<string>(), out: number[] = [], r = (x: number) => Math.round(x * 10) / 10 + 0, twice = (k: string) => { if (seen.has(k)) return true; seen.add(k); return false; };
  for (const s of solids) { if (s.parent !== WORLD || s.sides.some((x) => x.disp)) continue; const g = geoOf(s); if (g.valid && twice(g.verts.map((v) => v.map(r).join(' ')).sort().join())) out.push(s.uid); }
  for (const e of ents) if (!d.kids.has(e.uid) && keyOf(e, 'origin') && !/^info_overlay/i.test(classOf(e)) && twice([originOf(e).map(r).join(' '), ...e.keys.filter(([k]) => !/^(origin|hammerid|targetname)$/i.test(k)).map(([k, v]) => k.toLowerCase() + ' ' + v).sort(), ...e.outputs.map((o) => [o.name, o.target, o.input, o.param, o.delay, o.times].join())].join('\n'))) out.push(e.uid);
  return out;
}
export function findProblems(d: Doc, env: CheckEnv): Problem[] {
  const out: Problem[] = [], ents: Entity[] = [], solids: Solid[] = [], solidIds = new Map<number, number>(), entIds = new Map<number, number>();
  const dupes: number[] = [], badMat = new Map<string, number[]>(), badModel = new Map<string, number[]>();
  const names = new Map<string, Entity[]>(), fixups: string[] = [];
  for (const o of d.objects.values()) {
    if (o.kind === 'solid') { solids.push(o); if (solidIds.has(o.id)) dupes.push(o.uid); solidIds.set(o.id, o.uid); }
    else {
      ents.push(o);
      if (entIds.has(o.id)) dupes.push(o.uid);
      entIds.set(o.id, o.uid);
      const n = keyOf(o, 'targetname')?.toLowerCase(), c = classOf(o).toLowerCase();
      if (n) (names.get(n) ?? names.set(n, []).get(n)!).push(o);
      (names.get(c) ?? names.set(c, []).get(c)!).push(o);
      if (c === 'func_instance' && n) fixups.push(n);
    }
  }
  if (!paintReady(d.meta.world)) {
    const l = ents.filter((e) => paints(e) || (/^func_instance$/i.test(classOf(e)) && !!env.paintsInside?.(keyOf(e, 'file') ?? '')));
    if (l.length) out.push({ level: 'error', text: 'Paint is off in the map properties, so the game can close when paint flies.', uids: l.map((e) => e.uid), fix: { name: 'Turn on', run: () => d.edit('Turn on paint', (t) => { t.meta = { ...t.meta, world: readyPaint(t.meta.world) }; }) } });
  }
  const lays = ents.filter(isOverlay);
  if (lays.length) {
    const ids = new Set<number>(); for (const s of solids) for (const x of s.sides) ids.add(x.id);
    for (const e of lays) { const w = readOverlay(e); if (!w || w.sides.some((x) => ids.has(x))) continue; const l = under(w, d); out.push({ level: 'warning', text: 'An overlay is not on any surface, so the game will not draw it.', uids: [e.uid], fix: l.length ? { name: 'Attach', run: () => d.edit('Attach overlay', (t) => t.set(writeOverlay(t.get(e.uid) as Entity, { ...w, sides: l }))) } : { name: 'Delete', run: () => d.edit('Delete overlay', (t) => t.remove(e.uid)) } }); }
  }
  for (const s of solids) {
    const g = geoOf(s);
    if (!g.valid) out.push({ level: 'error', text: `Brush ${s.id} has an impossible shape.`, uids: [s.uid], fix: { name: 'Delete', run: () => d.edit('Delete broken brush', (t) => t.remove(s.uid)) } });
    if (s.sides.some((x, i) => { const t = cross(x.u.axis, x.v.axis); return g.faces[i].length && (len(t) < 0.01 || Math.abs(dot(norm(t), g.planes[i].n)) < 0.01); }))
      out.push({ level: 'warning', text: `Brush ${s.id} has a smeared texture.`, uids: [s.uid], fix: { name: 'Realign', run: () => d.edit('Realign texture', (t) => t.set({ ...s, sides: s.sides.map(fixAxes) })) } });
    for (const x of s.sides) if (!env.hasMaterial(x.material)) { const l = badMat.get(x.material.toLowerCase()) ?? []; if (l[l.length - 1] !== s.uid) l.push(s.uid); badMat.set(x.material.toLowerCase(), l); }
    if (s.parent !== WORLD && s.sides.some((x) => x.disp)) out.push({ level: 'error', text: `Brush ${s.id} is a displacement inside an entity, which will not compile.`, uids: [s.uid], fix: { name: 'Move to world', run: () => d.edit('Move to world', (t) => t.set({ ...s, parent: WORLD })) } });
  }
  const twice = doubles(d, solids, ents); if (twice.length) out.push({ level: 'warning', text: twice.length === 1 ? 'Something lies exactly on top of its own copy.' : `${twice.length} things lie exactly on top of their own copies.`, uids: twice, fix: { name: twice.length === 1 ? 'Delete the copy' : 'Delete the copies', run: () => d.edit('Delete doubles', (t) => twice.forEach((u) => t.remove(u))) } });
  for (const [m, u] of badMat) out.push({ level: 'warning', text: `Material not found: ${m}`, uids: u });
  if (dupes.length) out.push({ level: 'warning', text: `${dupes.length} objects share an id with another object.`, uids: dupes, fix: { name: 'Renumber', run: () => d.edit('Renumber ids', (t) => dupes.forEach((u) => { const o = t.get(u); if (o) t.set({ ...o, id: d.nextId++ }); })) } });
  const wrong = new Map<string, { why: string; use: string; cls: string; label: string; uids: number[] }>();
  const silent = new Map<string, Entity[]>(); let walls: Solid[] | null = null; const cls = (e: Entity): EntClass | undefined => env.fgd?.classes.get(classOf(e).toLowerCase());
  for (const e of ents) {
    const c = cls(e), n = classOf(e), label = keyOf(e, 'targetname') ? `${keyOf(e, 'targetname')} (${n})` : n;
    if (env.fgd && !c) out.push({ level: 'warning', text: `Unknown entity class: ${n || 'none'}`, uids: [e.uid] });
    if (isBrushClass(c) && !d.kids.has(e.uid)) out.push({ level: 'error', text: `${label} has no brushes.`, uids: [e.uid], fix: { name: 'Delete', run: () => d.edit('Delete empty entity', (t) => t.remove(e.uid)) } });
    if (FRONTED.test(n) && backwards(e, walls ??= solids.filter((s) => (s.parent === WORLD || classOf(d.objects.get(s.parent) as Entity) === 'func_detail') && !s.sides.some((x) => /^tools[\\/]tools(?!nodraw|black|blocklight)/i.test(x.material))))) out.push({ level: 'warning', text: `${label} faces into the wall, so only its back shows.`, uids: [e.uid], fix: { name: 'Turn around', run: () => d.edit('Turn around', (t) => { const [a, b, c] = anglesOf(e); t.set(withKey(t.get(e.uid) as Entity, 'angles', vecStr([a ? -a : 0, (b + 180) % 360, c ? -c : 0]))); }) } });
    if (n === 'func_instance') { const f = keyOf(e, 'file'); if (!f) out.push({ level: 'warning', text: `${label} has no map file set.`, uids: [e.uid] }); else if (env.missingInstance(f)) out.push({ level: 'error', text: `Instance file not found: ${f}`, uids: [e.uid] }); }
    // Properties that name another entity. A class name will do for some of them.
    for (const p of c?.props ?? []) {
      if (!/^(target_destination|target_name_or_class|filterclass)$/.test(p.type)) continue; const v = (keyOf(e, p.name) ?? '').split(',')[0].trim(), t = v.toLowerCase();
      if (!t || t === '0' || /^[!@$]/.test(t) || t.includes('*') || names.has(t) || env.fgd?.classes.has(t) || fixups.some((f) => t.startsWith(f + '-') || t.endsWith('-' + f))) continue;
      out.push({ level: 'warning', text: `${label}: ${p.label} is "${v}", which does not exist.`, uids: [e.uid] });
    }
    if (/^logic_choreographed_scene$/i.test(n)) {
      const f = keyOf(e, 'scenefile')?.trim(), s = f ? env.scene?.(f) : undefined, who = (s?.heard ? s.actors : []).filter((a) => !/^(!|player$)/i.test(a) && !names.has(a.toLowerCase()) && !env.namedInside?.(a));
      if (s === null) out.push({ level: 'error', text: `${label} stays silent, because the game has no scene named ${f}. Use an ambient_generic for your own voice lines.`, uids: [e.uid] });
      else if (s && s.lines && !s.heard) out.push({ level: 'warning', text: `${label} stays silent, because the game has no sound for what it says.`, uids: [e.uid] });
      for (const a of who) { const l = silent.get(a) ?? []; l.push(e); silent.set(a, l); }
    }
    const model = keyOf(e, 'model');
    if (model && /\.mdl$/i.test(model) && !env.hasModel(model)) { const k = model.toLowerCase(); (badModel.get(k) ?? badModel.set(k, []).get(k)!).push(e.uid); }
    const made = model && /^prop_(static|dynamic|physics)$/i.test(n) ? env.madeFor?.(model) : undefined, bad = made && misfit(n, made);
    if (bad) { const k = `${n.toLowerCase()} ${bad.use} ${bad.why}`, l = wrong.get(k); if (l) l.uids.push(e.uid); else wrong.set(k, { ...bad, cls: n, label, uids: [e.uid] }); }
    for (const o of e.outputs) {
      const t = o.target.toLowerCase().trim();
      if (!t) { out.push({ level: 'warning', text: `${label}: ${o.name} has no target.`, uids: [e.uid] }); continue; }
      // Names built at run time or living inside an instance cannot be checked here.
      if (/^[!@$]/.test(t) || t.includes('*') || o.name.startsWith('instance:') || o.input.startsWith('instance:') || fixups.some((f) => t.startsWith(f + '-') || t.endsWith('-' + f))) continue;
      const hit = names.get(t);
      if (!hit) { out.push({ level: 'warning', text: `${label}: ${o.name} fires ${o.input} at "${o.target}", which does not exist.`, uids: [e.uid] }); continue; }
      const known = hit.map(cls).filter((x): x is EntClass => !!x);
      const any = /^(kill|killhierarchy|addoutput|fireuser[1-4]|use|setparent\w*|clearparent|runscript\w*|callscriptfunction|playscript\w*|disabledraw|enabledraw|skin|color|alpha|onproxyrelay\d*)$/i;
      if (known.length === hit.length && known.length && !any.test(o.input) && !known.some((k) => k.inputs.some((i) => i.name.toLowerCase() === o.input.toLowerCase())))
        out.push({ level: 'warning', text: `${label}: ${o.target} has no input named ${o.input || '(empty)'}.`, uids: [e.uid] });
    }
  }
  for (const [a, l] of silent) out.push({ level: 'error', text: `${l.length === 1 ? 'A scene stays' : `${l.length} scenes stay`} silent, because nothing in the map is named ${a}.`, uids: l.map((e) => e.uid), fix: { name: 'Add speaker', run: () => d.edit('Add speaker', (t) => { const o = originOf(l[0]); t.sel = new Set([t.add(newEntity([['classname', 'generic_actor'], ['targetname', a], ['origin', vecStr([o[0], o[1], o[2] + 32])], ['angles', '0 0 0'], ['model', 'models/editor/axis_helper.mdl'], ['hull_name', 'TINY_HULL'], ['rendermode', '10'], ['solid', '0'], ['spawnflags', '516']])).uid]); }) } });
  for (const w of wrong.values()) out.push({ level: 'error', text: w.uids.length === 1 ? `The game removes ${w.label}, because ${w.why}.` : `The game removes ${w.uids.length} ${w.cls} entities, because ${w.why.replace('its model is', 'their models are')}.`, uids: w.uids, fix: { name: 'Change class', run: () => d.edit('Change prop class', (t) => { for (const u of w.uids) { const o = t.get(u); if (o?.kind === 'entity') t.set(withKey(o, 'classname', w.use)); } }) } });
  for (const [m, u] of badModel) out.push({ level: 'warning', text: `Model not found: ${m}`, uids: u });
  if (d.objects.size && !ents.some((e) => /^info_player|^info_coop_spawn/.test(classOf(e))) && !ents.some((e) => classOf(e) === 'func_instance')) out.push({ level: 'warning', text: 'There is no player start.', uids: [] });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}
