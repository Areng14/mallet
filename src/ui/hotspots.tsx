import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Rect } from '../core/hotspot';
import type { Editor } from '../view/editor';
import { Button, Dialog, Num, Row, Toggle } from './kit';

type Grab = { at: [number, number]; was: Rect | null; part: string };
/** Draw boxes on a texture. Each one can fill a face by itself. */
export function HotspotEditor({ ed, name, onClose }: { ed: Editor; name: string; onClose(): void }) {
  const mat = ed.lib.material(name), W = mat.width || 512, H = mat.height || 512, [l, setL] = useState<Rect[]>(() => (ed.hotspots.get(name) ?? []).map((r) => ({ ...r }))), [sel, setSel] = useState(-1), [grid, setGrid] = useState(Math.max(4, W / 32)), [pic, setPic] = useState(''), grab = useRef<Grab | null>(null), svg = useRef<SVGSVGElement>(null);
  useEffect(() => { let on = true; void ed.lib.thumb(name, 1024).then((p) => { if (on && p) setPic(p); }); return () => { on = false; }; }, [name]);
  const at = (e: React.PointerEvent): [number, number] => { const b = svg.current!.getBoundingClientRect(), s = (v: number, m: number) => Math.max(0, Math.min(m, Math.round(v / grid) * grid)); return [s((e.clientX - b.left) / b.width * W, W), s((e.clientY - b.top) / b.height * H, H)]; };
  const put = (i: number, r: Partial<Rect>) => setL((q) => q.map((x, k) => (k === i ? { ...x, ...r } : x))), r = l[sel], px = Math.max(W, H) / 560;
  const down = (e: React.PointerEvent, i: number, part: string) => { if (e.button) return; e.stopPropagation(); svg.current!.setPointerCapture(e.pointerId); setSel(i); grab.current = { at: at(e), was: i < 0 || part === 'pick' ? null : { ...l[i] }, part }; };
  const move = (e: React.PointerEvent) => {
    const g = grab.current; if (!g) return; const [x, y] = at(e);
    if (g.part === 'pick' && Math.hypot(x - g.at[0], y - g.at[1]) < grid) return;
    if (!g.was) { if (x === g.at[0] || y === g.at[1]) return; const n: Rect = { x: g.at[0], y: g.at[1], w: 0, h: 0 }; grab.current = { ...g, was: n, part: 'new' }; setL((q) => [...q, { x: Math.min(x, n.x), y: Math.min(y, n.y), w: Math.abs(x - n.x), h: Math.abs(y - n.y) }]); setSel(l.length); return; }
    const w = g.was, dx = x - g.at[0], dy = y - g.at[1];
    if (g.part === 'new') { if (x !== w.x && y !== w.y) put(sel, { x: Math.min(x, w.x), y: Math.min(y, w.y), w: Math.abs(x - w.x), h: Math.abs(y - w.y) }); return; }
    if (g.part === 'm') { put(sel, { x: Math.max(0, Math.min(W - w.w, w.x + dx)), y: Math.max(0, Math.min(H - w.h, w.y + dy)) }); return; }
    const [x0, y0, x1, y1] = [g.part.includes('w') ? x : w.x, g.part.includes('n') ? y : w.y, g.part.includes('e') ? x : w.x + w.w, g.part.includes('s') ? y : w.y + w.h]; if (x1 > x0 && y1 > y0) put(sel, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  };
  const remove = () => { setL((q) => q.filter((_, i) => i !== sel)); setSel(-1); };
  return <Dialog title="Hotspots" wide="huge" onClose={onClose} foot={<><span className="grow path" title={name}>{name}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => { ed.hotspots.set(name, l); onClose(); }}>Save</Button></>}>
    <div className="hot">
      <div className="hotpic"><svg ref={svg} viewBox={`0 0 ${W} ${H}`} style={{ aspectRatio: `${W} / ${H}`, ['--k' as string]: W / H, backgroundImage: pic && `url(${pic})` }} role="application" aria-label="Texture. Drag to add a hotspot." tabIndex={0} onPointerDown={(e) => down(e, -1, '')} onPointerMove={move} onPointerUp={() => { grab.current = null; }}
        onKeyDown={(e) => { if (!r) return; if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); } const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key]; if (d) { e.preventDefault(); put(sel, e.shiftKey ? { w: Math.max(grid, Math.min(W - r.x, r.w + d[0] * grid)), h: Math.max(grid, Math.min(H - r.y, r.h + d[1] * grid)) } : { x: Math.max(0, Math.min(W - r.w, r.x + d[0] * grid)), y: Math.max(0, Math.min(H - r.h, r.y + d[1] * grid)) }); } }}>
        {l.map((q, i) => <rect key={i} className={i === sel ? 'on' : ''} x={q.x} y={q.y} width={q.w} height={q.h} strokeWidth={px * (i === sel ? 2 : 1.5)} strokeDasharray={q.alt ? `${px * 6} ${px * 4}` : undefined} onPointerDown={(e) => down(e, i, i === sel ? 'm' : 'pick')} />)}
        {r && ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((k) => <rect key={k} className="grip" style={{ cursor: `${k}-resize` }} x={(k.includes('w') ? r.x : k.includes('e') ? r.x + r.w : r.x + r.w / 2) - px * 5} y={(k.includes('n') ? r.y : k.includes('s') ? r.y + r.h : r.y + r.h / 2) - px * 5} width={px * 10} height={px * 10} strokeWidth={px} onPointerDown={(e) => down(e, sel, k)} />)}
      </svg></div>
      <aside>
        <div className="rows"><Row label="Grid" htmlFor="h-grid"><Num id="h-grid" min={1} max={256} value={grid} onCommit={(v) => setGrid(Math.round(v))} /></Row></div>
        {r ? <><div className="rows">{([['Left', 'x', W], ['Top', 'y', H], ['Width', 'w', W], ['Height', 'h', H]] as const).map(([n, k, m]) => <Row key={k} label={n} htmlFor={'h-' + k}><Num id={'h-' + k} min={k === 'w' || k === 'h' ? 1 : 0} max={m} value={r[k]} onCommit={(v) => put(sel, { [k]: Math.round(v) })} /></Row>)}</div>
          <div className="line wrap"><Toggle on={!!r.turn} tip="It may be turned a quarter when that suits the face better." onClick={() => put(sel, { turn: !r.turn })}>Can turn</Toggle><Toggle on={!!r.flip} tip="It may be mirrored at random, so repeats stand out less." onClick={() => put(sel, { flip: !r.flip })}>Can mirror</Toggle><Toggle on={!!r.alt} tip="It belongs to a second set, which is used only when you hold Alt while fitting." onClick={() => put(sel, { alt: !r.alt })}>Second set</Toggle></div>
          <Button kind="danger" icon={Trash2} onClick={remove}>Remove</Button></> : <p className="none">Drag on the texture to add one.</p>}
      </aside></div></Dialog>;
}
