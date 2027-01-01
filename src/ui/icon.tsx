import { useEffect, useState } from 'react';
import { Box, Boxes, Brush, CircleDot, Lightbulb, Map, Mountain, Package, Shapes, StickyNote } from 'lucide-react';
import { classOf, type Entity } from '../core/model';
import type { Editor } from '../view/editor';
import { isNote } from '../view/notes';
import { nameOf } from './commands';

/** The picture an entity has in the map, or a plain symbol for things that have none. */
export function EntIcon({ ed, e, cls }: { ed: Editor; e?: Entity; cls?: string }) {
  const c = (cls ?? (e ? classOf(e) : '')).toLowerCase(), sprite = ed.lib.cls(c)?.sprite?.replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.vmt$/i, ''), [src, set] = useState<string | null>(null);
  useEffect(() => { let on = true; set(null); if (sprite) void ed.lib.thumb(sprite).then((s) => { if (on) set(s); }); return () => { on = false; }; }, [sprite, ed.game]);
  const I = c === 'func_instance' ? Package : e && ed.doc.kids.has(e.uid) ? Box : /^light/.test(c) ? Lightbulb : /^prop_/.test(c) ? Shapes : CircleDot;
  return <span className="enticon" aria-hidden>{src ? <img src={src} alt="" draggable={false} /> : <I size={16} />}</span>;
}
/** What the Properties window is about: a picture and a name. */
export function subject(ed: Editor): { icon: React.ReactNode; name: string } {
  const d = ed.doc, es = d.selectedEntities(), n = d.selectedSolids();
  if (ed.tool.id === 'face') return { icon: <span className="enticon" aria-hidden><Brush size={16} /></span>, name: 'Texture' };
  if (ed.tool.id === 'sculpt' && !es.length) return { icon: <span className="enticon" aria-hidden><Mountain size={16} /></span>, name: 'Terrain' };
  if (es.length === 1 && isNote(es[0])) return { icon: <span className="enticon" aria-hidden><StickyNote size={16} /></span>, name: 'Note' };
  if (es.length === 1) return { icon: <EntIcon ed={ed} e={es[0]} />, name: nameOf(es[0]) || classOf(es[0]) || 'Entity' };
  const c = es.length && es.every((e) => classOf(e) === classOf(es[0])) ? classOf(es[0]) : null;
  if (es.length) return { icon: c ? <EntIcon ed={ed} e={es[0]} /> : <span className="enticon" aria-hidden><Boxes size={16} /></span>, name: `${es.length} ${c ?? 'entities'}` };
  if (n.length) return { icon: <span className="enticon" aria-hidden><Box size={16} /></span>, name: n.length === 1 ? `Brush ${n[0].id}` : `${n.length} brushes` };
  return { icon: <span className="enticon" aria-hidden><Map size={16} /></span>, name: 'Map' };
}
