import type { Skin } from './anim';
export interface MdlMesh { material: number; pos: Float32Array; nor: Float32Array; uv: Float32Array; index: Uint32Array; /** The shape as stored, kept for models that move. */ skin?: Skin }
export interface Mdl { name: string; min: [number, number, number]; max: [number, number, number]; meshes: MdlMesh[]; textures: string[]; dirs: string[]; skins: number[][]; radius: number;
  /** Parts that come in several forms. Which one shows is one digit of the entity's body number: its worth is `base`. */
  parts: { name: string; base: number; forms: { name: string; meshes: MdlMesh[] }[] }[] }

/** Builds a static mesh at the best detail level from a compiled model's three files. */
export function readMDL(mdl: Uint8Array, vvd: Uint8Array | null, vtx: Uint8Array | null, posed?: M34[] | null): Mdl {
  const m = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength), I = (o: number) => m.getInt32(o, true), F = (o: number) => m.getFloat32(o, true);
  const str = (o: number) => { let s = ''; while (o < mdl.length && mdl[o]) s += String.fromCharCode(mdl[o++]); return s; };
  if (I(0) !== 0x54534449) throw new Error('Not a model file');
  const version = I(4);
  let min: Mdl['min'] = [F(104), F(108), F(112)], max: Mdl['max'] = [F(116), F(120), F(124)];
  const textures = Array.from({ length: I(204) }, (_, i) => { const o = I(208) + i * 64; return str(o + I(o)).replace(/\\/g, '/').toLowerCase(); });
  const dirs = Array.from({ length: I(212) }, (_, i) => str(I(I(216) + i * 4)).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase());
  const nref = I(220), skins = Array.from({ length: I(224) }, (_, f) => Array.from({ length: nref }, (_, r) => m.getInt16(I(228) + (f * nref + r) * 2, true)));
  const out: Mdl = { name: str(12), min, max, meshes: [], textures, dirs, skins, radius: 0, parts: [] };
  if (!vvd || !vtx) return out;

  const pose = posed ?? poseOf(mdl);
  const d = new DataView(vvd.buffer, vvd.byteOffset, vvd.byteLength), nfix = d.getInt32(48, true), fixAt = d.getInt32(52, true), vat = d.getInt32(56, true);
  const total = d.getInt32(16, true);
  const map = new Uint32Array(total);
  if (nfix) { let k = 0; for (let i = 0; i < nfix; i++) { const src = d.getInt32(fixAt + i * 12 + 4, true), n = d.getInt32(fixAt + i * 12 + 8, true); for (let j = 0; j < n && k < total; j++) map[k++] = src + j; } }
  else for (let i = 0; i < total; i++) map[i] = i;

  const x = new DataView(vtx.buffer, vtx.byteOffset, vtx.byteLength), X = (o: number) => x.getInt32(o, true);
  /** Newer branches add 8 bytes to each strip group; pick the size whose indexes make sense. */
  const groupSize = (first: number, count: number) => {
    for (const size of [25, 33]) {
      let ok = true;
      for (let g = 0; g < count && ok; g++) {
        const o = first + g * size;
        if (o + size > vtx.length) { ok = false; break; }
        const nv = X(o), vo = X(o + 4), ni = X(o + 8), io = X(o + 12);
        ok = nv >= 0 && nv <= 65536 && ni >= 0 && ni % 3 === 0 && vo > 0 && io > 0 && o + vo + nv * 9 <= vtx.length && o + io + ni * 2 <= vtx.length;
        for (let i = 0; i < ni && ok; i += 7) ok = x.getUint16(o + io + i * 2, true) < nv;
      }
      if (ok) return size;
    }
    return version >= 49 ? 33 : 25;
  };
  const parts = I(232);
  for (let b = 0; b < parts; b++) {
    const bp = I(236) + b * 16, xb = X(32) + b * 8;
    if (!I(bp + 4)) continue;
    const part = { name: str(bp + I(bp)), base: I(bp + 8) || 1, forms: [] as Mdl['parts'][number]['forms'] }; out.parts.push(part);
    for (let f = 0; f < I(bp + 4); f++) {
    const mo = bp + I(bp + 12) + f * 148, xm = xb + X(xb + 4) + f * 8, form = { name: str(mo).replace(/\0.*/, ''), meshes: [] as MdlMesh[] }; part.forms.push(form); if (!I(mo + 72)) continue;
    const vbase = I(mo + 84) / 48, xl = xm + X(xm + 4);
    for (let k = 0; k < I(mo + 72); k++) {
      const me = mo + I(mo + 76) + k * 116, voff = I(me + 12), xme = xl + X(xl + 4) + k * 9;
      const ng = X(xme), g0 = xme + X(xme + 4), gs = groupSize(g0, ng);
      const pos: number[] = [], nor: number[] = [], uv: number[] = [], index: number[] = [], sp: number[] = [], sn: number[] = [], sb: number[] = [], sw: number[] = [], bad = new Set<number>();
      for (let g = 0; g < ng; g++) {
        const o = g0 + g * gs, nv = X(o), vo = o + X(o + 4), ni = X(o + 8), io = o + X(o + 12), base = pos.length / 3;
        for (let i = 0; i < nv; i++) {
          const q = vat + map[vbase + voff + x.getUint16(vo + i * 9 + 4, true)] * 48;
          if (q + 48 > vvd.length) { pos.push(0, 0, 0); nor.push(0, 0, 1); uv.push(0, 0); continue; }
          const P = [d.getFloat32(q + 16, true), d.getFloat32(q + 20, true), d.getFloat32(q + 24, true)], N = [d.getFloat32(q + 28, true), d.getFloat32(q + 32, true), d.getFloat32(q + 36, true)];
          // Some of the game's own models have points that are nowhere. Triangles there are never seen.
          if (!Number.isFinite(P[0] + P[1] + P[2])) { bad.add(pos.length / 3); P.fill(0); }
          if (posed) for (let w = 0; w < 3; w++) { sp.push(P[w]); sn.push(N[w]); sb.push(d.getUint8(q + 12 + w)); sw.push(w < d.getUint8(q + 15) ? d.getFloat32(q + w * 4, true) : 0); }
          if (pose) {
            const a = [0, 0, 0], b = [0, 0, 0];
            for (let w = 0, n = Math.min(3, d.getUint8(q + 15)); w < n; w++) { const k = d.getFloat32(q + w * 4, true), t = pose[d.getUint8(q + 12 + w)]; if (t) for (let c = 0; c < 3; c++) { a[c] += k * (t[c * 4] * P[0] + t[c * 4 + 1] * P[1] + t[c * 4 + 2] * P[2] + t[c * 4 + 3]); b[c] += k * (t[c * 4] * N[0] + t[c * 4 + 1] * N[1] + t[c * 4 + 2] * N[2]); } }
            pos.push(a[0], a[1], a[2]); nor.push(b[0], b[1], b[2]);
          } else { pos.push(P[0], P[1], P[2]); nor.push(N[0], N[1], N[2]); }
          uv.push(d.getFloat32(q + 40, true), d.getFloat32(q + 44, true));
        }
        // Source winds triangles clockwise.
        for (let i = 0; i + 2 < ni; i += 3) { const t = [0, 4, 2].map((k) => base + x.getUint16(io + i * 2 + k, true)); if (!bad.size || !t.some((k) => bad.has(k))) index.push(...t); }
      }
      // Kept out of the model's size as well.
      for (const i of bad) { const o = [...Array(pos.length / 3).keys()].find((k) => !bad.has(k)); if (o !== undefined) for (let c = 0; c < 3; c++) pos[i * 3 + c] = pos[o * 3 + c]; }
      if (index.length) form.meshes.push({ material: I(me), pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), index: new Uint32Array(index), ...(posed ? { skin: { pos: new Float32Array(sp), nor: new Float32Array(sn), bone: new Uint8Array(sb), weight: new Float32Array(sw) } } : {}) });
    }
    }
  }
  out.meshes = out.parts.flatMap((p) => p.forms[0]?.meshes ?? []);
  // Real bounds: many models leave the hull empty.
  min = [Infinity, Infinity, Infinity]; max = [-Infinity, -Infinity, -Infinity];
  for (const g of out.meshes) for (let i = 0; i < g.pos.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], g.pos[i + c]); max[c] = Math.max(max[c], g.pos[i + c]); }
  if (min[0] <= max[0]) { out.min = min; out.max = max; }
  out.radius = Math.hypot(...[0, 1, 2].map((c) => Math.max(Math.abs(out.min[c]), Math.abs(out.max[c]))));
  return out;
}

/** The meshes that show for a body number. */
export const dressed = (m: Mdl, body: number) => m.parts.flatMap((p) => p.forms[Math.floor(Math.max(0, body) / p.base) % Math.max(1, p.forms.length)]?.meshes ?? []);

export type M34 = number[];
export const mul34 = (a: M34, b: M34): M34 => { const o: M34 = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0)); return o; };
export const fromQuat = ([x, y, z, w]: number[], p: number[]): M34 => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), p[0], 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), p[1], 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), p[2]];
export const fromEuler = (a: number[]): number[] => { const [sr, sp, sy] = a.map((v) => Math.sin(v / 2)), [cr, cp, cy] = a.map((v) => Math.cos(v / 2)); return [sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy, cr * cp * cy + sr * sp * sy]; };

/**
 * How the first frame of the first animation moves each bone from the pose the mesh was stored in.
 * The game always shows models this way; the stored pose is often turned. Null when nothing moves.
 */
export function poseOf(mdl: Uint8Array): M34[] | null {
  const m = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength), I = (o: number) => m.getInt32(o, true), F = (o: number) => m.getFloat32(o, true), S = (o: number) => m.getInt16(o, true), U = (o: number) => m.getUint16(o, true), B = (o: number) => m.getUint8(o);
  const bones = I(156), at = I(160);
  if (I(152) & 0x10 || !bones || !I(188) || !I(180)) return null;
  const half = (o: number) => { const h = U(o), e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1; return e === 0 ? s * f * 2 ** -24 : s * (1 + f / 1024) * 2 ** (e - 15); };
  const vec48 = (o: number) => [half(o), half(o + 2), half(o + 4)], vec = (o: number) => [F(o), F(o + 4), F(o + 8)];
  const withW = (v: number[], neg: boolean) => [...v, (neg ? -1 : 1) * Math.sqrt(Math.max(0, 1 - v[0] * v[0] - v[1] * v[1] - v[2] * v[2]))];
  const q48 = (o: number) => withW([(U(o) - 32768) / 32768, (U(o + 2) - 32768) / 32768, ((U(o + 4) & 0x7fff) - 16384) / 16384], !!(U(o + 4) & 0x8000));
  const q48s = (o: number) => { const a = U(o), b = U(o + 2), c = U(o + 4), i = (a >> 15) * 2 + (b >> 15), v = [a, b, c].map((x) => ((x & 0x7fff) - 16384) / 23168), q = [0, 0, 0, 0]; v.forEach((x, k) => { q[(i + 1 + k) % 4] = x; }); q[i] = (c >> 15 ? -1 : 1) * Math.sqrt(Math.max(0, 1 - v[0] * v[0] - v[1] * v[1] - v[2] * v[2])); return q; };
  const q64 = (o: number) => { const lo = BigInt(m.getUint32(o, true)) | (BigInt(m.getUint32(o + 4, true)) << 32n), g = (n: bigint) => (Number((lo >> n) & 0x1fffffn) - 1048576) / 1048576.5; return withW([g(0n), g(21n), g(42n)], lo >> 63n === 1n); };
  const pos: number[][] = [], rot: number[][] = [];
  for (let b = 0; b < bones; b++) { const o = at + b * 216; pos.push(vec(o + 32)); rot.push([F(o + 44), F(o + 48), F(o + 52), F(o + 56)]); }

  const seq = I(192), id = seq + 60 < mdl.length ? S(seq + I(seq + 60)) : 0;
  if (id < 0 || id >= I(180)) return null;
  const a = I(184) + id * 100, flags = I(a + 12);
  let block = I(a + 52), index = I(a + 56);
  if (I(a + 84)) { block = I(a + I(a + 80)); index = I(a + I(a + 80) + 4); }
  if (flags & 4) return null; // a layer meant to be added on top of something else
  if (block !== 0) {
    // The animation is in another file, but the model keeps a copy of the first frame.
    const n = S(a + 90);
    if (!I(a + 92) || n < 1) return null;
    let o = a + I(a + 92);
    for (let b = 0; b < bones; b++) { const f = I(at + b * 216 + 160); if (f & 0x200000) { pos[b] = vec48(o); o += 6 * n; } if (f & 0x400000) { rot[b] = q64(o); o += 8 * n; } else if (f & 0x800000) { const v = m.getUint32(o, true); rot[b] = withW([((v & 0x7ff) - 1024) / 1024, (((v >>> 11) & 0x3ff) - 512) / 512, (((v >>> 21) & 0x3ff) - 512) / 512], v >>> 31 === 1); o += 4 * n; } }
  } else if (flags & 0x40) {
    const h = a + index; let c = h + I(h), f = h + I(h + 4);
    for (let b = 0; b < bones; b++) {
      const k = B(h + 24 + b);
      if (k & 2) { rot[b] = q48(c); c += 6; } else if (k & 0x40) { rot[b] = q48s(c); c += 6; }
      if (k & 1) { pos[b] = vec48(c); c += 6; } else if (k & 0x20) { pos[b] = vec(c); c += 12; }
      if (k & 8) { rot[b] = q48(f); f += 6; } else if (k & 0x80) { rot[b] = q48s(f); f += 6; }
      if (k & 4) { pos[b] = vec48(f); f += 6; } else if (k & 0x10) { pos[b] = vec(f); f += 12; }
    }
  } else if (index) {
    const first = (v: number, axis: number) => { const o = S(v + axis * 2); if (!o) return 0; return B(v + o) ? S(v + o + 2) : S(v + o); };
    for (let o = a + index, guard = 0; guard < bones; guard++) {
      const b = B(o), k = B(o + 1), next = S(o + 2), bo = at + b * 216;
      if (b >= bones) break;
      let v = o + 4;
      if (k & 2) { rot[b] = q48(v); v += 6; } else if (k & 0x20) { rot[b] = q64(v); v += 8; }
      if (k & 1) pos[b] = vec48(v);
      if (k & 8) { rot[b] = fromEuler([0, 1, 2].map((i) => F(bo + 60 + i * 4) + first(v, i) * F(bo + 84 + i * 4))); v += 6; }
      if (k & 4) pos[b] = [0, 1, 2].map((i) => F(bo + 32 + i * 4) + first(v, i) * F(bo + 72 + i * 4));
      if (!next) break;
      o += next;
    }
  }
  const world: M34[] = [], out: M34[] = [];
  let moved = false;
  for (let b = 0; b < bones; b++) {
    const o = at + b * 216, parent = I(o + 4), local = fromQuat(rot[b], pos[b]);
    world.push(parent >= 0 && world[parent] ? mul34(world[parent], local) : local);
    const t = mul34(world[b], Array.from({ length: 12 }, (_, i) => F(o + 96 + i * 4)));
    if (t.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e5)) return null;
    if (t.some((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) > (i % 4 === 3 ? 0.05 : 0.002))) moved = true;
    out.push(t);
  }
  return moved ? out : null;
}
