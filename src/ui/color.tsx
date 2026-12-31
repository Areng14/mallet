import { type PointerEvent as RPointer, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pipette } from 'lucide-react';
import type { Editor } from '../view/editor';
import { Field, IconButton, Num } from './kit';

type C3 = [number, number, number];
export function toHsv([r, g, b]: C3): C3 {
  const m = Math.max(r, g, b), d = m - Math.min(r, g, b), h = !d ? 0 : m === r ? ((g - b) / d + 6) % 6 : m === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, m ? d / m : 0, m / 255];
}
export function toRgb([h, s, v]: C3): C3 { return [5, 3, 1].map((n) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); }) as C3; }
const hexOf = (c: C3) => '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (s: string): C3 | null => { const h = s.trim().replace(/^#/, ''), f = h.length === 3 ? [...h].map((x) => x + x).join('') : h; return /^[0-9a-f]{6}$/i.test(f) ? [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as C3 : null; };
const WHITES: [string, C3][] = [['Candle', [255, 147, 41]], ['Warm bulb', [255, 214, 170]], ['Neutral', [255, 244, 229]], ['Daylight', [201, 226, 255]], ['Cold blue', [128, 188, 255]]];

/** Follows a drag inside an element and reports where it is, from 0 to 1. */
function track(e: RPointer<HTMLElement>, f: (x: number, y: number) => void) {
  const el = e.currentTarget, at = (q: { clientX: number; clientY: number }) => { const r = el.getBoundingClientRect(), k = (v: number) => Math.max(0, Math.min(1, v)); f(k((q.clientX - r.left) / r.width), k((q.clientY - r.top) / r.height)); };
  el.setPointerCapture(e.pointerId); at(e);
  const move = (q: PointerEvent) => at(q), up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}

/** A color swatch that opens a picker. `value` is the map's own text; anything after the three colors is kept. */
export function ColorPick({ ed, name, label, value, unit, onCommit }: { ed: Editor; name: string; label: string; value: string; unit: 1 | 255; onCommit(v: string): void }) {
  const [open, setOpen] = useState(false), btn = useRef<HTMLButtonElement>(null), nums = value.trim().split(/\s+/).map(Number);
  const c = [0, 1, 2].map((i) => Math.max(0, Math.min(255, Math.round((nums[i] || 0) * (unit === 1 ? 255 : 1))))) as C3, rest = nums.slice(3).filter(Number.isFinite);
  const write = (r: C3, more = rest) => onCommit([...r.map((x) => (unit === 1 ? Math.round(x / 255 * 1000) / 1000 : x)), ...more].join(' '));
  return <><button ref={btn} type="button" className="swatch" aria-label={label + ' color'} aria-haspopup="dialog" aria-expanded={open} style={{ background: hexOf(c) }} onClick={() => setOpen(!open)} />
    {open && <Panel ed={ed} name={name} c={c} rest={rest} write={write} anchor={btn.current!} close={() => { setOpen(false); btn.current?.focus(); }} />}</>;
}
const recent: string[] = [];
function Panel({ ed, name, c, rest, write, anchor, close }: { ed: Editor; name: string; c: C3; rest: number[]; write(c: C3, rest?: number[]): void; anchor: HTMLElement; close(): void }) {
  const [hsv, setHsv] = useState(() => toHsv(c)), box = useRef<HTMLDivElement>(null), last = useRef(c.join()), w = anchor.ownerDocument.defaultView!, r = anchor.getBoundingClientRect(), timer = useRef(0), next = useRef<C3 | null>(null);
  // Changes from elsewhere, such as undo, move the handles. Our own must not, or gray would lose its hue.
  useEffect(() => { if (c.join() !== last.current) { last.current = c.join(); setHsv(toHsv(c)); } }, [c.join()]);
  const flush = () => { if (next.current) { const q = next.current; next.current = null; write(q); } };
  const put = (h: C3) => { setHsv(h); const q = toRgb(h); last.current = q.join(); next.current = q; if (!timer.current) timer.current = w.setTimeout(() => { timer.current = 0; flush(); }, 40); };
  const pick = (q: C3) => { const h = toHsv(q); put(h[1] ? h : [hsv[0], h[1], h[2]]); };
  useLayoutEffect(() => {
    const el = box.current!, b = el.getBoundingClientRect(); el.style.left = Math.max(8, Math.min(r.left, w.innerWidth - b.width - 8)) + 'px'; el.style.top = Math.max(8, r.bottom + 4 + b.height > w.innerHeight - 8 ? (r.top - b.height - 4 > 8 ? r.top - b.height - 4 : w.innerHeight - b.height - 8) : r.bottom + 4) + 'px'; el.querySelector<HTMLElement>('.sv')?.focus();
    const out = (e: Event) => { if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
    w.addEventListener('pointerdown', out, true);
    return () => { w.removeEventListener('pointerdown', out, true); w.clearTimeout(timer.current); flush(); const k = last.current; if (!recent.includes(k)) { recent.unshift(k); recent.length = Math.min(recent.length, 8); } };
  }, []);
  const [used] = useState(() => { const n = new Map<string, number>(); for (const e of ed.doc.entities()) for (const [k, v] of e.keys) if (/color|^_light$|^_ambient$/i.test(k) && !/hdr|scale/i.test(k)) { const p = v.trim().split(/\s+/).map(Number).slice(0, 3); if (p.length === 3 && p.every((x) => x >= 0 && x <= 255 && Number.isInteger(x)) && p.join() !== '255,255,255' && p.join() !== '0,0,0') n.set(p.join(), (n.get(p.join()) ?? 0) + (k.toLowerCase() === name.toLowerCase() ? 100 : 1)); } return [...n].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k]) => k); });
  const now = toRgb(hsv), hue = hexOf(toRgb([hsv[0], 1, 1])), Drop = (w as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
  const arrows = (e: React.KeyboardEvent, f: (dx: number, dy: number) => void) => { const k = e.shiftKey ? 10 : 1, d = ({ ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] } as Record<string, [number, number]>)[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); f(...d); } };
  const cl = (v: number) => Math.max(0, Math.min(1, v));
  const row = (title: string, l: [string, C3][]) => l.length > 0 && <div className="cset"><span>{title}</span><div>{l.map(([n, q]) => <button key={n} type="button" className="swatch" title={n} aria-label={n} aria-pressed={q.join() === now.join()} style={{ background: hexOf(q) }} onClick={() => pick(q)} />)}</div></div>;
  const list = (l: string[]) => l.map((k) => [k.replaceAll(',', ' '), k.split(',').map(Number) as C3] as [string, C3]);
  return createPortal(<div ref={box} className="colorbox" role="dialog" aria-label="Color" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } e.stopPropagation(); }}>
    <div className="sv" role="slider" tabIndex={0} aria-label="Color strength and brightness" aria-valuetext={`${Math.round(hsv[1] * 100)}% strong, ${Math.round(hsv[2] * 100)}% bright`} aria-valuenow={Math.round(hsv[1] * 100)} style={{ backgroundColor: hue }} onPointerDown={(e) => track(e, (x, y) => put([hsv[0], x, 1 - y]))} onKeyDown={(e) => arrows(e, (x, y) => put([hsv[0], cl(hsv[1] + x / 100), cl(hsv[2] + y / 100)]))}><i style={{ left: hsv[1] * 100 + '%', top: (1 - hsv[2]) * 100 + '%', background: hexOf(now) }} /></div>
    <div className="hue" role="slider" tabIndex={0} aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv[0])} onPointerDown={(e) => track(e, (x) => put([x * 359.9, hsv[1], hsv[2]]))} onKeyDown={(e) => arrows(e, (x, y) => put([(hsv[0] + x + y + 360) % 360, hsv[1], hsv[2]]))}><i style={{ left: hsv[0] / 3.6 + '%', background: hue }} /></div>
    <div className="cnums"><Field aria-label="Hex" value={hexOf(now)} onCommit={(s) => { const q = fromHex(s); if (q) pick(q); }} />{(['Red', 'Green', 'Blue'] as const).map((n, i) => <Num key={n} aria-label={n} title={n} min={0} max={255} value={now[i]} onCommit={(v) => { const q = [...now] as C3; q[i] = Math.round(v); pick(q); }} />)}{Drop && <IconButton icon={Pipette} label="Pick from the screen" onClick={() => void new Drop().open().then((x) => { const q = fromHex(x.sRGBHex); if (q) pick(q); }, () => {})} />}</div>
    {rest.length > 0 && /light|ambient/i.test(name) && <label className="cbright"><span title="How strong the light is. The fourth number of its color.">Brightness</span><input type="range" min={0} max={Math.max(1000, rest[0])} value={rest[0]} onChange={(e) => { flush(); write(now, [Number(e.target.value), ...rest.slice(1)]); }} /><Num aria-label="Brightness" min={0} step={10} value={rest[0]} onCommit={(v) => write(now, [v, ...rest.slice(1)])} /></label>}
    {/light|ambient/i.test(name) && row('Whites', WHITES)}{row('In this map', list(used))}{row('Recent', list([...recent]))}
  </div>, anchor.ownerDocument.body);
}
