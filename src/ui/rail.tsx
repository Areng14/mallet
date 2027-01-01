import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, Brush, Camera, Ellipsis, Fence, Lightbulb, Mountain, MousePointer2, Scissors, Spline, Sprout, Sticker, StickyNote, Rainbow, Waypoints } from 'lucide-react';
import type { Editor } from '../view/editor';
import type { ToolId } from '../view/tools';
import type { Cmd, TOOL_KEYS } from './commands';
import { toolKeys } from './commands';
import { MenuButton } from './kit';
import type { FileTool } from './filetools';
import { type Part, partsOf, shownOf } from './toolbar';

const CLIPS = import.meta.glob<string>('./clips/*.webm', { eager: true, query: '?url', import: 'default' });
export const TOOLS: [ToolId & keyof typeof TOOL_KEYS, string, typeof Box, string][] = [
  ['select', 'Select', MousePointer2, 'Click a thing to select it, then drag it to move it. Its handles resize, turn and skew it.'],
  ['camera', 'Camera', Camera, 'Drag in a flat view to put the 3D camera there, looking where you let go.'],
  ['entity', 'Entity', Lightbulb, 'Click a surface to place a light, prop, button or other entity on it.'],
  ['brush', 'Brush', Box, 'Drag out the base of a shape, move up to set its height, then click to finish.'],
  ['face', 'Texture', Brush, 'Click a face to select it and give it a texture. Drag it to push or pull it.'],
  ['overlay', 'Overlay', Sticker, 'Click a wall or floor to put a sign, stain or other picture on it.'],
  ['clip', 'Clip', Scissors, 'Drag a line across a brush, then press Enter to cut it there.'],
  ['vertex', 'Vertex', Spline, 'Drag the corners and edges of a brush to change its shape.'],
  ['sculpt', 'Terrain', Mountain, 'Drag over the ground to pull, push, smooth, flatten or paint it.'],
  ['sprinkle', 'Sprinkle', Sprout, 'Drag over a surface to scatter copies of props and other things on it.'],
  ['path', 'Path', Waypoints, 'Select a thing, click where the path should go, then press Enter to repeat it along the way.'],
  ['curve', 'Curve', Rainbow, 'Select a wall, ramp or hallway, then drag its three points to bend it. Click further out to make the curve longer, and press Enter to keep it.'],
  ['barrier', 'Fizzler', Fence, 'Point at a wall and click. A fizzler or laser field fills the gap to the wall across from it, with the emitters at both ends.'],
  ['note', 'Note', StickyNote, 'Click a spot to pin a note there. Notes stay in the map file and never show up in the game.']];

/** The tools down the left side, in the order the user wants them. A file in front brings its own. Resting on one shows what it does. */
export function Rail({ ed, file, cmds, edit }: { ed: Editor; file: boolean; cmds: Record<string, (Cmd | null)[]>; edit(): void }) {
  // One card that stays: going from tool to tool only changes what is in it, so nothing blinks.
  const keys = toolKeys(ed), parts = partsOf(cmds, keys, ed), kept = shownOf(ed, parts), extra = TOOLS.flatMap(([t]) => parts.get('tool-' + t) ?? []).filter((p) => !kept.includes(p));
  // A tool that is not on the bar still shows at its end while it is in use.
  const list: (Part & { own?: FileTool })[] = file ? (ed.prefsTab.front ? [] : ed.fileTools.get(ed.project.at ?? '') ?? []).map((t) => ({ id: 'own-' + t.id, name: t.name, icon: t.icon, tip: t.tip, keys: t.keys, own: t })) : [...kept, ...extra.filter((p) => p.tool === ed.tool.id)];
  const [id, set] = useState('tool-select'), [open, setOpen] = useState(false), [more, setMore] = useState(false), at = useRef(0), timer = useRef(0), last = useRef(0), box = useRef<HTMLDivElement>(null), now = list.find((p) => p.id === id) ?? parts.get(id) ?? list[0], clip = now?.tool && CLIPS[`./clips/${now.tool}.webm`];
  const show = (k: string, el: Element) => { clearTimeout(timer.current); const go = () => { at.current = el.getBoundingClientRect().top; set(k); setOpen(true); }; if (open || performance.now() - last.current < 300) go(); else timer.current = window.setTimeout(go, 450); };
  const hide = () => { clearTimeout(timer.current); if (open) last.current = performance.now(); setOpen(false); };
  useEffect(() => () => clearTimeout(timer.current), []);
  // Placed before it is drawn, so it is never seen in the wrong spot.
  useLayoutEffect(() => { const b = box.current!; if (open) b.style.top = `${Math.max(8, Math.min(at.current, innerHeight - 8 - b.offsetHeight))}px`; }, [id, open]);
  useEffect(() => { const still = matchMedia('(prefers-reduced-motion: reduce)').matches; for (const v of box.current!.querySelectorAll('video')) if (open && v.dataset.of === now?.tool) { if (!still) void v.play().catch(() => {}); } else if (v.currentTime) { v.pause(); v.currentTime = 0; } }, [id, open]);
  return <><aside className="rail" role="toolbar" aria-label="Tools" aria-orientation="vertical" onPointerLeave={hide} onKeyDown={(e) => { if (e.key === 'Escape') hide(); }}>{list.map((p) => { const { tool: t, cmd: c, icon: I, own: o } = p; return <button key={p.id} type="button" aria-pressed={o ? o.on : t ? ed.tool.id === t : c!.on} aria-description={p.tip} disabled={o ? o.off : t ? false : c!.off} onPointerEnter={(e) => show(p.id, e.currentTarget)} onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) show(p.id, e.currentTarget); }} onBlur={hide} onClick={() => { hide(); if (o) o.run(); else if (t) ed.setTool(t); else c!.run(); }}><I size={20} aria-hidden /><span>{p.name}</span></button>; })}
      {!file && <MenuButton aria-label="More tools" title="More tools" beside open={more} setOpen={(o) => { hide(); setMore(o); }} items={[...extra.map((p) => ({ name: p.name, keys: p.keys, on: ed.tool.id === p.tool, run: () => ed.setTool(p.tool!) })), ...(extra.length ? [null] : []), { name: 'Edit toolbar…', run: edit }]}><Ellipsis size={20} aria-hidden /></MenuButton>}</aside>
    <div ref={box} className="toolcard" role="tooltip" data-open={open || undefined} aria-hidden={!open}><div className="clips" hidden={!clip}>{TOOLS.map(([t]) => CLIPS[`./clips/${t}.webm`] && <video key={t} data-of={t} data-on={t === now?.tool || undefined} src={CLIPS[`./clips/${t}.webm`]} preload="auto" loop muted playsInline disablePictureInPicture />)}</div><div><header><h3>{now?.name}</h3>{now?.keys && <kbd>{now.keys}</kbd>}</header>{now?.tip && <p>{now.tip}</p>}</div></div></>;
}
