import { type Bsp, brushes, brushSides, dispInfos, entities, faces, leafBrushes, leafs, LUMP, models, nodes, planes, PROP, type StaticProp, staticProps, texdatas, texinfos, texNames } from '../core/bsp';
import { get, type KV } from '../core/kv';
import { anglesToMat, applyPoint, applyVec, cross, dot, len, type Mat, mul, sub, type Vec3 } from '../core/math';
import { type DispSurface, dispSurfaces } from './disp';
import type { Picture } from './beam';
import { EMIT, type Light, type RadFile, readLights, throughTexture } from './lights';
import type { Bake } from './props';
import { bumpNormals, type FaceFrame, faceFrames, faceSamples, luxelPos, normalAt, shiftFrame, smoothNormals, SURF, unlit } from './luxels';
import { type Mask, veilFaces, VeilMaker, type Veils } from './veil';

export const KIND = { brush: 0, sky: 1, disp: 2, prop: 3 } as const;
/** Everything that can stop light: nine numbers a triangle, what it is, and which brush, face or prop it came from. */
export interface Occluders { pos: Float32Array; kind: Uint8Array; owner: Int32Array; /** Colour of a prop's triangle, eight bits each. */ tint: Uint32Array; count: number }
/** One face's block of luxels in the big arrays: `w * h` of them from `first`, left to right and then down. */
export interface LitFace { face: number; first: number; w: number; h: number; bump: boolean; disp: number; reflectivity: Vec3; tex: string }
/** A face with a glowing texture, often itself unlit. `emit` is per square unit: times a patch's area it is the strength of a point light there. */
export interface GlowFace { face: number; emit: Vec3; area: number; mid: Vec3 }
export interface LightScene {
  frames: (FaceFrame | null)[]; disps: DispSurface[]; occluders: Occluders;
  glow: GlowFace[]; faces: LitFace[]; luxels: number; pos: Float32Array; normal: Float32Array;
  /** Nine numbers a luxel, zero on faces without a bump map. */
  bump: Float32Array;
  /** Community Edition's vrad bends the cosine of the light's angle and averages luxels over a box. Portal 2's does neither. */
  strata: boolean;
  lights: Light[]; props: StaticProp[]; warnings: string[]; veils: Veils; /** What lamps throw, for `ref.ts`. */ picture?: (name: string) => Picture | null;
}
/** The part of a model that stops light, and the vertices that can hold baked light. */
export interface Shape { meshes: { pos: Float32Array; index: Uint32Array; /** How much light it gives back, for each skin. */ tint?: Vec3[]; /** Where vertices lie in the texture, and for each skin the see-through material there, if it is one. */ uv?: Float32Array; veil?: (string | null)[] }[]; bake?: Bake | null }
export interface SceneOptions { hdr?: boolean; model?: (name: string) => Shape | null; rad?: RadFile; /** Cuts props' triangles until none has a longer side, so that light on them can vary. */ fine?: number; /** What a see-through material lets through. Given, such surfaces hold back light by their texture. */ mask?: (material: string) => Mask | null; /** The same, for only the models that a .rad file names. */ leaf?: (material: string) => Mask | null }

const OPAQUE = 1 | 0x80 | 0x4000; // solid, opaque, moveable

/** Corners of a brush side: a big square on its plane, cut by every other side. */
function winding(n: Vec3, d: number, cut: { n: Vec3; d: number }[]): Vec3[] {
  const a = Math.abs(n[2]) > Math.max(Math.abs(n[0]), Math.abs(n[1])) ? [1, 0, 0] as Vec3 : [0, 0, 1] as Vec3, k = dot(a, n), u0 = sub(a, mul(n, k)), u = mul(u0, 1 / len(u0)), v = cross(u, n), R = 262144;
  let p: Vec3[] = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => [n[0] * d + (v[0] * x + u[0] * y) * R, n[1] * d + (v[1] * x + u[1] * y) * R, n[2] * d + (v[2] * x + u[2] * y) * R]);
  for (const c of cut) {
    const o: Vec3[] = [], s = p.map((q) => dot(q, c.n) - c.d);
    for (let i = 0; i < p.length; i++) {
      const j = (i + 1) % p.length;
      if (s[i] <= 1e-3) o.push(p[i]);
      if ((s[i] < -1e-3 && s[j] > 1e-3) || (s[i] > 1e-3 && s[j] < -1e-3)) { const t = s[i] / (s[i] - s[j]); o.push([p[i][0] + (p[j][0] - p[i][0]) * t, p[i][1] + (p[j][1] - p[i][1]) * t, p[i][2] + (p[j][2] - p[i][2]) * t]); }
    }
    p = o;
    if (p.length < 3) return [];
  }
  return p;
}
/** Brushes a model owns, found through its part of the tree as vrad does. */
function brushesOf(b: Bsp, head: number): Set<number> {
  const N = nodes(b), L = leafs(b), LB = leafBrushes(b), out = new Set<number>(), stack = [head];
  while (stack.length) {
    const n = stack.pop()!;
    if (n >= 0) stack.push(...N[n].children);
    else { const l = L[-n - 1]; for (let i = 0; i < l.numbrushes; i++) out.add(LB[l.firstbrush + i]); }
  }
  return out;
}
/** Models that move but are marked as standing still for light, with `vrad_model_cast_shadows`. They cast shadows as a static prop would, and take no baked light. */
export function casters(ents: KV[][], first = 0): StaticProp[] {
  const v = (e: KV[], k: string) => (get(e, k) ?? '0 0 0').trim().split(/\s+/).map((x) => Number(x) || 0) as Vec3;
  return ents.filter((e) => yes(e, 'vrad_model_cast_shadows') && /\.mdl$/i.test(get(e, 'model') ?? '')).map((e, i) => { const k = Number(get(e, 'modelscale') ?? 1) || 1; return { index: first + i, model: get(e, 'model')!.toLowerCase().replace(/\\/g, '/'), origin: v(e, 'origin'), angles: v(e, 'angles'), solid: 0, flags: 0, skin: parseInt(get(e, 'skin') ?? '') || 0, lightingOrigin: v(e, 'origin'), flagsEx: 0, scale: [k, k, k], leafs: [] }; });
}
const yes = (e: KV[], k: string) => (parseInt(get(e, k) ?? '') || 0) !== 0;

/** The same map's lights for the other range. Only their colours differ, so the shapes are shared. */
export function otherRange(b: Bsp, s: LightScene, o: SceneOptions): LightScene {
  const L = readLights(entities(b), o.hdr !== false);
  // Keeps what is worked out on demand that way.
  return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(s), ...Object.getOwnPropertyDescriptors({ lights: L.lights, glow: glowing(b, s.frames, o), warnings: [...new Set([...s.warnings, ...L.warnings])] }) }) as LightScene;
}
function glowing(b: Bsp, frames: (FaceFrame | null)[], o: SceneOptions): GlowFace[] {
  const T = texinfos(b), TD = texdatas(b), glow: GlowFace[] = [];
  frames.forEach((fr, i) => {
    const e = fr && o.rad?.lights.get(fr.tex.toLowerCase()); if (!e) return;
    const ti = T[fr.face.texinfo], td = TD[ti.texdata], p = fr.poly; if (!td.width || !td.height) return;
    let area = 0;
    for (let k = 2; k < p.length; k++) area += len(cross(sub(p[k - 1], p[0]), sub(p[k], p[0]))) / 2;
    const c = o.hdr === false ? e.ldr : e.hdr, mid = [0, 1, 2].map((a) => (Math.min(...p.map((q) => q[a])) + Math.max(...p.map((q) => q[a]))) / 2) as Vec3;
    if (Math.max(...c) > 0) glow.push({ face: i, area, mid, emit: mul(c, 10000 * len(ti.tex.slice(0, 3) as Vec3) * len(ti.tex.slice(4, 7) as Vec3) / (td.width * td.height)) });
  });
  return glow;
}

export function readScene(b: Bsp, o: SceneOptions = {}): LightScene {
  const warnings: string[] = [], T = texinfos(b), frames = faceFrames(b, texNames(b)), ents = entities(b), M = models(b), P = planes(b);
  // Brush entities are stored around their own origin. Their light is worked out where they stand, unturned.
  for (const e of ents) {
    const m = M[+(/^\*(\d+)$/.exec(get(e, 'model') ?? '')?.[1] ?? 0)], at = (get(e, 'origin') ?? '').trim().split(/\s+/).map(Number) as Vec3;
    if (m === M[0] || !m || at.length !== 3 || !at.every(Number.isFinite) || !len(at)) continue;
    for (let i = m.firstface; i < m.firstface + m.numfaces; i++) if (frames[i]) shiftFrame(frames[i]!, at);
  }
  smoothNormals(frames);
  const D = dispInfos(b), disps = dispSurfaces(b, D, frames);

  let tris = new Float32Array(9 << 12), facts = new Uint32Array(3 << 12), count = 0;
  /** Makes room for one more triangle and says what it is. */
  const next = (k: number, w: number, t: number) => {
    if (count * 9 === tris.length) { const a = new Float32Array(count * 18), f = new Uint32Array(count * 6); a.set(tris); f.set(facts); tris = a; facts = f; }
    facts[count * 3] = k; facts[count * 3 + 1] = w; facts[count * 3 + 2] = t; return count++ * 9;
  };
  const tri = (a: Vec3, c: Vec3, d: Vec3, k: number, w: number, t = 0) => { const o = next(k, w, t); for (let i = 0; i < 3; i++) { tris[o + i] = a[i]; tris[o + 3 + i] = c[i]; tris[o + 6 + i] = d[i]; } };
  const cut = (a: Vec3, c: Vec3, d: Vec3, w: number, t: number, deep = 0) => {
    const x = len(sub(a, c)), y = len(sub(c, d)), z = len(sub(d, a));
    if (deep > 11 || Math.max(x, y, z) <= o.fine!) { tri(a, c, d, KIND.prop, w, t); return; }
    const [p, q, r] = x >= y && x >= z ? [a, c, d] : y >= z ? [c, d, a] : [d, a, c], m = mul([p[0] + q[0], p[1] + q[1], p[2] + q[2]], 0.5);
    cut(p, m, r, w, t, deep + 1); cut(m, q, r, w, t, deep + 1);
  };
  const B = brushes(b), S = brushSides(b), names = texNames(b), clear = new Map<string, boolean>(), seeThrough = (n: string) => { let r = clear.get(n); if (r === undefined) clear.set(n, r = !!o.mask?.(n)); return r; };
  // vbsp takes some glass for solid, such as Portal 2's own refracting kind. Where every side that shows is see-through, its faces hold back light instead.
  const glass = (side: { texinfo: number; bevel: unknown }[]) => { const seen = side.filter((s) => !s.bevel && T[s.texinfo] && !(T[s.texinfo].flags & SURF.NODRAW)); return seen.length > 0 && seen.every((s) => seeThrough(names[T[s.texinfo].texdata] ?? '')); };
  const addBrush = (i: number, at?: Mat) => {
    const br = B[i];
    if (!(br.contents & OPAQUE)) return;
    const side = Array.from({ length: br.numsides }, (_, k) => S[br.firstside + k]);
    if (o.mask && glass(side)) return;
    const pl = side.map((s) => ({ n: P[s.planenum].normal, d: P[s.planenum].dist }));
    side.forEach((s, k) => {
      if (s.bevel || s.dispinfo > 0 && b.version !== 25 || (T[s.texinfo]?.flags ?? 0) & SURF.SKY) return;
      let w = winding(pl[k].n, pl[k].d, pl.filter((_, q) => q !== k && !side[q].bevel));
      if (at) w = w.map((p) => applyPoint(at, p));
      for (let j = 2; j < w.length; j++) tri(w[0], w[j - 1], w[j], KIND.brush, i);
    });
  };
  if (M.length) for (const i of brushesOf(b, M[0].headnode)) addBrush(i);
  for (const e of ents) {
    const m = /^\*(\d+)$/.exec(get(e, 'model') ?? '');
    if (!m || !yes(e, 'vrad_brush_cast_shadows') || !M[+m[1]]) continue;
    const r = anglesToMat((get(e, 'angles') ?? '0 0 0').split(/\s+/).map(Number) as Vec3), p = (get(e, 'origin') ?? '0 0 0').split(/\s+/).map(Number);
    r[3] = p[0]; r[7] = p[1]; r[11] = p[2];
    for (const i of brushesOf(b, M[+m[1]].headnode)) addBrush(i, r);
  }
  const all = faces(b, b.lumps[LUMP.FACES].data.length ? LUMP.FACES : LUMP.FACES_HDR);
  if (M.length) for (let i = 0; i < M[0].numfaces; i++) {
    const f = frames[M[0].firstface + i];
    if (f && T[f.face.texinfo].flags & SURF.SKY) for (let j = 2; j < f.poly.length; j++) tri(f.poly[0], f.poly[j - 1], f.poly[j], KIND.sky, f.index);
  }
  // Like brushes, ground made of glass, grates or water lets light through.
  for (const d of disps) if (D[d.index].contents & OPAQUE) for (let i = 0; i < d.tris.length; i += 3) tri(d.pts[d.tris[i]], d.pts[d.tris[i + 1]], d.pts[d.tris[i + 2]], KIND.disp, d.face);

  const props = staticProps(b), missing = new Set<string>(), veils = new VeilMaker();
  if (o.mask) veilFaces(b, frames, o.mask, veils);
  const still = casters(ents, props.reduce((n, p) => Math.max(n, p.index + 1), 0));
  if (o.model) for (const p of [...props, ...still]) {
    if (p.flags & PROP.noShadow) continue;
    const m = o.model(p.model);
    if (!m) { missing.add(p.model); continue; }
    const at = propMatrix(p), through = o.mask ?? (o.leaf && throughTexture(o.rad, p.model) ? o.leaf : null);
    for (const g of m.meshes) {
      const c = g.tint?.[p.skin] ?? g.tint?.[0] ?? [0.3, 0.3, 0.3], t = c.reduce((a, v, i) => a | Math.round(Math.min(1, Math.max(0, v)) * 255) << i * 8, 0);
      const see = through && g.uv ? g.veil?.[p.skin] ?? (p.skin ? g.veil?.[0] : null) : null, m = see ? through!(see) : null;
      if (!m && !o.fine) {
        // Most triangles of a map are props', so these go straight in.
        const { pos, index } = g, v = new Float64Array(pos.length);
        for (let i = 0; i < pos.length; i += 3) { const x = pos[i], y = pos[i + 1], z = pos[i + 2]; for (let a = 0; a < 3; a++) v[i + a] = at[a * 4] * x + at[a * 4 + 1] * y + at[a * 4 + 2] * z + at[a * 4 + 3]; }
        for (let i = 0; i + 2 < index.length; i += 3) { const k = next(KIND.prop, p.index, t); for (let c = 0; c < 3; c++) { const j = index[i + c] * 3; tris[k + c * 3] = v[j]; tris[k + c * 3 + 1] = v[j + 1]; tris[k + c * 3 + 2] = v[j + 2]; } }
        continue;
      }
      const q: Vec3[] = []; for (let i = 0; i < g.pos.length; i += 3) q.push(applyPoint(at, [g.pos[i], g.pos[i + 1], g.pos[i + 2]]));
      if (m) { for (let i = 0; i < g.index.length; i += 3) { const [x, y, z] = [g.index[i], g.index[i + 1], g.index[i + 2]], u = g.uv!; veils.add(m, [q[x], q[y], q[z]], [u[x * 2], u[x * 2 + 1], u[y * 2], u[y * 2 + 1], u[z * 2], u[z * 2 + 1]]); } continue; }
      for (let i = 0; i < g.index.length; i += 3) cut(q[g.index[i]], q[g.index[i + 1]], q[g.index[i + 2]], p.index, t);
    }
  } else if (props.length) warnings.push(`${props.length} static props cast no shadow: no models were given.`);
  if (missing.size) warnings.push(`These models are missing or damaged and cast no shadow: ${[...missing].join(', ')}`);

  // Luxels.
  const lit: LitFace[] = [], glow = glowing(b, frames, o);
  let n = 0;
  all.forEach((f, i) => {
    const fr = frames[i];
    if (!fr) return;
    if (unlit(T[f.texinfo])) return;
    lit.push({ face: i, first: n, w: fr.w, h: fr.h, bump: fr.bump, disp: f.dispinfo, reflectivity: fr.reflectivity, tex: fr.tex });
    n += fr.w * fr.h;
  });
  const byFace = new Map(disps.map((d) => [d.face, d])); let laid: Pick<LightScene, 'pos' | 'normal' | 'bump'> | null = null;
  // Only the tracer that checks this one asks for these.
  const lay = () => { if (laid) return laid; const pos = new Float32Array(n * 3), normal = new Float32Array(n * 3), bump = new Float32Array(n * 9); for (const l of lit) {
    const f = frames[l.face]!, d = byFace.get(l.face);
    for (let t = 0, k = l.first; t < l.h; t++) for (let s = 0; s < l.w; s++, k++) {
      const p = d ? d.at(s / Math.max(1, l.w - 1), t / Math.max(1, l.h - 1)) : { pos: luxelPos(f, s, t), normal: null }, q = p.normal ?? normalAt(f, p.pos);
      pos.set(p.pos, k * 3); normal.set(q, k * 3);
      if (l.bump) bumpNormals(f, q).forEach((v, i) => bump.set(v, k * 9 + i * 3));
    }
  } return laid = { pos, normal, bump }; };
  const L = readLights(ents, o.hdr !== false), what = new Uint8Array(count), whose = new Int32Array(count), shade = new Uint32Array(count);
  for (let i = 0; i < count; i++) { what[i] = facts[i * 3]; whose[i] = facts[i * 3 + 1]; shade[i] = facts[i * 3 + 2]; }
  return { frames, disps, occluders: { pos: tris.slice(0, count * 9), kind: what, owner: whose, tint: shade, count }, glow, faces: lit, luxels: n, get pos() { return lay().pos; }, get normal() { return lay().normal; }, get bump() { return lay().bump; }, strata: b.version === 25, lights: L.lights, props, warnings: [...L.warnings, ...warnings], veils: veils.done() };
}
/** Glowing faces as lights, one in the middle of each. With bounces on, vrad cuts them into patches first and puts one in each patch. */
export const glowLights = (s: LightScene): Light[] => s.glow.map((g) => ({ type: EMIT.surface, style: 0, origin: g.mid, color: mul(g.emit, g.area), dir: s.frames[g.face]!.normal, stopdot: 0, stopdot2: 0, exponent: 0, constant: 0, linear: 0, quadratic: 0, radius: 0, fadeStart: 0, fadeEnd: 0, cap: 0, spread: 0, entity: -1, direct: true, indirect: true }));
export function propMatrix(p: StaticProp): Mat {
  const m = anglesToMat(p.angles);
  for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) m[r * 4 + c] *= p.scale[c]; m[r * 4 + 3] = p.origin[r]; }
  return m;
}
/** Texel samples of a face, placed in the world. Displacements have none: they are lit at their luxels. */
export const samplesOf = (f: FaceFrame) => faceSamples(f).map((s) => { const p = luxelPos(f, s.s, s.t); return { ...s, pos: p, normal: normalAt(f, p) }; });
export { applyVec };
