import { type Bsp, type Face, faces, LUMP, planes, surfedges, edges, texdatas, texinfos, vertexes, type TexInfo } from '../core/bsp';
import { add, cross, dot, len, mul, norm, sub, type Vec3 } from '../core/math';

export const SURF = { SKY2D: 2, SKY: 4, WARP: 8, TRANS: 16, NODRAW: 0x80, NOLIGHT: 0x400, BUMP: 0x800, NOSHADOWS: 0x1000 };
/** Faces vrad gives no lightmap: its TEX_SPECIAL is sky and "no light". */
export const unlit = (t: TexInfo) => !!(t.flags & (SURF.SKY | SURF.NOLIGHT));

/** One face in lightmap space. Luxel (s, t) sits at `org + s * du + t * dv`, with whole numbers at luxel centres. */
export interface FaceFrame {
  index: number; face: Face; poly: Vec3[]; verts: number[]; normal: Vec3; dist: number; center: Vec3;
  w: number; h: number; bump: boolean; org: Vec3; du: Vec3; dv: Vec3; toS: number[]; toT: number[];
  /** Texture axes, for the bump basis. */
  texS: Vec3; texT: Vec3; reflectivity: Vec3; tex: string; vnormals: Vec3[] | null; near: number[];
}

/** Geometry of every face that can hold a lightmap, by face index. Null for the rest. */
export function faceFrames(b: Bsp, names: string[], lump: number = b.lumps[LUMP.FACES].data.length ? LUMP.FACES : LUMP.FACES_HDR): (FaceFrame | null)[] {
  const F = faces(b, lump), P = planes(b), T = texinfos(b), D = texdatas(b), V = vertexes(b), E = edges(b), S = surfedges(b);
  return F.map((face, index) => {
    const ti = T[face.texinfo];
    if (!ti || face.numedges < 3) return null;
    const verts = Array.from({ length: face.numedges }, (_, i) => { const e = S[face.firstedge + i]; return e >= 0 ? E[e * 2] : E[-e * 2 + 1]; });
    const poly = verts.map((v): Vec3 => [V[v * 3], V[v * 3 + 1], V[v * 3 + 2]]);
    // Plane numbers already point at the plane that faces the right way, so `side` needs no flip.
    const { normal, dist } = P[face.planenum], sides = [ti.light.slice(0, 3) as Vec3, ti.light.slice(4, 7) as Vec3];
    let toS = [...sides[0], ti.light[3] - face.mins[0]], toT = [...sides[1], ti.light[7] - face.mins[1]];
    // A texture seen from its edge, common on sky, cannot place luxels. The lightmap is then stretched over the face: such a face must still be there to let the sky in or stop a ray.
    if (Math.abs(dot(sides[0], cross(sides[1], normal))) < 1e-6 * len(sides[0]) * len(sides[1]) + 1e-12) {
      const u = norm(cross(normal, Math.abs(normal[2]) > 0.7 ? [1, 0, 0] : [0, 0, 1]));
      [toS, toT] = [u, cross(normal, u)].map((d, i) => { const k = poly.map((p) => dot(p, d)), lo = Math.min(...k), f = Math.max(1, face.size[i]) / Math.max(1e-3, Math.max(...k) - lo); return [...mul(d, f), -lo * f]; });
    }
    // Solve a.p = s, c.p = t, n.p = dist.
    const a = toS.slice(0, 3) as Vec3, c = toT.slice(0, 3) as Vec3, bn = cross(c, normal), na = cross(normal, a), det = dot(a, bn);
    if (Math.abs(det) < 1e-12) return null;
    const du = mul(bn, 1 / det), dv = mul(na, 1 / det), dn = mul(cross(a, c), 1 / det);
    const org = add(add(mul(du, -toS[3]), mul(dv, -toT[3])), mul(dn, dist));
    const d = D[ti.texdata];
    return {
      index, face, poly, verts, normal, dist, center: mul(poly.reduce(add, [0, 0, 0] as Vec3), 1 / poly.length), w: face.size[0] + 1, h: face.size[1] + 1, bump: !!(ti.flags & SURF.BUMP), org, du, dv, toS, toT,
      texS: ti.tex.slice(0, 3) as Vec3, texT: ti.tex.slice(4, 7) as Vec3, reflectivity: d?.reflectivity ?? [0, 0, 0], tex: names[ti.texdata] ?? '', vnormals: null, near: [],
    };
  });
}

/** Moves a face to where its entity stands. */
export function shiftFrame(f: FaceFrame, by: Vec3) {
  f.poly = f.poly.map((p) => add(p, by)); f.center = add(f.center, by); f.org = add(f.org, by); f.dist += dot(f.normal, by);
  f.toS[3] -= dot(f.toS.slice(0, 3) as Vec3, by); f.toT[3] -= dot(f.toT.slice(0, 3) as Vec3, by);
}
const r32 = Math.fround, dot32 = (a: Vec3, b: Vec3) => r32(r32(r32(a[0] * b[0]) + r32(a[1] * b[1])) + r32(a[2] * b[2]));
/** Vertex normals from smoothing groups: the plain sum over faces that meet at a vertex and share a group. Those faces are neighbours. */
export function smoothNormals(fr: (FaceFrame | null)[]) {
  const at = new Map<number, FaceFrame[]>(), cos = r32(0.7071067); // A hair under 45 degrees, as in vrad: many joins are exactly that.
  for (const f of fr) if (f && f.face.dispinfo < 0) for (const v of new Set(f.verts)) { const l = at.get(v); if (l) l.push(f); else at.set(v, [f]); }
  for (const f of fr) if (f && f.face.dispinfo < 0) {
    let bent = false;
    const near = new Set<number>();
    const n = f.verts.map((v) => {
      let s: Vec3 = [0, 0, 0];
      for (const g of at.get(v)!) if (g === f || (f.face.smoothing || g.face.smoothing ? f.face.smoothing & g.face.smoothing : dot32(f.normal, g.normal) >= cos)) { s = add(s, g.normal); if (g !== f) near.add(g.index); }
      s = norm(s);
      if (dot(s, f.normal) < 0.99999) bent = true;
      return s;
    });
    f.vnormals = bent ? n : null; f.near = [...near].sort((a, c) => a - c);
  }
}
/** The bent normal at a point: a fan of triangles from the middle of the face, flat in the middle and smooth at the corners. */
export function normalAt(f: FaceFrame, p: Vec3): Vec3 {
  if (!f.vnormals) return f.normal;
  const q = sub(p, f.center);
  for (let i = 0, n = f.poly.length; i < n; i++) {
    const k = (i + 1) % n, a = sub(f.poly[i], f.center), c = sub(f.poly[k], f.center), aa = dot(a, a), cc = dot(c, c), ac = dot(a, c), d = aa * cc - ac * ac;
    if (Math.abs(d) < 1e-9) continue;
    const x = (cc * dot(a, q) - ac * dot(q, c)) / d, y = (dot(q, c) - x * ac) / cc;
    if (x >= -1e-6 && y >= -1e-6) { const m = norm(add(add(mul(f.vnormals[i], x), mul(f.vnormals[k], y)), mul(f.normal, 1 - x - y))); return m[0] || m[1] || m[2] ? m : f.normal; }
  }
  return f.normal;
}

const A = Math.sqrt(2 / 3), B = Math.sqrt(1 / 3), C = Math.sqrt(1 / 6), H = Math.SQRT1_2;
/** The three directions a bumped lightmap is lit from, around a normal. */
export function bumpNormals(f: { texS: Vec3; texT: Vec3; normal: Vec3 }, n: Vec3): [Vec3, Vec3, Vec3] {
  let y = norm(cross(n, f.texS));
  const x = norm(cross(y, n));
  if (dot(f.normal, cross(f.texS, f.texT)) < 0) y = mul(y, -1);
  const at = (a: number, b: number, c: number) => add(add(mul(x, a), mul(y, b)), mul(n, c));
  return [at(A, 0, B), at(-C, H, B), at(-C, -H, B)];
}

export const luxelPos = (f: FaceFrame, s: number, t: number): Vec3 => [f.org[0] + s * f.du[0] + t * f.dv[0], f.org[1] + s * f.du[1] + t * f.dv[1], f.org[2] + s * f.du[2] + t * f.dv[2]];
export const luxelAt = (f: FaceFrame, p: Vec3): [number, number] => [dot(f.toS as unknown as Vec3, p) + f.toS[3], dot(f.toT as unknown as Vec3, p) + f.toT[3]];

/** One cell of the grid whose corners are the luxels, cut to the face. `s, t` is its middle and `box` its bounds, all in luxels. */
export interface Sample { col: number; row: number; s: number; t: number; area: number; box: [number, number, number, number]; poly: [number, number][] }
function clip(p: [number, number][], axis: 0 | 1, at: number, keep: 1 | -1): [number, number][] {
  const o: [number, number][] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], x = (a[axis] - at) * keep, y = (b[axis] - at) * keep;
    if (x >= 0) o.push(a);
    if ((x > 0 && y < 0) || (x < 0 && y > 0)) { const k = x / (x - y), q: [number, number] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; q[axis] = at; o.push(q); }
  }
  return o;
}
/** Where vrad measures light on a flat face: the middle of each cell between luxels. Slivers are left out. */
export function faceSamples(f: FaceFrame): Sample[] {
  const out: Sample[] = [], poly = f.poly.map((p) => luxelAt(f, p));
  for (let t = 0; t < f.h; t++) {
    const row = clip(clip(poly, 1, t, 1), 1, t + 1, -1);
    if (row.length < 3) continue;
    for (let s = 0; s < f.w; s++) {
      const q = clip(clip(row, 0, s, 1), 0, s + 1, -1);
      if (q.length < 3) continue;
      let area = 0, x = 0, y = 0;
      const box: Sample['box'] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; area += a[0] * b[1] - a[1] * b[0]; x += a[0]; y += a[1]; box[0] = Math.min(box[0], a[0]); box[1] = Math.min(box[1], a[1]); box[2] = Math.max(box[2], a[0]); box[3] = Math.max(box[3], a[1]); }
      area = Math.abs(area) / 2;
      if (area > 1e-4) out.push({ col: s, row: t, s: x / q.length, t: y / q.length, area, box, poly: q });
    }
  }
  return out;
}
