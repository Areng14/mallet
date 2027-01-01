import { brushes, type Bsp, brushSides, dispInfos, dispVerts, edges, entities, faces, leafBrushes, leafs, LUMP, models, nodes, type PakFile, planes, readBSP, readPak, staticProps, surfedges, texinfos, texNames, vertexes } from './bsp';
import { newEntity } from './doc';
import { get, type KV, parseKV } from './kv';
import { add, cross, dot, len, mul, num, parseVec, sub, type Vec3, vecStr } from './math';
import { type Entity, type Output, type Side, type Solid, WORLD } from './model';
import { CONTENTS } from './mbsp';
import { type Plane, clipPoly, fixAxes, geoOf, hullSolid, makeSolid, newSide, planePoints, planeQuad, worldAxes } from './solid';
import { blankMeta, type MapData } from './vmf';

// Turns a compiled map back into one that can be edited. Brushes, entities and props come back as they were. What compiling throws away, such as hints, groups and instances, is gone.

export interface Opened { data: MapData; /** Files that were packed into the map, without the ones compiling made. */ files: PakFile[]; /** What could not be brought back, in plain words. */ lost: string[] }
const NODRAW = 'TOOLS/TOOLSNODRAW', ESC = '\x1b', THICK = 16;
const text = (d: Uint8Array) => new TextDecoder('latin1').decode(d);
/** Compiling makes copies of materials that reflect their own room, and water that knows its depth. This gives the name the map maker used. */
export function plainNames(pak: PakFile[]): (name: string) => string {
  const made = new Map(pak.filter((f) => f.method === 0 && /^materials\/maps\/.*\.vmt$/.test(f.name)).map((f) => [f.name.slice(10, -4), f]));
  const plain = (name: string, deep = 0): string => {
    const k = name.toLowerCase().replace(/\\/g, '/'); if (!k.startsWith('maps/') || deep > 6) return name;
    const f = made.get(k), top = f && parseKV(text(f.data)).find((x) => x.kids), from = top?.key.toLowerCase() === 'patch' ? get(top.kids, 'include') : undefined;
    if (from) return plain(from.replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.vmt$/i, ''), deep + 1);
    const bare = /^maps\/[^/]+\/(.+?)(?:(?:_-?\d+){3}(?:_gc?)?|_depth_-?\d+|_wvt_patch)$/.exec(k)?.[1]; return bare ? plain(bare, deep + 1) : name;
  };
  return plain;
}
/** What compiling put into the map by itself. */
const MADE = /^(materials\/maps\/|maps\/[^/]+\.(ain|nav)$|sp_(hdr_)?\d+\.vhv|cubemap|scripts\/soundscapes_manifest|maps\/.*_manifest)/;
const near = (x: number) => { const r = Math.round(x); return Math.abs(r - x) < 0.015 ? r + 0 : Math.round(x * 1e4) / 1e4 + 0; };
const noDraw = (pts: [Vec3, Vec3, Vec3]): Side => newSide(pts, NODRAW);

/** A flat piece of a map as a brush behind it. `poly` is counter-clockwise from the front. */
function slab(poly: Vec3[], n: Vec3, deep: number, front: (pts: [Vec3, Vec3, Vec3]) => Side): Solid {
  const back = poly.map((p) => sub(p, mul(n, deep))), sides: Side[] = [front([poly[2], poly[1], poly[0]]), noDraw([back[0], back[1], back[2]])];
  poly.forEach((p, i) => { const j = (i + 1) % poly.length; sides.push(noDraw([p, poly[j], back[j]])); });
  return makeSolid(sides);
}

export function openBSP(file: Uint8Array): Opened {
  const b = readBSP(file), lost: string[] = [], P = planes(b), T = texinfos(b), F = faces(b), sides = brushSides(b), all = brushes(b), M = models(b), pak = readPak(b), plain = plainNames(pak), names = texNames(b).map((n) => plain(n).replace(/\\/g, '/').toUpperCase());
  const ents = entities(b), world = ents[0] ?? []; if (get(world, 'no_decomp') === '1') throw new Error('The author of this map asked for it not to be opened for editing.');
  let id = 1; const objects: (Solid | Entity)[] = []; let uid = 1;
  const put = <O extends Solid | Entity>(o: O, parent = WORLD): O => { const q = (o.kind === 'solid' ? { ...o, uid: uid++, id: ++id, parent } : { ...o, uid: uid++, id: o.id || ++id }) as O; objects.push(q); return q; };

  // Which brushes belong to which entity.
  const N = nodes(b), L = leafs(b), LB = leafBrushes(b), owner = new Int32Array(all.length).fill(-1);
  for (let m = M.length - 1; m >= 0; m--) { const todo = [M[m].headnode]; while (todo.length) { const k = todo.pop()!; if (k < 0) { const l = L[-1 - k]; for (let i = 0; l && i < l.numbrushes; i++) { const x = LB[l.firstbrush + i]; if (owner[x] < 0) owner[x] = m; } } else if (N[k]) todo.push(...N[k].children); } }
  const shift = new Map<number, Vec3>(); for (const e of ents) { const m = /^\*(\d+)$/.exec(get(e, 'model') ?? ''); if (m) shift.set(Number(m[1]), parseVec(get(e, 'origin'))); }

  /** The look of a side, as the map has it. */
  const look = (pts: [Vec3, Vec3, Vec3], texinfo: number, at: Vec3): Side => {
    const t = T[texinfo]; if (!t || !names[t.texdata]) return noDraw(pts);
    const axis = (v: number[], back: Vec3) => { const a: Vec3 = [v[0], v[1], v[2]], l = len(a); return l > 1e-6 && Number.isFinite(l) ? { axis: a.map((x) => near6(x / l)) as Vec3, scale: near6(1 / l), shift: near(v[3] - dot(a, at)) } : { axis: back, scale: 0.25, shift: 0 }; };
    const s = noDraw(pts), n = geoNormal(pts), [u, v] = worldAxes(n), g = len([t.light[0], t.light[1], t.light[2]]);
    return { ...s, material: names[t.texdata], u: axis(t.tex.slice(0, 4), u), v: axis(t.tex.slice(4, 8), v), lightmap: g > 1e-6 && Number.isFinite(1 / g) ? Math.max(1, Math.round(1 / g)) : 16 };
  };
  const loopOf = (() => { const V = vertexes(b), E = edges(b), S = surfedges(b); return (f: (typeof F)[number], at: Vec3): Vec3[] => Array.from({ length: f.numedges }, (_, i) => { const e = S[f.firstedge + i], v = e >= 0 ? E[e * 2] : E[-e * 2 + 1]; return [V[v * 3] + at[0], V[v * 3 + 1] + at[1], V[v * 3 + 2] + at[2]] as Vec3; }); })();

  /** Sides by plane, to find the one a face was cut from. */
  const byPlane = new Map<number, { plane: number; texinfo: number; side: Side; poly: Vec3[]; n: Vec3 }[]>();
  const solids = new Map<number, Solid>(); let broken = 0;
  all.forEach((q, i) => {
    const at = shift.get(owner[i]) ?? [0, 0, 0] as Vec3, cut = (ps: Plane[]) => ps.map((p, j) => ps.reduce((poly, o, k) => (k === j || !poly.length ? poly : clipPoly(poly, o, 1e-3)), planeQuad(p)));
    let l = sides.slice(q.firstside, q.firstside + q.numsides).filter((s) => !s.bevel), ps: Plane[] = l.map((s) => ({ n: P[s.planenum].normal, d: P[s.planenum].dist + dot(P[s.planenum].normal, at) })), polys = cut(ps);
    // Planes added for the game's collision only touch an edge. Not all of them are marked.
    const real = polys.map((p) => broad(p)); if (real.includes(false)) { l = l.filter((_, j) => real[j]); ps = ps.filter((_, j) => real[j]); polys = cut(ps); }
    // Valve's compiler leaves any texture on sides nobody sees. A clip one there would turn a wall into something that no longer closes the map.
    const wall = (q.contents & CONTENTS.solid) !== 0 && !(q.contents & (CONTENTS.playerclip | CONTENTS.monsterclip)) && owner[i] === 0, seen = (pts: [Vec3, Vec3, Vec3], t: number): Side => { const s = look(pts, t, at); return wall && /^TOOLS\/TOOLS(\w*CLIP\w*|TRIGGER|HINT|SKIP|ORIGIN|AREAPORTAL)$/.test(s.material) ? noDraw(pts) : s; };
    const made: { side: Side; s: (typeof l)[number]; poly: Vec3[]; n: Vec3 }[] = [];
    const build = (tidy: (x: number) => number) => { made.length = 0; l.forEach((s, j) => { const poly = clean(polys[j].map((p) => p.map(tidy) as Vec3)); if (poly.length < 3) return; const pts = planePoints(poly); made.push({ side: { ...straight(seen(level(ps[j].n) || pts.every((p) => p.every(Number.isInteger) && Math.abs(dot(p, ps[j].n) - ps[j].d) < 5e-3) ? pts : far(ps[j], poly), s.texinfo), ps[j].n), id: ++id }, s, poly, n: ps[j].n }); }); return makeSolid(made.map((m) => m.side)); };
    let solid = build(near); if (!geoOf(solid).valid) solid = build((x) => x); if (!geoOf(solid).valid) { const s = hullSolid(welded(polys.flat()), solid); if (!s) { broken++; return; } solid = { ...s, sides: s.sides.map((x) => ({ ...x, id: ++id })) }; made.length = 0; geoOf(solid).faces.forEach((poly, j) => { const n = geoOf(solid).planes[j].n, k = ps.reduce((a, p, m) => (dot(p.n, n) > dot(ps[a].n, n) ? m : a), 0); made.push({ side: solid.sides[j], s: l[k], poly, n }); }); }
    solids.set(i, solid); for (const m of made) { const r = { plane: m.s.planenum, texinfo: m.s.texinfo, side: m.side, poly: m.poly, n: m.n }, k = byPlane.get(r.plane); if (k) k.push(r); else byPlane.set(r.plane, [r]); }
  });
  if (broken) lost.push(broken === 1 ? 'One brush could not be rebuilt.' : `${broken} brushes could not be rebuilt.`);

  // Faces know their smoothing and which overlays lie on them.
  const from: (Side | undefined)[] = new Array(F.length);
  M.forEach((m, k) => { const at = shift.get(k) ?? [0, 0, 0] as Vec3; for (let i = m.firstface; i < m.firstface + m.numfaces; i++) {
    const f = F[i]; if (!f || f.dispinfo >= 0) continue; const l = loopOf(f, at); if (!l.length) continue; const c = mul(l.reduce(add, [0, 0, 0] as Vec3), 1 / l.length), on = (byPlane.get(f.planenum) ?? byPlane.get(f.planenum ^ 1) ?? []).filter((r) => within(c, r.poly, r.n)), r = on.find((x) => x.texinfo === f.texinfo) ?? on[0];
    if (r) { from[i] = r.side; r.side.smoothing = f.smoothing; }
  } });

  // Terrain keeps only its front, so it gets a thin brush of its own.
  const verts = dispVerts(b);
  dispInfos(b).forEach((d, i) => {
    const at = F.findIndex((f) => f.dispinfo === i), f = F[d.face]?.dispinfo === i ? F[d.face] : F[at], k = f ? F.indexOf(f) : -1; if (!f || f.numedges !== 4) { lost.push('A piece of terrain could not be rebuilt.'); return; }
    const n = P[f.planenum].normal, poly = loopOf(f, [0, 0, 0]).map((p) => p.map(near) as Vec3).reverse(), count = (2 ** d.power + 1) ** 2, l = verts.slice(d.firstVert, d.firstVert + count), zero = (): Vec3[] => Array.from({ length: count }, () => [0, 0, 0] as Vec3);
    const s = slab(poly, n, THICK, (pts) => ({ ...look(pts, f.texinfo, [0, 0, 0]), id: ++id })), front = s.sides[0];
    front.disp = { power: d.power, start: d.start.map(near) as Vec3, elevation: 0, subdiv: 0, flags: '0', normals: l.map((v) => v.vec.map(near6) as Vec3), distances: l.map((v) => near6(v.dist)), offsets: zero(), offsetNormals: Array.from({ length: count }, () => [...n] as Vec3), alphas: l.map((v) => near6(v.alpha)), tags: new Array(2 * 4 ** d.power).fill(9), extra: [{ key: 'allowed_verts', kids: [{ key: '10', value: new Array(10).fill(-1).join(' ') }] }] };
    for (const x of s.sides.slice(1)) x.id = ++id; if (k >= 0) from[k] = front; if (geoOf(s).valid) put(s); else lost.push('A piece of terrain could not be rebuilt.');
  });

  // Entities.
  const gone = new Set<number>(), overlayNames = new Map<number, [string, string][]>(), marks = doorPolys(b), made: Entity[] = [];
  const point = (keys: [string, string][], outputs: Output[] = []): Entity => ({ ...newEntity(keys), outputs });
  const give = (e: Entity, list: Solid[]) => { const q = put(e); for (const s of list) put(s, q.uid); return q; };
  for (const raw of ents.slice(1)) {
    const cls = (get(raw, 'classname') ?? '').toLowerCase(), model = /^\*(\d+)$/.exec(get(raw, 'model') ?? ''), { keys, outputs } = keysOf(raw);
    if (cls === 'info_overlay_accessor') { overlayNames.set(Number(get(raw, 'overlayid')), keys.filter(([k]) => /^targetname$/i.test(k))); continue; }
    const e = point(keys, outputs);
    if (/^func_areaportal(window)?$/.test(cls)) {
      const key = Number(get(raw, 'portalnumber')), m = marks.get(key), hit = m && [...solids].find(([i, s]) => !gone.has(i) && all[i].contents & CONTENTS.areaportal && inside(m.mid, s)); if (hit) { gone.add(hit[0]); give(e, [hit[1]]); } else if (m) give(e, [slab(m.poly, m.n, 8, (p) => ({ ...newSide(p, 'TOOLS/TOOLSAREAPORTAL') }))]); continue;
    }
    if (cls === 'func_occluder') { const l = occluderOf(b, Number(get(raw, 'occludernumber')), P); if (l.length) give(e, l); continue; }
    if (model) { const l = [...solids].filter(([i]) => owner[i] === Number(model[1])); for (const [i] of l) gone.add(i); if (l.length) { give(e, l.map(([, s]) => s)); continue; } lost.push(`${get(raw, 'targetname') ?? cls} has no brushes.`); continue; }
    made.push(e);
  }
  for (const e of made) put(e);

  // Small parts that do not divide the map go together where they touch.
  const detail: [number, Solid][] = [], doors: Solid[] = []; for (const [i, s] of solids) { if (gone.has(i)) continue; const c = all[i].contents; if (c & CONTENTS.areaportal) doors.push(s); else if (c & CONTENTS.detail) detail.push([i, s]); else if (c & CONTENTS.ladder) give(point([['classname', 'func_ladder']]), [s]); else put(s); }
  for (const g of touching(detail.map(([, s]) => s))) give(point([['classname', 'func_detail']]), g);
  if (doors.length) lost.push(doors.length === 1 ? 'One area portal belongs to no entity, so it was left out.' : `${doors.length} area portals belong to no entity, so they were left out.`);

  for (const p of staticProps(b)) put(point([['classname', 'prop_static'], ['origin', vecStr(p.origin.map(near) as Vec3)], ['angles', vecStr(p.angles.map(near) as Vec3)], ['model', p.model], ['skin', String(p.skin)], ['solid', String(p.solid)],
    ['fademindist', num(p.fadeMin || -1)], ['fademaxdist', num(p.fadeMax ?? 0)], ['fadescale', num(p.fadeScale ?? 1)], ...(p.color ? [['rendercolor', p.color.slice(0, 3).join(' ')], ['renderamt', String(p.color[3])]] as [string, string][] : []), ...(p.scale.some((x) => x !== 1) ? [['uniformscale', num(p.scale[0])]] as [string, string][] : []),
    ...([[16, 'disableshadows'], [64, 'disablevertexlighting'], [128, 'disableselfshadowing'], [8, 'ignorenormals']] as [number, string][]).filter(([f]) => p.flags & f).map(([, k]) => [k, '1'] as [string, string])]));
  const cubes = b.lumps[LUMP.CUBEMAPS].data, cv = new DataView(cubes.buffer, cubes.byteOffset, cubes.byteLength); for (let o = 0; o + 16 <= cubes.length; o += 16) put(point([['classname', 'env_cubemap'], ['origin', [0, 4, 8].map((k) => cv.getInt32(o + k, true)).join(' ')], ['cubemapsize', String(cv.getInt32(o + 12, true))]]));
  overlaysOf(b, names, T, from, overlayNames, (keys) => put(point(keys)), lost);

  const meta = blankMeta(get(world, 'skyname')), w = keysOf(world), have = new Set(w.keys.map(([k]) => k.toLowerCase()));
  return { data: { objects, meta: { ...meta, world: [...w.keys.filter(([k]) => !/^(world_m(ins|axs)|mapversion)$/i.test(k)), ...meta.world.filter(([k]) => !have.has(k))], worldOutputs: w.outputs } }, files: pak.filter((f) => !MADE.test(f.name)), lost: [...new Set(lost)] };
}
const near6 = (x: number) => { const r = Math.round(x * 1e6) / 1e6, s = Math.round(r * 1e4) / 1e4; return (Math.abs(s - r) < 2e-5 ? s : r) + 0; };
/** Runs along the grid. */
const level = (n: Vec3) => n.filter((x) => Math.abs(x) > 1e-5).length < 2;
/** Three points wide apart on a slope. Its corners are rounded when saved, which would tilt a small side enough to leave a gap beside the next brush. */
const far = (p: Plane, poly: Vec3[]): [Vec3, Vec3, Vec3] => { const c = mul(poly.reduce(add, [0, 0, 0] as Vec3), 1 / poly.length), at = add(c, mul(p.n, p.d - dot(c, p.n))), u = worldAxes(p.n)[0], a = cross(p.n, u), b = cross(a, p.n), go = (v: Vec3) => add(at, mul(v, 512 / len(v))); return [go(b), at, go(a)]; };
const geoNormal = (p: [Vec3, Vec3, Vec3]): Vec3 => cross(sub(p[0], p[1]), sub(p[2], p[1]));
/** Whether a face is more than a line. */
const broad = (l: Vec3[]) => { if (l.length < 3) return false; let area: Vec3 = [0, 0, 0], long = 0; for (let i = 1; i < l.length; i++) { long = Math.max(long, len(sub(l[i], l[0]))); if (i > 1) area = add(area, cross(sub(l[i - 1], l[0]), sub(l[i], l[0]))); } return len(area) > 0.06 * long; };
/** Compiling gives sides nobody sees the texture of another side, which may not lie along this one. */
const straight = (s: Side, n: Vec3): Side => { const t = cross(s.u.axis, s.v.axis), l = len(t); return l < 0.01 || Math.abs(dot(t, n)) < 0.01 * l ? fixAxes(s) : s; };
const welded = (l: Vec3[]) => l.reduce<Vec3[]>((a, p) => (a.some((q) => len(sub(p, q)) < 0.05) ? a : [...a, p.map(near) as Vec3]), []);
/** Without points that only lie along an edge. */
const corners = (l: Vec3[]) => l.filter((p, i) => { const a = l[(i + l.length - 1) % l.length], b = l[(i + 1) % l.length], d = sub(b, a); return len(cross(sub(p, a), d)) > 0.05 * len(d); });
/** Without corners that fell together. */
const clean = (l: Vec3[]) => l.filter((p, i) => len(sub(p, l[(i + 1) % l.length])) > 0.02);
const within = (p: Vec3, poly: Vec3[], n: Vec3) => poly.every((a, i) => dot(cross(sub(poly[(i + 1) % poly.length], a), sub(p, a)), n) > -0.5);
const inside = (p: Vec3, s: Solid) => geoOf(s).planes.every((x) => dot(x.n, p) - x.d < 0.5);
/** Keys the compiler added, and what an entity does when something happens, which it mixes with the keys. */
function keysOf(l: KV[]): { keys: [string, string][]; outputs: Output[] } {
  const keys: [string, string][] = [], outputs: Output[] = [], style = Number(get(l, 'style') ?? 0), own = get(l, 'defaultstyle'), cls = (get(l, 'classname') ?? '').toLowerCase();
  for (const { key, value = '' } of l) {
    const k = key.toLowerCase(), sep = value.includes(ESC) ? ESC : ',', p = value.split(sep);
    if (sep === ESC ? p.length > 3 : /^on[a-z]/i.test(key) && p.length > 4 && /^-?\d+$/.test(p[p.length - 1].trim())) { outputs.push({ name: key, target: p[0], input: p[1], param: p.slice(2, -2).join(sep), delay: p[p.length - 2], times: p[p.length - 1], sep }); continue; }
    if (k === 'hammerid' || k === 'portalnumber' || k === 'occludernumber' || (k === 'model' && /^\*\d+$/.test(value)) || (k === 'defaultstyle' && style >= 32)) continue;
    if (k === 'style' && style >= 32 && /^light/.test(cls)) { if (own !== undefined) keys.push(['style', own]); continue; }
    if (cls === 'func_simpleladder' && /^(normal\.[xyz]|team)$/.test(k)) continue;
    if (keys.some(([x]) => x.toLowerCase() === k)) continue; keys.push([key, k === 'classname' && cls === 'func_simpleladder' ? 'func_ladder' : value]);
  }
  return { keys, outputs };
}
/** The openings of area portals, by the number entities know them by. */
function doorPolys(b: Bsp): Map<number, { poly: Vec3[]; n: Vec3; mid: Vec3 }> {
  const d = b.lumps[LUMP.AREAPORTALS].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength), c = b.lumps[LUMP.CLIPPORTALVERTS].data, V = new Float32Array(new Uint8Array(c).buffer, 0, c.length >> 2), P = planes(b), out = new Map<number, { poly: Vec3[]; n: Vec3; mid: Vec3 }>(); if (b.version === 25) return out;
  for (let o = 12; o + 12 <= d.length; o += 12) {
    const key = v.getUint16(o, true), first = v.getUint16(o + 4, true), n = v.getUint16(o + 6, true); if (out.has(key) || n < 3) continue; const poly = Array.from({ length: n }, (_, i) => [0, 1, 2].map((a) => V[(first + i) * 3 + a]) as Vec3), normal = P[v.getInt32(o + 8, true)]?.normal; if (!normal || poly.some((p) => p.some((x) => x === undefined))) continue;
    const ring = corners(poly.map((p) => p.map(near) as Vec3)); if (ring.length < 3) continue; if (dot(cross(sub(ring[1], ring[0]), sub(ring[2], ring[0])), normal) < 0) ring.reverse(); out.set(key, { poly: ring, n: normal, mid: mul(ring.reduce(add, [0, 0, 0] as Vec3), 1 / ring.length) });
  }
  return out;
}
function occluderOf(b: Bsp, at: number, P: { normal: Vec3; dist: number }[]): Solid[] {
  const d = b.lumps[LUMP.OCCLUSION].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength); if (d.length < 12 || !(at >= 0)) return []; const n = v.getInt32(0, true), row = b.lumps[LUMP.OCCLUSION].version >= 2 ? 40 : 36; if (at >= n) return [];
  const pa = 4 + n * row, np = v.getInt32(pa, true), ia = pa + 4 + np * 12, V = vertexes(b), first = v.getInt32(4 + at * row + 4, true), count = v.getInt32(4 + at * row + 8, true), polys: { poly: Vec3[]; n: Vec3 }[] = [];
  for (let i = first; i < first + count; i++) { const o = pa + 4 + i * 12, s = v.getInt32(o, true), c = v.getInt32(o + 4, true), q = P[v.getInt32(o + 8, true)]; if (!q || c < 3) continue; const poly = Array.from({ length: c }, (_, k) => { const x = v.getInt32(ia + 4 + (s + k) * 4, true); return [V[x * 3], V[x * 3 + 1], V[x * 3 + 2]].map(near) as Vec3; }); if (dot(cross(sub(poly[1], poly[0]), sub(poly[2], poly[0])), q.normal) < 0) poly.reverse(); polys.push({ poly, n: q.normal }); }
  const tool = (p: [Vec3, Vec3, Vec3]) => newSide(p, 'TOOLS/TOOLSOCCLUDER'), one = makeSolid(polys.map((p) => tool(planePoints(p.poly)))); if (polys.length > 3 && geoOf(one).valid) return [one];
  return polys.map((p) => slab(p.poly, p.n, 4, tool)).filter((s) => geoOf(s).valid);
}
function overlaysOf(b: Bsp, names: string[], T: { texdata: number }[], from: (Side | undefined)[], named: Map<number, [string, string][]>, put: (keys: [string, string][]) => void, lost: string[]) {
  const d = b.lumps[LUMP.OVERLAYS].data, v = new DataView(d.buffer, d.byteOffset, d.byteLength), fd = b.lumps[LUMP.OVERLAY_FADES].data, fv = new DataView(fd.buffer, fd.byteOffset, fd.byteLength); if (!d.length) return; if (b.version === 25 || d.length % 352) { lost.push('Overlays are stored in a way that is not known.'); return; }
  let bare = 0;
  for (let o = 0, i = 0; o < d.length; o += 352, i++) {
    const F = (k: number) => v.getFloat32(o + k, true), vec = (k: number): Vec3 => [F(k), F(k + 4), F(k + 8)], name = names[T[v.getInt16(o + 4, true)]?.texdata], flags = v.getUint16(o + 6, true), n = flags & 0x3fff, on = new Set<number>(); if (!name) continue;
    for (let k = 0; k < Math.min(64, n); k++) { const s = from[v.getInt32(o + 8 + k * 4, true)]; if (s) on.add(s.id); } if (n && !on.size) bare++;
    const normal = vec(340), at = vec(328), uv = [0, 1, 2, 3].map((k) => vec(280 + k * 12)), U: Vec3 = [uv[0][2], uv[1][2], uv[2][2]], W = mul(cross(normal, U), uv[3][2] === 1 ? -1 : 1), id = v.getInt32(o, true), fade = (k: number) => { const x = fd.length >= i * 8 + 8 ? fv.getFloat32(i * 8 + k, true) : 0; return num(near(x > 0 ? Math.sqrt(x) : x)); };
    put([['classname', 'info_overlay'], ...(named.get(id) ?? []), ['material', name.toLowerCase()], ['sides', [...on].join(' ')], ['RenderOrder', String(flags >> 14)], ['StartU', num(near6(F(264)))], ['EndU', num(near6(F(268)))], ['StartV', num(near6(F(272)))], ['EndV', num(near6(F(276)))],
      ['BasisOrigin', vecStr(at)], ['BasisU', vecStr(U.map(near6) as Vec3)], ['BasisV', vecStr(W.map(near6) as Vec3)], ['BasisNormal', vecStr(normal.map(near6) as Vec3)], ...uv.map((p, k) => [`uv${k}`, `${num(near6(p[0]))} ${num(near6(p[1]))} 0`] as [string, string]), ['fademindist', fade(0)], ['fademaxdist', fade(4)], ['origin', vecStr(at)]]);
  }
  if (bare) lost.push(bare === 1 ? 'One overlay lies on nothing that came back.' : `${bare} overlays lie on nothing that came back.`);
}
/** Brushes in groups that touch each other, none of them very large. */
function touching(l: Solid[], most = 24): Solid[][] {
  const box = l.map((s) => geoOf(s).box), up = l.map((_, i) => i), size = l.map(() => 1), root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, order = l.map((_, i) => i).sort((a, b) => box[a].min[0] - box[b].min[0]);
  let open: number[] = []; for (const i of order) {
    open = open.filter((j) => box[j].max[0] >= box[i].min[0] - 0.1); for (const j of open) { const a = root(i), c = root(j); if (a !== c && size[a] + size[c] <= most && [1, 2].every((k) => box[i].min[k] <= box[j].max[k] + 0.1 && box[i].max[k] >= box[j].min[k] - 0.1)) { up[a] = c; size[c] += size[a]; } } open.push(i); }
  const g = new Map<number, Solid[]>(); l.forEach((s, i) => { const r = root(i), x = g.get(r); if (x) x.push(s); else g.set(r, [s]); }); return [...g.values()];
}
