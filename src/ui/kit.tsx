import { type CSSProperties, type KeyboardEvent as RKey, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, type LucideIcon, Star as StarIcon, X } from 'lucide-react';

export function Button({ icon: I, children, kind = '', small, ...p }: { icon?: LucideIcon; children?: ReactNode; kind?: '' | 'primary' | 'danger' | 'danger solid'; small?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={`btn ${kind} ${small ? 'small' : ''} ${children ? '' : 'square'} ${p.className ?? ''}`}>{I && <I size={16} aria-hidden />}{children}</button>;
}
export const IconButton = ({ icon, label, ...p }: { icon: LucideIcon; label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) => <Button icon={icon} aria-label={label} title={label} {...p} />;
export function Toggle({ on, children, tip, ...p }: { on: boolean; children: ReactNode; tip?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className="btn toggle" aria-pressed={on} title={tip}>{children}</button>;
}
export function Segment<T extends string>({ value, options, onChange, label, off, tips }: { value: T; options: [T, string][]; onChange(v: T): void; label: string; /** Why these cannot be picked now. */ off?: Partial<Record<T, string>>; tips?: Partial<Record<T, string>> }) {
  return <div className="segment" role="radiogroup" aria-label={label}>{options.map(([v, n]) => <button key={v} type="button" role="radio" aria-checked={v === value} disabled={!!off?.[v]} title={off?.[v] ?? tips?.[v]} onClick={() => onChange(v)}>{n}</button>)}</div>;
}
export function Select({ value, options, onChange, ...p }: { value: string; options: [string, string][]; onChange(v: string): void } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange'>) {
  return <span className="select"><select {...p} value={value} onChange={(e) => onChange(e.target.value)}>{!options.some(([v]) => v === value) && <option value={value}>{value}</option>}{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select><ChevronDown size={14} aria-hidden /></span>;
}
/** A text box that saves on Enter or when you leave it. Escape puts the old value back. */
export function Field({ value, onCommit, mixed, ...p }: { value: string; onCommit(v: string): void; mixed?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'>) {
  const [v, set] = useState(value), was = useRef(value), cur = useRef(value);
  useEffect(() => { set(value); was.current = value; cur.current = value; }, [value]);
  const save = () => { if (cur.current !== was.current) { was.current = cur.current; onCommit(cur.current); } };
  return <input spellCheck={false} placeholder={mixed ? 'Different values' : undefined} {...p} value={v} onChange={(e) => { set(e.target.value); cur.current = e.target.value; }} onBlur={save}
    onKeyDown={(e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') { set(was.current); cur.current = was.current; e.currentTarget.blur(); } p.onKeyDown?.(e); }} />;
}
export function Num({ value, onCommit, onClear, step = 1, min, max, ...p }: { value: number | null; onCommit(v: number): void; /** Lets the box be left empty. */ onClear?(): void; step?: number; min?: number; max?: number } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'step' | 'min' | 'max'>) {
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, Math.round(n * 1e4) / 1e4));
  const bump = (e: RKey<HTMLInputElement>, d: number) => { e.preventDefault(); const n = Number(e.currentTarget.value); if (Number.isFinite(n)) onCommit(clamp(n + d * step * (e.shiftKey ? 10 : 1))); };
  return <Field {...p} inputMode="decimal" mixed={value === null && !onClear} value={value === null ? '' : String(Math.round(value * 1e4) / 1e4)} onCommit={(t) => { const n = Number(t); if (!t.trim()) onClear?.(); else if (t.trim() && Number.isFinite(n)) onCommit(clamp(n)); }}
    onKeyDown={(e) => { if (e.key === 'ArrowUp') bump(e, 1); if (e.key === 'ArrowDown') bump(e, -1); }} />;
}
/** A text box with suggestions. Anything may be typed. */
/** Marks a favorite. */
export function Star({ on, name, onClick, className = '' }: { on: boolean; name: string; onClick(): void; className?: string }) {
  return <button type="button" className={`star ${className}`} aria-pressed={on} aria-label={`Favorite ${name}`} title={on ? 'Remove from favorites' : 'Add to favorites'} onClick={(e) => { e.stopPropagation(); onClick(); }}><StarIcon size={16} fill={on ? 'currentColor' : 'none'} aria-hidden /></button>;
}
export function Combo({ value, options, onCommit, mixed, starred, ...p }: { value: string; /** These come first, with a star. */ starred?: string[]; options(): string[]; onCommit(v: string): void; mixed?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'>) {
  const [v, set] = useState(value), [open, setOpen] = useState(false), [i, setI] = useState(-1), [typed, setTyped] = useState(false);
  const box = useRef<HTMLInputElement>(null), was = useRef(value), cur = useRef(value), all = useRef<string[]>([]);
  useEffect(() => { set(value); was.current = value; cur.current = value; }, [value]);
  const q = v.toLowerCase(), list = open ? first(typed && q ? all.current.filter((o) => o.toLowerCase().includes(q)).sort((a, b) => +b.toLowerCase().startsWith(q) - +a.toLowerCase().startsWith(q)) : all.current).slice(0, 200) : [];
  function first(l: string[]) { return starred?.length ? [...l.filter((x) => starred.includes(x)), ...l.filter((x) => !starred.includes(x))] : l; }
  const save = (t = cur.current) => { set(t); cur.current = t; setOpen(false); if (t !== was.current) { was.current = t; onCommit(t); } };
  const show = () => { all.current = options(); setTyped(false); setI(-1); setOpen(true); };
  const r = open ? box.current?.getBoundingClientRect() : undefined;
  return <>
    <input {...p} ref={box} role="combobox" aria-expanded={open} spellCheck={false} placeholder={mixed ? 'Different values' : p.placeholder} value={v} onFocus={(e) => e.currentTarget.select()} onClick={() => !open && show()} onBlur={() => save()}
      onChange={(e) => { set(e.target.value); cur.current = e.target.value; setTyped(true); setI(-1); if (!open) show(); setTyped(true); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(); else setI(Math.min(list.length - 1, i + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(-1, i - 1)); }
        else if (e.key === 'Enter') { save(list[i] ?? cur.current); e.stopPropagation(); } else if (e.key === 'Escape') { if (open) { e.stopPropagation(); e.preventDefault(); } set(was.current); cur.current = was.current; setOpen(false); }
      }} />
    {open && r && list.length > 0 && createPortal(<ul className="menu combo" role="listbox" style={place(r, Math.min(list.length * 30 + 10, 280), viewOf(box.current))} onPointerDown={(e) => e.preventDefault()}>{list.map((o, k) => <li key={o} role="option" aria-selected={k === i} ref={k === i ? (e) => e?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => save(o)}>{o}{starred?.includes(o) && <StarIcon className="fav" size={14} fill="currentColor" aria-label="Favorite" />}</li>)}</ul>, (box.current!.closest('dialog') ?? box.current!.ownerDocument.body))}
  </>;
}
/** Menus open in whichever window their button is in. */
const viewOf = (e: Element | null) => e?.ownerDocument.defaultView ?? window;
function place(r: DOMRect, h: number, { innerHeight, innerWidth }: Window): CSSProperties { const up = r.bottom + h + 8 > innerHeight && r.top > h; return { position: 'fixed', ...(r.left + 420 > innerWidth ? { right: innerWidth - r.right } : { left: r.left }), minWidth: r.width, maxWidth: 420, maxHeight: h, ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) }; }

export interface Item { name: string; keys?: string; on?: boolean; off?: boolean; danger?: boolean; /** The menu stays open, so more can be ticked. */ stay?: boolean; /** Shown when the pointer rests on it. */ tip?: string; run(): void }
function MenuList({ items, close, style, home, back }: { items: (Item | null)[]; close(): void; style: CSSProperties; home: Element; back?: HTMLElement | null }) {
  const list = useRef<HTMLDivElement>(null), checks = items.some((i) => i?.on !== undefined), w = viewOf(home);
  useLayoutEffect(() => {
    const el = list.current!, b = el.getBoundingClientRect();
    if (b.bottom > w.innerHeight - 8) { el.style.top = 'auto'; el.style.bottom = '8px'; }
    if (b.right > w.innerWidth - 8) { el.style.left = 'auto'; el.style.right = '8px'; }
    el.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const out = (e: Event) => { if (!el.contains(e.target as Node) && !back?.contains(e.target as Node)) close(); };
    w.addEventListener('pointerdown', out, true); w.addEventListener('blur', out);
    return () => { w.removeEventListener('pointerdown', out, true); w.removeEventListener('blur', out); };
  }, []);
  const key = (e: RKey) => {
    const b = [...list.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')], i = b.indexOf(w.document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') b[(i + 1) % b.length]?.focus(); else if (e.key === 'ArrowUp') b[(i - 1 + b.length) % b.length]?.focus(); else if (e.key === 'Escape') { close(); back?.focus(); } else return;
    e.preventDefault(); e.stopPropagation();
  };
  return createPortal(<div className="menu" role="menu" ref={list} onKeyDown={key} onContextMenu={(e) => e.preventDefault()} style={{ position: 'fixed', ...style }}>
    {items.map((x, i) => x ? <button key={i} type="button" role={x.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={x.on} disabled={x.off} title={x.tip} className={x.danger ? 'bad' : ''} onClick={() => { if (!x.stay) close(); x.run(); }}>
      {checks && <span className="tick">{x.on && <Check size={14} />}</span>}<span className="grow">{x.name}</span>{x.keys && <kbd>{x.keys}</kbd>}</button> : <hr key={i} />)}</div>, /* Nothing outside an open dialog can be clicked. */ home.closest('dialog') ?? w.document.body);
}
/** A button that opens a menu. Arrow keys, Enter and Escape work. */
export function MenuButton({ children, items, align = 'left', beside, onHoverSwitch, open, setOpen, ...p }: { children: ReactNode; items: (Item | null)[]; align?: 'left' | 'right'; /** Opens next to the button instead of under it. */ beside?: boolean; open: boolean; setOpen(v: boolean): void; onHoverSwitch?(): void } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  const btn = useRef<HTMLButtonElement>(null), r = open ? btn.current?.getBoundingClientRect() : undefined, w = viewOf(btn.current);
  return <>
    <button type="button" {...p} ref={btn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} onPointerEnter={onHoverSwitch}>{children}</button>
    {open && r && <MenuList items={items} close={() => setOpen(false)} home={btn.current!} back={btn.current} style={beside ? { top: r.top, left: r.right + 4, maxHeight: w.innerHeight - 16 } : { top: r.bottom + 4, maxHeight: w.innerHeight - r.bottom - 12, ...(align === 'left' ? { left: r.left } : { right: w.innerWidth - r.right }) }} />}
  </>;
}
/** A menu at the pointer, for right clicks. */
export const ContextMenu = ({ x, y, items, close, home = document.body }: { x: number; y: number; items: (Item | null)[]; close(): void; home?: Element }) => <MenuList items={items} close={close} home={home} style={{ left: x, top: y }} />;
export function Dialog({ title, children, onClose, wide, foot, modal = true }: { title: string; children: ReactNode; onClose(): void; wide?: 'wide' | 'huge' | 'live'; foot?: ReactNode; modal?: boolean }) {
  const d = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { const el = d.current!; el.showModal();
    // The browser would focus Close; the first field or the main button is more useful.
    const f = el.querySelector<HTMLElement>('.body :is(input, select, button:not([role=tab]), textarea):not(:disabled)') ?? el.querySelector<HTMLElement>('footer .primary:not(:disabled)') ?? el; f.focus(); if (f instanceof HTMLInputElement && f.type !== 'checkbox') f.select();
    return () => el?.close(); }, []);
  return <dialog ref={d} tabIndex={-1} className={wide} aria-label={title} onCancel={(e) => { e.preventDefault(); if (modal) onClose(); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); if (modal) onClose(); } }} onPointerDown={(e) => { if (e.target === d.current && modal) onClose(); }}>
    <div className="sheet"><header><h2>{title}</h2>{modal && <IconButton icon={X} label="Close" className="plain" onClick={onClose} />}</header><div className="body">{children}</div>{foot && <footer>{foot}</footer>}</div></dialog>;
}
/** Draws only the rows in view, so long lists stay quick. */
export function VList({ count, row, render, className = '', focus }: { count: number; row: number; render(i: number): ReactNode; className?: string; focus?: number }) {
  const box = useRef<HTMLDivElement>(null), [top, setTop] = useState(0), [h, setH] = useState(400);
  useLayoutEffect(() => { const o = new ResizeObserver(() => setH(box.current?.clientHeight ?? 400)); o.observe(box.current!); return () => o.disconnect(); }, []);
  useEffect(() => { const b = box.current; if (b && focus !== undefined && focus >= 0 && (focus * row < b.scrollTop || (focus + 1) * row > b.scrollTop + b.clientHeight)) b.scrollTop = focus * row - b.clientHeight / 2; }, [focus]);
  const a = Math.max(0, Math.floor(top / row) - 4), z = Math.min(count, Math.ceil((top + h) / row) + 4), out: ReactNode[] = [];
  for (let i = a; i < z; i++) out.push(<div key={i} style={{ position: 'absolute', top: i * row, left: 0, right: 0, height: row }}>{render(i)}</div>);
  return <div ref={box} className={`vlist ${className}`} onScroll={(e) => setTop(e.currentTarget.scrollTop)}><div style={{ height: count * row, position: 'relative' }}>{out}</div></div>;
}
/** Three numbers in a row, each with its letter in front. */
export const Axes = ({ children }: { children: [ReactNode, ReactNode, ReactNode] }) => <>{children.map((x, i) => <span key={i} className="axis"><span aria-hidden>{'XYZ'[i]}</span>{x}</span>)}</>;
export const Row = ({ label, tip, children, htmlFor }: { label: string; tip?: string; children: ReactNode; htmlFor?: string }) => <div className="row"><label htmlFor={htmlFor} title={tip}>{label}</label><div className="ctl">{children}</div></div>;
export function match(list: string[], q: string, max = Infinity): string[] {
  // A word with ! in front leaves out what holds it.
  const all = q.toLowerCase().split(/\s+/).filter((x) => x && x !== '!'), w = all.filter((x) => x[0] !== '!'), not = all.filter((x) => x[0] === '!').map((x) => x.slice(1));
  if (!all.length) return max === Infinity ? list : list.slice(0, max);
  const out: string[] = [];
  for (const s of list) { const l = s.toLowerCase(); if (w.every((x) => l.includes(x)) && !not.some((x) => l.includes(x))) { out.push(s); if (out.length >= max) break; } }
  return out;
}
