import { anglesOf, originOf } from './doc';
import { add, anglesToMat, applyPoint, applyVec, type Mat, mul, type Vec3 } from './math';
import { classOf, type Entity, keyOf } from './model';
import type { Spray } from './gel';

type C4 = [number, number, number, number];
/** Things an entity shows in the game besides a model. */
export type Look =
  | { k: 'rope'; a: Vec3; b: Vec3; slack: number; width: number; mat: string; stretch: number; parts: number; free: boolean }
  | { k: 'sprite'; at: Vec3; mat: string; size: number; color: C4; mode: number; /** Only shows when looked at from this way. */ facing?: Vec3; wide?: number; /** How far it reaches up, when that is not the same as sideways. */ tall?: number; /** Where it starts to show, is full and is gone again. */ span?: Vec3 }
  | { k: 'beam'; a: Vec3; b: Vec3; width: number; mat: string; color: C4; fade: boolean; /** Gives how far it gets before a wall, starting at `a`. */ hit?: 'wall' | 'glass'; far?: number; /** Two pictures over each other, sliding. */ two?: boolean; /** Burns what it hits. The way out of the wall it ends on, once that is known. */ burns?: boolean; out?: Vec3; /** It burns something that can move, so there is no mark. */ prop?: boolean; /** Comes out of a redirection cube and not an emitter. */ bent?: boolean }
  /** A sheet of hard light, or the tube of a funnel. Both run from `a` along `dir` to the first wall. `side` is half as wide as the sheet. */
  | { k: 'field'; tube: boolean; a: Vec3; dir: Vec3; side: Vec3; up: Vec3; far: number; color: Vec3; speed: number; /** From the smaller funnel emitter. */ small?: boolean; /** Without the emitter's own glow. */ plain?: boolean }
  /** Gel in the air and on what it hits. */
  | ({ k: 'gel'; /** It runs when the map starts. */ runs: boolean } & Spray)
  /** The lit sign at the start of a test chamber. `at` is its lower left corner, `side` and `up` reach to the other corners. */
  | { k: 'sign'; at: Vec3; side: Vec3; up: Vec3 }
  /** A plain line from one stop of a path to the next. The game never draws it. */
  | { k: 'path'; a: Vec3; b: Vec3 }
  | { k: 'text'; at: Vec3; text: string; size: number; color: C4 };
export interface Fog { start: number; end: number; max: number; color: Vec3; other: Vec3 | null; dir: Vec3; main: boolean; name: string; picked?: boolean }
/** Changes the picture's colours near a point. `file` is a table of 32 x 32 x 32 colours. */
export interface Grade { file: string; at: Vec3; min: number; max: number; weight: number }
export interface SkyCam { at: Vec3; scale: number; fog: Fog | null }

const num = (e: Entity, k: string, d: number) => { const v = keyOf(e, k), n = v === undefined || v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : d; };
export const rgb = (s: string | undefined, d: Vec3 = [1, 1, 1]): Vec3 => { const v = (s ?? '').trim().split(/\s+/).map(Number); return v.length >= 3 && v.every(Number.isFinite) ? [v[0] / 255, v[1] / 255, v[2] / 255] : d; };
const matName = (s: string | undefined, d: string) => (s?.trim() || d).replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.(vmt|spr)$/i, '');
const c4 = (e: Entity, a: number, key = 'rendercolor'): C4 => [...rgb(keyOf(e, key)), a];

const bright = (c: C4, k: number): C4 => [c[0] * k, c[1] * k, c[2] * k, c[3]];
/** From where to where a prop fades out, or null when it always shows. */
export const propFade = (e: Entity): [number, number] | null => { const max = num(e, 'fademaxdist', 0), min = num(e, 'fademindist', -1); return max > 0 ? [min < 0 ? max : Math.min(min, max), max] : null; };
export const PATH = /^path_(track|corner|corner_crash)$/i;
/** What one entity shows. `at` gives the position of an entity, `find` looks one up by name. */
export function looksOf(e: Entity, at: (e: Entity) => Vec3, find: (name: string) => Entity | undefined): Look[] {
  const c = classOf(e).toLowerCase(), o = at(e);
  if (c === 'move_rope' || c === 'keyframe_rope') {
    const n = keyOf(e, 'NextKey'), to = n ? find(n) : undefined;
    if (!to || to === e) return [];
    const type = num(e, 'Type', 0), sub = Math.max(0, Math.min(8, num(e, 'Subdiv', 2)));
    return [{ k: 'rope', a: o, b: at(to), slack: num(e, 'Slack', 25), width: Math.max(0.1, num(e, 'Width', 2)), mat: matName(keyOf(e, 'RopeMaterial'), 'cable/cable'), stretch: Math.max(0.05, num(e, 'TextureScale', 1)), parts: type === 2 ? 1 : type === 1 ? 4 * (sub + 1) : 9 * (sub + 1), free: num(e, 'Dangling', 0) === 1 }];
  }
  if (PATH.test(c)) { const n = keyOf(e, 'target'), to = n ? find(n) : undefined; return to && to !== e ? [{ k: 'path', a: o, b: at(to) }] : []; }
  if (/^env_(sprite|glow|sprite_clientside|sprite_oriented)$/.test(c)) {
    const m = keyOf(e, 'model'); if (!m) return [];
    return [{ k: 'sprite', at: o, mat: matName(m, ''), size: num(e, 'scale', 0.25) || 1, color: bright(c4(e, num(e, 'renderamt', 255) / 255), num(e, 'HDRColorScale', 1)), mode: num(e, 'rendermode', 9) }];
  }
  // The sun hangs in the sky, always as far away. Its place in the map does not matter.
  if (c === 'env_sun') {
    const t = keyOf(e, 'target') ? find(keyOf(e, 'target')!) : undefined, a = anglesOf(e), pitch = (num(e, 'pitch', 0) || a[0]) * Math.PI / 180, yaw = a[1] * Math.PI / 180, q = t ? at(t) : o;
    let way: Vec3 = num(e, 'use_angles', 0) ? [-Math.cos(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch)] : [o[0] - q[0], o[1] - q[1], o[2] - q[2]]; const l = Math.hypot(...way); if (l < 0.001) return []; way = mul(way, 1 / l);
    const size = num(e, 'size', 16), over = num(e, 'overlaysize', -1), k = num(e, 'HDRColorScale', 1), one = (mat: string, s: number, col: string): Look => ({ k: 'sprite', at: o, mat, size: s, color: bright(c4(e, 1, col), k), mode: 11, facing: way });
    return [one(matName(keyOf(e, 'material'), 'sprites/light_glow02_add_noz'), size, 'rendercolor'), one(matName(keyOf(e, 'overlaymaterial'), 'sprites/light_glow02_add_noz'), over < 0 ? size : over, 'overlaycolor')].filter((x) => x.k === 'sprite' && x.size > 0);
  }
  if (c === 'env_lightglow') {
    const near = num(e, 'MinDist', 500), full = Math.max(near + 0.01, num(e, 'MaxDist', 2000)), front = (num(e, 'spawnflags', 0) & 1) !== 0;
    return [{ k: 'sprite', at: o, mat: 'sprites/light_glow02_add_noz', size: num(e, 'HorizontalGlowSize', 30), tall: num(e, 'VerticalGlowSize', 30), color: bright(c4(e, 1), num(e, 'HDRColorScale', 0.5)), mode: 12, facing: front ? applyVec(anglesToMat(anglesOf(e)), [1, 0, 0]) : undefined, span: [near, full, num(e, 'OuterMaxDist', 0)] }];
  }
  if (c === 'env_beam') {
    const p = find(keyOf(e, 'LightningStart') ?? ''), q = find(keyOf(e, 'LightningEnd') ?? ''), t = (keyOf(e, 'targetpoint') ?? '').trim().split(/\s+/).map(Number) as Vec3;
    const a = p ? at(p) : o, b = q ? at(q) : t.length === 3 && t.every(Number.isFinite) && t.some((x) => x) ? t : null;
    return b ? [{ k: 'beam', a, b, width: Math.max(0.5, num(e, 'BoltWidth', 2)), mat: matName(keyOf(e, 'texture'), 'sprites/laserbeam'), color: c4(e, num(e, 'renderamt', 100) / 255), fade: false }] : [];
  }
  if (c === 'point_spotlight' || c === 'beam_spotlight') {
    const pitch = c === 'beam_spotlight' ? NaN : -num(e, 'pitch', NaN), ang = anglesOf(e), dir = applyVec(anglesToMat(Number.isFinite(pitch) ? [pitch, ang[1], 0] : ang), [1, 0, 0]), long = num(e, 'spotlightlength', 500), wide = num(e, 'spotlightwidth', 50), color = bright(c4(e, 0.25), num(e, 'HDRColorScale', c === 'beam_spotlight' ? 0.7 : 1));
    return [{ k: 'beam', a: o, b: add(o, mul(dir, long > 0 ? long : 500)), width: wide > 0 ? wide : 10, mat: 'sprites/glow_test02', color, fade: true, hit: num(e, 'IgnoreSolid', 0) === 1 ? undefined : 'wall' }, { k: 'sprite', at: o, mat: 'sprites/light_glow03', size: num(e, 'HaloScale', 60) || 60, color: [color[0], color[1], color[2], 1], mode: -1, facing: dir, wide }];
  }
  if (c === 'env_laser') { const t = find(keyOf(e, 'LaserTarget') ?? ''), color = c4(e, num(e, 'renderamt', 100) / 255), end = keyOf(e, 'EndSprite'); return t ? [{ k: 'beam', a: o, b: at(t), width: Math.max(0.5, num(e, 'width', 2)), mat: matName(keyOf(e, 'texture'), 'sprites/laserbeam'), color, fade: false, hit: 'glass' }, ...(end ? [{ k: 'sprite' as const, at: at(t), mat: matName(end, ''), size: 0.5, color, mode: 9 }] : [])] : []; }
  if (/^(env_portal_laser|prop_wall_projector|prop_tractor_beam|npc_portal_turret_floor)$/.test(c)) {
    const m = anglesToMat(anglesOf(e)), way = (v: Vec3) => applyVec(m, v), from = (v: Vec3) => add(o, way(v)), dir = way([1, 0, 0]);
    // The offset emitter shoots lower than the one in the middle.
    if (c === 'env_portal_laser') return [{ k: 'beam', a: from([32, 0, /laser_emitter(\.mdl)?$/i.test(keyOf(e, 'model') ?? '') ? -14 : 0]), b: add(o, mul(dir, 8192)), width: 60, mat: 'sprites/purplelaser1', color: [1, 1, 1, 1], fade: false, hit: 'glass', far: 8192, two: true, burns: true }];
    if (c === 'npc_portal_turret_floor') return num(e, 'ModelIndex', 0) > 1 || num(e, 'spawnflags', 0) & 64 ? [] : [{ k: 'beam', a: from([13, 0, 36.7]), b: add(o, mul(dir, 8192)), width: 2, mat: 'effects/redlaser1', color: [1, 1, 1, 0.4], fade: false, hit: 'glass', far: 8192 }];
    if (c === 'prop_wall_projector') return [{ k: 'field', tube: false, a: o, dir, side: way([0, 59, 0]), up: way([0, 0, 1]), far: 0, color: [1, 1, 1], speed: 1 }];
    const force = num(e, 'linearforce', 250); return [{ k: 'field', tube: true, a: o, dir, side: way([0, 60, 0]), up: way([0, 0, 60]), far: 0, color: [1, 1, 1], speed: force / 250, small: num(e, 'use128model', 0) === 1, plain: num(e, 'noemitterparticles', 0) === 1 }];
  }
  if (c === 'info_paint_sprayer') {
    const pair = (a: string, b: string, d: number, q: number): [number, number] => { const x = num(e, a, d), y = num(e, b, q); return [Math.min(x, y), Math.max(x, y)]; };
    return [{ k: 'gel', runs: num(e, 'start_active', 0) === 1, at: o, dir: applyVec(anglesToMat(anglesOf(e)), [1, 0, 0]), kind: num(e, 'painttype', 0), rate: num(e, 'blobs_per_second', 20), most: Math.max(1, Math.min(250, num(e, 'maxblobcount', 250))), speed: pair('min_speed', 'max_speed', 100, 100), spread: Math.max(0, num(e, 'blob_spread_radius', 0)), angle: Math.max(0, num(e, 'blob_spread_angle', 8)), streaks: num(e, 'blob_streak_percentage', 0), streakTime: pair('min_streak_time', 'max_streak_time', 0.2, 0.5), streakSlow: pair('min_streak_speed_dampen', 'max_streak_speed_dampen', 500, 1000), silent: num(e, 'silent', 0) === 1, dry: num(e, 'drawonly', 0) === 1 }];
  }
  if (c === 'linked_portal_door') {
    // Width and height are half sizes. The line leads to the door it opens into.
    const m = anglesToMat(anglesOf(e)), w = num(e, 'width', 64), h = num(e, 'height', 64), q = ([[-w, -h], [w, -h], [w, h], [-w, h]] as const).map(([y, z]) => add(o, applyVec(m, [0, y, z]))), n = keyOf(e, 'partnername'), to = n ? find(n) : undefined;
    return [...q.map((a, i) => ({ k: 'path' as const, a, b: q[(i + 1) % 4] })), ...(to && to !== e ? [{ k: 'path' as const, a: o, b: at(to) }] : [])];
  }
  if (c === 'vgui_screen' && /^[sm]p_progress_sign$/i.test(keyOf(e, 'panelname') ?? '')) { const m = anglesToMat(anglesOf(e)); return [{ k: 'sign', at: o, side: applyVec(m, [0, num(e, 'width', 94), 0]), up: applyVec(m, [0, 0, num(e, 'height', 190)]) }]; }
  if (/^(point_worldtext|editor_text|point_message)$/.test(c)) { const text = keyOf(e, 'message') ?? ''; return text ? [{ k: 'text', at: o, text: text.replace(/\\n/g, '\n'), size: Math.max(1, num(e, 'textsize', 10)), color: c4(e, 1, 'color') }] : []; }
  return [];
}
export const moveLook = (l: Look, m: Mat): Look => (l.k === 'gel' ? { ...l, at: applyPoint(m, l.at), dir: applyVec(m, l.dir) } : l.k === 'sprite' ? { ...l, at: applyPoint(m, l.at), facing: l.facing && applyVec(m, l.facing) } : l.k === 'text' ? { ...l, at: applyPoint(m, l.at) } : l.k === 'sign' ? { ...l, at: applyPoint(m, l.at), side: applyVec(m, l.side), up: applyVec(m, l.up) } : l.k === 'field' ? { ...l, a: applyPoint(m, l.a), dir: applyVec(m, l.dir), side: applyVec(m, l.side), up: applyVec(m, l.up) } : { ...l, a: applyPoint(m, l.a), b: applyPoint(m, l.b) });

export function fogOf(e: Entity): Fog | null {
  if (num(e, 'fogenable', 1) === 0) return null;
  const s = num(e, 'fogstart', 500), k = num(e, 'HDRColorScale', 1), d = (keyOf(e, 'fogdir') ?? '1 0 0').trim().split(/\s+/).map(Number), scale = (v: Vec3) => v.map((x) => Math.min(1, x * k)) as Vec3;
  return { start: s, end: Math.max(s + 1, num(e, 'fogend', 2000)), max: Math.max(0, Math.min(1, num(e, 'fogmaxdensity', 1))), color: scale(rgb(keyOf(e, 'fogcolor'))), other: num(e, 'fogblend', 0) ? scale(rgb(keyOf(e, 'fogcolor2'))) : null, dir: d.length === 3 && d.every(Number.isFinite) ? d as Vec3 : [1, 0, 0], main: (num(e, 'spawnflags', 0) & 1) !== 0, name: (keyOf(e, 'targetname') ?? '').toLowerCase() };
}
export function gradeOf(e: Entity): Grade | null {
  const file = (keyOf(e, 'filename') ?? '').trim().replace(/\\/g, '/').toLowerCase(); if (!file || keyOf(e, 'StartDisabled') === '1') return null;
  return { file, at: originOf(e), min: num(e, 'minfalloff', 0), max: num(e, 'maxfalloff', 200), weight: Math.max(0, Math.min(1, num(e, 'maxweight', 1))) };
}
/** How strongly one counts from where you look. The same everywhere when it has no distances. */
export const gradeAt = (g: Grade, d: number) => (g.min === -1 || g.max === -1 || g.min === g.max ? g.weight : g.weight * (1 - Math.max(0, Math.min(1, (d - g.min) / (g.max - g.min)))));
export const skyOf = (e: Entity): SkyCam => ({ at: originOf(e), scale: Math.max(1, num(e, 'scale', 16)), fog: keyOf(e, 'fogenable') === '1' ? fogOf(e) : null });

/** The color of a light entity at full strength, or null for anything else. */
export function lampOf(e: Entity): Vec3 | null {
  if (!/^light/i.test(classOf(e))) return null;
  const c = rgb(keyOf(e, '_light') ?? keyOf(e, 'lightcolor') ?? keyOf(e, 'rendercolor')), m = Math.max(...c);
  return m > 0 ? c.map((x) => Math.min(1, x / m)) as Vec3 : [1, 1, 1];
}
/** The color and strength the map gives an entity: red, green, blue, opacity. Null when it is left alone. */
export function tintOf(e: Entity): C4 | null {
  const c = keyOf(e, 'rendercolor'), mode = num(e, 'rendermode', 0), a = mode === 10 ? 0.25 : mode ? Math.max(0.1, Math.min(1, num(e, 'renderamt', 255) / 255)) : 1, v = rgb(c);
  return a < 1 || v.some((x) => x < 1) ? [...v, a] : null;
}
