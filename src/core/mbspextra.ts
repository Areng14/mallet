import { LUMP } from './bsp';
import { block, type KV, parseKV } from './kv';
import { cross, dot, len, norm, parseVec, sub, type Vec3, vecStr } from './math';
import { classOf, type Disp, type Entity, keyOf, type Solid } from './model';
import { geoOf } from './solid';
import type { MapData } from './vmf';

// The less common things vbsp writes: detail props, occluders, ladders and overlays on a shore. mbsp.ts says where they go.

const num = (s: string | undefined, or = 0) => { const n = parseFloat(s ?? ''); return Number.isFinite(n) ? n : or; }, nums = (s: string | undefined) => (s ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x)), f = Math.fround;

// Detail props: small models and sprites strewn over a surface, by a list that comes with the game.
/** Something that grows: a model, or a picture and its shape. */
export interface Sprout { model?: string; sprite?: { box: number[]; type: number; spread: number; sway: number; angle: number; size: number }; /** Its share, counted up. */ amount: number; upright: boolean; /** Cosines of the slopes from where it gets rarer, and where it stops. */ rare: number; none: number; orient: number }
export interface Growth { density: number; groups: { alpha: number; sprouts: Sprout[] }[] }
/** Reads a detail.vbsp. */
export function readGrowth(text: string): Map<string, Growth> {
  const out = new Map<string, Growth>(), root = parseKV(text).find((k) => k.kids);
  for (const t of root?.kids ?? []) {
    if (!t.kids || out.has(t.key.toLowerCase())) continue;
    const g: Growth = { density: num(t.kids.find((k) => k.key.toLowerCase() === 'density')?.value), groups: [] }; out.set(t.key.toLowerCase(), g);
    for (const p of t.kids) {
      if (!p.kids) continue;
      const get = (l: KV[], n: string) => l.find((k) => k.key.toLowerCase() === n && k.value !== undefined)?.value, alpha = num(get(p.kids, 'alpha'), 1), sprouts: Sprout[] = []; let total = 0;
      for (const { kids: k } of p.kids) {
        if (!k) continue;
        const v = (n: string) => get(k, n), model = v('model'), pic = v('sprite'), slope = (n: string) => Math.cos(num(v(n), 180) * Math.PI / 180), none = slope('maxangle'); let sprite: Sprout['sprite'];
        if (model === undefined && pic === undefined) continue;
        if (model === undefined) {
          const [x, y, w, h, all] = nums(pic); if (!(all > 0)) throw new Error(`The detail type ${t.key} has a sprite without a place in its picture.`);
          const s = nums(v('spritesize')), box = s.length > 3 ? [-s[0] * s[2], s[3] - s[1] * s[3], s[2] - s[0] * s[2], -s[1] * s[3]] : [-10, 20, 10, 0], shape = (v('sprite_shape') ?? '').toLowerCase();
          sprite = { box: [...box, (x + 0.5) / all, (y + 0.5) / all, (x + w - 0.5) / all, (y + h - 0.5) / all], type: shape === 'cross' ? 2 : shape === 'tri' ? 3 : 1, spread: num(v('spriterandomscale')), sway: Math.trunc(255 * clamp(num(v('sway')), 0, 1)), angle: Math.trunc(num(v('shape_angle'))), size: Math.trunc(255 * clamp(num(v('shape_size')), 0, 1)) };
        }
        total += num(v('amount'), 1); sprouts.push({ ...(sprite ? { sprite } : { model }), amount: total, upright: num(v('upright')) !== 0, none, rare: Math.max(slope('minangle'), none), orient: num(v('detailorientation')) });
      }
      if (total > 1) for (const s of sprouts) s.amount /= total;
      const i = g.groups.findIndex((q) => q.alpha >= alpha); g.groups.splice(i < 0 ? g.groups.length : i, 0, { alpha, sprouts });
    }
  }
  return out;
}
/** The models a list can place. */
export const growthModels = (l: Map<string, Growth>) => [...l.values()].flatMap((g) => g.groups.flatMap((q) => q.sprouts.flatMap((s) => s.model ?? [])));

/** The number makers vbsp uses, so that a surface gets the same props as from vbsp, build after build. */
class Dice {
  private s = 0; private id = 0; private y = 0; private v = new Array<number>(32).fill(0); private spare: number | undefined;
  seed(n: number) { this.s = n >>> 0; this.id = -Math.abs(n); this.y = 0; }
  /** 0 to 1, like C's rand. */
  roll() { this.s = Math.imul(this.s, 214013) + 2531011 >>> 0; return (this.s >>> 16 & 0x7fff) / 0x7fff; }
  private next() {
    const step = () => { const k = Math.trunc(this.id / 127773); this.id = 16807 * (this.id - k * 127773) - 2836 * k; if (this.id < 0) this.id += 2147483647; };
    if (this.id <= 0 || !this.y) { this.id = -this.id < 1 ? 1 : -this.id; for (let j = 39; j >= 0; j--) { step(); if (j < 32) this.v[j] = this.id; } this.y = this.v[0]; }
    step(); const j = Math.trunc(this.y / 67108864) & 31; this.y = this.v[j]; this.v[j] = this.id; return Math.min(this.y / 2147483647, 1 - 1.2e-7);
  }
  /** Around `mid`, most of them within `spread`. */
  bell(mid: number, spread: number) {
    if (this.spare !== undefined) { const x = this.spare; this.spare = undefined; return spread * x + mid; }
    for (;;) { const a = 2 * this.next() - 1, b = 2 * this.next() - 1, r = a * a + b * b; if (r > 1 || r === 0) continue; const k = Math.sqrt(-2 * Math.log(r) / r); this.spare = a * k; return spread * (b * k) + mid; }
  }
}

/** A surface that may grow something. Corners as they are in the map, clockwise from the front. */
export interface Ground { type: string; material: string; /** The side's own number. */ id: number; normal: Vec3; poly: Vec3[]; /** Terrain: where a spot of it is, given how far along both ways, and how much of the second texture shows. */ spot?: (u: number, v: number) => { at: Vec3; normal: Vec3; alpha: number } }
export interface GrowthNeeds { types: Map<string, Growth>; grounds: Iterable<Ground>; ents: Entity[]; leafOf: (p: Vec3) => number; /** Whether nothing may grow there. */ barred: (p: Vec3) => boolean; /** Whether a model can be used. */ usable: (model: string) => boolean | undefined; warn: (s: string) => void }
/** Where on a piece of terrain a place is, given as how far along it is both ways. `c` are its corners, from the one it starts at. */
export function spotOn(d: Disp, c: Vec3[]): NonNullable<Ground['spot']> {
  const w = Math.round(Math.sqrt(d.normals.length)), at = d.normals.map((n, i) => { const v = Math.floor(i / w) / (w - 1), u = i % w / (w - 1); return n.map((x, k) => (c[0][k] * (1 - v) + c[1][k] * v) * (1 - u) + (c[3][k] * (1 - v) + c[2][k] * v) * u + x * d.distances[i] + d.offsets[i][k]) as Vec3; });
  return (u, v) => {
    const x = f(u * f(w - 1.000001)), y = f(v * f(w - 1.000001)), i = Math.trunc(x), j = Math.trunc(y), a = x - i, b = y - j, o = j * w + i;
    // Squares are split one way and the other in turn.
    const mix: [number, number][] = o & 1 ? a + b >= 1 ? [[o + w, 1 - a], [o + w + 1, a + b - 1], [o + 1, 1 - b]] : [[o, 1 - a - b], [o + w, b], [o + 1, a]] : a < b ? [[o, 1 - b], [o + w, b - a], [o + w + 1, a]] : [[o, 1 - a], [o + w + 1, b], [o + 1, a - b]];
    const sum = (l: Vec3[]) => [0, 1, 2].map((k) => mix.reduce((s, [p, h]) => s + l[p][k] * h, 0)) as Vec3; const [p, q, r] = mix.map(([k]) => at[k]); return { at: sum(at), normal: norm(cross(sub(r, p), sub(q, p))), alpha: mix.reduce((s, [p, h]) => s + (d.alphas[p] ?? 0) * h, 0) / 255 };
  };
}
/** The most the game has numbers for. */
const MOST = 65535;
interface Prop { at: Vec3; turn: Vec3; what: number; leaf: number; orient: number; type: number; sway: number; angle: number; size: number; scale: number }
/** The game lump with every detail prop, in the order of the leaves they stand in. */
export function growthLump(o: GrowthNeeds): Uint8Array {
  const models: string[] = [], pics: number[][] = [], picAt = new Map<string, number>(), props: Prop[] = [], dice = new Dice(), said = new Set<string>(); let left = 0;
  const once = (s: string) => { if (!said.has(s)) { said.add(s); o.warn(s); } };
  const put = (at: Vec3, turn: Vec3, s: Pick<Sprout, 'model' | 'sprite' | 'orient'>, scale: number) => {
    if (o.barred(at)) return; let what: number;
    if (s.sprite) { const k = s.sprite.box.map(f).join(), i = picAt.get(k); what = i ?? pics.push(s.sprite.box) - 1; if (i === undefined) picAt.set(k, what); }
    else {
      const n = (s.model ?? '').replace(/\\/g, '/'), ok = o.usable(n.toLowerCase());
      if (!ok) { once(ok === false ? `The model ${n} was not made to stand still, so it cannot be a detail prop.` : `The model ${n} was not found.`); return; }
      what = models.findIndex((x) => x.toLowerCase() === n.toLowerCase()); if (what < 0) what = models.push(n) - 1;
    }
    if (props.length >= MOST) { left++; return; }
    props.push({ at, turn, what, leaf: o.leafOf(at), orient: s.orient, type: s.sprite?.type ?? 0, sway: s.sprite?.sway ?? 0, angle: s.sprite?.angle ?? 0, size: s.sprite?.size ?? 0, scale });
  };
  const grow = (s: Sprout, at: Vec3, n: Vec3) => {
    if (n[2] < s.none || n[2] < s.rare && dice.roll() > (n[2] - s.none) / (s.rare - s.none)) return;
    let turn: Vec3; const spin = 360 * dice.roll();
    if (s.upright) turn = [0, spin, 0];
    else {
      // Any way round, as long as it stands straight on the surface.
      const z = norm(n), y = norm(cross(z, Math.abs(z[0]) - 1 > -1e-3 ? [0, 1, 0] : [1, 0, 0])), x = norm(cross(y, z)), a = spin * Math.PI / 180, c = Math.cos(a), i = Math.sin(a), X = x.map((q, k) => q * c + y[k] * i) as Vec3, Y = x.map((q, k) => y[k] * c - q * i) as Vec3, flat = Math.hypot(X[0], X[1]);
      turn = (flat > 0.001 ? [Math.atan2(-X[2], flat), Math.atan2(X[1], X[0]), Math.atan2(Y[2], z[2])] : [Math.atan2(-X[2], flat), Math.atan2(-Y[0], Y[1]), 0]).map((q) => q * 180 / Math.PI) as Vec3;
    }
    put(at, turn, s, s.sprite ? s.sprite.spread ? Math.abs(dice.bell(1, s.sprite.spread)) : 1 : 0);
  };
  const pick = (g: Growth, alpha: number): Sprout | undefined => {
    let a = 0; while (a < g.groups.length - 1 && alpha >= g.groups[a + 1].alpha) a++;
    if (a < g.groups.length - 1) { const from = g.groups[a].alpha, all = g.groups[a + 1].alpha - from; if (dice.roll() <= (all ? (alpha - from) / all : 0)) a++; }
    const r = dice.roll(); return g.groups[a]?.sprouts.find((s) => r <= s.amount);
  };
  const cut = new Map<number, number>();
  for (const s of o.grounds) {
    const g = o.types.get(s.type.toLowerCase()); if (!g) { once(`The material ${s.material.replace(/^maps\/[^/]+\/(.*)_wvt_patch$/, '$1')} should grow ${s.type}, which ${o.types.size ? 'is not in the list of detail types' : 'needs a detail.vbsp that was not found'}, so nothing grows on it.`); continue; }
    if (!g.groups.length) continue;
    // Pieces of one side start from different numbers, or all of them would look the same. vbsp's do.
    const nth = cut.get(s.id) ?? 0; cut.set(s.id, nth + 1); dice.seed((s.id & 0xffff) + nth * 65536);
    const e = s.poly.map((p) => sub(p, s.poly[0])), at = (u: number, v: number, i: number) => s.poly[0].map((p, k) => p + e[i][k] * u + e[i + 1][k] * v) as Vec3, count = (area: number) => Math.trunc(f(f(area) * f(g.density) * f(0.000001)));
    if (s.spot) { let area = 0; for (let i = 1; i < e.length - 1; i++) area += len(cross(e[i], e[i + 1])) / 2; for (let k = count(area); k > 0; k--) { const u = dice.roll(), v = dice.roll(), q = s.spot(u, v), p = pick(g, q.alpha); if (p) grow(p, q.at, q.normal); } continue; }
    for (let i = 1; i < e.length - 1; i++) for (let k = count(len(cross(e[i], e[i + 1])) / 2); k > 0; k--) {
      let u = dice.roll(), v = dice.roll(); if (v > 1 - u) { u = 1 - u; v = 1 - v; }
      const p = pick(g, 1); if (p) grow(p, at(u, v, i), s.normal);
    }
  }
  for (const e of o.ents) {
    const c = classOf(e).toLowerCase(), v = (k: string) => parseVec(keyOf(e, k) ?? '0 0 0'), orient = num(keyOf(e, 'detailorientation')); if (!/^(prop_detail|detail_prop|prop_detail_sprite)$/.test(c)) continue;
    if (c !== 'prop_detail_sprite') { put(v('origin'), v('angles'), { model: keyOf(e, 'model') ?? '', orient }, 0); continue; }
    const [a, b] = [nums(keyOf(e, 'position_ul')), nums(keyOf(e, 'position_lr'))], [t, z] = [nums(keyOf(e, 'tex_ul')), nums(keyOf(e, 'tex_size'))], all = num(keyOf(e, 'tex_total_size')) || 1, q = (l: number[], i: number) => l[i] || 0;
    put(v('origin'), v('angles'), { orient, sprite: { box: [q(a, 0), q(a, 1), q(b, 0), q(b, 1), (q(t, 0) + 0.5) / all, (q(t, 1) + 0.5) / all, (q(t, 0) + q(z, 0) - 0.5) / all, (q(t, 1) + q(z, 1) - 0.5) / all], type: 1, spread: 0, sway: 0, angle: 0, size: 0 } }, 1);
  }
  if (left) o.warn(`The map has ${props.length + left} detail props. The game can only show ${MOST}, so ${left} were left out.`);
  props.sort((a, b) => a.leaf - b.leaf);
  const out = new Uint8Array(12 + models.length * 128 + pics.length * 32 + props.length * 52), d = new DataView(out.buffer); let p = 4;
  d.setInt32(0, models.length, true); for (const m of models) { out.set(Uint8Array.from(m.slice(0, 127), (c) => c.charCodeAt(0) & 255), p); p += 128; }
  d.setInt32(p, pics.length, true); p += 4; for (const b of pics) { b.forEach((x, i) => d.setFloat32(p + i * 4, x, true)); p += 32; }
  d.setInt32(p, props.length, true); p += 4;
  // White until the light is worked out.
  for (const q of props) { [...q.at, ...q.turn].forEach((x, i) => d.setFloat32(p + i * 4, x, true)); d.setUint16(p + 24, q.what, true); d.setUint16(p + 26, q.leaf, true); out.fill(255, p + 28, p + 31); out[p + 37] = q.sway; out[p + 38] = q.angle; out[p + 39] = q.size; out[p + 40] = q.orient; out[p + 44] = q.type; d.setFloat32(p + 48, q.scale, true); p += 52; }
  return out;
}

/** An occluder: brushes that hide what is behind them. Its corners are clockwise from the front, as numbers of the map's corners. */
export interface Occluder { name: string; polys: { plane: number; verts: number[] }[] }
export function occluderLump(l: Occluder[], verts: Vec3[], areaOf: (p: Vec3) => number, warn: (s: string) => void): Uint8Array {
  const head: ArrayBuffer[] = [], polys: number[] = [], index: number[] = [];
  l.forEach((o) => {
    const d = new DataView(new ArrayBuffer(40)), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], seen = new Map<number, number>(); d.setInt32(4, polys.length / 3, true); d.setInt32(8, o.polys.length, true);
    for (const p of o.polys) { polys.push(index.length, p.verts.length, p.plane); index.push(...p.verts); for (const v of p.verts) { const a = areaOf(verts[v]); if (a) seen.set(a, (seen.get(a) ?? 0) + 1); verts[v].forEach((x, i) => { lo[i] = Math.min(lo[i], x); hi[i] = Math.max(hi[i], x); }); } }
    if (seen.size > 1) warn(`The occluder ${o.name || 'without a name'} reaches into ${seen.size} areas. It only works from the one most of it is in.`);
    // Corners on a wall may count as in the rock.
    [...lo, ...hi].forEach((x, i) => d.setFloat32(12 + i * 4, x, true)); d.setInt32(36, [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0, true); head.push(d.buffer);
  });
  const out = new Uint8Array(12 + head.length * 40 + polys.length * 4 + index.length * 4), v = new DataView(out.buffer); let p = 0; const int = (x: number) => { v.setInt32(p, x, true); p += 4; };
  int(head.length); for (const h of head) { out.set(new Uint8Array(h), p); p += 40; } int(polys.length / 3); polys.forEach(int); int(index.length); index.forEach(int); return out;
}

/** Takes out the brushes that only mark what an entity turns around, and puts the entity's origin there. */
export function hinged(data: MapData, marks: (material: string) => boolean, ofWorld: (e: Entity | undefined) => boolean, warn: (s: string) => void): MapData {
  const l = data.objects.filter((o): o is Solid => o.kind === 'solid' && !!o.sides.length && marks(o.sides[0].material)); if (!l.length) return data;
  const gone = new Set(l), at = new Map<number, Vec3>(), by = new Map(data.objects.filter((o): o is Entity => o.kind === 'entity').map((e) => [e.uid, e]));
  for (const s of l) if (ofWorld(by.get(s.parent))) warn(`Brush ${s.id} marks an origin, but belongs to no entity that has one, so it was left out.`); else { const b = geoOf(s).box; at.set(s.parent, b.min.map((x, i) => (x + b.max[i]) / 2) as Vec3); }
  return { ...data, objects: data.objects.filter((o) => !gone.has(o as Solid)).map((o) => o.kind === 'entity' && at.has(o.uid) ? { ...o, keys: [['origin', vecStr(at.get(o.uid)!)] as [string, string], ...o.keys.filter(([k]) => !/^origin$/i.test(k))] } : o) };
}

/** What vbsp writes for some entities in place of what the map says: another class, keys in front, and keys that are dropped. */
export function rewritten(e: Entity, x: { occluder?: number; /** The way the last side of a ladder faces. */ way?: Vec3 }): { cls: string; first: [string, string][]; drop: RegExp | null } {
  const c = classOf(e); if (x.occluder !== undefined) return { cls: c, first: [['occludernumber', String(x.occluder)], ['model', '']], drop: /^(occludernumber|model)$/i };
  if (!/^func_ladder$/i.test(c)) return { cls: c, first: [], drop: null };
  // The game only knows ladders by this name.
  const n = (x.way ?? [0, 0, 1]).map((q) => (q + 0).toFixed(6)); return { cls: 'func_simpleladder', first: [['normal.z', n[2]], ['normal.y', n[1]], ['normal.x', n[0]], ['team', '0']], drop: /^(normal\.[xyz]|team)$/i };
}

/** Pictures along a shore, on land and on water. The editor that made them keeps them inside the entity. */
export function shoreOverlays(ents: Entity[]): { material: string; get: (k: string) => string }[] {
  const strip = (s: string) => s.replace(/[[\]]/g, ' ').trim();
  return ents.filter((e) => /^info_overlay_transition$/i.test(classOf(e))).flatMap((e) => (block(e.extra, 'overlaytransition') ?? []).filter((k) => k.key.toLowerCase() === 'overlaydata' && k.kids)).map((k) => { const get = (n: string) => strip(k.kids!.find((q) => q.key.toLowerCase() === n.toLowerCase())?.value ?? ''); return { material: get('material'), get }; });
}
/** The most faces one of them can lie on. */
export const SHORE_FACES = 256;
export function shoreLump(l: ReturnType<typeof shoreOverlays>, /** How many usual overlays there are. The numbers go on from the 512 that vbsp has room for. */ before: number, texinfoOf: (material: string) => number, facesOf: (side: number) => number[], warn: (s: string) => void): Uint8Array {
  const out = new Uint8Array(l.length * 1120), v = new DataView(out.buffer);
  l.forEach(({ material, get }, i) => {
    const o = i * 1120, vec = (k: string) => parseVec(get(k) || '0 0 0'), on = [...new Set(nums(get('sides')).flatMap(facesOf))], u = vec('BasisU'), n = vec('BasisNormal'), extra = [...u, dot(cross(n, u), vec('BasisV')) < 0 ? 1 : 0], put = (at: number, x: number[]) => x.forEach((q, k) => v.setFloat32(o + at + k * 4, q, true));
    if (on.length > SHORE_FACES) warn(`An overlay on the shore, ${material}, lies on ${on.length} faces. Only ${SHORE_FACES} can show it.`);
    v.setInt32(o, Math.max(512, before) + 1 + i, true); v.setInt16(o + 4, texinfoOf(material), true); v.setUint16(o + 6, Math.min(SHORE_FACES, on.length), true); on.slice(0, SHORE_FACES).forEach((x, k) => v.setInt32(o + 8 + k * 4, x, true));
    put(1032, ['StartU', 'EndU', 'StartV', 'EndV'].map((k) => num(get(k)))); for (let k = 0; k < 4; k++) { const p = vec(`uv${k}`); put(1048 + k * 12, [p[0], p[1], extra[k]]); } put(1096, vec('BasisOrigin')); put(1108, n);
  });
  return out;
}

/** What the game itself can load, read out of its engine.dll. vbsp stops earlier in places: at 1024 textures, 256000 edges, 512 overlays and 128 brushes in one leaf. */
const GAME: [string, number, number, number][] = [
  ['brushes', LUMP.BRUSHES, 12, 8192], ['brush sides', LUMP.BRUSHSIDES, 8, 65536], ['brush entities', LUMP.MODELS, 48, 1024], ['planes', LUMP.PLANES, 20, 65536], ['tree nodes', LUMP.NODES, 32, 65536], ['leaves', LUMP.LEAFS, 32, 65536],
  ['faces', LUMP.FACES, 56, 65536], ['corners', LUMP.VERTEXES, 12, 65536], ['edges of faces', LUMP.SURFEDGES, 4, 511999], ['faces in leaves', LUMP.LEAFFACES, 2, 65536], ['brushes in leaves', LUMP.LEAFBRUSHES, 2, 65536],
  ['texture placements', LUMP.TEXINFO, 72, 12288], ['textures', LUMP.TEXDATA, 32, 2048], ['areas', LUMP.AREAS, 8, 256], ['area portals', LUMP.AREAPORTALS, 12, 1024], ['displacements', LUMP.DISPINFO, 176, 2048]];
const COARSER = new Set(['faces', 'corners', 'edges of faces', 'faces in leaves']);
/** The first thing there is too much of for the game. */
export function overGame(file: Uint8Array): { why: string; /** Whether a coarser grid of light makes it less. */ coarser: boolean } | undefined {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  for (const [name, lump, size, max] of GAME) { const used = Math.floor(v.getUint32(12 + lump * 16, true) / size); if (used > max) return { why: `it has too many ${name} for the game, ${used} of ${max}`, coarser: COARSER.has(name) }; }
  return undefined;
}
