import { type AmbientSample, type Bsp, brushes, brushSides, entities, faces, leafBrushes, leafFaces, type Leaf, leafFlags, leafs, LUMP, lumpVersion, models, nodes, packAmbient, packAmbientIndex, packIndexes, packLeafFlags, packLights, packPak, packTexinfos, planes, PROP, readGame, readPak, type StaticProp, texinfos, texNames, toRGBE, withGame, withLumps, type WorldLight } from '../core/bsp';
import { get } from '../core/kv';
import { add, cross, dot, mul, norm, sub, type Vec3 } from '../core/math';
import { asBits, Blocks, type Gpu } from './gpu';
import type { FaceLight, Range } from './lightmap';
import { EMIT, type Light, type RadFile } from './lights';
import { luxelAt, SURF } from './luxels';
import { type Extras, GREY } from './options';
import { type Crew, pieces } from './crew';
import type { Bake } from './props';
import { faint, sphere } from './ref';
import { type LightScene, propMatrix, type SceneOptions } from './scene';
import { type Fitted, thin, type Tree } from './tasks';
import { AMBIENT, AMBIENTALL, GROUP, LAMPS, PROPBOUNCE, PROPBOUNCEALL, PROPLIGHT, PROPLIGHTBEAM, PROPLIGHTVEIL, PROPLIGHTVEILBEAM, ROUND, SHADEPROP } from './shaders';

// Everything vrad lights that is not a lightmap: static props, the air in each leaf, and the lights the engine itself reads.

/** Where points are and what they can see. */
export type Places = ReturnType<typeof placesOf>;
export function placesOf(b: Bsp) {
  const N = nodes(b), P = planes(b), L = leafs(b), M = models(b), LF = leafFaces(b), head = M[0]?.headnode ?? 0, rows = new Map<number, Uint8Array>(), of = new Map<number, Set<number>>();
  const kid = new Int32Array(N.length * 2), pl = new Float64Array(N.length * 4);
  N.forEach((n, i) => { kid.set(n.children, i * 2); pl.set([...P[n.planenum].normal, P[n.planenum].dist], i * 4); });
  const d = b.lumps[LUMP.VISIBILITY].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength), n = d.length < 8 ? 0 : v.getInt32(0, true), known = n > 0 && 4 + n * 8 <= d.length;
  for (const l of L) if (l.cluster >= 0) for (let i = 0; i < l.numfaces; i++) { const f = LF[l.firstface + i]; let c = of.get(f); if (!c) of.set(f, c = new Set()); c.add(l.cluster); }
  const row = (c: number) => {
    let r = rows.get(c);
    if (!r) { rows.set(c, r = new Uint8Array((n + 7) >> 3)); for (let i = v.getInt32(4 + c * 8, true), k = 0; k < r.length && i < d.length;) { if (d[i]) r[k++] = d[i++]; else { k += d[i + 1]; i += 2; } } }
    return r;
  };
  const leaf = (x: number, y: number, z: number) => { let i = N.length ? head : -1; while (i >= 0) { const q = i * 4; i = kid[i * 2 + (pl[q] * x + pl[q + 1] * y + pl[q + 2] * z >= pl[q + 3] ? 0 : 1)]; } return -i - 1; };
  const LB = leafBrushes(b), B = brushes(b), BS = brushSides(b);
  /** The solid brushes of some leaves: where those of each leaf start, and for each brush where its planes do. */
  const solid = (of: Uint32Array) => {
    const leaf = [0], brush: number[] = [0], plane: number[] = [];
    for (const i of of) {
      const l = L[i];
      for (let k = 0; k < l.numbrushes; k++) {
        const r = B[LB[l.firstbrush + k]]; if (!r || !(r.contents & 1) || !r.numsides) continue;
        for (let j = r.firstside; j < r.firstside + r.numsides; j++) { const q = P[BS[j].planenum]; plane.push(q.normal[0], q.normal[1], q.normal[2], q.dist); }
        brush.push(plane.length / 4);
      }
      leaf.push(brush.length - 1);
    }
    return { leaf: Uint32Array.from(leaf), brush: Uint32Array.from(brush), plane: Float64Array.from(plane) };
  };
  return {
    leafs: L, tree: { head, kid, plane: pl, cluster: Int32Array.from(L, (l) => l.cluster) }, leaf, solid, cluster: (p: Vec3) => L[leaf(...p)]?.cluster ?? -1,
    /** Whether any of some clusters can be seen from one. Unknown counts as yes, and so does a map vvis has not seen. */
    open(c: number, to: Iterable<number>) { if (!known || c < 0 || c >= n) return true; const r = row(c); if (!(r[c >> 3] & (1 << (c & 7)))) return true; for (const k of to) if (k < 0 || r[k >> 3] & (1 << (k & 7))) return true; return false; },
    /** Clusters a face touches, or nothing when that is not known. */
    clusters: (face: number) => of.get(face),
    sees(c: number, face: number): boolean { const f = of.get(face); return !f || this.open(c, f); },
  };
}

/** Every face of the world, lit or not: what rays from props and from the air land on. Same numbers a triangle as the shader's `Seen`. */
export function worldFaces(b: Bsp, s: LightScene) {
  const pos: number[] = [], uv: number[] = [], who: number[] = [], M = models(b)[0], T = texinfos(b), lit = new Map(s.faces.map((l) => [l.face, l])), discs = new Map(s.disps.map((d) => [d.face, d]));
  for (let i = M?.firstface ?? 0, e = i + (M?.numfaces ?? 0); i < e; i++) {
    const f = s.frames[i], d = discs.get(i);
    if (!f) continue;
    if (d) { const n = 2 ** d.power, w = n + 1; for (let k = 0; k < d.tris.length; k += 3) { for (let c = 0; c < 3; c++) { const v = d.tris[k + c]; pos.push(...d.pts[v]); uv.push(v % w / n * (f.w - 1), Math.floor(v / w) / n * (f.h - 1)); } who.push(i); } continue; }
    for (let k = 2; k < f.poly.length; k++) { const out = dot(cross(sub(f.poly[k - 1], f.poly[0]), sub(f.poly[k], f.poly[0])), f.normal) >= 0; for (const v of [f.poly[0], f.poly[out ? k - 1 : k], f.poly[out ? k : k - 1]]) { pos.push(...v); uv.push(...luxelAt(f, v)); } who.push(i); }
  }
  const info = (light: FaceLight[]) => {
    const o = new Float32Array(who.length * 16), u = new Uint32Array(o.buffer), by = new Map(light.map((l) => [l.face, l]));
    who.forEach((i, t) => {
      const l = lit.get(i), k = t * 6, q = t * 16, a = by.get(i)?.styles.find((x) => x.style === 0)?.average ?? [0, 0, 0];
      o.set([uv[k], uv[k + 1], uv[k + 2] - uv[k], uv[k + 3] - uv[k + 1], uv[k + 4] - uv[k], uv[k + 5] - uv[k + 1]], q);
      u[q + 6] = l?.first ?? 0; u[q + 7] = l ? l.w | l.h << 16 : 0; o.set(s.frames[i]!.reflectivity, q + 8); u[q + 11] = T[s.frames[i]!.face.texinfo].flags & SURF.SKY ? 2 : l ? 1 : 0; o.set(a, q + 12); o[q + 15] = s.frames[i]!.face.onNode ? 0 : 1;
    });
    return o;
  };
  return { pos: new Float32Array(pos), count: who.length, info };
}

/** Lights in the order vrad leaves them: the last entity first, then glowing faces from the last to the first. `patches` come face by face. */
export function worldLights(L: Light[], s: LightScene, at: Places, mean?: (picture: string) => Vec3 | null | undefined): WorldLight[] {
  const ents = L.filter((l) => l.type !== EMIT.surface && l.keep !== false).reverse(), by = new Map<number, Light[]>(), Z: Vec3 = [0, 0, 0];
  for (const l of L) if (l.type === EMIT.surface) { const o = by.get(l.entity); if (o) o.push(l); else by.set(l.entity, [l]); }
  return [...ents, ...[...by.keys()].sort((x, y) => y - x).flatMap((k) => by.get(k)!)].map((l) => {
    // A thrown picture is unknown to the engine, which lights moving things as if it were one colour.
    const m = l.beam ? mean?.(l.beam.tex) : null, intensity = mul(m ? l.color.map((c, i) => c * m[i]) as Vec3 : l.color, 1 / 255), surface = l.type === EMIT.surface, far = l.type === EMIT.sun || l.type === EMIT.sky;
    return {
      origin: l.origin, intensity, normal: l.aim ?? l.dir, shadowOffset: l.offset ? [l.offset, 0, 0] as Vec3 : Z, cluster: at.cluster(l.origin), type: l.type, mode: s.strata ? l.mode ?? 0 : 0, style: l.style, stopdot: l.stopdot, stopdot2: l.beam ? l.beam.edge : l.stopdot2, exponent: l.exponent, radius: l.radius,
      constant: l.constant, linear: l.linear, quadratic: l.quadratic, flags: surface ? weak(l) ? 1 : 0 : far ? 0 : l.flags ?? 2, texinfo: 0, owner: 0,
    };
  });
}
/** Texture lights too dim for the engine to handle one by one. They go into the colours of the air instead. */
const weak = (l: Light) => l.type === EMIT.surface && !l.style && Math.max(...l.color) / 255 / (512 * 512) < 0.005;

const halton = (i: number, b: number) => { let r = 0, f = 1 / b; while (i) { r += f * (i % b); i = Math.floor(i / b); f /= b; } return r; };
const even = (n: number) => Array.from({ length: n }, (_, i): Vec3 => { const z = 2 * halton(i + 1, 2) - 1, r = Math.sqrt(1 - z * z), a = 2 * Math.PI * halton(i + 1, 3); return [Math.cos(a) * r, Math.sin(a) * r, z]; });
/** The 162 directions vrad looks in from the air: an icosahedron's faces cut in sixteen. */
export function ways(): Vec3[] {
  const g = (1 + Math.sqrt(5)) / 2, V: Vec3[] = [], out = new Map<string, Vec3>();
  for (const [x, y] of [[-1, g], [1, g], [-1, -g], [1, -g]]) V.push([y, x, 0], [0, y, x], [x, 0, y]);
  const near = (a: Vec3, c: Vec3) => Math.abs(Math.hypot(...sub(a, c)) - 2) < 1e-6;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) if (near(V[i], V[j]) && near(V[j], V[k]) && near(V[i], V[k])) for (let x = 0; x <= 4; x++) for (let y = 0; x + y <= 4; y++) {
    const p = norm([0, 1, 2].map((a) => V[i][a] * x + V[j][a] * y + V[k][a] * (4 - x - y)) as Vec3); out.set(p.map((v) => Math.round(v * 1e4) + 0).join(), p);
  }
  return [...out.values()];
}

export interface Tracing { nodes: GPUBuffer; tris: GPUBuffer; /** Where the tree of `worldFaces` starts. */ world: number; /** Where the tree of see-through surfaces starts, or 0. */ veil: number; /** Where the tree of the sky starts. */ sky: number; seen: Float32Array; /** Light on every luxel, then on props' triangles where Ultra knows it. */ light: Float32Array; /** Where light on props starts in it, or nothing where props are not looked at. */ glow?: number; lights: Float32Array }
export interface RestOptions { plants?: Plants | null; range: Range; props: boolean; model?: SceneOptions['model']; sun: number; sky: number; rays: number; strata: boolean; /** A map of a game before Portal 2. */ old?: boolean; bounce: boolean; asVrad: boolean; /** Uses `rays` on Portal 2's props too, where vrad looks in only 40 directions. */ fine?: boolean; extras?: Extras; /** Some lamp throws a picture. */ beams?: boolean; /** Rays from each vertex for shading, where that is asked for. */ shade?: number }
export interface RestResult { index: { count: number; first: number }[]; samples: AmbientSample[]; files: { name: string; data: Uint8Array }[]; /** Light on each detail prop, such as grass: three numbers each, in the map's order. */ plants?: Float32Array; props: number; vertices: number; noData: string[]; rays: number }

/** What is known before light has bounced. */
export type Early = Omit<Tracing, 'seen' | 'light'>;
/** Light on props and in the air. What does not wait for bounced light starts at once, and fills the time in which the caller waits for the card. Call the result with the rest once that is known. */
export function startRest(gpu: Gpu, b: Bsp, s: LightScene, L: Light[], at: Places, open: ReturnType<typeof skyFrom>, rooms: ReturnType<typeof skyRooms>, T: Early, o: RestOptions, crew: Crew): (late: Pick<Tracing, 'seen' | 'light'>, on: (part: number) => void) => Promise<RestResult> {
  const out: RestResult = { index: [], samples: [], files: [], props: 0, vertices: 0, noData: [], rays: 0 };
  // The same order as the shader's `Job` after its first number.
  const set = (dirs: number, first = 0, last = o.sun) => [dirs, first, T.world, 0, ROUND, s.strata ? 1 : 0, last, T.veil, T.sky];
  let give!: (x: Late) => void; const late = new Promise<Late>((yes) => { give = yes; }), places = airPlaces(b, at, o.asVrad, T.glow !== undefined, crew), lit = o.props ? props(gpu, s, L, at, open, rooms, T, o, out, late, set, crew) : null;
  // Whoever asks for the result hears of a failure. Until then nobody listens.
  places.catch(() => {}); lit?.catch(() => {});
  return async (x, on) => {
    const seen = gpu.buffer(x.seen), light = gpu.buffer(x.light);
    let far = 0, near = o.props ? 0 : 1; const say = () => on(near * 0.6 + far * 0.4);
    give({ seen, light, on: (p) => { if (p > near) { near = p; say(); } } });
    const all = [air(gpu, s, L, at, T, out, seen, light, set, await places, crew, (p) => { far = p; say(); }), lit];
    await Promise.all(all); gpu.free(seen, light);
    return out;
  };
}
interface Late { seen: GPUBuffer; light: GPUBuffer; on: (part: number) => void }

/** Detail props: where the light of each is measured, and which stand in the same leaf. */
export interface Plants { at: Float32Array; groups: Uint32Array[] }
const GRASS: StaticProp = { index: -1, model: '', origin: [0, 0, 0], angles: [0, 0, 0], solid: 0, flags: 0, skin: 0, lightingOrigin: [0, 0, 0], flagsEx: 0, scale: [1, 1, 1], leafs: [] };
/** Where the detail props of a map start in their lump, 52 bytes each, or null where there are none or they are stored another way. */
function detailAt(b: Bsp): { data: Uint8Array; first: number; count: number; sprites: number } | null {
  const g = readGame(b).find((x) => x.id === 'dprp'), data = g?.data; if (!data || g.version !== 4) return null;
  const count = detailCount(data), first = data.length - count * 52, v = new DataView(data.buffer, data.byteOffset, data.byteLength), sprites = 4 + v.getInt32(0, true) * 128 + 4;
  return count > 0 && first === sprites + v.getInt32(sprites - 4, true) * 32 + 4 ? { data, first, count, sprites } : null;
}
/** vrad measures at the middle of each, facing up. */
export function plantsOf(b: Bsp): Plants | null {
  const d = detailAt(b); if (!d) return null;
  const v = new DataView(d.data.buffer, d.data.byteOffset, d.data.byteLength), at = new Float32Array(d.count * 3), by = new Map<number, number[]>(), kinds = (d.first - 4 - d.sprites) / 32;
  for (let i = 0; i < d.count; i++) {
    const o = d.first + i * 52, kind = v.getUint16(o + 24, true), leaf = v.getUint16(o + 26, true), s = d.sprites + kind * 32;
    for (let a = 0; a < 3; a++) at[i * 3 + a] = v.getFloat32(o + a * 4, true);
    // Models stand on their origin. Everything else is a picture, whose corners are kept with its kind.
    at[i * 3 + 2] += v.getUint8(o + 44) && kind < kinds ? (v.getFloat32(s + 4, true) + v.getFloat32(s + 12, true)) / 2 * v.getFloat32(o + 48, true) : 4;
    const l = by.get(leaf); if (l) l.push(i); else by.set(leaf, [i]);
  }
  return { at, groups: [...by.values()].map((l) => Uint32Array.from(l)) };
}
/** One colour each, whatever the range: the game has room for one, and vrad leaves that of the last range. */
function withPlants(b: Bsp, light: Float32Array): Bsp {
  const d = detailAt(b); if (!d || light.length !== d.count * 3) return b;
  const data = d.data.slice(); for (let i = 0; i < d.count; i++) toRGBE(light[i * 3], light[i * 3 + 1], light[i * 3 + 2], data, d.first + i * 52 + 28);
  return withGame(b, readGame(b).map((g) => (g.id === 'dprp' ? { ...g, data } : g)));
}

/** Vertices of one batch, and how many batches may be under way before bounced light is known. */
const BATCH = 200000, AHEAD = 12;
async function props(gpu: Gpu, s: LightScene, L: Light[], at: Places, open: ReturnType<typeof skyFrom>, rooms: ReturnType<typeof skyRooms>, T: Early, o: RestOptions, res: RestResult, late: Promise<Late>, set: (n: number, first?: number, last?: number) => number[], crew: Crew) {
  // Community Edition's engine lights props from light entities itself, so only the rest is baked.
  const use = L.map((l, i) => ({ l, i, top: Math.max(...l.color) })).filter(({ l, top }) => l.style === 0 && top > 0 && (!s.strata || l.type === EMIT.surface || l.type === EMIT.sun || l.type === EMIT.sky)), spot = use.map(({ l }) => l.type === EMIT.sun || l.type === EMIT.sky ? -1 : at.cluster(l.origin));
  const tree: Tree = { ...at.tree, kind: Uint8Array.from(at.leafs, (l) => l.contents & 1 | (rooms.has(l) ? 2 : 0)) };
  interface Work { plants?: Uint32Array; p: StaticProp; bake: Bake; first: number; n: number; list: number[]; sky: number[]; bad: Uint8Array; boxed: boolean }
  const noData = new Set<string>(), todo: { p: StaticProp; bake: Bake; n: number; plants?: Uint32Array }[] = [];
  for (const p of s.props) {
    if (s.strata && p.flags & PROP.noVertexLighting) continue;
    const bake = o.model?.(p.model)?.bake, n = bake?.meshes.reduce((a, m) => a + m.pos.length / 3, 0) ?? 0;
    if (!bake || !n) { noData.add(p.model); continue; }
    todo.push({ p, bake, n });
  }
  res.noData = [...noData];
  // Grass and the like get one colour each. Those of one leaf go together, as if they were vertices of one prop.
  if (o.plants) { res.plants = new Float32Array(o.plants.at.length); for (const g of o.plants.groups) todo.push({ p: GRASS, plants: g, n: g.length, bake: { stamp: 0, bumped: [], meshes: [{ lod: 0, material: 0, pos: Float32Array.from([...g].flatMap((i) => [...o.plants!.at.subarray(i * 3, i * 3 + 3)])), nor: Float32Array.from({ length: g.length * 3 }, (_, i) => +(i % 3 === 2)), tan: new Float32Array(g.length * 4) }] } }); }
  if (!todo.length) return;
  // Sky rays are slower than rays to lights, so they get a pipeline of their own: the length of a submission is learned for each.
  const lamps = T.veil ? o.beams ? PROPLIGHTVEILBEAM : PROPLIGHTVEIL : o.beams ? PROPLIGHTBEAM : PROPLIGHT, [pLight, pSky, pBounce] = await Promise.all([gpu.pipeline(lamps, 'prop lamps'), gpu.pipeline(lamps, 'prop sky'), gpu.pipeline(T.glow === undefined ? PROPBOUNCE : PROPBOUNCEALL, 'prop bounce')]), sky = sphere(o.sky), sun = sphere(o.sun), X = o.extras ?? {}, more = X.prop ?? 1, rays = s.strata ? sphere(Math.round(o.rays * more)) : even(Math.round((o.fine ? o.rays : 40) * more)), pShade = X.shade ? await gpu.pipeline(SHADEPROP) : null, looks = Math.ceil((o.shade ?? 256) / GROUP) * GROUP;
  const flat = (d: Vec3[]) => { const a = new Float32Array(d.length * 4); d.forEach((v, i) => a.set(v, i * 4)); return a; };
  const lights = gpu.buffer(T.lights), dirs = gpu.buffer(flat([...sky, ...sun])), look = gpu.buffer(flat(rays)), all = todo.reduce((a, x) => a + x.n, 0), rounds = (n: number) => Array.from({ length: Math.ceil(n / ROUND) }, (_, k) => k * ROUND);
  /** Vertices and lights of some props, and the light that comes straight from lamps and the sky. */
  const straight = async (some: typeof todo, n: number) => {
    const pts = new Float32Array(crew.room(n * 64)), work: Work[] = []; let v = 0;
    const places = await crew.run('place', { tree, strata: s.strata, pts, props: some.map(({ p, bake, n }) => ({ bake, matrix: propMatrix(p), first: (v += n) - n, n, skin: p.skin, plain: !!(p.flags & PROP.ignoreNormals) })) }); gpu.check(); v = 0;
    for (const [z, { p, bake, n, plants }] of some.entries()) {
      const { bad, boxed, lo, hi, where } = places[z], w: Work = { plants, p, bake, first: v, n, list: [], sky: [], bad, boxed }; v += n;
      if (plants) bad.fill(0);
      const c = lo.map((x, a) => (x + hi[a]) / 2) as Vec3, r = Math.hypot(hi[0] - c[0], hi[1] - c[1], hi[2] - c[2]) + 5;
      const day = where.some(open.cluster);
      use.forEach(({ l, i, top }, k) => {
        if ((l.type === EMIT.sky || l.type === EMIT.sun) && !day) return;
        if (l.type === EMIT.sky) { w.sky.push(i); return; }
        if (l.type !== EMIT.sun) {
          const d = sub(c, l.origin), D = Math.max(1, Math.hypot(...d) - r);
          if (l.type === EMIT.surface && (dot(d, l.dir) + r <= 0 || top / (D * D) < 0.02) || l.fadeEnd > l.fadeStart && D > l.fadeEnd || faint(l, D, X) || !at.open(spot[k], where)) return;
        }
        w.list.push(i);
      });
      work.push(w);
    }
    const pt = gpu.lend(pts), buf = gpu.buffer(n * 12), list = new Uint32Array(work.reduce((a, w) => a + w.list.length + w.sky.length, 1)), start = new Map<Work, number>(); let z = 0;
    for (const w of work) { start.set(w, z); list.set(rooms.mark(w.list, w.boxed), z); list.set(rooms.mark(w.sky, w.boxed), z + w.list.length); z += w.list.length + w.sky.length; }
    const lb = gpu.lend(list), J = new Blocks();
    for (let k = 0, more = true; more; k += LAMPS) {
      more = false;
      for (const w of work) { const c = Math.min(LAMPS, w.list.length - k); if (c > 0) { J.add(w.first, w.n, w.p.flags & PROP.noSelfShadow ? w.p.index + 1 : 0, w.first * 12, 4, w.list.slice(k, k + c).reduce((a, i) => a + (L[i].spread ? o.sun : 0.6), 0), start.get(w)! + k, c); res.rays += w.n * c; } if (w.list.length > k + LAMPS) more = true; }
      J.mark();
    }
    const Y = new Blocks();
    for (const w of work) if (w.sky.length) { Y.add(w.first, w.n, w.p.flags & PROP.noSelfShadow ? w.p.index + 1 : 0, w.first * 12, 4, ROUND / 2 * (w.boxed ? 1 : 1 + rooms.cams.length), start.get(w)! + w.list.length, w.sky.length); res.rays += w.n * o.sky / 2; }
    // In Portal 2 a vertex inside a wall gets bounced light only, and even where nothing else does. Games before it gave it all its light.
    const walled = !s.strata && !o.old && work.some((w) => w.bad.includes(1));
    const direct = (async () => {
      if (!X.bouncedOnly) await Promise.all([gpu.run(pLight, set(o.sky), [T.nodes, T.tris, null, pt, null, buf, lights, lb, dirs], J, undefined, true), gpu.run(pSky, rounds(o.sky).map((k) => set(o.sky, k)), [T.nodes, T.tris, null, pt, null, buf, lights, lb, dirs], Y, undefined, true)]);
      const r = walled ? await gpu.read(buf, n * 12, 12, wide, true) : null; gpu.free(lb); return r;
    })(); direct.catch(() => {});
    return { n, work, pt, buf, walled, direct, pts: s.strata ? pts : null };
  };
  // Portal 2 only takes the first of the four colours of a vertex.
  const wide = s.strata ? 12 : 3; let done = 0;
  /** Adds bounced light and turns it all into colours. */
  const bounced = async (ahead: ReturnType<typeof straight>): Promise<RestResult['files']> => {
    const { n, work, pt, buf, walled, direct: first, pts } = await ahead;
    const { seen, light, on } = await late, direct = await first, part = (x: number) => on((done + n * x) / all);
    if (o.bounce || walled) { const K = new Blocks(); if (T.glow === undefined) K.add(0, n, 0, 0, 4, Math.min(ROUND, rays.length) / 2); else for (const w of work) K.add(w.first, w.n, w.p.flags & PROP.noSelfShadow ? w.p.index + 1 : 0, w.first * 12, 4, ROUND); res.rays += n * rays.length / 2; await gpu.run(pBounce, rounds(rays.length).map((k) => set(rays.length, k, T.glow)), [T.nodes, T.tris, null, pt, null, buf, seen, light, look], K, (x) => part(x)); }
    const got = await gpu.read(buf, n * 12, 12, wide); gpu.free(buf);
    if (direct) for (const w of work) for (let i = 0; i < w.n; i++) if (w.bad[i] || !o.bounce) for (let k = (w.first + i) * wide, e = k + wide; k < e; k++) got[k] = w.bad[i] ? got[k] - direct[k] : direct[k];
    if (pShade) {
      const K = new Blocks(), sb = gpu.buffer(n);
      for (const w of work) K.add(w.first, w.n, w.p.flags & PROP.noSelfShadow ? w.p.index + 1 : 0, 0, 1, GROUP, asBits(X.shade!.radius * (w.boxed ? rooms.cams[0].scale || 1 : 1)));
      for (let i = 0; i < K.count; i++) K.data[i * 8 + 3] = K.data[i * 8];
      for (let k = 0; k < looks; k += GROUP) await gpu.run(pShade, set(GROUP, k), [T.nodes, T.tris, null, pt, null, sb], K);
      const dark = await gpu.read(sb, n); gpu.free(sb); res.rays += n * looks;
      for (let i = 0; i < n; i++) { const k = 1 - X.shade!.scale * dark[i] / looks; for (let a = 0; a < Math.min(9, wide); a++) got[i * wide + a] = (X.shade!.show ? GREY : got[i * wide + a]) * k; }
    }
    gpu.free(pt); done += n; part(0);
    const solid = work.filter((w) => !w.plants);
    for (const w of work) w.plants?.forEach((at, i) => { for (let a = 0; a < 3; a++) res.plants![at * 3 + a] = got[(w.first + i) * wide + a]; });
    if (!solid.length) return [];
    const files = await crew.run('colour', { got, pts, props: solid.map(({ bake, first, bad }) => ({ bake, first, bad })) }, [got.buffer]);
    return solid.map((w, i) => { res.props++; res.vertices += w.n; return { name: `${s.strata || o.range === 'hdr' ? 'sp_hdr' : 'sp'}_${w.p.index}.vhv`, data: files[i] }; });
  };
  const files: Promise<RestResult['files']>[] = [];
  for (let from = 0, k = 0; from < todo.length; k++) {
    let n = 0, to = from; while (to < todo.length && (n === 0 || n + todo[to].n < BATCH)) n += todo[to++].n;
    // Only so much is held at a time.
    if (k >= AHEAD) await files[k - AHEAD];
    const f = bounced(straight(todo.slice(from, to), n)); f.catch(() => {}); files.push(f); from = to;
  }
  for (const f of files) for (const x of await f) res.files.push(x);
  gpu.free(lights, dirs, look);
}
/** How many colours one leaf keeps at most. */
const KEEP = 16;
/** How many places Ultra measures in each leaf, to fit the few that the file holds. */
const DENSE = 300;
/** Where light in the air is measured. Takes a while and needs nothing but the map. */
async function airPlaces(b: Bsp, at: Places, asVrad: boolean, dense: boolean, crew: Crew) {
  const N = nodes(b), M = models(b)[0], world = new Set<number>(), stack = M ? [M.headnode] : [];
  while (stack.length) { const n = stack.pop()!; if (n >= 0) stack.push(...N[n].children); else world.add(-n - 1); }
  const leafs = Uint32Array.from([...world].sort((x, y) => x - y).filter((i) => !(at.leafs[i].contents & 1))), many = Math.max(1, Math.ceil(leafs.length / (crew.width * 4))), box = Float64Array.from([...leafs].flatMap((i) => [...at.leafs[i].mins, ...at.leafs[i].maxs])), brush = at.solid(leafs), each = dense ? Math.max(1, Math.min(DENSE, Math.floor(1e6 / Math.max(1, leafs.length)))) : undefined;
  const all = await Promise.all(Array.from({ length: Math.ceil(leafs.length / many) }, (_, k) => crew.run('spots', { tree: at.tree, leafs, box, brush, asVrad, each, from: k * many, to: Math.min(leafs.length, (k + 1) * many) })));
  const pts = new Float64Array(crew.room(all.reduce((n, x) => n + x.pts.length, 0) * 8)), runs: { leaf: number; first: number; n: number }[] = [], tight = new Set<number>(); let n = 0, i = 0;
  for (const x of all) { pts.set(x.pts, n * 3); for (const c of x.count) { runs.push({ leaf: leafs[i], first: n, n: Math.abs(c) }); if (c < 0) tight.add(leafs[i]); n += Math.abs(c); i++; } }
  return { pts, runs, tight };
}
async function air(gpu: Gpu, s: LightScene, L: Light[], at: Places, T: Early, res: RestResult, seen: GPUBuffer, light: GPUBuffer, set: (n: number, first?: number, last?: number) => number[], { pts, runs, tight }: Awaited<ReturnType<typeof airPlaces>>, crew: Crew, on: (p: number) => void) {
  const D = ways(), dirs = new Float32Array(D.length * 4); D.forEach((d, i) => dirs.set([...d, Math.tan(7.275 * Math.PI / 180)], i * 4));
  const sky = L.find((l) => l.type === EMIT.sky), dim = L.filter(weak), lamps = new Float32Array(Math.max(1, dim.length + 1) * 12);
  if (sky) lamps.set(mul(sky.color, 1 / 255), 4);
  dim.forEach((l, i) => lamps.set([...l.origin, 0, ...mul(l.color, 1 / 255), 1, ...l.dir, (l.area ?? 0) / Math.PI], i * 12 + 12));
  const pipe = await gpu.pipeline(T.glow === undefined ? AMBIENT : AMBIENTALL, 'air'), db = gpu.buffer(dirs), lb = gpu.buffer(lamps), total = pts.length / 3, cubes = new Float32Array(crew.room(total * 72)), STEP = 200000;
  for (let from = 0; from < total; from += STEP) {
    const n = Math.min(STEP, total - from), p = new Float32Array(n * 8), w = new Blocks();
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) p[i * 8 + a] = pts[(from + i) * 3 + a];
    const pb = gpu.buffer(p), out = gpu.buffer(n * 18); w.add(0, n, 0, 0, 6, D.length + dim.length);
    await gpu.run(pipe, set(D.length, 0, T.glow), [T.nodes, T.tris, null, pb, null, out, seen, light, db, lb], w, (x) => on((from + n * x) / total));
    cubes.set(await gpu.read(out, n * 18), from * 18); gpu.free(pb, out); res.rays += n * D.length;
  }
  gpu.free(db, lb);
  const start = Uint32Array.from([...runs.map((r) => r.first), total]), fitted = new Map<number, Fitted>();
  if (T.glow !== undefined && !s.strata) {
    const most = Math.max(1, Math.min(KEEP, Math.floor(65535 / Math.max(1, runs.length)))), cuts = pieces(start, runs.length, crew.width * 4);
    const lists = await Promise.all(cuts.map(([a, e]) => { const own = runs.slice(a, e); return crew.run('fit', { pos: pts, cubes, most, runs: Uint32Array.from(own.flatMap((r) => [r.first, r.n])), box: Float64Array.from(own.flatMap((r) => [...at.leafs[r.leaf].mins, ...at.leafs[r.leaf].maxs])) }); }));
    cuts.forEach(([a], i) => lists[i].forEach((f, k) => fitted.set(runs[a + k].leaf, f)));
  }
  const few = async (runs: Uint32Array, most: number) => crew.run('thin', { pos: pts, cubes, runs, most }), kept = new Map<number, number[]>();
  const cuts = pieces(start, runs.length, crew.width * 2), lists = fitted.size ? [] : await Promise.all(cuts.map(([a, e]) => few(Uint32Array.from(runs.slice(a, e).flatMap((r) => [r.first, r.n])), KEEP)));
  lists.forEach((l, i) => l.forEach((x, k) => kept.set(runs[cuts[i][0] + k].leaf, x)));
  // Portal 2 counts samples in 16 bits.
  for (let most = KEEP; !s.strata && [...kept.values()].reduce((a, l) => a + l.length, 0) > 65535 && most > 1;) { most >>= 1; for (const [i, l] of kept) kept.set(i, thin(pts, cubes, l, most)); }
  at.leafs.forEach((l, i) => {
    const k = kept.get(i), f = fitted.get(i), cube = (C: Float32Array, o: number) => { const c = new Uint8Array(24); for (let q = o * 18, e = 0; e < 24; q += 3, e += 4) toRGBE(C[q], C[q + 1], C[q + 2], c, e); return [...c]; }; res.index.push({ count: k?.length ?? (f ? f.at.length / 3 : 0), first: res.samples.length });
    if (f) for (let x = 0; x < f.at.length / 3; x++) res.samples.push({ cube: cube(f.cubes, x), pos: [...f.at.subarray(x * 3, x * 3 + 3)] as Vec3 });
    for (const x of k ?? []) res.samples.push({ cube: cube(cubes, x), pos: [0, 1, 2].map((a) => pts[x * 3 + a]).map((v, a) => Math.max(0, Math.min(255, Math.round((v - l.mins[a]) / Math.max(1e-6, l.maxs[a] - l.mins[a]) * 255)))) as Vec3 });
  });
  // Leaves without light of their own, solid ones for the most part, name the leaf nearest to them that has some.
  const lit = runs.map((r) => r.leaf).filter((i) => !tight.has(i) || !(at.leafs[i].contents & 1)), box = new Float32Array(lit.length * 6); lit.forEach((i, k) => { box.set(at.leafs[i].mins, k * 6); box.set(at.leafs[i].maxs, k * 6 + 3); });
  at.leafs.forEach((l, i) => {
    if (res.index[i].count || !lit.length) return;
    let best = Infinity, to = 0;
    for (let k = 0; k < lit.length && best > 0; k++) { let d = 0; for (let a = 0; a < 3; a++) { const g = Math.max(0, l.mins[a] - box[k * 6 + 3 + a], box[k * 6 + a] - l.maxs[a]); d += g * g; } if (d < best) { best = d; to = lit[k]; } }
    res.index[i].first = to;
  });
}

/** Puts the results of one range into the map. */
export function writeRest(b: Bsp, range: Range, r: RestResult, lights: WorldLight[]): Bsp {
  const hdr = range === 'hdr';
  return withLumps(r.plants ? withPlants(b, r.plants) : b, {
    [hdr ? LUMP.WORLDLIGHTS_HDR : LUMP.WORLDLIGHTS]: { data: packLights(b, b.version === 20 ? lights.map((l) => ({ ...l, flags: l.flags & 1 })) : lights), version: lumpVersion(b, 'light') },
    [hdr ? LUMP.LEAF_AMBIENT_INDEX_HDR : LUMP.LEAF_AMBIENT_INDEX]: { data: packAmbientIndex(b, r.index), version: lumpVersion(b, 'ambientIndex') },
    [hdr ? LUMP.LEAF_AMBIENT_LIGHTING_HDR : LUMP.LEAF_AMBIENT_LIGHTING]: { data: packAmbient(r.samples), version: 1 },
  });
}
/** What vrad changes once a map: which textures glow, smooth normals, which leaves see the sky, baked prop files and flags. */
export function writeOnce(b: Bsp, s: LightScene, rad: RadFile, files: RestResult['files'], ranges: Range[], at: Places): Bsp {
  const T = texinfos(b), names = texNames(b), F = faces(b, b.lumps[LUMP.FACES].data.length ? LUMP.FACES : LUMP.FACES_HDR), P = planes(b);
  for (const t of T) { const e = rad.lights.get((names[t.texdata] ?? '').toLowerCase()); if (e && Math.max(...e.ldr, ...e.hdr) > 0) t.flags |= 1; }
  // Displacements round off every edge they share.
  const at0 = new Map<string, number>(), normals: number[] = [], index: number[] = [], bent = new Map<number, Vec3>();
  F.forEach((f, i) => { const r = s.frames[i]; if (r && f.dispinfo >= 0) for (const v of r.verts) bent.set(v, add(bent.get(v) ?? [0, 0, 0], r.normal)); });
  F.forEach((f, i) => { for (let k = 0; k < f.numedges; k++) { const n = f.dispinfo >= 0 && s.frames[i] ? norm(bent.get(s.frames[i]!.verts[k])!) : s.frames[i]?.vnormals?.[k] ?? P[f.planenum].normal, v = n.map((x) => Math.fround(x) + 0), key = v.join(); let j = at0.get(key); if (j === undefined) { at0.set(key, j = normals.length / 3); normals.push(...v); } index.push(j); } });
  const old = readPak(b), bakes = /^sp_(hdr_)?\d+\.vhv$/, v = new DataView(new ArrayBuffer(4)), M = b.lumps[LUMP.MAP_FLAGS].data, was = M.length === 4 ? new DataView(M.buffer, M.byteOffset).getUint32(0, true) : 0;
  v.setUint32(0, (s.strata ? (was | 0x4000007c) & ~2 | (files.length ? 2 : 0) : was & ~3 | (files.length ? (ranges.includes('ldr') ? 1 : 0) | (ranges.includes('hdr') ? 2 : 0) : 0)) >>> 0, true);
  const set: Parameters<typeof withLumps>[1] = {
    [LUMP.TEXINFO]: { data: packTexinfos(T) }, [LUMP.VERTNORMALS]: { data: new Uint8Array(Float32Array.from(normals).buffer) }, [LUMP.VERTNORMALINDICES]: { data: packIndexes(b, index), version: b.version === 25 ? 1 : 0 }, [LUMP.MAP_FLAGS]: { data: new Uint8Array(v.buffer) },
  };
  if (files.length || old.some((f) => bakes.test(f.name))) set[LUMP.PAKFILE] = { data: packPak([...old.filter((f) => !bakes.test(f.name)), ...files]) };
  if (s.lights.some((l) => l.type === EMIT.sun)) set[LUMP.LEAFS] = { data: packLeafFlags(b, skyFlags(b, at)) };
  return withLumps(b, set);
}
/** 3D skyboxes. vrad sends a ray that meets the sky on through each of them, unless it starts in one. `mark` goes on places in a shader's list of lights, see `rooms` in shaders.ts. */
export function skyRooms(b: Bsp, at: Places) {
  const bits = b.version === 25 ? 0x1ffff : 0x1ff, cams: { origin: Vec3; scale: number }[] = [], own = new Set<number>();
  const area = (p: Vec3) => { const l = at.leafs[at.leaf(...p)]; return !l || l.contents & 1 ? 0 : l.areaFlags & bits; };
  for (const e of entities(b)) {
    if ((get(e, 'classname') ?? '').toLowerCase() !== 'sky_camera') continue;
    const origin = (get(e, 'origin') ?? '').trim().split(/\s+/).map(Number) as Vec3, k = parseFloat(get(e, 'scale') ?? '') || 0, a = origin.length === 3 && origin.every(Number.isFinite) ? area(origin) : 0;
    if (a) { own.add(a); cams.push({ origin, scale: k > 0 ? 1 / k : 0 }); }
  }
  return {
    cams, inside: (p: Vec3) => own.size > 0 && own.has(area(p)), /** Whether a leaf is part of one. */ has: (l: Leaf) => own.size > 0 && own.has(l.contents & 1 ? 0 : l.areaFlags & bits),
    mark: (list: number[], inside: boolean) => inside ? list.map((k) => (k | 0x80000000) >>> 0) : list,
    /** Lights as the shader reads them, 20 numbers each, with room for the cameras left at the end. */
    fill(o: Float32Array, kinds: Uint32Array) {
      const first = o.length / 20 - cams.length;
      for (let i = 0; i < first; i++) if (kinds[i * 20 + 3] === EMIT.sun || kinds[i * 20 + 3] === EMIT.sky) { o[i * 20 + 14] = first; o[i * 20 + 15] = cams.length; }
      cams.forEach((c, i) => { o.set(c.origin, (first + i) * 20); o[(first + i) * 20 + 7] = c.scale; kinds[(first + i) * 20 + 3] = EMIT.point; });
    },
  };
}
/** Which clusters and faces could see the sky at all. Unknown counts as yes. */
export function skyFrom(b: Bsp, at: Places) {
  const T = texinfos(b), F = faces(b), LF = leafFaces(b), sky = new Set<number>(), M = models(b)[0], seen = new Map<number, boolean>();
  for (const l of at.leafs) for (let i = 0; i < l.numfaces; i++) if ((T[F[LF[l.firstface + i]]?.texinfo]?.flags ?? 0) & SURF.SKY) sky.add(l.cluster);
  const any = F.some((f, i) => i >= M.firstface && i < M.firstface + M.numfaces && (T[f.texinfo]?.flags ?? 0) & SURF.SKY), cluster = (c: number) => { let r = seen.get(c); if (r === undefined) seen.set(c, r = any && (!sky.size || at.open(c, sky))); return r; };
  return { cluster, face(f: number): boolean { const c = at.clusters(f); if (!c) return any; for (const k of c) if (cluster(k)) return true; return false; } };
}
/** With a sun in the map, vrad marks the leaves that hold sky (1, or 4 for flat sky) and those that can see one. */
function skyFlags(b: Bsp, at: Places): number[] {
  const T = texinfos(b), F = faces(b), LF = leafFaces(b), L = at.leafs, own = L.map((l) => { for (let i = 0; i < l.numfaces; i++) { const t = T[F[LF[l.firstface + i]]?.texinfo]?.flags ?? 0; if (t & SURF.SKY) return t & SURF.SKY2D ? 4 : 1; } return 0; });
  const of = (k: number) => new Set(L.filter((l, i) => own[i] === k && l.cluster >= 0).map((l) => l.cluster)), full = of(1), flat = of(4);
  return L.map((l, i) => { const keep = leafFlags(b, l) & ~5; if (own[i] || l.contents & 1 || l.cluster < 0) return keep | own[i]; return keep | (full.size && at.open(l.cluster, full) ? 1 : 0) | (flat.size && at.open(l.cluster, flat) ? 4 : 0); });
}
/** Things in the map that vrad would have lit and this did not. */
export function missingFrom(b: Bsp, noData: string[], lit = false): string[] {
  const out: string[] = [], d = readGame(b).find((g) => g.id === 'dprp')?.data;
  if (!lit && d && detailCount(d)) out.push(`${detailCount(d)} detail props, such as grass, keep the light they had before.`);
  if (noData.length) out.push(`Props with a missing or damaged model have no baked light: ${noData.join(', ')}`);
  return out;
}
export function detailCount(d: Uint8Array): number {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength); let p = 0;
  for (const size of [128, 32]) { if (p + 4 > d.length) return 0; p += 4 + v.getInt32(p, true) * size; }
  return p + 4 <= d.length ? v.getInt32(p, true) : 0;
}
