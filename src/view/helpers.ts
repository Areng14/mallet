import { anglesOf, originOf } from '../core/doc';
import type { EntClass } from '../core/fgd';
import { add, anglesToMat, cross, len, mul, norm, num, parseVec, sub, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, keyOf, withKey } from '../core/model';
import type { Editor, Pointer } from './editor';
import { readLight } from './lights';
import { closestOnAxis, rayPlane, type Viewport } from './viewport';

/** What a selected entity shows around itself. `key` is the property that a drag changes. */
export type Shape =
  | { kind: 'sphere'; at: Vec3; r: number; key: string; name: string }
  | { kind: 'cone'; at: Vec3; dir: Vec3; side: Vec3; up: Vec3; long: number; half: number; key: string; name: string; /** Drawn fainter, inside the other one. */ inner?: boolean; /** Four sides instead of round. */ square?: boolean; /** The key holds the whole angle. */ whole?: boolean; max: number }
  | { kind: 'aim'; at: Vec3; to: Vec3 }
  | { kind: 'line'; a: Vec3; b: Vec3 }
  | { kind: 'point'; at: Vec3; from?: Vec3; key: string; /** Which point of the key it is. */ i: number; name: string };

/** Longest cone that is drawn when the light has no end of its own. */
const LONG = 512;
const POINT = /^\s*-?[\d.]+(e-?\d+)?\s+-?[\d.]+(e-?\d+)?\s+-?[\d.]+(e-?\d+)?\s*$/i;
/** Places kept in a key: one point, or two with a comma. Null when it holds something else. */
export const pointsIn = (s: string | undefined): Vec3[] | null => { const l = s?.split(',') ?? []; return l.length && l.length < 3 && l.every((x) => POINT.test(x)) ? l.map((x) => parseVec(x)) : null; };
const short = (s: string) => s.replace(/\s*\(.*\)$/, '');
/** Where a spotlight or projected texture points. */
export function beamDir(e: Entity, find: (n: string) => Entity[]): Vec3 {
  const t = keyOf(e, 'target'), to = t ? find(t)[0] : undefined; if (to) { const d = sub(originOf(to), originOf(e)); if (len(d) > 0.1) return norm(d); }
  const l = readLight(e, find); if (l?.spot) return l.dir; const m = anglesToMat(anglesOf(e)); return [m[0], m[4], m[8]];
}
/** The entity turned so that it points at a place. */
export function pointAt(e: Entity, to: Vec3, whole: boolean): Entity {
  const d = sub(to, originOf(e)); if (len(d) < 1) return e; const fit = (n: number) => (whole ? Math.round(n) : Math.round(n * 10) / 10), pitch = fit(-Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI), up = Math.hypot(d[0], d[1]) < 0.01, yaw = up ? parseVec(keyOf(e, 'angles') ?? '0 0 0')[1] : (fit(Math.atan2(d[1], d[0]) * 180 / Math.PI) + 360) % 360;
  const n = withKey(e, 'angles', vecStr([pitch, yaw, 0])); return keyOf(e, 'pitch') !== undefined && classOf(e).startsWith('light') ? withKey(n, 'pitch', num(-pitch)) : n;
}

/** Everything to draw for one entity. `long` says how far a beam gets before it hits something. */
export function shapesOf(e: Entity, cls: EntClass | undefined, find: (n: string) => Entity[], by: (key: string, value: string) => Entity[], long: (at: Vec3, dir: Vec3) => number, brush = false): Shape[] {
  if (!cls) return []; const out: Shape[] = [], at = originOf(e), prop = (k: string) => cls.props.find((p) => p.name.toLowerCase() === k.toLowerCase()), raw = (k: string) => keyOf(e, k) ?? prop(k)?.def ?? '', n = (k: string) => { const v = parseFloat(raw(k)); return Number.isFinite(v) ? v : 0; }, name = (k: string) => short(prop(k)?.label ?? k);
  const beam = cls.shapes?.find((s) => s.kind === 'lightcone'), proj = cls.shapes?.find((s) => s.kind === 'frustum'), lamp = !beam && prop('spotlightlength') ? 'spotlightlength' : '';
  if (beam || proj || lamp) {
    const dir = beamDir(e, find), side = norm(cross(dir, Math.abs(dir[2]) > 0.999 ? [1, 0, 0] : [0, 0, 1])), up = cross(side, dir), free = !find(raw('target') || '\n').length;
    if (beam) {
      const end = n('_zero_percent_distance') || n('_distance'), l = end > 1 ? Math.min(end, 4096) : Math.min(LONG, long(at, dir)), outer = Math.min(89, Math.max(0, n('_cone'))), inner = Math.min(outer || 89, Math.max(0, n('_inner_cone')));
      if (outer) out.push({ kind: 'cone', at, dir, side, up, long: l, half: outer, key: '_cone', name: name('_cone'), max: 89 }); if (inner && prop('_inner_cone')) out.push({ kind: 'cone', at, dir, side, up, long: l, half: inner, key: '_inner_cone', name: name('_inner_cone'), inner: true, max: outer || 89 });
      if (free) out.push({ kind: 'aim', at, to: add(at, mul(dir, l)) });
    } else if (proj) {
      const f = proj.args[0] ?? 'lightfov', key = prop(f) ? f : 'lightfov', m = anglesToMat(anglesOf(e)), l = Math.min(LONG, n('farz') || LONG, long(at, dir)), own = free;
      if (n(key)) out.push({ kind: 'cone', at, dir, side: own ? [-m[1], -m[5], -m[9]] : side, up: own ? [m[2], m[6], m[10]] : up, long: l, half: Math.min(85, n(key) / 2), key, name: name(key), square: true, whole: true, max: 170 }); if (free) out.push({ kind: 'aim', at, to: add(at, mul(dir, l)) });
    } else {
      const l = n(lamp), w = n('spotlightwidth'); if (l > 0 && w > 0) { out.push({ kind: 'cone', at, dir, side, up, long: l, half: Math.atan(w / 2 / l) * 180 / Math.PI, key: '', name: '', max: 89 }); if (free) out.push({ kind: 'aim', at, to: add(at, mul(dir, l)) }); }
    }
  }
  const seen = new Set<string>();
  for (const s of cls.shapes ?? []) {
    if (s.kind === 'sphere') { const k = s.args[0] || 'radius'; if (beam || proj || seen.has(k.toLowerCase())) continue; seen.add(k.toLowerCase()); const r = n(k); if (r > 0 && r < 20000) out.push({ kind: 'sphere', at, r, key: k, name: name(k) }); }
    else if (s.kind === 'line' && s.args.length >= 3) {
      const ends = [s.args.slice(1, 3), s.args.slice(3, 5)].filter((x) => x.length === 2).map(([k, v]) => { const want = raw(v); return want ? (k.toLowerCase() === 'targetname' ? find(want) : by(k, want))[0] : undefined; }), b = ends[1] ?? ends[0]; if (!b || (s.args.length >= 5 && (!ends[0] || !ends[1]))) continue;
      const a = s.args.length >= 5 ? originOf(ends[0]!) : at; if (len(sub(originOf(b), a)) > 1) out.push({ kind: 'line', a, b: originOf(b) });
    }
  }
  for (const p of cls.props) {
    if (p.type !== 'vecline' && p.type !== 'axis' && p.type !== 'origin' || p.name.toLowerCase() === 'origin') continue; const l = pointsIn(keyOf(e, p.name)); if (!l) continue;
    // A single 0 0 0 is what the game's files give when nothing was set.
    if (l.length === 1 && !l[0].some((x) => x)) continue; l.forEach((q, i) => out.push({ kind: 'point', at: q, from: l.length === 2 ? (i ? l[0] : undefined) : at, key: p.name, i, name: name(p.name) }));
  }
  if (brush && keyOf(e, 'origin') !== undefined) out.push({ kind: 'point', at, key: 'origin', i: 0, name: 'Origin' });
  return out;
}

const COLOR = '#ffd34d', N = 48;
const ring = (c: Vec3, u: Vec3, v: Vec3, r: number, n = N): Vec3[] => Array.from({ length: n + 1 }, (_, i) => { const t = i / n * Math.PI * 2; return add(c, add(mul(u, Math.cos(t) * r), mul(v, Math.sin(t) * r))); });
const AX: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
interface Grip { id: string; at: Vec3; s: Shape; /** Which way this one moves, for sizes. */ axis?: Vec3 }

/** Draws ranges, cones and lines around what is selected, and lets their handles be dragged. */
export class Helpers {
  hot = ''; private grab: { e: Entity; grip: Grip; now: Entity; start: Vec3 | null } | null = null; private reach = new Map<string, number>(); private seen = -1;
  constructor(private ed: Editor) {}
  get active() { return !!this.grab; }
  private shapes(e: Entity): Shape[] {
    const d = this.ed.doc; if (this.seen !== d.version) { this.seen = d.version; this.reach.clear(); }
    const long = (at: Vec3, dir: Vec3) => { const k = at.map((x) => x.toFixed(1)).join() + dir.map((x) => x.toFixed(3)).join(); let r = this.reach.get(k); if (r === undefined) { if (this.reach.size > 200) this.reach.clear(); this.reach.set(k, r = Math.max(48, this.ed.rayHit(add(at, mul(dir, 1)), dir) ?? 256)); } return r; };
    return shapesOf(e, this.ed.lib.cls(classOf(e)), (n) => d.named(n), (k, v) => d.entities().filter((x) => keyOf(x, k)?.toLowerCase() === v.toLowerCase()), long, d.kids.has(e.uid));
  }
  private one(): Entity | null { const s = this.ed.doc.selection; if (s.size !== 1) return null; const o = this.ed.doc.shown([...s][0]); return o?.kind === 'entity' ? o : null; }
  private grips(e: Entity, v: Viewport): Grip[] {
    const out: Grip[] = [];
    for (const s of this.shapes(e)) {
      if (s.kind === 'cone' && s.key) { const r = Math.tan(s.half * Math.PI / 180) * s.long, c = add(s.at, mul(s.dir, s.long)), l: Vec3[] = s.square ? [s.side, mul(s.side, -1), s.up, mul(s.up, -1)] : s.inner ? [norm(add(s.side, s.up)), norm(sub(s.side, s.up)), norm(sub(s.up, s.side)), norm(mul(add(s.side, s.up), -1))] : [s.side, mul(s.side, -1), s.up, mul(s.up, -1)]; l.forEach((a, i) => out.push({ id: `c${s.key}${i}`, at: add(c, mul(a, r)), s, axis: a })); }
      else if (s.kind === 'aim') out.push({ id: 'aim', at: s.to, s }); else if (s.kind === 'point') out.push({ id: `p${s.key}${s.i}`, at: s.at, s });
      else if (s.kind === 'sphere') for (let i = 0; i < 6; i++) { const a = mul(AX[i >> 1], i & 1 ? -1 : 1); if (!v.flat || i >> 1 !== v.axes[2]) out.push({ id: `s${s.key}${i}`, at: add(s.at, mul(a, s.r)), s, axis: a }); }
    }
    return out;
  }
  hit(p: Pointer): string { const e = this.ed.prefs.helpers ? this.one() : null; let best = '', near = 9; if (e && !this.ed.isLocked(e.uid)) for (const g of this.grips(e, p.vp)) { const s = p.vp.project(g.at); if (!s) continue; const d = Math.hypot(s[0] - p.x, s[1] - p.y); if (d < near) { near = d; best = g.id; } } return best; }
  begin(p: Pointer, id: string): boolean { const e = this.one(), g = e && this.grips(e, p.vp).find((x) => x.id === id); if (!e || !g) return false; this.hot = id; this.grab = { e, grip: g, now: e, start: null }; return true; }
  drag(p: Pointer) {
    const g = this.grab; if (!g) return; const v = p.vp, { o, d } = v.ray(p.x, p.y), s = g.grip.s, whole = !p.alt && this.ed.prefs.snap; let n: Entity | null = null;
    // The place under the pointer, level with the handle.
    const flat = (c: Vec3): Vec3 | null => { if (v.flat) return v.unproject(p.x, p.y, c); const f = v.forward, ax = [0, 1, 2].reduce((m, i) => (Math.abs(f[i]) > Math.abs(f[m]) ? i : m), 0), t = rayPlane(o, d, AX[ax], c[ax]); return t && len(sub(t, v.eye)) < 20000 ? t : null; };
    if (s.kind === 'cone') {
      const c = add(s.at, mul(s.dir, s.long)), side = v.flat && g.grip.axis![v.axes[2]] ** 2 > 0.5 ? null : g.grip.axis!, t = side && closestOnAxis(o, d, c, side); if (t === null) return;
      let a = Math.atan(Math.max(0, t) / s.long) * 180 / Math.PI * (s.whole ? 2 : 1); a = whole ? Math.round(a) : Math.round(a * 10) / 10; a = Math.max(1, Math.min(s.max, a)); n = withKey(g.e, s.key, num(a));
      // The outer edge takes the inner one along when it gets smaller than it.
      if (s.key === '_cone' && parseFloat(keyOf(g.e, '_inner_cone') ?? '') > a) n = withKey(n, '_inner_cone', num(a));
    } else if (s.kind === 'sphere') { const t = closestOnAxis(o, d, s.at, g.grip.axis!); if (!Number.isFinite(t)) return; n = withKey(g.e, s.key, num(Math.max(1, whole ? this.ed.snapTo(t) : Math.round(t)))); }
    else if (s.kind === 'aim') { const far = v.flat ? null : this.ed.rayHit(o, d, new Set([g.e.uid])), to = v.flat ? flat(s.to) : add(o, mul(d, far ?? len(sub(s.to, o)))); if (to) n = pointAt(g.e, to, whole); }
    else if (s.kind === 'point') { const q = flat(s.at); if (!q) return; const to = q.map((x, i) => (Math.abs(x - s.at[i]) < 1e-6 ? s.at[i] : p.alt ? Math.round(x) : this.ed.snapTo(x))) as Vec3, l = s.key === 'origin' ? [to] : pointsIn(keyOf(g.e, s.key)) ?? [to]; l[s.i] = to; n = withKey(g.e, s.key, l.map(vecStr).join(', ')); }
    if (n) { g.now = n; this.ed.doc.setPreview([n]); this.ed.redraw(); }
  }
  cancel() { if (this.grab) this.ed.doc.setPreview(null); this.grab = null; this.hot = ''; }
  end(): boolean { const g = this.grab; if (!g) return false; this.cancel(); if (g.now === g.e) return false; const s = g.grip.s; this.ed.doc.edit(s.kind === 'aim' ? 'Aim' : s.kind === 'point' ? `Move ${s.name.toLowerCase()}` : `Change ${s.kind === 'line' ? '' : s.name.toLowerCase()}`, (t) => t.set(g.now)); return true; }

  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (!this.ed.prefs.helpers) return; const sel = this.ed.doc.selectedEntities(); if (sel.length > 12) return; const paper = v.flat && document.documentElement.dataset.theme !== 'dark', color = paper ? '#9a6700' : COLOR, back = paper ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.45)';
    const path = (l: Vec3[], alpha = 1, dash: number[] = []) => { const p = new Path2D(); for (let i = 1; i < l.length; i++) { const s = v.projectLine(l[i - 1], l[i]); if (s) { p.moveTo(s[0], s[1]); p.lineTo(s[2], s[3]); } } c.setLineDash(dash); c.globalAlpha = alpha; for (const [k, w] of [[back, 3.5], [color, 1.5]] as const) { c.strokeStyle = k; c.lineWidth = w; c.stroke(p); } c.globalAlpha = 1; c.setLineDash([]); };
    const words = (t: string, at: Vec3) => { const s = v.project(at); if (!s) return; c.font = '12px "Segoe UI", sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = paper ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.75)'; c.fillStyle = paper ? '#1d1e22' : '#fff'; c.strokeText(t, s[0] + 12, s[1]); c.fillText(t, s[0] + 12, s[1]); };
    const hot = this.grab || this.ed.hover?.vp === v ? this.hot : '';
    for (const was of sel) {
      const e = this.ed.doc.shown(was.uid) as Entity;
      for (const s of this.shapes(e)) {
        if (s.kind === 'line') { if (!this.ed.launch.aimed(e)) path([s.a, s.b], 1, [6, 4]); }
        else if (s.kind === 'sphere') { if (v.flat) path(ring(s.at, AX[v.axes[0]], AX[v.axes[1]], s.r), 0.9); else for (let i = 0; i < 3; i++) path(ring(s.at, AX[(i + 1) % 3], AX[(i + 2) % 3], s.r), 0.6); }
        else if (s.kind === 'cone') { const r = Math.tan(s.half * Math.PI / 180) * s.long, m = add(s.at, mul(s.dir, s.long)), a = s.inner ? 0.5 : 0.95, l = s.square ? [[1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]].map(([x, y]) => add(m, add(mul(s.side, r * x), mul(s.up, r * y)))) : ring(m, s.side, s.up, r); path(l, a, s.inner ? [4, 4] : []); for (const q of s.square ? l.slice(0, 4) : [l[0], l[N / 4], l[N / 2], l[N * 3 / 4]]) path([s.at, q], a, s.inner ? [4, 4] : []); }
        else if (s.kind === 'aim') path([s.at, s.to], 0.5, [2, 5]); else if (s.kind === 'point') { if (s.from) path([s.from, s.at], 1, [6, 4]); if (sel.length === 1 && s.key !== 'origin') words(s.name, s.at); }
      }
      if (sel.length > 1 || this.ed.tool.id !== 'select') continue;
      for (const g of this.grips(e, v)) { const s = v.project(g.at); if (!s) continue; c.fillStyle = hot === g.id ? '#ff6a3d' : '#fff'; c.strokeStyle = '#1d1e22'; c.lineWidth = 1.5; c.beginPath(); c.arc(s[0], s[1], g.s.kind === 'aim' || g.s.kind === 'point' ? 5.5 : 4, 0, 7); c.fill(); c.stroke(); if (g.s.kind === 'aim') { c.beginPath(); c.arc(s[0], s[1], 1.5, 0, 7); c.fillStyle = '#1d1e22'; c.fill(); }
        if (hot === g.id && (g.s.kind === 'cone' || g.s.kind === 'sphere')) words(`${g.s.name}: ${num(Math.round((g.s.kind === 'cone' ? g.s.half * (g.s.whole ? 2 : 1) : g.s.r) * 10) / 10)}${g.s.kind === 'cone' ? '°' : ''}`, g.at); else if (hot === g.id && g.s.kind === 'aim') words('Aim', g.at); else if (hot === g.id && g.s.kind === 'point' && g.s.key === 'origin') words('Origin', g.at); }
    }
  }
}
