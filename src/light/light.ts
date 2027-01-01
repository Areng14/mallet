import { blackMesa, type Bsp, entities, LUMP, models, readBSP, texinfos, withLumps, writeBSP } from '../core/bsp';
import { add, cross, dot, len, sub, type Vec3 } from '../core/math';
import { aimBeams, packBeams, type Picture, renameLights } from './beam';
import { coarsen } from './coarse';
import { alone, breath, type Crew, pieces } from './crew';
import type { Style } from '../core/expert';
import { withHalos } from './halo';
import { asBits, NONE, Blocks, Gpu, Stopped } from './gpu';
import { lattice, latticeSet } from './lattice';
import { averageOf, type FaceLight, type Range, writeLight } from './lightmap';
import { EMIT, type Light, readRad } from './lights';
import { type FaceFrame, luxelAt, luxelPos, normalAt } from './luxels';
import { type Extras, GREY, type Shade } from './options';
import { faint, sphere } from './ref';
import { missingFrom, type Places, placesOf, plantsOf, type RestResult, skyFrom, skyRooms, startRest, worldFaces, worldLights, writeOnce, writeRest } from './rest';
import { discAt, sampleScene, spreadOf } from './samples';
import { KIND, type LightScene, type Occluders, otherRange, readScene, type SceneOptions } from './scene';
import { BURIED, DIRECT, DIRECTBEAM, DIRECTVEIL, DIRECTVEILBEAM, GATHER, GATHERALL, GATHERTHIN, GATHERVEIL, GROUP, LAMPS, ROUND, LEAP, SHADE, SPREAD, TALLY } from './shaders';
import { long } from './quick';
import { propGlow, type PropGlow, propPlaces, soften } from './soft';
import { airLamps, openSides } from './movers';
import { stage } from './stage';
import { buildWide } from './wide';

export interface LightInput { model?: SceneOptions['model']; mask?: SceneOptions['mask']; /** Pictures that lamps throw, by the names in the map. */ picture?: (name: string) => Picture | null; /** Text of the .rad files that apply, in order. */ rad?: string[] }
export type Look = 'valve' | 'mallet';
/** Whether light should look better than vrad's instead of the same. */
export const richer = (o: { quality?: string; look?: Look }) => (o.look ? o.look === 'mallet' : o.quality === 'best');
export interface LightOptions { /** `full` matches vrad. `best` adds soft shadows, light off props and many more rays. */ quality?: 'fast' | 'full' | 'best'; /** `valve` looks like vrad's light. `mallet` looks better: soft shadows, light through grates and glass, light off props, and truer light on what moves. Without a choice, `best` has the second and the others the first. */ look?: Look; /** How strong each part of Mallet's look is. */ style?: Style; /** The most times light may bounce between surfaces: 100 by default, and it stops sooner once little is left. */ bounces?: number; /** Portal 2 maps hold two sets of light and get both by default. Community Edition only has HDR. */ ranges?: Range[]; /** Bakes light into the vertices of static props, as vrad's -StaticPropLighting does. On by default. */ props?: boolean; /** Keeps the black vrad leaves where luxels lie inside walls or off the face, for comparing like with like. */ asVrad?: boolean; /** Options typed for this step. */ extras?: Extras; signal?: AbortSignal }
export interface LightReport { card: string; ms: number; gpuMs: number; faces: number; luxels: number; lights: number; triangles: number; rays: number; bounces: number; buried: number; /** Static props with baked light, their vertices, and places in the air. */ props: number; vertices: number; ambient: number; warnings: string[]; /** What vrad would have lit and this did not. */ missing: string[]; /** Glows and light shafts put on lamps. */ glows?: number; shafts?: number; /** Whether the look's own colours were put over the picture. */ graded?: boolean; steps: { name: string; ms: number }[] }
export type Progress = (step: string, part: number) => void;
export { Stopped };

/** `end` is the share of all light a bounce must still add for another to follow. */
const LEVEL = { fast: { sky: 512, sun: 32, extra: false, step: 32, rays: 192, prop: 162, end: 1e-3, best: false, shade: 64 }, full: { sky: 2048, sun: 128, extra: true, step: 64, rays: 1024, prop: 512, end: 1e-3, best: false, shade: 256 }, best: { sky: 8192, sun: 256, extra: true, step: 256, rays: 4096, prop: 1024, end: 1e-4, best: true, shade: 512 } };
/** `n` times the 162 directions vrad counts in, in whole rounds, where that is more than there would be. */
const raised = (have: number, n: number | undefined) => n ? Math.max(have, Math.ceil(162 * n / ROUND) * ROUND) : have;
/** Rays a lamp with a size takes on average: most points have it wholly in view or wholly hidden. */
const SOFT = 24;
// Kept apart as if they were styles: Community Edition's sunlight byte, light that only bounces, and light that never does.
const SUN = -1, ONLY = -2, NEVER = -3;
const styleOf = (l: Light) => l.style || (l.direct ? l.indirect ? 0 : NEVER : ONLY);

/** Lights a compiled map. The input is not changed. Fails as a whole: there is never half a result. */
export async function light(file: Uint8Array, input: LightInput = {}, o: LightOptions = {}, onProgress: Progress = () => {}, card?: Gpu): Promise<{ bsp: Uint8Array; report: LightReport }> {
  const t = performance.now();
  let b = readBSP(file); if (blackMesa(b)) throw new Error('Black Mesa keeps a layer of light in its maps that only its own vrad can make.');
  const ranges: Range[] = b.version === 25 ? ['hdr'] : o.ranges?.length ? o.ranges : ['ldr', 'hdr'], rad = readRad(input.rad ?? []), gpu = card ?? await Gpu.open(o.signal), crew = gpu.crew ?? alone(); gpu.gentle = o.quality === 'best';
  const report: LightReport = { card: gpu.name, ms: 0, gpuMs: 0, faces: 0, luxels: 0, lights: 0, triangles: 0, rays: 0, bounces: 0, buried: 0, props: 0, vertices: 0, ambient: 0, warnings: [], missing: [], steps: [] };
  try {
    const X = o.extras ?? {}, at = placesOf(b), files: RestResult['files'] = [];
    // Both ranges start from the faces vbsp made, whatever happens to the first.
    if (ranges.includes('hdr') && !b.lumps[LUMP.FACES_HDR].data.length) b = withLumps(b, { [LUMP.FACES_HDR]: { data: b.lumps[LUMP.FACES].data, version: b.lumps[LUMP.FACES].version } });
    let halo: LightScene | null = null; const raw = b; let done = null as { key: string; x: Solved } | null, ready: Ready | null = null;
    for (const [i, r] of ranges.entries()) {
      onProgress('Reading the map', i / ranges.length);
      const t0 = performance.now(), so: SceneOptions = { hdr: r === 'hdr', model: input.model, rad, fine: richer(o) ? 64 : undefined, mask: richer(o) || X.veils ? input.mask : undefined, leaf: input.mask }, s: LightScene = ready ? otherRange(raw, ready.s, so) : readScene(raw, so), odd = aimBeams(s.lights, input.picture ?? (() => null));
      for (const w of odd) if (!report.warnings.includes(w)) report.warnings.push(w);
      if (richer(o)) stage(raw, s, at);
      if (!ready) reflect(s, X, richer(o)); else report.warnings.push(...s.warnings.filter((w) => !report.warnings.includes(w)));
      if (X.sun !== undefined) for (const l of s.lights) if (l.type === EMIT.sun) l.spread = Math.sin(X.sun * Math.PI / 180);
      report.steps.push({ name: 'reading', ms: Math.round(performance.now() - t0) });
      const say: Progress = (n, p) => onProgress(n, (i + p) / ranges.length), key = JSON.stringify([s.lights, s.glow]);
      ready ??= await prepare(gpu, raw, s, o, report, say, at, crew);
      // Few maps have lamps of their own for each range. Where they are the same, so is the light.
      const x: Solved = done?.key === key ? renamed(done.x, r) : await solve(gpu, raw, s, o, report, say, r, at, input, ready, crew);
      if (done?.key === key) report.ambient += x.rest.samples.length;
      done = { key, x };
      const t1 = performance.now(); let lit = x.faces;
      if (o.quality === 'best' || richer(o) && o.quality !== 'fast') { const c = coarsen(b, r, lit, s.frames); b = c.bsp; report.steps.push({ name: `kept ${c.kept} of ${lit.length} fine`, ms: 0 }); lit = c.light; }
      b = writeRest(writeLight(b, r, lit), r, x.rest, x.lights); files.push(...x.rest.files); if (richer(o)) b = openSides(airLamps(b, r, s.lights.filter((l) => l.keep === false && l.entity < 0)), r).bsp; report.steps.push({ name: 'packing', ms: Math.round(performance.now() - t1) });
      if (i === 0) halo = s;
      if (i === ranges.length - 1) { report.missing = missingFrom(b, x.rest.noData, !!x.rest.plants); b = writeOnce(b, s, rad, files, ranges, at); }
    }
    report.card = gpu.name; report.gpuMs = Math.round(gpu.busy); report.ms = Math.round(performance.now() - t);
    b = renameLights(b); if (halo && richer(o)) { const h = withHalos(b, halo, o.style); b = h.bsp; report.glows = h.glows; report.shafts = h.shafts; report.graded = h.graded; }
    return { bsp: writeBSP(b), report };
  } finally { gpu.close(); }
}

/** Everything one range needs to be written into the map. */
interface Solved { faces: FaceLight[]; rest: RestResult; lights: ReturnType<typeof worldLights> }
/** The same results under the names the other range has for its files. */
const renamed = (x: Solved, r: Range): Solved => ({ ...x, rest: { ...x.rest, files: x.rest.files.map((f) => ({ ...f, name: f.name.replace(/^sp_(hdr_)?/, r === 'hdr' ? 'sp_hdr_' : 'sp_') })) } });
/** Mallet's look: how much more colour a surface gives back than it has, how much more light where it is dark, and how much of the bounced light a closed-in corner loses. Light straight from a lamp loses half as much. It looks far, so that no line is drawn along lit edges. */
const VIVID = 1.6, FULLER = 0.35, CORNER: Shade = { radius: 96, scale: 0.9 }, TOUCH = 0.45;
/** What a typed scale does to surfaces before anything is lit. */
function reflect(s: LightScene, X: Extras, rich: boolean) {
  const k = X.reflect ?? 1, vivid = rich ? VIVID : 1, more = rich ? FULLER : 0;
  if (k === 1 && vivid === 1) return;
  // A surface that gave back more than it got would never stop getting brighter.
  const all = (c: Vec3) => { const m = (c[0] + c[1] + c[2]) / 3; return c.map((v) => Math.max(0, Math.min(0.98, (m + (v - m) * vivid) * k * (1 + more * (1 - m))))) as Vec3; }, T = s.occluders.tint;
  for (const f of s.frames) if (f) f.reflectivity = all(f.reflectivity);
  for (const l of s.faces) l.reflectivity = all(l.reflectivity);
  for (let i = 0; i < T.length; i++) if (T[i]) { const c = all([0, 8, 16].map((b) => (T[i] >> b & 255) / 255) as Vec3); T[i] = c.reduce((a, v, n) => a | Math.round(v * 255) << n * 8, 0); }
}
/** Glowing faces cut into the patches vrad uses: halved until none is four luxels or longer. One light sits in the middle of each. */
export function patchLights(b: Bsp, s: LightScene, bounce: boolean): Light[] {
  const T = texinfos(b), out: Light[] = [];
  for (const g of s.glow) {
    const f = s.frames[g.face]!, ti = T[f.face.texinfo], scale = Math.hypot(...ti.light.slice(0, 3)), stack = [{ p: f.poly, n: 0 }], whole = !bounce || (ti.flags & 0x4000) !== 0, mine: { n: number; l: Light }[] = []; let made = 1;
    while (stack.length) {
      const { p, n } = stack.pop()!;
      if (p.length < 3) continue;
      const lo = [0, 1, 2].map((a) => Math.min(...p.map((v) => v[a]))), hi = [0, 1, 2].map((a) => Math.max(...p.map((v) => v[a])));
      let w = 0;
      for (const a of [1, 2]) if (hi[a] - lo[a] > hi[w] - lo[w]) w = a;
      if (!whole && (hi[w] - lo[w]) * scale >= 4) { const m = (lo[w] + hi[w]) / 2; stack.push({ p: half(p, w, m, -1), n: made + 1 }, { p: half(p, w, m, 1), n: made }); made += 2; continue; }
      let area = 0;
      for (let k = 2; k < p.length; k++) area += len(cross(sub(p[k - 1], p[0]), sub(p[k], p[0]))) / 2;
      if (area > 1e-3) mine.push({ n, l: { type: EMIT.surface, style: 0, origin: [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2) as Vec3, color: g.emit.map((c) => c * area) as Vec3, dir: f.normal, stopdot: 0, stopdot2: 0, exponent: 0, constant: 0, linear: 0, quadratic: 0, radius: 0, fadeStart: 0, fadeEnd: 0, cap: 0, spread: 0, entity: g.face, direct: true, indirect: true, area, half: halves(p, f.normal, lo, hi, area) } });
    }
    // vrad numbers both halves of a cut at once and lists the last number first.
    out.push(...mine.sort((x, y) => y.n - x.n).map((x) => x.l));
  }
  return out;
}
/** Half sides of a square-cornered piece about as big as a patch, for looking at more than its middle. A little short, so that none of it lies in the wall beside it. */
function halves(p: Vec3[], n: Vec3, lo: number[], hi: number[], area: number): [Vec3, Vec3] {
  let u: Vec3 = [1, 0, 0], far = 0;
  p.forEach((a, i) => { const e = sub(p[(i + 1) % p.length], a), l = len(e); if (l > far) { far = l; u = [e[0] / l, e[1] / l, e[2] / l]; } });
  const v = cross(n, u), mid = lo.map((x, a) => (x + hi[a]) / 2) as Vec3, reach = (d: Vec3) => { const k = p.map((q) => dot(sub(q, mid), d)); return Math.max(0, Math.min(Math.max(...k), -Math.min(...k))); };
  const a = reach(u), c = reach(v), k = 0.95 * Math.min(1, Math.sqrt(area / Math.max(1e-6, 4 * a * c)));
  return [u.map((x) => x * a * k) as Vec3, v.map((x) => x * c * k) as Vec3];
}
function half(p: Vec3[], axis: number, at: number, keep: 1 | -1): Vec3[] {
  const o: Vec3[] = [];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length], x = (a[axis] - at) * keep, y = (b[axis] - at) * keep; if (x >= -0.01) o.push(a); if ((x > 0.01 && y < -0.01) || (x < -0.01 && y > 0.01)) { const k = x / (x - y); o.push(a.map((v, j) => v + (b[j] - v) * k) as Vec3); } });
  return o;
}

export interface Unit { /** In the 3D skybox. */ boxed?: boolean; i: number; style: number; sets: number; near: number[]; sky: number[]; out: number; got: Float32Array }

/** What does not depend on the lights, so that both ranges share it: the trees, the places light is measured, and which of those are inside walls. */
type Ready = Awaited<ReturnType<typeof prepare>>;
const levelOf = (o: LightOptions) => { const X = o.extras ?? {}, base = LEVEL[o.quality ?? 'full'], most = o.bounces ?? X.bounces ?? 100; return { X, most, bounce: most >= 1, Q: { ...base, best: richer(o), sky: raised(base.sky, X.sky), rays: raised(base.rays, X.sky), extra: base.extra && !X.rough } }; };
const timer = (rep: LightReport) => { let t0 = performance.now(); return (name: string) => { const n = performance.now(); rep.steps.push({ name, ms: Math.round(n - t0) }); t0 = n; }; };
async function prepare(gpu: Gpu, b: Bsp, s: LightScene, o: LightOptions, rep: LightReport, on: Progress, at0: Places, crew: Crew) {
  const { Q, bounce } = levelOf(o), step = timer(rep), world = models(b)[0], worldEnd = world.firstface + world.numfaces, thrown = s.lights.some((l) => l.beam);
  rep.warnings.push(...s.warnings.filter((w) => !rep.warnings.includes(w)));
  // The card's programs are made ready while the processor sorts.
  const V = s.veils, hasProps = Q.best && bounce && s.occluders.kind.includes(KIND.prop), direct = V.count ? thrown ? DIRECTVEILBEAM : DIRECTVEIL : thrown ? DIRECTBEAM : DIRECT;
  // Rays to the sky run longer than rays to lights. A pipeline each lets the card's speed be learned for each.
  const pipes = Promise.all([gpu.pipeline(BURIED, 'buried'), gpu.pipeline(direct, 'lamps'), gpu.pipeline(direct, 'sky'), gpu.pipeline(hasProps ? V.count ? GATHERVEIL : GATHERALL : V.count ? GATHERTHIN : GATHER, 'gather'), gpu.pipeline(SPREAD, 'spread'), gpu.pipeline(TALLY, 'tally'), gpu.pipeline(LEAP, 'leap')]); pipes.catch(() => {});
  // Trees. Triangles face the way their light goes: the cross product of the two edges points out.
  on('Sorting the map for tracing', 0.02);
  const O = s.occluders, E = emitters(s, worldEnd), W = worldFaces(b, s), nodes: Uint32Array[] = []; let node0 = 0, tri0 = 0;
  const some = (n: number, f: (i: number) => boolean) => { const r = new Uint32Array(n); let k = 0; for (let i = 0; i < n; i++) if (f(i)) r[k++] = i; return r.slice(0, k); }, all = (n: number) => { const r = new Uint32Array(n); for (let i = 0; i < n; i++) r[i] = i; return r; };
  const tree = (pos: Float32Array, of: Uint32Array | null, n = of!.length) => {
    let p = pos; if (of && !gpu.scene) { p = new Float32Array(n * 9); of.forEach((t, i) => p.set(pos.subarray(t * 9, t * 9 + 9), i * 9)); }
    const w = gpu.scene ? { nodes: new Uint32Array(20), order: all(n), count: 1 } : buildWide(p, n, node0, tri0), r = { root: node0, tri: tri0, order: of ? w.order.map((i) => of[i]) : w.order }; nodes.push(w.nodes); node0 += w.count; tri0 += n; return r;
  };
  const lies = backed(O, s, E), A = tree(O.pos, null, O.count), B = tree(E.pos, some(E.count, (t) => lies[E.who[t]] === 1)), C = tree(W.pos, null, W.count), Y = V.count ? tree(V.pos, null, V.count) : null, K = tree(O.pos, some(O.count, (t) => O.kind[t] === KIND.sky)), free = some(E.count, (t) => lies[E.who[t]] !== 1), Z = free.length ? tree(E.pos, free) : null;
  const tris = new Float32Array((tri0 + 1) * 12), ti = new Uint32Array(tris.buffer);
  const put = (at: number, p: Float32Array, t: number, swap: boolean, w: number) => { const k = at * 12, q = t * 9, x = q + (swap ? 6 : 3), y = q + (swap ? 3 : 6); for (let a = 0; a < 3; a++) { tris[k + a] = p[q + a]; tris[k + 4 + a] = p[x + a] - p[q + a]; tris[k + 8 + a] = p[y + a] - p[q + a]; } ti[k + 3] = w; };
  A.order.forEach((t, i) => { put(i, O.pos, t, O.kind[t] === KIND.brush, O.kind[t]); if (O.kind[t] === KIND.prop) { ti[i * 12 + 7] = O.owner[t] + 1; ti[i * 12 + 11] = O.tint[t]; } }); C.order.forEach((t, i) => put(C.tri + i, W.pos, t, false, t)); K.order.forEach((t, i) => put(K.tri + i, O.pos, t, false, KIND.sky));
  for (const x of [B, Z]) x?.order.forEach((t, i) => put(x.tri + i, E.pos, t, false, t));
  const at4 = node0 * 5, starts: number[] = []; let room = at4 + V.count * 2;
  for (const m of V.masks) { starts.push(room); room += Math.ceil(m.w * m.h / 4); }
  const both = new Uint32Array(room * 4), bf = new Float32Array(both.buffer); { let at = 0; for (const n of nodes) { both.set(n, at); at += n.length; } }
  if (Y) {
    Y.order.forEach((t, i) => { const r = at4 + i * 2, m = V.masks[V.mask[t]]; put(Y.tri + i, V.pos, t, false, r); bf.set(V.uv.subarray(t * 6, t * 6 + 6), r * 4); both[r * 4 + 6] = starts[V.mask[t]]; both[r * 4 + 7] = m.w | m.h << 16; });
    V.masks.forEach((m, i) => both.set(new Uint32Array(m.data.slice().buffer), starts[i] * 4));
  }
  const nodeBuf = gpu.lend(both), triBuf = gpu.lend(tris);
  const built = gpu.scene?.(nodeBuf, triBuf, [[A.tri, O.count], [B.tri, B.order.length], [Z?.tri ?? 0, free.length], [C.tri, W.count], [Y?.tri ?? 0, V.count]]); built?.catch(() => {});
  rep.triangles = O.count; step('trees');

  on('Placing samples', 0.05);
  const S = sampleScene(s), F = new Float32Array((s.faces.length + 1) * 12), R = Q.best && bounce ? propPlaces(b, s, A.order, at0, S.count) : null;
  F[s.faces.length * 12 + 11] = 1; // Props share one face, whose points bring their own normals.
  s.faces.forEach((l, i) => { const f = s.frames[l.face]!; F.set([...f.normal, l.bump ? 1 : 0, ...f.texS, dot(f.normal, cross(f.texS, f.texT)) < 0 ? -1 : 1, ...f.texT, l.disp >= 0 ? 1 : 0], i * 12); });
  const faceBuf = gpu.buffer(F), pts = new Float32Array((S.count + (R?.count ?? 0)) * 8);
  for (let i = 0; i < S.count; i++) for (let a = 0; a < 3; a++) { pts[i * 8 + a] = S.pos[i * 3 + a]; pts[i * 8 + 4 + a] = S.normal[i * 3 + a]; }
  if (R) pts.set(R.points, S.count * 8);
  // How wide the place is that a sample stands for, so that a thrown picture is blurred to it.
  if (thrown) { s.faces.forEach((l, i) => { const w = wideOf(s, l.face); for (let j = S.first[i]; j < S.first[i + 1]; j++) pts[j * 8 + 3] = w; }); if (R) for (let i = 0; i < R.count; i++) pts[(S.count + i) * 8 + 3] = 16; }
  for (let i = 7; i < pts.length; i += 8) pts[i] = 1;
  // Only see-through faces bring the view above a full one.
  const dimmed = free.length && bounce ? darkness(s, S, worldEnd, pts, crew) : null; dimmed?.catch(() => {});
  const ptBuf = gpu.buffer(pts), [pBuried, pDirect, pSky, pGather, pSpread, pTally, pLeap] = await pipes;
  step('samples');
  // The same order as the shader's `Job` after its first number.
  const set = (dirs: number, first = 0, seed = 0, last: number = Q.sun) => [dirs, first, B.root, 0, seed, s.strata ? 1 : 0, last, Y?.root ?? 0, K.root, Z?.root ?? 0];
  /** One number a point: 1 inside something solid. */
  const buried = async (p: GPUBuffer, n: number, runs: { first: number; count: number; face: number }[]) => {
    const w = new Blocks(), out = gpu.buffer(n);
    for (const r of runs) w.add(r.first, r.count, r.face, r.first, 1, 3);
    // One number a point, not three.
    for (let i = 0; i < w.count; i++) w.data[i * 8 + 3] = w.data[i * 8];
    await gpu.run(pBuried, set(0), [nodeBuf, triBuf, null, p, faceBuf, out], w);
    rep.rays += n * 3;
    return out;
  };
  // Not waited for here, since much can be done without.
  const bad = (async () => {
    const deep = await buried(ptBuf, S.count, s.faces.map((_, i) => ({ first: S.first[i], count: S.first[i + 1] - S.first[i], face: i })));
    const r = Uint8Array.from(await gpu.read(deep, S.count)); gpu.free(deep);
    if (o.asVrad) r.fill(0);
    rep.buried = r.reduce((x, y) => x + y, 0); return r;
  })(); bad.catch(() => {});
  return { s, dimmed, nodes: both, nodeBuf, triBuf, faceBuf, ptBuf, pts, bad, S, R, E, W, set, buried, pipes: { pDirect, pSky, pGather, pSpread, pTally, pLeap }, roots: { world: C.root, veil: Y?.root ?? 0, sky: K.root } };
}

async function solve(gpu: Gpu, b: Bsp, s: LightScene, o: LightOptions, rep: LightReport, on: Progress, range: Range, at0: Places, input: LightInput, D0: Ready, crew: Crew): Promise<Solved> {
  const { X, Q, most, bounce } = levelOf(o), model = input.model, step = timer(rep), O = s.occluders, { S, E, W, set, buried, triBuf, faceBuf, pipes: { pDirect, pSky, pGather, pSpread, pTally, pLeap } } = D0, pts = D0.pts.slice();
  const L = [...s.lights, ...patchLights(b, s, most > 0)]; let ptBuf = D0.ptBuf, nodeBuf = D0.nodeBuf;
  if (Q.best) soften(L, O); else if (L.some((l) => l.size)) soften(L, O, false);
  const beams = L.some((l) => l.beam) ? packBeams(L, input.picture!, D0.nodes.length / 4) : null;
  if (beams) { const n = new Uint32Array(D0.nodes.length + beams.data.length); n.set(D0.nodes); n.set(beams.data, D0.nodes.length); nodeBuf = gpu.buffer(n); }
  const R: PropGlow | null = D0.R ? propGlow(b, s, L, D0.R, at0) : null;
  on('Light from lights', 0.08);
  const open = skyFrom(b, at0), units = unitsOf(at0, s, S, L, open, X), rooms = skyRooms(b, at0), boxed = rooms.cams.length ? s.faces.map((l) => { const f = s.frames[l.face]!; return (s.disps.find((x) => x.face === l.face)?.pts ?? [f.center, ...f.poly]).some((p) => rooms.inside(add(p, f.normal))); }) : [], every = [...units, ...R?.units ?? []], list = new Uint32Array(every.reduce((n, u) => n + u.near.length + u.sky.length, 0));
  const sun = L.find((l) => l.type === EMIT.sun), lights = new Float32Array(Math.max(1, L.length + (sun ? 1 : 0) + rooms.cams.length) * 20), lu = new Uint32Array(lights.buffer);
  [...L, ...(sun ? [{ ...sun, color: [255, 255, 255] as Vec3 }] : [])].forEach((l, i) => { lights.set([...l.origin, 0, ...l.color, l.spread, ...l.dir, l.stopdot, l.stopdot2, l.exponent, l.constant, l.linear, l.quadratic, l.fadeStart, l.fadeEnd, l.cap], i * 20); if (l.half) lights.set([...l.half[0], ...l.half[1]], i * 20 + 11); lu[i * 20 + 3] = beams?.at.has(l) ? 16 + beams.at.get(l)! : l.type; });
  rooms.fill(lights, lu);
  const restOf = startRest(gpu, b, s, L, at0, open, rooms, { nodes: nodeBuf, tris: triBuf, ...D0.roots, glow: Q.best ? s.luxels : undefined, lights }, { plants: plantsOf(b), range, props: o.props !== false, model, sun: Q.sun, sky: Q.sky, rays: Q.prop, strata: s.strata, old: b.version === 20, bounce, asVrad: !!o.asVrad, fine: Q.best, extras: X, beams: !!beams, shade: X.shade?.propRays ?? Q.shade }, crew);
  const out: FaceLight[] = []; let shine: Float32Array | null = null;
  {
    const dirs = new Float32Array((Q.sky + Q.sun) * 4); sphere(Q.sky).forEach((d, i) => dirs.set(d, i * 4)); sphere(Q.sun).forEach((d, i) => dirs.set(d, (Q.sky + i) * 4));
    const lightBuf = gpu.buffer(lights), dirBuf = gpu.buffer(dirs), at = new Map<Unit, [number, number]>();
    { let n = 0; for (const u of every) { const own = u.boxed ?? boxed[u.i]; list.set(rooms.mark(u.near, own), n); at.set(u, [n, n + u.near.length]); list.set(rooms.mark(u.sky, own), n + u.near.length); n += u.near.length + u.sky.length; } }
    const listBuf = gpu.buffer(list);
    /** Direct light at runs of points. Lights go in rounds, so that no one submission runs long. */
    const trace: Trace = async (p, size, runs, from, to, take) => {
      const w = new Blocks(), sky = new Blocks(), out = gpu.buffer(size);
      for (let k = 0, more = true; more; k += LAMPS) {
        more = false;
        for (const r of runs) {
          const l = r.sky ? r.u.sky : r.u.near, at0 = at.get(r.u)![r.sky ? 1 : 0], n = Math.min(r.sky ? 1 : LAMPS, l.length - k);
          if (n <= 0) continue;
          const cost = r.sky ? ROUND / 2 * (boxed[r.u.i] ? 1 : 1 + rooms.cams.length) : r.u.near.slice(k, k + n).reduce((c, i) => c + (i === L.length ? sun!.spread ? Q.sun : 1 : !L[i].spread ? 1 : L[i].type === EMIT.sun ? Q.sun : SOFT), 0) * 0.6;
          (r.sky ? sky : w).add(r.first, r.count, r.u.i, r.out, r.u.sets, cost, at0 + k, n); rep.rays += Math.round(cost * r.count * (r.sky ? Q.sky / ROUND : 1));
          if (l.length > k + n) more = true;
        }
        w.mark();
      }
      const turns = sky.count ? Q.sky / ROUND : 0, bufs = [nodeBuf, triBuf, null, p, faceBuf, out, lightBuf, listBuf, dirBuf];
      await gpu.run(pSky, Array.from({ length: turns }, (_, k) => set(Q.sky, k * ROUND, ROUND)), bufs, sky, (x) => on('Light from lights', from + (to - from) * turns * x / (turns + 1)));
      await gpu.run(pDirect, set(Q.sky, turns * ROUND, ROUND), bufs, w, (x) => on('Light from lights', from + (to - from) * (turns + x) / (turns + 1)));
      const r = await take(out); gpu.free(out);
      return r;
    };
    const whole = (n: number) => (out: GPUBuffer) => gpu.read(out, n);
    let size = 0;
    for (const u of units) { u.out = size; size += (S.first[u.i + 1] - S.first[u.i]) * u.sets * 3; }
    {
      const runs = units.map((u) => ({ u, first: S.first[u.i], count: S.first[u.i + 1] - S.first[u.i], out: u.out })), near = await trace(ptBuf, size, runs.filter((r) => r.u.near.length).map((r) => ({ ...r, sky: false })), 0.08, 0.25, whole(size));
      const sky = units.some((u) => u.sky.length) ? await trace(ptBuf, size, runs.filter((r) => r.u.sky.length).map((r) => ({ ...r, sky: true })), 0.25, 0.3, whole(size)) : null;
      if (sky) for (let i = 0; i < size; i++) near[i] += sky[i];
      for (const u of units) u.got = near.subarray(u.out, u.out + (S.first[u.i + 1] - S.first[u.i]) * u.sets * 3);
    }
    step('direct');
    let shone: Float32Array | null = null;
    if (R) {
      const near = R.runs.filter((r) => r.u.near.length), sky = R.runs.filter((r) => r.u.sky.length); shone = new Float32Array(R.count * 3);
      for (const [l, isSky] of [[near, false], [sky, true]] as const) if (l.length) (await trace(ptBuf, R.count * 3, l.map((r) => ({ ...r, sky: isSky })), 0.3, 0.3, whole(R.count * 3))).forEach((v, i) => { shone![i] += v; });
      step('light on props');
    }
    const bad = (await D0.bad).slice();
    if (Q.extra) { await refine(s, S, units, bad, pts, o.asVrad ? null : buried, trace, gpu, on); step('refine'); }
    // A place that was moved has none of it: what refine put there ends in a zero.
    const dimmed = await D0.dimmed; if (dimmed) for (let j = 0; j < S.count; j++) if (pts[j * 8 + 7]) pts[j * 8 + 7] = dimmed[j];
    if (Q.extra || dimmed) ptBuf = gpu.buffer(pts);

    const spread = spreadOf(s, S, bad, !o.asVrad); step('spread');
    const shades = X.shade ? await shadeFaces(gpu, X.shade, X.shade.faceRays ?? Q.shade, [nodeBuf, triBuf, null, ptBuf, faceBuf], s, S, set, (i) => (boxed[i] ? rooms.cams[0].scale || 1 : 1), (n) => { rep.rays += n; }) : null; if (shades) step('shade');
    // An option typed for the shading replaces this one.
    const corners = Q.best && !shades && bounce ? await shadeFaces(gpu, CORNER, Q.shade, [nodeBuf, triBuf, null, ptBuf, faceBuf], s, S, set, (i) => (boxed[i] ? rooms.cams[0].scale || 1 : 1), (n) => { rep.rays += n; }) : null; if (corners) step('corners');
    const owner = new Uint32Array(S.count); s.faces.forEach((_, i) => owner.fill(i, S.first[i], S.first[i + 1]));
    /** `start` says where each face's results begin, or -1. A neighbour's sample belongs to the neighbour's own results. */
    const sum = (got: Float32Array, start: Int32Array, i: number, sets: number) => {
      const l = s.faces[i], px = l.w * l.h, rgb = new Float32Array(px * sets * 3), { row, sample, weight } = spread;
      for (let k = 0; k < px; k++) for (let e = row[l.first + k]; e < row[l.first + k + 1]; e++) {
        const w = weight[e], j = sample[e], f = owner[j]; if (start[f] < 0) continue;
        for (let c = 0, g = start[f] + (j - S.first[f]) * sets * 3, o = k * 3; c < sets; c++, g += 3, o += px * 3) { rgb[o] += w * got[g]; rgb[o + 1] += w * got[g + 1]; rgb[o + 2] += w * got[g + 2]; }
      }
      return rgb;
    };
    if (corners) for (const u of units) { const n = u.sets * 3, k0 = S.first[u.i]; for (let j = 0; j < u.got.length; j++) u.got[j] *= 1 - TOUCH * corners[k0 + Math.floor(j / n)]; }
    const all = new Float32Array(size), starts = new Map<number, Int32Array>();
    for (const u of units) { let l = starts.get(u.style); if (!l) starts.set(u.style, l = new Int32Array(s.faces.length).fill(-1)); l[u.i] = u.out; }
    for (const u of units) all.set(u.got, u.out);
    const direct = new Map<Unit, Float32Array>();
    for (const u of units) direct.set(u, sum(all, starts.get(u.style)!, u.i, u.sets));

    const setsAt = new Uint32Array(s.faces.length + 1);
    s.faces.forEach((l, i) => { setsAt[i + 1] = setsAt[i] + (S.first[i + 1] - S.first[i]) * (l.bump ? 4 : 1) * 3; });
    let gathered: Float32Array | null = null;
    if (bounce && E.count) {
      // Only light that never changes bounces, as in vrad.
      const slots = R ? O.count : 0, D = new Float32Array((s.luxels + slots) * 4), row = new Uint32Array(s.luxels + slots + 1), part = new Uint32Array((spread.sample.length + (R?.count ?? 0)) * 2 + 2), pw = new Float32Array(part.buffer);
      for (const u of units) if (u.style === 0 || u.style === ONLY) { const l = s.faces[u.i], r = direct.get(u)!; for (let k = 0; k < l.w * l.h; k++) for (let a = 0; a < 3; a++) D[(l.first + k) * 4 + a] += r[k * 3 + a]; }
      for (let i = 0; i < spread.sample.length; i++) { part[i * 2] = spread.sample[i]; pw[i * 2 + 1] = spread.weight[i]; }
      // Props follow the luxels, one place for each triangle that stops light. Those of props take what their own sample gathers.
      row.set(spread.row); { let n = spread.sample.length; for (let i = 0; i < slots; i++) { const j = R!.at[i]; if (j >= 0) { part[n * 2] = S.count + j; pw[n * 2 + 1] = 1; n++; for (let a = 0; a < 3; a++) D[(s.luxels + i) * 4 + a] = shone![j * 3 + a]; } row[s.luxels + i + 1] = n; } }
      const litBuf = gpu.buffer(E.info), dBuf = gpu.buffer(D), now = gpu.buffer(D), rowBuf = gpu.buffer(row), partBuf = gpu.buffer(part), flat = gpu.buffer((S.count + (R?.count ?? 0)) * 6);
      const cast = async (out: GPUBuffer, rays: number, first: number, flatOnly: boolean, from: number, to: number) => {
        const w = new Blocks();
        s.faces.forEach((l, i) => w.add(S.first[i], S.first[i + 1] - S.first[i], i, flatOnly ? S.first[i] * 6 : setsAt[i] + S.first[i] * 3, !flatOnly && l.bump ? 5 : 2, 32));
        if (R && flatOnly) w.add(S.count, R.count, s.faces.length, S.count * 6, 2, 32);
        const even = latticeSet(lattice(rays, 2));
        await gpu.run(pGather, Array.from({ length: Math.ceil(rays / 32) }, (_, k) => [...set(32, k * 32, first, s.luxels), ...even]), [nodeBuf, triBuf, null, ptBuf, faceBuf, out, litBuf, now], w, (x) => on('Bounced light', from + (to - from) * x));
        rep.rays += rays * (S.count + (R && flatOnly ? R.count : 0));
      };
      rep.bounces = Math.max(rep.bounces, 1);
      const was = gpu.buffer(D.length), sums = gpu.buffer(Math.ceil(s.luxels / 4096) * 4), all = s.luxels + slots, two = (n: number, k: number) => { const u = new Uint32Array(2); u[0] = n; new Float32Array(u.buffer)[1] = k; return u; };
      const once = async (rays: number, seed: number, from: number, to: number) => { gpu.clear(flat); await cast(flat, rays, seed, true, from, to); gpu.copy(now, was, D.length); await gpu.once(pSpread, two(all, 1 / rays), [rowBuf, partBuf, flat, dBuf, now], Math.ceil(all / GROUP)); };
      // Few rays each at first, always the same ones, so that all that changes is light still on its way. Their errors cancel out over many places, so a small map needs more of them.
      const few = Math.min(Q.step, Math.max(32, Math.ceil(8e6 / S.count / 32) * 32)); let share = 0, steady = false, before = 0;
      for (let n = 0; n < most - 2; n++) {
        await once(few, 0, 0.4 + 0.17 * (1 - 0.7 ** n), 0.4 + 0.17 * (1 - 0.7 ** (n + 1)));
        await gpu.once(pTally, two(s.luxels, 0), [now, was, sums], Math.ceil(s.luxels / 4096));
        const t = await gpu.read(sums, Math.ceil(s.luxels / 4096) * 4); let total = 0, gain = 0, moved = 0;
        for (let i = 0; i < t.length; i += 4) { total += t[i]; gain += t[i + 1]; moved += t[i + 2]; }
        rep.bounces = Math.max(rep.bounces, n + 3);
        // Each bounce adds a steady share of the one before. Once that share is known, so is the sum of all that would follow.
        const r = before ? gain / before : 0; steady = n > 1 && r > 0 && r < 0.97 && Math.abs(r - share) < 0.03; if (r > 0 && r < 0.97) share = r; before = gain;
        if (moved * Math.max(1, share / (1 - share)) <= total * Q.end) break;
        // Not where a low limit on bounces would cut that sum short.
        if (steady && r ** (most - 2 - n) < Q.end) { await gpu.once(pLeap, two(all, r / (1 - r)), [now, was], Math.ceil(all / GROUP)); before = 0; }
      }
      // The last one counts most, so it gets all its rays.
      if (most > 1) await once(Q.step, 7919, 0.57, 0.6);
      gpu.free(was, sums);
      if (slots) shine = (await gpu.read(now, (s.luxels + slots) * 4)).slice(s.luxels * 4);
      step('bounces');
      const last = gpu.buffer(setsAt[s.faces.length] + S.count * 3); await cast(last, Q.rays, 4096, false, 0.6, 0.85);
      const raw = await gpu.read(last, setsAt[s.faces.length] + S.count * 3); let from = 0, to = 0; gathered = new Float32Array(setsAt[s.faces.length]);
      s.faces.forEach((l, i) => { const n = l.bump ? 12 : 3; for (let j = S.first[i]; j < S.first[i + 1]; j++) { const k = (corners ? 1 - CORNER.scale * corners[j] : 1) / (Q.rays * Math.max(1, raw[from + n] / Math.max(1e-9, raw[from + n + 1]))); for (let a = 0; a < n; a++) gathered![to++] = raw[from++] * k; from += 3; } });
      gpu.free(litBuf, dBuf, now, rowBuf, partBuf, flat, last); step('final gather');
    }
    gpu.free(lightBuf, listBuf, dirBuf); if (ptBuf !== D0.ptBuf) gpu.free(ptBuf);

    on('Writing the lightmaps', 0.86);
    const setsFrom = Int32Array.from(setsAt), many: number[] = [], own = new Map<number, Unit[]>();
    for (const u of units) { const l = own.get(u.i); if (l) l.push(u); else own.set(u.i, [u]); }
    s.faces.forEach((l, i) => {
      const sets = l.bump ? 4 : 1, px = l.w * l.h, base = gathered ? sum(gathered, setsFrom, i, sets) : new Float32Array(px * sets * 3), styles: FaceLight['styles'] = [], mine = own.get(i) ?? [];
      if (!X.bouncedOnly) for (const u of mine) if (u.style === 0 || u.style === NEVER) { const d = direct.get(u)!; for (let k = 0; k < base.length; k++) base[k] += d[k]; }
      styles.push({ style: 0, rgb: base, average: averageOf(base, px) });
      let rest = mine.filter((u) => u.style > 0 && !X.bouncedOnly).map((u) => ({ style: u.style, rgb: direct.get(u)! })).map((x) => ({ ...x, top: x.rgb.reduce((m, v) => Math.max(m, v), 0) })).filter((x) => x.top > 0);
      if (rest.length > 3) { many.push(l.face); rest = rest.sort((x, y) => y.top - x.top || x.style - y.style).slice(0, 3); }
      for (const x of rest.sort((p, q) => p.style - q.style)) styles.push({ style: x.style, rgb: x.rgb, average: averageOf(x.rgb, px) });
      const day = mine.find((u) => u.style === SUN);
      if (day && b.version === 25) { const d = direct.get(day)!, sun = new Uint8Array(px * 4); for (let k = 0; k < px; k++) sun[k * 4] = Math.min(255, Math.floor(d[k * 3])); styles[0].sun = sun; }
      out.push({ face: l.face, w: l.w, h: l.h, sets, styles });
    });
    if (shades) out.forEach((f, i) => darken(f, shades, spread, S.count, s.faces[i].first, X.shade!));
    stitch(b, s, out);
    floorLight(b, out);
    if (many.length) rep.warnings.push(`${many.length} faces are lit by more than four light styles. The dimmest were left out.`);
  }
  rep.faces = s.faces.length; rep.luxels = s.luxels; rep.lights = L.length; step('write');

  on('Light on props and in the air', 0.9);
  const flat = new Float32Array((s.luxels + (Q.best ? O.count : 0)) * 4), first = new Map(s.faces.map((l) => [l.face, l.first]));
  for (const f of out) { const r = f.styles[0].rgb, k0 = first.get(f.face)!; for (let k = 0; k < f.w * f.h; k++) for (let a = 0; a < 3; a++) flat[(k0 + k) * 4 + a] = r[k * 3 + a]; }
  if (shine) flat.set(shine, s.luxels * 4);
  const rest = await restOf({ seen: W.info(out), light: flat }, (x) => on('Light on props and in the air', 0.9 + 0.1 * x));
  if (nodeBuf !== D0.nodeBuf) gpu.free(nodeBuf); rep.props = Math.max(rep.props, rest.props); rep.vertices = Math.max(rep.vertices, rest.vertices); rep.ambient += rest.samples.length; rep.rays += Math.round(rest.rays); step('rest');
  return { faces: out, rest, lights: worldLights(L, s, at0, (n) => input.picture?.(n)?.mean) };
}

/** How far apart the samples of a face are, in units. */
const wideOf = (s: LightScene, face: number) => { const f = s.frames[face]!; return Math.sqrt(len(f.du) * len(f.dv)); };
/** How closed in each sample is, from 0 to 1. In the 3D skybox everything is small, so there it looks less far. */
async function shadeFaces(gpu: Gpu, X: Shade, rays: number, bufs: (GPUBuffer | null)[], s: LightScene, S: ReturnType<typeof sampleScene>, set: (dirs: number, first?: number) => number[], scale: (i: number) => number, count: (rays: number) => void): Promise<Float32Array> {
  const n = Math.ceil(rays / GROUP) * GROUP, w = new Blocks(), out = gpu.buffer(S.count), pipe = await gpu.pipeline(SHADE);
  s.faces.forEach((_, i) => w.add(S.first[i], S.first[i + 1] - S.first[i], i, 0, 1, GROUP, asBits(X.radius * scale(i))));
  // One number a point, not three.
  for (let i = 0; i < w.count; i++) w.data[i * 8 + 3] = w.data[i * 8];
  for (let k = 0; k < n; k += GROUP) await gpu.run(pipe, set(GROUP, k), [...bufs, out], w);
  const r = await gpu.read(out, S.count); gpu.free(out); count(n * S.count);
  return r.map((v) => v / n);
}
/** Puts the shading into a lit face. */
function darken(f: FaceLight, shade: Float32Array, spread: ReturnType<typeof spreadOf>, samples: number, first: number, X: Shade) {
  const px = f.w * f.h, k = new Float32Array(px);
  for (let i = 0; i < px; i++) { let sum = 0; for (let e = spread.row[first + i]; e < spread.row[first + i + 1]; e++) if (spread.sample[e] < samples) sum += spread.weight[e] * shade[spread.sample[e]]; k[i] = 1 - X.scale * sum; }
  if (X.show) f.styles.splice(1);
  for (const t of f.styles) { for (let i = 0; i < t.rgb.length; i++) t.rgb[i] = (X.show ? GREY : t.rgb[i]) * k[Math.floor(i / 3) % px]; t.average = averageOf(t.rgb, px); }
}

/** An entity's `_minlight` is the least light its faces get: 1 stands for 128. */
function floorLight(b: Bsp, out: FaceLight[]) {
  const M = models(b);
  for (const e of entities(b)) {
    const get = (k: string) => e.find((x) => x.key.toLowerCase() === k)?.value ?? '', least = parseFloat(get('_minlight')) * 128, m = get('classname') === 'worldspawn' ? M[0] : M[+(/^\*(\d+)$/.exec(get('model'))?.[1] ?? -1)];
    if (!(least > 0) || !m) continue;
    for (const f of out) if (f.face >= m.firstface && f.face < m.firstface + m.numfaces) { const t = f.styles[0]; for (let k = 0; k < t.rgb.length; k++) if (t.rgb[k] < least) t.rgb[k] = least; t.average = averageOf(t.rgb, f.w * f.h); }
  }
}

/** Both games hide the seam where a bumped face meets a plain one in the same plane: where their luxels line up, both get the average. A plain face counts as 0.577 of its light in each bump set. */
function stitch(b: Bsp, s: LightScene, out: FaceLight[]) {
  const world = models(b)[0], discs = new Set(s.disps.map((d) => d.face)), ways = new Map<string, FaceLight[]>(), groups: { f: FaceLight; k: number }[][] = [];
  for (const f of out) {
    const fr = s.frames[f.face]!;
    if (discs.has(f.face) || f.face < world.firstface || f.face >= world.firstface + world.numfaces) continue;
    const key = [...fr.du, ...fr.dv, ...fr.normal].map((v) => Math.round(v * 100)).join(), l = ways.get(key); if (l) l.push(f); else ways.set(key, [f]);
  }
  for (const list of ways.values()) {
    if (!list.some((f) => f.sets === 1) || !list.some((f) => f.sets > 1)) continue;
    const at = new Map<number, Map<number, { f: FaceLight; k: number }[]>>();
    for (const f of list) {
      const { org, du, dv } = s.frames[f.face]!, on = (a: number, x: number, y: number) => Math.round((org[a] + x * du[a] + y * dv[a]) * 8 + 0.1);
      for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x += y && y < f.h - 1 && x < f.w - 1 ? f.w - 1 : 1) {
        const p = on(0, x, y) * 2 ** 24 + on(1, x, y), z = on(2, x, y), e = { f, k: (y * f.w + x) * 3 }; let m = at.get(p); if (!m) at.set(p, m = new Map());
        const l = m.get(z); if (l) l.push(e); else { const n = [e]; m.set(z, n); groups.push(n); }
      }
    }
  }
  const touched = new Set<FaceLight['styles'][number]>();
  for (const l of groups) {
    if (l.length < 2) continue;
    const plain = l.filter((e) => e.f.sets === 1), bump = l.filter((e) => e.f.sets > 1);
    if (!plain.length || !bump.length) continue;
    for (const { style } of plain[0].f.styles) {
      const P = plain.map((e) => ({ e, t: e.f.styles.find((x) => x.style === style)! })), Q = bump.map((e) => ({ e, t: e.f.styles.find((x) => x.style === style)! }));
      if ([...P, ...Q].some((x) => !x.t)) continue;
      for (let c = 0; c < 3; c++) {
        const p = P.reduce((a, x) => a + x.t.rgb[x.e.k + c], 0) / P.length, q = Q.reduce((a, x) => a + x.t.rgb[x.e.k + c], 0) / Q.length;
        for (const x of P) x.t.rgb[x.e.k + c] = (p + q) / 2;
        for (const x of Q) { const px = x.e.f.w * x.e.f.h * 3; x.t.rgb[x.e.k + c] = (p + q) / 2; for (let z = 1; z < x.e.f.sets; z++) x.t.rgb[px * z + x.e.k + c] = (x.t.rgb[px * z + x.e.k + c] + p * 0.577) / 2; }
      }
      for (const x of [...P, ...Q]) touched.add(x.t);
    }
  }
  for (const f of out) for (const t of f.styles) if (touched.has(t)) t.average = averageOf(t.rgb, f.w * f.h);
}

/** How much of a full view an unlit face takes at each point, for its last number. vrad keeps such a face as one piece, however large, and works out its share of the view with an arcsine. That gives too little where an edge spans more than a right angle, as the black floor under goo does. */
async function darkness(s: LightScene, S: ReturnType<typeof sampleScene>, end: number, pts: Float32Array, crew: Crew): Promise<Float32Array | null> {
  const lit = new Set(s.faces.map((l) => l.face)), dark: { poly: Vec3[]; mid: Vec3; r2: number; n: Vec3; dist: number }[] = [];
  for (let i = 0; i < end; i++) {
    const f = s.frames[i]; if (!f || lit.has(i) || f.face.dispinfo >= 0) continue;
    const mid = [0, 1, 2].map((a) => f.poly.reduce((m, v) => m + v[a], 0) / f.poly.length) as Vec3;
    dark.push({ poly: f.poly, mid, r2: Math.max(...f.poly.map((v) => dot(sub(v, mid), sub(v, mid)))), n: f.normal, dist: dot(f.normal, f.poly[0]) });
  }
  if (!dark.length) return null;
  // Copied, since places may still be moved while this goes on.
  const at = new Uint32Array(crew.room(dark.length * 4 + 4)), first = new Uint32Array(crew.room(S.first.length * 4)), points = new Float32Array(crew.room(S.count * 32)), out = new Float32Array(crew.room(S.count * 4)).fill(1), plane = new Float64Array(crew.room(dark.length * 64));
  dark.forEach((f, i) => { at[i + 1] = at[i] + f.poly.length * 3; plane.set([...f.mid, 9 * f.r2, ...f.n, f.dist], i * 8); }); first.set(S.first); points.set(pts.subarray(0, S.count * 8));
  const poly = new Float64Array(crew.room(at[dark.length] * 8)); dark.forEach((f, i) => f.poly.forEach((v, k) => poly.set(v, at[i] + k * 3)));
  await Promise.all(pieces(first, s.faces.length, crew.width > 1 ? crew.width * 3 : 32).map(([from, to]) => crew.run('dim', { dark: { at, poly, plane }, pts: points, first, out, from, to })));
  return out;
}
/** Every lit face of the world as triangles that point out, each with its place in the lightmap and its colour. Faces of brush entities take bounced light but give none, as in vrad. Faces without a lightmap give none either, but they are here too, because vrad counts them among what a point can see. */
function emitters(s: LightScene, end: number) {
  const pos: number[] = [], uv: number[] = [], who: number[] = [], from: number[] = [], discs = new Map(s.disps.map((d) => [d.face, d]));
  s.faces.forEach((l, i) => {
    const f = s.frames[l.face]!;
    if (l.face >= end) return;
    if (l.disp >= 0) {
      const d = discs.get(l.face);
      if (!d) return;
      const n = 2 ** d.power, w = n + 1;
      for (let k = 0; k < d.tris.length; k += 3) { for (let c = 0; c < 3; c++) { const v = d.tris[k + c]; pos.push(...d.pts[v]); uv.push(v % w / n * (l.w - 1), Math.floor(v / w) / n * (l.h - 1)); } who.push(i); from.push(l.face); }
      return;
    }
    flat(f, i);
  });
  const lit = new Set(s.faces.map((l) => l.face));
  for (let i = 0; i < end; i++) { const f = s.frames[i]; if (f && !lit.has(i) && f.face.dispinfo < 0) flat(f, -1); }
  function flat(f: FaceFrame, i: number) {
    for (let k = 2; k < f.poly.length; k++) {
      let [p, q, r] = [f.poly[0], f.poly[k - 1], f.poly[k]];
      const c = dot(cross(sub(q, p), sub(r, p)), f.normal);
      if (Math.abs(c) < 1e-3) continue;
      if (c < 0) [q, r] = [r, q];
      for (const v of [p, q, r]) { pos.push(...v); uv.push(...luxelAt(f, v)); }
      who.push(i); from.push(f.index);
    }
  }
  const info = new Float32Array(who.length * 12), iu = new Uint32Array(info.buffer);
  who.forEach((i, t) => {
    if (i < 0) { iu[t * 12 + 10] = 1 | 1 << 16; info[t * 12 + 11] = 1; return; }
    const l = s.faces[i], u = t * 6, r = l.reflectivity;
    info.set([uv[u], uv[u + 1], uv[u + 2] - uv[u], uv[u + 3] - uv[u + 1], uv[u + 4] - uv[u], uv[u + 5] - uv[u + 1], r[0], r[1], r[2]], t * 12);
    iu[t * 12 + 9] = l.first; iu[t * 12 + 10] = l.w | l.h << 16;
  });
  return { pos: new Float32Array(pos), info, count: who.length, /** The face each triangle is from. */ who: from };
}
/** Marks faces that lie on something that stops light: terrain, sky, and pieces of a solid brush's side. Nothing can be seen of one unless the ray ends on it. */
function backed(O: Occluders, s: LightScene, E: ReturnType<typeof emitters>): Uint8Array {
  const out = new Uint8Array(s.frames.length), P = O.pos, sides = new Map<string, { n: Vec3; d: number; p: Vec3[] }[]>(), at = (t: number, k: number): Vec3 => [P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2]];
  const key = (n: Vec3, d: number) => `${n.map((v) => Math.round(v * 50) + 0).join()},${d}`;
  for (let t = 0; t < O.count;) {
    if (O.kind[t] === KIND.sky || O.kind[t] === KIND.disp) out[O.owner[t]] = 1;
    if (O.kind[t] !== KIND.brush) { t++; continue; }
    // Triangles of one side fan out from its first corner. They run the other way round than faces do.
    const a = at(t, 0), p = [a, at(t, 1)], e = t; let n: Vec3 = [0, 0, 0], big = 0;
    for (; t < O.count && O.kind[t] === KIND.brush && O.owner[t] === O.owner[e] && (t === e || at(t, 0).every((v, i) => v === a[i]) && at(t, 1).every((v, i) => v === p[p.length - 1][i])); t++) { p.push(at(t, 2)); const c = cross(sub(at(t, 2), a), sub(at(t, 1), a)), l = len(c); if (l > big) { big = l; n = [c[0] / l, c[1] / l, c[2] / l]; } }
    if (!big) continue;
    const d = dot(n, a), k = key(n, Math.round(d)), l = sides.get(k), x = { n, d, p }; if (l) l.push(x); else sides.set(k, [x]);
  }
  for (const i of new Set(E.who)) {
    const f = s.frames[i]!; if (out[i]) continue;
    for (let q = Math.round(f.dist) - 1; q <= Math.round(f.dist) + 1 && !out[i]; q++) for (const x of sides.get(key(f.normal, q)) ?? []) {
      if (dot(x.n, f.normal) < 0.99999 || !f.poly.every((v) => Math.abs(dot(x.n, v) - x.d) < 0.03 && x.p.every((a, j) => { const b = x.p[(j + 1) % x.p.length], e = sub(b, a), l = len(e); return l < 1e-3 || dot(cross(sub(v, a), e), x.n) / l > -0.1; }))) continue;
      out[i] = 1; break;
    }
  }
  return out;
}

/** Pairs each face with the lights that could reach it, by style. Only sure misses are left out: rays decide the rest. */
function unitsOf(vis: Places, s: LightScene, S: ReturnType<typeof sampleScene>, L: Light[], open: ReturnType<typeof skyFrom>, X: Extras = {}): Unit[] {
  const discs = new Map(s.disps.map((d) => [d.face, d])), bright = L.map((l) => Math.max(...l.color) > 0 && (l.direct || l.indirect && !l.style)), at = L.map((l) => l.type === EMIT.sun || l.type === EMIT.sky ? -1 : vis.cluster(l.origin)), out: Unit[] = [], sun = L.findIndex((l) => l.type === EMIT.sun);
  s.faces.forEach((l, i) => {
    if (S.first[i + 1] === S.first[i]) return;
    const f = s.frames[l.face]!, d = l.disp >= 0 ? discs.get(l.face) : undefined, P = d?.pts ?? f.poly, by = new Map<number, Unit>(), flat = !d && !f.vnormals;
    const lo = [0, 1, 2].map((a) => Math.min(...P.map((p) => p[a]))), hi = [0, 1, 2].map((a) => Math.max(...P.map((p) => p[a]))), c = lo.map((v, a) => (v + hi[a]) / 2) as Vec3, r = Math.hypot(hi[0] - c[0], hi[1] - c[1], hi[2] - c[2]) + 2;
    const unit = (style: number) => { let u = by.get(style); if (!u) by.set(style, u = { i, style, sets: l.bump && style !== SUN ? 4 : 1, near: [], sky: [], out: 0, got: new Float32Array(0) }); return u; };
    unit(0);
    const day = open.face(l.face);
    L.forEach((x, k) => {
      if (!bright[k]) return;
      if ((x.type === EMIT.sky || x.type === EMIT.sun) && !day) return;
      if (x.type === EMIT.sky) { unit(styleOf(x)).sky.push(k); return; }
      if (x.type === EMIT.sun) {
        if (flat && dot(f.normal, x.dir) >= 0) return;
        unit(styleOf(x)).near.push(k); if (s.strata && k === sun) unit(SUN).near.push(L.length);
        return;
      }
      if (flat && dot(f.normal, x.origin) - f.dist <= 1) return;
      const v = sub(c, x.origin), D = long(v[0], v[1], v[2]);
      if (x.type === EMIT.surface && dot(v, x.dir) + r <= 0) return;
      if (x.fadeEnd > x.fadeStart && D - r > x.fadeEnd || faint(x, D - r, X)) return;
      // A cone against a ball around the face.
      if (x.type === EMIT.spot && D > r) { const a = Math.acos(Math.max(-1, Math.min(1, dot(v, x.dir) / D))) - Math.asin(Math.min(1, r / D)); if (a > Math.acos(x.stopdot2) + 1e-3) return; }
      if (!vis.sees(at[k], l.face)) return;
      unit(styleOf(x)).near.push(k);
    });
    for (const u of by.values()) out.push(u);
  });
  return out;
}

type Trace = (p: GPUBuffer, size: number, runs: { u: Unit; first: number; count: number; out: number; sky: boolean }[], from: number, to: number, take: (out: GPUBuffer) => Promise<Float32Array>) => Promise<Float32Array>;
/** vrad's extra pass. Samples that differ from a neighbour are measured again on a 4x4 grid, 2x2 for the sky, up to four times over. Places inside walls do not count. */
async function refine(s: LightScene, S: ReturnType<typeof sampleScene>, units: Unit[], bad: Uint8Array, pts: Float32Array, buried: ((p: GPUBuffer, n: number, runs: { first: number; count: number; face: number }[]) => Promise<GPUBuffer>) | null, trace: Trace, gpu: Gpu, on: Progress) {
  const discs = new Map(s.disps.map((d) => [d.face, d])), live = units.filter((u) => s.faces[u.i].disp < 0 || s.strata).map((u) => {
    const l = s.faces[u.i], n = S.first[u.i + 1] - S.first[u.i], w = { u, grid: new Float32Array(l.w * l.h * u.sets), seen: new Uint8Array(n) };
    // vrad leaves cells alone when less than half of them is on the face.
    for (let k = 0; k < n; k++) { mark(w, k); if (!bad[S.first[u.i] + k] && areaOf(S, S.first[u.i] + k) < 0.5) w.seen[k] = 1; }
    return w;
  });
  type Work = { u: Unit; grid: Float32Array; seen: Uint8Array };
  function mark(w: Work, k: number) { const { u } = w, l = s.faces[u.i], px = l.w * l.h, c = S.at[S.first[u.i] + k]; for (let q = 0; q < u.sets; q++) { const o = (k * u.sets + q) * 3; w.grid[c + q * px] = Math.pow((u.got[o] + u.got[o + 1] + u.got[o + 2]) / 256, 1 / 2.2); } }
  const moved = new Uint8Array(S.count);
  let todo: Work[] = live, rows = new Uint32Array(7 << 14);
  for (let pass = 0; pass < 4 && todo.length; pass++) {
    const jobs: { w: Work; k: number }[] = [], next: Work[] = [];
    for (const w of todo) {
      const { u, grid, seen } = w, l = s.faces[u.i], px = l.w * l.h, base = S.first[u.i]; let any = false;
      for (let k = 0; k < seen.length; k++) {
        if (seen[k]) continue;
        const c = S.at[base + k], x = c % l.w, y = (c - x) / l.w; let g = bad[base + k] && !moved[base + k] ? 1 : 0;
        const a0 = x ? x - 1 : 0, a1 = x < l.w - 1 ? x + 1 : x, b0 = y ? y - 1 : 0, b1 = y < l.h - 1 ? y + 1 : y;
        for (let q = 0; q < u.sets && g < 0.0625; q++) { const v = grid[c + q * px]; for (let b = b0; b <= b1; b++) for (let e = b * l.w + a0 + q * px, end = e + a1 - a0; e <= end; e++) { const d = Math.abs(v - grid[e]); if (d > g) g = d; } }
        if (g >= 0.0625) { seen[k] = 1; jobs.push({ w, k }); any = true; }
      }
      if (any) next.push(w);
    }
    todo = next;
    /** Works out a stretch of places and puts it on its way to the card. */
    let to = 0, n = 0, total = 0;
    const piece = () => {
      const from = to, part: { u: Unit; first: number; count: number; out: number; sky: boolean }[] = []; let data = new Float32Array(Math.min(BIT + 32, (jobs.length - from) * 20) * 8), size = 0; n = 0;
      for (; to < jobs.length && total + n < 1 << 20 && n < BIT; to++) {
        const { w, k } = jobs[to], { u } = w, j = S.first[u.i] + k, f = s.frames[s.faces[u.i].face]!, disc = discs.get(f.index), poly = S.poly.get(j), row = (to - from) * 7;
        if (row === rows.length) { const d = new Uint32Array(rows.length * 2); d.set(rows); rows = d; }
        rows[row] = u.sets * 3; rows[row + 1] = rows[row + 4] = NONE;
        for (let sky = 0; sky < 2; sky++) {
          if (!(sky ? u.sky : u.near).length) continue;
          const m = sky ? 2 : 4, first = n;
          for (let a = 0; a < m; a++) for (let c = 0; c < m; c++) {
            const x = S.s[j] + (a - (m - 1) / 2) / m, y = S.t[j] + (c - (m - 1) / 2) / m;
            if (poly && !inside(poly, x, y)) continue;
            if ((n + 1) * 8 > data.length) { const d = new Float32Array(data.length * 2); d.set(data); data = d; }
            const o = n * 8;
            if (disc || f.vnormals) { const at = disc ? discAt(disc, f, x, y) : null, p = at ? at.pos : luxelPos(f, x, y), m = at ? at.normal : normalAt(f, p); for (let i = 0; i < 3; i++) { data[o + i] = p[i]; data[o + 4 + i] = m[i]; } }
            else { const { org, du, dv, normal } = f; data[o] = org[0] + x * du[0] + y * dv[0]; data[o + 1] = org[1] + x * du[1] + y * dv[1]; data[o + 2] = org[2] + x * du[2] + y * dv[2]; data[o + 4] = normal[0]; data[o + 5] = normal[1]; data[o + 6] = normal[2]; }
            data[o + 3] = pts[j * 8 + 3] / m; n++;
          }
          rows[row + sky * 3 + 1] = first; rows[row + sky * 3 + 2] = n - first; rows[row + sky * 3 + 3] = size;
          const e = part[part.length - 1];
          if (e && e.u === u && e.sky === !!sky && e.first + e.count === first) e.count += n - first; else if (n > first) part.push({ u, first, count: n - first, out: size, sky: !!sky });
          size += (n - first) * u.sets * 3;
        }
      }
      if (!n) return null;
      const buf = gpu.lend(data.subarray(0, n * 8)), end = to, points = n, own = rows.slice(0, (end - from) * 7);
      const got = (async () => {
        const hid = buried ? await buried(buf, points, part.map((r) => ({ first: r.first, count: r.count, face: r.u.i }))) : null;
        const got = await trace(buf, size, part, 0.3 + 0.1 * from / jobs.length, 0.3 + 0.1 * end / jobs.length, (out) => gpu.fold(out, size, hid, points, own)); gpu.free(buf); if (hid) gpu.free(hid);
        return got;
      })(); got.catch(() => {});
      return { from, end, data, got };
    };
    // At most a million places are under way. They go to the card in pieces, so that it has something to do while the next are worked out.
    while (to < jobs.length) {
      const parts: NonNullable<ReturnType<typeof piece>>[] = [], spots: { j: number; at: Float32Array }[] = [];
      for (total = 0; to < jobs.length && total < 1 << 20; total += n) { const p = piece(); if (p) parts.push(p); await breath(); gpu.check(); }
      for (const { from, end, data, got } of parts) {
        const res = await got;
        for (let i = from, o = 0; i < end; i++) {
          const { w, k } = jobs[i], { u } = w, j = S.first[u.i] + k, m = u.sets * 3, spot = res[o++]; o += m;
          if (spot < 0) continue;
          for (let z = 0; z < m; z++) u.got[k * m + z] = res[o - m + z];
          mark(w, k);
          // A cell whose middle is in a wall is good again once some of it is not. Bounced light is then measured from there.
          if (bad[j] && !moved[j]) { moved[j] = 1; bad[j] = 0; spots.push({ j, at: data.slice(spot * 8, spot * 8 + 8) }); }
        }
      }
      // The next million takes these into account, but not this one.
      for (const { j, at } of spots) pts.set(at, j * 8);
    }
  }
}
/** Places in one piece of `refine`. */
const BIT = 1 << 17;
function areaOf(S: ReturnType<typeof sampleScene>, j: number): number {
  const p = S.poly.get(j);
  if (!p) return (S.box[j * 4 + 2] - S.box[j * 4]) * (S.box[j * 4 + 3] - S.box[j * 4 + 1]);
  let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return Math.abs(a) / 2;
}
function inside(p: [number, number][], u: number, v: number): boolean {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = (b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0]); if (Math.abs(c) < 1e-5) continue; if (s && Math.sign(c) !== s) return false; s = Math.sign(c); }
  return true;
}
