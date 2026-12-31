import { type Bsp, ambientIndex, ambientSamples, dispInfos, entities, fromRGBE, leafs, LUMP, nodes, planes, readPak, staticProps, texdatas, texinfos, texNames, type StaticProp } from '../core/bsp';
import { newEntity } from '../core/doc';
import { get } from '../core/kv';
import { type Fog, fogOf } from '../core/looks';
import { applyPoint, cross, dot, norm, sub, type Vec3 } from '../core/math';
import { keyOf } from '../core/model';
import { startOf } from '../core/start';
import { Bvh, type BvhParts } from './bvh';
import { type Decal, decalAt, decals } from './decals';
import { dispSurfaces } from './disp';
import { faceFrames, luxelAt, shiftFrame, SURF } from './luxels';
import { type Range, readLight } from './lightmap';
import { propMatrix, type Shape } from './scene';

/** What a surface looks like in a reflection. Colours are linear, `glow` holds the light it gives off by itself. */
export interface Look { w: number; h: number; rgb: Float32Array; glow?: Float32Array; /** How much of an overlay covers what is under it. */ alpha?: Float32Array; /** A water surface, which has a second face looking down. */ water?: boolean }
/** Smaller copies of a look, each half the size of the one before. */
function smaller(l: Look): Look[] {
  const out = [l];
  for (let a = l; a.w > 1 || a.h > 1; out.push(a)) {
    const w = Math.max(1, a.w >> 1), h = Math.max(1, a.h >> 1), half = (d: Float32Array) => { const o = new Float32Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { const x1 = Math.min(a.w - 1, x * 2 + 1), y1 = Math.min(a.h - 1, y * 2 + 1), at = (i: number, j: number) => d[(j * a.w + i) * 3 + c]; o[(y * w + x) * 3 + c] = (at(x * 2 % a.w, y * 2 % a.h) + at(x1, y * 2 % a.h) + at(x * 2 % a.w, y1) + at(x1, y1)) / 4; } return o; };
    a = { w, h, rgb: half(a.rgb), ...(a.glow && { glow: half(a.glow) }) };
  }
  return out;
}
/** Answers with null for what is not drawn or can be seen through. */
export type AskLook = (material: string) => Look | null;
export interface CubeScene { parts: SceneParts; /** Light coming back along a ray. */ see(o: Vec3, d: Vec3, /** How wide the ray gets for each unit it travels. */ spread?: number): Vec3 }

/** The way a spot on a face of a cube looks. `s` runs right and `t` down, both from -1 to 1. The faces are in the order the file keeps them. */
export const cubeWay = (face: number, s: number, t: number): Vec3 => norm(([[1, -t, -s], [-1, -t, s], [s, 1, t], [s, -1, -t], [s, -t, 1], [-s, -t, -1]] as Vec3[])[face]);

/** Point entities with a model that stand still or move only a little. */
const STANDS = /^prop_(dynamic|dynamic_override|physics|testchamber_door|floor_button|button|under_button|under_floor_button|weighted_cube|tractor_beam|laser_catcher|laser_relay|indicator_panel)/i;
const gone = (e: Parameters<typeof get>[0]) => /^1/.test(get(e, 'startdisabled') ?? '') || get(e, 'rendermode') === '10' || (parseInt(get(e, 'effects') ?? '') & 32) !== 0 || get(e, 'renderamt') === '0' && get(e, 'rendermode') !== undefined && get(e, 'rendermode') !== '0';
/** The models that stand in a map besides its static props. */
export function standing(b: Bsp): StaticProp[] {
  const out: StaticProp[] = [];
  for (const e of entities(b)) {
    const model = get(e, 'model')?.toLowerCase().replace(/\\/g, '/'), at = (get(e, 'origin') ?? '').trim().split(/\s+/).map(Number);
    if (!model?.endsWith('.mdl') || !STANDS.test(get(e, 'classname') ?? '') || gone(e) || at.length !== 3 || !at.every(Number.isFinite)) continue;
    const size = Number(get(e, 'modelscale') ?? 1) || 1;
    out.push({ index: -1, model, origin: at as Vec3, angles: (get(e, 'angles') ?? '0 0 0').trim().split(/\s+/).map(Number) as Vec3, solid: 0, flags: 0, skin: parseInt(get(e, 'skin') ?? '') || 0, lightingOrigin: at as Vec3, flagsEx: 0, scale: [size, size, size], leafs: [] });
  }
  return out;
}

/** A model, and the light each of its parts gives off by itself, for each skin. */
export interface Shown { meshes: (Shape['meshes'][number] & { glow?: Vec3[] })[] }
/** All a scene is made of. It holds nothing but data, so it can be handed to other threads. For each triangle `pos` has nine numbers, `st` and `uv` six each for its place in the lightmap and in the texture. */
export interface SceneParts {
  pos: Float32Array; tree: BvhParts; face: Int32Array; st: Float64Array; uv: Float64Array; tint: Float64Array; glow: Float64Array;
  /** By face. */ fine: Float64Array; looks: (Look[] | null)[]; light: Map<number, ReturnType<typeof readLight>[number]>; signs: Map<number, Decal[]>;
  /** The light around each prop. */ own: Vec3[][]; fog: Fog | null;
}
/** The lit map as rays see it. */
export function cubeScene(b: Bsp, look: AskLook, model: (name: string) => Shown | null, over: AskLook = () => null): CubeScene {
  const signs = decals(b, over);
  const fr = faceFrames(b, texNames(b)), T = texinfos(b), TD = texdatas(b), light = new Map(readLight(b, 'hdr').map((l) => [l.face, l])), D = dispInfos(b), hide = new Set<number>();
  const models = new Map<number, { first: number; count: number }>();
  { const d = b.lumps[LUMP.MODELS].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength); for (let i = 0; i * 48 < d.length; i++) models.set(i, { first: v.getInt32(i * 48 + 40, true), count: v.getInt32(i * 48 + 44, true) }); }
  for (const e of entities(b)) {
    const m = models.get(+(/^\*(\d+)$/.exec(get(e, 'model') ?? '')?.[1] ?? 0)), at = (get(e, 'origin') ?? '').trim().split(/\s+/).map(Number) as Vec3, first = m === models.get(0);
    if (!m || first) continue;
    const off = gone(e) || /^(trigger|func_(areaportal|clip|vphysics|occluder|ladder|viscluster|portal|noportal|fog))/i.test(get(e, 'classname') ?? '');
    for (let i = m.first; i < m.first + m.count; i++) { if (off) hide.add(i); else if (fr[i] && at.length === 3 && at.every(Number.isFinite)) shiftFrame(fr[i]!, at); }
  }
  // Nine numbers a triangle, then six each for its place in the lightmap and in the texture.
  const pos: number[] = [], st: number[] = [], uv: number[] = [], face: number[] = [], tint: number[] = [], glow: number[] = [], fine: number[] = [], looks: (Look[] | null)[] = [], made = new Map<Look, Look[]>();
  const disps = new Map(dispSurfaces(b, D, fr).map((d) => [d.face, d]));
  fr.forEach((f, i) => {
    if (!f || hide.has(i)) return;
    const ti = T[f.face.texinfo], td = TD[ti.texdata];
    if (ti.flags & (SURF.NODRAW | SURF.SKY | SURF.SKY2D) || /^tools\//i.test(f.tex)) return;
    const l = look(f.tex); if (!l || l.water && f.normal[2] < 0) return;
    const all = made.get(l) ?? smaller(l); made.set(l, all); looks[i] = all;
    fine[i] = Math.max(Math.hypot(ti.tex[0], ti.tex[1], ti.tex[2]) * l.w / Math.max(1, td.width), Math.hypot(ti.tex[4], ti.tex[5], ti.tex[6]) * l.h / Math.max(1, td.height));
    const tex = (p: Vec3) => [0, 4].map((o) => (dot(ti.tex.slice(o, o + 3) as Vec3, p) + ti.tex[o + 3]) / Math.max(1, o ? td.height : td.width));
    const d = disps.get(i);
    if (d) {
      const n = 2 ** d.power, w = n + 1;
      for (let k = 0; k < d.tris.length; k += 3) { for (const q of [d.tris[k], d.tris[k + 1], d.tris[k + 2]]) { const u = q % w / n, v = Math.floor(q / w) / n; pos.push(...d.pts[q]); st.push(u * (f.w - 1), v * (f.h - 1)); uv.push(...tex(d.pts[q])); } face.push(i); tint.push(0, 0, 0); glow.push(0, 0, 0); }
    } else {
      // Entities' brushes were moved, so their texture is looked up where they were made.
      const to = f.poly.map((p) => ({ p, s: luxelAt(f, p) }));
      for (let k = 2; k < to.length; k++) { for (const q of [to[0], to[k - 1], to[k]]) { pos.push(...q.p); st.push(...q.s); uv.push(...tex(q.p)); } face.push(i); tint.push(0, 0, 0); glow.push(0, 0, 0); }
    }
  });
  const air = airLight(b), own: Vec3[][] = [], add = (p: StaticProp) => {
    const m = p.flags & 4 ? null : model(p.model); if (!m) return;
    const at = propMatrix(p), box = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]], from = face.length;
    for (const g of m.meshes) {
      const c = g.tint?.[p.skin] ?? g.tint?.[0] ?? [0.3, 0.3, 0.3], e = g.glow?.[p.skin] ?? g.glow?.[0] ?? [0, 0, 0];
      for (let i = 0; i < g.index.length; i++) { const k = g.index[i] * 3, q = applyPoint(at, [g.pos[k], g.pos[k + 1], g.pos[k + 2]]); pos.push(...q); st.push(0, 0); uv.push(0, 0); for (let a = 0; a < 3; a++) { box[0][a] = Math.min(box[0][a], q[a]); box[1][a] = Math.max(box[1][a], q[a]); } if (i % 3 === 2) { tint.push(...c); glow.push(...e); face.push(-1 - own.length); } }
    }
    if (face.length === from) return;
    const mid = box[0].map((x, a) => (x + box[1][a]) / 2) as Vec3;
    own.push(air(p.flags & 2 ? p.lightingOrigin : mid) ?? air(p.origin) ?? Array(6).fill([0, 0, 0]));
  };
  staticProps(b).forEach(add); standing(b).forEach(add);

  const P = new Float32Array(pos);
  return sceneOf({ pos: P, tree: new Bvh(P, face.length).parts, face: Int32Array.from(face), st: Float64Array.from(st), uv: Float64Array.from(uv), tint: Float64Array.from(tint), glow: Float64Array.from(glow), fine: Float64Array.from({ length: fr.length }, (_, i) => fine[i] ?? 0), looks, light, signs, own, fog: fogAt(b) });
}
/** A scene from its parts, which may come from another thread. */
export function sceneOf(parts: SceneParts): CubeScene {
  const { pos: P, face, st, uv, tint, glow, fine, looks, light, signs, own, fog } = parts, bvh = new Bvh(P, face.length, parts.tree);
  const sample = (d: Float32Array, w: number, h: number, x: number, y: number, wrap: boolean): Vec3 => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, o: Vec3 = [0, 0, 0];
    const cx = (v: number) => wrap ? ((v % w) + w) % w : Math.min(w - 1, Math.max(0, v)), cy = (v: number) => wrap ? ((v % h) + h) % h : Math.min(h - 1, Math.max(0, v));
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const k = (cy(y0 + j) * w + cx(x0 + i)) * 3, q = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); for (let a = 0; a < 3; a++) o[a] += d[k + a] * q; }
    return o;
  };
  const veil = (c: Vec3, far: number): Vec3 => { if (!fog) return c; const k = Math.min(fog.max, Math.max(0, (far - fog.start) / (fog.end - fog.start))) ** 2; return c.map((x, i) => x + (fog.color[i] ** 2.2 - x) * k) as Vec3; };
  const see = (o: Vec3, d: Vec3, spread = 0): Vec3 => {
    let t = bvh.hit(...o, ...d, 1e6), from = o;
    // The backs of props are not drawn, so a spot inside one still sees the room.
    for (let k = 0; k < 8 && t >= 0 && face[t] < 0; k++) {
      const [ux, uy, uz, vx, vy, vz] = [3, 4, 5, 6, 7, 8].map((i) => P[t * 9 + i] - P[t * 9 + i % 3]), n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], q = dot(n, d);
      if (q <= 0) break;
      const go = ((P[t * 9] - from[0]) * n[0] + (P[t * 9 + 1] - from[1]) * n[1] + (P[t * 9 + 2] - from[2]) * n[2]) / q + 0.01;
      from = [from[0] + d[0] * go, from[1] + d[1] * go, from[2] + d[2] * go]; t = bvh.hit(...from, ...d, 1e6);
    }
    if (t < 0) return [0, 0, 0];
    const a = [P[t * 9], P[t * 9 + 1], P[t * 9 + 2]] as Vec3, u = sub([P[t * 9 + 3], P[t * 9 + 4], P[t * 9 + 5]], a), v = sub([P[t * 9 + 6], P[t * 9 + 7], P[t * 9 + 8]], a), n = cross(u, v), i = face[t];
    const z = dot(n, n), h = dot(sub(a, o), n) / dot(d, n);
    if (i < 0) {
      const q = norm(n), s = dot(q, d) > 0 ? -1 : 1, c = own[-1 - i], r: Vec3 = [0, 0, 0];
      for (let x = 0; x < 3; x++) { const e = c[x * 2 + (q[x] * s < 0 ? 1 : 0)]; for (let k = 0; k < 3; k++) r[k] += q[x] * q[x] * e[k]; }
      return veil(r.map((x, k) => x * tint[t * 3 + k] + glow[t * 3 + k]) as Vec3, h);
    }
    const p = sub([o[0] + d[0] * h, o[1] + d[1] * h, o[2] + d[2] * h], a), y = dot(cross(u, p), n) / z, x = dot(cross(p, v), n) / z, at = (l: Float64Array, k: number) => l[t * 6 + k] * (1 - x - y) + l[t * 6 + 2 + k] * x + l[t * 6 + 4 + k] * y;
    const wide = h * spread * fine[i] / Math.max(0.1, Math.abs(dot(d, n)) / Math.sqrt(z)), all = looks[i]!, g = all[Math.max(0, Math.min(all.length - 1, Math.round(Math.log2(Math.max(1, wide)))))], U = at(uv, 0) * g.w - 0.5, V = at(uv, 1) * g.h - 0.5, base = sample(g.rgb, g.w, g.h, U, V, true), l = light.get(i), out: Vec3 = [0, 0, 0];
    // Surfaces without a lightmap show their own colours.
    if (!l) return veil(g.glow ? sample(g.glow, g.w, g.h, U, V, true) : base, h);
    const lit = l.styles[0] ? sample(l.styles[0].rgb, l.w, l.h, at(st, 0), at(st, 1), false) : out, shine = g.glow ? sample(g.glow, g.w, g.h, U, V, true) : out;
    const c = base.map((c, k) => c * lit[k] * LIT + shine[k]) as Vec3, over = signs.get(i);
    if (over) for (const s of over) { const e = decalAt(s, [o[0] + d[0] * h, o[1] + d[1] * h, o[2] + d[2] * h]), L = s.look; if (e) for (let k = 0; k < 3; k++) c[k] += (L.rgb[e.k * 3 + k] * lit[k] * LIT + (L.glow?.[e.k * 3 + k] ?? 0) - c[k]) * e.alpha; }
    return veil(c, h);
  };
  return { parts, see };
}
/** Light is kept from 0 to 255, and the game shows it at this strength. */
const LIT = 1 / 255;

const cube = (c: ArrayLike<number>) => Uint8Array.from(c);
/** The fog a player starts with. */
function fogAt(b: Bsp): Fog | null {
  // Outputs lie among the other keys here, with the parts held apart by an escape character.
  const all = entities(b).map((k) => { const e = newEntity([]); for (const { key, value } of k) { const p = value?.split('\x1b') ?? []; if (p.length > 4) e.outputs.push({ name: key, target: p[0], input: p[1], param: p[2], delay: p[3], times: p[4], sep: '\x1b' }); else if (value !== undefined) e.keys.push([key, value]); } return e; });
  const first = startOf(all, () => null).fog, fogs = all.filter((e) => /^env_fog_controller$/i.test(keyOf(e, 'classname') ?? '')).map(fogOf).filter((f): f is Fog => !!f);
  return fogs.find((f) => f.name === first) ?? fogs.find((f) => f.main) ?? fogs[0] ?? null;
}
/** The light in the air at a place, from six sides. */
export function airLight(b: Bsp, range?: Range): (p: Vec3) => Vec3[] | null {
  const N = nodes(b), P = planes(b), hdr = range ? range === 'hdr' : b.lumps[LUMP.LEAF_AMBIENT_INDEX_HDR].data.length > 0, I = ambientIndex(b, hdr ? LUMP.LEAF_AMBIENT_INDEX_HDR : LUMP.LEAF_AMBIENT_INDEX), S = ambientSamples(b, hdr ? LUMP.LEAF_AMBIENT_LIGHTING_HDR : LUMP.LEAF_AMBIENT_LIGHTING), L = leafs(b);
  return (p) => {
    if (!N.length) return null;
    let n = 0; while (n >= 0) { const q = P[N[n].planenum]; n = N[n].children[dot(p, q.normal) >= q.dist ? 0 : 1]; }
    const l = L[-n - 1], x = I[-n - 1]; if (!l || !x?.count) return null;
    const o: Vec3[] = Array.from({ length: 6 }, () => [0, 0, 0]); let sum = 0;
    for (let i = x.first; i < x.first + x.count; i++) {
      const s = S[i], at = [0, 1, 2].map((a) => l.mins[a] + (l.maxs[a] - l.mins[a]) * s.pos[a] / 255) as Vec3, w = 1 / (1 + dot(sub(at, p), sub(at, p)) / 1024); sum += w;
      for (let k = 0; k < 6; k++) fromRGBE(cube(s.cube), k * 4).forEach((q, c) => { o[k][c] += q * w; });
    }
    return o.map((c) => c.map((v) => v / sum) as Vec3);
  };
}

const half = (v: number) => { if (!(v > 6e-8)) return 0; if (v >= 65504) return 0x7bff; const e = Math.floor(Math.log2(v)); return e < -14 ? Math.round(v * 2 ** 24) : Math.min(0x7bff, ((e + 15) << 10) + Math.round((v / 2 ** e - 1) * 1024)); };
/** One cube, seen from `at`: six faces of `size` by `size`, three numbers each. */
export function drawCube(s: CubeScene, at: Vec3, size: number, fine = 2): Float32Array[] {
  return Array.from({ length: 6 }, (_, f) => {
    const o = new Float32Array(size * size * 3);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let k = 0; k < fine * fine; k++) {
      const c = s.see(at, cubeWay(f, 2 * (x + (k % fine + 0.5) / fine) / size - 1, 2 * (y + (Math.floor(k / fine) + 0.5) / fine) / size - 1), 2 / (size * fine));
      for (let a = 0; a < 3; a++) o[(y * size + x) * 3 + a] += c[a] / (fine * fine);
    }
    return o;
  });
}
/** Puts six pictures in a texture file, as vbsp leaves one for each cubemap, and makes it bigger where `least` asks for that. Null when the file is something else.
 * Files before version 7.5 hold a seventh picture, a round one for cards from before 2002. It gets the mean colour. Older games also keep a file of plain colours, for players without HDR. */
export function fillFile(file: Uint8Array, draw: (size: number) => Float32Array[], least = 0): Uint8Array | null {
  if (file.length < 80) return null;
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength), kind = v.getInt32(52, true), wide = kind === 24, step = wide ? 8 : 3, sides = v.getUint32(8, true) < 5 && v.getUint16(26, true) !== 0xffff ? 7 : 6, was = v.getUint16(16, true), had = v.getUint8(56), size = Math.max(was, least), mips = had + Math.round(Math.log2(size / Math.max(1, was))), long = (s: number, n: number) => { let k = 0; for (let m = 0; m < n; m++) k += Math.max(1, s >> m) ** 2 * sides * step; return k; }, body = long(was, had);
  if (v.getUint32(0, true) !== 0x00465456 || !wide && kind !== 2 && kind !== 3 || v.getUint16(18, true) !== was || file.length < 80 + body || !was) return null;
  const out = new Uint8Array(file.length - body + long(size, mips)); out.set(file.subarray(0, file.length - body)); const w = new DataView(out.buffer), levels = [draw(size)];
  for (let m = 1; m < mips; m++) { const n = Math.max(1, size >> m), up = size >> (m - 1); levels.push(levels[m - 1].map((p) => { const o = new Float32Array(n * n * 3); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let a = 0; a < 3; a++) o[(y * n + x) * 3 + a] = up < 2 ? p[a] : (p[(y * 2 * up + x * 2) * 3 + a] + p[(y * 2 * up + x * 2 + 1) * 3 + a] + p[((y * 2 + 1) * up + x * 2) * 3 + a] + p[((y * 2 + 1) * up + x * 2 + 1) * 3 + a]) / 4; return o; })); }
  // Kept with the smallest first, and the edges held so that no line shows where faces meet.
  w.setUint16(16, size, true); w.setUint16(18, size, true); w.setUint8(56, mips);
  w.setUint32(20, v.getUint32(20, true) | 0xc, true);
  let at = file.length - body;
  if (sides === 7) { const mean = [0, 0, 0]; for (const p of levels[mips - 1]) for (let i = 0; i < p.length; i++) mean[i % 3] += p[i] / (p.length * 2); for (const l of levels) l.push(l[0].map((_, i) => mean[i % 3])); }
  for (const l of levels.reverse()) for (const p of l) for (let i = 0; i < p.length; i += 3, at += step) {
    if (wide) { for (let a = 0; a < 3; a++) w.setUint16(at + a * 2, half(p[i + a]), true); w.setUint16(at + 6, 0x3c00, true); }
    else for (let a = 0; a < 3; a++) out[at + (kind === 3 ? 2 - a : a)] = Math.round(255 * Math.min(1, Math.max(0, p[i + a])) ** (1 / 2.2));
  }
  return out;
}

export interface Spot { at: Vec3; file: string }
/** The cubemaps a compiled map holds, with the name of each one's file. */
export function cubeSpots(b: Bsp): Spot[] {
  const d = b.lumps[42].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength), have = new Map(readPak(b).map((f) => [/\/(c-?\d+_-?\d+_-?\d+)\.hdr\.vtf$/.exec(f.name)?.[1] ?? '', f.name])), out: Spot[] = [];
  for (let i = 0; i + 16 <= d.length; i += 16) { const at = [0, 4, 8].map((o) => v.getInt32(i + o, true)) as Vec3, file = have.get(`c${at.join('_')}`); if (file) out.push({ at, file }); }
  return out;
}
