import { anglesOf, originOf } from '../core/doc';
import { hiddenIn } from '../core/gates';
import { classOf, type Entity, isTool, keyOf, WORLD } from '../core/model';
import { add, anglesToMat, applyVec, type Box, boxCenter, boxSize, compose, len, type Mat, mul, norm, sub, translation, type Vec3 } from '../core/math';
import { geoOf, raySolid } from '../core/solid';
import { type Editor, type HideKind, type Hit, type Pointer, type Prefs, rayBox, rayModel, type Shade } from '../view/editor';
import { type ViewKind, Viewport } from '../view/viewport';
import { Say } from './say';

/** `material` is what a face inside an instance is made of, `inside` the model or brush there. */
type Seen = Hit & { material?: string; inside?: string };
/** Whether a player sees something there, rather than looking through it. */
export const solidLook = (m: string) => !/^tools[\\/]/i.test(m) || /nodraw|black/i.test(m);
/** Where a line meets the walls and models of an instance, nearest first. Only the nearest of each piece counts. */
function through(ed: Editor, e: Entity, o: Vec3, d: Vec3): Seen[] {
  const out: Seen[] = [], put = (e: Entity) => compose(translation(originOf(e)), anglesToMat(anglesOf(e)));
  const eat = (file: string, m: Mat, depth: number) => {
    const data = file ? ed.lib.instance(ed.path, file) : null; if (!data) return;
    const back = (v: Vec3): Vec3 => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]], lo = back(sub(o, [m[3], m[7], m[11]])), ld = back(d);
    for (const x of data.objects) {
      if (!x.ed.shown) continue;
      if (x.kind === 'solid') {
        if (!geoOf(x).valid || !rayBox(lo, ld, geoOf(x).box, 256)) continue;
        const h = x.sides.some((s) => s.disp) ? ed.rayDisp(lo, ld, x) : raySolid(lo, ld, x); if (!h) continue;
        const f = h.face ?? 0, material = x.sides[f].material; if (solidLook(material)) out.push({ uid: e.uid, t: h.t, point: add(o, mul(d, h.t)), normal: norm(applyVec(m, geoOf(x).planes[f].n)), material, inside: `brush ${x.id}` }); continue;
      }
      const at = compose(m, put(x)); if (classOf(x) === 'func_instance') { if (depth < 6) eat(keyOf(x, 'file') ?? '', at, depth + 1); continue; }
      const p = ed.lib.modelOf(x); if (!p || !/\.mdl$/i.test(p) || /^(models\/)?editor\//i.test(p)) continue; const g = ed.lib.model(p), h = g && rayModel(o, d, at, g.mdl.meshes); if (h) out.push({ uid: e.uid, t: h.t, point: add(o, mul(d, h.t)), normal: h.n, inside: p });
    }
  };
  eat(keyOf(e, 'file') ?? '', put(e), 0); return out;
}
/** The first real surfaces along a line, those inside instances too. Triggers, clips and other things a player looks through do not count. */
export function along(ed: Editor, o: Vec3, d: Vec3, skip: Set<number> = new Set()): Seen[] {
  const dir = norm(d), inst = ed.doc.entities().filter((e) => classOf(e) === 'func_instance' && !skip.has(e.uid) && ed.isVisible(e.uid)).flatMap((e) => through(ed, e, o, dir));
  const own = ed.pickAll({ vp: { ray: () => ({ o, d: dir }), flat: false } } as unknown as Pointer).filter((h) => {
    if (skip.has(h.uid)) return false;
    const x = ed.doc.objects.get(h.uid); if (x?.kind === 'entity' && classOf(x) === 'func_instance') return false;
    if (x?.kind !== 'solid') return !!x && !!ed.scene.visual(x).model;
    if (x.parent && skip.has(x.parent)) return false;
    return solidLook(x.sides[h.face ?? 0]?.material ?? '');
  });
  return inst.length ? [...own, ...inst].sort((a, b) => a.t - b.t) : own;
}
const SIDES: Record<string, [number, number]> = { east: [1, 0], northeast: [1, 1], north: [0, 1], northwest: [-1, 1], west: [-1, 0], southwest: [-1, -1], south: [0, -1], southeast: [1, -1] };
/** Stands the camera back from a box, but on this side of any wall. */
export function standBack(ed: Editor, b: Box, skip: Set<number>, side?: string): { eye: Vec3; at: Vec3 } {
  const at = boxCenter(b), want = Math.max(140, len(boxSize(b)) * 0.5 + 48) * 1.35;
  const back = (d: Vec3) => {
    // Things may be sunk into a wall or floor, so only what is outside their own bounds counts.
    const out = Math.min(...[0, 1, 2].map((i) => (Math.abs(d[i]) > 1e-6 ? (b.max[i] - b.min[i]) / 2 / Math.abs(d[i]) : Infinity)));
    const h = along(ed, at, d, skip).find((x) => x.t > out - 1), t = h ? Math.max(24, h.t - 12) : want; return { d, t: Math.min(want, t) };
  };
  const tilt = ([x, y]: [number, number]): Vec3 => norm([x, y, 0.38 * Math.hypot(x, y)]);
  if (side === 'above') { const r = back(norm([0.02, -0.12, 1])); return { eye: add(at, mul(r.d, r.t)), at }; }
  if (side) { const r = back(tilt(SIDES[side])); return { eye: add(at, mul(r.d, r.t)), at }; }
  const f = ed.views[0].forward, own = back(norm([-f[0], -f[1], Math.max(0.2, -f[2])]));
  // A door or a panel is seen from its broad side. Otherwise, where the user's own direction is blocked, use the side with the most room.
  const [w, l] = boxSize(b), thin = Math.max(w, l) > Math.min(w, l) * 2.5 ? (w < l ? 0 : 1) : -1;
  if (thin >= 0) { const s = Math.sign(own.d[thin as 0 | 1]) || 1, see = (k: number) => back(tilt(thin ? [0.35 * k, k] : [k, 0.35 * k])), p = see(s), q = see(-s); const r = p.t > want * 0.6 || p.t >= q.t ? p : q; return { eye: add(at, mul(r.d, r.t)), at }; }
  const r = own.t > want * 0.6 ? own : [own, ...Object.values(SIDES).map((s) => back(tilt(s)))].reduce((p, q) => (q.t > p.t * 1.05 ? q : p));
  return { eye: add(at, mul(r.d, r.t)), at };
}
export function aim(v: Viewport, eye: Vec3, at: Vec3) { const d = sub(at, eye); v.eye = eye; v.yaw = Math.atan2(d[1], d[0]) * 180 / Math.PI; v.pitch = Math.max(-89, Math.min(89, -Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI)); }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The parts of the editor a picture borrows. They are private there, since nothing else should draw this way. */
/** How one set of pictures differs from what the user has on screen. */
export interface Look { style?: Shade; previews?: Partial<Prefs['previews']>; /** Kinds of things to leave out, in place of what the user hides. */ without?: HideKind[]; only?: Set<number>; leave?: Set<number>; /** Draw what is hidden too. */ all?: boolean; fov?: number; /** The map the pictures are of. */ doc?: Editor['doc'] }
const kindOf = (ed: Editor, o: Entity): HideKind => { const c = classOf(o); return ed.doc.kids.has(o.uid) ? (c.startsWith('trigger_') ? 'triggers' : 'brushEnts') : /^prop_/.test(c) ? 'props' : 'points'; };
/** Whether an object is drawn in a picture. The hidden parts of logic gates never are. */
function shows(ed: Editor, k: Look): (u: number) => boolean {
  const see = (u: number): boolean => {
    const o = ed.doc.objects.get(u); if (!o || k.only && !k.only.has(u) || k.leave?.has(u)) return false;
    if (!k.all) return ed.isVisible(u);
    const h = ed.prefs.hide; if (o.kind === 'entity') return !hiddenIn(ed.doc, u) && !h.includes(kindOf(ed, o));
    return (o.parent === WORLD ? !h.includes('world') : see(o.parent)) && !(h.includes('tools') && o.sides.every((s) => isTool(s.material)));
  };
  return see;
}
interface Inside {
  gl: { domElement: HTMLCanvasElement } | null; gridC: HTMLCanvasElement; overC: HTMLCanvasElement; light(now: number): boolean; draw(): void;
  scene: { update(): boolean; stale: Set<number>; seen: number; visible(u: number): boolean; boxMat?: { visible: boolean }; spriteMats?: Map<string, { visible: boolean }>; leak?: { visible: boolean } | null; buckets?: Map<string, { model: { path: string }; meshes: { visible: boolean }[] }> };
  effects: { update(d: Editor['doc'], on: boolean): void }; overlays: { update(d: Editor['doc']): void }; particles: { root: { visible: boolean } };
  lib: { mats: Map<string, { ready: Promise<void>; [k: string]: unknown }>; modelRes: Map<string, unknown>; instRes: Map<string, unknown> };
}
const EMPTY = { changed: new Set<number>(), meta: false, selection: true };

/** Waits until textures, models and instances are in, up to a limit. */
export async function loaded(ed: Editor, ms = 12000) {
  const x = ed as unknown as Inside, end = performance.now() + ms;
  for (let quiet = 0; quiet < 2 && performance.now() < end;) {
    x.scene.update();
    const busy = [...x.lib.modelRes.values(), ...x.lib.instRes.values()].filter((p) => p instanceof Promise);
    let done = false; void Promise.all([...busy, ...[...x.lib.mats.values()].map((m) => m.ready)]).then(() => { done = true; }, () => { done = true; });
    await wait(0); while (!done && performance.now() < end) await wait(30);
    quiet = busy.length ? 0 : quiet + 1;
  }
}
/**
 * Draws one view the way the editor would and returns it as a JPEG. The user's own views are put back
 * and redrawn before the browser shows a frame, so nothing flickers on their screen.
 */
export async function shoot(ed: Editor, v: Viewport, game: boolean, bright: boolean, size: number, look: Look = {}): Promise<string> {
  const x = ed as unknown as Inside;
  if (!x.gl || !x.overC?.clientWidth) throw new Error('The map views are not on screen yet. Try again in a moment.');
  const doc = look.doc ?? ed.doc, still = () => { if (ed.doc !== doc) throw new Say('The user switched to another map while the pictures were taken. Call map_info to look at that one, or go back with open_map.'); }; still();
  const W = x.overC.clientWidth, H = x.overC.clientHeight;
  v.x = v.y = 0; v.w = Math.min(W, size); v.h = Math.min(H, Math.round(v.w * 0.625)); if (v.h < v.w * 0.625) v.w = Math.min(v.w, Math.round(v.h * 1.6));
  // Brushes made of nothing but tool textures are left out of the scene while those are hidden. Only the picture itself puts them in.
  const other = !!(look.only || look.leave || look.all || look.without), bare = !other && !game && ed.prefs.hide.includes('tools'), tools = bare ? [...ed.doc.objects.values()].filter((o) => o.kind === 'solid' && o.sides.every((q) => isTool(q.material))).map((o) => o.uid) : [];
  const borrow = <T,>(f: () => T, all = false): T => {
    const was = { views: ed.views, prefs: ed.prefs, tool: ed.tool, sel: ed.doc.selection, hover: ed.hover, fov: Viewport.fov, visible: x.scene.visible }, undo: (() => void)[] = [];
    const hide = (o: { visible: boolean } | null | undefined) => { if (o?.visible) { o.visible = false; undo.push(() => { o.visible = true; }); } };
    ed.views = [v, ...was.views.slice(1)]; ed.hover = null;
    ed.prefs = { ...was.prefs, layout: 'single', ...(bright ? { shade: 'textured' as const } : game ? { shade: 'lit' as const } : {}), ...(game ? { showGrid: false, showLinks: false } : all ? { hide: was.prefs.hide.filter((h) => h !== 'tools') } : {}), ...(look.style ? { shade: look.style } : {}), ...(look.without && all ? { hide: look.without } : look.all && all ? { hide: [] } : {}), ...(look.previews ? { previews: { ...was.prefs.previews, ...look.previews } } : {}) };
    if (look.fov) Viewport.fov = look.fov;
    // Lights and shadows do not ask what is visible, so leaving things out only changes what is drawn.
    // Overlays, ropes and sprites are kept apart from the scene, and only read what is visible when told to.
    const extras = () => { x.overlays.update(ed.doc); x.effects.update(ed.doc, ed.prefs.previews.effects); };
    const again = () => { if (all) for (const u of other ? ed.doc.objects.keys() : tools) x.scene.stale.add(u); if (all && other) x.scene.seen++; };
    try {
      if (all && other) x.scene.visible = shows(ed, look);
      if (all && (other || tools.length)) { again(); x.scene.update(); }
      if (all) { extras(); const on = [...ed.doc.objects.values()].some((o) => o.kind === 'entity' && /^(info_particle_system|func_instance)$/i.test(classOf(o)) && x.scene.visible(o.uid)); if (!on || !ed.prefs.previews.effects) hide(x.particles.root); }
      if (game) {
        ed.tool = { id: was.tool.id } as typeof was.tool;
        if (was.sel.size) { ed.doc.selection = new Set(); ed.scene.onDoc(EMPTY); }
        x.scene.update();
        hide(x.scene.leak); if (!v.flat) hide(x.scene.boxMat); for (const m of x.scene.spriteMats?.values() ?? []) hide(m);
        for (const b of x.scene.buckets?.values() ?? []) if (/^(models\/)?editor\/(?!prop_)/i.test(b.model.path)) b.meshes.forEach(hide);
        for (const [k, m] of x.lib.mats) if (/^tools\//.test(k) && !/black/.test(k)) for (const w of ['normal', 'selected', 'model', 'modelSel']) hide(m[w] as { visible: boolean });
      }
      return f();
    } finally {
      undo.forEach((u) => u());
      ed.views = was.views; ed.prefs = was.prefs; ed.tool = was.tool; ed.hover = was.hover; Viewport.fov = was.fov; x.scene.visible = was.visible;
      if (ed.doc.selection !== was.sel) { ed.doc.selection = was.sel; ed.scene.onDoc(EMPTY); }
      again(); x.scene.update(); if (all) extras(); x.draw(); ed.redraw();
    }
  };
  if (other || tools.length) { borrow(() => {}, true); await loaded(ed); still(); } // Their textures are only read once they are drawn.
  // Shadows arrive over several frames.
  if (!v.flat) for (const end = performance.now() + 6000; performance.now() < end;) { if (!borrow(() => { const stop = performance.now() + 60; let more = true; while (more && performance.now() < stop) more = x.light(performance.now()); return more; })) break; await wait(20); still(); }
  return borrow(() => {
    x.light(performance.now()); x.draw();
    const r = devicePixelRatio, c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = Math.round(v.w); c.height = Math.round(v.h);
    for (const l of [x.gridC, x.gl!.domElement, x.overC]) g.drawImage(l, 0, 0, v.w * r, v.h * r, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88).split(',')[1];
  }, bare || other || look.previews?.effects !== undefined);
}
export const newView = (k: ViewKind) => new Viewport(k);
