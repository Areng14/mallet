import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { childrenOf } from '../core/family';
import { anglesOf, isPoint, originOf, transformObj } from '../core/doc';
import { about, add, anglesToMat, boxCenter, boxSize, compass, COMPASS, compose, cross, dot, len, type Mat, mul, norm, num, parseVec, snap, sub, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, keyOf, type Obj, withKey } from '../core/model';
import { isOverlay } from '../core/overlay';
import type { Editor } from '../view/editor';
import { Viewport } from '../view/viewport';
import { AXIS } from '../view/tools';
import { Button, Dialog, Num, Select } from './kit';

/** Which entities, and the key that holds the direction. */
export interface AimArg { uids: number[]; key: string }
const lamp = (e: Entity) => /^light/i.test(classOf(e)) && keyOf(e, 'pitch') !== undefined, D = Math.PI / 180;
/** The one thing that can be pointed right now, if any. */
export function aimable(ed: Editor): AimArg | null {
  const l = ed.doc.selectedEntities().filter((e) => isPoint(ed.doc, e) && !isOverlay(e) && (keyOf(e, 'angles') !== undefined || ed.lib.cls(classOf(e))?.props.some((p) => /^angles$/i.test(p.name))));
  return l.length && l.length === ed.doc.selection.size ? { uids: l.map((e) => e.uid), key: 'angles' } : null;
}
/** Angles that point somewhere, keeping the roll. Straight up and down keep the turn too. */
export function toward(d: Vec3, was: Vec3): Vec3 {
  const flat = Math.hypot(d[0], d[1]); return [Math.atan2(-d[2], flat) / D, flat < 1e-3 * Math.abs(d[2]) ? was[1] : Math.atan2(d[1], d[0]) / D, was[2]];
}
const tidy = (a: Vec3) => a.map((x) => { const n = ((x % 360) + 360) % 360, r = Math.round(n * 100) / 100; return r === 360 ? 0 : r; }) as Vec3;
/** What the entities, and what is attached to them, are like when they point somewhere. */
function pointed(ed: Editor, { uids, key }: AimArg, to: Vec3): Obj[] {
  const d = ed.doc, main = new Set(uids), out: Obj[] = [];
  for (const u of uids) {
    const e = d.objects.get(u) as Entity | undefined; if (!e) continue; const own = key.toLowerCase() === 'angles', m = about(compose(anglesToMat(to), flip(anglesToMat(anglesOf(e)))), originOf(e));
    let r = withKey(e, key, vecStr(to)); if (own && lamp(e)) r = withKey(r, 'pitch', num(-(to[0] > 180 ? to[0] - 360 : to[0]))); out.push(r);
    if (own && ed.prefs.children) for (const k of childrenOf(d, new Set([u]), (x) => ed.isLocked(x))) { const o = d.objects.get(k); if (o && !main.has(k)) out.push(transformObj(o, m, { lock: ed.prefs.lock, scaleLock: ed.prefs.scaleLock })); }
  }
  return out;
}
export function pointEntities(ed: Editor, arg: AimArg, to: Vec3) { const l = pointed(ed, arg, to); ed.doc.edit('Point', (t) => { for (const o of l) t.set(o); }); }
/** The turn that undoes a turn. */
const flip = (m: Mat): Mat => [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0];

export function Aim({ ed, arg, onClose }: { ed: Editor; arg: AimArg; onClose(): void }) {
  const e = ed.doc.objects.get(arg.uids[0]) as Entity, own = arg.key.toLowerCase() === 'angles' && isPoint(ed.doc, e), light = own && lamp(e), rolls = own && !/^light/i.test(classOf(e));
  const [a, setA] = useState<Vec3>(() => tidy(own ? anglesOf(e) : parseVec(keyOf(e, arg.key) ?? ed.lib.cls(classOf(e))?.props.find((p) => p.name.toLowerCase() === arg.key.toLowerCase())?.def)));
  const gl = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null), now = useRef(a), first = useRef(a.join()), stale = useRef(true); now.current = a; stale.current = true;
  const set = (v: Vec3) => setA(tidy(v));
  useEffect(() => {
    const cam = new THREE.PerspectiveCamera(50, 1, 1, 50000), o = over.current!, c = o.getContext('2d')!, view = new Viewport('3d'); cam.up.set(0, 0, 1);
    const v3 = ed.views.find((x) => !x.flat), vis = own ? ed.scene.visual(e) : null; let slid: Vec3 = [0, 0, 0], yaw = ((v3?.yaw ?? 45) + 180) * D, pitch = Math.max(0.3, Math.min(1.2, (v3?.pitch ?? 20) * D)), zoom = 1, on = true, hot = '', held: { h: string; x: number; y: number; from: number; was: Vec3; front: boolean } | null = null;
    // Everything turns around its own origin, which is not always its middle. The camera looks at the middle.
    const b = ed.bounds([e.uid]), mid = boxCenter(b), hub = own ? originOf(e) : mid, look = sub(mid, hub), half = Math.max(8, len(boxSize(b)) / 2), r = vis?.model ? half + len(look) * 0.5 : Math.min(half, 64);
    const shade = v3 ? ed.shadeOf(v3) : 'lit', skip = new Set(arg.uids.flatMap((u) => [u, ...(ed.doc.kids.get(u) ?? [])])); view.fov = 50; view.shade = shade === 'wire' ? 'textured' : shade; const close = ed.openInset(view, gl.current!);
    // The arrow and rings are measured from the middle of the thing being turned.
    const arrow = r * 1.6, ring = r * 1.15, eye = new THREE.Vector3(), t3 = new THREE.Vector3(); let w = 1, h = 1, seen = '';
    const spot = (p: Vec3): [number, number] => { t3.set(...p).project(cam); return [(t3.x + 1) * w / 2, (1 - t3.y) * h / 2]; };
    const ray = (x: number, y: number): Vec3 => { t3.set(x / w * 2 - 1, 1 - y / h * 2, 0.5).unproject(cam).sub(eye).normalize(); return [t3.x, t3.y, t3.z]; };
    const E3 = () => [eye.x, eye.y, eye.z] as Vec3, forward = (x: Vec3): Vec3 => { const m = anglesToMat(x); return [m[0], m[4], m[8]]; };
    // Each ring changes one of the three numbers.
    const axes = (x: Vec3): Vec3[] => { const y = x[1] * D; return [[-Math.sin(y), Math.cos(y), 0], [0, 0, 1], forward(x)]; }, tint = [AXIS[1], AXIS[2], AXIS[0]], rings = rolls ? [0, 1, 2] : [0, 1];
    const side = (n: Vec3): [Vec3, Vec3] => { const u = norm(cross(n, Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])); return [u, cross(n, u)]; };
    const loop3 = (n: Vec3, size: number, z = 0) => { const [u, v] = side(n); return Array.from({ length: 65 }, (_, i) => { const q = i / 64 * Math.PI * 2; return add(add(mul(u, Math.cos(q) * size), mul(v, Math.sin(q) * size)), [0, 0, z]); }); };
    const angle = (n: Vec3, x: number, y: number): number | null => { const d = ray(x, y), q = dot(d, n), p = E3(); if (Math.abs(q) < 0.02) return null; const s = -dot(p, n) / q; if (s < 0) return null; const at = add(p, mul(d, s)), [u, v] = side(n); return Math.atan2(dot(at, v), dot(at, u)) / D; };
    const find = (x: number, y: number) => {
      const tip = spot(mul(forward(now.current), arrow)); if (Math.hypot(tip[0] - x, tip[1] - y) < 16) return 'arrow'; const ax = axes(now.current); let best = '', bd = 7;
      for (const i of rings) { const l = loop3(ax[i], ring).map(spot); for (let j = 0; j < 64; j++) { const [x0, y0] = l[j], [x1, y1] = l[j + 1], q = (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1, t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / q)), d = Math.hypot(x0 + (x1 - x0) * t - x, y0 + (y1 - y0) * t - y); if (d < bd) { bd = d; best = String(i); } } }
      return best;
    };
    const draw = () => {
      const dpr = devicePixelRatio; w = o.clientWidth || 1; h = o.clientHeight || 1; if (o.width !== Math.round(w * dpr) || o.height !== Math.round(h * dpr)) { o.width = Math.round(w * dpr); o.height = Math.round(h * dpr); }
      const far = arrow * 3 * zoom, from: Vec3 = [Math.cos(yaw) * Math.cos(pitch) * far, Math.sin(yaw) * Math.cos(pitch) * far, Math.sin(pitch) * far], aim = add(look, slid); eye.set(...add(aim, from)); cam.position.copy(eye); cam.aspect = w / h; cam.near = far / 100; cam.far = far * 20; cam.lookAt(...aim); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      const spotted = [yaw, pitch, zoom, slid].join(); if (spotted !== seen) { seen = spotted; view.eye = add(add(mid, slid), from); view.yaw = yaw / D + 180; view.pitch = pitch / D; view.cut = ed.wallBefore(view.eye, mid, skip); ed.redraw(); }
      const x = now.current, f = forward(x), css = getComputedStyle(o), text = '#fff', back = 'rgba(0, 0, 0, 0.55)';
      c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h); c.lineCap = 'round';
      const path = (l: Vec3[], color: string, wide: number, alpha = 1) => { c.globalAlpha = alpha; c.beginPath(); l.forEach((q, i) => { const s = spot(q); if (i) c.lineTo(s[0], s[1]); else c.moveTo(s[0], s[1]); }); c.strokeStyle = back; c.lineWidth = wide + 2; c.stroke(); c.strokeStyle = color; c.lineWidth = wide; c.stroke(); c.globalAlpha = 1; };
      path(loop3([0, 0, 1], arrow), text, 1, 0.5); c.font = '12px "Segoe UI", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
      for (const [n, px, py] of [['North', 0, 1], ['South', 0, -1], ['East', 1, 0], ['West', -1, 0]] as const) { const s = spot([px * arrow * 1.14, py * arrow * 1.14, 0]); c.strokeStyle = back; c.lineWidth = 3; c.strokeText(n, s[0], s[1]); c.fillStyle = text; c.fillText(n, s[0], s[1]); }
      const ax = axes(x), lit = held?.h ?? hot; for (const i of rings) path(loop3(ax[i], ring), lit === String(i) ? text : tint[i], lit === String(i) ? 3 : 2);
      const p0 = spot([0, 0, 0]), p1 = spot(mul(f, arrow)), color = lit === 'arrow' ? text : css.getPropertyValue('--accent'), l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), t = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      path([[0, 0, 0], mul(f, arrow * (l > 24 ? 0.94 : 1))], color, 4); c.fillStyle = color; c.beginPath();
      if (l > 24) { c.moveTo(p1[0] + Math.cos(t) * 8, p1[1] + Math.sin(t) * 8); for (const q of [2.5, -2.5]) c.lineTo(p1[0] + Math.cos(t + q) * 14, p1[1] + Math.sin(t + q) * 14); } else c.arc(p1[0], p1[1], 9, 0, 7); c.fill();
    };
    const at = (x: PointerEvent): [number, number] => { const b = o.getBoundingClientRect(); return [x.clientX - b.left, x.clientY - b.top]; };
    const down = (x: PointerEvent) => { if (x.button > 2 || held) return; x.preventDefault(); const [px, py] = at(x), g1 = x.button ? 'pan' : find(px, py), f = forward(now.current); o.setPointerCapture(x.pointerId); held = { h: g1, x: px, y: py, from: g1 && g1 !== 'arrow' && g1 !== 'pan' ? angle(axes(now.current)[+g1], px, py) ?? 0 : 0, was: now.current, front: dot(f, E3()) >= 0 }; stale.current = true; };
    const move = (x: PointerEvent) => {
      const [px, py] = at(x); if (!held) { const n = find(px, py); if (n !== hot) { hot = n; o.style.cursor = n ? 'pointer' : 'grab'; stale.current = true; } return; }
      const free = x.altKey || !ed.prefs.snap, step = (n: number) => (free ? Math.round(n) : snap(n, 15));
      if (!held.h) { yaw -= (px - held.x) * 0.008; pitch = Math.max(-1.5, Math.min(1.5, pitch + (py - held.y) * 0.008)); held.x = px; held.y = py; stale.current = true; }
      else if (held.h === 'pan') {
        // What is under the pointer stays under it, as far away as the thing is.
        const k = arrow * 3 * zoom * 2 * Math.tan(25 * D) / h; slid = add(slid, add(mul(view.right, (held.x - px) * k), mul(view.up, (py - held.y) * k))); held.x = px; held.y = py; stale.current = true;
      } else if (held.h === 'arrow') {
        // The tip slides over a ball around the thing. Past its edge it follows the outline, and then comes back on the near side.
        const d = ray(px, py), p = E3(), b = dot(p, d), q = b * b - dot(p, p) + arrow * arrow; if (q < 0) held.front = true; const to = add(p, mul(d, q < 0 ? -b : -b + (held.front ? -1 : 1) * Math.sqrt(q))), n = toward(to, held.was); set([step(n[0]), Math.abs(step(n[0])) === 90 ? held.was[1] : step(n[1]), held.was[2]]);
      } else { const i = +held.h, n = angle(axes(held.was)[i], px, py); if (n !== null) { const l = [...held.was] as Vec3; l[i] = step(l[i] + n - held.from); set(l); } }
    };
    const up = () => { held = null; stale.current = true; }, home = (x: MouseEvent) => { const [px, py] = at(x as PointerEvent); if (!find(px, py)) { slid = [0, 0, 0]; stale.current = true; } }, quiet = (x: Event) => x.preventDefault(), wheel = (x: WheelEvent) => { x.preventDefault(); zoom = Math.max(0.5, Math.min(6, zoom * (x.deltaY > 0 ? 1.12 : 0.89))); stale.current = true; };
    o.addEventListener('pointerdown', down); o.addEventListener('pointermove', move); o.addEventListener('pointerup', up); o.addEventListener('pointercancel', up); o.addEventListener('wheel', wheel, { passive: false }); o.addEventListener('contextmenu', quiet); o.addEventListener('dblclick', home);
    const size = new ResizeObserver(() => { stale.current = true; }); size.observe(o);
    const loop = () => { if (!on) return; if (stale.current) { stale.current = false; draw(); } requestAnimationFrame(loop); }; loop();
    return () => { on = false; size.disconnect(); o.removeEventListener('pointerdown', down); o.removeEventListener('pointermove', move); o.removeEventListener('pointerup', up); o.removeEventListener('pointercancel', up); o.removeEventListener('wheel', wheel); o.removeEventListener('contextmenu', quiet); o.removeEventListener('dblclick', home); close(); ed.doc.setPreview(null); };
  }, []);
  // The real thing turns along, but nothing is changed until Apply.
  useEffect(() => { ed.doc.setPreview(a.join() === first.current ? null : pointed(ed, arg, a)); ed.redraw(); }, [a]);
  const word = a[2] ? undefined : compass(vecStr(a)), aim = light ? keyOf(e, 'target') : undefined, busy = !!aim && ed.doc.named(aim).length > 0;
  const part = (i: number, label: string, tip: string) => <label className="opt" title={tip}>{label}<Num value={a[i]} step={15} onCommit={(v) => set(a.map((x, k) => (k === i ? v : x)) as Vec3)} /></label>;
  return <Dialog title="Point at" wide="wide" onClose={onClose} foot={<><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => { pointEntities(ed, arg, a); onClose(); }}>Apply</Button></>}>
    <div className="aim"><canvas ref={gl} aria-hidden /><canvas ref={over} aria-label="Drag the arrow to point it" title={'Drag the arrow or a ring. Hold Alt to turn freely.\nDrag anywhere else to look around it.\nDrag with the right or middle button to move the camera. Double-click to come back.'} /></div>
    <div className="line">{part(0, 'Pitch', 'Up and down in degrees. 90 points straight down.')}{part(1, 'Yaw', 'The turn around the up axis in degrees. 0 is east and 90 is north.')}{rolls && part(2, 'Roll', 'The lean to one side in degrees.')}<span className="grow" />
      <Select aria-label="Direction by name" title={'North is up in the top view.\nCamera uses the way the 3D view is looking.'} value={word ?? 'custom'} options={[...(word ? [] : [['custom', 'Custom'] as [string, string]]), ...COMPASS.map(([n]) => [n, n] as [string, string]), ['camera', 'Camera']]} onChange={(x) => { const v = ed.views.find((q) => !q.flat)!; if (x === 'camera') set([Math.round(v.pitch), Math.round(v.yaw), 0]); else { const to = COMPASS.find(([n]) => n === x)?.[1]; if (to) set(parseVec(to)); } }} /></div>
    {busy && <p className="note">{`This light points at ${aim}, so the game ignores its angles.`}</p>}
  </Dialog>;
}
