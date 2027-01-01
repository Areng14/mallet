import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { bend, type Clip, type Skin } from '../core/anim';
import type { Editor } from '../view/editor';
import { HDR } from '../view/film';
import { BEHIND, CLEAR } from '../view/glass';
import { FOG, GHOST, type Mat, SHADE, SKYBOX } from '../view/library';
import { LIGHT } from '../view/lights';
import { CUBES } from '../view/mirrors';

export type Shape = 'sphere' | 'cube' | 'flat' | 'model';
/** A small room with a bright ceiling and two lamps, so that shiny things have something to reflect. */
const ROOM = (() => {
  const n = 32, d = new Uint16Array(n * n * 6 * 4), h = THREE.DataUtils.toHalfFloat;
  for (let f = 0; f < 6; f++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n, v = (y + 0.5) / n, lamp = f < 4 && u > 0.3 && u < 0.7 && v > 0.55 && v < 0.85 && f % 2 === 0, l = f === 4 ? 0.9 : f === 5 ? 0.1 : lamp ? 2.4 : 0.1 + 0.3 * v, i = ((f * n + y) * n + x) * 4;
    d[i] = h(l); d[i + 1] = h(l); d[i + 2] = h(l * 1.04); d[i + 3] = h(1);
  }
  const t = new THREE.DataArrayTexture(d as never, n, n, 6); t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; return t;
})();
/** Draws with the preview's own light. Every material shares these numbers with the map, so they are put back right after. */
function studio(draw: () => void) {
  const all: { value: unknown }[] = [...Object.values(LIGHT), ...Object.values(CUBES), ...Object.values(BEHIND), ...Object.values(FOG), ...Object.values(SKYBOX), HDR, SHADE, GHOST], was = all.map((u) => u.value);
  try {
    for (const u of [LIGHT.uLights, LIGHT.uCells, LIGHT.uItems, LIGHT.uShadow, LIGHT.uSunMap, LIGHT.uGrid, LIGHT.uGridIx]) u.value = null;
    LIGHT.uLit.value = 1; LIGHT.uDim.value = new THREE.Vector3(); LIGHT.uGridOn.value = 0; LIGHT.uBend.value = 0; LIGHT.uDropAt.value = new THREE.Vector4();
    LIGHT.uSunDir.value = new THREE.Vector3(-0.45, -0.35, -0.8).normalize(); LIGHT.uSunCol.value = new THREE.Vector3(0.3, 0.29, 0.28); LIGHT.uSky.value = new THREE.Vector3(0.13, 0.135, 0.145);
    // Its shadow picture is far from here, so nothing is in shadow.
    LIGHT.uSunAt.value = new THREE.Vector4(1e7, 1e7, 1e7, 1);
    CUBES.uCubes.value = ROOM; CUBES.uCubeAt.value = CUBES.uCubeAt.value.map(() => new THREE.Vector4()); CUBES.uCubeHow.value = new THREE.Vector2(1, 32);
    BEHIND.uBehind.value = CLEAR; BEHIND.uBehindAt.value = new THREE.Vector4(); FOG.uFogAt.value = new THREE.Vector4(); SKYBOX.uRoom.value = 0; HDR.value = 0; SHADE.value = 0; GHOST.value = 0; draw();
  } finally { all.forEach((u, i) => { u.value = was[i]; }); }
}
/** The game counts pictures from the top, and z is up. `blend` runs across, so both halves of a blended material show. */
function ready(g: THREE.BufferGeometry, turn = true) {
  if (turn) g.rotateX(Math.PI / 2); const uv = g.getAttribute('uv'), b = new Float32Array(uv.count); for (let i = 0; i < uv.count; i++) { b[i] = Math.min(1, Math.max(0, uv.getX(i))); uv.setY(i, 1 - uv.getY(i)); } g.setAttribute('blend', new THREE.BufferAttribute(b, 1)); return g;
}
const SHAPES: Record<Exclude<Shape, 'model'>, (wide: number) => THREE.BufferGeometry> = {
  sphere: () => { const g = ready(new THREE.SphereGeometry(32, 64, 48)), uv = g.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 2); return g; },
  cube: () => ready(new THREE.BoxGeometry(48, 48, 48)),
  flat: (wide) => { const w = wide >= 1 ? 64 : 64 * wide, h = wide >= 1 ? 64 / wide : 64; return ready(new THREE.PlaneGeometry(w, h)); },
};
/** A shape or a model that can be turned, wearing a material that may not be saved yet. */
export function Preview({ ed, mat, name, shape, model, skin = 0, front = true }: { ed: Editor; /** Worn by the shape, and by the model wherever it uses `name`. A model that never uses it wears it all over. */ mat?: Mat | null; name?: string; shape: Shape; model?: string; /** A model's name can have | and an animation after it, which then plays. */ skin?: number; front?: boolean }) {
  const c = useRef<HTMLCanvasElement>(null), [info, setInfo] = useState(''), now = useRef({ mat, front }), poke = useRef(() => {}), dress = useRef(() => {}), view = useRef({ yaw: 0.6, pitch: 0.3, zoom: 1 }); now.current = { mat, front };
  const wide = shape === 'flat' && mat?.state === 'ok' ? mat.width / mat.height : 1;
  useEffect(() => {
    let on = true, drag = false, dirty = true, r = 36, n = 0; const v = view.current, e = c.current!;
    const gl = new THREE.WebGLRenderer({ canvas: e, antialias: true, alpha: true }), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 1, 50000), mid = new THREE.Vector3(), worn: { mesh: THREE.Mesh; own: boolean; mt: Mat }[] = [], bent: { geo: THREE.BufferGeometry; s: Skin }[] = [], t0 = performance.now(); let clip: Clip | undefined;
    gl.outputColorSpace = THREE.LinearSRGBColorSpace; cam.up.set(0, 0, 1); poke.current = () => { dirty = true; };
    const put = (g: THREE.BufferGeometry, own: boolean, mt: Mat) => { const mesh = new THREE.Mesh(g, mt.model); scene.add(mesh); worn.push({ mesh, own, mt }); void mt.ready.then(() => { dirty = true; }); };
    dress.current = () => { const m = now.current.mat; if (m) for (const w of worn) if (w.own) { w.mt = m; w.mesh.material = m.model; } dirty = true; };
    if (shape !== 'model') { setInfo(''); if (mat) put(SHAPES[shape](wide), true, mat); } else if (!model) setInfo('No model chosen.'); else {
      setInfo('Loading'); void ed.lib.loadModel(model).then((m) => {
        if (!on) return; if (!m || !m.geos.length) { setInfo('This model has nothing to show.'); return; }
        const names = m.matNames(skin), a = m.mdl.min, b = m.mdl.max;
        clip = m.clip; const me = name?.toLowerCase(), uses = m.geos.some((g) => names[g.material]?.toLowerCase() === me); for (const [i, g] of m.geos.entries()) { const k = (names[g.material] ?? '').toLowerCase(), own = !!now.current.mat && (!uses || k === me); const geo = g.geo.clone(); put(geo, own, own ? now.current.mat! : ed.lib.material(k)); const s = m.mdl.meshes[i]?.skin; if (clip && s) { bent.push({ geo, s }); worn.at(-1)!.mesh.frustumCulled = false; } }
        mid.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); r = Math.max(4, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2); setInfo(`${Math.round(b[0] - a[0])} x ${Math.round(b[1] - a[1])} x ${Math.round(b[2] - a[2])} units`); dirty = true;
      });
    }
    const loop = () => {
      if (!on) return; requestAnimationFrame(loop); if (!now.current.front) return;
      const w = e.clientWidth, h = e.clientHeight; if (!w || !h) return;
      if (e.width !== Math.round(w * devicePixelRatio) || e.height !== Math.round(h * devicePixelRatio)) { gl.setPixelRatio(devicePixelRatio); gl.setSize(w, h, false); dirty = true; }
      // Moving materials play at half speed of the screen, which is enough to judge them.
      if (++n % 2 === 0 && worn.some((x) => ed.lib.lives(x.mt))) { ed.lib.tick(performance.now() / 1000); dirty = true; }
      if (clip && n % 2 === 0) { const p = clip.at(((performance.now() - t0) / 1000 * clip.fps) % Math.max(1, clip.frames - 1)); if (p) { for (const b of bent) { const P = b.geo.getAttribute('position') as THREE.BufferAttribute, N = b.geo.getAttribute('normal') as THREE.BufferAttribute; bend(b.s, p, P.array as Float32Array, N.array as Float32Array); P.needsUpdate = N.needsUpdate = true; } dirty = true; } }
      if (!dirty) return; dirty = false; const d = r * 3.1 * v.zoom * Math.max(1, h / w); cam.aspect = w / h; cam.near = d / 100; cam.far = d * 10;
      cam.position.set(mid.x + Math.cos(v.yaw) * Math.cos(v.pitch) * d, mid.y + Math.sin(v.yaw) * Math.cos(v.pitch) * d, mid.z + Math.sin(v.pitch) * d); cam.lookAt(mid); cam.updateProjectionMatrix(); studio(() => gl.render(scene, cam));
    };
    loop();
    const dn = (x: PointerEvent) => { drag = true; e.setPointerCapture(x.pointerId); }, mv = (x: PointerEvent) => { if (!drag) return; v.yaw -= x.movementX * 0.01; v.pitch = Math.max(-1.5, Math.min(1.5, v.pitch + x.movementY * 0.01)); dirty = true; }, up = () => { drag = false; }, wh = (x: WheelEvent) => { x.preventDefault(); v.zoom = Math.max(0.2, Math.min(4, v.zoom * (x.deltaY > 0 ? 1.15 : 0.87))); dirty = true; };
    const key = (x: KeyboardEvent) => { const k = ({ ArrowLeft: [0.15, 0], ArrowRight: [-0.15, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] } as Record<string, number[]>)[x.key], z = x.key === '+' || x.key === '=' ? 0.87 : x.key === '-' ? 1.15 : 0; if (!k && !z) return; x.preventDefault(); x.stopPropagation(); if (k) { v.yaw += k[0]; v.pitch = Math.max(-1.5, Math.min(1.5, v.pitch + k[1])); } else v.zoom = Math.max(0.2, Math.min(4, v.zoom * z)); dirty = true; };
    e.addEventListener('pointerdown', dn); e.addEventListener('pointermove', mv); e.addEventListener('pointerup', up); e.addEventListener('pointercancel', up); e.addEventListener('wheel', wh, { passive: false }); e.addEventListener('keydown', key);
    return () => { on = false; e.removeEventListener('pointerdown', dn); e.removeEventListener('pointermove', mv); e.removeEventListener('pointerup', up); e.removeEventListener('pointercancel', up); e.removeEventListener('wheel', wh); e.removeEventListener('keydown', key); for (const w of worn) w.mesh.geometry.dispose(); gl.dispose(); };
  }, [shape, shape === 'model' ? model : '', skin, !!mat, wide]);
  useEffect(() => { let on = true; void mat?.ready.then(() => { if (on) { dress.current(); poke.current(); } }); return () => { on = false; }; }, [mat]);
  useEffect(() => { poke.current(); }, [front]);
  return <div className="modelview"><canvas ref={c} tabIndex={0} aria-label="Preview. Drag or use the arrow keys to turn it." />{info && (name !== undefined || !/units$/.test(info)) && <span>{info}</span>}</div>;
}
