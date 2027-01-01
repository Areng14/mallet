import { type Bsp, type BrushSide, type Face, LUMP, type Leaf, type Lump, type Model, type Node, type Primitive, packBrushes, packFaces, packIndexes, packLeafs, packModels, packNodes, packPak, packPlanes, packPrimitives, packSides, packTexdatas, packTexinfos, packVec, type TexData, type TexInfo, withGame } from './bsp';
import { BAKED, meets, tiny } from './flood';
import { beyondGate as other, clip, COLUMN, type Gate, grow, type Grown, halves, join as joinRooms, mark, type Room, roomAt, sheet, type Sheet, THIN, volume } from './mbsptree';
import { add, anglesToMat, applyPoint, type Box, boxCenter, compose, cross, dist, dot, emptyBox, growBox, len, mul, norm, parseVec, sub, translation, type Vec3, vecStr } from './math';
import { measure, type Piece, pieceOf, writeCollide, writeSolid } from './collide';
import { type Ground, type Growth, growthLump, type Occluder, occluderLump, hinged, rewritten, shoreLump, shoreOverlays, spotOn } from './mbspextra';
import { cornersOf, type DispPart, dispLumps, dispSize, lightStep, MOST } from './mbspdisp';
import { classOf, type Entity, keyOf, type Obj, type Side, type Solid, WORLD } from './model';
import { geoOf, type Plane, transformSolid } from './solid';
import type { MapData } from './vmf';

// mbsp turns a map into a .bsp, as vbsp does. Portal 2 only, and only the parts listed in compiler/DESIGN.md: `unfit` names the first thing it cannot build yet.

export const CONTENTS = { solid: 1, window: 2, grate: 8, slime: 0x10, water: 0x20, blocklos: 0x40, opaque: 0x80, team: 0x800, areaportal: 0x8000, origin: 0x1000000, ladder: 0x20000000, playerclip: 0x10000, monsterclip: 0x20000, detail: 0x8000000, translucent: 0x10000000 };
export const SURF = { light: 1, sky2d: 2, sky: 4, warp: 8, trans: 0x10, noportal: 0x20, trigger: 0x40, nodraw: 0x80, hint: 0x100, skip: 0x200, nolight: 0x400, bump: 0x800, noshadows: 0x1000, nopaint: 0x2000, nochop: 0x4000 };
/** What the compiler has to know about a material. */
export interface MbspMaterial { contents: number; flags: number; width: number; height: number; reflectivity: Vec3; surfaceprop: string; /** Weight of what it is made of, in kg a cubic metre, and how thick its walls are in inches. 0 is solid. */ density?: number; thickness?: number; /** Reflects the nearest cubemap: its files, from its own down to the one that is not a patch. */ mirror?: { name: string; text: string }[]; /** Water: what its surface looks like from below. */ bottom?: string; /** What grows on it, by its name in the list of detail types. */ grows?: string; /** Made for terrain: the file of what brushes wear in its place. */ flat?: string }
export interface MbspOptions { material: (name: string) => MbspMaterial | undefined; revision?: number; /** The map's name, which its own files are kept under. */ name?: string; /** What a static prop is made of. */ prop?: (model: string) => MbspProp | undefined; /** What the game's list of detail types says. */ growth?: Map<string, Growth> }
export interface MbspProp { /** Corners of each convex piece of its collision. Its box when it has none. */ hulls: Vec3[][]; /** Built to stand still. */ fixed: boolean; /** Only for the list of detail types, which is asked for with them: its text. */ list?: string }
export interface MbspReport { brushes: number; faces: number; leaves: number; clusters: number; portals: number; leak: { from: string; path: Vec3[] } | null; warnings: string[] }
export interface MbspResult { bsp: Bsp; prt: string; report: MbspReport }

/** What only the compiler reads. */
const SPENT = /^(func_detail|func_viscluster|func_instance_parms|prop_static|prop_detail|detail_prop|prop_detail_sprite|env_cubemap|info_lighting|info_no_dynamic_shadow|info_overlay_transition)$/i;
/** See-through wherever a brush has them, water of any kind, and what counts on any of a brush's sides. */
const SEEN_THROUGH = CONTENTS.window | CONTENTS.grate | CONTENTS.water | CONTENTS.slime, WET = CONTENTS.water | CONTENTS.slime, UNITED = SEEN_THROUGH | CONTENTS.ladder;
/** Brush entities whose brushes belong to the world. */
const PART = /^(func_detail|func_areaportal|func_areaportalwindow|func_viscluster)$/i, DOOR = /^func_areaportal(window)?$/i, HIDER = /^func_occluder$/i;
/** Says why this map has to go to vbsp, or nothing if mbsp can build all of it. */
export function unfit(data: MapData, material: MbspOptions['material']): string | undefined {
  for (const o of data.objects) {
    if (o.kind === 'entity') { if (/^func_instance$/i.test(classOf(o))) return 'an instance in it holds itself'; continue; }
    if (o.sides.some((s) => s.disp && ![1, 2, 3, 4].includes(s.disp.power))) return 'a displacement in it has a size the game does not know';
  }
  return undefined;
}

class Planes {
  list: { normal: Vec3; dist: number; type: number }[] = []; private at = new Map<number, number[]>();
  private fronts: Plane[] = [];
  /** The front one of a pair, for the tree. */
  front = (pair: number): Plane => this.fronts[pair >> 1] ??= { n: this.list[pair & ~1].normal, d: this.list[pair & ~1].dist };
  /** Pairs: the even one points along its longest axis, the odd one the other way. */
  find(n: Vec3, d: number, on?: Vec3): number {
    const a = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])], axis = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
    let m: Vec3 = [n[0] + 0, n[1] + 0, n[2] + 0], e = d;
    if (a[axis] > 1 - 1e-6) { m = [0, 0, 0]; m[axis] = Math.sign(n[axis]); if (on) e = dot(m, on); }
    if (Math.abs(e - Math.round(e)) < 0.01) e = Math.round(e);
    const back = m[axis] < 0; if (back) { m = [0 - m[0], 0 - m[1], 0 - m[2]]; e = 0 - e; }
    // The closest plane that is the same but for rounding, as strict as vbsp: slopes that differ by more would open a slit between their brushes. One may sit just across the edge of its bucket.
    const k = Math.round(e * 50); let best = -1, off = Infinity;
    for (const kk of [k, k - 1, k + 1]) for (const i of this.at.get(kk) ?? []) {
      const p = this.list[i], x = Math.abs(p.normal[0] - m[0]), y = Math.abs(p.normal[1] - m[1]), z = Math.abs(p.normal[2] - m[2]), far = Math.abs(p.dist - e), by = (x + y + z) * 1000 + far;
      if (x < 1e-5 && y < 1e-5 && z < 1e-5 && far < 0.01 && by < off) { best = i; off = by; }
    }
    if (best >= 0) return best + (back ? 1 : 0);
    const i = this.list.length, type = a[axis] > 1 - 1e-6 ? axis : axis + 3;
    this.list.push({ normal: m, dist: e, type }, { normal: m.map((x) => 0 - x) as Vec3, dist: 0 - e, type }); const l = this.at.get(k); if (l) l.push(i); else this.at.set(k, [i]);
    return i + (back ? 1 : 0);
  }
}

interface Work { s: Solid; owner: number; /** An opening between areas, by its entity. */ door?: number; /** Only says which rooms count as one. */ group?: boolean; detail: boolean; contents: number; box: Box; index: number; sides: { side: Side; plane: number; texinfo: number; flags: number; poly: Vec3[]; /** Water: its look from below. */ under?: number }[] }
interface Out { /** The surface of water from below. */ below?: boolean; planenum: number; side: number; poly: Vec3[]; work: Work; from: number; orig: number; leaves: Set<Room>; /** The cut of the tree it lies on. Without one it belongs to its rooms alone, as details do. */ node?: Room; /** Other brushes that show the same surface. */ more?: number[] }

interface Door { key: number; areas: [number, number]; plane: number; verts: Vec3[] }
interface Pool { z: number; low: number; texinfo: number; material: string; works: Work[] }
/** The outline around flat points. */
function around(pts: Vec3[], n: Vec3): Vec3[] {
  const a = n.map(Math.abs), u = norm(cross(n, a[2] > 0.9 ? [1, 0, 0] : [0, 0, 1])), v = cross(n, u), l = pts.map((p) => ({ p, x: dot(p, u), y: dot(p, v) })).sort((p, q) => p.x - q.x || p.y - q.y), half = (s: typeof l) => { const o: typeof l = []; for (const p of s) { while (o.length > 1 && (o[o.length - 1].x - o[o.length - 2].x) * (p.y - o[o.length - 2].y) - (o[o.length - 1].y - o[o.length - 2].y) * (p.x - o[o.length - 2].x) <= 0.01) o.pop(); o.push(p); } o.pop(); return o; };
  return [...half(l), ...half(l.slice().reverse())].map((q) => q.p);
}

/** The longest a room may be, with walls around it and without. */
const INDOORS = 448, OUTDOORS = 1024;
/** Nothing gets through less than this, as in vbsp. */
const SLIT = 0.2;
/** Finds boxes near a place. */
class Bins {
  private at = new Map<number, number[]>(); private wide: number[] = []; private seen: Uint32Array; private turn = 0;
  constructor(private boxes: Box[], private by = 1, private cell = 256) {
    this.seen = new Uint32Array(boxes.length);
    boxes.forEach((b, i) => {
      const lo = b.min.map((x) => Math.floor((x - by) / cell)), hi = b.max.map((x) => Math.floor((x + by) / cell));
      if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 400) { this.wide.push(i); return; }
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = this.key(x, y, z), l = this.at.get(k); if (l) l.push(i); else this.at.set(k, [i]); }
    });
  }
  private key(x: number, y: number, z: number) { return (x + 512) * 1048576 + (y + 512) * 1024 + z + 512; }
  /** Those that come within `by` of a box, lowest number first. */
  near(min: Vec3, max: Vec3): number[] {
    const out: number[] = [], t = ++this.turn, by = this.by, c = this.cell, put = (l: number[]) => { for (const i of l) { if (this.seen[i] === t) continue; this.seen[i] = t; const b = this.boxes[i]; if (b.min[0] - by <= max[0] && b.max[0] + by >= min[0] && b.min[1] - by <= max[1] && b.max[1] + by >= min[1] && b.min[2] - by <= max[2] && b.max[2] + by >= min[2]) out.push(i); } };
    put(this.wide);
    for (let x = Math.floor(min[0] / c); x <= Math.floor(max[0] / c); x++) for (let y = Math.floor(min[1] / c); y <= Math.floor(max[1] / c); y++) for (let z = Math.floor(min[2] / c); z <= Math.floor(max[2] / c); z++) { const l = this.at.get(this.key(x, y, z)); if (l) put(l); }
    return out.sort((a, b) => a - b);
  }
}
const flipped = (p: Plane): Plane => ({ n: [-p.n[0], -p.n[1], -p.n[2]], d: -p.d });
const area = (p: Vec3[]) => { const a = p[0]; let x = 0, y = 0, z = 0; for (let i = 2; i < p.length; i++) { const b = p[i - 1], c = p[i], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; x += uy * vz - uz * vy; y += uz * vx - ux * vz; z += ux * vy - uy * vx; } return Math.sqrt(x * x + y * y + z * z) / 2; };
/** What is left of a flat piece once a convex one on the same plane is taken away. */
function without(poly: Vec3[], hole: Vec3[], n: Vec3): Vec3[][] {
  const out: Vec3[][] = []; let rest = poly;
  for (let i = 0; i < hole.length; i++) {
    const a = hole[i], e = norm(cross(sub(hole[(i + 1) % hole.length], a), n)), p: Plane = { n: e, d: dot(e, a) }, outside = clip(rest, flipped(p), 0.01);
    if (outside.length > 2 && area(outside) > 0.05) out.push(outside);
    rest = clip(rest, p, 0.01);
    if (rest.length < 3 || area(rest) < 0.05) return [poly];
  }
  return out;
}

const bytes = (t: string) => { const out = new Uint8Array(t.length); for (let i = 0; i < out.length; i++) out[i] = t.charCodeAt(i); return out; };
/** A black cubemap in the format the game expects, to be drawn over once the map is lit. */
function blankCube(hdr: boolean): Uint8Array {
  let size = 88; for (let m = 32; m; m >>= 1) size += 6 * (hdr ? m * m * 8 : Math.max(1, m / 4) ** 2 * 16);
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  [0x465456, 7, 5, 88].forEach((x, i) => v.setUint32(i * 4, x, true)); v.setUint16(16, 32, true); v.setUint16(18, 32, true); v.setUint32(20, hdr ? 0x6000 : 0x4000, true); v.setUint16(24, 1, true);
  for (const o of [32, 36, 40, 48]) v.setFloat32(o, 1, true); v.setUint32(52, hdr ? 24 : 15, true); out[56] = 6; v.setInt32(57, -1, true); v.setUint16(63, 1, true); v.setUint32(68, 1, true); out[80] = 0x30; v.setUint32(84, 88, true);
  return out;
}

export function mbsp(data: MapData, o: MbspOptions): MbspResult {
  const warnings: string[] = []; data = hinged(data, (n) => ((o.material(n)?.contents ?? 0) & CONTENTS.origin) !== 0, (e) => !e || PART.test(classOf(e)), (s) => warnings.push(s));
  const planes = new Planes(), texinfo: TexInfo[] = [], texdata: TexData[] = [], names: string[] = [], infoAt = new Map<number, { i: number; f: Float32Array }[]>(), dataAt = new Map<string, number>();
  const ents = data.objects.filter((x): x is Entity => x.kind === 'entity'), byId = new Map(ents.map((e) => [e.uid, e]));
  const dataOf = (as: string, m: MbspMaterial) => {
    const name = as.replace(/\\/g, '/'), low = name.toLowerCase(); let d = dataAt.get(low);
    if (d === undefined) { d = texdata.length; dataAt.set(low, d); names.push(name); texdata.push({ reflectivity: m.reflectivity, name: d, width: m.width, height: m.height, viewWidth: m.width, viewHeight: m.height }); }
    return d;
  };
  const texOf = (s: Side, m: MbspMaterial, flags: number, as = s.material) => {
    const d = dataOf(as, m);
    const tex = [...s.u.axis.map((x) => x / s.u.scale), s.u.shift, ...s.v.axis.map((x) => x / s.v.scale), s.v.shift], light = [...s.u.axis.map((x) => x / s.lightmap), s.u.shift * s.u.scale / s.lightmap, ...s.v.axis.map((x) => x / s.lightmap), s.v.shift * s.v.scale / s.lightmap], f = Float32Array.from([...tex, ...light, d, flags], (x) => x + 0), w = new Int32Array(f.buffer); let k = 0; for (let i = 0; i < w.length; i++) { k = Math.imul(k ^ w[i], 0x5bd1e995); k ^= k >>> 15; }
    let l = infoAt.get(k); if (!l) infoAt.set(k, l = []); const same = l.find((q) => q.f.every((x, i) => x === f[i])); if (same) return same.i;
    l.push({ i: texinfo.length, f }); texinfo.push({ tex, light, flags, texdata: d }); return texinfo.length - 1;
  };
  /** Nobody sees these, so how their texture lies does not matter. */
  const blank = new Map<string, number>(), plain = (s: Side, m: MbspMaterial, flags: number) => { const k = `${s.material.toLowerCase()},${flags}`; let i = blank.get(k); if (i === undefined) blank.set(k, i = texOf(s, m, flags)); return i; };
  const lost = new Set<string>(), flats = new Map<string, MbspMaterial>(), known = (n: string): MbspMaterial => { const m = flats.get(n) ?? o.material(n); if (m) return m; if (!lost.has(n)) { lost.add(n); warnings.push(`The material ${n} was not found.`); } return { contents: CONTENTS.solid, flags: SURF.nolight, width: 0, height: 0, reflectivity: [0, 0, 0], surfaceprop: 'default' }; };
  // Cubemaps. A surface that reflects gets a copy of its material for the nearest one in front of it.
  const home = `maps/${(o.name ?? 'map').toLowerCase()}`, files = new Map<string, Uint8Array>(), pinned = new Map<number, number>();
  const cubes = ents.filter((e) => /^env_cubemap$/i.test(classOf(e))).map((e, i) => { for (const id of (keyOf(e, 'sides') ?? '').split(/\s+/)) if (id) pinned.set(Number(id), i); return { at: parseVec(keyOf(e, 'origin') ?? '0 0 0').map(Math.trunc) as Vec3, size: Number(keyOf(e, 'cubemapsize')) || 0 }; });
  const mirrored = (side: Side, m: MbspMaterial, poly: Vec3[], n: Vec3, off: Vec3): string => {
    if (!m.mirror?.length || !cubes.length || poly.length < 3) return side.material;
    const c = add(middle(poly), off); let best = pinned.get(side.id) ?? -1, near = Infinity;
    // With none in front, the nearest one behind has to do.
    for (const back of [false, true]) if (best < 0) cubes.forEach((q, i) => { const d = dist(q.at, c); if (d < near && (back || dot(n, sub(q.at, c)) > -0.01)) { near = d; best = i; } });
    const spot = cubes[best].at.join('_'), as = (x: string) => `${home}/${x.toLowerCase()}_${spot}`, seen = `${home}/c${spot}`;
    m.mirror.forEach((f, i) => { const path = `materials/${as(f.name)}.vmt`, inner = m.mirror![i + 1]; if (!files.has(path)) files.set(path, bytes(inner
      ? f.text.replace(/("?include"?\s+)("[^"]*"|\S+)/i, (_, k) => `${k}"materials/${as(inner.name)}.vmt"`).replace(/env_cubemap/gi, seen)
      : `"patch"\n{\n\t"include"\t\t"materials/${f.name}.vmt"\n\t"replace"\n\t{\n\t\t"$envmap"\t\t"${seen}"\n\t}\n}\n`)); });
    return as(m.mirror[0].name);
  };
  /** Blends of two textures are for terrain. On a brush there is nothing to blend by, so it wears the first of them. */
  const flattened = (s: Side): Side => { const m = s.disp ? undefined : o.material(s.material); if (!m?.flat) return s; const n = `${home}/${s.material.toLowerCase().replace(/\\/g, '/')}_wvt_patch`; if (!flats.has(n)) { flats.set(n, { ...m, flat: undefined, ...(m.mirror ? { mirror: [{ name: n, text: m.flat }] } : {}) }); files.set(`materials/${n}.vmt`, bytes(m.flat)); } return { ...s, material: n }; };
  // Brushes. What belongs to the world comes first.
  const fades = new Set(ents.filter((e) => /^func_areaportalwindow$/i.test(classOf(e))).map((e) => (keyOf(e, 'target') ?? '').toLowerCase()).filter(Boolean));
  const works: Work[] = [], discs: { part: DispPart; work: Work }[] = [], ofWorld = (x: Obj) => { if (x.kind !== 'solid') return false; const e = byId.get(x.parent); return !e || PART.test(classOf(e)); };
  for (const o1 of [...data.objects.filter(ofWorld), ...data.objects.filter((x) => !ofWorld(x))]) {
    if (o1.kind !== 'solid') continue;
    const owner = byId.get(o1.parent), own = owner && !PART.test(classOf(owner)) && !HIDER.test(classOf(owner)) ? parseVec(keyOf(owner, 'origin') ?? '0 0 0') : undefined;
    // What an entity is made of is kept around the entity's own origin.
    let s = own?.some((x) => x) ? transformSolid(o1, translation(mul(own, -1)), { lock: true, scaleLock: false }) : o1, g = geoOf(s); const cls = owner ? classOf(owner).toLowerCase() : '', detail = cls === 'func_detail';
    // A side given twice, or one that cuts nothing away, does not spoil the rest.
    if (!g.valid && g.faces.some((f) => !f.length)) { const l = s.sides.filter((_, i) => g.faces[i].length), h = l.length > 3 ? geoOf({ sides: l }) : g; if (h.valid) { s = { ...s, sides: l }; g = h; } }
    if (!g.valid) { warnings.push(`Brush ${s.id} has no proper shape and was left out.`); continue; }
    let contents = 0;
    const sides = s.sides.map((side, i) => { side = flattened(side); const grid = Math.max(1, Math.trunc(side.lightmap) || 16); if (grid !== side.lightmap) side = { ...side, lightmap: grid }; const m = known(side.material); contents = i ? contents | m.contents & UNITED : m.contents; return { side, plane: planes.find(g.planes[i].n, g.planes[i].d, g.faces[i].length ? middle(g.faces[i]) : undefined), texinfo: 0, flags: m.flags, poly: g.faces[i], m }; });
    // What a brush is made of comes from its first side. Only see-through sides, liquids and ladders count wherever they are.
    if (contents & SEEN_THROUGH) contents = contents & ~CONTENTS.solid | CONTENTS.translucent;
    if (contents & WET) contents &= ~CONTENTS.detail;
    if (s.sides.some((x) => x.disp)) {
      // Of a brush with displacements only those are left. It is not solid itself, and its other sides are never seen.
      const quads = sides.filter((x) => x.side.disp && x.poly.length === 4);
      if (owner && !detail) warnings.push(`Displacements only work in the world, so those of brush ${s.id} in ${classOf(owner)} were made flat.`);
      else if (quads.length < s.sides.filter((x) => x.disp).length) warnings.push(`A displacement of brush ${s.id} does not have four corners, so the brush was made flat.`);
      else {
        for (const x of quads) {
          const poly = x.poly.slice().reverse(); let side = x.side, step = lightStep(side); const long = () => Math.max(...dispSize(side.disp!, poly, step)) - 1;
          // The step is cut to a whole number, so a spacing that ought to do can still be one too close. The game then stops with "Bad surface extents".
          if (long() > MOST) { side = { ...side, lightmap: Math.ceil(side.lightmap * long() / MOST) }; step = lightStep(side); while (long() > MOST) { side.lightmap++; step = lightStep(side); } warnings.push(`The displacement on side ${side.id} was given ${side.lightmap} units between light samples, since the game takes at most ${MOST} of them along it.`); }
          discs.push({ work: { s, index: -1, sides: [{ ...x, side, texinfo: texOf(side, x.m, x.flags, mirrored(side, x.m, x.poly, planes.list[x.plane].normal, [0, 0, 0])) }] } as unknown as Work, part: { disp: side.disp!, poly, contents: contents || CONTENTS.solid, step, face: 0 } });
        }
        continue;
      }
    }
    const door = DOOR.test(cls), grouped = cls === 'func_viscluster'; if (door) contents = CONTENTS.areaportal; else if (grouped) contents = 0;
    // What an areaportal window fades to has to let the area behind it through.
    if (owner && fades.has((keyOf(owner, 'targetname') ?? '').toLowerCase())) contents = contents & ~CONTENTS.solid | CONTENTS.window | CONTENTS.translucent;
    // One that starts with a hint or skip is no detail, as in vbsp.
    if (detail) contents |= sides[0].flags & (SURF.hint | SURF.skip) ? 0 : CONTENTS.detail; else if (cls === 'func_ladder') contents |= CONTENTS.ladder; else if (door || grouped || owner && PART.test(cls)) contents &= ~CONTENTS.detail;
    // Clips are clips all over. No side of one is drawn, whatever it wears.
    if (contents & (CONTENTS.playerclip | CONTENTS.monsterclip)) for (const x of sides) { x.side = { ...x.side, material: sides[0].side.material }; x.m = sides[0].m; x.flags = sides[0].flags; }
    for (const x of sides) if (x.flags & SURF.nodraw) x.texinfo = plain(x.side, x.m, x.flags); else x.texinfo = texOf(x.side, x.m, x.flags, mirrored(x.side, x.m, x.poly, planes.list[x.plane].normal, own ?? [0, 0, 0]));
    if ((contents & (CONTENTS.water | CONTENTS.window | CONTENTS.grate)) === CONTENTS.water && !detail) for (const x of sides) if (x.m.bottom) (x as Work['sides'][number]).under = texOf(x.side, known(x.m.bottom), x.flags, x.m.bottom);
    // What can be walked into and is neither glass nor water shows its sides from within too.
    if (!(contents & (CONTENTS.solid | CONTENTS.window | CONTENTS.grate)) && (contents & CONTENTS.slime || !(contents & CONTENTS.water) && contents & (CONTENTS.blocklos | CONTENTS.opaque))) for (const x of sides) if (!(x.flags & SURF.nodraw)) (x as Work['sides'][number]).under ??= x.texinfo;
    works.push({ s, ...(door ? { door: owner!.uid } : {}), ...(grouped ? { group: true } : {}), owner: owner && !PART.test(cls) ? owner.uid : WORLD, detail: (contents & CONTENTS.detail) !== 0 && (!owner || PART.test(cls) || (contents & (CONTENTS.playerclip | CONTENTS.monsterclip)) !== 0), contents, box: g.box, index: works.length, sides });
  }
  const at = new Map<number, Work[]>(); for (const w of works) { const l = at.get(w.owner); if (l) l.push(w); else at.set(w.owner, [w]); }

  const nodes: Node[] = [], leafs: Leaf[] = [], faces: Face[] = [], models: Model[] = [], verts: Vec3[] = [], edges: number[] = [0, 0], surfedges: number[] = [], leafFaces: number[] = [], leafBrushes: number[] = [], orig: Face[] = [], ids: number[] = [], owners: number[][] = [], prims: Primitive[] = [], primIndex: number[] = [];
  const vertAt = new Map<number, number[]>(), edgeAt = new Map<number, { i: number; used: boolean }[]>();
  const vert = (p: Vec3) => {
    const round = (x: number) => { const r = Math.round(x); return Math.abs(r - x) < 0.01 ? r + 0 : x; }, x = round(p[0]), y = round(p[1]), z = round(p[2]), cell = (x: number) => Math.floor(x / 8) + 16384, x1 = cell(x + 0.05), y1 = cell(y + 0.05), z1 = cell(z + 0.05); let best = -1;
    for (let i = cell(x - 0.05); i <= x1; i++) for (let j = cell(y - 0.05); j <= y1; j++) for (let k = cell(z - 0.05); k <= z1; k++) { const l = vertAt.get((i * 32768 + j) * 32768 + k); if (l) for (const v of l) { if (best >= 0 && v >= best) break; const q = verts[v], a = q[0] - x, b = q[1] - y, c = q[2] - z; if (a * a + b * b + c * c < 0.0025) best = v; } }
    if (best >= 0) return best;
    const k = (cell(x) * 32768 + cell(y)) * 32768 + cell(z), l = vertAt.get(k); verts.push([x, y, z]); if (l) l.push(verts.length - 1); else vertAt.set(k, [verts.length - 1]); return verts.length - 1;
  };
  vert([0, 0, 0]);
  /** An edge may be shared by two faces that run along it in opposite directions. */
  const edge = (a: number, b: number) => {
    for (const e of edgeAt.get(b * 65536 + a) ?? []) if (!e.used) { e.used = true; return -e.i; }
    const i = edges.length / 2, k = a * 65536 + b, l = edgeAt.get(k); edges.push(a, b); if (l) l.push({ i, used: false }); else edgeAt.set(k, [{ i, used: false }]); return i;
  };
  const emit = (loop: number[], x: Out | Omit<Out, 'leaves'>, node: number, list: Face[]) => {
    // The game wants corners clockwise from the front.
    loop = loop.slice().reverse();
    const spun = list === faces ? turned(loop.map((v) => verts[v]), planes.list[x.planenum].normal) : { start: 0, tris: null }; if (spun.start) loop = [...loop.slice(spun.start), ...loop.slice(0, spun.start)];
    const w = x.work.sides[x.from], look = x.below ? w.under! : w.texinfo, t = texinfo[look], first = surfedges.length, prim = prims.length, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    loop.forEach((v, i) => surfedges.push(edge(v, loop[(i + 1) % loop.length])));
    for (const i of loop) { const v = verts[i], g = t.light; for (let a = 0; a < 2; a++) { const q = g[a * 4] * v[0] + g[a * 4 + 1] * v[1] + g[a * 4 + 2] * v[2] + g[a * 4 + 3]; if (q < lo[a]) lo[a] = q; if (q > hi[a]) hi[a] = q; } }
    if (spun.tris) { prims.push({ type: 0, firstIndex: primIndex.length, numIndices: spun.tris.length, firstVert: 0, numVerts: 0 }); primIndex.push(...spun.tris); }
    const dark = (t.flags & (SURF.nolight | SURF.sky)) !== 0, mins = dark ? [0, 0] : lo.map((v) => Math.floor(v + 0.001)), size = dark ? [0, 0] : hi.map((v, a) => Math.ceil(v - 0.001) - mins[a]);
    list.push({ planenum: x.planenum, side: x.side, onNode: node < 0 ? 0 : 1, firstedge: first, numedges: loop.length, texinfo: look, dispinfo: -1, fog: -1, styles: [255, 255, 255, 255], lightofs: -1, area: area(loop.map((v) => verts[v])), mins, size, orig: x.orig, prims: spun.tris ? 1 : 0, firstPrim: spun.tris ? prim : 0, smoothing: w.side.smoothing } as Face);
  };
  // The one solid leaf that every shut place shares.
  leafs.push({ contents: CONTENTS.solid, cluster: 0, areaFlags: 0, mins: [0, 0, 0], maxs: [0, 0, 0], firstface: 0, numfaces: 0, firstbrush: 0, numbrushes: 0, water: -1 } as Leaf);
  /** The part of the world that is inside. */
  const reach = emptyBox();
  const doors: Door[] = [], pools: Pool[] = []; let areas = 0, portalKeys = new Map<number, number>();
  let leak: MbspReport['leak'] = null, prt = 'PRT1\n0\n0\n', clusters = 0, portals = 0;
  const points = ents.filter((e) => !BAKED.test(classOf(e)) && parseVec(keyOf(e, 'origin') ?? '0 0 0').some((x) => x));

  /** Sides that something names. They stay as they are, so that nothing spreads onto their neighbours. */
  const pickedOut = new Set(ents.flatMap((e) => (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number)));
  /** One model: the world, or what one entity is made of. */
  const model = (list: Work[], world: boolean) => {
    const box = emptyBox(); for (const w of list) { growBox(box, w.box.min); growBox(box, w.box.max); } if (!list.length) growBox(box, [0, 0, 0]);
    list = list.filter((w) => !w.group); const wide: Box = { min: box.min.map((x) => Math.floor(x) - 8) as Vec3, max: box.max.map((x) => Math.ceil(x) + 8) as Vec3 }, frame = list.filter((w) => !world || !w.detail).sort((a, b) => a.index - b.index);
    const hard = frame.filter((w) => w.contents & CONTENTS.solid), soft = frame.filter((w) => !(w.contents & CONTENTS.solid)), hardAt = new Bins(hard.map((w) => w.box));
    const holds = (w: Work, p: Vec3, by: number) => w.sides.every((x) => { const q = planes.list[x.plane]; return dot(q.normal, p) - q.dist <= by; }), inHard = (p: Vec3) => hardAt.near(p, p).some((i) => holds(hard[i], p, 0));
    /** Its side lies inside another solid brush, or against one. */
    const buried = (w: Work, x: Work['sides'][number]) => { const b = sheet(x.poly, 0), mid: Vec3 = [b.x, b.y, b.z]; return hardAt.near(mid, mid).some((i) => { const v = hard[i]; return v !== w && x.poly.every((p) => holds(v, p, 0.01)) && !v.sides.some((q) => q.plane === x.plane); }); };
    const sheets = (l: Work[], cut: (w: Work, x: Work['sides'][number]) => Vec3[][]) => { const out: Sheet[] = []; for (const w of l) for (const x of w.sides) if (x.poly.length > 2 && (w.contents & CONTENTS.solid || !(x.flags & SURF.skip))) for (const p of cut(w, x)) out.push(sheet(p, x.plane & ~1, x.flags & SURF.hint ? 2 : w.contents & WET ? 1 : 0)); return out; };
    /** On which side of a cut something on this plane lies, or 0 when it is not along it. */
    const near = (plane: number, c: Room) => { if (c.pair === (plane & ~1)) return plane & 1 ? -1 : 1; const { normal: n, dist: d } = planes.list[plane], p = c.plane!; return Math.abs(d - p.d) < 0.02 && dot(n, p.n) > 0.99999 ? 1 : Math.abs(d + p.d) < 0.02 && dot(n, p.n) < -0.99999 ? -1 : 0; };
    // The first tree of the world is only cut along what is solid. It tells what can be reached.
    const all = (l: Work[]) => sheets(l, (w, x) => buried(w, x) ? [] : [x.poly]), first = grow(all(world ? hard : frame), wide, planes.front, (r) => { r.shut = inHard(r.mid); if (!world) r.in = soft.filter((w) => holds(w, r.mid, 0)).map((w) => w.index); });
    let tree: Grown = first; const group = new Map<Room, number>(), areaOf = new Map<Room, number>();
    if (world) {
      // Everything that can be reached from an entity is inside. If that takes in the outside, the map leaks.
      const { root, outside, rooms } = first, from = new Map<Room, Room | null>(), start = new Map<Room, Entity>(), todo: Room[] = []; joinRooms(first, true);
      // A slit too thin to get through can still be wide, and reach past a wall. So it is only crossed: what is entered through one opening is left through one right across from it.
      const slits = new Map<Room, Set<Gate>>(), ways: { by: Vec3[]; n: Vec3; d: number }[] = [], along = (g: Vec3[], n: Vec3, d: number) => g.every((v) => Math.abs(dot(n, v) - d) < 0.02);
      const enter = (c: Room, g: Gate, o: Room) => {
        const wall = c === outside ? undefined : c.walls.find((w) => along(g.poly, w.plane.n, w.plane.d) && c.walls.every((q) => q.poly.every((v) => w.plane.d - dot(w.plane.n, v) < SLIT)))?.plane, had = slits.get(c);
        if (from.has(c) && (!wall || !had || had.has(g))) return; if (!from.has(c)) from.set(c, o); if (wall) if (had) had.add(g); else slits.set(c, new Set([g]));
        if (wall) ways[todo.length] = { by: dot(cross(sub(g.poly[1], g.poly[0]), sub(g.poly[2], g.poly[0])), wall.n) > 0 ? g.poly : g.poly.slice().reverse(), ...wall }; todo.push(c);
      };
      const begin = (by: Vec3, from1 = points) => { for (const e of from1) { const c = roomAt(root, add(parseVec(keyOf(e, 'origin')), by)); if (!c.shut && !from.has(c)) { from.set(c, null); start.set(c, e); todo.push(c); } } };
      // One that touches a wall can count as in it. That matters only when no other is inside.
      begin([0, 0, 1]); for (let i = 0; i < 4 && !todo.length; i++) begin([i & 1 ? 0.2 : -0.2, i & 2 ? 0.2 : -0.2, 1]);
      // Without any other, a prop shows where the inside is.
      if (!todo.length) begin([0, 0, 1], ents.filter((e) => /^(prop_static|info_overlay)$/i.test(classOf(e)) && keyOf(e, 'origin')));
      for (let i = 0; i < todo.length && !leak; i++) for (const p of todo[i].gates) {
        const n = other(p, todo[i]), way = ways[i]; if (tiny(p.poly) || way && (along(p.poly, way.n, way.d) || !clipHole(p.poly, way.by, way.n))) continue;
        enter(n, p, todo[i]); if (n !== outside) continue;
        const path: Vec3[] = []; let c: Room = todo[i], last = c;
        path.push(middle(p.poly)); for (let b = from.get(c); b; b = from.get(c)) { path.push(middle(c.gates.find((q) => other(q, c) === b)!.poly)); c = last = b; }
        const e = start.get(last)!; path.push(parseVec(keyOf(e, 'origin'))); leak = { from: classOf(e), path: path.reverse() }; break;
      }
      if (!start.size) warnings.push('There is nothing inside the map to start from, so its outside was kept.');
      if (!leak && start.size) for (const c of rooms) if (!from.has(c)) c.shut = true; mark(root);
      // The real tree is only cut along what can be seen from inside, and hints. So nothing outside the map costs anything.
      const seen = (w: Work, x: Work['sides'][number]): Vec3[][] => {
        const got: Vec3[][] = [], both = !(w.contents & CONTENTS.solid); let hidden = false;
        const go = (c: Room, poly: Vec3[], on = false) => { while (c.kids) { if (!c.open) break; const s = near(x.plane, c); if (s) { on = true; if (both && !c.kids[s > 0 ? 0 : 1].open) c = c.kids[s > 0 ? 1 : 0]; else c = c.kids[s > 0 ? 0 : 1]; continue; } const [f, b] = halves(poly, c.plane!, 0.01); if (f && b) { go(c.kids[0], f, on); c = c.kids[1]; poly = b; } else c = c.kids[f ? 0 : 1]; } if (!c.open && (on || !ahead(root, poly, planes.list[x.plane].normal).open)) hidden = true; else got.push(poly); };
        go(root, x.poly); return !hidden ? [x.poly] : both ? got.length ? [x.poly] : [] : got.length < 2 ? got : join(got.map((poly) => ({ poly, leaves: new Set(), nodes: new Set() })), planes.list[x.plane].normal).map((q) => q.poly);
      };
      // Rooms that a mapper marked as one count as one.
      const marks = works.filter((w) => w.group).map((w) => ({ planes: w.sides.map((x) => planes.list[x.plane]) })), marked = (p: Vec3) => marks.findIndex((m) => m.planes.every((q) => dot(q.normal, p) - q.dist < 0));
      /** Most of what surrounds the room is shut. */
      const walled = (r: Room) => { let all = 0, shut = 0; for (const w of r.walls) { const s = area(w.poly) / w.poly.length, m = middle(w.poly); for (const v of w.poly) { all += s; if (roomAt(root, [0, 1, 2].map((k) => (v[k] + m[k]) / 2 + w.plane.n[k]) as Vec3).shut) shut += s; } } return shut > all / 2; };
      // Where all of the inside fits in one block, nothing is far enough away for that to pay.
      const inside = emptyBox(); for (const c of rooms) if (!c.shut) { growBox(inside, c.box.min); growBox(inside, c.box.max); }
      const roomy = [0, 1, 2].some((a) => inside.max[a] - inside.min[a] > COLUMN);
      const finished = (r: Room): Plane | undefined => {
        r.shut = roomAt(root, r.mid).shut; if (r.shut) return undefined;
        // Large rooms are cut into blocks, so that being in one end does not mean seeing what the other end sees. Open space gains less from it than places with walls around them do.
        const { min, max } = r.box, long = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
        if (roomy && long > INDOORS + 1 && marked(r.mid) < 0) { const close = walled(r), size = close ? INDOORS : OUTDOORS; for (let a = 0; a < (close ? 3 : 2); a++) if (max[a] - min[a] > size + 1) { const n: Vec3 = [0, 0, 0], mid = (min[a] + max[a]) / 2; n[a] = 1; let d = Math.round(mid / size) * size; if (d <= min[a] + 1 || d >= max[a] - 1) d = Math.round(mid); return { n, d }; } }
        r.in = soft.filter((w) => holds(w, r.mid, 0)).map((w) => w.index); return undefined;
      }, held = (g: Grown) => g.rooms.reduce((n, r) => n + (r.shut ? 0 : volume(r)), 0);
      tree = grow(sheets(frame, seen), wide, planes.front, finished, true);
      // Both trees must hold the same open space. If they do not, a surface was missed, and then every side gets its cut.
      if (Math.abs(held(first) - held(tree)) > 2e-4 * held(first)) tree = grow(all(frame), wide, planes.front, finished, true);
      joinRooms(tree, false);
      for (const c of tree.rooms) if (!c.shut) group.set(c, clusters++);
      if (marks.length) {
        const first = new Map<number, number>();
        for (const c of group.keys()) { const i = marked(boxCenter(c.box)); if (i >= 0) { const g = first.get(i); if (g === undefined) first.set(i, group.get(c)!); else group.set(c, g); } }
        const to = new Map<number, number>(); for (const [c, g] of group) { let n = to.get(g); if (n === undefined) to.set(g, n = to.size); group.set(c, n); } clusters = to.size;
      }
      // Areas: what can be reached without going through a door between them.
      const doorOf = (c: Room) => c.in.map((b) => works[b].door).find((x) => x !== undefined);
      /** Too flat to get through, and with nothing but wall on one side. Without this a crack over a door would join both its sides. */
      const flat = (c: Room) => c.walls.some((w) => { const { n, d } = w.plane; if (c.walls.some((q) => q.poly.some((v) => d - dot(n, v) >= 0.3))) return false; let s = area(w.poly); for (const p of c.gates) if (p.poly.every((v) => Math.abs(dot(n, v) - d) < 0.02)) s -= area(p.poly); return s > 0.05; });
      const cracks = new Set([...group.keys()].filter(flat));
      for (const c of group.keys()) if (!areaOf.has(c) && !cracks.has(c) && doorOf(c) === undefined) { const n = ++areas, l = [c]; areaOf.set(c, n); for (let q = l.pop(); q; q = l.pop()) for (const p of q.gates) { const v = other(p, q); if (group.has(v) && !areaOf.has(v) && !cracks.has(v) && !tiny(p.poly) && doorOf(v) === undefined) { areaOf.set(v, n); l.push(v); } } }
      for (let more = true; more;) { more = false; for (const c of cracks) { if (areaOf.has(c)) continue; let best = 0, a = 0; for (const p of c.gates) { const v = areaOf.get(other(p, c)), s = area(p.poly); if (v && s > best) { best = s; a = v; } } if (a) { areaOf.set(c, a); more = true; } } }
      const touch = new Map<number, Map<number, { poly: Vec3[]; plane: number }[]>>();
      for (const c of group.keys()) { const d = doorOf(c); if (d === undefined) continue; const m = touch.get(d) ?? new Map(); touch.set(d, m); for (const p of c.gates) { const a = areaOf.get(other(p, c)); if (!a || tiny(p.poly) || doorOf(other(p, c)) !== undefined) continue; const l = m.get(a) ?? []; m.set(a, l); l.push({ poly: p.poly, plane: planes.find(p.plane.n, p.plane.d) }); } }
      for (const e of ents) {
        if (!DOOR.test(classOf(e))) continue; const m = touch.get(e.uid); portalKeys.set(e.uid, portalKeys.size + 1);
        if (!m || m.size !== 2) { if (!leak) warnings.push(m && m.size > 2 ? `${classOf(e)} ${e.id} touches more than two areas, so it cannot close.` : `${classOf(e)} ${e.id} does not separate two areas, so it does nothing.`); for (const c of group.keys()) if (doorOf(c) === e.uid && !areaOf.has(c)) areaOf.set(c, m?.keys().next().value ?? 1); continue; }
        const [a, b] = [...m.keys()].sort((x, y) => x - y), by = new Map<number, Vec3[][]>(); for (const p of m.get(b)!) { const l = by.get(p.plane & ~1); if (l) l.push(p.poly); else by.set(p.plane & ~1, [p.poly]); }
        const [plane, polys] = [...by].sort((x, y) => y[1].reduce((s, p) => s + area(p), 0) - x[1].reduce((s, p) => s + area(p), 0))[0], n = planes.list[plane], mid = middle(m.get(a)!.flatMap((p) => p.poly)), toA = dot(n.normal, mid) - n.dist;
        // The door's own rooms belong to the first area, so the opening is where they meet the second. Its plane looks into the area it is listed under.
        doors.push({ key: portalKeys.get(e.uid)!, areas: [a, b], plane: toA > 0 ? plane : plane ^ 1, verts: around(polys.flat(), n.normal) });
        for (const c of group.keys()) if (doorOf(c) === e.uid) areaOf.set(c, a);
      }
      // The small copy of the world around the map does not count to its size.
      const skies = new Set(ents.filter((e) => /^sky_camera$/i.test(classOf(e))).map((e) => areaOf.get(roomAt(tree.root, parseVec(keyOf(e, 'origin')))))), near1 = [...group.keys()].filter((c) => !skies.has(areaOf.get(c)));
      for (const c of near1.length ? near1 : group.keys()) { growBox(reach, c.box.min.map((x, i) => Math.max(x, box.min[i])) as Vec3); growBox(reach, c.box.max.map((x, i) => Math.min(x, box.max[i])) as Vec3); }
      const lines: string[] = [];
      for (const c of group.keys()) for (const p of c.gates) if (p.front === c && group.has(p.back) && group.get(p.back) !== group.get(c) && !tiny(p.poly)) {
        const poly = p.poly.slice().reverse(); lines.push(`${poly.length} ${group.get(c)} ${group.get(p.back)} ${poly.map((v) => `(${v.map((x) => Number(x.toFixed(4)) + 0).join(' ')} )`).join(' ')} `);
      }
      portals = lines.length; prt = ['PRT1', clusters, portals, ...lines].join('\n') + '\n';
    } else for (const c of first.rooms) if (!c.shut) group.set(c, -1);
    const { root } = tree; mark(root);
    if (world) for (const w of list) {
      if (!(w.contents & WET) || w.contents & CONTENTS.detail) continue;
      const top = w.sides.filter((x) => !(x.flags & SURF.nodraw) && planes.list[x.plane].normal[2] > 0.99).sort((p, q) => q.poly.length - p.poly.length)[0], z = w.box.max[2];
      const same = pools.filter((p) => Math.abs(p.z - z) < 0.1 && p.material.toLowerCase() === (top?.side.material ?? '').toLowerCase()), pool: Pool = { z, low: w.box.min[2], texinfo: top?.texinfo ?? w.sides[0].texinfo, material: top?.side.material ?? '', works: [w] };
      for (const p of same) { pools.splice(pools.indexOf(p), 1); pool.low = Math.min(pool.low, p.low); pool.works.unshift(...p.works); pool.texinfo = p.texinfo; pool.material = p.material; } pools.push(pool);
    }

    const poolOf = (c: Room) => c.in.length ? pools.findIndex((p) => c.in.some((q) => p.works.includes(works[q]))) : -1, numbers = new Map<Room | undefined, number>(), ordinal = (c?: Room) => { let i = numbers.get(c); if (i === undefined) numbers.set(c, i = numbers.size); return i; };
    // Faces. Each side goes down the tree: it belongs to the first node on its plane, and is cut only by those above.
    const firm = (c: number) => c & CONTENTS.solid ? 0 : c & CONTENTS.window ? 1 : c & CONTENTS.grate ? world ? 2 : 1 : c & WET ? 3 : 4;
    /** In how many pieces a brush is left when another one is cut out of it. */
    const cutUp = (w: Work, by: Work) => { let l = w.sides.map((x) => x.poly).filter((p) => p.length > 2), k = 0; for (const x of by.sides) { const p = planes.list[x.plane], cut = { n: p.normal, d: p.dist }; if (l.some((g) => g.some((q) => dot(p.normal, q) - p.dist > 0.1))) k++; l = l.map((g) => halves(g, cut, 0.01)[1]).filter((g) => !!g) as Vec3[][]; } return k; };
    // Of two alike, vbsp cuts the one that falls into fewer pieces, and the later one if that is the same. It goes through the brushes of an entity backwards. Two that would both fall apart stay whole.
    const settled = new Map<number, boolean>(), before = (v: Work, w: Work): boolean => {
      const f = firm(v.contents) - firm(w.contents); if (f) return f < 0; if (v.index > w.index) return !before(w, v);
      const k = v.index * works.length + w.index; let r = settled.get(k); if (r === undefined) { const a = cutUp(v, w), b = cutUp(w, v); settled.set(k, r = a > 1 && b > 1 || (a === b ? world : a > b)); } return r;
    };
    let stray = 0; const outs: Out[] = [], details = list.filter((w) => w.detail), detailAt = new Bins(details.map((w) => w.box), 0.1), beside = new Map<number, { w: Work; i: number; at: Sheet }[]>();
    for (const w of list) w.sides.forEach((x, i) => { if (x.poly.length < 3) return; const at = sheet(x.poly, 0), l = beside.get(x.plane); if (l) l.push({ w, i, at }); else beside.set(x.plane, [{ w, i, at }]); });
    for (const w of list) if (w.door === undefined) w.sides.forEach((x, from) => {
      if (!w.contents || x.flags & (SURF.nodraw | SURF.skip | SURF.hint) || x.poly.length < 3) return;
      const n = planes.list[x.plane].normal, here = sheet(x.poly, 0); let bits = [x.poly];
      // Where two brushes share a surface, what is solid wins over glass, and glass over grates and water. Structure wins over detail. What is not drawn, such as a hint or a clip, hides nothing.
      for (const { w: v, i, at } of beside.get(x.plane) ?? []) if (v !== w && overlap(here, at) && v.door === undefined && (v.contents & CONTENTS.solid || !(w.contents & CONTENTS.solid) && v.contents & SEEN_THROUGH && !(v.sides[i].flags & SURF.nodraw)) && (v.detail === w.detail ? before(v, w) : !v.detail)) { const h = v.sides[i].poly; bits = bits.flatMap((b) => clipHole(b, h, n) ? without(b, h, n) : [b]); }
      const base = orig.length; let used = false;
      const square = 1 / Math.max(1e-9, len(texinfo[x.texinfo].light.slice(0, 3) as Vec3) * len(texinfo[x.texinfo].light.slice(4, 7) as Vec3)), dark = (texinfo[x.texinfo].flags & (SURF.nolight | SURF.sky)) !== 0;
      const show = (whole: Vec3[], bits: Vec3[][]) => {
        const seen: (Part & { cell: Room })[] = []; let hidden = bits.length !== 1 || bits[0] !== whole; const blind = (c: Room) => !c.open || c.in.some((b) => b === w.index || works[b].contents === w.contents || inGlass(works[b], w));
        const down = (c: Room, poly: Vec3[], node?: Room) => {
          while (c.kids) {
            if (!c.open) { hidden = true; if (node) return; break; }
            const s = near(x.plane, c); if (s) { node ??= c; c = c.kids[s > 0 ? 0 : 1]; continue; }
            const [f, b] = halves(poly, c.plane!, 0.01), fa = f && area(f) > 0.05, ba = b && area(b) > 0.05; if (!fa && !ba) return;
            if (fa && ba) { down(c.kids[0], f, node); c = c.kids[1]; poly = b; } else c = c.kids[fa ? 0 : 1];
          }
          // The tree has no cut just here when a wall of the room is as good as in the same place.
          if (!node && blind(c)) { c = ahead(root, poly, n); if (!blind(c)) stray++; }
          if (blind(c)) hidden = true; else seen.push({ poly, cell: c, leaves: new Set([c]), nodes: new Set([node]) });
        };
        for (const b of bits) down(root, b); if (!seen.length) return;
        used = true; const by = new Map<string, typeof seen>(), fixed = x.under !== undefined || (texinfo[x.texinfo].flags & SURF.sky) !== 0;
        // Surfaces are put back together over the cuts, but not over a door between areas or the edge of a pool.
        for (const q of seen) { const k = `${areaOf.get(q.cell) ?? 0},${poolOf(q.cell)},${fixed ? ordinal([...q.nodes][0]) : 0}`, l = by.get(k); if (l) l.push(q); else by.set(k, [q]); }
        const all = (l: Part[]): Part => ({ poly: whole, leaves: new Set(l.flatMap((p) => [...p.leaves])), nodes: new Set(l.flatMap((p) => [...p.nodes])) }), one = by.size < 2 && !fixed;
        for (const l of by.values()) {
          let list = hidden || by.size > 1 ? join(l, n) : [all(l)];
          // Parts nobody sees are only worth cutting out if that saves a light sample for each surface it adds.
          if (one && hidden && list.length > 1 && w.contents & CONTENTS.solid) { const count = (l: Vec3[][]) => l.reduce((k, p) => k + luxels(p, texinfo[x.texinfo]).length, 0), more = count(list.map((p) => p.poly)) - count([whole]); if (more > 0 && (dark || area(whole) - list.reduce((k, p) => k + area(p.poly), 0) <= more * square * 1)) list = [all(l)]; }
          for (const q of list) {
          const node = w.detail || q.nodes.size > 1 ? undefined : [...q.nodes][0];
          const pieces = luxels(q.poly, texinfo[x.texinfo]), spots = pieces.length > 1 && q.leaves.size > 1 ? l.map((p) => ({ cell: p.cell, at: sheet(p.poly, 0) })) : undefined;
          for (const piece of pieces) {
            // Each piece is only in the rooms it reaches. A wide floor would fill the lists of all of them otherwise.
            const at = spots && sheet(piece, 0), own = spots?.filter((s) => overlap(s.at, at!)).map((s) => s.cell);
            outs.push({ planenum: x.plane, side: x.plane & 1, poly: piece, work: w, from, orig: base, leaves: own?.length ? new Set(own) : q.leaves, node });
            if (x.under !== undefined) { const wet: Room[] = [], dive = (k: Room, p: Vec3[]) => { while (k.kids) { const s = near(x.plane, k); if (s) { k = k.kids[s > 0 ? 1 : 0]; continue; } const [f, b] = halves(p, k.plane!, 0.01), fa = f && area(f) > 0.05, ba = b && area(b) > 0.05; if (fa && ba) { dive(k.kids[0], f); k = k.kids[1]; p = b; } else if (fa) k = k.kids[0]; else if (ba) k = k.kids[1]; else return; } if (k.in.some((b) => works[b].contents === w.contents)) wet.push(k); }; dive(root, piece); outs.push({ below: true, planenum: x.plane ^ 1, side: x.plane & 1 ^ 1, poly: piece.slice().reverse(), work: w, from, orig: base, leaves: new Set(wet), node }); }
          }
          }
        }
      };
      // Details do not shape the tree, so theirs are cut by hand where they are buried in another detail or stand against one.
      for (const whole of bits) {
        let left = [whole]; const at = w.detail ? sheet(whole, 0) : undefined;
        if (at) for (const i of detailAt.near([at.x - at.ex, at.y - at.ey, at.z - at.ez], [at.x + at.ex, at.y + at.ey, at.z + at.ez])) { const v = details[i]; if (v !== w && (v.contents & CONTENTS.solid || v.contents === w.contents || inGlass(v, w))) left = left.flatMap((b) => {
          const j = v.sides.findIndex((q) => (q.plane ^ 1) === x.plane); if (j >= 0) { const h = v.sides[j].poly.slice().reverse(); return h.length > 2 && clipHole(b, h, n) ? without(b, h, n) : [b]; }
          return v.sides.some((q) => q.plane === x.plane) ? [b] : beyond(b, v.sides.map((q) => ({ n: planes.list[q.plane].normal, d: planes.list[q.plane].dist })));
        }); }
        show(whole, left);
      }
      if (used) emit(x.poly.map(vert), { planenum: x.plane, side: x.plane & 1, poly: x.poly, work: w, from, orig: -1 }, -1, orig);
    });

    fuse(outs, (q) => `${q.planenum},${q.work.sides[q.from].texinfo},${q.work.sides[q.from].side.smoothing},${q.work.detail},${[...q.leaves].map((c) => `${areaOf.get(c) ?? 0},${poolOf(c)}`)[0]}`, (q) => q.below || q.work.sides[q.from].under !== undefined || pickedOut.has(q.work.sides[q.from].side.id) || !(q.work.contents & CONTENTS.solid) || (texinfo[q.work.sides[q.from].texinfo].flags & SURF.sky) !== 0, planes, texinfo);
    const loose = outs.filter((q) => !q.node), onNode = new Map<Room, Out[]>(); for (const q of outs) if (q.node) { const l = onNode.get(q.node); if (l) l.push(q); else onNode.set(q.node, [q]); }

    // Corners of neighbours that lie along an edge become corners of it too, so that no cracks show.
    const loops = new Map<Out, number[]>(), grid = new Map<number, number[]>(), CELL = 128, keyOf3 = (x: number, y: number, z: number) => ((x + 1024) * 2048 + y + 1024) * 2048 + z + 1024;
    for (const f of outs) { const o = tidy(f.poly.map(vert)); if (new Set(o).size > 2 && area(o.map((v) => verts[v])) > 0.05) loops.set(f, o); }
    { const seen = new Set<number>(); for (const l of loops.values()) for (const v of l) if (!seen.has(v)) { seen.add(v); const [x, y, z] = verts[v], k = keyOf3(Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL)), g = grid.get(k); if (g) g.push(v); else grid.set(k, [v]); } }
    for (const [f, l] of loops) {
      const full: number[] = [];
      l.forEach((a, i) => {
        const b = l[(i + 1) % l.length], p = verts[a], e = sub(verts[b], p), long = len(e), dir = mul(e, 1 / long), on: [number, number][] = [], lo = p.map((q, k) => Math.floor((Math.min(q, verts[b][k]) - 0.1) / CELL)), hi = p.map((q, k) => Math.floor((Math.max(q, verts[b][k]) + 0.1) / CELL));
        full.push(a);
        for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const g = grid.get(keyOf3(x, y, z)); if (g) for (const v of g) { if (v === a || v === b) continue; const w = verts[v], qx = w[0] - p[0], qy = w[1] - p[1], qz = w[2] - p[2], t = qx * dir[0] + qy * dir[1] + qz * dir[2]; if (t <= 0.05 || t >= long - 0.05) continue; const u = qx - dir[0] * t, s = qy - dir[1] * t, r = qz - dir[2] * t; if (u * u + s * s + r * r < 0.0025) on.push([t, v]); } }
        on.sort((q, r) => q[0] - r[0]); for (const [, v] of on) if (!full.includes(v) && !l.includes(v)) full.push(v);
      });
      const s = full.slice(1, -1).reduce((q, v, i) => add(q, cross(sub(verts[v], verts[full[0]]), sub(verts[full[i + 2]], verts[full[0]]))), [0, 0, 0] as Vec3);
      // A sliver whose corners all fell together shows nothing.
      if (dot(s, planes.list[f.planenum].normal) > 0.05) loops.set(f, full); else loops.delete(f);
    }

    const firstface = faces.length, leafAt = new Map<Room, number>(), faceOf = new Map<Room, number[]>();
    // The game takes at most 32 corners on one, so the end of a finely rounded pillar is drawn in parts.
    const parts = (l: number[]): number[][] => { if (l.length > 32) for (let i = 0; i < l.length; i++) { const r = [...l.slice(i), ...l.slice(0, i)], a = r.slice(0, 32), b = [...r.slice(31), r[0]], big = (q: number[]) => area(q.map((v) => verts[v])) > 0.05; if (big(a) && big(b)) return [a, ...parts(b)]; } return [l]; };
    const face = (f: Out, node: number) => { if (loops.has(f)) for (const loop of parts(loops.get(f)!)) { const id = faces.length; emit(loop, f, node, faces); owners.push([f.work.index, ...(f.more ?? [])]); ids.push(f.work.sides[f.from].side.id); for (const l of f.leaves) { const g = faceOf.get(l); if (g) g.push(id); else faceOf.set(l, [id]); } } };
    const extra = new Map<Room, number[]>(), sink = (c: Room, w: Work, g: Vec3[]) => {
      if (!c.kids) { const e = extra.get(c); if (e) e.push(w.index); else extra.set(c, [w.index]); return; }
      let lo = Infinity, hi = -Infinity; for (const v of g) { const q = dot(c.plane!.n, v) - c.plane!.d; if (q < lo) lo = q; if (q > hi) hi = q; }
      if (hi > 0.02) sink(c.kids[0], w, g); if (lo < -0.02) sink(c.kids[1], w, g);
    };
    for (const w of list) if (w.door === undefined) sink(root, w, geoOf(w.s).verts);
    /** The brushes that reach into a room. */
    const held = (c: Room, to: Set<number>) => { if (c.kids) { held(c.kids[0], to); held(c.kids[1], to); } else for (const i of extra.get(c) ?? []) if (!to.has(i) && works[i].sides.every((x) => { const p = planes.list[x.plane]; return c.walls.some((q) => q.poly.some((v) => dot(p.normal, v) - p.dist < -0.02)); })) to.add(i); return to; };
    const write = (c: Room, lo: Vec3, hi: Vec3): number => {
      // A place with nothing open in it needs no nodes.
      if (!c.kids || !c.open) {
        const list = [...held(c, new Set())].sort((a, b) => a - b), contents = c.open ? c.in.reduce((n, b) => n | works[b].contents, 0) : CONTENTS.solid, b = c.box;
        leafs.push({ contents, cluster: contents & CONTENTS.solid ? -1 : group.get(c) ?? -1, areaFlags: 512 | (contents & CONTENTS.solid ? 0 : areaOf.get(c) ?? 0), mins: b.min.map(Math.floor), maxs: b.max.map(Math.ceil), firstface: 0, numfaces: 0, firstbrush: leafBrushes.length, numbrushes: list.length, water: contents & CONTENTS.solid ? -1 : poolOf(c) } as Leaf);
        leafBrushes.push(...list); leafAt.set(c, leafs.length - 1); return -leafs.length;
      }
      const i = nodes.length, plane = planes.find(c.plane!.n, c.plane!.d), n: Node = { planenum: plane & ~1, children: [0, 0], mins: lo.map(Math.floor) as Vec3, maxs: hi.map(Math.ceil) as Vec3, firstface: faces.length, numfaces: 0, area: 0 }; nodes.push(n);
      for (const f of onNode.get(c) ?? []) face(f, i);
      n.numfaces = faces.length - n.firstface;
      const [fh, bl] = [[...hi], [...lo]] as [Vec3, Vec3], cut = c.plane!, fl = [...lo] as Vec3, bh = [...hi] as Vec3;
      for (let a = 0; a < 3; a++) if (Math.abs(cut.n[a]) === 1) { if (cut.n[a] > 0) { fl[a] = Math.max(lo[a], cut.d); bh[a] = Math.min(hi[a], cut.d); } else { fh[a] = Math.min(hi[a], -cut.d); bl[a] = Math.max(lo[a], -cut.d); } }
      const front = write(c.kids[0], fl, fh), back = write(c.kids[1], bl, bh);
      n.children = plane & 1 ? [back, front] : [front, back]; return i;
    };
    let headnode = write(root, wide.min, wide.max);
    // Every model starts at a node. The game's tools, HammerAddons among them, do not expect a leaf there.
    if (headnode < 0) {
      leafs.push({ ...leafs[-headnode - 1], contents: 0, cluster: -1, areaFlags: 512, firstbrush: leafBrushes.length, numbrushes: 0, water: -1 } as Leaf);
      nodes.push({ planenum: planes.find([1, 0, 0], wide.max[0]) & ~1, children: [-leafs.length, headnode], mins: [...wide.min], maxs: [...wide.max], firstface: faces.length, numfaces: 0, area: 0 }); headnode = nodes.length - 1;
    }
    for (const f of loose) face(f, -1);
    // Displacements hang in no node and no leaf: the game finds their places by itself.
    if (world) discs.forEach(({ part, work }, i) => {
      const x = work.sides[0], loop = x.poly.map(vert), as = { planenum: x.plane, side: x.plane & 1, poly: x.poly, work, from: 0 };
      emit(loop, { ...as, orig: -1 }, -1, orig); part.poly = loop.map((v) => verts[v]).reverse(); part.face = faces.length; emit(loop, { ...as, orig: orig.length - 1 }, -1, faces);
      orig[orig.length - 1].dispinfo = i; Object.assign(faces[part.face], { dispinfo: i, size: dispSize(part.disp, part.poly, part.step), prims: 0, firstPrim: 0 }); orig[orig.length - 1].smoothing = faces[part.face].smoothing = 0; owners.push([0xffff]); ids.push(x.side.id);
    });
    for (const [c, l] of leafAt) { const f = faceOf.get(c) ?? []; leafs[l].firstface = leafFaces.length; leafs[l].numfaces = f.length; leafFaces.push(...f); }
    models.push({ mins: box.min, maxs: box.max, origin: [0, 0, 0], headnode, firstface, numfaces: faces.length - firstface });
  };
  model(at.get(WORLD) ?? [], true); const modelOf = new Map<number, number>();
  for (const e of ents) if (at.has(e.uid) && !HIDER.test(classOf(e))) { modelOf.set(e.uid, models.length); model(at.get(e.uid)!, false); }

  // Collision needs brushes with their slopes closed off, so that a box sliding past an edge does not catch on it.
  const outBrushes: { firstside: number; numsides: number; contents: number }[] = [], outSides: BrushSide[] = [];
  for (const w of works) {
    const first = outSides.length, l: BrushSide[] = [...w.sides.map((x) => ({ planenum: x.plane, texinfo: x.texinfo, dispinfo: 0, bevel: 0, thin: narrow(x.poly, planes.list[x.plane].normal) ? 1 : 0 })), ...bevels(w, planes).map((p) => ({ planenum: p, texinfo: w.sides[0].texinfo, dispinfo: 0, bevel: 1, thin: 0 }))];
    // The game expects the sides along the axes first, in this order.
    const place = (x: BrushSide) => { const p = planes.list[x.planenum]; return p.type < 3 ? p.type * 2 + (p.normal[p.type] > 0 ? 1 : 0) : 6; };
    outSides.push(...l.map((x, i) => [x, i] as const).sort((a, b) => place(a[0]) - place(b[0]) || a[1] - b[1]).map((q) => q[0])); outBrushes.push({ firstside: first, numsides: outSides.length - first, contents: w.contents });
  }

  const leafOf = (p: Vec3) => { let n = models[0].headnode; while (n >= 0) { const q = planes.list[nodes[n].planenum]; n = nodes[n].children[dot(q.normal, p) - q.dist > 0 ? 0 : 1]; } return -n - 1; };
  // Occluders are not drawn and stop nothing. The game only needs their sides.
  const hiders = new Map<Entity, number>(), occluded: Occluder[] = [];
  for (const e of ents) if (HIDER.test(classOf(e))) {
    const mine = at.get(e.uid) ?? [], polys: Occluder['polys'] = []; hiders.set(e, occluded.length);
    for (const w of mine) for (const x of w.sides) {
      if (x.poly.length < 3 || x.flags & SURF.nodraw && !(x.flags & SURF.trigger)) continue; const n = planes.list[x.plane].normal; let bits = [x.poly];
      for (const v of mine) if (v !== w && meets(v.box, w.box, 0.1)) bits = bits.flatMap((b) => { const j = v.sides.findIndex((q) => (q.plane & ~1) === (x.plane & ~1)); if (j < 0) return beyond(b, v.sides.map((q) => ({ n: planes.list[q.plane].normal, d: planes.list[q.plane].dist }))); const h = v.sides[j].plane === x.plane ? v.sides[j].poly : v.sides[j].poly.slice().reverse(); return (v.sides[j].plane !== x.plane || v.index < w.index) && h.length > 2 && clipHole(b, h, n) ? without(b, h, n) : [b]; });
      for (const b of bits) { const l = tidy(b.map(vert)); if (l.length > 2) polys.push({ plane: x.plane, verts: l.reverse() }); }
    }
    occluded.push({ name: keyOf(e, 'targetname') ?? '', polys });
  }
  // What stands on a surface marked for it casts no moving shadows there.
  const plainly = new Set(ents.filter((e) => /^info_no_dynamic_shadow$/i.test(classOf(e))).flatMap((e) => (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).map(Number)));
  if (plainly.size) faces.forEach((q, i) => { if (plainly.has(ids[i])) q.prims |= 0x8000; });

  // Named lights can be switched, so each name gets a style of its own. The game has 64, and 32 of them are its own.
  const styles = new Map<string, number>(), lamp = (e: Entity) => /^light(?!_dynamic)/i.test(classOf(e)) ? (keyOf(e, 'targetname') ?? '').toLowerCase() : ''; let unswitched = 0;
  for (const e of ents) { const n = lamp(e); if (!n || styles.has(n)) continue; if (styles.size < 32) styles.set(n, 32 + styles.size); else unswitched++; }
  if (unswitched) warnings.push(`The map has ${32 + unswitched} differently named lights. The game can only switch 32, so the other ${unswitched} stay as they are.`);
  const num = (e: Entity, k: string, or = 0) => { const v = keyOf(e, k); return v === undefined || v === '' || Number.isNaN(Number(v)) ? or : Number(v); };
  const decal = (name: string) => { const k = `overlay ${name.toLowerCase()}`; let t = blank.get(k); if (t === undefined) { t = texinfo.length; blank.set(k, t); texinfo.push({ tex: [0, 0, 0, -99999, 0, 0, 0, -99999], light: [0, 0, 0, -99999, 0, 0, 0, -99999], flags: 0, texdata: dataOf(name, known(name)) }); } return t; };
  const overlays: { e: Entity; id: number }[] = [], overlayLump = () => {
    const list = ents.filter((e) => /^info_overlay$/i.test(classOf(e))), out = new Uint8Array(list.length * 352), v = new DataView(out.buffer), fades = new Float32Array(list.length * 2), at = new Map<number, number[]>();
    faces.forEach((_, i) => { const l = at.get(ids[i]); if (l) l.push(i); else at.set(ids[i], [i]); });
    list.forEach((e, i) => {
      const t = decal(keyOf(e, 'material') ?? ''), o = i * 352, vec = (k: string) => parseVec(keyOf(e, k) ?? '0 0 0');
      const on = (keyOf(e, 'sides') ?? '').split(/\s+/).filter(Boolean).flatMap((x) => at.get(Number(x)) ?? []); if (on.length > 64) warnings.push(`Overlay ${e.id} lies on ${on.length} faces. Only 64 can show it.`);
      const n = Math.min(64, on.length), u = vec('BasisU'), w = vec('BasisV'), normal = vec('BasisNormal'), extra = [u[0], u[1], u[2], dot(cross(normal, u), w) < 0 ? 1 : 0];
      v.setInt32(o, i, true); v.setInt16(o + 4, t, true); v.setUint16(o + 6, n | (num(e, 'RenderOrder') & 3) << 14, true); for (let f = 0; f < n; f++) v.setInt32(o + 8 + f * 4, on[f], true);
      ['StartU', 'EndU', 'StartV', 'EndV'].forEach((x, q) => v.setFloat32(o + 264 + q * 4, num(e, x), true));
      for (let q = 0; q < 4; q++) { const p = vec(`uv${q}`); [p[0], p[1], extra[q]].forEach((x, a) => v.setFloat32(o + 280 + q * 12 + a * 4, x, true)); }
      vec('BasisOrigin').forEach((x, a) => v.setFloat32(o + 328 + a * 4, x, true)); normal.forEach((x, a) => v.setFloat32(o + 340 + a * 4, x, true));
      for (const [q, key, or] of [[0, 'fademindist', -1], [1, 'fademaxdist', 0]] as const) { const d = num(e, key, or); fades[i * 2 + q] = d > 0 ? d * d : d; }
      if (keyOf(e, 'targetname')) overlays.push({ e, id: i });
    });
    return { out, fades: new Uint8Array(fades.buffer), levels: new Uint8Array(list.length * 4), shore: shoreLump(shoreOverlays(ents), list.length, decal, (id) => at.get(id) ?? [], (s) => warnings.push(s)) };
  };
  /** Static props, with the open leaves each of them reaches into. */
  const propLump = () => {
    const names: string[] = [], reached: number[] = [], rows: { e: Entity; model: number; first: number; count: number }[] = [], lamps = new Map(ents.filter((e) => /^info_lighting$/i.test(classOf(e))).map((e) => [(keyOf(e, 'targetname') ?? '').toLowerCase(), parseVec(keyOf(e, 'origin') ?? '0 0 0')])), bad = new Set<string>();
    for (const e of ents) {
      if (!/^prop_static$/i.test(classOf(e))) continue;
      const model = (keyOf(e, 'model') ?? '').replace(/\\/g, '/'), p = o.prop?.(model.toLowerCase());
      if (!p?.fixed) { if (!bad.has(model)) { bad.add(model); warnings.push(p ? `The model ${model} was not made for prop_static, so it was left out.` : `The model ${model} was not found.`); } continue; }
      const m = compose(translation(parseVec(keyOf(e, 'origin') ?? '0 0 0')), anglesToMat(parseVec(keyOf(e, 'angles') ?? '0 0 0'))), first = reached.length, seen = new Set<number>();
      for (const h of p.hulls) {
        const pts = h.map((q) => applyPoint(m, q)), at = sheet(pts, 0), walk = (n: number) => {
          while (n >= 0) { const q = planes.list[nodes[n].planenum], [x, y, z] = q.normal, far = x * at.x + y * at.y + z * at.z - q.dist, by = Math.abs(x) * at.ex + Math.abs(y) * at.ey + Math.abs(z) * at.ez + 0.01; if (far >= by) { n = nodes[n].children[0]; continue; } if (far <= -by) { n = nodes[n].children[1]; continue; } let lo = Infinity, hi = -Infinity; for (const x of pts) { const d = dot(q.normal, x) - q.dist; if (d < lo) lo = d; if (d > hi) hi = d; } const [f, b] = nodes[n].children; if (lo >= 0) n = f; else if (hi <= 0) n = b; else { walk(f); n = b; } }
          if (leafs[-n - 1].cluster >= 0 && !(leafs[-n - 1].contents & CONTENTS.solid)) seen.add(-n - 1);
        };
        walk(models[0].headnode);
      }
      if (!seen.size) { warnings.push(`The static prop ${model} at ${keyOf(e, 'origin')} is outside the map.`); continue; }
      reached.push(...seen); let k = names.findIndex((x) => x.toLowerCase() === model.toLowerCase()); if (k < 0) k = names.push(model) - 1; rows.push({ e, model: k, first, count: seen.size });
    }
    const out = new Uint8Array(12 + names.length * 128 + reached.length * 2 + rows.length * 72), v = new DataView(out.buffer); let p = 4;
    v.setInt32(0, names.length, true); for (const n of names) { out.set(bytes(n.slice(0, 127)), p); p += 128; } v.setInt32(p, reached.length, true); p += 4; for (const l of reached) { v.setUint16(p, l, true); p += 2; } v.setInt32(p, rows.length, true); p += 4;
    for (const { e, model, first, count } of rows) {
      const on = (k: string) => num(e, k) !== 0, lamp = lamps.get((keyOf(e, 'lightingorigin') ?? '').toLowerCase()), color = parseVec(keyOf(e, 'rendercolor') ?? '255 255 255');
      [...parseVec(keyOf(e, 'origin') ?? '0 0 0'), ...parseVec(keyOf(e, 'angles') ?? '0 0 0')].forEach((x, a) => v.setFloat32(p + a * 4, x, true)); [model, first, count].forEach((x, a) => v.setUint16(p + 24 + a * 2, x, true));
      out[p + 30] = num(e, 'solid', 6); out[p + 31] = (num(e, 'fademaxdist') > 0 ? 1 : 0) | (lamp ? 2 : 0) | (on('disableflashlight') ? 4 : 0) | (on('ignorenormals') ? 8 : 0) | (on('disableshadows') ? 16 : 0) | (on('drawinfastreflection') ? 32 : 0) | (on('disablevertexlighting') ? 64 : 0) | (on('disableselfshadowing') ? 128 : 0);
      v.setInt32(p + 32, num(e, 'skin'), true); v.setFloat32(p + 36, Math.max(0, num(e, 'fademindist')), true); v.setFloat32(p + 40, Math.max(0, num(e, 'fademaxdist')), true); lamp?.forEach((x, a) => v.setFloat32(p + 44 + a * 4, x, true)); v.setFloat32(p + 56, num(e, 'fadescale', 1), true);
      ['mincpulevel', 'maxcpulevel', 'mingpulevel', 'maxgpulevel'].forEach((k, a) => { out[p + 60 + a] = num(e, k); }); [...color, num(e, 'renderamt', 255)].forEach((x, a) => { out[p + 64 + a] = x; }); p += 72;
    }
    return out;
  };
  const collision = () => {
    const out: Parameters<typeof writeCollide>[0] = [], props: string[] = [], prop = (n: string) => { let i = props.indexOf(n.toLowerCase()); if (i < 0) i = props.push(n.toLowerCase()) - 1; return Math.min(127, i + 1); };
    const piece = (w: Work, by: number, table: boolean) => { const p = (k: number) => pieceOf(w.sides.map((x) => ({ n: planes.list[x.plane].normal, d: planes.list[x.plane].dist, material: table ? prop(known(x.side.material).surfaceprop) : 0 })), w.index, k); return p(by) ?? (by ? p(0) : null); };
    const world = at.get(WORLD) ?? [], solids: Uint8Array[] = []; let head = '';
    // What stops everything, then what only stops some things. The numbers are the game's own masks.
    for (const [has, contents] of [[CONTENTS.solid | CONTENTS.window, 33570819], [CONTENTS.grate, CONTENTS.grate], [CONTENTS.playerclip, CONTENTS.playerclip], [CONTENTS.monsterclip, CONTENTS.monsterclip]]) {
      const list = world.filter((w) => w.contents & has).map((w) => piece(w, 0, true)).filter((x): x is Piece => !!x); if (!list.length) continue;
      head += `staticsolid {\n"index" "${solids.length}"\n"contents" "${contents}"\n}\n`; solids.push(writeSolid(list));
    }
    for (const p of pools) { const l = p.works.map((w) => piece(w, 0, false)).filter((x): x is Piece => !!x); if (!l.length) continue; head += `fluid {\n"index" "${solids.length}"\n"surfaceprop" "water"\n"damping" "0.010000"\n"contents" "${p.works[0].contents}"\n"surfaceplane" "0.000000 0.000000 1.000000 ${p.z.toFixed(6)} "\n"currentvelocity" "0.000000 0.000000 0.000000 "\n}\n`; solids.push(writeSolid(l)); }
    if (solids.length) out.push({ model: 0, solids, text: `${head}virtualterrain {}\nmaterialtable {\n${props.map((n, i) => `"${n}" "${i + 1}"\n`).join('')}}\n` });
    for (const [uid, model] of modelOf) {
      // Things that move are half a unit smaller, so that they do not scrape along the walls beside them.
      const mine = at.get(uid)!.filter((w) => w.contents & ~CONTENTS.detail), list = mine.map((w) => piece(w, 0.5, false)).filter((x): x is Piece => !!x); if (!list.length) continue;
      const m = measure(list), big = new Map<string, number>(); for (const w of mine) for (const x of w.sides) if (x.poly.length > 2) big.set(x.side.material, (big.get(x.side.material) ?? 0) + area(x.poly));
      const mat = known([...big].sort((a, b) => b[1] - a[1])[0][0]), mass = Math.max(1, (mat.thickness ? Math.min(m.volume, m.area * mat.thickness) : m.volume) * 0.0254 ** 3 * (mat.density ?? 2000));
      out.push({ model, solids: [writeSolid(list)], text: `solid {\n"index" "0"\n"mass" "${mass.toFixed(6)}"\n"surfaceprop" "${mat.surfaceprop}"\n"volume" "${m.volume.toFixed(6)}"\n}\n` });
    }
    return out;
  };
  /** What grows on the world's surfaces, and what a mapper put down by hand. Things that move grow nothing: vbsp leaves theirs at the middle of the map. */
  const growth = () => {
    const bars = works.filter((w) => w.owner !== WORLD && /^func_detail_blocker$/i.test(classOf(byId.get(w.owner)!))).map((w) => { const c = parseVec(keyOf(byId.get(w.owner)!, 'origin') ?? '0 0 0'); return w.sides.map((x) => ({ n: planes.list[x.plane].normal, d: planes.list[x.plane].dist + dot(planes.list[x.plane].normal, c) })); }), grounds: Ground[] = [];
    faces.slice(0, models[0].numfaces).forEach((q, i) => { const n = names[texdata[texinfo[q.texinfo].texdata].name], type = (flats.get(n) ?? o.material(n))?.grows; if (!type) return; const p = planes.list[q.planenum]; const t = q.dispinfo >= 0 ? discs[q.dispinfo]?.part : undefined; grounds.push({ type, material: n, id: ids[i], normal: p.normal, ...(t ? { spot: spotOn(t.disp, cornersOf(t.disp, t.poly)) } : {}), poly: Array.from({ length: q.numedges }, (_, k) => { const s = surfedges[q.firstedge + k]; return verts[s >= 0 ? edges[s * 2] : edges[-s * 2 + 1]]; }) }); });
    return growthLump({ types: o.growth ?? new Map(), grounds, ents, leafOf, barred: (p) => bars.some((b) => b.every((q) => dot(q.n, p) <= q.d)), usable: (m) => o.prop?.(m)?.fixed, warn: (s) => warnings.push(s) });
  };
  const over = overlayLump(), named = new Map(overlays.map((x) => [x.e, x.id])), details = growth();
  const ladderWay = (e: Entity) => { const w = /^func_ladder$/i.test(classOf(e)) ? at.get(e.uid)?.at(-1) : undefined; if (!w) return undefined; const q = outBrushes[w.index]; return planes.list[outSides[q.firstside + q.numsides - 1].planenum].normal; };
  const text = [entity([['world_maxs', vecStr(reach.max.map((x) => Math.trunc(Number(x.toFixed(2)))) as Vec3)], ['world_mins', vecStr(reach.min.map((x) => Math.trunc(Number(x.toFixed(2)))) as Vec3)], ...data.meta.world.filter(([k]) => !/^(classname|world_m(ins|axs)|mapversion)$/i.test(k)), ['classname', 'worldspawn'], ['mapversion', String(o.revision ?? 0)], ['hammerid', String(data.meta.worldId)]], data.meta.worldOutputs)];
  for (const e of ents) if (!SPENT.test(classOf(e)) && (!/^info_overlay$/i.test(classOf(e)) || named.has(e))) { const m = modelOf.get(e.uid), style = styles.get(lamp(e)), blink = num(e, 'style') !== 0 ? keyOf(e, 'style')! : undefined, as = rewritten(e, { occluder: hiders.get(e), way: ladderWay(e) }); text.push(entity([...(style && blink ? [['defaultstyle', blink] as [string, string]] : []), ...as.first, ...(m === undefined ? [] : [['model', `*${m}`] as [string, string]]), ...(portalKeys.has(e.uid) ? [['portalnumber', String(portalKeys.get(e.uid))] as [string, string]] : []), ...(named.has(e) ? [['OverlayID', String(named.get(e))] as [string, string]] : []), ...e.keys.filter(([k]) => !/^(classname|portalnumber)$/i.test(k) && !as.drop?.test(k) && !(style && (/^style$/i.test(k) || blink && /^defaultstyle$/i.test(k)))), ...(style ? [['style', String(style)] as [string, string]] : []), ['classname', named.has(e) ? 'info_overlay_accessor' : as.cls], ['hammerid', String(e.id)]], e.outputs)); }

  const areaLumps = () => {
    const rows: { key: number; to: number; first: number; count: number; plane: number }[] = [], clip: Vec3[] = [], list = [0, 0];
    for (let a = 1; a <= Math.max(1, areas); a++) { const from = rows.length; for (const d of doors) { const i = d.areas.indexOf(a); if (i < 0) continue; rows.push({ key: d.key, to: d.areas[1 - i], first: clip.length, count: d.verts.length, plane: d.plane ^ i }); clip.push(...d.verts); } list.push(rows.length - from, from + 1); }
    const v = new DataView(new ArrayBuffer((rows.length + 1) * 12)); rows.forEach((r, i) => { [r.key, r.to, r.first, r.count].forEach((x, k) => v.setUint16((i + 1) * 12 + k * 2, x, true)); v.setInt32((i + 1) * 12 + 8, r.plane, true); });
    put(LUMP.AREAS, i32(list)); put(LUMP.AREAPORTALS, new Uint8Array(v.buffer)); if (clip.length) put(LUMP.CLIPPORTALVERTS, packVec(clip));
  };
  const lumps: Lump[] = Array.from({ length: 64 }, () => ({ data: new Uint8Array(0), version: 0, fourCC: 0, at: 0, pad: new Uint8Array(0) })), b: Bsp = { version: 21, revision: o.revision ?? 0, lumps, tail: new Uint8Array(0) };
  const put = (i: number, d: Uint8Array, version = 0) => { lumps[i] = { ...lumps[i], data: d, version }; }, i32 = (l: number[]) => new Uint8Array(Int32Array.from(l).buffer), u16 = (l: number[]) => new Uint8Array(Uint16Array.from(l, (x) => x & 0xffff).buffer);
  const start: number[] = []; let strings = ''; for (const n of names) { start.push(strings.length); strings += n + '\0'; }
  if (pools.length) if (!ents.some((e) => /^water_lod_control$/i.test(classOf(e)))) text.push(entity([['cheapwaterenddistance', '2000'], ['cheapwaterstartdistance', '1000'], ['classname', 'water_lod_control']], []));
  put(LUMP.ENTITIES, bytes(text.join('') + '\0')); put(LUMP.PLANES, packPlanes(planes.list)); put(LUMP.TEXDATA, packTexdatas(texdata)); put(LUMP.TEXINFO, packTexinfos(texinfo)); put(LUMP.VERTEXES, packVec(verts)); put(LUMP.NODES, packNodes(b, nodes));
  put(LUMP.FACES, packFaces(b, faces), 1); put(LUMP.ORIGINALFACES, packFaces(b, orig)); put(LUMP.LEAFS, packLeafs(b, leafs), 1); put(LUMP.EDGES, packIndexes(b, edges)); put(LUMP.SURFEDGES, i32(surfedges)); put(LUMP.MODELS, packModels(models)); put(LUMP.LEAFFACES, packIndexes(b, leafFaces)); put(LUMP.LEAFBRUSHES, packIndexes(b, leafBrushes));
  put(LUMP.BRUSHES, packBrushes(outBrushes)); put(LUMP.BRUSHSIDES, packSides(b, outSides)); put(LUMP.OCCLUSION, occluderLump(occluded, verts, (p) => leafs[leafOf(p)].areaFlags & 511, (s) => warnings.push(s)), 2); areaLumps(); if (discs.length) { const l = dispLumps(discs.map((x) => x.part)); put(LUMP.DISPINFO, l.info); put(LUMP.DISP_VERTS, l.verts); put(LUMP.DISP_TRIS, l.tris); put(LUMP.DISP_SAMPLES, l.samples); put(LUMP.PHYSDISP, l.phys); } else put(LUMP.PHYSDISP, u16([0])); put(LUMP.MAP_FLAGS, i32([0]));
  put(LUMP.FACEIDS, u16(ids)); { const l: number[] = []; put(LUMP.FACEBRUSHLIST, u16(owners.flatMap((w) => { if (w.length < 2) return [1, w[0]]; l.push(...w); return [w.length, l.length - w.length]; }))); put(LUMP.FACEBRUSHES, u16(l)); } put(LUMP.LEAFMINDISTTOWATER, u16(leafs.map(() => 0))); put(LUMP.FACE_MACRO, u16(faces.map(() => 0xffff))); put(LUMP.TEXDATA_STRING_DATA, bytes(strings)); put(LUMP.TEXDATA_STRING_TABLE, i32(start));
  { const n: Vec3[] = [], k: number[] = []; for (const f of faces) { k.push(...Array<number>(f.numedges).fill(n.length)); n.push(planes.list[f.planenum].normal); } put(LUMP.VERTNORMALS, packVec(n)); put(LUMP.VERTNORMALINDICES, packIndexes(b, k)); }
  if (prims.length) { put(LUMP.PRIMITIVES, packPrimitives(b, prims)); put(LUMP.PRIMINDICES, packIndexes(b, primIndex)); }
  put(LUMP.PHYSCOLLIDE, writeCollide(collision()));
  if (pools.length) { const v = new DataView(new ArrayBuffer(pools.length * 12)); pools.forEach((p, i) => { v.setFloat32(i * 12, p.z, true); v.setFloat32(i * 12 + 4, p.low, true); v.setInt16(i * 12 + 8, p.texinfo, true); }); put(LUMP.LEAFWATERDATA, new Uint8Array(v.buffer));
    for (const p of pools) if (p.material) { const n = p.material.toLowerCase().replace(/\\/g, '/'), deep = Math.round(p.z - p.low); files.set(`materials/${home}/${n}_depth_${deep}.vmt`, bytes(`"patch"\n{\n\t"include"\t\t"materials/${n}.vmt"\n\t"insert"\n\t{\n\t\t"$waterdepth"\t\t"${deep}"\n\t}\n}\n`)); } }
  put(LUMP.OVERLAYS, over.out); put(LUMP.OVERLAY_FADES, over.fades); put(61, over.levels); if (over.shore.length) put(50, over.shore);
  put(LUMP.CUBEMAPS, i32(cubes.flatMap((c) => [...c.at, c.size])));
  for (const n of ['cubemapdefault', ...cubes.map((c) => 'c' + c.at.join('_'))]) { files.set(`materials/${home}/${n}.vtf`, blankCube(false)); files.set(`materials/${home}/${n}.hdr.vtf`, blankCube(true)); }
  put(LUMP.PAKFILE, packPak([...files].map(([name, d]) => ({ name, data: d }))));
  return { bsp: withGame(b, [{ id: 'sprp', flags: 0, version: 9, data: propLump() }, { id: 'dprp', flags: 0, version: 4, data: details }]), prt, report: { brushes: works.length, faces: faces.length, leaves: leafs.length, clusters, portals, leak, warnings } };
}

/** Where a grate and glass fill the same place, only the glass is there. */
const inGlass = (v: Work, w: Work) => (v.contents & (CONTENTS.solid | CONTENTS.window)) === CONTENTS.window && (w.contents & (CONTENTS.solid | CONTENTS.window | CONTENTS.grate)) === CONTENTS.grate;
/** What of a flat piece lies outside a convex shape. */
function beyond(poly: Vec3[], shape: Plane[]): Vec3[][] {
  const out: Vec3[][] = []; let rest = poly;
  for (const p of shape) { const f = clip(rest, flipped(p), 0.01); if (f.length > 2 && area(f) > 0.05) out.push(f); rest = clip(rest, p, 0.01); if (rest.length < 3 || area(rest) < 0.05) return [poly]; }
  return out;
}
/** The game fills a face like a fan from its first corner. That misses points in the middle of an edge beside that corner, so another corner is picked, or the triangles are listed when none will do. */
function turned(p: Vec3[], n: Vec3): { start: number; tris: number[] | null } {
  const c = p.length, bend = (a: number, b: number, d: number) => { const u = sub(p[b], p[a]), v = sub(p[d], p[b]); return dot(cross(u, v), n) / (len(u) * len(v) || 1); }, corner = p.map((_, i) => Math.abs(bend((i + c - 1) % c, i, (i + 1) % c)) > 1e-3);
  if (corner.every(Boolean)) return { start: 0, tris: null };
  for (let i = 0; i < c; i++) if (corner[i] && corner[(i + 1) % c] && corner[(i + c - 1) % c]) return { start: i, tris: null };
  // Cuts off the ear with the widest smallest angle each time.
  const left = p.map((_, i) => i), tris: number[] = [];
  while (left.length > 3) {
    let best = -1, top = 1e-4;
    for (let i = 0; i < left.length; i++) {
      const l = left[(i + left.length - 1) % left.length], m = left[i], r = left[(i + 1) % left.length], q = Math.min(Math.abs(bend(l, m, r)), Math.abs(bend(m, r, l)), Math.abs(bend(r, l, m)));
      // What stays must not become a line.
      if (q > top && left.some((k) => k !== l && k !== m && k !== r && Math.abs(bend(l, r, k)) > 1e-3)) { top = q; best = i; }
    }
    if (best < 0) break;
    tris.push(left[(best + left.length - 1) % left.length], left[best], left[(best + 1) % left.length]); left.splice(best, 1);
  }
  for (let i = 2; i < left.length; i++) tris.push(left[0], left[i - 1], left[i]);
  return { start: 0, tris };
}
const overlap = (a: Sheet, b: Sheet) => Math.abs(a.x - b.x) <= a.ex + b.ex + 0.01 && Math.abs(a.y - b.y) <= a.ey + b.ey + 0.01 && Math.abs(a.z - b.z) <= a.ez + b.ez + 0.01;
const middle = (p: Vec3[]): Vec3 => { let x = 0, y = 0, z = 0; for (const v of p) { x += v[0]; y += v[1]; z += v[2]; } const k = 1 / p.length; return [x * k, y * k, z * k]; };
const clipHole = (poly: Vec3[], hole: Vec3[], n: Vec3) => { let p = poly; for (let i = 0; i < hole.length && p.length > 2; i++) { const e = norm(cross(sub(hole[(i + 1) % hole.length], hole[i]), n)); p = clip(p, { n: e, d: dot(e, hole[i]) }, 0.01); } return p.length > 2 && area(p) > 0.05; };
/** The room just in front of a flat piece, past any wall that stands for its plane. */
const ahead = (root: Room, poly: Vec3[], n: Vec3) => roomAt(root, add(middle(poly), mul(n, THIN + 0.05)));
/** Without corners that came out as the same point. */
const tidy = (l: number[]) => { const o = l.filter((v, i) => v !== l[(i + 1) % l.length]); return o.length > 2 ? o : l; };
interface Part { poly: Vec3[]; leaves: Set<Room>; nodes: Set<Room | undefined> }
/** Two pieces with a common edge as one, if that has no dents. */
function united(a: Vec3[], b: Vec3[], n: Vec3): Vec3[] | null {
  const close = (a: Vec3, b: Vec3) => Math.abs(a[0] - b[0]) < 0.02 && Math.abs(a[1] - b[1]) < 0.02 && Math.abs(a[2] - b[2]) < 0.02, turn = (a: Vec3, b: Vec3, c: Vec3) => dot(cross(sub(b, a), sub(c, b)), n);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    const b1 = b[(j + 1) % b.length]; if (!close(a[i], b1) || !close(a[(i + 1) % a.length], b[j])) continue;
    const l: Vec3[] = []; for (let k = 1; k <= a.length; k++) l.push(a[(i + k) % a.length]); for (let k = 2; k < b.length; k++) l.push(b[(j + k) % b.length]);
    const flat = l.filter((v, k) => Math.abs(turn(l[(k + l.length - 1) % l.length], v, l[(k + 1) % l.length])) > 1e-3 * Math.max(1, dist(v, l[(k + 1) % l.length]))), sign = flat.map((v, k) => turn(flat[(k + flat.length - 1) % flat.length], v, flat[(k + 1) % flat.length]));
    if (flat.length > 2 && (sign.every((s) => s > 0) || sign.every((s) => s < 0))) return flat;
  }
  return null;
}
/** Puts pieces back together where the result has no dents. */
function join(parts: Part[], n: Vec3): Part[] {
  const list = [...parts];
  for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) {
    if (j === i) continue; const m = united(list[i].poly, list[j].poly, n); if (!m) continue;
    list[i] = { poly: m, leaves: new Set([...list[i].leaves, ...list[j].leaves]), nodes: new Set([...list[i].nodes, ...list[j].nodes]) }; list.splice(j, 1); if (j < i) i--; j = -1;
  }
  return list;
}
/** Neighbours on different brushes that look the same become one surface, as long as it still fits one piece of light. */
function fuse(outs: Out[], kind: (q: Out) => string, alone: (q: Out) => boolean, planes: Planes, texinfo: TexInfo[]) {
  const by = new Map<string, Out[]>(), gone = new Set<Out>(); for (const q of outs) if (!alone(q)) { const k = kind(q), l = by.get(k); if (l) l.push(q); else by.set(k, [q]); }
  const key = (v: Vec3) => ((Math.round(v[0]) + 65536) * 131072 + Math.round(v[1]) + 65536) * 131072 + Math.round(v[2]) + 65536;
  for (const l of by.values()) if (l.length > 1) {
    const n = planes.list[l[0].planenum].normal, t = texinfo[l[0].work.sides[l[0].from].texinfo], at = new Map<number, Set<Out>>(), put = (q: Out) => { for (const v of q.poly) { const k = key(v), s = at.get(k); if (s) s.add(q); else at.set(k, new Set([q])); } };
    l.forEach(put);
    for (const q of l) for (let again = !gone.has(q); again;) {
      again = false;
      search: for (const v of q.poly) for (const o of at.get(key(v)) ?? []) {
        if (o === q || gone.has(o)) continue; const m = united(q.poly, o.poly, n); if (!m || luxels(m, t).length > 1) continue;
        const mine = [q.work.index, ...(q.more ?? [])], more = [o.work.index, ...(o.more ?? [])].filter((b) => !mine.includes(b)); q.poly = m; if (more.length) q.more = [...(q.more ?? []), ...more]; q.leaves = new Set([...q.leaves, ...o.leaves]); if (q.node !== o.node) q.node = undefined;
        gone.add(o); put(q); again = true; break search;
      }
    }
  }
  if (gone.size) { const left = outs.filter((q) => !gone.has(q)); outs.length = 0; outs.push(...left); }
}
/** The game takes at most 32 lightmap squares along each side of a face. */
function luxels(poly: Vec3[], t: TexInfo): Vec3[][] {
  if (t.flags & (SURF.nolight | SURF.sky)) return [poly];
  let list = [poly];
  for (let a = 0; a < 2; a++) {
    const v = t.light.slice(a * 4, a * 4 + 3) as Vec3, k = len(v); if (!k) continue;
    list = list.flatMap((p) => {
      const out: Vec3[][] = []; let rest = p;
      for (;;) { const q = rest.map((x) => dot(v, x) + t.light[a * 4 + 3]), lo = Math.floor(Math.min(...q) + 0.001), hi = Math.ceil(Math.max(...q) - 0.001); if (hi - lo <= 32) { out.push(rest); return out; } const cut: Plane = { n: mul(v, 1 / k), d: (lo + 32 - t.light[a * 4 + 3]) / k }, near = clip(rest, cut), far = clip(rest, flipped(cut)); if (near.length < 3 || far.length < 3) { out.push(rest); return out; } out.push(near); rest = far; }
    });
  }
  return list;
}
/** At most 16 units across. */
const narrow = (p: Vec3[], n: Vec3) => p.some((a, i) => { const e = sub(p[(i + 1) % p.length], a), l = len(e); if (l < 1e-3) return false; const m = cross(n, mul(e, 1 / l)), q = p.map((v) => dot(m, v)); return Math.max(...q) - Math.min(...q) <= 16.01; });
/** Planes that close a brush off for boxes: one along each axis, then one along each sloping edge. */
function bevels(w: Work, planes: Planes): number[] {
  const g = geoOf(w.s), have = new Set(w.sides.map((x) => x.plane)), out: number[] = [];
  const put = (n: Vec3, d: number) => { const i = planes.find(n, d); if (!have.has(i)) { have.add(i); out.push(i); } };
  for (let a = 0; a < 3; a++) for (const s of [1, -1]) { const n: Vec3 = [0, 0, 0]; n[a] = s; put(n, s > 0 ? w.box.max[a] : -w.box.min[a]); }
  if (w.sides.every((x) => planes.list[x.plane].type < 3)) return out;
  for (const [i, j] of g.edges) {
    const e = norm(sub(g.verts[j], g.verts[i])); if (e.some((x) => Math.abs(x) > 1 - 1e-6)) continue;
    for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
      const axis: Vec3 = [0, 0, 0]; axis[a] = s; const c = cross(e, axis); if (len(c) < 0.5) continue;
      const n = norm(c), d = dot(n, g.verts[i]); if (g.verts.every((v) => dot(n, v) <= d + 0.1) && !w.sides.some((x) => dot(planes.list[x.plane].normal, n) > 0.9999)) put(n, d);
    }
  }
  return out;
}
const entity = (keys: [string, string][], outs: Entity['outputs']) => `{\n${keys.map(([k, v]) => `"${k}" "${v}"\n`).join('')}${outs.map((x) => `"${x.name}" "${[x.target, x.input, x.param, x.delay, x.times].join('\x1b')}"\n`).join('')}}\n`;
