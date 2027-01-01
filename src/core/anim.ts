import { fromEuler, fromQuat, type M34, mul34 } from './mdl';

/** One animation of a model. `at` gives how each bone moves the stored shape, for a moment counted in frames. */
export interface Clip { name: string; frames: number; fps: number; /** The game starts it over without a pause. */ loop: boolean; at(frame: number): M34[] | null }
type Pose = { pos: number[][]; rot: number[][] };
/** A model file, and the file next to it that holds its longer animations. */
export interface AnimFile { mdl: Uint8Array; ani: Uint8Array | null }

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const text = (b: Uint8Array, o: number) => { let s = ''; while (o > 0 && o < b.length && b[o]) s += String.fromCharCode(b[o++]); return s; };
/** The names of the other files a model takes its animations from, and of the file with its longer ones. */
export function filesOf(b: Uint8Array): { includes: string[]; ani: string | null } {
  const v = view(b), I = (o: number) => v.getInt32(o, true), n = Math.min(256, Math.max(0, I(336))), at = I(340);
  return { includes: Array.from({ length: n }, (_, i) => { const o = at + i * 8; return text(b, o + I(o + 4)); }).filter(Boolean), ani: I(352) > 1 ? text(b, I(348)) || null : null };
}
/** Finds an animation by name, in the model itself or in the files it includes. The first file is the model. */
export function clipOf(files: AnimFile[], name: string): Clip | null {
  const want = name.trim().toLowerCase(), main = files[0]; if (!main || !want) return null;
  for (const f of files) {
    const v = view(f.mdl), I = (o: number) => v.getInt32(o, true), n = I(188), at = I(192);
    for (let i = 0; i < n; i++) {
      const o = at + i * 212; if (o + 212 > f.mdl.length) break; if (text(f.mdl, o + I(o + 4)).toLowerCase() !== want) continue;
      if (I(o + 12) & 4) return null; // Only adds to another animation.
      const id = v.getInt16(o + I(o + 60), true); if (id < 0 || id >= I(180)) return null;
      const a = I(184) + id * 100, frames = Math.max(1, I(a + 16)), whole = new Map<number, Pose | null>(), frame = (k: number) => { let p = whole.get(k); if (p === undefined) { if (whole.size > 4) whole.clear(); whole.set(k, p = readFrame(f, a, k)); } return p; };
      const own = bonesOf(main.mdl), other = f === main ? null : new Map(bonesOf(f.mdl).map((b, k) => [b.name, k]));
      const at34 = (t: number) => {
        const k = Math.max(0, Math.min(frames - 1, Math.floor(t))), q = k + 1 < frames ? k + 1 : k, s = t - k, p = frame(k), p2 = s > 0.001 && q !== k ? frame(q) : p; if (!p || !p2) return null;
        const world: M34[] = [], out: M34[] = [];
        own.forEach((b, j) => {
          const from = other ? other.get(b.name) : j; let pos = b.pos, rot = b.rot;
          if (from !== undefined) { pos = p.pos[from]; rot = p.rot[from]; if (p2 !== p) { const r = p2.rot[from], w = r[0] * rot[0] + r[1] * rot[1] + r[2] * rot[2] + r[3] * rot[3] < 0 ? -1 : 1, m = rot.map((x, c) => x * (1 - s) + r[c] * w * s), l = Math.hypot(...m) || 1; pos = pos.map((x, c) => x * (1 - s) + p2.pos[from][c] * s); rot = m.map((x) => x / l); } }
          const local = fromQuat(rot, pos); world.push(b.parent >= 0 && world[b.parent] ? mul34(world[b.parent], local) : local); out.push(mul34(world[j], b.back));
        });
        return out.every((m) => m.every((x) => Number.isFinite(x) && Math.abs(x) < 1e5)) ? out : null;
      };
      const fps = v.getFloat32(a + 8, true); return { name: text(f.mdl, o + I(o + 4)), frames, fps: fps > 0 && fps < 1000 ? fps : 30, loop: !!(I(o + 12) & 1), at: at34 };
    }
  }
  return null;
}
interface Bone { name: string; parent: number; pos: number[]; rot: number[]; /** From the stored shape into the bone. */ back: M34 }
const bones = new WeakMap<Uint8Array, Bone[]>();
function bonesOf(b: Uint8Array): Bone[] {
  const hit = bones.get(b); if (hit) return hit; const v = view(b), I = (o: number) => v.getInt32(o, true), F = (o: number) => v.getFloat32(o, true), l = (o: number, n: number) => Array.from({ length: n }, (_, i) => F(o + i * 4));
  const out = Array.from({ length: I(156) }, (_, i) => { const o = I(160) + i * 216; return { name: text(b, o + I(o)).toLowerCase(), parent: I(o + 4), pos: l(o + 32, 3), rot: l(o + 44, 4), back: l(o + 96, 12) }; }); bones.set(b, out); return out;
}
/** A named spot on a model that other things can be attached to. `at` is where it is in the stored shape. */
export interface Spot { name: string; bone: number; at: M34 }
export function spotsOf(b: Uint8Array): Spot[] {
  if (b.length < 408) return []; const v = view(b), I = (o: number) => v.getInt32(o, true), n = Math.min(512, Math.max(0, I(240))), at = I(244), list = bonesOf(b), out: Spot[] = [];
  for (let i = 0; i < n; i++) {
    const o = at + i * 92; if (o + 92 > b.length) break; const bone = I(o + 8), k = list[bone]; if (!k) continue; const m = k.back, local = Array.from({ length: 12 }, (_, j) => v.getFloat32(o + 12 + j * 4, true)) as M34;
    // Bones only turn and move, so turning that around is a flip.
    const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0] as M34; for (let j = 0; j < 3; j++) r[j * 4 + 3] = -(r[j * 4] * m[3] + r[j * 4 + 1] * m[7] + r[j * 4 + 2] * m[11]); const name = text(b, o + I(o)); if (name && !name.startsWith('__')) out.push({ name, bone, at: mul34(r, local) });
  }
  return out;
}
/** Where a spot is on the model while it stands in a pose. */
export const spotIn = (s: Spot, pose: M34[] | null | undefined): M34 => (pose?.[s.bone] ? mul34(pose[s.bone], s.at) : s.at);
/** Where every bone of a file is in one frame of one of its animations. */
function readFrame(f: AnimFile, a: number, frame: number): Pose | null {
  const b = f.mdl, h = view(b), I = (o: number) => h.getInt32(o, true), at = I(160), list = bonesOf(b), n = list.length, pos = list.map((x) => x.pos), rot = list.map((x) => x.rot), flags = I(a + 12), total = I(a + 16);
  if (flags & 4) return null; const long = I(a + 84); let block = I(a + 52), index = I(a + 56);
  if (long) {
    // Long animations come in pieces, and the very last frame is a piece of its own.
    let s = Math.floor(frame / long); if (total > long && frame === total - 1) { frame = 0; s = Math.floor(total / long) + 1; } else frame -= s * long;
    const o = a + I(a + 80) + s * 8; if (o + 8 > b.length) return null; block = I(o); index = I(o + 4);
  }
  let src = b, o = a + index;
  if (block !== 0) {
    if (block > 0 && f.ani && block < I(352)) { src = f.ani; o = I(I(356) + block * 8) + index; }
    else return kept(b, a, pos, rot);
  } else if (!index) return { pos, rot };
  if (o < 0 || o + 24 > src.length) return kept(b, a, pos, rot);
  const m = view(src), S = (p: number) => m.getInt16(p, true), B = (p: number) => m.getUint8(p), bone = (i: number, p: number) => h.getFloat32(at + i * 216 + p, true), r = reader(m);
  try {
    if (flags & 0x40) {
      let c = o + m.getInt32(o, true), k = o + m.getInt32(o + 4, true) + frame * m.getInt32(o + 8, true);
      for (let i = 0; i < n; i++) {
        const g = B(o + 24 + i);
        if (g & 2) { rot[i] = r.q48(c); c += 6; } else if (g & 0x40) { rot[i] = r.q48s(c); c += 6; }
        if (g & 1) { pos[i] = r.vec48(c); c += 6; } else if (g & 0x20) { pos[i] = r.vec(c); c += 12; }
        if (g & 8) { rot[i] = r.q48(k); k += 6; } else if (g & 0x80) { rot[i] = r.q48s(k); k += 6; }
        if (g & 4) { pos[i] = r.vec48(k); k += 6; } else if (g & 0x10) { pos[i] = r.vec(k); k += 12; }
      }
      return { pos, rot };
    }
    /** One number of a packed row: runs of `total` frames, of which the first `valid` are written out. */
    const value = (v: number, axis: number) => { const off = S(v + axis * 2); if (!off) return 0; let p = v + off, k = frame; for (let guard = 0; B(p + 1) <= k; guard++) { if (!B(p + 1) || guard > 65536) return 0; k -= B(p + 1); p += B(p) * 2 + 2; } return B(p) > k ? S(p + 2 + k * 2) : S(p + B(p) * 2); };
    for (let guard = 0; guard < n; guard++) {
      const i = B(o), g = B(o + 1), next = S(o + 2); if (i >= n) break; let v = o + 4;
      if (g & 2) { rot[i] = r.q48(v); v += 6; } else if (g & 0x20) { rot[i] = r.q64(v); v += 8; }
      if (g & 1) pos[i] = r.vec48(v);
      if (g & 8) { rot[i] = fromEuler([0, 1, 2].map((x) => bone(i, 60 + x * 4) + value(v, x) * bone(i, 84 + x * 4))); v += 6; }
      if (g & 4) pos[i] = [0, 1, 2].map((x) => bone(i, 32 + x * 4) + value(v, x) * bone(i, 72 + x * 4));
      if (!next) break; o += next;
    }
    return { pos, rot };
  } catch { return kept(b, a, list.map((x) => x.pos), list.map((x) => x.rot)); }
}
/** The copy of the first frame that a model keeps when the animation itself is in another file. */
function kept(b: Uint8Array, a: number, pos: number[][], rot: number[][]): Pose | null {
  const m = view(b), I = (o: number) => m.getInt32(o, true), n = m.getInt16(a + 90, true), at = I(160), r = reader(m); if (!I(a + 92) || n < 1) return null; let o = a + I(a + 92);
  try { for (let i = 0; i < pos.length; i++) { const f = I(at + i * 216 + 160); if (f & 0x200000) { pos[i] = r.vec48(o); o += 6 * n; } if (f & 0x400000) { rot[i] = r.q64(o); o += 8 * n; } else if (f & 0x800000) { rot[i] = r.q32(o); o += 4 * n; } } } catch { return null; }
  return { pos, rot };
}
function reader(m: DataView) {
  const U = (o: number) => m.getUint16(o, true), half = (o: number) => { const h = U(o), e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1; return e === 0 ? s * f * 2 ** -24 : s * (1 + f / 1024) * 2 ** (e - 15); };
  const withW = (v: number[], neg: boolean) => [...v, (neg ? -1 : 1) * Math.sqrt(Math.max(0, 1 - v[0] * v[0] - v[1] * v[1] - v[2] * v[2]))];
  return {
    vec48: (o: number) => [half(o), half(o + 2), half(o + 4)], vec: (o: number) => [m.getFloat32(o, true), m.getFloat32(o + 4, true), m.getFloat32(o + 8, true)],
    q48: (o: number) => withW([(U(o) - 32768) / 32768, (U(o + 2) - 32768) / 32768, ((U(o + 4) & 0x7fff) - 16384) / 16384], !!(U(o + 4) & 0x8000)),
    q48s: (o: number) => { const a = U(o), b = U(o + 2), c = U(o + 4), i = (a >> 15) * 2 + (b >> 15), v = [a, b, c].map((x) => ((x & 0x7fff) - 16384) / 23168), q = [0, 0, 0, 0]; v.forEach((x, k) => { q[(i + 1 + k) % 4] = x; }); q[i] = (c >> 15 ? -1 : 1) * Math.sqrt(Math.max(0, 1 - v[0] * v[0] - v[1] * v[1] - v[2] * v[2])); return q; },
    q64: (o: number) => { const lo = m.getUint32(o, true), hi = m.getUint32(o + 4, true), x = lo & 0x1fffff, y = (lo >>> 21) | ((hi & 0x3ff) << 11), z = (hi >>> 10) & 0x1fffff; return withW([x, y, z].map((n) => (n - 1048576) / 1048576.5), hi >>> 31 === 1); },
    q32: (o: number) => { const v = m.getUint32(o, true); return withW([((v & 0x7ff) - 1024) / 1024, (((v >>> 11) & 0x3ff) - 512) / 512, (((v >>> 21) & 0x3ff) - 512) / 512], v >>> 31 === 1); },
  };
}

/** A mesh as stored, with the bones that carry each corner. */
export interface Skin { pos: Float32Array; nor: Float32Array; bone: Uint8Array; weight: Float32Array }
/** Moves a mesh to a pose. */
export function bend(s: Skin, pose: M34[], pos: Float32Array, nor: Float32Array) {
  const m = new Float32Array(pose.length * 12); pose.forEach((p, i) => m.set(p, i * 12));
  for (let i = 0; i < s.pos.length; i += 3) {
    const x = s.pos[i], y = s.pos[i + 1], z = s.pos[i + 2], u = s.nor[i], v = s.nor[i + 1], w = s.nor[i + 2]; let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
    for (let k = 0; k < 3; k++) { const q = s.weight[i + k]; if (!q) continue; const o = s.bone[i + k] * 12; if (o >= m.length) continue; a += q * (m[o] * x + m[o + 1] * y + m[o + 2] * z + m[o + 3]); b += q * (m[o + 4] * x + m[o + 5] * y + m[o + 6] * z + m[o + 7]); c += q * (m[o + 8] * x + m[o + 9] * y + m[o + 10] * z + m[o + 11]); d += q * (m[o] * u + m[o + 1] * v + m[o + 2] * w); e += q * (m[o + 4] * u + m[o + 5] * v + m[o + 6] * w); f += q * (m[o + 8] * u + m[o + 9] * v + m[o + 10] * w); }
    pos[i] = a; pos[i + 1] = b; pos[i + 2] = c; nor[i] = d; nor[i + 1] = e; nor[i + 2] = f;
  }
}
/** The animations a file holds itself, one frame at a time, as its source files had them. */
export interface Take { name: string; frames: number; fps: number; /** Only adds to another animation, so it cannot be shown alone. */ adds: boolean; /** Each bone against its parent. Null when that part of the file is missing. */ frame(k: number): { pos: number[][]; rot: number[][] } | null }
export function takesOf(f: AnimFile): Take[] {
  const v = view(f.mdl), I = (o: number) => v.getInt32(o, true);
  return Array.from({ length: I(180) }, (_, i) => { const a = I(184) + i * 100, fps = v.getFloat32(a + 8, true); return { name: text(f.mdl, a + I(a + 4)).replace(/^@/, ''), frames: Math.max(1, I(a + 16)), fps: fps > 0 && fps < 1000 ? fps : 30, adds: (I(a + 12) & 4) !== 0, frame: (k: number) => readFrame(f, a, k) }; });
}
/** How a file's animations are played. `take` is its place in `takesOf`, and `mixes` how many are blended together. */
export interface Sequence { name: string; activity: string; weight: number; loop: boolean; adds: boolean; take: number; mixes: number }
export function sequencesOf(b: Uint8Array): Sequence[] {
  const v = view(b), I = (o: number) => v.getInt32(o, true);
  return Array.from({ length: I(188) }, (_, i) => { const o = I(192) + i * 212; return { name: text(b, o + I(o + 4)), activity: text(b, o + I(o + 8)), loop: !!(I(o + 12) & 1), adds: !!(I(o + 12) & 4), weight: I(o + 20), take: v.getInt16(o + I(o + 60), true), mixes: Math.max(1, I(o + 68)) * Math.max(1, I(o + 72)) }; });
}
