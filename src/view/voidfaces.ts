import type { Solid } from '../core/model';
import type { Editor } from './editor';
import { goToLeak, leakOf, lookOutside } from './leak';

const NODRAW = 'TOOLS/TOOLSNODRAW';
let busy = false;
/** Makes the faces that only see the void nodraw, as one step to undo. Needs a sealed map: in any other, the void is everywhere. */
export async function nodrawOutside(ed: Editor) {
  const d = ed.doc, version = d.version; if (busy) return;
  // The outside of an instance can be in plain sight in the map that uses it.
  if (ed.parent) { ed.say('The outside of an instance can show in the maps that use it, so nothing was changed.', true); return; }
  busy = true; ed.say('Looking for faces that only see the void…');
  try {
    const { found: r, gone } = await lookOutside(ed);
    if (gone) { ed.say(`The instance ${gone} cannot be read, so the outside of the map is not known.`, true); return; }
    if (ed.doc !== d || d.version !== version) { ed.say('The map changed during the search, so nothing was changed. Try again.', true); return; }
    if (!r.sealed) {
      const leak = leakOf(r); if (leak?.path) ed.setLeak(leak.path);
      if (leak) { ed.say('The map leaks, so every face can see the void.', true, { name: 'Go to leak', run: () => { if (ed.doc === d) void goToLeak(ed, leak); } }); return; }
      ed.say(/nothing marks/.test(r.report.message) ? 'Nothing marks the inside of the map. Add a player start or a light first.' : /cordon/.test(r.report.message) ? 'The map has a cordon on, so its outside is not known.' : r.report.message, true); return;
    }
    const by = new Map<number, Solid | null>(); for (const o of d.objects.values()) if (o.kind === 'solid') by.set(o.id, by.has(o.id) ? null : o);
    let n = 0; const next: Solid[] = [];
    for (const [id, l] of r.faces) { const s = by.get(id); if (!s) continue; const on = new Set(l); n += l.length; next.push({ ...s, sides: s.sides.map((x, i) => on.has(i) ? { ...x, material: NODRAW } : x) }); }
    if (!n) { ed.say('No face to change: everything that only sees the void is nodraw already.'); return; }
    const name = 'Nodraw outside faces'; d.edit(name, (t) => { for (const s of next) t.set(s); });
    ed.say(n === 1 ? '1 face is nodraw now.' : `${n} faces are nodraw now.`, false, { name: 'Undo', run: () => { if (ed.doc === d && d.undoSteps[d.undoSteps.length - 1]?.name === name) d.undo(); } });
  } catch (e) { ed.say((e as Error).message, true); } finally { busy = false; }
}
