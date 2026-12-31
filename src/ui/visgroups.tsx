import { useMemo, useState } from 'react';
import { Ellipsis, Plus } from 'lucide-react';
import { autoGroups, autoKey } from '../core/autovis';
import { type Visgroup, WORLD } from '../core/model';
import { change, drop, flat, idsOf, parentOf, purge, under } from '../core/visgroups';
import type { Editor } from '../view/editor';
import { Button, Field, MenuButton } from './kit';

const rnd = () => 80 + Math.floor(Math.random() * 170);
/** Makes a group and puts these objects in it. */
export function newVisgroup(ed: Editor, uids: Iterable<number>, parent: number | null = null) {
  ed.doc.edit('New visgroup', (t) => {
    const id = Math.max(0, ...flat(t.meta.visgroups).map(([g]) => g.id)) + 1, all = [...t.meta.visgroups, { id, name: `Visgroup ${id}`, color: `${rnd()} ${rnd()} ${rnd()}`, kids: [] }];
    t.meta = { ...t.meta, visgroups: parent === null ? all : under(all, id, parent) }; for (const u of uids) { const o = t.get(u); if (o) t.set({ ...o, ed: { ...o.ed, visgroups: [...o.ed.visgroups, id] } }); }
  });
}
/** Adds objects to a group, or takes them out. What goes into a hidden group is hidden too. */
export function assign(ed: Editor, uids: number[], g: Visgroup, on: boolean) {
  const m = ed.members(g).filter((u) => !uids.includes(u)), dark = m.length > 0 && m.every((u) => !ed.doc.objects.get(u)!.ed.shown), out = new Set(idsOf(g));
  ed.doc.edit(on ? 'Add to visgroup' : 'Remove from visgroup', (t) => { for (const u of uids) { const o = t.get(u); if (!o) continue; const v = o.ed.visgroups.filter((x) => (on ? x !== g.id : !out.has(x))); t.set({ ...o, ed: { ...o.ed, visgroups: on ? [...v, g.id] : v, shown: on && dark ? false : o.ed.shown } }); if (on && dark) for (const k of ed.doc.kids.get(u) ?? []) { const s = t.get(k)!; t.set({ ...s, ed: { ...s.ed, shown: false } }); } } });
}
const tops = (ed: Editor, m: number[]) => m.filter((u) => { const o = ed.doc.objects.get(u); return o && (o.kind === 'entity' || o.parent === WORLD); });

function Check({ on, some, label, set }: { on: boolean; some: boolean; label: string; set(v: boolean): void }) { return <input type="checkbox" aria-label={label} checked={on} ref={(e) => { if (e) e.indeterminate = some && !on; }} onChange={(e) => set(e.target.checked)} />; }

export function Visgroups({ ed }: { ed: Editor }) {
  const d = ed.doc, [auto, setAuto] = useState(false), [more, setMore] = useState(false), [open, setOpen] = useState<number | null>(null), [drag, setDrag] = useState<number | null>(null), [onto, setOnto] = useState<number | null>(null);
  const tree = d.meta.visgroups, rows = flat(tree), sel = [...d.leaves()], write = (name: string, f: (l: Visgroup[]) => Visgroup[]) => d.edit(name, (t) => { t.meta = { ...t.meta, visgroups: f(t.meta.visgroups) }; });
  const show = (g: Visgroup, on: boolean) => d.edit((on ? 'Show ' : 'Hide ') + g.name, (t) => { const m = new Set(ed.members(g)); for (const u of [...m]) for (const k of d.kids.get(u) ?? []) m.add(k); for (const u of m) { const o = t.get(u); if (o) t.set({ ...o, ed: { ...o.ed, shown: on }, hidden: false }); } });
  // Objects that nothing else hides come back when their group goes.
  const remove = (g: Visgroup) => d.edit('Delete visgroup', (t) => { t.meta = { ...t.meta, visgroups: drop(t.meta.visgroups, g.id) }; for (const o of d.objects.values()) if (o.ed.visgroups.includes(g.id)) { const v = o.ed.visgroups.filter((x) => x !== g.id); t.set({ ...o, ed: { ...o.ed, visgroups: v, shown: v.length ? o.ed.shown : true } }); if (!v.length) for (const k of d.kids.get(o.uid) ?? []) { const s = t.get(k)!; if (!s.ed.visgroups.length) t.set({ ...s, ed: { ...s.ed, shown: true } }); } } });
  const used = useMemo(() => { const s = new Set<number>(); for (const o of d.objects.values()) for (const v of o.ed.visgroups) s.add(v); return s; }, [d, d.version]), spare = flat(purge(tree, used)).length < rows.length;
  const groups = useMemo(() => (auto ? autoGroups(d, ed.lib.fgd) : []), [auto, d, d.version, ed.lib.fgd]), parents = [...new Set(groups.map((g) => g.parent))];
  const hide = (keys: string[], on: boolean) => { const s = new Set(ed.autoOff); for (const k of keys) if (on) s.delete(k); else s.add(k); ed.setAutoOff(s); };
  return <section className="visbox">
    <div className="visbar"><div className="tabs" role="tablist" aria-label="Visgroups"><button role="tab" aria-selected={!auto} title="Named sets of objects you can hide together. Hidden ones are left out when you compile." onClick={() => setAuto(false)}>Visgroups</button><button role="tab" aria-selected={auto} title="Everything sorted by what it is. Hiding here only changes what you see, not what is compiled." onClick={() => setAuto(true)}>Auto</button></div>
      <MenuButton className="btn square plain small" align="right" aria-label="Visgroup actions" title="Visgroup actions" open={more} setOpen={setMore} items={auto ? [{ name: 'Show everything', off: !ed.autoOff.size, run: () => ed.setAutoOff(new Set()) }] : [{ name: 'New from selection', off: !sel.length, run: () => newVisgroup(ed, sel) }, { name: 'New empty visgroup', run: () => newVisgroup(ed, []) }, null, { name: 'Remove empty visgroups', off: !spare, run: () => write('Remove empty visgroups', (l) => purge(l, used)) }]}><Ellipsis size={16} aria-hidden /></MenuButton></div>
    {auto ? <div className="visl">{parents.map((p) => { const l = groups.filter((g) => g.parent === p), keys = l.map(autoKey), off = keys.filter((k) => ed.autoOff.has(k)).length; return <div key={p}>
      <div className="check"><Check label={`Show ${p}`} on={!off} some={off < keys.length} set={(v) => hide(keys, v)} /><button type="button" className="visname" title={`Select ${p}`} onClick={() => ed.goTo(tops(ed, [...new Set(l.flatMap((g) => g.uids))]))}>{p}</button></div>
      {l.map((g) => <div key={g.name} className="check" style={{ paddingLeft: 24 }}><Check label={`Show ${g.name}`} on={!ed.autoOff.has(autoKey(g))} some={false} set={(v) => hide([autoKey(g)], v)} /><button type="button" className="visname" title={`Select ${g.name}`} onClick={() => ed.goTo(g.uids)}>{g.name}</button><span className="count">{g.uids.length.toLocaleString()}</span></div>)}</div>; })}{!parents.length && <p className="none">None found.</p>}</div>
    : rows.length ? <div className="visl" onDragOver={(e) => { if (drag !== null) e.preventDefault(); }} onDrop={() => { if (drag !== null) write('Move visgroup', (l) => under(l, drag, onto)); setDrag(null); setOnto(null); }}>{rows.map(([g, n]) => {
      const m = ed.members(g), lit = m.filter((u) => d.objects.get(u)!.ed.shown).length, up = parentOf(tree, g.id), kin = up ? up.kids : tree, prev = kin[kin.findIndex((x) => x.id === g.id) - 1];
      return <div key={g.id} className="check" data-onto={onto === g.id || undefined} style={{ paddingLeft: n * 24 }} onContextMenu={(e) => { e.preventDefault(); setOpen(g.id); }} onDragOver={(e) => { if (drag === null) return; e.preventDefault(); e.stopPropagation(); if (onto !== g.id && drag !== g.id) setOnto(g.id); }} onDragLeave={() => setOnto(null)}>
        <span className="visgrip" draggable title="Drag onto another visgroup to put it inside" onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', g.name); setDrag(g.id); }} onDragEnd={() => { setDrag(null); setOnto(null); }} />
        <Check label={`Show ${g.name}`} on={lit === m.length} some={lit > 0} set={(v) => show(g, v)} /><Field className="quiet" aria-label="Visgroup name" value={g.name} onCommit={(v) => v && write('Rename visgroup', (l) => change(l, g.id, { name: v }))} />
        <MenuButton className="btn square plain small" align="right" aria-label={`More for ${g.name}`} title="More" open={open === g.id} setOpen={(o) => setOpen(o ? g.id : null)} items={[{ name: 'Select', off: !m.length, run: () => ed.goTo(tops(ed, m)) }, { name: 'Add selection', off: !sel.length, run: () => assign(ed, sel, g, true) }, { name: 'Remove selection', off: !sel.some((u) => m.includes(u)), run: () => assign(ed, sel, g, false) }, null, { name: prev ? `Move into ${prev.name}` : 'Move into the one above', off: !prev, run: () => write('Move visgroup', (l) => under(l, g.id, prev.id)) }, { name: up ? `Move out of ${up.name}` : 'Move out', off: !up, run: () => write('Move visgroup', (l) => under(l, g.id, parentOf(l, up!.id)?.id ?? null)) }, null, { name: 'Delete', danger: true, run: () => remove(g) }]}><Ellipsis size={16} aria-hidden /></MenuButton></div>; })}</div>
    : <Button small icon={Plus} disabled={!sel.length} title={sel.length ? undefined : 'Select something first'} onClick={() => newVisgroup(ed, sel)}>New from selection</Button>}
  </section>;
}
