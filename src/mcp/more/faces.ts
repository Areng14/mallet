import { newEntity, type Tx } from '../../core/doc';
import { decalPicture, isDecal, readDecal } from '../../core/decal';
import { hiddenIn } from '../../core/gates';
import { fitRect, type Rect, writeRects } from '../../core/hotspot';
import { type Just, justify, spanOf } from '../../core/justify';
import { add, cross, dot, len, mul, norm, sub, type Vec3 } from '../../core/math';
import { mixWall, type Skin, wallAt } from '../../core/mix';
import { type Entity, isTool, keyOf, type Obj, type Side, type Solid, withKey } from '../../core/model';
import { cornersOf, flatOf, holds, isOverlay, type Overlay, type P2, readOverlay, sameSides, under, upright, writeOverlay } from '../../core/overlay';
import { faceAxes, geoOf } from '../../core/solid';
import { flatArea, flipAt, middle, type Ref, scaleAt, slide, touch, turnAt } from '../../core/texture';
import type { FaceTool } from '../../view/tools';
import { alignSide, defaultKeys, wrapFrom } from '../../view/tools';
import { angleOf, sizeOf } from '../../view/overlaytool';
import { type Args, type Claude, facing, fix, round, type Run, wait, within } from '../host';
import { type Content, Pack, Say } from '../say';
import { along } from '../shot';
import { assetsRun } from './assets';

const low = (m: string) => m.toLowerCase().replace(/\\/g, '/');
type Get = (uid: number) => Obj | undefined;
/** Loads what is needed to know how big these pictures are. */
export async function sizes(c: Claude, names: Iterable<string>, ms = 20000) { const l = [...new Set([...names].map(low))].map((m) => c.ed.lib.material(m)); await Promise.race([Promise.all(l.map((m) => m.ready)), wait(ms)]); }
const unread = (c: Claude, name: string) => (c.ed.lib.material(name).state === 'loading' ? `the picture of ${name} is still loading. Try again in a moment.` : `the picture of ${name} could not be read.`);
const sizeOfMat = (c: Claude, name: string): [number, number] | null => { const m = c.ed.lib.material(name); return m.state === 'ok' ? [m.width, m.height] : null; };
/** The brushes a target means. */
function brushesOf(c: Claude, target: unknown, get: Get, what = 'target'): Solid[] {
  const out = new Map<number, Solid>();
  for (const o of c.resolve(target, what)) for (const s of o.kind === 'solid' ? [o] : c.d.childrenOf(o.uid)) { const now = get(s.uid); if (now?.kind === 'solid') out.set(now.uid, now); }
  if (!out.size) throw new Say(`${what} has no brushes, so it has no faces.`);
  for (const s of out.values()) if (c.ed.isLocked(s.uid)) throw new Say(`${c.label(s)} is locked by the user, so it was left alone.`);
  return [...out.values()];
}
const picks = (c: Claude) => { const t = c.ed.tool as FaceTool; return t.id === 'face' ? t.faces : []; };
/** Faces by side number or by the way they face. */
function chosen(c: Claude, l: Solid[], want: unknown[] | undefined): Ref[] {
  const w = want?.map((q) => String(q).trim().toLowerCase()), hit = new Set<string>(), out: Ref[] = [];
  for (const s of l) { const g = geoOf(s); s.sides.forEach((x, i) => { const k = [String(x.id), facing(g.planes[i].n)]; if (!w) out.push({ uid: s.uid, side: i }); else if (k.some((q) => w.includes(q))) { k.forEach((q) => hit.add(q)); out.push({ uid: s.uid, side: i }); } }); }
  for (const q of w ?? []) if (!hit.has(q)) throw new Say(`these brushes have no face "${q}". Use top, bottom, north, south, east, west, or a side number from inspect.`);
  return out;
}
function oneFace(c: Claude, x: { target: unknown; face?: unknown }, get: Get, what: string): Ref {
  if (x.face === undefined) throw new Say(`${what} needs face: a side number, or top, bottom, north, south, east or west.`);
  const l = chosen(c, brushesOf(c, x.target, get, `${what}.target`), [x.face]); if (l.length !== 1) throw new Say(`${what} matches ${l.length} faces. Give one brush and one side number.`);
  if ((geoOf(get(l[0].uid) as Solid).faces[l[0].side]?.length ?? 0) < 3) throw new Say(`${what}: that face has no shape, because its brush is broken.`);
  return l[0];
}
/** Whether two faces meet along an edge, or lie side by side on one surface. */
function meet(a: { poly: Vec3[]; n: Vec3; d: number }, b: { poly: Vec3[]; n: Vec3; d: number }): boolean {
  if (dot(a.n, b.n) > 0.9999) return Math.abs(a.d - b.d) < 0.1 && touch(a.poly, b.poly, a.n);
  const dir = cross(a.n, b.n); if (len(dir) < 1e-4) return false; const u = norm(dir);
  const on = (poly: Vec3[], n: Vec3, d: number) => { const t: number[] = []; poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length], x = dot(n, p) - d, y = dot(n, q) - d; if (Math.abs(x) < 0.1) t.push(dot(u, p)); else if (Math.abs(y) >= 0.1 && x * y < 0) t.push(dot(u, add(p, mul(sub(q, p), x / (x - y))))); }); return t.length > 1 ? [Math.min(...t), Math.max(...t)] : null; };
  const p = on(a.poly, b.n, b.d), q = on(b.poly, a.n, a.d); return !!p && !!q && Math.min(p[1], q[1]) - Math.max(p[0], q[0]) > 0.5;
}
const HOW: Record<string, Just> = { left: 'l', right: 'r', top: 't', bottom: 'b', center: 'c' };
const groupsOf = (m: number) => Array.from({ length: 32 }, (_, i) => i + 1).filter((i) => (m >>> (i - 1)) & 1);
/** How a texture lies on a face, in the numbers the Texture panel shows. */
function laid(c: Claude, s: Side, poly: Vec3[], n: Vec3) {
  const px = sizeOfMat(c, s.material), out: Record<string, unknown> = { side: s.id, shift: [fix(s.u.shift), fix(s.v.shift)] };
  if (s.rotation) out.rotation = fix(s.rotation);
  if (poly.length > 2) { const [u, v] = faceAxes(n), w = (a: Vec3) => { const l = poly.map((p) => dot(p, a)); return fix(Math.max(...l) - Math.min(...l)); }; out.size = [w(u), w(v)]; if (px) { const b = spanOf(s, poly); out.repeats = [fix((b.u1 - b.u0) / px[0]), fix((b.v1 - b.v0) / px[1])]; } }
  if (s.lightmap !== 16) out.lightmap = s.lightmap; if (s.smoothing) out.smooth = groupsOf(s.smoothing);
  return out;
}
const ACTS = ['material', 'reset', 'align', 'wrap', 'hotspot', 'scale', 'rotation', 'turn', 'flip', 'repeats', 'line_up', 'shift', 'move', 'random', 'lightmap', 'smooth'];
const NEEDS_SIZE = ['repeats', 'line_up', 'random'];

async function texture(c: Claude, a: Args) {
  const d = c.d, notes = new Set<string>(), touched = new Map<string, Ref>(), now: Get = (u) => d.objects.get(u); let pictures = 0;
  const target = (x: Args, get: Get): Ref[] => {
    let l: Ref[]; const all = x.target === 'all', only = x.only_material && low(x.only_material);
    if (x.target === 'picked') { if (x.faces) throw new Say('faces does not go with "picked", which already means exact faces.'); l = picks(c).filter((r) => (get(r.uid) as Solid | undefined)?.sides[r.side]); if (!l.length) throw new Say('The user has no faces picked. They pick them with the Texture tool.'); const bad = l.find((r) => c.ed.isLocked(r.uid)); if (bad) throw new Say(`${c.label(get(bad.uid)!)} is locked by the user, so it was left alone.`); }
    else if (all) {
      if (!only && !x.faces) throw new Say('"all" means every brush in the map, so it needs only_material or faces.');
      const s = [...d.objects.keys()].map(get).filter((o): o is Solid => o?.kind === 'solid'), free = s.filter((o) => !c.ed.isLocked(o.uid)); if (free.length < s.length) notes.add(`${s.length - free.length} locked ${s.length - free.length === 1 ? 'brush was' : 'brushes were'} left alone.`);
      l = chosen(c, free, x.faces);
    } else l = chosen(c, brushesOf(c, x.target, get), x.faces);
    if (only) l = l.filter((r) => low((get(r.uid) as Solid).sides[r.side].material) === only);
    if (x.spread) {
      if (l.length > 200) throw new Say(`spread works from at most 200 faces, and these are ${l.length}.`);
      const s = [...d.objects.keys()].map(get).filter((o): o is Solid => o?.kind === 'solid' && !c.ed.isLocked(o.uid)), more = new Map(l.map((r) => [`${r.uid} ${r.side}`, r])); for (const r of l) for (const q of flatArea(s, r, true)) more.set(`${q.uid} ${q.side}`, q); l = [...more.values()];
    }
    return l;
  };
  const plan = (x: Args) => {
    const has = (k: string) => x[k] !== undefined && (x[k] !== false || k === 'smooth'), on = ACTS.filter(has); if (!on.length) throw new Say(`nothing to change. Give one of ${ACTS.join(', ')}.`);
    const clash = (k: string, l: string[]) => { const q = has(k) && l.find(has); if (q) throw new Say(`${k} and ${q} do not go together, since both set the same thing. Give one.`); };
    clash('repeats', ['scale']); clash('wrap', ['align', 'reset', 'hotspot', 'repeats', 'as_one']); clash('hotspot', ['align', 'reset', 'scale', 'repeats', 'line_up', 'shift', 'random']); clash('random', ['shift', 'line_up']); clash('rotation', ['turn']); clash('shift', ['line_up', 'repeats']); clash('reset', ['scale', 'align']);
    if ([x.scale].flat().some((v) => v === 0)) throw new Say('scale cannot be 0. The usual value is 0.25.');
    if (x.repeats?.some((v: number) => v < 0)) throw new Say('repeats cannot be below 0. Use flip to mirror.');
    if (x.repeats?.every((v: number) => !v)) throw new Say('one of the two repeats must be above 0.');
    if (x.pictures && !(x.only_material && x.material && x.target === 'all')) throw new Say('pictures goes with target "all", only_material and material.');
    if (typeof x.smooth === 'number' && !Number.isInteger(x.smooth)) throw new Say('a smoothing group is a whole number from 1 to 32.');
    if (x.material) c.mat(x.material); return has;
  };
  // Sizes of pictures and hotspots take time to read, and the change itself cannot wait.
  const need = new Set<string>(), spots = new Map<string, Rect[]>();
  const measured = a.items.some((x: Args, i: number) => within(`Item ${i + 1}`, () => { const has = plan(x); return has('hotspot') || NEEDS_SIZE.some(has); }));
  if (measured) a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
    if (x.material) need.add(low(c.mat(x.material))); else if (x.only_material) need.add(low(x.only_material)); else for (const r of target({ ...x, spread: false }, now)) need.add(low((now(r.uid) as Solid).sides[r.side].material));
    if (x.wrap) { const r = oneFace(c, x.wrap, now, 'wrap'); need.add(low((now(r.uid) as Solid).sides[r.side].material)); }
  }));
  if (need.size) await sizes(c, need, 20000);
  if (a.items.some((x: Args) => x.hotspot)) for (const m of need) spots.set(m, await rectsOf(c, m));
  if (c.d !== d) throw new Say('The user opened another map in the meantime, so nothing was changed.');
  const px = (s: Side) => { const z = sizeOfMat(c, s.material); if (!z) throw new Say(unread(c, s.material)); return z; };

  c.edit(a.items.length === 1 ? 'Texture faces' : `Texture faces, ${a.items.length} changes`, (t: Tx) => {
    const get: Get = (u) => t.get(u);
    a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
      const has = plan(x), mat = x.material && c.mat(x.material); let l = target(x, get);
      const geo = (r: Ref) => { const g = geoOf(get(r.uid) as Solid); return { poly: g.faces[r.side], n: g.planes[r.side].n, d: g.planes[r.side].d }; };
      const flat = l.filter((r) => (geo(r).poly?.length ?? 0) < 3); if (flat.length && ACTS.some((k) => k !== 'material' && has(k))) { l = l.filter((r) => !flat.includes(r)); notes.add('Faces of broken brushes were skipped.'); if (!l.length) throw new Say('those faces have no shape, because their brush is broken. See problems.'); }
      const put = (r: Ref, s: Side) => { const o = get(r.uid) as Solid; t.set({ ...o, sides: o.sides.map((q, k) => (k === r.side ? s : q)) }); touched.set(`${r.uid} ${r.side}`, r); }, sideOf = (r: Ref) => (get(r.uid) as Solid).sides[r.side];
      if (x.pictures) {
        const from = low(x.only_material);
        for (const e of d.entities()) { const now = t.get(e.uid) as Entity | undefined, k = isOverlay(now) ? 'material' : isDecal(now) ? 'texture' : null; if (now && k && low(keyOf(now, k) ?? '') === from && !c.ed.isLocked(e.uid)) { t.set(withKey(now, k, mat)); pictures++; } }
        if (!l.length && pictures) return;
      }
      if (!l.length) throw new Say(`no face matched${x.only_material ? ` "${x.only_material}"` : ''}. inspect shows the faces and their materials.`);
      if (x.wrap) {
        const from = oneFace(c, x.wrap, get, 'wrap'), left = new Set(l.filter((r) => r.uid !== from.uid || r.side !== from.side)); if (!left.size) throw new Say('wrap needs other faces than the one it starts from.');
        // Goes from face to face along the edges they share, so each one carries on from its neighbor.
        const done = [from]; for (let k = 0; k < done.length; k++) for (const r of [...left]) if (meet(geo(done[k]), geo(r))) { left.delete(r); const s = sideOf(r), src = sideOf(done[k]); put(r, wrapFrom(src, { ...s, material: mat ?? src.material })); done.push(r); }
        for (const r of left) { const s = sideOf(r), src = sideOf(from); put(r, wrapFrom(src, { ...s, material: mat ?? src.material })); }
        if (left.size) notes.add(`${left.size} of the faces ${left.size === 1 ? 'does' : 'do'} not touch the others, so the texture was carried over as if the surfaces met.`);
        l = done.slice(1).concat([...left]);
      }
      const every = l.flatMap((r) => geo(r).poly ?? []), mid = every.length ? middle(every) : [0, 0, 0] as Vec3, first = { ...sideOf(l[0]) };
      if (x.as_one && l.some((r) => dot(geo(r).n, geo(l[0]).n) < 0.99)) throw new Say('as_one is for faces that look the same way. Use wrap to go round corners.');
      for (const r of l) {
        const { poly, n } = geo(r), pts = x.as_one ? every : poly, p = poly?.length ? (x.as_one ? mid : middle(poly)) : mid; let s = sideOf(r);
        if (x.as_one && ['repeats', 'line_up'].some(has)) s = { ...s, u: { ...first.u }, v: { ...first.v }, rotation: first.rotation };
        if (mat) s = { ...s, material: mat };
        if (x.reset === 'scale') s = scaleAt(s, p, 0.25 / s.u.scale, 0.25 / s.v.scale); else if (x.reset) { const q = alignSide(s, 'world'); s = { ...q, u: { ...q.u, scale: 0.25, shift: 0 }, v: { ...q.v, scale: 0.25, shift: 0 } }; }
        if (x.align) s = alignSide(s, x.align);
        if (x.hotspot) { const set = spots.get(low(s.material)) ?? [], alt = x.hotspot === 'second'; if (!set.some((q) => !!q.alt === alt)) throw new Say(`${s.material} has no ${alt ? 'second set of ' : ''}hotspots. The hotspots tool shows and sets them.`); s = fitRect(s, pts, n, set, { alt }); }
        if (x.scale !== undefined) { const [kx, ky] = Array.isArray(x.scale) ? x.scale : [x.scale, x.scale]; s = scaleAt(s, p, kx / s.u.scale, ky / s.v.scale); }
        const deg = has('rotation') ? x.rotation - s.rotation : 0; if (deg) s = turnAt(s, p, deg);
        if (x.turn) s = turnAt(s, p, dot(cross(s.u.axis, s.v.axis), n) < 0 ? x.turn : -x.turn);
        if (x.flip) s = flipAt(s, p, x.flip === 'x');
        if (x.repeats) { const q = justify(s, pts, px(s), 'fit', [x.repeats[0] || 1, x.repeats[1] || 1]); s = { ...s, u: x.repeats[0] ? q.u : s.u, v: x.repeats[1] ? q.v : s.v }; }
        for (const h of x.line_up ?? []) s = justify(s, pts, px(s), HOW[h]);
        if (x.shift) s = { ...s, u: { ...s.u, shift: x.shift[0] }, v: { ...s.v, shift: x.shift[1] } };
        if (x.move) s = slide(s, x.move);
        if (x.random) { const [w, h] = px(s); s = { ...s, u: { ...s.u, shift: Math.floor(Math.random() * w / 16) * 16 }, v: { ...s.v, shift: Math.floor(Math.random() * h / 16) * 16 } }; }
        if (x.lightmap) s = { ...s, lightmap: x.lightmap };
        if (x.smooth !== undefined) s = { ...s, smoothing: x.smooth === false ? 0 : x.smooth === true ? s.smoothing || 1 : (1 << (x.smooth - 1)) >>> 0 };
        if (![s.u.scale, s.v.scale, s.u.shift, s.v.shift].every(Number.isFinite) || !s.u.scale || !s.v.scale) throw new Say(`the texture on side ${s.id} would have no size left. Try align "face" first.`);
        put(r, s);
      }
    }));
  });
  const l = [...touched.values()], brushes = new Set(l.map((r) => r.uid)).size; if (l.length <= 24) await sizes(c, l.map((r) => (now(r.uid) as Solid).sides[r.side].material), 3000);
  return { done: [l.length && `${l.length} ${l.length === 1 ? 'face' : 'faces'} on ${brushes} ${brushes === 1 ? 'brush' : 'brushes'} changed.`, pictures && `${pictures} overlays or decals now show the new material.`].filter(Boolean).join(' '),
    faces: l.slice(0, 24).map((r) => { const o = now(r.uid) as Solid, s = o.sides[r.side], g = geoOf(o); return { brush: o.id, faces: facing(g.planes[r.side].n), material: s.material, scale: [fix4(s.u.scale), fix4(s.v.scale)], ...laid(c, s, g.faces[r.side], g.planes[r.side].n) }; }), ...(l.length > 24 ? { not_shown: l.length - 24 } : {}), ...(notes.size ? { notes: [...notes] } : {}) };
}
const fix4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

// ---- overlays and decals
const TOWARD: Record<string, Vec3> = { up: [0, 0, 1], down: [0, 0, -1], north: [0, 1, 0], south: [0, -1, 0], east: [1, 0, 0], west: [-1, 0, 0] };
const less = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]], midOf = (w: Overlay): P2 => [0, 1].map((i) => w.pts.reduce((s, p) => s + p[i], 0) / 4) as P2;
const quad = (w: number, h: number): P2[] => [[-w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2], [w / 2, -h / 2]];
const turned = (w: Overlay, deg: number): Overlay => { const m = midOf(w), a = deg * Math.PI / 180, k = Math.cos(a), q = Math.sin(a); return { ...w, pts: w.pts.map((p) => { const [x, y] = less(p, m); return [m[0] + x * k - y * q, m[1] + x * q + y * k] as P2; }) }; };
/** Keeps the origin in the middle, where the entity's marker is. */
const centered = (w: Overlay): Overlay => { const m = midOf(w); return { ...w, o: add(w.o, add(mul(w.u, m[0]), mul(w.v, m[1]))), pts: w.pts.map((p) => less(p, m)) }; };
function resized(w: Overlay, [W, H]: P2): Overlay {
  const m = midOf(w), [a, b] = sizeOf(w), ex = less(w.pts[3], w.pts[0]), ey = less(w.pts[1], w.pts[0]), X: P2 = [ex[0] / (a || 1), ex[1] / (a || 1)], Y: P2 = [ey[0] / (b || 1), ey[1] / (b || 1)];
  return { ...w, pts: quad(W, H).map((p) => [m[0] + X[0] * p[0] + Y[0] * p[1], m[1] + X[1] * p[0] + Y[1] * p[1]] as P2) };
}
interface Spot { s: Solid; i: number; at: Vec3; n: Vec3 }
const within1 = (poly: Vec3[], n: Vec3, p: Vec3) => [1, -1].some((k) => poly.every((a, i) => { const b = poly[(i + 1) % poly.length], m = cross(n, sub(b, a)); return k * dot(m, sub(p, a)) / (len(m) || 1) > -1; }));
/** Finds the surface a picture should go on. */
function spotFor(c: Claude, x: Args): Spot | null {
  const d = c.d, now: Get = (u) => d.objects.get(u), land = (s: Solid) => s.sides.some((q) => q.disp);
  const onto = (s: Solid, i: number, p: Vec3): Spot => {
    const g = geoOf(s), { n, d: far } = g.planes[i], at = sub(p, mul(n, dot(n, p) - far)); if (!s.sides[i].disp) return { s, i, n, at };
    // Terrain stands off the flat face it is made of. Of several layers the one nearest to the point counts.
    const hit = [1, -1].map((k) => c.ed.rayDisp(add(p, mul(n, 0.01 * k)), mul(n, -k), s)).filter((h) => h?.face === i).sort((a, b) => a!.t - b!.t)[0]; return { s, i, n, at: hit?.point ?? at };
  };
  if (x.toward && !x.at) throw new Say('toward needs at: the point to look from.');
  if (x.face !== undefined && x.on === undefined) throw new Say('face needs on: the brush.');
  if (x.on !== undefined) {
    if (x.toward) throw new Say('give on or toward, not both.');
    let r: Ref; if (x.face !== undefined || !x.at) r = oneFace(c, { target: x.on, face: x.face }, now, 'on'); else { const l = chosen(c, brushesOf(c, x.on, now, 'on'), undefined).filter((q) => { const s = now(q.uid) as Solid; return !land(s) || s.sides[q.side].disp; }).map((q) => { const s = now(q.uid) as Solid, g = geoOf(s), p = g.faces[q.side], z = onto(s, q.side, x.at); return { q, far: p?.length > 2 && within1(p, z.n, z.at) ? len(sub(z.at, x.at)) : Infinity }; }).sort((p, q) => p.far - q.far); if (!Number.isFinite(l[0].far)) throw new Say('no face of that brush is next to at. Give face.'); r = l[0].q; }
    const s = now(r.uid) as Solid, poly = geoOf(s).faces[r.side], z = onto(s, r.side, x.at ?? middle(poly)); if (!within1(poly, z.n, z.at)) throw new Say(`[${x.at.join(', ')}] is not in front of that face. Its middle is [${round(middle(poly)).join(', ')}].`); return z;
  }
  if (!x.at) return null;
  if (x.toward) { const h = along(c.ed, x.at, TOWARD[x.toward]).find((q) => q.face !== undefined && q.face >= 0 && d.objects.get(q.uid)?.kind === 'solid'); if (!h) throw new Say(`there is no surface ${x.toward} of [${x.at.join(', ')}].`); return { s: now(h.uid) as Solid, i: h.face!, at: h.point, n: geoOf(now(h.uid) as Solid).planes[h.face!].n }; }
  let best = 16.01, z: Spot | null = null;
  for (const o of d.objects.values()) { if (o.kind !== 'solid' || !c.ed.isVisible(o.uid)) continue; const g = geoOf(o), bumpy = land(o); if (!bumpy && (g.box.min.some((v, i) => x.at[i] < v - 16) || g.box.max.some((v, i) => x.at[i] > v + 16))) continue; g.faces.forEach((f, i) => { if (f.length < 3 || bumpy && !o.sides[i].disp || isTool(o.sides[i].material)) return; const q = onto(o, i, x.at), far = len(sub(q.at, x.at)); if (far < best && within1(f, q.n, q.at)) { best = far; z = q; } }); }
  if (!z) throw new Say(`no surface is within 16 units of [${x.at.join(', ')}]. Give toward to look for one farther off, or on with face.`); return z;
}
const sidesAt = (c: Claude) => { const m = new Map<number, Solid>(); for (const o of c.d.objects.values()) if (o.kind === 'solid') for (const s of o.sides) m.set(s.id, o); return m; };
function shown(c: Claude, w: Overlay) { const at = sidesAt(c); return w.sides.slice(0, 40).map((id) => { const o = at.get(id), i = o?.sides.findIndex((s) => s.id === id) ?? -1; return o ? { brush: o.id, side: id, faces: facing(geoOf(o).planes[i].n) } : { side: id, missing: true }; }); }
/** An overlay in the numbers the Overlay panel shows. */
const looks = (c: Claude, w: Overlay) => ({ material: w.material, size: sizeOf(w).map(fix), angle: angleOf(w), repeats: [w.tu, w.tv].map(([a, b]) => fix(Math.abs(b - a))), ...(w.tu[1] < w.tu[0] ? { flipped_x: true } : {}), ...(w.tv[0] < w.tv[1] ? { flipped_y: true } : {}), order: w.order, faces_out: facing(w.n), corners: cornersOf(w).map(round), shows_on: shown(c, w), ...(w.sides.length > 40 ? { more_faces: w.sides.length - 40 } : {}) });
const natural = (c: Claude, mat: string, most = 512): P2 => { const m = c.ed.lib.material(mat); if (m.state !== 'ok') throw new Say(unread(c, mat)); const k = Math.min(1, most / Math.max(m.width, m.height)) * (m.vmt?.decalScale ?? 0.25); return [m.width * k, m.height * k]; };

async function placePicture(c: Claude, a: Args) {
  const d = c.d, notes = new Set<string>(), made: number[] = [], now: Get = (u) => d.objects.get(u), old = new Map<Args, Entity[]>(), need = new Set<string>();
  a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
    if (x.material) need.add(c.mat(x.material));
    if (x.target === undefined) { if (!x.material) throw new Say('a new picture needs a material. Signs and overlays are often under signage, overlays or decals in search_assets.'); return; }
    if (x.kind) throw new Say('kind is only for new pictures.');
    const l = c.resolve(x.target).map((o) => { if (!isOverlay(o) && !isDecal(o)) throw new Say(`${c.label(o)} is not an overlay or decal.`); if (c.ed.isLocked(o.uid)) throw new Say(`${c.label(o)} is locked by the user, so it was left alone.`); if (hiddenIn(d, o.uid)) throw new Say(`${c.label(o)} is part of a logic gate.`); return o as Entity; });
    if (l.length > 1 && (x.at || x.on !== undefined)) throw new Say('only one picture at a time can be moved to a place.');
    for (const e of l) { const w = readOverlay(e), m = isDecal(e) ? readDecal(e).material : w?.material; if (m) need.add(m); } old.set(x, l);
  }));
  await sizes(c, need); if (c.d !== d) throw new Say('The user opened another map in the meantime, so nothing was changed.');
  c.edit(a.items.every((x: Args) => x.target === undefined) ? a.items.length === 1 ? 'Place picture' : `Place ${a.items.length} pictures` : 'Change picture', (t) => {
    a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
      const spot = spotFor(c, x), l = old.get(x), mat = x.material && c.mat(x.material), EXTRA = ['size', 'angle', 'repeats', 'flip', 'fit', 'order', 'faces'];
      const decal = l ? l.some(isDecal) : x.kind === 'decal'; if (decal) for (const k of EXTRA) if (x[k] !== undefined) throw new Say(`${k} is only for overlays. The game sizes and turns decals by itself.`);
      const stick = (m: string) => { const w = decalPicture(spot!.at, m, natural(c, m, Infinity), d, spot!.n); if (!w) throw new Say('there is no surface there for a decal.'); return w; };
      if (x.fit && (x.size || x.angle !== undefined)) throw new Say('fit sets the size and angle itself.'); if (x.size?.some((v: number) => v < 1)) throw new Say('size must be at least 1 unit each way.'); if (x.repeats?.some((v: number) => v <= 0)) throw new Say('repeats must be above 0.');
      const lay = (w: Overlay, auto: boolean) => {
        if (spot) {
          if (isTool(spot.s.sides[spot.i].material)) throw new Say(`that face has ${spot.s.sides[spot.i].material}, which the game does not draw.`);
          if (!holds(d, spot.s)) throw new Say(`the game draws overlays only on world brushes and func_detail, not on ${c.label(spot.s)}. A decal works there.`);
          if (dot(spot.n, w.n) < 0.999999) { const deg = angleOf(w); w = turned({ ...w, n: spot.n, ...upright(spot.n), pts: quad(...sizeOf(w)) }, deg); } w = { ...centered(w), o: spot.at };
        }
        if (mat) w = { ...w, material: mat }; if (x.size) w = resized(w, x.size); if (x.angle !== undefined) w = turned(w, x.angle - angleOf(w));
        if (x.fit) {
          const find = spot ?? (() => { const at = sidesAt(c); for (const id of w.sides) { const s = at.get(id), k = s?.sides.findIndex((q) => q.id === id) ?? -1; if (s && dot(geoOf(s).planes[k].n, w.n) > 0.99 && within1(geoOf(s).faces[k], w.n, w.o)) return { s, i: k }; } return null; })(); if (!find) throw new Say('it is not on a face it could fill. Give on and face.');
          const deg = angleOf(w); if (deg) w = turned(w, -deg); const f = geoOf(find.s).faces[find.i].map((q) => flatOf(w, q)), xs = f.map((q) => q[0]), ys = f.map((q) => q[1]), [L, R, B, T] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; w = { ...w, pts: [[L, B], [L, T], [R, T], [R, B]] };
        }
        if (x.repeats) { const [rx, ry] = x.repeats, fx = w.tu[1] < w.tu[0], fy = w.tv[0] < w.tv[1]; w = { ...w, tu: fx ? [rx, 0] : [0, rx], tv: fy ? [0, ry] : [ry, 0] }; }
        if (x.flip === 'x') w = { ...w, tu: [w.tu[1], w.tu[0]] }; if (x.flip === 'y') w = { ...w, tv: [w.tv[1], w.tv[0]] };
        if (x.order !== undefined) w = { ...w, order: x.order }; w = centered(w);
        if (Array.isArray(x.faces)) {
          const at = sidesAt(c), ids = x.faces.map(Number) as number[];
          for (const id of ids) { const s = at.get(id), k = s?.sides.findIndex((q) => q.id === id) ?? -1; if (!s) throw new Say(`no brush has side ${id}. Side numbers come from inspect.`); if (!holds(d, s)) throw new Say(`side ${id} is on ${c.label(s)}, and the game draws overlays only on world brushes and func_detail.`); if (dot(geoOf(s).planes[k].n, w.n) < 0.05) throw new Say(`side ${id} faces away from the picture.`); }
          w = { ...w, sides: [...new Set(ids)] };
        } else if (auto || x.faces === 'auto') w = { ...w, sides: under(w, d) };
        if (!w.sides.length) throw new Say('there is no surface under the picture.');
        for (const e of d.entities()) { if (made.includes(e.uid)) continue; const q = isOverlay(e) && t.get(e.uid) && !l?.includes(e) ? readOverlay(t.get(e.uid) as Entity) : null; if (!q || q.order !== w.order || dot(q.n, w.n) < 0.99 || !q.sides.some((s) => w.sides.includes(s))) continue; const p = cornersOf(q).map((k) => flatOf(w, k)), lap = [0, 1].every((k) => Math.min(Math.max(...p.map((v) => v[k])), Math.max(...w.pts.map((v) => v[k]))) - Math.max(Math.min(...p.map((v) => v[k])), Math.min(...w.pts.map((v) => v[k]))) > 0.5); if (lap) notes.add(`It overlaps ${c.label(e)} with the same order, so either could end up in front. Give the front one a higher order.`); }
        return w;
      };
      if (!l) {
        if (!spot) throw new Say('say where it goes: on with face, or at.');
        if (decal) { if (isTool(spot.s.sides[spot.i].material)) throw new Say(`that face has ${spot.s.sides[spot.i].material}, which the game does not draw.`); c.cls('infodecal'); const w = stick(mat); made.push(t.add(withKey(newEntity(defaultKeys(c.ed, 'infodecal', round(w.o))), 'texture', mat)).uid); return; }
        c.cls('info_overlay'); let [w, h] = natural(c, mat);
        if (x.repeats) { w *= x.repeats[0]; h *= x.repeats[1]; } else { const e = upright(spot.n), f = geoOf(spot.s).faces[spot.i], room = [e.u, e.v].map((k) => { const v = f.map((q) => dot(q, k)); return Math.max(...v) - Math.min(...v); }), k = Math.min(1, room[0] / w, room[1] / h); w *= k; h *= k; }
        const r = lay({ o: spot.at, n: spot.n, ...upright(spot.n), pts: quad(w, h), tu: [0, 1], tv: [1, 0], material: mat, sides: [], order: 0 }, true); made.push(t.add(writeOverlay(newEntity(defaultKeys(c.ed, 'info_overlay', r.o)), r)).uid); return;
      }
      if (!mat && !spot && EXTRA.every((k) => x[k] === undefined)) throw new Say('nothing to change.');
      for (const e0 of l) {
        const e = t.get(e0.uid) as Entity; made.push(e.uid);
        if (isDecal(e)) { let r = e; if (mat) r = withKey(r, 'texture', mat); if (spot) r = withKey(r, 'origin', round(stick(mat ?? readDecal(e).material).o).join(' ')); t.set(r); continue; }
        const w = readOverlay(e); if (!w) throw new Say(`${c.label(e)} is broken: it has no shape. Delete it and place a new one.`);
        // Faces picked by hand stay as they are, unless the picture goes somewhere else.
        t.set(writeOverlay(e, lay(w, !!spot || !w.sides.length || sameSides(w.sides, under(w, d)))));
      }
    }));
  });
  return { done: 'Done.', pictures: [...new Set(made)].slice(0, 40).map((u) => { const e = now(u) as Entity; return { id: e.id, ...pictureFacts(c, e) }; }), ...(notes.size ? { notes: [...notes] } : {}) };
}
function pictureFacts(c: Claude, e: Entity): object {
  if (isDecal(e)) { const { at, material } = readDecal(e), m = c.ed.lib.material(material), k = m.vmt?.decalScale ?? 0.25, w = decalPicture(at, material, [m.width * k, m.height * k], c.d); return { decal: { material, at: round(at), ...(m.state === 'missing' ? { missing: 'The game has no such material.' } : {}), ...(w ? { size: sizeOf(w).map(fix), faces_out: facing(w.n), shows_on: shown(c, w) } : { broken: 'No surface is close enough, so it will not show.' }) } }; }
  const w = readOverlay(e); return { overlay: w ? looks(c, w) : { broken: 'Its shape keys are missing or wrong, so it will not show.' } };
}

// ---- mixes and hotspots
async function mixTextures(c: Claude, a: Args) {
  const d = c.d, ed = c.ed, at = oneFace(c, { target: a.target, face: a.face }, (u) => d.objects.get(u), 'target'), set = [...new Set<string>(a.materials.map((m: string) => c.mat(m)))]; if (set.length < 2) throw new Say('Give at least two different materials.');
  await sizes(c, set); const auto = (ed as unknown as { tools: { face: FaceTool } }).tools.face.auto as unknown as { look(m: string): Promise<number> }, k = a.scale ?? 0.25, skins: Skin[] = [];
  for (const material of set) { const z = sizeOfMat(c, material); if (!z) throw new Say(`The picture of ${material} could not be read.`); skins.push({ material, w: z[0] * k, h: z[1] * k, px: z, busy: await auto.look(material) }); }
  if (c.d !== d) throw new Say('The user opened another map in the meantime, so nothing was changed.');
  const free = [...d.objects.values()].filter((o): o is Solid => o.kind === 'solid' && ed.isVisible(o.uid) && !ed.isLocked(o.uid)), w = wallAt(free, at, new Set(set.map(low))); if (!w) throw new Say('That face is hidden, or its brush has terrain, which can only have one texture.');
  const seed = a.seed ?? Math.floor(Math.random() * 1e6), was = new Set(d.objects.keys()), cut = a.cut ?? true; let more = 0;
  if (cut && w.refs.length > 400) throw new Say(`That wall is ${w.refs.length} brushes, which is too many to cut. Use cut false.`);
  c.edit('Mix textures', (t) => { more = mixWall(t, w, skins, seed, cut); });
  const all = [...w.refs.map((r) => r.uid), ...[...d.objects.keys()].filter((u) => !was.has(u))].map((u) => d.objects.get(u)).filter((o): o is Solid => o?.kind === 'solid'), used = new Map<string, number>(); for (const o of all) { const g = geoOf(o); o.sides.forEach((s, i) => { if (dot(g.planes[i].n, w.n) > 0.999 && Math.abs(g.planes[i].d - w.d) < 0.05) used.set(s.material, (used.get(s.material) ?? 0) + 1); }); }
  return { done: more ? `Covered the wall, which is now ${all.length} brushes instead of ${w.refs.length}.` : 'Covered the wall without cutting it.', seed, faces_per_material: Object.fromEntries(used), brushes: all.slice(0, 80).map((o) => o.id), ...(all.length > 80 ? { more_brushes: all.length - 80 } : {}), next: 'For another arrangement, undo and call again with another seed.' };
}
/** The hotspots of a material, waiting until they are read. */
export async function rectsOf(c: Claude, mat: string): Promise<Rect[]> { for (let i = 0; i < 100; i++) { const l = c.ed.hotspots.get(mat); if (l) return l; await wait(50); } throw new Say(`The hotspots of ${mat} could not be read. Try again.`); }
async function hotspots(c: Claude, a: Args) {
  const mat = low(c.mat(a.material)), ed = c.ed, was = await rectsOf(c, mat); await sizes(c, [mat]); const z = sizeOfMat(c, mat); if (!z) throw new Say(`The picture of ${mat} could not be read.`);
  const say = (l: Rect[]) => l.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, ...(r.turn ? { turn: true } : {}), ...(r.flip ? { flip: true } : {}), ...(r.alt ? { second: true } : {}) }));
  if (!a.set) {
    const out: Content[] = [{ type: 'text', text: JSON.stringify({ material: mat, size: z, hotspots: say(was.slice(0, 200)), ...(was.length > 200 ? { not_shown: was.length - 200 } : {}) }) }];
    if (a.picture) { const src = await ed.lib.thumb(mat, 512); if (src) { const i = new Image(); i.src = src; await i.decode(); const q = document.createElement('canvas'); q.width = i.width; q.height = i.height; const g = q.getContext('2d')!; g.drawImage(i, 0, 0, q.width, q.height); g.lineWidth = 2; g.font = 'bold 13px sans-serif'; was.forEach((r, n) => { const X = r.x / z[0] * q.width, Y = r.y / z[1] * q.height, W = r.w / z[0] * q.width, H = r.h / z[1] * q.height; g.strokeStyle = r.alt ? '#39c5ff' : '#ff6a3d'; g.strokeRect(X + 1, Y + 1, W - 2, H - 2); g.fillStyle = '#000'; g.fillRect(X + 2, Y + 2, 20, 15); g.fillStyle = '#fff'; g.fillText(String(n + 1), X + 4, Y + 14); }); out.push({ type: 'image', data: q.toDataURL('image/png').split(',')[1], mimeType: 'image/png' }); } }
    return new Pack(out);
  }
  const l: Rect[] = a.set.map((r: Args, i: number) => { if (r.x + r.w > z[0] || r.y + r.h > z[1]) throw new Say(`Hotspot ${i + 1} goes past the picture, which is ${z[0]} x ${z[1]} pixels.`); return { x: r.x, y: r.y, w: r.w, h: r.h, ...(r.turn ? { turn: true } : {}), ...(r.flip ? { flip: true } : {}), ...(r.second ? { alt: true } : {}) }; });
  const own = ed.project.files.some((f) => low(f.path) === `materials/${mat}.vmt`), file = `materials/${mat}.rect`;
  return c.permit('hotspots ' + JSON.stringify(a), { title: `Let ${c.who} change the hotspots of ${mat.split('/').pop()}?`, text: [`${mat} has ${was.length} ${was.length === 1 ? 'hotspot' : 'hotspots'} now and would have ${l.length}.`, own ? `They are kept in the project, in ${file}.` : 'They are kept in Mallet\'s settings and count in every map.', 'Undo does not bring the old ones back.'], yes: 'Change' }, async () => {
    if (own) try { await window.api.writeProject(file, writeRects(l)); } catch (e) { throw new Say(`The hotspots could not be saved: ${(e as Error).message.replace(/^Error invoking.*?Error: /, '')}`); }
    ed.hotspots.set(mat, l); return { done: `${mat} now has ${l.length} ${l.length === 1 ? 'hotspot' : 'hotspots'}.`, hotspots: say(l), before: say(was.slice(0, 200)) };
  });
}

/** For inspect: how each face is textured, or what an overlay or decal looks like. */
export async function aboutFaces(c: Claude, o: Obj): Promise<object | null> {
  if (o.kind === 'entity') { if (!isOverlay(o) && !isDecal(o)) return null; const m = isDecal(o) ? readDecal(o).material : keyOf(o, 'material'); if (m) await sizes(c, [m], 3000); return pictureFacts(c, o); }
  await sizes(c, o.sides.map((s) => s.material), 3000); const g = geoOf(o), on = new Map<number, string[]>();
  for (const e of c.d.entities()) if (isOverlay(e)) for (const id of (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number)) if (o.sides.some((s) => s.id === id)) (on.get(id) ?? on.set(id, []).get(id)!).push(c.label(e));
  return { texturing: o.sides.map((s, i) => ({ ...laid(c, s, g.faces[i] ?? [], g.planes[i].n), ...(on.has(s.id) ? { overlays: on.get(s.id) } : {}) })) };
}
/** For map_info: the faces the user has picked with the Texture tool. */
export function pickedFaces(c: Claude): object | null { const l = picks(c); return l.length ? { picked_faces: l.slice(0, 40).flatMap((r) => { const o = c.d.objects.get(r.uid); return o?.kind === 'solid' && o.sides[r.side] ? [{ brush: o.id, side: o.sides[r.side].id, faces: facing(geoOf(o).planes[r.side].n), material: o.sides[r.side].material }] : []; }), ...(l.length > 40 ? { picked_faces_not_shown: l.length - 40 } : {}) } : null; }

export const facesRun: Record<string, Run> = { texture, place_picture: placePicture, mix_textures: mixTextures, hotspots, ...assetsRun };
