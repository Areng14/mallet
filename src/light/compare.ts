import { ambientIndex, ambientSamples, type Bsp, faces, fromRGBE, leafs, LUMP, readPak, texinfos, texNames, vertNormalIndices, vertNormals, worldLights } from '../core/bsp';
import { hasLight, type Range, readLight } from './lightmap';

// Scores one map's lighting against another's, in linear light. `want` is Valve's.

export interface FaceScore { face: number; tex: string; luxels: number; mean: number; median: number; p95: number; bias: number; bump: number; missing: number[]; extra: number[] }
export interface Score {
  range: Range; faces: FaceScore[]; skipped: string[];
  /** Over all luxels of all shared faces: error against the brighter of Valve's value and `floor`. */
  median: number; p95: number; mean: number; bias: number;
  /** Total error over total light, which dark luxels cannot upset. */
  weighted: number; luxels: number; styles: { style: number; weighted: number; bias: number }[];
}
const lum = (a: Float32Array, k: number) => (a[k] + a[k + 1] + a[k + 2]) / 3;
const at = (a: Float32Array, q: number) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))] : 0;

/** `floor` is the light below which errors count as absolute; 255 is a white surface at full light, so 1 is close to black. */
export function compareLight(have: Bsp, want: Bsp, range: Range = hasLight(want, 'hdr') ? 'hdr' : 'ldr', floor = 1): Score {
  if (!hasLight(want, range)) throw new Error(`The reference map has no ${range.toUpperCase()} lighting.`);
  if (!hasLight(have, range)) throw new Error(`The map to score has no ${range.toUpperCase()} lighting.`);
  if (faces(have).length !== faces(want).length) throw new Error('The maps have different faces. Light both from the same vbsp output.');
  const A = new Map(readLight(have, range).map((f) => [f.face, f])), W = readLight(want, range), T = texinfos(want), names = texNames(want), F = faces(want), skipped: string[] = [], out: FaceScore[] = [];
  const all: Float32Array[] = [], total = new Map<number, { e: number; a: number; w: number }>();
  let bias = 0, n = 0, sum = 0;
  for (const w of W) {
    const a = A.get(w.face);
    if (!a) { skipped.push(`Face ${w.face} is unlit.`); continue; }
    A.delete(w.face);
    if (a.w !== w.w || a.h !== w.h || a.sets !== w.sets) { skipped.push(`Face ${w.face} has another size.`); continue; }
    const ids = [...new Set([...w.styles, ...a.styles].map((s) => s.style))], px = w.w * w.h, err = new Float32Array(px * w.sets * ids.length);
    let e = 0, d = 0, light = 0, be = 0, bl = 0, i = 0;
    for (const id of ids) {
      const x = a.styles.find((s) => s.style === id)?.rgb, y = w.styles.find((s) => s.style === id)?.rgb;
      let t = total.get(id); if (!t) total.set(id, t = { e: 0, a: 0, w: 0 });
      for (let k = 0; k < px * w.sets; k++) {
        const p = x ? lum(x, k * 3) : 0, q = y ? lum(y, k * 3) : 0, g = Math.abs(p - q);
        err[i++] = g / Math.max(floor, q); e += g; d += p - q; light += q; t.e += g; t.a += p; t.w += q;
        if (k >= px) { be += g; bl += q; }
      }
    }
    for (const v of err) sum += v;
    n += err.length; bias += d; all.push(err);
    const s = err.slice().sort(), l = Math.max(light, floor * err.length);
    out.push({ face: w.face, tex: names[T[F[w.face].texinfo].texdata] ?? '', luxels: px, mean: e / l, median: at(s, 0.5), p95: at(s, 0.95), bias: d / l, bump: w.sets > 1 ? be / Math.max(bl, floor * px * 3) : 0, missing: w.styles.filter((x) => !a.styles.some((y) => y.style === x.style)).map((x) => x.style), extra: a.styles.filter((x) => !w.styles.some((y) => y.style === x.style)).map((x) => x.style) });
  }
  for (const f of A.keys()) skipped.push(`Face ${f} is lit but should not be.`);
  const flat = new Float32Array(n); let o = 0;
  for (const x of all) { flat.set(x, o); o += x.length; }
  flat.sort();
  const light = [...total.values()].reduce((s, t) => s + t.w, 0), e = [...total.values()].reduce((s, t) => s + t.e, 0);
  return { range, faces: out, skipped, median: at(flat, 0.5), p95: at(flat, 0.95), mean: n ? sum / n : 0, bias: light ? bias / light : 0, weighted: light ? e / light : 0, luxels: n, styles: [...total].sort((x, y) => x[0] - y[0]).map(([style, t]) => ({ style, weighted: t.e / Math.max(1e-9, t.w), bias: (t.a - t.w) / Math.max(1e-9, t.w) })) };
}

const pc = (x: number) => `${(x * 100).toFixed(2)}%`;
/** The score as text, worst faces first. */
export function describe(s: Score, worst = 20): string {
  const by = [...s.faces].sort((a, b) => b.mean * b.luxels - a.mean * a.luxels), f = s.faces.map((x) => x.mean).sort((a, b) => a - b);
  return [`${s.range.toUpperCase()}: ${s.faces.length} faces, ${s.luxels} light values compared, bump sets included`, `Luxel error: median ${pc(s.median)}, 95th percentile ${pc(s.p95)}, mean ${pc(s.mean)}`, `Face error: median ${pc(f[f.length >> 1] ?? 0)}, 95th percentile ${pc(f[Math.floor(f.length * 0.95)] ?? 0)}`, `Total error over total light ${pc(s.weighted)}, bias ${pc(s.bias)}`,
    ...(s.styles.length > 1 ? s.styles.slice(0, 40).map((x) => `  Style ${x.style}: error ${pc(x.weighted)}, bias ${pc(x.bias)}`) : []), ...(s.skipped.length ? [`Not compared: ${s.skipped.length}. ${s.skipped.slice(0, 3).join(' ')}`] : []),
    ...(worst ? ['Worst faces:', ...by.slice(0, worst).map((x) => `  ${String(x.face).padStart(6)} ${String(x.luxels).padStart(6)} luxels  mean ${pc(x.mean)}  median ${pc(x.median)}  p95 ${pc(x.p95)}  bias ${pc(x.bias)}${x.missing.length ? `  missing styles ${x.missing}` : ''}${x.extra.length ? `  extra styles ${x.extra}` : ''}  ${x.tex}`)] : [])].join('\n');
}

export interface RestScore { /** Baked vertices of props: files on both sides, files on one side only, then the error. */ props: { both: number; missing: number; extra: number; vertices: number; weighted: number; bias: number; median: number; p95: number }; sun: { weighted: number; bias: number } | null; ambient: { leaves: number; samples: [number, number]; weighted: number; bias: number; median: number; p95: number } | null; lights: { count: [number, number]; same: number; order: boolean; worst: string[] }; normals: { off: number; most: number } }
/** Scores what is not a lightmap: baked props, the colours of the air (as the engine mixes them, at both maps' places) and the light lump. */
export function compareRest(have: Bsp, want: Bsp, range: Range = hasLight(want, 'hdr') ? 'hdr' : 'ldr', floor = 1): RestScore {
  const tally = (f: number) => { const e: number[] = []; let d = 0, a = 0, w = 0; return { add(x: number, y: number) { e.push(Math.abs(x - y) / Math.max(f, y)); d += Math.abs(x - y); a += x; w += y; }, get() { e.sort((p, q) => p - q); return { weighted: d / Math.max(1e-9, w), bias: (a - w) / Math.max(1e-9, w), median: e[e.length >> 1] ?? 0, p95: e[Math.floor(e.length * 0.95)] ?? 0 }; }, n: () => e.length }; };
  const name = range === 'hdr' ? /^sp_hdr_\d+\.vhv$/ : /^sp_\d+\.vhv$/, pak = (b: Bsp) => new Map(readPak(b).filter((f) => name.test(f.name)).map((f) => [f.name, f.data])), A = pak(have), W = pak(want), size = want.version === 25 ? 12 : 4, P = tally(floor), S = tally(0.02), lin = (v: number) => (v / 127.5) ** 2.2 * 255;
  let both = 0;
  for (const [k, w] of W) {
    const a = A.get(k), v = new DataView(w.buffer, w.byteOffset, w.byteLength);
    if (!a || a.length !== w.length) continue;
    both++;
    const n = v.getInt32(16, true), first = v.getInt32(48, true);
    for (let i = 0; i < n * size; i += 4) { const q = first + i; P.add((lin(a[q]) + lin(a[q + 1]) + lin(a[q + 2])) / 3, (lin(w[q]) + lin(w[q + 1]) + lin(w[q + 2])) / 3); if (size === 12) S.add(a[q + 3] / 255, w[q + 3] / 255); }
  }
  const hdr = range === 'hdr', [ix, al, wl] = hdr ? [LUMP.LEAF_AMBIENT_INDEX_HDR, LUMP.LEAF_AMBIENT_LIGHTING_HDR, LUMP.WORLDLIGHTS_HDR] : [LUMP.LEAF_AMBIENT_INDEX, LUMP.LEAF_AMBIENT_LIGHTING, LUMP.WORLDLIGHTS], L = leafs(want);
  const air = (b: Bsp) => { const I = ambientIndex(b, ix), S = ambientSamples(b, al); return I.map((x, i) => Array.from({ length: L[i].contents & 1 ? 0 : x.count }, (_, k) => { const s = S[x.first + k], c = Uint8Array.from(s.cube); return { p: s.pos.map((v, a) => L[i].mins[a] + (L[i].maxs[a] - L[i].mins[a]) * v / 255), c: [0, 1, 2, 3, 4, 5].flatMap((q) => fromRGBE(c, q * 4)) }; })); };
  const X = air(have), Y = air(want), Z = tally(floor / 255), mix = (l: { p: number[]; c: number[] }[], p: number[]) => { const g = new Array<number>(18).fill(0); let t = 0; for (const s of l) { const w = 1 / (Math.hypot(s.p[0] - p[0], s.p[1] - p[1], s.p[2] - p[2]) ** 2 + 1); t += w; s.c.forEach((v, k) => { g[k] += v * w; }); } return g.map((v) => v / t); };
  let leaves = 0;
  Y.forEach((y, i) => { const x = X[i]; if (!x.length || !y.length || L[i].cluster < 0) return; leaves++; for (const s of [...x, ...y]) { const p = mix(x, s.p), q = mix(y, s.p); for (let k = 0; k < 18; k += 3) Z.add((p[k] + p[k + 1] + p[k + 2]) / 3, (q[k] + q[k + 1] + q[k + 2]) / 3); } });
  const la = worldLights(have, wl), lw = worldLights(want, wl), keys = ['origin', 'intensity', 'normal', 'shadowOffset', 'cluster', 'type', 'mode', 'style', 'stopdot', 'stopdot2', 'exponent', 'radius', 'constant', 'linear', 'quadratic', 'flags', 'texinfo', 'owner'] as const, off = (x: number | number[], y: number | number[]): boolean => Array.isArray(x) ? x.some((v, i) => off(v, (y as number[])[i])) : Math.abs(x - (y as number)) > Math.max(1e-3, Math.abs(y as number) * 5e-3);
  const bad = new Map<string, number>(); let same = 0;
  lw.forEach((w, i) => { const a = la[i]; if (!a) return; const k = keys.filter((n) => off(a[n], w[n])); if (!k.length) same++; for (const n of k) bad.set(n, (bad.get(n) ?? 0) + 1); });
  const na = vertNormals(have), nw = vertNormals(want), ia = vertNormalIndices(have), iw = vertNormalIndices(want); let most = 0, wrong = ia.length === iw.length ? 0 : Infinity;
  if (!wrong) for (let i = 0; i < iw.length; i++) { const d = Math.hypot(...[0, 1, 2].map((a) => na[ia[i] * 3 + a] - nw[iw[i] * 3 + a])); most = Math.max(most, d); if (d > 0.01) wrong++; }
  return { props: { both, missing: W.size - both, extra: A.size - both, vertices: P.n(), ...P.get() }, sun: size === 12 && [...W].length ? S.get() : null, ambient: leaves ? { leaves, samples: [ambientSamples(have, al).length, ambientSamples(want, al).length], ...Z.get() } : null, lights: { count: [la.length, lw.length], same, order: la.length === lw.length && la.every((a, i) => !off(a.origin, lw[i].origin)), worst: [...bad].map(([k, n]) => `${k} ${n}`) }, normals: { off: wrong, most } };
}
export const describeRest = (r: RestScore): string => [
  `Props: ${r.props.both} files on both sides, ${r.props.missing} missing, ${r.props.extra} extra, ${r.props.vertices} colours: error ${pc(r.props.weighted)}, bias ${pc(r.props.bias)}, median ${pc(r.props.median)}, 95th percentile ${pc(r.props.p95)}${r.sun ? `; sun error ${pc(r.sun.weighted)}, bias ${pc(r.sun.bias)}` : ''}`,
  r.ambient ? `Air: ${r.ambient.leaves} leaves, ${r.ambient.samples[0]} samples against ${r.ambient.samples[1]}: error ${pc(r.ambient.weighted)}, bias ${pc(r.ambient.bias)}, median ${pc(r.ambient.median)}, 95th percentile ${pc(r.ambient.p95)}` : 'Air: nothing to compare',
  `Lights: ${r.lights.count[0]} against ${r.lights.count[1]}, ${r.lights.same} the same, ${r.lights.order ? 'same order' : 'different order'}${r.lights.worst.length ? `; differing fields: ${r.lights.worst.join(', ')}` : ''}`, `Vertex normals: ${r.normals.off} differ, by ${r.normals.most.toFixed(4)} at most`].join('\n');
