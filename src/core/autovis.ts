import type { Doc } from './doc';
import type { Fgd } from './fgd';
import { classOf, type Obj, WORLD } from './model';

// The groups objects are in by what they are. Nobody has to fill them, and they are never saved.

export interface Auto { parent: string; name: string; uids: number[] }
/** What a brush is, by its materials. The first that fits all its sides, or one side for the last two. */
const TOOLS: [RegExp, string, boolean][] = [[/areaportal/, 'Area portals', false], [/toolshint|toolsskip/, 'Hints', false], [/clip/, 'Clips', false], [/toolstrigger/, 'Trigger textures', true], [/^tools\/toolsnodraw/, 'Nodraw', true], [/toolsskybox/, 'Sky', false], [/^tools\//, 'Other tool brushes', true]];
export const autoKey = (g: { parent: string; name: string }) => g.parent + '/' + g.name;
export function autoGroups(doc: Doc, fgd: Fgd | null): Auto[] {
  const out = new Map<string, Auto>(), put = (parent: string, name: string, uid: number) => { const k = parent + '/' + name, g = out.get(k); if (g) g.uids.push(uid); else out.set(k, { parent, name, uids: [uid] }); };
  const byClass = new Map<string, [string, string][]>(); for (const g of fgd?.auto ?? []) for (const c of g.classes) { const l = byClass.get(c); if (l) l.push([g.parent, g.name]); else byClass.set(c, [[g.parent, g.name]]); }
  // The list called Auto names the others again. What is only in there goes under its own name.
  for (const [c, l] of byClass) { const own = l.filter(([p]) => p !== 'Auto'); byClass.set(c, own.length ? own : l.map(([, n]) => [n, 'Other'])); }
  const known = (c: string): [string, string][] => { let l = byClass.get(c); if (!l) byClass.set(c, l = /^trigger_/.test(c) ? [['Triggers', 'Other triggers']] : /^light/.test(c) ? [['Lights', 'Other lights']] : /^(logic|math)_/.test(c) ? [['Logic', 'Other logic']] : /^prop_/.test(c) ? [['Props', 'Other props']] : [['Other', 'Everything else']]); return l; };
  const brush = (o: Extract<Obj, { kind: 'solid' }>) => {
    if (o.sides.some((s) => s.disp)) return put('World', 'Terrain', o.uid);
    const l = o.sides.map((s) => s.material.toLowerCase().replace(/\\/g, '/')), t = TOOLS.find(([r, , all]) => (all ? l.every((m) => r.test(m)) : l.some((m) => m.startsWith('tools/') && r.test(m))));
    if (t) put('Tool brushes', t[1], o.uid); else put('World', 'Brushes', o.uid);
  };
  for (const o of doc.objects.values()) {
    if (o.kind === 'solid') { if (o.parent === WORLD) brush(o); continue; }
    const c = classOf(o).toLowerCase(); if (c === 'func_detail') put('World', 'Detail brushes', o.uid); else if (c === 'func_instance') put('World', 'Instances', o.uid); else for (const [p, n] of known(c)) put(p, n, o.uid);
  }
  return [...out.values()].sort((a, b) => a.parent.localeCompare(b.parent) || a.name.localeCompare(b.name));
}
