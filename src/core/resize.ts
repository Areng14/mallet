import { applyPoint, applyVec, compose, cross, det, type Mat, norm, type Vec3 } from './math';
import { mul34, poseOf } from './mdl';

// Portal 2 cannot draw a prop bigger or smaller with a collision to match, so this makes the same model again in another size.
// The files are changed in place: everything that is a place or a length in them grows, and the rest stays as it was.

/** How many times bigger along the model's own directions. */
export const sizeOf = (v: string | undefined): Vec3 => { const n = (v ?? '').trim().split(/\s+/).map(Number), ok = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x) && x > 0; return n.length === 3 && n.every(ok) ? n as Vec3 : ok(n[0]) ? [n[0], n[0], n[0]] : [1, 1, 1]; };
export const isEven = (s: Vec3) => Math.abs(s[0] - s[1]) < 1e-6 && Math.abs(s[0] - s[2]) < 1e-6;
export const sayText = (s: Vec3) => (isEven(s) ? [s[0]] : s).map((x) => String(Math.round(x * 1e4) / 1e4)).join(' ');

/** Entities whose model Mallet makes in another size when it compiles. */
export const SIZED = /^prop_(static|dynamic|physics)/i;
export interface ModelFiles { mdl: Uint8Array; vvd: Uint8Array; phy: Uint8Array | null }
const view = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);
/** Why a model cannot be made in another size, or null. */
export function fixedSize(mdl: Uint8Array): string | null {
  const v = view(mdl), I = (o: number) => v.getInt32(o, true); if (mdl.length < 408 || I(0) !== 0x54534449 || I(156) < 1) return 'its file could not be read';
  if (I(152) & 16) return null;
  if (I(336)) return 'its animations are in another file'; if (I(352) > 0) return 'its animations are in another file';
  if (I(260)) return 'its face moves'; if (I(284)) return 'its legs plant themselves';
  for (let b = 0; b < I(156); b++) if (I(I(160) + b * 216 + 164)) return 'parts of it swing by themselves';
  for (let a = 0; a < I(180); a++) if (I(I(184) + a * 100 + 72)) return 'its animations are built in layers';
  return null;
}
/** Whether it can also grow in one direction only: it has to be a single part that never moves. */
export function stretches(mdl: Uint8Array): boolean {
  const v = view(mdl), I = (o: number) => v.getInt32(o, true); if (fixedSize(mdl) !== null || I(156) !== 1) return false;
  return !!(I(152) & 16) || I(180) === 0 || (I(180) === 1 && I(I(184) + 16) <= 1);
}

const M = 1 / 0.0254;
/** The move that takes back another. */
export function invert(m: Mat): Mat {
  const d = det(m); if (Math.abs(d) < 1e-12) throw new Error('its size is too small'); const [a, b, c, x, e, f, g, y, i, j, k, z] = m;
  const r = [f * k - g * j, c * j - b * k, b * g - c * f, g * i - e * k, a * k - c * i, c * e - a * g, e * j - f * i, b * i - a * j, a * f - b * e].map((q) => q / d);
  return [r[0], r[1], r[2], -(r[0] * x + r[1] * y + r[2] * z), r[3], r[4], r[5], -(r[3] * x + r[4] * y + r[5] * z), r[6], r[7], r[8], -(r[6] * x + r[7] * y + r[8] * z)];
}
const toHalf = (x: number) => { const s = x < 0 ? 0x8000 : 0, a = Math.abs(x); if (a < 2 ** -24) return s; let e = Math.max(-14, Math.min(15, Math.floor(Math.log2(a)))), f = Math.round(a / 2 ** (e - 10)); if (f >= 2048) { f = 1024; e++; } if (e > 15) return s | 0x7bff; return s | (f < 1024 ? f : ((e + 15) << 10) | (f - 1024)); };
const fromHalf = (h: number) => { const e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1; return e === 0 ? s * f * 2 ** -24 : s * (1 + f / 1024) * 2 ** (e - 15); };

/** The same model `by` times as big. `name` is its new file, seen from the models folder. Throws when it cannot be done. */
export function resizeModel(from: ModelFiles, by: Vec3, name: string): ModelFiles {
  const why = fixedSize(from.mdl); if (why) throw new Error(why);
  const mdl = new Uint8Array(from.mdl), vvd = new Uint8Array(from.vvd), v = view(mdl), I = (o: number) => v.getInt32(o, true), F = (o: number) => v.getFloat32(o, true), put = (o: number, x: number) => v.setFloat32(o, x, true);
  const still = stretches(mdl), even = isEven(by), k = by[0], most = Math.max(...by); if (!even && !still) throw new Error('its parts move, so it can only be resized evenly');
  if (name.length > 63) throw new Error('its new name is too long');
  for (let i = 0; i < 64; i++) mdl[12 + i] = i < name.length ? name.charCodeAt(i) : 0;
  const hdr2 = I(400); if (hdr2 > 0 && hdr2 + 24 <= mdl.length) v.setInt32(hdr2 + 20, 0, true);

  const vec = (o: number): Vec3 => [F(o), F(o + 4), F(o + 8)], set = (o: number, p: Vec3) => p.forEach((x, i) => put(o + i * 4, x)), grow = (o: number) => set(o, vec(o).map((x, i) => x * by[i]) as Vec3);
  for (const o of [80, 92, 104, 116, 128, 140]) grow(o);
  for (let s = 0; s < I(188); s++) { grow(I(192) + s * 212 + 32); grow(I(192) + s * 212 + 44); }

  // A model of one still part is grown as it stands, whatever way its bone is turned. Otherwise the bones move apart and everything on them grows evenly.
  const S: Mat = [by[0], 0, 0, 0, 0, by[1], 0, 0, 0, 0, by[2], 0], bones = I(160), fixed = !!(I(152) & 16);
  let mesh: Mat = S, onBone: Mat = S;
  if (still) {
    const pose = (fixed ? null : poseOf(from.mdl)?.[0]) as Mat | null | undefined;
    if (pose) mesh = compose(compose(invert(pose), S), pose);
    const bind = Array.from({ length: 12 }, (_, i) => F(bones + 96 + i * 4)) as Mat, back = fixed ? null : invert(bind), world = back && (pose ? mul34(pose, back) as Mat : back);
    if (world) onBone = compose(compose(invert(world), S), world);
  } else {
    const three = (o: number) => { for (let i = 0; i < 3; i++) put(o + i * 4, F(o + i * 4) * k); }, moved = (o: number) => { for (const i of [3, 7, 11]) put(o + i * 4, F(o + i * 4) * k); };
    const n = I(156); for (let b = 0; b < n; b++) { const o = bones + b * 216; three(o + 32); three(o + 72); moved(o + 96); }
    const lin = hdr2 > 0 ? I(hdr2 + 16) : 0;
    if (lin) { const l = hdr2 + lin; for (let b = 0; b < I(l); b++) { three(l + I(l + 12) + b * 12); moved(l + I(l + 24) + b * 48); three(l + I(l + 28) + b * 12); } }
    const done = new Set<number>(), half = (o: number) => { for (let i = 0; i < 3; i++) v.setUint16(o + i * 2, toHalf(fromHalf(v.getUint16(o + i * 2, true)) * k), true); };
    for (let a = 0; a < I(180); a++) {
      const at = I(184) + a * 100, flags = I(at + 12), frames = I(at + 16), each = I(at + 84), blocks: [number, number][] = [];
      for (let m = 0; m < I(at + 20); m++) { const o = at + I(at + 24) + m * 44; put(o + 8, F(o + 8) * k); put(o + 12, F(o + 12) * k); three(o + 32); }
      if (each) { const count = Math.trunc(frames / each) + 2; for (let s = 0; s < count; s++) { const o = at + I(at + 80) + s * 8; if (I(o) === 0 && I(o + 4)) blocks.push([at + I(o + 4), Math.max(1, Math.min(each + 1, frames - s * each))]); } }
      else if (I(at + 52) === 0 && I(at + 56)) blocks.push([at + I(at + 56), frames]);
      for (const [start, count] of blocks) {
        if (done.has(start)) continue; done.add(start);
        if (flags & 0x40) {
          let c = start + I(start); const size = I(start + 8);
          for (let b = 0, f = start + I(start + 4); b < n; b++) {
            const w = mdl[start + 24 + b]; if (w & 2) c += 6; else if (w & 0x40) c += 6;
            if (w & 1) { half(c); c += 6; } else if (w & 0x20) { three(c); c += 12; }
            if (w & 8) f += 6; else if (w & 0x80) f += 6;
            if (w & 4) { for (let t = 0; t < count; t++) half(f + t * size); f += 6; } else if (w & 0x10) { for (let t = 0; t < count; t++) three(f + t * size); f += 12; }
          }
        } else for (let o = start, guard = 0; guard < n; guard++) {
          if (mdl[o] >= n) break; const w = mdl[o + 1], next = v.getInt16(o + 2, true);
          if (w & 1) half(o + 4 + (w & 2 ? 6 : w & 0x20 ? 8 : 0));
          if (!next) break; o += next;
        }
      }
    }
  }
  for (let a = 0; a < I(240); a++) { const o = I(244) + a * 92 + 12, p = applyPoint(onBone, [F(o + 12), F(o + 28), F(o + 44)]); put(o + 12, p[0]); put(o + 28, p[1]); put(o + 44, p[2]); }
  for (let s = 0; s < I(172); s++) { const h = I(176) + s * 12; for (let b = 0; b < I(h + 4); b++) {
    const o = h + I(h + 8) + b * 68 + 8, lo = vec(o), hi = vec(o + 12), min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) applyPoint(onBone, [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]).forEach((x, c) => { min[c] = Math.min(min[c], x); max[c] = Math.max(max[c], x); });
    set(o, min); set(o + 12, max);
  } }
  for (let b = 0; b < I(232); b++) { const bp = I(236) + b * 16; for (let f = 0; f < I(bp + 4); f++) { const mo = bp + I(bp + 12) + f * 148; put(mo + 68, F(mo + 68) * most); for (let j = 0; j < I(mo + 72); j++) { const o = mo + I(mo + 76) + j * 116 + 36; set(o, applyPoint(mesh, vec(o))); } } }

  const d = view(vvd), at = d.getInt32(56, true), tan = d.getInt32(60, true), count = Math.floor(((tan > at ? tan : vvd.length) - at) / 48), lay = invert(mesh), flip: Mat = [lay[0], lay[4], lay[8], 0, lay[1], lay[5], lay[9], 0, lay[2], lay[6], lay[10], 0];
  const read = (o: number): Vec3 => [d.getFloat32(o, true), d.getFloat32(o + 4, true), d.getFloat32(o + 8, true)], write = (o: number, p: Vec3) => p.forEach((x, i) => d.setFloat32(o + i * 4, x, true));
  for (let i = 0; i < count; i++) {
    const o = at + i * 48; write(o + 16, applyPoint(mesh, read(o + 16)));
    if (!even) { write(o + 28, norm(applyVec(flip, read(o + 28)))); const t = tan + i * 16; if (tan > at && t + 16 <= vvd.length) write(t, norm(applyVec(mesh, read(t)))); }
  }
  return { mdl, vvd, phy: from.phy && resizePHY(from.phy, S, even) };
}

/** The same collision, with every solid grown by `m`. That of a single part lies the way the model does, whatever way its bone is turned. */
export function resizePHY(from: Uint8Array, m: Mat, even: boolean): Uint8Array {
  const phy = new Uint8Array(from), v = view(phy), I = (o: number) => v.getInt32(o, true), F = (o: number) => v.getFloat32(o, true), put = (o: number, x: number) => v.setFloat32(o, x, true), vol = Math.abs(det(m));
  // The physics engine counts in metres and has its own idea of up.
  const move = (p: Vec3): Vec3 => { const q = applyPoint(m, [p[0] * M, p[2] * M, -p[1] * M]); return [q[0] / M, -q[2] / M, q[1] / M]; }, get = (o: number): Vec3 => [F(o), F(o + 4), F(o + 8)], set = (o: number, p: Vec3) => p.forEach((x, i) => put(o + i * 4, x));
  let at = I(0); const solids = I(8);
  for (let s = 0; s < solids; s++) {
    const size = I(at), b = at + 4; if (size < 76 || b + size > phy.length || v.getUint32(b, true) !== 0x59485056 || v.getInt16(b + 6, true) !== 0) throw new Error('its collision could not be read');
    at = b + size; const q = b + 28, end = at, arrays = new Map<number, Set<number>>(), ledges = new Set<number>(), seen = new Set<number>();
    const ledge = (l: number) => {
      if (l < q || l + 16 > end) throw new Error('its collision could not be read'); const o = l + I(l), used = arrays.get(o) ?? new Set<number>(), n = v.getInt16(l + 12, true); arrays.set(o, used); ledges.add(l);
      const mine = new Set<number>(); for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) mine.add(v.getUint16(l + 20 + t * 16 + e * 4, true)); for (const i of mine) used.add(i); return [...mine].map((i) => o + i * 16);
    };
    const walk = (n: number, on: (n: number, pts: number[]) => void): number[] => {
      if (n < q || n + 28 > end || seen.has(n)) throw new Error('its collision could not be read'); seen.add(n);
      const right = I(n), l = I(n + 4), own = l ? ledge(n + l) : []; const pts = right ? [...walk(n + 28, on), ...walk(n + right, on)] : own; on(n, right ? [...pts, ...own] : pts); return pts;
    };
    const nodes: [number, number[]][] = []; walk(q + I(q + 32), (n, p) => nodes.push([n, p]));
    const old = get(q), heart = move(old); let far = 0;
    for (const [o, used] of arrays) for (const i of used) { const p = move(get(o + i * 16)); set(o + i * 16, p); far = Math.max(far, Math.hypot(p[0] - heart[0], p[1] - heart[1], p[2] - heart[2])); }
    set(q, heart);
    if (even) { const k = Math.cbrt(vol); for (let i = 0; i < 3; i++) put(q + 12 + i * 4, F(q + 12 + i * 4) * k * k); put(q + 24, F(q + 24) * k); }
    else {
      // How far its weight reaches along each direction, from how hard it is to turn around the other two.
      const [x, y, z] = get(q + 12), reach = [(y + z - x) / 2, (x + z - y) / 2, (x + y - z) / 2].map((e) => Math.max(e, 1e-8)), e = [0, 1, 2].map((r) => { const d = [0, 1, 2].map((c) => { const u: Vec3 = [0, 0, 0]; u[c] = 1; const a = move(u), z0 = move([0, 0, 0]); return a[r] - z0[r]; }); return d.reduce((t, g, c) => t + g * g * reach[c], 0); });
      set(q + 12, [e[1] + e[2], e[0] + e[2], e[0] + e[1]]); put(q + 24, Math.max(far, 1e-4)); phy[q + 28] = 250;
      for (const l of ledges) opposite(v, l);
    }
    for (const [n, pts] of nodes) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const p of pts) for (let c = 0; c < 3; c++) { const x = F(p + c * 4); lo[c] = Math.min(lo[c], x); hi[c] = Math.max(hi[c], x); }
      const c: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]; let r = 1e-6; for (const p of pts) r = Math.max(r, Math.hypot(F(p) - c[0], F(p + 4) - c[1], F(p + 8) - c[2])); r *= 1.0001;
      set(n + 8, c); put(n + 20, r); for (let i = 0; i < 3; i++) phy[n + 24 + i] = Math.min(255, Math.floor((hi[i] - lo[i]) / 2 / r * 250) + 1);
    }
  }
  const text = Buffer.from(phy.subarray(at)).toString('latin1').replace(/("volume"\s+")([\d.eE+-]+)(")/g, (_, a, n, z) => a + (Number(n) * vol).toFixed(6) + z), tail = Uint8Array.from(text, (c) => c.charCodeAt(0)), out = new Uint8Array(at + tail.length);
  out.set(phy.subarray(0, at)); out.set(tail, at); return out;
}
/** Each triangle names the one that faces the other way most. Stretching can change which that is. */
function opposite(v: DataView, l: number) {
  const o = l + v.getInt32(l, true), n = v.getInt16(l + 12, true), P = (i: number): Vec3 => [0, 4, 8].map((c) => v.getFloat32(o + i * 16 + c, true)) as Vec3;
  const normals = Array.from({ length: n }, (_, t) => { const [a, b, c] = [0, 1, 2].map((e) => P(v.getUint16(l + 20 + t * 16 + e * 4, true))); return norm(cross(b.map((x, i) => x - a[i]) as Vec3, c.map((x, i) => x - a[i]) as Vec3)); });
  for (let t = 0; t < n; t++) { const w = v.getUint32(l + 16 + t * 16, true), dots = normals.map((q) => q[0] * normals[t][0] + q[1] * normals[t][1] + q[2] * normals[t][2]); let best = (w >>> 12) & 4095; dots.forEach((x, i) => { if (x < (dots[best] ?? 1) - 1e-4) best = i; }); v.setUint32(l + 16 + t * 16, ((w & 0xff000fff) | (best << 12)) >>> 0, true); }
}
