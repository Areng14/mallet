import { keyOf, type Entity, type Obj } from './model';
import type { MapData } from './vmf';

// A lamp's light is drawn into the walls, so it stays behind when the lamp rides on something. Valve's own maps use `light_dynamic` for those, which the game lights as it runs. This makes the same of lamps that ride on something that moves.

/** What moves by itself. Anything attached to one of these moves too. */
const MOVES = /^(func_(tracktrain|tanktrain|train|door|door_rotating|movelinear|rotating|rot_button|platrot|plat|trackchange|trackautochange|physbox|physbox_multiplayer)|momentary_(rot_button|door)|prop_(door_rotating|weighted_cube|monster_box|physics|physics_multiplayer|physics_override|physics_respawnable|vehicle.*)|phys_magnet|npc_.*)$/i;
/** The game has room for 32 such lights in all, and each costs time in every frame. */
const MOST = 16;
/** Measured in Portal 2: a `light_dynamic` is this times its reach squared, times two to the power of its brightness, at one unit. */
const STRENGTH = 0.0037;
/** How much of its strength a spotlight keeps on walls. */
const BALL = 0.1;

const num = (e: Entity, k: string) => parseFloat(keyOf(e, k) ?? '') || 0, cls = (e: Entity) => (keyOf(e, 'classname') ?? '').toLowerCase(), low = (s: string | undefined) => (s ?? '').trim().toLowerCase();
export interface Moved { /** Lamps that now move. */ made: number; /** Lamps that ride on something but stay baked, and why. */ left: { id: number; why: string }[] }

/** The keys of the lights that do the same in the running game: one, or two for a spotlight. */
export function ride(e: Entity): [string, string][][] {
  const c = (keyOf(e, '_light') ?? '').trim().split(/\s+/).map(Number), rgb = [0, 1, 2].map((i) => (Math.max(0, c[i] || 0) / 255) ** 2.2), strong = (c.length > 3 ? c[3] || 0 : 255) / 255, top = Math.max(...rgb, 1e-6);
  // What the lamp gives a surface 100 units away, where its brightness is meant for. Beyond the reach nothing would be seen any more.
  const at100 = strong * top, zero = num(e, '_zero_percent_distance') || num(e, '_distance'), reach = Math.round(Math.max(64, Math.min(1024, zero || Math.sqrt(at100 * 1e4 / 0.01)))), exact = Math.log2(Math.max(1e-6, at100 * 1e4 / (STRENGTH * reach * reach))), whole = Math.max(-8, Math.min(8, Math.ceil(exact))), part = Math.min(1, 2 ** (exact - whole));
  const keep = ['targetname', 'parentname', 'origin', 'target', 'style'].flatMap((k): [string, string][] => { const v = keyOf(e, k); return v ? [[k, v]] : []; });
  const make = (flags: number, dim: number): [string, string][] => [['classname', 'light_dynamic'], ...keep, ['_light', [...rgb.map((v) => Math.round(255 * v / top * part * dim)), 200].join(' ')], ['brightness', String(whole)], ['distance', String(reach)], ['spawnflags', String(flags)]];
  if (cls(e) !== 'light_spot') return [[...make(0, 1), ['_inner_cone', '0'], ['_cone', '0'], ['spotlight_radius', '0'], ['angles', '0 0 0']]];
  // The game reads `pitch` as a whole direction and forgets the rest, so only the angles are given.
  const a = (keyOf(e, 'angles') ?? '').trim().split(/\s+/).map((v) => Number(v) || 0), old = num(e, 'angle'), pitch = num(e, 'pitch') || a[0] || 0, yaw = a[1] || (old > 0 ? old : 0), inner = num(e, '_inner_cone') || 10, cone = Math.max(inner, num(e, '_cone') || inner);
  const rest: [string, string][] = [['_inner_cone', String(Math.min(89, inner))], ['_cone', String(Math.min(89, cone))], ['spotlight_radius', String(Math.round(Math.min(512, 768 * Math.tan(Math.min(75, cone) * Math.PI / 180))))], ['angles', !a[1] && old === -1 ? '-90 0 0' : !a[1] && old === -2 ? '90 0 0' : `${-pitch} ${yaw} 0`]];
  // On walls the game draws a spotlight as a small bright ball where it hits, which only looks like one when it is wide and dim. On models it is a real cone.
  return [[...make(2, BALL), ...rest], [...make(1, 1), ...rest]];
}

/** Lamps on something that moves become lights the game moves along. `data` stays as it is when there are none. */
export function moving(data: MapData, most = MOST): { data: MapData; report: Moved } {
  const report: Moved = { made: 0, left: [] }, ents = data.objects.filter((o): o is Entity => o.kind === 'entity'), lamps = new Set(ents.filter((e) => /^light(_spot)?$/.test(cls(e)) && low(keyOf(e, 'parentname'))));
  if (!lamps.size) return { data, report };
  const named = new Map<string, Entity>(); for (const e of ents) { const n = low(keyOf(e, 'targetname')); if (n && !named.has(n)) named.set(n, e); }
  const goes = (e: Entity): boolean => { const f = num(e, 'spawnflags'), c = cls(e); return c === 'func_button' ? !(f & 1) : MOVES.test(c) && !(/^prop_physics/.test(c) && f & 8); };
  /** Something it hangs on moves, or it hangs on a point of a model, which goes with the model's animation. */
  const rides = (e: Entity) => { const seen = new Set<Entity>(); for (let x: Entity | undefined = e; x && !seen.has(x);) { seen.add(x); const [p, spot]: string[] = low(keyOf(x, 'parentname')).split(',').map((v) => v.trim()); const up: Entity | undefined = p ? named.get(p) : undefined; if (up && (spot || goes(up))) return true; x = up; } return false; };
  // Only baked light can be given a pattern of its own.
  const drawn = new Set([...ents.flatMap((e) => e.outputs), ...data.meta.worldOutputs].filter((o) => /pattern$/i.test(o.input)).map((o) => low(o.target)));
  let room = Math.max(0, most - ents.filter((e) => cls(e) === 'light_dynamic').length);
  let id = data.objects.reduce((n, o) => Math.max(n, o.id), 0), uid = data.objects.reduce((n, o) => Math.max(n, o.uid), 0); const objects = data.objects.flatMap((o): Obj[] => {
    if (o.kind !== 'entity' || !lamps.has(o) || !rides(o)) return [o];
    const n = low(keyOf(o, 'targetname')), why = n && num(o, 'spawnflags') & 1 ? 'it starts switched off' : low(keyOf(o, 'pattern')) || n && drawn.has(n) ? 'it has a pattern of its own' : !room ? `the game only has room for ${most}` : '';
    if (why) { report.left.push({ id: o.id, why }); return [o]; }
    room--; report.made++; return ride(o).map((keys, i) => (i ? { ...o, keys, id: ++id, uid: ++uid } : { ...o, keys }));
  });
  return { data: report.made ? { ...data, objects } : data, report };
}
