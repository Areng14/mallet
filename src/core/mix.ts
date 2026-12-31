import { add, dot, mul, type Vec3 } from './math';
import { type Entity, keyOf, type Side, type Solid, withKey } from './model';
import { cutBehind, faceAxes, geoOf, newSide, planeOf, volume, worldAxes } from './solid';
import type { Tx } from './doc';

/** One texture of a mix. The size is in map units. `busy` says how much is going on in the picture. */
export interface Skin { material: string; w: number; h: number; px: [number, number]; busy: number }
export interface Block { x: number; y: number; w: number; h: number; skin: Skin }
export interface FaceRef { uid: number; side: number }
export interface Wall { refs: FaceRef[]; n: Vec3; d: number; u: Vec3; v: Vec3; min: [number, number]; max: [number, number] }

/** The same numbers for the same seed. */
function dice(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Plain textures come up often, and ones with a lot going on now and then. */
function weights(skins: Skin[]): number[] {
  const l = skins.map((s) => s.busy).sort((a, b) => a - b), mid = l[(l.length - 1) >> 1] || 1;
  return skins.map((s) => (s.busy > mid * 2 ? 0.6 : s.busy > mid * 1.3 ? 2 : 4));
}
const words = (m: string) => m.toLowerCase().split(/[\\/]/).pop()!;
/** The textures of a set that suit a surface, going by their names. A set without any that say so is used as it is. */
export function suited(skins: Skin[], n: Vec3): Skin[] {
  const kind = (s: Skin) => (/ceiling|_ceil/.test(words(s.material)) ? 'ceiling' : /floor|ground/.test(words(s.material)) ? 'floor' : /wall/.test(words(s.material)) ? 'wall' : ''), here = n[2] > 0.7 ? 'floor' : n[2] < -0.7 ? 'ceiling' : 'wall';
  const fit = skins.filter((s) => kind(s) === here), any = skins.filter((s) => !kind(s)); return fit.length ? [...fit, ...any] : any.length ? any : skins;
}
/** Which row a texture belongs to, for the ones made for the bottom or top of a wall. */
const row = (s: Skin) => (/(^|_)(bottom|base|lower|skirting)/.test(words(s.material)) ? 'low' : /(^|_)(top|upper|crown)/.test(words(s.material)) ? 'high' : '');

/** Lays whole textures side by side over a space, starting at the bottom left, so that neighbours differ. */
export function layOut(width: number, height: number, all: Skin[], seed: number, upright = true, most = 300): Block[] {
  if (!all.length) return [];
  const roll = dice(seed); let cell = Math.max(16, Math.min(...all.map((s) => Math.min(s.w, s.h)))), times = 1;
  while (width * height / (cell * cell * times * times) > most * 4 || Math.ceil(width / cell / times) * Math.ceil(height / cell / times) > most * Math.max(1, Math.min(...all.map((s) => s.w * s.h)) / (cell * cell))) times *= 2;
  // A sliver at the edge joins the texture next to it.
  const count = (size: number) => Math.max(1, Math.ceil(size / cell - 0.25)), cols = count(width), rows = count(height), grid: (Block | undefined)[] = new Array(cols * rows), out: Block[] = [];
  const cells = (s: Skin) => [Math.max(1, Math.round(s.w / cell)) * times, Math.max(1, Math.round(s.h / cell)) * times], usual = new Map(all.map((s, i) => [s, weights(all)[i]])), low = upright ? all.filter((s) => row(s) === 'low') : [], high = upright ? all.filter((s) => row(s) === 'high') : [], rest = all.filter((s) => !low.includes(s) && !high.includes(s));
  const last: Skin[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (grid[y * cols + x]) continue;
    const at = (i: number, j: number) => (i < 0 || j < 0 || i >= cols || j >= rows ? undefined : grid[j * cols + i]), band = y === 0 && low.length ? low : high.length && y + Math.min(...high.map((s) => cells(s)[1])) >= rows && y > 0 ? high : rest.length ? rest : all;
    const odds = band.map((s) => {
      let [w, h] = cells(s); w = Math.min(w, cols - x); h = Math.min(h, rows - y);
      let free = 1; for (let i = 0; i < w; i++) if (at(x + i, y)) { free = 0; break; }
      if (!free) return 0;
      let k = usual.get(s)!; const [fw, fh] = cells(s); if (fw > w || fh > h) k *= 0.25;
      let touch = false; for (let j = 0; j < h; j++) if (at(x - 1, y + j)?.skin === s || at(x + w, y + j)?.skin === s) touch = true; for (let i = -1; i <= w; i++) if (at(x + i, y - 1)?.skin === s) touch = true;
      if (touch) k *= 0.03; const ago = last.lastIndexOf(s); if (ago >= 0 && last.length - ago <= Math.min(3, band.length - 2)) k *= 0.3; return k;
    });
    const sum = odds.reduce((a, b) => a + b, 0); let r = roll() * sum, i = 0; if (sum > 0) while (i < odds.length - 1 && (r -= odds[i]) >= 0) i++; else i = Math.floor(roll() * band.length);
    while (sum > 0 && !odds[i]) i--;
    const s = band[i]; let [w, h] = cells(s); w = Math.min(w, cols - x); h = Math.min(h, rows - y); let fit = 1; while (fit < w && !at(x + fit, y)) fit++; w = fit;
    const b: Block = { x, y, w, h, skin: s }; for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) grid[(y + j) * cols + x + k] = b; out.push(b); last.push(s);
  }
  // Neighbours with the same texture run on from each other, so they need no cut between them.
  const step = (s: Skin, k: 0 | 1) => cells(s)[k] / times;
  for (let more = true; more;) {
    more = false;
    for (let i = 0; i < out.length && !more; i++) for (let j = 0; j < out.length; j++) {
      const a = out[i], b = out[j]; if (a === b || a.skin !== b.skin) continue;
      if (a.y === b.y && a.h === b.h && a.x + a.w === b.x && a.w % step(a.skin, 0) === 0) a.w += b.w; else if (a.x === b.x && a.w === b.w && a.y + a.h === b.y && a.h % step(a.skin, 1) === 0) a.h += b.h; else continue;
      out.splice(j, 1); more = true; break;
    }
  }
  return out.map((b) => { const x = b.x * cell, y = b.y * cell; return { x, y, w: (b.x + b.w === cols ? width : (b.x + b.w) * cell) - x, h: (b.y + b.h === rows ? height : (b.y + b.h) * cell) - y, skin: b.skin }; });
}

const key = (m: string) => m.toLowerCase().replace(/\\/g, '/');
/** All faces that make up one flat wall with the given one: level with it, touching, and looking the same or like one of `also`. */
export function wallAt(solids: Iterable<Solid>, at: FaceRef, also: ReadonlySet<string> = new Set()): Wall | null {
  const all = new Map<number, Solid>(); for (const s of solids) all.set(s.uid, s);
  const s = all.get(at.uid), f = s && geoOf(s); if (!s || !f?.valid || !f.faces[at.side]?.length || s.sides.some((x) => x.disp)) return null;
  const { n, d } = f.planes[at.side], look = key(s.sides[at.side].material), like = (m: string) => { const k = key(m); return k === look || also.has(look) && also.has(k); };
  // Rows run level along walls and slopes, and with the grid on floors.
  const [u, v] = Math.abs(n[2]) > 0.999 || Math.abs(n[2]) < 0.001 && Math.max(Math.abs(n[0]), Math.abs(n[1])) > 0.999 ? worldAxes(n) : faceAxes(n);
  interface Item { ref: FaceRef; min: [number, number]; max: [number, number] }
  const items: Item[] = [];
  for (const o of all.values()) {
    if (o.parent !== s.parent || o.sides.some((x) => x.disp)) continue; const g = geoOf(o); if (!g.valid) continue;
    o.sides.forEach((x, i) => { const p = g.planes[i], q = g.faces[i]; if (!q?.length || dot(p.n, n) < 0.99999 || Math.abs(p.d - d) > 0.05 || !like(x.material)) return; const a = q.map((k) => dot(k, u)), b = q.map((k) => dot(k, v)); items.push({ ref: { uid: o.uid, side: i }, min: [Math.min(...a), Math.min(...b)], max: [Math.max(...a), Math.max(...b)] }); });
  }
  const first = items.find((x) => x.ref.uid === at.uid && x.ref.side === at.side)!, got = new Set([first]), todo = [first];
  // Meeting at only a corner does not make it one wall.
  while (todo.length) { const a = todo.pop()!; for (const b of items) { if (got.has(b)) continue; const w = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]), h = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]); if (w > -0.05 && h > -0.05 && Math.max(w, h) > 0.5) { got.add(b); todo.push(b); } } }
  const l = [...got]; return { refs: l.map((x) => x.ref), n, d, u, v, min: [Math.min(...l.map((x) => x.min[0])), Math.min(...l.map((x) => x.min[1]))], max: [Math.max(...l.map((x) => x.max[0])), Math.max(...l.map((x) => x.max[1]))] };
}
const wrap = (x: number, by: number) => { const r = ((x % by) + by) % by; return Math.round((r > by - 1e-6 ? 0 : r) * 1e4) / 1e4; };
/** A face with its texture starting at a corner of its block. The bottom of the block shows the bottom of the picture. */
const dress = (x: Side, w: Wall, s: Skin, left: number, bottom: number): Side => {
  const su = s.w / s.px[0], sv = s.h / s.px[1]; return { ...x, material: s.material, rotation: 0, u: { axis: w.u, scale: su, shift: wrap(-left / su, s.px[0]) }, v: { axis: w.v, scale: sv, shift: wrap(-bottom / sv, s.px[1]) } };
};
/** Textures a wall with a mix. With `cut`, brushes are cut where textures meet; without, every face gets one. Returns how many brushes were added. */
export function mixWall(t: Tx, w: Wall, set: Skin[], seed: number, cut: boolean): number {
  const skins = suited(set, w.n), upright = Math.abs(w.n[2]) < 0.7; if (!skins.length) return 0;
  // Down is along v, so rows are counted from its far end.
  const blocks = layOut(w.max[0] - w.min[0], w.max[1] - w.min[1], skins, seed, upright).map((b) => ({ skin: b.skin, a0: w.min[0] + b.x, a1: w.min[0] + b.x + b.w, b0: w.max[1] - b.y - b.h, b1: w.max[1] - b.y })), ids = new Map<number, number[]>(); let more = 0;
  const flat = (n: Vec3, at: number, side: Vec3): [Vec3, Vec3, Vec3] => { const o = mul(n, at), p: [Vec3, Vec3, Vec3] = [o, add(o, mul(side, 64)), add(o, mul(w.n, 64))]; return dot(planeOf(p).n, n) > 0 ? p : [p[0], p[2], p[1]]; };
  const used = new Map<Skin, number>();
  for (const r of w.refs) {
    const s = t.get(r.uid) as Solid | undefined; if (!s) continue;
    const g = geoOf(s), f = g.faces[r.side], a = f.map((p) => dot(p, w.u)), b = f.map((p) => dot(p, w.v)), a0 = Math.min(...a), a1 = Math.max(...a), b0 = Math.min(...b), b1 = Math.max(...b), hit = blocks.map((k) => ({ k, area: (Math.min(k.a1, a1) - Math.max(k.a0, a0)) * (Math.min(k.b1, b1) - Math.max(k.b0, b0)), on: Math.min(k.a1, a1) - Math.max(k.a0, a0) > 0.05 && Math.min(k.b1, b1) - Math.max(k.b0, b0) > 0.05 })).filter((x) => x.on);
    if (!hit.length) continue;
    if (!cut) { const k = hit.reduce((x, y) => (y.area * (1 - 0.4 * Math.min(2, used.get(y.k.skin) ?? 0)) > x.area * (1 - 0.4 * Math.min(2, used.get(x.k.skin) ?? 0)) ? y : x)).k; used.set(k.skin, (used.get(k.skin) ?? 0) + 1); t.set({ ...s, sides: s.sides.map((x, i) => (i === r.side ? dress(x, w, k.skin, a0, b1) : x)) }); continue; }
    const mark = s.sides[r.side], bits: Solid[] = [], reach = g.verts.map((p) => [dot(p, w.u), dot(p, w.v)]), lo = [0, 1].map((i) => Math.min(...reach.map((q) => q[i]))), hi = [0, 1].map((i) => Math.max(...reach.map((q) => q[i])));
    for (const { k } of hit) {
      // Outer blocks also take what sticks out behind the face, so nothing of the brush is lost.
      const edge = (x: number, y: number) => Math.abs(x - y) < 0.05, L = Math.max(a0, k.a0), R = Math.min(a1, k.a1), T = Math.max(b0, k.b0), B = Math.min(b1, k.b1); let q: Solid | null = s;
      const by = (n: Vec3, at: number, side: Vec3) => { if (q) q = cutBehind(q, newSide(flat(n, at, side), 'TOOLS/TOOLSNODRAW')); };
      if (!edge(L, a0) && L > lo[0]) by(mul(w.u, -1), -L, w.v); if (!edge(R, a1) && R < hi[0]) by(w.u, R, w.v); if (!edge(T, b0) && T > lo[1]) by(mul(w.v, -1), -T, w.u); if (!edge(B, b1) && B < hi[1]) by(w.v, B, w.u);
      const got: Solid | null = q; if (got) bits.push({ ...(got as Solid), sides: (got as Solid).sides.map((x) => (x.id === mark.id && x.material === mark.material ? dress(x, w, k.skin, k.a0, k.b1) : x)) });
    }
    if (!bits.length || Math.abs(bits.reduce((x, y) => x + volume(y), 0) - volume(s)) > volume(s) * 1e-3) continue;
    const big = bits.reduce((x, y) => (volume(y) > volume(x) ? y : x)), first = t.fill({ ...big, uid: s.uid, id: s.id }); t.set(first);
    for (const x of s.sides) ids.set(x.id, first.sides.some((y) => y.id === x.id) ? [x.id] : []);
    for (const p of bits) if (p !== big) { const n = t.add(p); more++; p.sides.forEach((x, i) => { if (x.id) ids.get(x.id)?.push(n.sides[i].id); }); }
  }
  // Pictures on the wall stay on all of its pieces.
  if (ids.size) for (const o of t.doc.objects.values()) {
    if (o.kind !== 'entity' || !t.get(o.uid)) continue; const l = (keyOf(o as Entity, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number);
    if (l.some((x) => ids.has(x))) t.set(withKey(o, 'sides', l.flatMap((x) => ids.get(x) ?? [x]).join(' ')));
  }
  return more;
}
