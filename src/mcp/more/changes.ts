// What changed in the map, going back and forth through it, and the Problems panel.
import { Doc } from '../../core/doc';
import { classOf, keyOf, type Obj, type Output, WORLD } from '../../core/model';
import { hiddenIn } from '../../core/gates';
import { geoOf } from '../../core/solid';
import type { Problem } from '../../core/check';
import { type Claude, near, round, type Run } from '../host';
import { Say } from '../say';
import { joined } from './entities';

type Step = Doc['undoSteps'][number];
const line = (o: Output) => `${o.name} > ${o.target} ${o.input}${o.param ? ` (${o.param})` : ''}${Number(o.delay) ? ` after ${o.delay} s` : ''}`, cut = (v: string) => (v.length > 160 ? v.slice(0, 160) + '...' : v);
const what = (o: Obj) => (o.kind === 'solid' ? `brush #${o.id}` : `${keyOf(o, 'targetname') ? keyOf(o, 'targetname') + ' ' : ''}(${classOf(o)} #${o.id})`);
const NEAR = 0.01, close = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < NEAR);
function keysDiff(a: [string, string][], b: [string, string][]) {
  const l: Record<string, string> = {}, m = (x: [string, string][]) => new Map(x.map(([k, v]) => [k.toLowerCase(), v])), p = m(a), q = m(b);
  for (const [k, v] of p) if (!q.has(k)) l[k] = `removed, was "${cut(v)}"`; else if (q.get(k) !== v && !close(v.trim().split(/\s+/).map(Number), q.get(k)!.trim().split(/\s+/).map(Number))) l[k] = `"${cut(v)}" to "${cut(q.get(k)!)}"`;
  for (const [k, v] of q) if (!p.has(k)) l[k] = `added, "${cut(v)}"`;
  return Object.keys(l).length ? l : null;
}
/** What is different between two states of one object, or null when nothing a map maker cares about is. */
function differs(a: Obj, b: Obj): object | null {
  const r: Record<string, unknown> = {};
  if (a.kind === 'entity' && b.kind === 'entity') {
    const k = keysDiff(a.keys, b.keys); if (k) r.keys = k;
    const p = a.outputs.map(line), q = b.outputs.map(line), gone = p.filter((x) => !q.includes(x)), more = q.filter((x) => !p.includes(x));
    if (gone.length) r.outputs_removed = gone.slice(0, 20).map(cut); if (more.length) r.outputs_added = more.slice(0, 20).map(cut);
  } else if (a.kind === 'solid' && b.kind === 'solid') {
    const p = geoOf(a), q = geoOf(b), mats = (o: typeof a) => o.sides.map((s) => s.material.toLowerCase()).sort().join('|');
    if (!close(p.box.min, q.box.min) || !close(p.box.max, q.box.max)) { r.was = { min: round(p.box.min), max: round(p.box.max) }; r.is = { min: round(q.box.min), max: round(q.box.max) }; }
    else if (a.sides.length !== b.sides.length || p.verts.length !== q.verts.length || p.verts.some((v) => !q.verts.some((w) => close(v, w)))) r.shape = 'changed';
    if (mats(a) !== mats(b)) r.materials = `${[...new Set(a.sides.map((s) => s.material.toLowerCase()))].join(', ')} to ${[...new Set(b.sides.map((s) => s.material.toLowerCase()))].join(', ')}`;
    else if (a.sides.length === b.sides.length && a.sides.some((s, i) => { const t = b.sides[i]; return !close([...s.u.axis, s.u.shift, s.u.scale, ...s.v.axis, s.v.shift, s.v.scale], [...t.u.axis, t.u.shift, t.u.scale, ...t.v.axis, t.v.shift, t.v.scale]); })) r.texture_position = 'changed';
    if (a.sides.some((s, i) => JSON.stringify(s.disp ?? null) !== JSON.stringify(b.sides[i]?.disp ?? null))) r.terrain = 'changed';
  }
  if (a.ed.shown !== b.ed.shown) r.hidden_in_file = !b.ed.shown;
  return Object.keys(r).length ? r : null;
}
const tally = (l: Step['changes']) => { const n = { added: 0, changed: 0, removed: 0 }; for (const [, a, b] of l) if (!a && b) n.added++; else if (a && !b) n.removed++; else if (a && b) n.changed++; return Object.fromEntries(Object.entries(n).filter(([, v]) => v)); };

/** The newest step each app had seen when it last asked. */
const looked = new WeakMap<object, Map<string, Step | null>>();
const byAi = (c: Claude, s: Step) => c.own.has(s);

export const changesRun: Record<string, Run> = {
  history(c, a) {
    const d = c.d, all = [...d.undoSteps, ...[...d.redoSteps].reverse()], at = d.undoSteps.length, row = (s: Step, i: number) => ({ step: i + 1, name: s.name, by: byAi(c, s) ? 'AI' : 'user', ...tally(s.changes), seconds_ago: Math.max(0, Math.round((Date.now() - s.time) / 1000)), ...(i >= at ? { undone: true } : {}) });
    const seen = looked.get(d) ?? looked.set(d, new Map()).get(d)!, last = seen.get(c.who); seen.set(c.who, d.lastStep);
    if (a.step !== undefined) {
      const s = all[a.step - 1]; if (!s) throw new Say(`There is no step ${a.step}. ${all.length ? `They go from 1 to ${all.length}.` : 'Nothing has been changed yet.'}`);
      const l = s.changes, from = a.offset ?? 0, some = l.slice(from, from + (a.limit ?? 40)), world = keysDiff(s.meta[0].world, s.meta[1].world);
      return { ...row(s, a.step - 1), objects: some.map(([, p, q]) => (!p && q ? { added: what(q) } : p && !q ? { removed: what(p) } : p && q ? { changed: what(q), ...(p.kind === q.kind ? differs(p, q) ?? { note: 'Only its place in groups, visgroups or the file.' } : {}) } : {})), ...(l.length > from + some.length ? { not_shown: l.length - from - some.length } : {}), ...(world ? { map_properties: world } : {}) };
    }
    let start = 0, note = '';
    if (a.since) {
      const s = a.since === 'save' ? d.savedStep : last;
      if (a.since === 'last_look' && last === undefined) note = 'This is your first look at the history of this map, so all of it is listed.';
      else if (s) { const i = all.indexOf(s); if (i < 0) note = `That point was undone and replaced by other changes, so all steps are listed.${a.since === 'save' ? ' Use compare to see what differs from the file.' : ''}`; else start = i + 1; }
    }
    const list = all.map(row).slice(start), end = list.length - (a.offset ?? 0), some = list.slice(Math.max(0, end - (a.limit ?? 40)), Math.max(0, end)), saved = d.savedStep ? all.indexOf(d.savedStep) + 1 : 0;
    return { now_at_step: at, ...(saved > 0 || !d.savedStep ? { saved_at_step: saved } : { saved_at_step: 'a state that was undone and replaced' }), unsaved_changes: d.dirty, ...(note ? { note } : {}), steps: some, ...(list.length > some.length ? { not_shown: list.length - some.length } : {}) };
  },
  undo(c, a) {
    const d = c.d, names: string[] = []; let stopped = '';
    if (a.to_step !== undefined) {
      if (a.steps !== undefined || a.redo !== undefined) throw new Say('Give to_step alone, without steps or redo.');
      const at = d.undoSteps.length, most = at + d.redoSteps.length, to = a.to_step; if (to > most) throw new Say(`There is no step ${to}. The last is ${most}.`); if (to === at) throw new Say(`The map is at step ${at} already.`);
      const back = to < at, way = back ? d.undoSteps.slice(to).reverse() : d.redoSteps.slice(d.redoSteps.length - (to - at)).reverse(), user = way.filter((s) => !byAi(c, s));
      if (user.length && !a.include_user) throw new Say(`Nothing was done, because ${user.length} of the ${way.length} changes on the way ${user.length === 1 ? 'was' : 'were'} made by the user: ${user.slice(0, 5).map((s) => `"${s.name}"`).join(', ')}${user.length > 5 ? ' and more' : ''}. Only use include_user if they asked for it.`);
      for (const _ of way) names.push(back ? d.undo()! : d.redo()!);
      return { [back ? 'undone' : 'put_back']: names.slice(0, 60), ...(names.length > 60 ? { not_shown: names.length - 60 } : {}), now_at_step: d.undoSteps.length };
    }
    const n = a.steps ?? 1, stack = a.redo ? d.redoSteps : d.undoSteps;
    for (let i = 0; i < n; i++) {
      const s = stack[stack.length - 1]; if (!s) { stopped = `There is nothing ${names.length ? 'more ' : ''}to ${a.redo ? 'redo' : 'undo'}.`; break; }
      if (!a.include_user && !byAi(c, s)) { stopped = `The next change, "${s.name}", was made by the user, so it was left alone. Only use include_user if they asked for it.`; break; }
      names.push(a.redo ? d.redo()! : d.undo()!);
    }
    if (!names.length) throw new Say(stopped);
    return { [a.redo ? 'put_back' : 'undone']: names, ...(stopped ? { note: stopped } : {}) };
  },
  async compare(c, a) {
    const ed = c.ed, old = a.with === 'previous', path = ed.path; if (!path) throw new Say('This map has never been saved, so there is no file to compare it with. history lists its changes.');
    const doc = c.d, file = old ? path.replace(/\.vmf$/i, '.vmx') : path, got = await window.api.readMap(file).catch(() => null); if (!got) throw new Say(old ? 'There is no earlier version beside the map. Mallet makes one, ending in .vmx, each time the map is saved over.' : 'The saved file could not be read. It may have been moved or deleted.');
    if (c.d !== doc) throw new Say('The user switched to another map just now. Try again.');
    // Both go through the same reader, so only real differences are left.
    let was: Doc; try { was = Doc.load(got.text); } catch { throw new Say('That file is not a readable map.'); }
    const now = Doc.load(doc.text()), key = (o: Obj) => `${o.kind} ${o.id}`, twice = (d: Doc) => { const n = new Map<string, Obj[]>(); for (const o of d.objects.values()) (n.get(key(o)) ?? n.set(key(o), []).get(key(o))!).push(o); return n; }, p = twice(was), q = twice(now);
    const added: string[] = [], removed: string[] = [], changed: object[] = []; let shared = 0;
    for (const [k, l] of q) { const m = p.get(k) ?? []; if (l.length > 1 || m.length > 1) shared++; l.forEach((o, i) => { const b = m[i]; if (!b) { added.push(what(o)); return; } const x = differs(b, o), up = o.kind === 'solid' && b.kind === 'solid' && (o.parent === WORLD) !== (b.parent === WORLD); if (x || up) changed.push({ object: what(o), ...x, ...(up ? { part_of: o.kind === 'solid' && o.parent !== WORLD ? what(now.objects.get(o.parent)!) : 'the world now' } : {}) }); }); }
    for (const [k, l] of p) for (const o of l.slice(q.get(k)?.length ?? 0)) removed.push(what(o));
    const most = a.limit ?? 60, few = <T,>(l: T[]) => l.slice(0, most), world = keysDiff(was.meta.world, now.meta.world);
    return { compared_with: file, from_there_to_now: { added: added.length, removed: removed.length, changed: changed.length }, ...(added.length ? { added: few(added) } : {}), ...(removed.length ? { removed: few(removed) } : {}), ...(changed.length ? { changed: few(changed) } : {}), ...(world ? { map_properties: world } : {}), ...(!added.length && !removed.length && !changed.length && !world ? { same: 'Nothing differs in brushes, entities or map properties.' } : {}), ...(shared ? { note: `${shared} numbers are shared by several objects, so those were compared in file order.` } : {}), ...(Math.max(added.length, removed.length, changed.length) > most ? { more: `Each list is cut at ${most}. Raise limit to see more.` } : {}) };
  },
  problems(c, a) {
    const ed = c.ed, d = c.d; ed.check(); const notes: string[] = []; let fixed: string | string[] | undefined;
    if ([a.fix, a.fix_all, a.fix_kind].filter(Boolean).length > 1) throw new Say('Give only one of fix, fix_all and fix_kind.');
    if (a.object !== undefined && !a.fix) throw new Say('object goes with fix.');
    const kept = (p: Problem) => p.uids.some((u) => ed.isLocked(u)) ? 'locked' : p.uids.some((u) => { const o = d.objects.get(u); return !!o && hiddenIn(d, o.kind === 'solid' ? o.parent : u); }) ? 'gate' : '';
    if (a.fix) {
      let l = ed.problems.filter((x) => x.text === a.fix); if (!l.length) throw new Say(`No problem has exactly that text now.${near(a.fix, ed.problems.map((x) => x.text))}`);
      if (a.object !== undefined) { l = l.filter((p) => p.uids.some((u) => d.objects.get(u)?.id === a.object)); if (!l.length) throw new Say(`No problem with that text is about object ${a.object}.`); }
      const p = l.find((x) => x.fix); if (!p) throw new Say('That problem has no built-in fix. Change the objects it names instead.');
      const k = kept(p); if (k) throw new Say(k === 'locked' ? 'The user locked an object this would change. Ask them before unlocking it.' : 'This is about the inside of a logic gate. Change the gate with the gate tool instead.');
      if (l.length > 1) notes.push(`${l.length} problems have that text, and the first was fixed. Use object to pick another.`);
      const name = p.fix!.name; joined(c, name, () => p.fix!.run()); fixed = name; ed.check();
    } else if (a.fix_all || a.fix_kind) {
      const want = (p: Problem) => !!p.fix && (!a.fix_kind || p.fix.name === a.fix_kind), skipped = ed.problems.filter((p) => want(p) && kept(p)).length, did: string[] = [];
      // A fix may hold the object as it was when it was found, so each is touched once before looking again.
      const go = () => { for (let turn = 0; turn < 5; turn++) { const touched = new Set<number>(), l = ed.problems.filter((p) => want(p) && !kept(p)); if (!l.length) break; for (const p of l) { if (p.uids.some((u) => touched.has(u) || !d.objects.has(u))) continue; p.uids.forEach((u) => touched.add(u)); p.fix!.run(); did.push(`${p.fix!.name}: ${p.text}`); } ed.check(); } };
      if (!ed.problems.some((p) => want(p) && !kept(p))) throw new Say(skipped ? 'Everything that could be fixed is locked by the user or inside a logic gate.' : `There is nothing with ${a.fix_kind ? `the fix "${a.fix_kind}"` : 'a built-in fix'}.`);
      joined(c, a.fix_kind ? `Fix problems: ${a.fix_kind}` : 'Fix problems', go); fixed = [...did.slice(0, 60), ...(did.length > 60 ? [`and ${did.length - 60} more`] : [])]; ed.check();
      if (skipped) notes.push(`${skipped} left alone, because the user locked them or they are inside a logic gate.`);
    }
    const near_ = a.target !== undefined && !fixed ? c.d.leaves(c.resolve(a.target).map((o) => o.uid)) : null, words = (a.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const all = ed.problems, l = all.filter((p) => (!a.level || p.level === a.level) && (!near_ || p.uids.some((u) => near_.has(u))) && words.every((w: string) => p.text.toLowerCase().includes(w))), from = a.offset ?? 0, some = l.slice(from, from + (a.limit ?? 60));
    const row = (s: { path: string; at: number }) => ({ path: s.path, line: (ed.project.scripts.get(s.path)?.text ?? '').slice(0, s.at).split('\n').length });
    return { ...(fixed ? { fixed } : {}), ...(notes.length ? { notes } : {}), errors: all.filter((p) => p.level === 'error').length, warnings: all.filter((p) => p.level === 'warning').length, ...(l.length !== all.length ? { matching: l.length } : {}), ...(l.length > from + some.length ? { not_shown: l.length - from - some.length } : {}), problems: some.map((p) => ({ level: p.level, text: p.text, objects: p.uids.slice(0, 10).map((u) => d.objects.get(u)?.id).filter(Boolean), ...(p.uids.length > 10 ? { object_count: p.uids.length } : {}), ...(p.open ? { script: row(p.open) } : {}), ...(p.fix ? { fix: p.fix.name } : {}) })) };
  },
};
