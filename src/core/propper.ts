import { dispFlat, dispNormals, dispPoints, dispTris } from './disp';
import { type KV, parseKV, writeKV } from './kv';
import { add, cross, dot, lerp, mul, norm, sub, type Vec3 } from './math';
import type { Solid } from './model';
import { geoOf, uvAt } from './solid';

// Writes the files that Valve's model tool makes a model from.

export type PropKind = 'prop_static' | 'prop_dynamic' | 'prop_physics';
/** What the main process needs to make a model. */
export interface PropJob { /** Its place in the models folder, without a file type. */ name: string; ref: string; phys: string | null; pieces: number; /** The material of each name used in `ref`. */ mats: Record<string, string>; /** The brushes, to turn it back later. */ source: string }
interface Corner { p: Vec3; n: Vec3; uv: [number, number] }
const HEAD = 'version 1\nnodes\n0 "static_prop" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\n', MOST = 12000;
export const IDLE = HEAD;
/** Models may only use letters, digits and lines in their names. */
export const cleanName = (s: string) => s.toLowerCase().replace(/\\/g, '/').replace(/\.mdl$/, '').replace(/^models\//, '').split('/').map((x) => x.replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')).filter(Boolean).join('/');
const hidden = (m: string) => /^tools[\\/]/i.test(m) && !/^tools[\\/]tools(black|white)/i.test(m);

/** `size` gives how large a material's picture is. */
export function propText(solids: Solid[], origin: Vec3, size: (material: string) => [number, number]): Omit<PropJob, 'name' | 'source'> & { triangles: number } {
  const faces: { mat: string; loop: Corner[]; whole?: boolean }[] = [], near = new Map<string, { n: Vec3; group: number }[]>(), key = (p: Vec3) => p.map((x) => Math.round(x * 20)).join();
  for (const s of solids) { const g = geoOf(s); s.sides.forEach((x, i) => { if (x.smoothing && !x.disp) for (const v of g.faces[i]) (near.get(key(v)) ?? near.set(key(v), []).get(key(v))!).push({ n: g.planes[i].n, group: x.smoothing }); }); }
  for (const s of solids) {
    const g = geoOf(s), land = s.sides.some((x) => x.disp); if (!g.valid) continue;
    s.sides.forEach((x, i) => {
      const f = g.faces[i], n = g.planes[i].n; if (f.length < 3 || hidden(x.material) || (land && !x.disp)) return; const [w, h] = size(x.material), uv = (p: Vec3): [number, number] => { const q = uvAt(x, p); return [q[0] / w, q[1] / h]; };
      if (x.disp && f.length === 4) { const pts = dispPoints(x.disp, f, n), flat = dispFlat(x.disp, f), tris = dispTris(x.disp.power), ns = dispNormals(pts, tris); for (let t = 0; t < tris.length; t += 3) faces.push({ mat: x.material, whole: true, loop: [0, 1, 2].map((k) => { const v = tris[t + k]; return { p: pts[v], n: ns[v], uv: uv(flat[v]) }; }) }); return; }
      faces.push({ mat: x.material, loop: f.map((p) => { const l = x.smoothing ? near.get(key(p))!.filter((q) => q.group & x.smoothing).map((q) => q.n) : []; return { p, n: l.length > 1 ? norm(l.reduce(add, [0, 0, 0] as Vec3)) : n, uv: uv(p) }; }) });
    });
  }
  // Models are lit at their corners, so big faces are cut into smaller ones, unless that makes too many.
  let out = faces, tris = Infinity; for (const step of [64, 128, 256, 512, 0]) { out = step ? faces.flatMap((f) => (f.whole ? [f] : cut(f.loop, step).map((loop) => ({ mat: f.mat, loop })))) : faces; tris = out.reduce((n, f) => n + f.loop.length - 2, 0); if (tris <= MOST) break; }
  const names = new Map<string, string>(), nameOf = (m: string) => { const k = m.toLowerCase().replace(/\\/g, '/'), was = names.get(k); if (was) return was; const base = (k.split('/').pop() ?? k).replace(/[^a-z0-9_]+/g, '_').slice(0, 40); let n = base; for (let i = 2; [...names.values()].includes(n); i++) n = `${base}_${i}`; names.set(k, n); return n; };
  const num = (x: number) => String(Math.round(x * 1e6) / 1e6 + 0), row = (c: Corner) => { const p = turn(sub(c.p, origin)), n = turn(c.n); return `0 ${p.map(num).join(' ')} ${n.map(num).join(' ')} ${num(c.uv[0])} ${num(1 - c.uv[1])}`; };
  const fan = (mat: string, l: Corner[], way = l[0].n) => { const flip = dot(cross(sub(l[1].p, l[0].p), sub(l[2].p, l[0].p)), way) < 0, o: string[] = []; for (let i = 2; i < l.length; i++) o.push(mat, row(l[0]), row(l[flip ? i : i - 1]), row(l[flip ? i - 1 : i])); return o; };
  const ref = out.flatMap((f) => fan(nameOf(f.mat), f.loop)), phys: string[] = []; let pieces = 0;
  // Each brush is a piece of the collision. They are a hair smaller, or the tool would join the ones that touch. Corners have one direction each, or it would take every face as a piece.
  for (const s of solids) { const g = geoOf(s); if (!g.valid) continue; const c = mul(add(g.box.min, g.box.max), 0.5), small = (p: Vec3): Vec3 => p.map((x, i) => x - Math.sign(x - c[i]) * Math.min(0.04, Math.abs(x - c[i]) / 4)) as Vec3; pieces++; s.sides.forEach((_, i) => { if (g.faces[i].length > 2) phys.push(...fan('phys', g.faces[i].map((p) => ({ p: small(p), n: norm(sub(p, c)), uv: [0, 0] })), g.planes[i].n)); }); }
  const smd = (l: string[]) => `${HEAD}triangles\n${l.join('\n')}\nend\n`; return { ref: smd(ref), phys: pieces ? smd(phys) : null, pieces, mats: Object.fromEntries([...names].map(([m, n]) => [n, m])), triangles: tris };
}
/** The tool turns everything a quarter to the left, so it goes in turned to the right. */
const turn = (v: Vec3): Vec3 => [v[1], -v[0], v[2]];
/** Cuts a face along every full step of the grid. */
function cut(l: Corner[], step: number): Corner[][] {
  let out = [l];
  for (const a of [0, 1, 2]) out = out.flatMap((f) => {
    const lo = Math.min(...f.map((c) => c.p[a])), hi = Math.max(...f.map((c) => c.p[a])), r: Corner[][] = []; let rest = f;
    for (let at = (Math.floor(lo / step + 0.01) + 1) * step; at < hi - 0.5; at += step) { if (at < lo + 0.5) continue; const [low, high] = part(rest, a, at); if (low.length > 2) r.push(low); rest = high; } if (rest.length > 2) r.push(rest); return r;
  });
  return out;
}
function part(l: Corner[], a: number, at: number): [Corner[], Corner[]] {
  const low: Corner[] = [], high: Corner[] = []; l.forEach((c, i) => {
    const d = l[(i + 1) % l.length], x = c.p[a] - at, y = d.p[a] - at; if (x <= 1e-4) low.push(c); if (x >= -1e-4) high.push(c);
    if ((x < -1e-4 && y > 1e-4) || (x > 1e-4 && y < -1e-4)) { const t = x / (x - y), p = lerp(c.p, d.p, t); p[a] = at; const m: Corner = { p, n: norm(lerp(c.n, d.n, t)), uv: [c.uv[0] + (d.uv[0] - c.uv[0]) * t, c.uv[1] + (d.uv[1] - c.uv[1]) * t] }; low.push(m); high.push(m); }
  }); return [low, high];
}
/** The instructions for the tool. */
export const propQC = (j: Pick<PropJob, 'name' | 'phys' | 'pieces'>, surface: string) => `$modelname "${j.name}.mdl"\n$staticprop\n$surfaceprop "${surface.replace(/[^\w.-]/g, '') || 'default'}"\n$cdmaterials "models/${j.name}/"\n$body body "ref.smd"\n$sequence idle "idle.smd"\n${j.phys ? `$collisionmodel "phys.smd" {\n${j.pieces > 1 ? `$concave\n$maxconvexpieces ${j.pieces + 8}\n` : ''}$automass\n}\n` : ''}$keyvalues { prop_data { base "Metal.Medium" allowstatic 1 } }\n`;

/** The same material for use on a model. */
export async function modelVMT(text: string, read: (file: string) => Promise<string | null>, depth = 0): Promise<{ text: string; surface: string }> {
  const flat = async (t: string, deep: number): Promise<KV | null> => {
    const top = parseKV(t).find((k) => k.kids); if (!top || top.key.toLowerCase() !== 'patch') return top ?? null; const from = top.kids!.find((k) => k.key.toLowerCase() === 'include')?.value, base = from && deep < 8 ? await read(from.replace(/\\/g, '/')) : null, b = base ? await flat(base, deep + 1) : null; if (!b) return null;
    let kids = b.kids!; for (const g of top.kids!) if (/^(insert|replace)$/i.test(g.key)) for (const k of g.kids ?? []) kids = [...kids.filter((x) => x.key.toLowerCase() !== k.key.toLowerCase()), k]; return { ...b, kids };
  };
  // Blocks for a kind of graphics card go by the old shader's name, so what they hold moves out of them.
  const v = await flat(text, depth), all = v?.kids ?? [], cards = all.filter((k) => k.kids && /^lightmappedgeneric.*_dx9$|^lightmappedgeneric$/i.test(k.key)).sort((a, b) => a.key.length - b.key.length)[0]?.kids?.filter((k) => !k.kids) ?? [];
  const kids = [...all.filter((k) => !(k.kids && /^(lightmapped|worldvertex|worldtwotexture)/i.test(k.key)) && !cards.some((c) => c.key.toLowerCase() === k.key.toLowerCase())), ...cards], one = (k: string) => kids.find((x) => x.key.toLowerCase() === k)?.value, own = /^(unlitgeneric|vertexlitgeneric|unlittwotexture|refract|water|modulate)/i.test(v?.key ?? '');
  const drop = own ? /^%/ : one('$ssbump') === '1' ? /^(%|\$ssbump|\$bump|\$normalmap|\$basetexture2|\$blend|\$seamless|\$paint|\$model$|\$parallax|\$envmapmask2)/i : /^(%|\$ssbump|\$bumpmap2|\$basetexture2|\$blend|\$seamless|\$paint|\$model$|\$parallax|\$envmapmask2)/i;
  const top: KV = { key: own ? v!.key : 'VertexLitGeneric', kids: [...kids.filter((k) => !drop.test(k.key)), { key: '$model', value: '1' }] }; return { text: writeKV([top]).join('\n') + '\n', surface: one('$surfaceprop') ?? '' };
}
