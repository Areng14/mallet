import * as THREE from 'three';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, RotateCcw, Search } from 'lucide-react';
import type { Editor } from '../view/editor';
import { effectsOf, Particles } from '../view/particles';
import { LAYER_3D } from '../view/scene';
import type { PSystem } from '../core/pcf';
import { Button, Dialog, match, VList } from './kit';

/** Every particle effect the game can play by name, playing as it does in a map. */
export function EffectBrowser({ ed, arg, onClose }: { ed: Editor; arg: { value: string; onPick(v: string): void }; onClose(): void }) {
  const [all, setAll] = useState<string[] | null>(null), [q, setQ] = useState(''), [sel, setSel] = useState(arg.value), [turn, setTurn] = useState(0);
  useEffect(() => { let on = true, t = 0; const ask = () => { const l = ed.particles.list(); if (!on) return; if (l.length) setAll(l); else t = window.setTimeout(ask, 100); }; ask(); return () => { on = false; clearTimeout(t); }; }, []);
  const list = useMemo(() => match(all ?? [], q), [all, q]), at = list.findIndex((x) => x.toLowerCase() === sel.toLowerCase());
  const use = (n: string) => { arg.onPick(n); onClose(); }, step = (n: number) => { const x = list[Math.max(0, Math.min(list.length - 1, at + n))]; if (x) setSel(x); };
  return <Dialog title="Particle browser" wide="huge" onClose={onClose} foot={<><span className="grow path" title={sel}>{sel}</span><Button icon={RotateCcw} disabled={!sel} onClick={() => setTurn(turn + 1)}>Play again</Button><Button icon={Pencil} disabled={!sel} title="Opens the file this effect is in, in a tab." onClick={() => void effectsOf(ed.lib).then((x) => x.files.get(sel.toLowerCase())).then((f) => { if (!f) { ed.say('Mallet does not know which file this effect is in.', true); return; } onClose(); void ed.project.openAsset(f).then(() => { const t = ed.project.tab(f); if (t) { t.pick = sel; t.turn++; ed.notify(); } }); })}>Edit</Button><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!sel} onClick={() => use(sel)}>Use effect</Button></>}>
    <div className="line"><div className="find grow"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find an effect" placeholder={`Find in ${list.length.toLocaleString()} effects`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); step(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); } else if (e.key === 'Enter' && sel) use(sel); }} /></div></div>
    <div className="fill two-pane">{list.length ? <VList count={list.length} row={32} focus={at} render={(i) => <button type="button" className="step" aria-current={i === at} title={list[i]} onClick={() => setSel(list[i])} onDoubleClick={() => use(list[i])}>{list[i]}</button>} /> : <p className="none">{all ? 'None found.' : 'Loading…'}</p>}<EffectView ed={ed} name={sel} turn={turn} /></div>
  </Dialog>;
}
export function EffectView({ ed, name, turn, own, rest }: { ed: Editor; name: string; turn: number; /** Effects being edited, which play in place of the game's. */ own?: PSystem[]; /** Nobody is looking. */ rest?: boolean }) {
  const c = useRef<HTMLCanvasElement>(null), p = useRef<Particles | null>(null), size = useRef(64), idle = useRef(rest), [empty, setEmpty] = useState(false); idle.current = rest;
  useEffect(() => {
    let on = true, yaw = 0.7, pitch = 0.3, zoom = 1, drag = false, frame = 0, shown = 64;
    const e = c.current!, gl = new THREE.WebGLRenderer({ canvas: e, antialias: true, alpha: true }), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(45, 1, 1, 50000), mine = p.current = new Particles(ed.lib);
    gl.outputColorSpace = THREE.LinearSRGBColorSpace; cam.up.set(0, 0, 1); cam.layers.enable(LAYER_3D); scene.add(mine.root);
    // The floor is 256 units wide, with a line every 32, so the size of the effect can be judged.
    const g = new THREE.BufferGeometry(), pos: number[] = []; for (let i = -128; i <= 128; i += 32) pos.push(i, -128, 0, i, 128, 0, -128, i, 0, 128, i, 0); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const ink = new THREE.LineBasicMaterial({ color: 0x909090, transparent: true, opacity: 0.6 }); scene.add(new THREE.LineSegments(g, ink));
    const loop = (now: number) => {
      if (!on) return; frame = requestAnimationFrame(loop); if (idle.current) return; const w = e.clientWidth, h = e.clientHeight; if (!w || !h) return;
      if (e.width !== Math.round(w * devicePixelRatio) || e.height !== Math.round(h * devicePixelRatio)) { gl.setPixelRatio(devicePixelRatio); gl.setSize(w, h, false); }
      const b = mine.reach(); if (b) size.current = Math.max(size.current, Math.min(1024, b)); shown += (size.current - shown) * 0.08; const d = Math.max(48, shown) * 2.6 * zoom, z = Math.min(shown * 0.3, 48);
      cam.aspect = w / h; cam.near = d / 200; cam.position.set(Math.cos(yaw) * Math.cos(pitch) * d, Math.sin(yaw) * Math.cos(pitch) * d, z + Math.sin(pitch) * d); cam.lookAt(0, 0, z); cam.updateProjectionMatrix();
      mine.tick(now / 1000, cam.position.toArray()); gl.render(scene, cam); setEmpty(mine.idle);
    };
    frame = requestAnimationFrame(loop);
    const dn = (x: PointerEvent) => { drag = true; e.setPointerCapture(x.pointerId); }, mv = (x: PointerEvent) => { if (!drag) return; yaw -= x.movementX * 0.01; pitch = Math.max(-1.5, Math.min(1.5, pitch + x.movementY * 0.01)); }, up = () => { drag = false; }, wh = (x: WheelEvent) => { x.preventDefault(); zoom = Math.max(0.1, Math.min(6, zoom * (x.deltaY > 0 ? 1.15 : 0.87))); };
    e.addEventListener('pointerdown', dn); e.addEventListener('pointermove', mv); e.addEventListener('pointerup', up); e.addEventListener('wheel', wh, { passive: false });
    return () => { on = false; cancelAnimationFrame(frame); p.current = null; mine.free(); g.dispose(); ink.dispose(); gl.dispose(); e.removeEventListener('pointerdown', dn); e.removeEventListener('pointermove', mv); e.removeEventListener('pointerup', up); e.removeEventListener('wheel', wh); };
  }, []);
  useEffect(() => { size.current = 32; }, [name]); useEffect(() => { if (own) p.current?.use(own); p.current?.show(name || null); }, [name, turn, own]);
  return <div className="modelview"><canvas ref={c} aria-label="Effect preview" /><span>{!name ? '' : empty ? 'This effect has nothing to show.' : 'Each square is 32 units.'}</span></div>;
}
