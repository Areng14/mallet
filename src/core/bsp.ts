import { type KV, parseKV } from './kv';
import type { Vec3 } from './math';

/** Compiled maps: BSP 21 (Portal 2) and 25 (Portal 2: Community Edition). A lump nobody asks for is kept byte for byte. */
export const LUMP = {
  ENTITIES: 0, PLANES: 1, TEXDATA: 2, VERTEXES: 3, VISIBILITY: 4, NODES: 5, TEXINFO: 6, FACES: 7, LIGHTING: 8, OCCLUSION: 9, LEAFS: 10, FACEIDS: 11, EDGES: 12, SURFEDGES: 13, MODELS: 14, WORLDLIGHTS: 15,
  LEAFFACES: 16, LEAFBRUSHES: 17, BRUSHES: 18, BRUSHSIDES: 19, AREAS: 20, AREAPORTALS: 21, FACEBRUSHES: 22, FACEBRUSHLIST: 23, DISPINFO: 26, ORIGINALFACES: 27, PHYSDISP: 28, PHYSCOLLIDE: 29, VERTNORMALS: 30, VERTNORMALINDICES: 31,
  DISP_ALPHAS: 32, DISP_VERTS: 33, DISP_SAMPLES: 34, GAME: 35, LEAFWATERDATA: 36, PRIMITIVES: 37, PRIMVERTS: 38, PRIMINDICES: 39, PAKFILE: 40, CLIPPORTALVERTS: 41, CUBEMAPS: 42, TEXDATA_STRING_DATA: 43, TEXDATA_STRING_TABLE: 44, OVERLAYS: 45, OVERLAY_FADES: 60,
  LEAFMINDISTTOWATER: 46, FACE_MACRO: 47, DISP_TRIS: 48, LEAF_AMBIENT_INDEX_HDR: 51, LEAF_AMBIENT_INDEX: 52, LIGHTING_HDR: 53, WORLDLIGHTS_HDR: 54, LEAF_AMBIENT_LIGHTING_HDR: 55, LEAF_AMBIENT_LIGHTING: 56, FACES_HDR: 58, MAP_FLAGS: 59,
} as const;
/** `at` is the offset in the file it was read from; `pad` is what sat between it and the lump before. */
export interface Lump { data: Uint8Array; version: number; fourCC: number; at: number; pad: Uint8Array }
export interface Bsp { version: number; revision: number; lumps: Lump[]; tail: Uint8Array }

const HEAD = 1036, NONE = new Uint8Array(0);
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function readBSP(file: Uint8Array): Bsp {
  // A Node Buffer's `slice` shares memory instead of copying, so drop to a plain array.
  const b = new Uint8Array(file.buffer, file.byteOffset, file.byteLength), v = view(b);
  if (b.length < HEAD || v.getUint32(0, true) !== 0x50534256) throw new Error('Not a compiled map');
  const version = v.getInt32(4, true);
  if (version !== 20 && version !== 21 && version !== 25) throw new Error(`BSP version ${version} is not supported`);
  const lumps = Array.from({ length: 64 }, (_, i): Lump => {
    const o = 8 + i * 16, at = v.getUint32(o, true), n = v.getUint32(o + 4, true), fourCC = v.getUint32(o + 12, true);
    if (n && fourCC) throw new Error(`Lump ${i} is compressed, which is not supported`);
    if (n && (at < HEAD || at + n > b.length)) throw new Error(`Lump ${i} lies outside the file`);
    return { data: n ? b.subarray(at, at + n) : NONE, version: v.getInt32(o + 8, true), fourCC, at, pad: NONE };
  });
  let end = HEAD;
  for (const l of order(lumps)) {
    if (l.at < end) throw new Error('Lumps overlap');
    l.pad = b.subarray(end, l.at); end = l.at + l.data.length;
  }
  return { version, revision: v.getInt32(1032, true), lumps, tail: b.subarray(end) };
}
const order = (l: Lump[]) => l.filter((x) => x.data.length).sort((a, b) => (a.at || Infinity) - (b.at || Infinity) || 0);

/** Lumps keep their order; new ones go last. Nothing changed means the same bytes come out. */
export function writeBSP(b: Bsp): Uint8Array {
  const at = new Map<Lump, number>(), list = order(b.lumps);
  let p = HEAD;
  for (const l of list) { p += p + l.pad.length === l.at ? l.pad.length : -p & 3; at.set(l, p); p += l.data.length; }
  const out = new Uint8Array(p + b.tail.length), v = view(out);
  v.setUint32(0, 0x50534256, true); v.setInt32(4, b.version, true); v.setInt32(1032, b.revision, true);
  b.lumps.forEach((l, i) => {
    const o = 8 + i * 16, to = at.get(l) ?? l.at;
    v.setUint32(o, to, true); v.setUint32(o + 4, l.data.length, true); v.setInt32(o + 8, l.version, true); v.setUint32(o + 12, l.fourCC, true);
    if (!l.data.length) return;
    if (to === l.at) out.set(l.pad, to - l.pad.length);
    out.set(l.data, to);
    // The game lump stores offsets from the start of the file.
    if (i === LUMP.GAME && to !== l.at) for (let k = 0, n = v.getInt32(to, true); k < n; k++) { const q = to + 12 + k * 16; if (v.getInt32(q, true)) v.setInt32(q, v.getInt32(q, true) + to - l.at, true); }
  });
  out.set(b.tail, p);
  return out;
}
/** A copy with some lumps replaced. The game lump goes through `withGame`. */
export function withLumps(b: Bsp, set: Record<number, { data: Uint8Array; version?: number }>): Bsp {
  return { ...b, lumps: b.lumps.map((l, i) => set[i] ? { ...l, data: set[i].data, version: set[i].version ?? l.version } : l) };
}

export interface GameLump { id: string; flags: number; version: number; data: Uint8Array }
export function readGame(b: Bsp): GameLump[] {
  const l = b.lumps[LUMP.GAME], d = l.data;
  if (!d.length) return [];
  const v = view(d);
  return Array.from({ length: v.getInt32(0, true) }, (_, i) => {
    const o = 4 + i * 16, at = v.getInt32(o + 8, true) - l.at, n = v.getInt32(o + 12, true), flags = v.getUint16(o + 4, true);
    if (flags & 1) throw new Error('Compressed game lumps are not supported');
    if (n && (at < 0 || at + n > d.length)) throw new Error('A game lump lies outside its lump');
    return { id: String.fromCharCode(d[o + 3], d[o + 2], d[o + 1], d[o]), flags, version: v.getUint16(o + 6, true), data: n ? d.subarray(at, at + n) : NONE };
  });
}
export function withGame(b: Bsp, g: GameLump[]): Bsp {
  const l = b.lumps[LUMP.GAME], head = 4 + g.length * 16;
  let p = head;
  const at = g.map((x) => { p += -p & 3; const o = p; p += x.data.length; return o; });
  const d = new Uint8Array(p), v = view(d);
  v.setInt32(0, g.length, true);
  g.forEach((x, i) => { const o = 4 + i * 16; for (let k = 0; k < 4; k++) d[o + k] = x.id.charCodeAt(3 - k); v.setUint16(o + 4, x.flags, true); v.setUint16(o + 6, x.version, true); v.setInt32(o + 8, l.at + at[i], true); v.setInt32(o + 12, x.data.length, true); d.set(x.data, at[i]); });
  return withLumps(b, { [LUMP.GAME]: { data: d } });
}

// Record layouts: `name:type` or `name:type*count`; `_` is padding.
type Field = [string, string, number, number];
interface Layout { size: number; fields: Field[] }
const SIZE: Record<string, number> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4 };
const layout = (s: string): Layout => {
  let size = 0;
  const fields = s.split(' ').map((f): Field => { const [, n, t, c] = /^(\w+):(\w+?)(?:\*(\d+))?$/.exec(f)!, r: Field = [n, t, Number(c ?? 0), size]; size += SIZE[t] * (r[2] || 1); return r; });
  return { size, fields: fields.filter((f) => f[0] !== '_') };
};
const get = (v: DataView, t: string, o: number) => t === 'f32' ? v.getFloat32(o, true) : t === 'i32' ? v.getInt32(o, true) : t === 'u32' ? v.getUint32(o, true) : t === 'u16' ? v.getUint16(o, true) : t === 'i16' ? v.getInt16(o, true) : t === 'u8' ? v.getUint8(o) : v.getInt8(o);
const put = (v: DataView, t: string, o: number, x: number) => { if (t === 'f32') v.setFloat32(o, x, true); else if (t === 'i32') v.setInt32(o, x, true); else if (t === 'u32') v.setUint32(o, x, true); else if (t === 'u16') v.setUint16(o, x, true); else if (t === 'i16') v.setInt16(o, x, true); else if (t === 'u8') v.setUint8(o, x); else v.setInt8(o, x); };
function unpack<T>(d: Uint8Array, l: Layout, what: string): T[] {
  if (d.length % l.size) throw new Error(`The ${what} lump does not hold whole records`);
  const v = view(d);
  return Array.from({ length: d.length / l.size }, (_, i) => {
    const r: Record<string, number | number[]> = {};
    for (const [n, t, c, o] of l.fields) { const p = i * l.size + o; if (c) { const a = r[n] = new Array<number>(c); for (let k = 0; k < c; k++) a[k] = get(v, t, p + k * SIZE[t]); } else r[n] = get(v, t, p); }
    return r as T;
  });
}
/** `base` supplies the padding bytes, so records that did not change come out the same. */
function pack<T>(items: T[], l: Layout, base?: Uint8Array): Uint8Array {
  const d = new Uint8Array(items.length * l.size), v = view(d);
  if (base) d.set(base.subarray(0, d.length));
  items.forEach((x, i) => { for (const [n, t, c, o] of l.fields) { const p = i * l.size + o, y = (x as Record<string, number | number[]>)[n]; if (c) for (let k = 0; k < c; k++) put(v, t, p + k * SIZE[t], (y as number[])[k]); else put(v, t, p, y as number); } });
  return d;
}

export interface Plane { normal: Vec3; dist: number; type: number }
export interface Face { planenum: number; side: number; onNode: number; firstedge: number; numedges: number; texinfo: number; dispinfo: number; fog: number; styles: number[]; lightofs: number; area: number; mins: [number, number]; size: [number, number]; orig: number; prims: number; firstPrim: number; smoothing: number }
export interface TexInfo { tex: number[]; light: number[]; flags: number; texdata: number }
export interface TexData { reflectivity: Vec3; name: number; width: number; height: number; viewWidth: number; viewHeight: number }
export interface Node { planenum: number; children: [number, number]; mins: Vec3; maxs: Vec3; firstface: number; numfaces: number; area: number }
export interface Leaf { contents: number; cluster: number; areaFlags: number; mins: Vec3; maxs: Vec3; firstface: number; numfaces: number; firstbrush: number; numbrushes: number; water: number }
export interface Model { mins: Vec3; maxs: Vec3; origin: Vec3; headnode: number; firstface: number; numfaces: number }
export interface Brush { firstside: number; numsides: number; contents: number }
export interface BrushSide { planenum: number; texinfo: number; dispinfo: number; bevel: number; thin: number }
export interface DispInfo { start: Vec3; firstVert: number; firstTri: number; power: number; minTess: number; smoothing: number; contents: number; face: number; alphaStart: number; sampleStart: number }
export interface DispVert { vec: Vec3; dist: number; alpha: number }
export interface Primitive { type: number; firstIndex: number; numIndices: number; firstVert: number; numVerts: number }
export interface WorldLight { origin: Vec3; intensity: Vec3; normal: Vec3; shadowOffset: Vec3; cluster: number; type: number; mode: number; style: number; stopdot: number; stopdot2: number; exponent: number; radius: number; constant: number; linear: number; quadratic: number; flags: number; texinfo: number; owner: number }
export interface AmbientIndex { count: number; first: number }
/** Six RGBE colours (+x -x +y -y +z -z), then a place in the leaf's box in 255ths. */
export interface AmbientSample { cube: number[]; pos: Vec3 }

const PLANE = layout('normal:f32*3 dist:f32 type:i32'), TEXINFO = layout('tex:f32*8 light:f32*8 flags:i32 texdata:i32'), TEXDATA = layout('reflectivity:f32*3 name:i32 width:i32 height:i32 viewWidth:i32 viewHeight:i32');
const MODEL = layout('mins:f32*3 maxs:f32*3 origin:f32*3 headnode:i32 firstface:i32 numfaces:i32'), BRUSH = layout('firstside:i32 numsides:i32 contents:i32'), DISPVERT = layout('vec:f32*3 dist:f32 alpha:f32'), AMBIENT = layout('cube:u8*24 pos:u8*3 _:u8');
const LIGHTTAIL = 'style:i32 stopdot:f32 stopdot2:f32 exponent:f32 radius:f32 constant:f32 linear:f32 quadratic:f32 flags:i32 texinfo:i32 owner:i32', LIGHTHEAD = 'origin:f32*3 intensity:f32*3 normal:f32*3 shadowOffset:f32*3 cluster:i32 ';
/** Layouts by lump and lump version, for each BSP version. A missing entry means the file is refused. */
const BY: Record<string, Record<number, Record<number, Layout>>> = {
  face: {
    21: { 1: layout('planenum:u16 side:u8 onNode:u8 firstedge:i32 numedges:i16 texinfo:i16 dispinfo:i16 fog:i16 styles:u8*4 lightofs:i32 area:f32 mins:i32*2 size:i32*2 orig:i32 prims:u16 firstPrim:u16 smoothing:u32') },
    25: { 2: layout('planenum:u32 side:u8 onNode:u8 _:u16 firstedge:i32 numedges:i32 texinfo:i32 dispinfo:i32 fog:i32 styles:u8*4 lightofs:i32 area:f32 mins:i32*2 size:i32*2 orig:i32 prims:u32 firstPrim:u32 smoothing:u32') },
  },
  node: {
    21: { 0: layout('planenum:i32 children:i32*2 mins:i16*3 maxs:i16*3 firstface:u16 numfaces:u16 area:i16 _:u16') },
    25: { 1: layout('planenum:i32 children:i32*2 mins:f32*3 maxs:f32*3 firstface:u32 numfaces:u32 area:i16 _:u16') },
  },
  leaf: {
    21: { 1: layout('contents:i32 cluster:i16 areaFlags:u16 mins:i16*3 maxs:i16*3 firstface:u16 numfaces:u16 firstbrush:u16 numbrushes:u16 water:i16 _:u16') },
    25: { 2: layout('contents:i32 cluster:i32 areaFlags:u32 mins:f32*3 maxs:f32*3 firstface:u32 numfaces:u32 firstbrush:u32 numbrushes:u32 water:i32') },
  },
  side: { 21: { 0: layout('planenum:u16 texinfo:i16 dispinfo:i16 bevel:u8 thin:u8') }, 25: { 1: layout('planenum:u32 texinfo:i32 dispinfo:i32 bevel:u8 thin:u8 _:u16') } },
  disp: {
    21: { 0: layout('start:f32*3 firstVert:i32 firstTri:i32 power:i32 minTess:i32 smoothing:f32 contents:i32 face:u16 _:u16 alphaStart:i32 sampleStart:i32 _:u8*128') },
    25: { 1: layout('start:f32*3 firstVert:i32 firstTri:i32 power:i32 minTess:i32 smoothing:f32 contents:i32 face:u32 alphaStart:i32 sampleStart:i32 _:u8*184') },
  },
  prim: { 21: { 0: layout('type:u8 _:u8 firstIndex:u16 numIndices:u16 firstVert:u16 numVerts:u16') }, 25: { 1: layout('type:u8 _:u8*3 firstIndex:u32 numIndices:u32 firstVert:u32 numVerts:u32') } },
  light: { 21: { 1: layout(LIGHTHEAD + 'type:i32 ' + LIGHTTAIL) }, 25: { 2: layout(LIGHTHEAD + 'type:u8 mode:u8 _:u16 ' + LIGHTTAIL) } },
  ambientIndex: { 21: { 0: layout('count:u16 first:u16') }, 25: { 1: layout('count:u32 first:u32') } },
};
// Half-Life 2, its episodes, Portal and Black Mesa write BSP 20. All records are those of 21 but for lights, which have no shadow offset. Black Mesa's do.
for (const [kind, by] of Object.entries(BY)) by[20] = kind === 'light' ? { 0: layout(LIGHTHEAD.replace('shadowOffset:f32*3 ', '') + 'type:i32 ' + LIGHTTAIL), ...by[21] } : by[21];
function lay(b: Bsp, kind: string, lump: number): Layout {
  const v = b.lumps[lump].version, all = BY[kind][b.version], l = all[v];
  if (l) return l;
  if (!b.lumps[lump].data.length) return Object.values(all)[0];
  throw new Error(`Lump ${lump} has version ${v}, which is not supported in BSP ${b.version}`);
}
const read = <T>(b: Bsp, lump: number, l: Layout, what: string) => unpack<T>(b.lumps[lump].data, l, what);
/** The lump version vrad writes, for BSP 20 that of every game but Black Mesa; an empty lump may carry another number. */
export const lumpVersion = (b: Bsp, kind: 'light' | 'ambientIndex' | 'face') => Number(Object.keys(BY[kind][b.version])[0]);

export const planes = (b: Bsp) => read<Plane>(b, LUMP.PLANES, PLANE, 'plane');
export const faces = (b: Bsp, lump: number = LUMP.FACES) => read<Face>(b, lump, lay(b, 'face', lump), 'face');
export const packFaces = (b: Bsp, f: Face[], base?: Uint8Array) => pack(f, BY.face[b.version][lumpVersion(b, 'face')], base);
export const texinfos = (b: Bsp) => read<TexInfo>(b, LUMP.TEXINFO, TEXINFO, 'texinfo');
export const packTexinfos = (t: TexInfo[]) => pack(t, TEXINFO);
// For building a map from nothing, as mbsp does.
export const packPlanes = (l: Plane[]) => pack(l, PLANE);
export const packTexdatas = (l: TexData[]) => pack(l, TEXDATA);
export const packModels = (l: Model[]) => pack(l, MODEL);
export const packBrushes = (l: Brush[]) => pack(l, BRUSH);
const only = (b: Bsp, kind: string) => Object.values(BY[kind][b.version])[0];
/** A node keeps its box in 16 bits, and its number of faces too. */
export const packNodes = (b: Bsp, l: Node[]) => pack(l, only(b, 'node'));
export const packLeafs = (b: Bsp, l: Leaf[]) => pack(l, only(b, 'leaf'));
export const packSides = (b: Bsp, l: BrushSide[]) => pack(l, only(b, 'side'));
export const packPrimitives = (b: Bsp, l: Primitive[]) => pack(l, only(b, 'prim'));
export const packVec = (l: Vec3[]) => new Uint8Array(Float32Array.from(l.flat()).buffer);
export const texdatas = (b: Bsp) => read<TexData>(b, LUMP.TEXDATA, TEXDATA, 'texdata');
export const nodes = (b: Bsp) => read<Node>(b, LUMP.NODES, lay(b, 'node', LUMP.NODES), 'node');
export const leafs = (b: Bsp) => read<Leaf>(b, LUMP.LEAFS, lay(b, 'leaf', LUMP.LEAFS), 'leaf');
/** `areaFlags` packs the area (9 bits, or 17 in BSP 25) under the flags: 1 sky, 2 radial, 4 2D sky. */
export const leafFlags = (b: Bsp, l: Leaf) => l.areaFlags >>> (b.version === 25 ? 17 : 9);
/** The leaf lump with other flags, one number a leaf, and nothing else touched. */
export function packLeafFlags(b: Bsp, flags: number[]): Uint8Array {
  const l = lay(b, 'leaf', LUMP.LEAFS), [, t, , o] = l.fields.find((f) => f[0] === 'areaFlags')!, d = b.lumps[LUMP.LEAFS].data.slice(), v = view(d), k = b.version === 25 ? 17 : 9;
  flags.forEach((f, i) => { const p = i * l.size + o; put(v, t, p, (get(v, t, p) & (1 << k) - 1 | f << k) >>> 0); });
  return d;
}
export const models = (b: Bsp) => read<Model>(b, LUMP.MODELS, MODEL, 'model');
export const brushes = (b: Bsp) => read<Brush>(b, LUMP.BRUSHES, BRUSH, 'brush');
export const brushSides = (b: Bsp) => read<BrushSide>(b, LUMP.BRUSHSIDES, lay(b, 'side', LUMP.BRUSHSIDES), 'brush side');
export const dispInfos = (b: Bsp) => read<DispInfo>(b, LUMP.DISPINFO, lay(b, 'disp', LUMP.DISPINFO), 'displacement');
export const dispVerts = (b: Bsp) => read<DispVert>(b, LUMP.DISP_VERTS, DISPVERT, 'displacement vertex');
export const primitives = (b: Bsp) => read<Primitive>(b, LUMP.PRIMITIVES, lay(b, 'prim', LUMP.PRIMITIVES), 'primitive');
/** Primitive count without the shadow bit, which sits at the top in BSP 20 and 21 and at the bottom in 25. */
export const primCount = (b: Bsp, f: Face) => b.version === 25 ? f.prims >>> 1 : f.prims & 0x7fff;
export const worldLights = (b: Bsp, lump: number = LUMP.WORLDLIGHTS) => read<WorldLight>(b, lump, lay(b, 'light', lump), 'world light').map((l) => ({ ...l, shadowOffset: l.shadowOffset ?? [0, 0, 0], mode: l.mode ?? 0 }));
export const packLights = (b: Bsp, l: WorldLight[]) => pack(l, BY.light[b.version][lumpVersion(b, 'light')]);
export const ambientIndex = (b: Bsp, lump: number = LUMP.LEAF_AMBIENT_INDEX) => read<AmbientIndex>(b, lump, lay(b, 'ambientIndex', lump), 'ambient index');
export const packAmbientIndex = (b: Bsp, l: AmbientIndex[]) => pack(l, BY.ambientIndex[b.version][lumpVersion(b, 'ambientIndex')]);
export function ambientSamples(b: Bsp, lump: number = LUMP.LEAF_AMBIENT_LIGHTING) {
  const l = b.lumps[lump];
  if (l.data.length && l.version !== 1) throw new Error(`Lump ${lump} has version ${l.version}, which is not supported`);
  return read<AmbientSample>(b, lump, AMBIENT, 'ambient');
}
export const packAmbient = (l: AmbientSample[]) => pack(l, AMBIENT);

const f32 = (d: Uint8Array) => new Float32Array(new Uint8Array(d).buffer, 0, d.length >> 2), i32 = (d: Uint8Array) => new Int32Array(new Uint8Array(d).buffer, 0, d.length >> 2);
/** Index lumps are 16 bits wide in BSP 20 and 21 and 32 in BSP 25. */
function indexes(b: Bsp, lump: number): Uint32Array {
  const l = b.lumps[lump], want = b.version === 25 ? 1 : 0;
  if (l.data.length && l.version !== want) throw new Error(`Lump ${lump} has version ${l.version}, which is not supported in BSP ${b.version}`);
  const d = new Uint8Array(l.data).buffer;
  return want ? new Uint32Array(d, 0, d.byteLength >> 2) : Uint32Array.from(new Uint16Array(d, 0, d.byteLength >> 1));
}
export const vertexes = (b: Bsp) => f32(b.lumps[LUMP.VERTEXES].data);
export const edges = (b: Bsp) => indexes(b, LUMP.EDGES);
export const surfedges = (b: Bsp) => i32(b.lumps[LUMP.SURFEDGES].data);
export const leafFaces = (b: Bsp) => indexes(b, LUMP.LEAFFACES);
export const leafBrushes = (b: Bsp) => indexes(b, LUMP.LEAFBRUSHES);
export const primIndices = (b: Bsp) => indexes(b, LUMP.PRIMINDICES);
export const primVerts = (b: Bsp) => f32(b.lumps[LUMP.PRIMVERTS].data);
export const vertNormals = (b: Bsp) => f32(b.lumps[LUMP.VERTNORMALS].data);
export const vertNormalIndices = (b: Bsp) => indexes(b, LUMP.VERTNORMALINDICES);
/** An index lump. Fails when a number does not fit, which BSP 25 cannot run into. */
export function packIndexes(b: Bsp, l: ArrayLike<number>): Uint8Array {
  if (b.version === 25) return new Uint8Array(Uint32Array.from(l).buffer);
  for (let i = 0; i < l.length; i++) if (l[i] > 65535) throw new Error('This map has too many entries for its format');
  return new Uint8Array(Uint16Array.from(l).buffer);
}

const text = (d: Uint8Array) => { let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return s; };
const cstr = (d: Uint8Array, o: number, max = d.length) => { let e = o; while (e < max && d[e]) e++; return text(d.subarray(o, e)); };
/** Material name of every texdata, as the map wrote it. */
export function texNames(b: Bsp): string[] {
  const t = i32(b.lumps[LUMP.TEXDATA_STRING_TABLE].data), s = b.lumps[LUMP.TEXDATA_STRING_DATA].data;
  return texdatas(b).map((d) => cstr(s, t[d.name]));
}
/** Entities in order, worldspawn first. Keys keep their order and may repeat. */
export const entities = (b: Bsp): KV[][] => parseKV(text(b.lumps[LUMP.ENTITIES].data).replace(/\0+$/, '')).map((k) => k.kids ?? []);

export interface StaticProp { index: number; model: string; origin: Vec3; angles: Vec3; solid: number; flags: number; skin: number; /** How far away it fades, and how much its size counts. */ fadeMin?: number; fadeMax?: number; fadeScale?: number; /** Red, green, blue and how solid it is. */ color?: number[]; lightingOrigin: Vec3; flagsEx: number; scale: Vec3; leafs: number[] }
export const PROP = { useLightingOrigin: 2, noDraw: 4, ignoreNormals: 8, noShadow: 16, noVertexLighting: 64, noSelfShadow: 128 };
const PROP_LAYOUT = 'origin:f32*3 angles:f32*3 model:u16 firstLeaf:u16 numLeafs:u16 solid:u8 flags:u8 skin:i32 fadeMin:f32 fadeMax:f32 lightingOrigin:f32*3 fadeScale:f32 cpuGpu:u8*4 color:u8*4 x360:i32';
// BSP 20 went through several of its own. From 10 on the flags are a number of their own, and what was their byte holds anything.
const OLDPROP = PROP_LAYOUT.slice(0, PROP_LAYOUT.indexOf(' fadeScale')), NEWPROP = OLDPROP.replace('flags:u8', '_:u8') + ' fadeScale:f32 _:u16*2 flags:u32 _:u16*2';
const PROPS: Record<number, Record<number, Layout>> = { 20: { 4: layout(OLDPROP), 5: layout(OLDPROP + ' fadeScale:f32'), 6: layout(OLDPROP + ' fadeScale:f32 _:u16*2'), 10: layout(NEWPROP), 11: layout(NEWPROP + ' _:u8*4 _:u32') }, 21: { 9: layout(PROP_LAYOUT) }, 25: { 13: layout(PROP_LAYOUT + ' flagsEx:u32 scale:f32*3') } };
/** Black Mesa's maps look like those of Half-Life 2, but its lightmaps have one more layer in front of each face's own, for a use only its engine knows. */
export const blackMesa = (b: Bsp) => b.version === 20 && readGame(b).some((x) => x.id === 'sprp' && x.version === 11);
export function staticProps(b: Bsp): StaticProp[] {
  const g = readGame(b).find((x) => x.id === 'sprp');
  if (!g || !g.data.length) return [];
  const l = PROPS[b.version][g.version];
  if (!l) throw new Error(`Static props have version ${g.version}, which is not supported in BSP ${b.version}`);
  const d = g.data, v = view(d), n = v.getInt32(0, true), wide = b.version === 25 ? 4 : 2;
  const names = Array.from({ length: n }, (_, i) => cstr(d, 4 + i * 128, 4 + i * 128 + 128).toLowerCase().replace(/\\/g, '/'));
  const list = 8 + n * 128, count = v.getInt32(list - 4, true), at = list + count * wide;
  if (at + 4 > d.length || at + 4 + v.getInt32(at, true) * l.size !== d.length) throw new Error('The static prop lump has an unknown layout');
  return unpack<any>(d.subarray(at + 4), l, 'static prop').map((p, index) => ({
    index, model: names[p.model], origin: p.origin, angles: p.angles, solid: p.solid, flags: p.flags, skin: p.skin, fadeMin: p.fadeMin, fadeMax: p.fadeMax, fadeScale: p.fadeScale ?? 1, ...(p.color ? { color: p.color } : {}), lightingOrigin: p.lightingOrigin, flagsEx: p.flagsEx ?? 0, scale: p.scale ?? [1, 1, 1],
    leafs: Array.from({ length: p.numLeafs }, (_, k) => p.firstLeaf + k < count ? (wide === 4 ? v.getInt32(list + (p.firstLeaf + k) * 4, true) : v.getUint16(list + (p.firstLeaf + k) * 2, true)) : -1),
  }));
}

/** The static props without what changes between identical builds: vbsp leaves stray memory in the lighting origin of props that have none. */
export function staticPropKey(b: Bsp, g: GameLump): Uint8Array {
  const l = PROPS[b.version][g.version], d = g.data.slice();
  if (!l || !d.length) return d;
  const v = view(d), field = (n: string) => l.fields.find((f) => f[0] === n)!, list = 8 + v.getInt32(0, true) * 128, at = list + v.getInt32(list - 4, true) * (b.version === 25 ? 4 : 2) + 4;
  const [, t, , flags] = field('flags'), [, , , origin] = field('lightingOrigin');
  for (let o = at; o + l.size <= d.length; o += l.size) if (!(get(v, t, o + flags) & 2)) d.fill(0, o + origin, o + origin + 12);
  return d;
}

// The pak file is a plain zip, normally with nothing compressed.
export interface PakFile { name: string; method: number; crc: number; size: number; data: Uint8Array }
const zipEnd = (d: Uint8Array) => { const v = view(d); for (let o = d.length - 22; o >= Math.max(0, d.length - 65557); o--) if (v.getUint32(o, true) === 0x06054b50) return o; throw new Error('The packed files cannot be read'); };
export function readPak(b: Bsp): PakFile[] {
  const d = b.lumps[LUMP.PAKFILE].data;
  if (!d.length) return [];
  const v = view(d), e = zipEnd(d), out: PakFile[] = [];
  for (let i = 0, o = v.getUint32(e + 16, true), n = v.getUint16(e + 10, true); i < n; i++) {
    if (v.getUint32(o, true) !== 0x02014b50) throw new Error('The packed file list is broken');
    const at = v.getUint32(o + 42, true), ln = v.getUint16(o + 28, true), from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    out.push({ name: text(d.subarray(o + 46, o + 46 + ln)).replace(/\\/g, '/').toLowerCase(), method: v.getUint16(o + 10, true), crc: v.getUint32(o + 16, true), size: v.getUint32(o + 24, true), data: d.subarray(from, from + v.getUint32(o + 20, true)) });
    o += 46 + ln + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}
let crcTable: Uint32Array | null = null;
export function crc32(d: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1; return i >>> 0; });
  let c = ~0;
  for (let i = 0; i < d.length; i++) c = crcTable[(c ^ d[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
/** Writes a new pak file, all stored. Files that were compressed keep their own method. */
export function packPak(files: { name: string; data: Uint8Array; method?: number; crc?: number; size?: number }[]): Uint8Array {
  if (files.length > 65535) throw new Error('Too many packed files');
  const total = files.reduce((n, f) => n + 76 + f.name.length * 2 + f.data.length, 22), out = new Uint8Array(total), v = view(out);
  let p = 0;
  const heads = files.map((f) => {
    const at = p, crc = f.crc ?? crc32(f.data), size = f.size ?? f.data.length, head = (o: number) => { v.setUint16(o, 10, true); v.setUint16(o + 4, f.method ?? 0, true); v.setUint32(o + 10, crc, true); v.setUint32(o + 14, f.data.length, true); v.setUint32(o + 18, size, true); v.setUint16(o + 22, f.name.length, true); };
    const name = (o: number) => { for (let i = 0; i < f.name.length; i++) out[o + i] = f.name.charCodeAt(i); };
    v.setUint32(p, 0x04034b50, true); head(p + 4); name(p + 30); out.set(f.data, p + 30 + f.name.length); p += 30 + f.name.length + f.data.length;
    return () => { v.setUint32(p, 0x02014b50, true); v.setUint16(p + 4, 20, true); head(p + 6); v.setUint32(p + 42, at, true); name(p + 46); p += 46 + f.name.length; };
  });
  const dir = p;
  for (const h of heads) h();
  v.setUint32(p, 0x06054b50, true); v.setUint16(p + 8, files.length, true); v.setUint16(p + 10, files.length, true); v.setUint32(p + 12, p - dir, true); v.setUint32(p + 16, dir, true);
  return out;
}
/** Adds or replaces packed files. Names are compared without case. */
export const withPak = (b: Bsp, add: { name: string; data: Uint8Array }[]): Bsp => {
  const names = new Set(add.map((f) => f.name.toLowerCase()));
  return withLumps(b, { [LUMP.PAKFILE]: { data: packPak([...readPak(b).filter((f) => !names.has(f.name)), ...add]) } });
};

/** RGBE as Source stores it: three bytes and a signed power of two. Light values run 0 to 255, not 0 to 1. */
export function toRGBE(r: number, g: number, b: number, out: Uint8Array, at: number) {
  const m = Math.max(r, g, b);
  if (!(m > 1e-36)) { out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0; return; }
  let e = Math.floor(Math.log2(m)) - 7;
  if (m / 2 ** e >= 256) e++;
  e = Math.max(-128, Math.min(127, e));
  const s = 2 ** -e;
  out[at] = Math.min(255, r * s); out[at + 1] = Math.min(255, g * s); out[at + 2] = Math.min(255, b * s); out[at + 3] = e;
}
export const fromRGBE = (d: Uint8Array, at: number): Vec3 => { const s = 2 ** ((d[at + 3] << 24) >> 24); return [d[at] * s, d[at + 1] * s, d[at + 2] * s]; };
