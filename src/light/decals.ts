import { type Bsp, LUMP, texinfos, texNames } from '../core/bsp';
import { cross, dot, sub, type Vec3 } from '../core/math';
import type { AskLook, Look } from './cubes';

/** A sign, an antline or a stain on the world's faces. `x` and `y` run from 0 to 1 across it. */
export interface Decal { look: Look; at: Vec3; x: Vec3; y: Vec3; u: [number, number]; v: [number, number]; order: number }
/** One overlay in the file, in bytes. */
const SIZE = 352;
/** Overlays by the face they lie on, the lowest first. */
export function decals(b: Bsp, look: AskLook): Map<number, Decal[]> {
  const out = new Map<number, Decal[]>(), d = b.lumps[LUMP.OVERLAYS].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength), T = texinfos(b), names = texNames(b);
  if (b.version === 25 || d.length % SIZE) return out;
  for (let o = 0; o < d.length; o += SIZE) {
    const f = (k: number) => v.getFloat32(o + k, true), t = T[v.getInt16(o + 4, true)], count = v.getUint16(o + 6, true), l = t && look(names[t.texdata] ?? '');
    if (!l) continue;
    // The corners are flat, and their third numbers hold one of the two directions and which way the other goes.
    const q = [0, 1, 2, 3].map((i) => [f(280 + i * 12), f(284 + i * 12), f(288 + i * 12)]), at: Vec3 = [f(328), f(332), f(336)], n: Vec3 = [f(340), f(344), f(348)], U: Vec3 = [q[0][2], q[1][2], q[2][2]];
    let V = cross(n, U); if (q[3][2] === 1) V = [-V[0], -V[1], -V[2]];
    const put = (x: number, y: number) => [0, 1, 2].map((a) => at[a] + U[a] * x + V[a] * y) as Vec3, c = put(q[0][0], q[0][1]), x = sub(put(q[3][0], q[3][1]), c), y = sub(put(q[1][0], q[1][1]), c), m = cross(x, y), z = dot(m, m);
    if (!(z > 1e-6)) continue;
    const e: Decal = { look: l, at: c, x: cross(y, m).map((k) => k / z) as Vec3, y: cross(m, x).map((k) => k / z) as Vec3, u: [f(264), f(268)], v: [f(272), f(276)], order: count >> 14 };
    for (let i = 0; i < (count & 0x3fff) && i < 64; i++) { const k = v.getInt32(o + 8 + i * 4, true), a = out.get(k); if (a) a.push(e); else out.set(k, [e]); }
  }
  for (const a of out.values()) a.sort((p, q) => p.order - q.order);
  return out;
}
/** What a decal shows at a place on its face, or null beside it. */
export function decalAt(s: Decal, p: Vec3): { k: number; alpha: number } | null {
  const w = sub(p, s.at), x = dot(w, s.x), y = dot(w, s.y); if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  const L = s.look, at = (q: number, n: number) => Math.min(n - 1, Math.floor((q - Math.floor(q)) * n)), k = at(s.v[0] + (s.v[1] - s.v[0]) * y, L.h) * L.w + at(s.u[0] + (s.u[1] - s.u[0]) * x, L.w);
  return { k, alpha: L.alpha?.[k] ?? 1 };
}
