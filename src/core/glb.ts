import { type Joint } from './unmdl';
import { type M34, mul34 } from './mdl';

// Writes the 3D format that Blender and most other programs read. It counts in metres and has y up.

export interface GlbMesh { name: string; material: number; pos: Float32Array; nor: Float32Array; uv: Float32Array; index: Uint32Array; /** The three bones that carry each corner. */ bone?: Uint8Array; weight?: Float32Array }
export interface GlbLook { name: string; png: Uint8Array | null; relief?: Uint8Array | null; clear?: 'cut' | 'glass' | null }
export interface GlbClip { name: string; fps: number; frames: { pos: number[][]; rot: number[][] }[] }
export const METRE = 0.0254;
const UP: M34 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0];
export const quatOf = (m: M34): [number, number, number, number] => {
  const t = m[0] + m[5] + m[10]; let q: [number, number, number, number];
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(m[9] - m[6]) / s, (m[2] - m[8]) / s, (m[4] - m[1]) / s, s / 4]; } else if (m[0] > m[5] && m[0] > m[10]) { const s = Math.sqrt(1 + m[0] - m[5] - m[10]) * 2; q = [s / 4, (m[1] + m[4]) / s, (m[2] + m[8]) / s, (m[9] - m[6]) / s]; } else if (m[5] > m[10]) { const s = Math.sqrt(1 + m[5] - m[0] - m[10]) * 2; q = [(m[1] + m[4]) / s, s / 4, (m[6] + m[9]) / s, (m[2] - m[8]) / s]; } else { const s = Math.sqrt(1 + m[10] - m[0] - m[5]) * 2; q = [(m[2] + m[8]) / s, (m[6] + m[9]) / s, s / 4, (m[4] - m[1]) / s]; }
  const l = Math.hypot(...q) || 1; return q.map((x) => x / l) as typeof q;
};
const times = (a: number[], b: number[]) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const LIE = quatOf(UP), stand = (v: ArrayLike<number>, i = 0, k = 1) => [v[i] * k, v[i + 2] * k, -v[i + 1] * k];

/** Takes the pictures out of a file, so that whatever reads the shape does not have to. Materials without a name get one. */
export function splitGLB(b: Uint8Array): { glb: Uint8Array; looks: { name: string; picture: Uint8Array | null; type: string; clear: boolean }[] } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); if (b.length < 20 || v.getUint32(0, true) !== 0x46546c67) throw new Error('This is not a glb file.');
  const jl = v.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jl))), rest = b.subarray(20 + jl), bin = rest.subarray(8), used = new Set<string>();
  const looks = (j.materials ?? []).map((m: any, i: number) => {
    let name = m.name || `material_${i + 1}`; while (used.has(name)) name += '_'; used.add(name); const t = j.textures?.[(m.pbrMetallicRoughness?.baseColorTexture ?? m.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture)?.index], img = j.images?.[t?.source ?? t?.extensions?.EXT_texture_webp?.source], w = j.bufferViews?.[img?.bufferView];
    return { name, type: img?.mimeType ?? 'image/png', clear: !!m.alphaMode && m.alphaMode !== 'OPAQUE', picture: w ? bin.slice(w.byteOffset ?? 0, (w.byteOffset ?? 0) + w.byteLength) : null };
  });
  j.materials = looks.map((l: { name: string }) => ({ name: l.name })); delete j.textures; delete j.images; delete j.samplers; if (!j.materials.length) delete j.materials; const gone = /^(KHR_(materials|texture)|EXT_texture)/; for (const k of ['extensionsUsed', 'extensionsRequired']) if (j[k]) { j[k] = j[k].filter((x: string) => !gone.test(x)); if (!j[k].length) delete j[k]; }
  const text = new TextEncoder().encode(JSON.stringify(j)), n = Math.ceil(text.length / 4) * 4, out = new Uint8Array(20 + n + rest.length), o = new DataView(out.buffer); o.setUint32(0, 0x46546c67, true); o.setUint32(4, 2, true); o.setUint32(8, out.length, true); o.setUint32(12, n, true); o.setUint32(16, 0x4e4f534a, true); out.fill(32, 20, 20 + n); out.set(text, 20); out.set(rest, 20 + n); return { glb: out, looks };
}
export function writeGLB(name: string, meshes: GlbMesh[], looks: GlbLook[], joints: Joint[] | null = null, clips: GlbClip[] = []): Uint8Array {
  const parts: Uint8Array[] = [], views: object[] = [], access: object[] = [], images: object[] = [], textures: object[] = []; let size = 0;
  const put = (b: Uint8Array, target?: number) => { views.push({ buffer: 0, byteOffset: size, byteLength: b.length, ...(target ? { target } : {}) }); const pad = (4 - (b.length % 4)) % 4; parts.push(b, new Uint8Array(pad)); size += b.length + pad; return views.length - 1; };
  const data = (a: Float32Array | Uint32Array | Uint8Array, type: string, wide: number, o: { target?: number; ends?: boolean } = {}) => {
    const count = a.length / wide, ends = o.ends ? { min: Array.from({ length: wide }, (_, k) => { let m = Infinity; for (let i = k; i < a.length; i += wide) m = Math.min(m, a[i]); return m; }), max: Array.from({ length: wide }, (_, k) => { let m = -Infinity; for (let i = k; i < a.length; i += wide) m = Math.max(m, a[i]); return m; }) } : {};
    access.push({ bufferView: put(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o.target), componentType: a instanceof Float32Array ? 5126 : a instanceof Uint32Array ? 5125 : 5121, count, type, ...ends }); return access.length - 1;
  };
  const picture = (b: Uint8Array) => { images.push({ bufferView: put(b), mimeType: 'image/png' }); textures.push({ source: images.length - 1, sampler: 0 }); return textures.length - 1; };
  const materials = looks.map((l) => ({ name: l.name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.8, ...(l.png ? { baseColorTexture: { index: picture(l.png) } } : {}) }, ...(l.relief ? { normalTexture: { index: picture(l.relief) } } : {}), ...(l.clear ? { alphaMode: l.clear === 'cut' ? 'MASK' : 'BLEND' } : {}) }));
  const turned = (a: Float32Array, k: number) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) o.set(stand(a, i, k), i); return o; };
  const prims = meshes.map((m) => {
    const attributes: Record<string, number> = { POSITION: data(turned(m.pos, METRE), 'VEC3', 3, { target: 34962, ends: true }), NORMAL: data(turned(m.nor, 1), 'VEC3', 3, { target: 34962 }), TEXCOORD_0: data(m.uv, 'VEC2', 2, { target: 34962 }) };
    if (joints && m.bone && m.weight) { const n = m.pos.length / 3, b = new Uint8Array(n * 4), w = new Float32Array(n * 4); for (let i = 0; i < n; i++) { let sum = 0; for (let k = 0; k < 3; k++) sum += m.weight[i * 3 + k]; for (let k = 0; k < 3; k++) { const q = m.weight[i * 3 + k]; if (q > 0) { b[i * 4 + k] = m.bone[i * 3 + k]; w[i * 4 + k] = q / sum; } } } attributes.JOINTS_0 = data(b, 'VEC4', 4, { target: 34962 }); attributes.WEIGHTS_0 = data(w, 'VEC4', 4, { target: 34962 }); }
    return { name: m.name, primitives: [{ attributes, indices: data(m.index, 'SCALAR', 1, { target: 34963 }), ...(looks.length ? { material: m.material } : {}) }] };
  });
  const nodes: object[] = [], roots: number[] = [], skins: object[] = [], animations: object[] = [];
  if (joints) {
    // Bones keep their own directions. Only the ones without a parent turn with the whole model.
    joints.forEach((j, i) => { const q = quatOf(j.local), t = [j.local[3], j.local[7], j.local[11]], kids = joints.flatMap((x, k) => (x.parent === i ? [k] : [])); nodes.push({ name: j.name, translation: j.parent < 0 ? stand(t, 0, METRE) : t.map((x) => x * METRE), rotation: j.parent < 0 ? times(LIE, q) : q, ...(kids.length ? { children: kids } : {}) }); if (j.parent < 0) roots.push(i); });
    const back = new Float32Array(joints.length * 16); joints.forEach((j, i) => { const m = mul34(j.back, [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0]); for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) back[i * 16 + c * 4 + r] = c === 3 ? m[r * 4 + 3] * METRE : m[r * 4 + c]; back[i * 16 + 15] = 1; });
    skins.push({ joints: joints.map((_, i) => i), inverseBindMatrices: data(back, 'MAT4', 16) });
    for (const c of clips) {
      const time = data(new Float32Array(c.frames.map((_, i) => i / c.fps)), 'SCALAR', 1, { ends: true }), samplers: object[] = [], channels: object[] = [];
      joints.forEach((j, i) => {
        const add = (path: string, wide: number, of: (f: GlbClip['frames'][number]) => number[]) => { const o = new Float32Array(c.frames.length * wide); c.frames.forEach((f, k) => { const v = of(f); if (wide === 4 && k && v.reduce((s, x, q) => s + x * o[(k - 1) * 4 + q], 0) < 0) o.set(v.map((x) => -x), k * 4); else o.set(v, k * wide); }); samplers.push({ input: time, output: data(o, wide === 4 ? 'VEC4' : 'VEC3', wide) }); channels.push({ sampler: samplers.length - 1, target: { node: i, path } }); };
        add('translation', 3, (f) => (j.parent < 0 ? stand(f.pos[i], 0, METRE) : f.pos[i].map((x) => x * METRE))); add('rotation', 4, (f) => { const q = j.parent < 0 ? times(LIE, f.rot[i]) : f.rot[i], l = Math.hypot(...q) || 1; return q.map((x) => x / l); });
      }); animations.push({ name: c.name, samplers, channels });
    }
  }
  prims.forEach((p, i) => { nodes.push({ name: p.name, mesh: i, ...(joints ? { skin: 0 } : {}) }); roots.push(nodes.length - 1); });
  const some = <T>(k: string, l: T[]) => (l.length ? { [k]: l } : {});
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0', generator: 'Mallet' }, scene: 0, scenes: [{ name, nodes: roots }], nodes, meshes: prims, ...some('materials', materials), ...some('textures', textures), ...some('images', images), ...(textures.length ? { samplers: [{ wrapS: 10497, wrapT: 10497 }] } : {}), ...some('skins', skins), ...some('animations', animations), accessors: access, bufferViews: views, buffers: [{ byteLength: size }] }));
  const jl = Math.ceil(json.length / 4) * 4, out = new Uint8Array(12 + 8 + jl + 8 + size), v = new DataView(out.buffer); v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true); v.setUint32(12, jl, true); v.setUint32(16, 0x4e4f534a, true); out.fill(32, 20, 20 + jl); out.set(json, 20);
  let o = 20 + jl; v.setUint32(o, size, true); v.setUint32(o + 4, 0x4e4942, true); o += 8; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
