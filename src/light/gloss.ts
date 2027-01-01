import { type Bsp, entities, faces, leafs, LUMP, models, nodes, packFaces, packTexdatas, packTexinfos, planes, texdatas, texinfos, texNames, withLumps, withPak } from '../core/bsp';
import { get as keyOf, type KV } from '../core/kv';
import { add, dot, len, mul, sub, type Vec3 } from '../core/math';
import { type Spot } from './cubes';
import { faceFrames, shiftFrame, SURF } from './luxels';

// Mallet's look lets smooth walls reflect the room they are in. In Portal 2 the black walls of test chambers reflect one stock picture that is the same everywhere, and the white tiles reflect nothing.

/** A material with its patches filled in. */
export interface GlossMaterial { shader: string; kids: KV[] }
/** How much stronger a surface reflects where it had a stock picture and where it had a cubemap already, and how strong where it had nothing. */
export const STOCK = 1.5, REAL = 1.5, TILE = 0.075;
/** What faces up more than this is a floor and stays as it is: a room reflected in it looks like water. */
const UPWARD = 0.7;
/** How much of that is left on ceilings. Their small ribs are seen from far away and at a low angle, and would flicker. */
export const ABOVE = 0.35;
/** How much brighter lamps are in what is reflected. On screen a lamp is no brighter than a white wall, but a reflection of it on a white floor would be lost then. Coloured signs glow, but light nothing. */
const GLEAM = 4;
export function gleam(glow: Float32Array): Float32Array {
  const o = new Float32Array(glow.length);
  for (let i = 0; i < glow.length; i += 3) { const top = Math.max(glow[i], glow[i + 1], glow[i + 2]), low = Math.min(glow[i], glow[i + 1], glow[i + 2]), k = top > 0 ? 1 + (GLEAM - 1) * Math.max(0, 1 - 2 * (top - low) / top) : 1; for (let a = 0; a < 3; a++) o[i + a] = glow[i + a] * k; }
  return o;
}
/** What is smooth enough to shine without having said so. */
const SMOOTH = /^(tile\/|plastic\/|props\/plasticwall|anim_wp\/framework\/backpanels)/i, ROUGH = /dirt|broken|moss|rust|concrete|grime|carpet/i;
/** Most texdatas and texinfos a map may hold. */
const DATAS = 2048, INFOS = 12288, PLAIN = SURF.SKY2D | SURF.SKY | SURF.WARP | SURF.TRANS | SURF.NODRAW | SURF.NOLIGHT;
const num = (s: string | undefined): Vec3 => { const n = (s ?? '').replace(/[[\]"{}]/g, ' ').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite); return n.length >= 3 ? [n[0], n[1], n[2]] : n.length ? [n[0], n[0], n[0]] : [1, 1, 1]; };

/** A cubemap of the map itself, or the word for one. */
const CUBE = /(^|\/)c-?\d+_-?\d+_-?\d+$|^env_cubemap$/i;
/** The material that reflects `cube`, or null for one that stays as it is. */
export function glossy(name: string, m: GlossMaterial, cube: string, /** How much light it gives back. */ bright = 1, /** How much of its reflection it keeps. */ much = 1): KV[] | null {
  if (m.shader !== 'lightmappedgeneric' || m.kids.some((x) => /^proxies$/i.test(x.key))) return null;
  const get = (k: string) => m.kids.find((x) => x.key.toLowerCase() === k && x.value !== undefined)?.value, on = (k: string) => Number(get(k) ?? 0) > 0;
  if (['$translucent', '$alphatest', '$additive', '$vertexalpha', '$selfillum', '$envmapmask', '$nodraw'].some((k) => k === '$envmapmask' ? get(k) : on(k)) || Number(get('$alpha') ?? 1) < 1 || get('$basetexture2')) return null;
  const old = get('$envmap'), real = !!old && CUBE.test(old); if (!old && (!SMOOTH.test(name) || ROUGH.test(name))) return null;
  // White tiles come clean and mouldy under names that do not tell, but the picture of a dirty one is darker.
  const clean = !old && /white_/i.test(name) ? Math.max(0, Math.min(1, (bright - 0.5) / 0.15)) : 1; if (clean < 0.1) return null;
  const own = num(get('$envmaptint')), full: Vec3 = old ? own.map((v) => Math.min(real ? 0.3 : 1, v * (real ? REAL : STOCK))) as Vec3 : [TILE * clean, TILE * clean, TILE * clean], tint = full.map((v) => v * much) as Vec3;
  const set: Record<string, string> = { $envmap: cube, $envmaptint: `[ ${tint.map((v) => Math.round(v * 1000) / 1000).join(' ')} ]`, $envmapsaturation: '1', $envmapcontrast: '0.3', $envmaplightscale: '0.35', ...(old && !real ? {} : { $fresnelreflection: '0.25' }) };
  // What a material says for HDR alone would win over what is set here.
  // The fine dimples of white tiles take the place of a reflection. Numbers are left over from tints without quotes.
  const drop = (k: string) => k in set || /^[\d.]+$/.test(k) || k.startsWith('$detail') && get('$detailblendmode') === '10';
  const kept = m.kids.filter((x) => !drop(x.key.toLowerCase())).map((x) => x.kids && /hdr/i.test(x.key) ? { ...x, kids: x.kids.filter((k) => !k.key.toLowerCase().startsWith('$envmap')) } : x).filter((x) => !x.kids || x.kids.length);
  return [...kept, ...Object.entries(set).map(([key, value]) => ({ key, value }) as KV)];
}
/** How much stronger glass reflects the room than the stock picture it came with, which is brighter than most rooms. */
export const GLASS = 1.5;
/** Glass that reflects `cube` in place of the stock picture of a black wall. Null for what is no glass, and for glass that has a cubemap or reflects nothing. */
export function glassy(name: string, m: GlossMaterial, cube: string, much = 1): KV[] | null {
  if (!/glass|window/i.test(name) || !/^(lightmappedgeneric|refract)$/.test(m.shader) || m.kids.some((x) => /^proxies$/i.test(x.key))) return null;
  const get = (k: string) => m.kids.find((x) => x.key.toLowerCase() === k && x.value !== undefined)?.value, old = get('$envmap'); if (!old || CUBE.test(old) || m.shader !== 'refract' && !(Number(get('$translucent') ?? 0) > 0)) return null;
  const set: Record<string, string> = { $envmap: cube, $envmaptint: `[ ${num(get('$envmaptint')).map((v) => Math.round(Math.min(1, v * GLASS * much) * 1000) / 1000).join(' ')} ]`, $envmapsaturation: '1' };
  return [...m.kids.filter((x) => !(x.key.toLowerCase() in set)).map((x) => x.kids && /hdr/i.test(x.key) ? { ...x, kids: x.kids.filter((k) => !k.key.toLowerCase().startsWith('$envmap')) } : x).filter((x) => !x.kids || x.kids.length), ...Object.entries(set).map(([key, value]) => ({ key, value }) as KV)];
}
/** Whether nothing solid of the world lies between two places. */
export function sightOf(b: Bsp): (a: Vec3, c: Vec3) => boolean {
  const N = nodes(b), P = planes(b), L = leafs(b);
  const go = (k: number, a: Vec3, c: Vec3): boolean => {
    for (;;) {
      if (k < 0) return !(L[-1 - k].contents & 1);
      const n = N[k], p = P[n.planenum], s = dot(p.normal, a) - p.dist, t = dot(p.normal, c) - p.dist;
      if (s >= 0 && t >= 0) k = n.children[0]; else if (s < 0 && t < 0) k = n.children[1];
      else { const m = add(a, mul(sub(c, a), s / (s - t))), side = s >= 0 ? 0 : 1; if (!go(n.children[side], a, m)) return false; k = n.children[1 - side]; a = m; }
    }
  };
  return (a, c) => go(0, a, c);
}
/** The map with materials of its own for all that shines. `write` turns a material into text. */
export function withGloss(b: Bsp, map: string, spots: Spot[], material: (name: string) => GlossMaterial | null, write: (m: GlossMaterial) => string, /** How strong it all is, 1 being usual. */ much = 1): { bsp: Bsp; surfaces: number } {
  if (!spots.length) return { bsp: b, surfaces: 0 };
  const names = texNames(b), F = faces(b), T = texinfos(b), D = texdatas(b), fr = faceFrames(b, names), clear = sightOf(b), home = `maps/${map.toLowerCase()}`;
  const cubeOf = spots.map((s) => s.file.replace(/^materials\//, '').replace(/(\.hdr)?\.vtf$/, '')), able = new Map<number, boolean>(), clearOnes = new Set<number>(), made = new Map<string, number>(), files = new Map<string, Uint8Array>(), strings: string[] = [], to = new Map<number, number>(), first = b.lumps[LUMP.TEXDATA_STRING_TABLE].data.length / 4;
  const shine = (d: number) => (D[d].reflectivity[0] + D[d].reflectivity[1] + D[d].reflectivity[2]) / 3, nameOf = (d: number) => names[d].toLowerCase().replace(/\\/g, '/'), bare = (n: string) => n.startsWith(home + '/') ? n.slice(home.length + 1).replace(/(_-?\d+){3}$/, '') : n;
  // What an entity is made of is kept around the entity's own origin.
  const M = models(b); for (const e of entities(b)) {
    const m = M[Number(/^\*(\d+)$/.exec(keyOf(e, 'model') ?? '')?.[1] ?? NaN)], at = (keyOf(e, 'origin') ?? '').trim().split(/\s+/).map(Number); if (!m || at.length !== 3 || !at.every(Number.isFinite)) continue;
    for (let i = m.firstface; i < m.firstface + m.numfaces; i++) if (fr[i]) shiftFrame(fr[i]!, at as Vec3);
  }
  // Neighbours that reflect different spots show a hard edge between them, so all that touches on one plane shares a cubemap.
  interface Piece { i: number; low: Vec3; high: Vec3; mid: Vec3; area: number; of: number }
  const flat = new Map<string, Piece[]>();
  F.forEach((f, i) => {
    const t = T[f.texinfo], g = fr[i]; if (!t || t.texdata < 0 || f.dispinfo >= 0 || !g || g.poly.length < 3 || t.flags & (SURF.SKY2D | SURF.SKY | SURF.WARP | SURF.NODRAW)) return;
    if (g.normal[2] > UPWARD) return;
    let ok = able.get(t.texdata); if (ok === undefined) { const m = material(nameOf(t.texdata)); const n = bare(nameOf(t.texdata)), glass = !!m && !!glassy(n, m, ''); if (glass) clearOnes.add(t.texdata); able.set(t.texdata, ok = glass || !!m && !!glossy(n, m, '', shine(t.texdata))); } if (!ok || t.flags & PLAIN && !clearOnes.has(t.texdata)) return;
    const side = (pick: (...n: number[]) => number) => [0, 1, 2].map((a) => pick(...g.poly.map((p) => p[a]))) as Vec3, low = side(Math.min), high = side(Math.max), k = [...g.normal.map((v) => Math.round(v * 500)), Math.round(g.dist)].join(), l = flat.get(k) ?? [];
    l.push({ i, low, high, mid: add(mul(g.poly.reduce((a, p) => add(a, p), [0, 0, 0] as Vec3), 1 / g.poly.length), mul(g.normal, 2)), area: Math.max(1, f.area), of: l.length }); flat.set(k, l);
  });
  const chosen: { i: number; k: number }[] = [];
  for (const l of flat.values()) {
    const root = (x: number): number => { while (l[x].of !== x) x = l[x].of = l[l[x].of].of; return x; };
    for (let x = 1; x < l.length; x++) for (let y = 0; y < x; y++) if ([0, 1, 2].every((a) => l[x].low[a] < l[y].high[a] + 1 && l[y].low[a] < l[x].high[a] + 1)) l[root(x)].of = root(y);
    const groups = new Map<number, Piece[]>(); l.forEach((p, x) => { const r = root(x); groups.set(r, [...groups.get(r) ?? [], p]); });
    for (const group of groups.values()) {
      const n = fr[group[0].i]!.normal, big = [...group].sort((x, y) => y.area - x.area).slice(0, 24); let k = -1, least = Infinity;
      // One that cannot see the wall, or lies behind it, only counts when there is no other.
      spots.forEach((s, q) => { let v = 0; for (const p of big) { const d = sub(s.at, p.mid); v += p.area * len(d) * (dot(n, d) <= 0 ? 100 : 1); if (v >= least) return; } v += big.reduce((a, p) => a + (clear(p.mid, s.at) ? 0 : p.area * len(sub(s.at, p.mid)) * 3), 0); if (v < least) { least = v; k = q; } });
      for (const p of group) chosen.push({ i: p.i, k });
    }
  }
  chosen.sort((x, y) => x.i - y.i).forEach(({ i, k: at }) => {
    const f = F[i], t = T[f.texinfo], above = fr[i]!.normal[2] < -0.7, from = nameOf(t.texdata), best = { k: at };
    const key = `${t.texdata},${best.k},${above}`; let d = made.get(key);
    if (d === undefined) {
      if (D.length >= DATAS) return;
      const name = `${home}/${bare(from)}_${spots[best.k].at.map(Math.trunc).join('_')}_g${above ? 'c' : ''}`, m = material(from)!;
      d = D.length; made.set(key, d); D.push({ ...D[t.texdata], name: first + strings.length }); strings.push(name); files.set(`materials/${name}.vmt`, new TextEncoder().encode(write({ shader: m.shader, kids: clearOnes.has(t.texdata) ? glassy(bare(from), m, cubeOf[best.k], much)! : glossy(bare(from), m, cubeOf[best.k], shine(t.texdata), (above ? ABOVE : 1) * much)! })));
    }
    to.set(i, d);
  });
  if (!to.size) return { bsp: b, surfaces: 0 };
  // The faces of the two ranges may lie on grids of their own, so each keeps its texinfo and only wears another material.
  const infos = new Map<string, number>(), dress = (lump: number) => {
    const l = faces(b, lump); if (!l.length) return {};
    l.forEach((f, i) => { const d = to.get(i); if (d === undefined) return; const k = `${f.texinfo},${d}`; let n = infos.get(k); if (n === undefined) { if (T.length >= INFOS) return; n = T.length; infos.set(k, n); T.push({ ...T[f.texinfo], texdata: d }); } f.texinfo = n; });
    return { [lump]: { data: packFaces(b, l, b.lumps[lump].data), version: b.lumps[lump].version } };
  };
  const dressed = { ...dress(LUMP.FACES), ...dress(LUMP.FACES_HDR) }, table = b.lumps[LUMP.TEXDATA_STRING_TABLE].data, text = b.lumps[LUMP.TEXDATA_STRING_DATA].data, more = new TextEncoder().encode(strings.map((x) => x + '\0').join('')), at = new Int32Array(strings.length); let o = text.length; strings.forEach((x, i) => { at[i] = o; o += x.length + 1; });
  const join = (x: Uint8Array, y: Uint8Array) => { const r = new Uint8Array(x.length + y.length); r.set(x); r.set(y, x.length); return r; };
  const out = withLumps(b, { ...dressed, [LUMP.TEXINFO]: { data: packTexinfos(T) }, [LUMP.TEXDATA]: { data: packTexdatas(D) }, [LUMP.TEXDATA_STRING_DATA]: { data: join(text, more) }, [LUMP.TEXDATA_STRING_TABLE]: { data: join(table, new Uint8Array(at.buffer)) } });
  return { bsp: withPak(out, [...files].map(([name, data]) => ({ name, data }))), surfaces: to.size };
}
