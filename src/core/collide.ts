import { cross, dot, len, norm, sub, type Vec3 } from './math';
import { clip } from './mbsptree';
import { type Plane, planeQuad } from './solid';

// Writes the collision shapes the game's physics uses, in its own compact format: convex pieces made of triangles, under a tree of boxes.

/** One convex piece. `faces` index `verts`, counter-clockwise from outside. */
export interface Piece { verts: Vec3[]; faces: { idx: number[]; material: number }[]; /** The brush it came from. */ owner: number }
export interface Measured { volume: number; area: number; center: Vec3 }

/** The shape some planes enclose, each moved in by `by`. Null when nothing is left. */
export function pieceOf(planes: { n: Vec3; d: number; material: number }[], owner: number, by = 0): Piece | null {
  const list: (Plane & { material: number })[] = planes.map((p) => ({ n: p.n, d: p.d - by, material: p.material })), verts: Vec3[] = [], faces: Piece['faces'] = [], use = new Map<number, number>();
  list.forEach((p, i) => {
    let poly = planeQuad(p);
    for (let j = 0; j < list.length && poly.length > 2; j++) { if (j === i) continue; if (dot(list[j].n, p.n) > 0.999999 && Math.abs(list[j].d - p.d) < 0.01) { if (j < i) poly = []; continue; } poly = clip(poly, list[j]); }
    const idx: number[] = [];
    for (const v of poly) { let k = verts.findIndex((w) => Math.abs(w[0] - v[0]) < 0.03 && Math.abs(w[1] - v[1]) < 0.03 && Math.abs(w[2] - v[2]) < 0.03); if (k < 0) { k = verts.length; verts.push(v); } if (idx[idx.length - 1] !== k) idx.push(k); }
    while (idx.length > 1 && idx[0] === idx[idx.length - 1]) idx.pop();
    if (idx.length > 2) faces.push({ idx, material: p.material });
  });
  for (const f of faces) f.idx.forEach((a, i) => { const b = f.idx[(i + 1) % f.idx.length], k = a * 65536 + b; use.set(k, (use.get(k) ?? 0) + 1); });
  // Every edge must be shared by exactly two faces, or the game walks off the shape.
  for (const [k, n] of use) if (n !== 1 || use.get(k % 65536 * 65536 + Math.floor(k / 65536)) !== 1) return null;
  return faces.length > 3 && verts.length > 3 ? { verts, faces, owner } : null;
}
const trisOf = (p: Piece) => p.faces.flatMap((f) => f.idx.slice(2).map((c, i) => ({ v: [f.idx[0], f.idx[i + 1], c], material: f.material })));
export function measure(list: Piece[]): Measured {
  let volume = 0, area = 0; const center: Vec3 = [0, 0, 0];
  for (const p of list) { const o = p.verts[0]; for (const { v } of trisOf(p)) { const a = p.verts[v[0]], b = p.verts[v[1]], c = p.verts[v[2]], x = cross(sub(b, a), sub(c, a)), q = dot(sub(a, o), x) / 6; area += len(x) / 2; volume += q; for (let k = 0; k < 3; k++) center[k] += q * (a[k] + b[k] + c[k] + o[k]) / 4; } }
  return { volume, area, center: volume > 0 ? center.map((x) => x / volume) as Vec3 : [0, 0, 0] };
}
const M = 0.0254;
/** The bytes of one solid. */
export function writeSolid(list: Piece[]): Uint8Array {
  // Metres, with up along minus y.
  const pieces = list.map((p) => ({ ...p, verts: p.verts.map((v): Vec3 => [v[0] * M, 0 - v[2] * M, v[1] * M]) })).filter((p) => trisOf(p).length < 4096), tris = pieces.map(trisOf);
  const size = pieces.map((p, i) => 16 + tris[i].length * 16 + p.verts.length * 16), at: number[] = []; let end = 48;
  for (const s of size) { at.push(end); end += s; }
  const root = end, total = root + (pieces.length * 2 - 1) * 28, out = new Uint8Array(28 + total), v = new DataView(out.buffer), S = 28;
  v.setUint32(0, 0x59485056, true); v.setInt16(4, 256, true); v.setInt16(6, 0, true); v.setInt32(8, total, true); for (const o of [12, 16, 20]) v.setFloat32(o, 1, true); v.setInt32(24, 0, true);
  const m = measure(pieces), far = Math.sqrt(Math.max(...pieces.flatMap((p) => p.verts.map((q) => (q[0] - m.center[0]) ** 2 + (q[1] - m.center[1]) ** 2 + (q[2] - m.center[2]) ** 2))));
  const second = moments(pieces, m), turn = [Math.hypot(second[1], second[2]), Math.hypot(second[0], second[2]), Math.hypot(second[0], second[1])];
  for (let k = 0; k < 3; k++) { v.setFloat32(S + k * 4, m.center[k], true); v.setFloat32(S + 12 + k * 4, turn[k], true); }
  // Radius, then how far the surface strays from that ball, in 250ths, below the size.
  v.setFloat32(S + 24, far, true); v.setUint32(S + 28, (total << 8 | 250) >>> 0, true); v.setInt32(S + 32, root, true); v.setUint32(S + 44, 0x53505649, true);
  pieces.forEach((p, i) => {
    const o = S + at[i], t = tris[i], edge = new Map<number, number>();
    v.setInt32(o, 16 + t.length * 16, true); v.setInt32(o + 4, p.owner, true); v.setUint32(o + 8, (size[i] / 16 << 8 | 4) >>> 0, true); v.setInt16(o + 12, t.length, true);
    t.forEach((x, k) => x.v.forEach((a, e) => edge.set(a * 65536 + x.v[(e + 1) % 3], k * 4 + 1 + e)));
    const flat = t.map((x) => { const a = p.verts[x.v[0]], n = norm(cross(sub(p.verts[x.v[1]], a), sub(p.verts[x.v[2]], a))); return { n, d: dot(n, a) }; });
    t.forEach((x, k) => {
      const q = o + 16 + k * 16, c = [0, 1, 2].map((a) => (p.verts[x.v[0]][a] + p.verts[x.v[1]][a] + p.verts[x.v[2]][a]) / 3) as Vec3, n = flat[k].n;
      // The side a needle pushed straight in from this one comes out of.
      let out2 = k ? 0 : 1, near = Infinity; flat.forEach((f, j) => { const s = -dot(f.n, n); if (j === k || s < 1e-4) return; const w = (f.d - dot(f.n, c)) / s; if (w < near - 1e-6) { near = w; out2 = j; } });
      v.setUint32(q, (k | out2 << 12 | x.material << 24) >>> 0, true);
      x.v.forEach((a, e) => { const b = x.v[(e + 1) % 3], step = edge.get(b * 65536 + a)! - (k * 4 + 1 + e); v.setUint32(q + 4 + e * 4, (a | (step & 0x7fff) << 16) >>> 0, true); });
    });
    p.verts.forEach((q, k) => { for (let a = 0; a < 3; a++) v.setFloat32(o + 16 + t.length * 16 + k * 16 + a * 4, q[a], true); });
  });
  const boxes = pieces.map((p) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const q of p.verts) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], q[a]); hi[a] = Math.max(hi[a], q[a]); } return { lo, hi }; });
  let next = root;
  const node = (ids: number[]) => {
    const o = S + next, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; next += 28;
    for (const i of ids) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], boxes[i].lo[a]); hi[a] = Math.max(hi[a], boxes[i].hi[a]); }
    const half = hi.map((h, a) => (h - lo[a]) / 2), r = Math.hypot(...half);
    half.forEach((h, a) => { v.setFloat32(o + 8 + a * 4, lo[a] + h, true); v.setUint8(o + 24 + a, Math.min(255, Math.ceil(h / r * 250 - 1e-4))); }); v.setFloat32(o + 20, r, true);
    if (ids.length === 1) { v.setInt32(o + 4, S + at[ids[0]] - o, true); return; }
    let a = 0, wide = -1; for (let k = 0; k < 3; k++) { let l = Infinity, h = -Infinity; for (const i of ids) { const c = boxes[i].lo[k] + boxes[i].hi[k]; l = Math.min(l, c); h = Math.max(h, c); } if (h - l > wide) { wide = h - l; a = k; } }
    // Each middle is one number. Four numbers added in turn can round so that the order contradicts itself, and then it depends on the way of sorting.
    ids.sort((i, j) => (boxes[i].lo[a] + boxes[i].hi[a]) - (boxes[j].lo[a] + boxes[j].hi[a]) || i - j);
    node(ids.slice(0, ids.length >> 1)); v.setInt32(o, S + next - o, true); node(ids.slice(ids.length >> 1));
  };
  node(pieces.map((_, i) => i));
  return out;
}
/** Mean square distance from the middle along each axis. */
function moments(list: Piece[], m: Measured): Vec3 {
  const s: Vec3 = [0, 0, 0];
  for (const p of list) for (const { v } of trisOf(p)) { const [a, b, c] = v.map((i) => sub(p.verts[i], m.center)), q = dot(a, cross(b, c)) / 6; for (let k = 0; k < 3; k++) s[k] += q * (a[k] * a[k] + b[k] * b[k] + c[k] * c[k] + a[k] * b[k] + b[k] * c[k] + a[k] * c[k]) / 10; }
  return s.map((x) => m.volume > 0 ? x / m.volume : 0) as Vec3;
}
/** The whole collision part of a map: solids and their text for each model. */
export function writeCollide(models: { model: number; solids: Uint8Array[]; text: string }[]): Uint8Array {
  const parts: Uint8Array[] = [], int = (...l: number[]) => parts.push(new Uint8Array(Int32Array.from(l).buffer));
  for (const m of models) { const t = Uint8Array.from(m.text + '\0', (c) => c.charCodeAt(0) & 255); int(m.model, m.solids.reduce((n, s) => n + 4 + s.length, 0), t.length, m.solids.length); for (const s of m.solids) { int(s.length); parts.push(s); } parts.push(t); }
  int(-1, -1, 0, 0);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
