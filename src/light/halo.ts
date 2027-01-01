import { type Bsp, entities, LUMP, readPak, staticProps, withLumps, withPak } from '../core/bsp';
import { get } from '../core/kv';
import { len, sub, type Vec3 } from '../core/math';
import { type Style, STYLE } from '../core/expert';
import { gradeFile, gradeKeys, gradeName } from './grade';
import { EMIT } from './lights';
import type { LightScene } from './scene';

// Mallet's look puts a soft glow on lamps that can be seen, a faint shaft under spotlights that hang in a lamp, and colours of its own over the picture. All are things the game draws itself, as Valve's own maps have them, so they go into the finished map and never into the user's file.

/** Each is one of the 2,048 things the game can keep track of, and a shaft is three. */
const BRIGHT = 0.13, GLOWS = 48, SHAFTS = 8, ROOM = 1400;
/** How far away a glow is gone, and how near lamps share one. The game draws a glow just as bright from the side, where the lamp itself hardly shows, so rows of lamps seen along a wall would pile up. */
const GONE = 1200, SHARE = 384;
/** Lamp models. A light alone in the air has nothing that could glow. */
export const LAMP = /light|lamp|fluor/i;
const nums = (s: string | undefined) => (s ?? '').trim().split(/\s+/).map(Number);
const n1 = (v: number) => String(Math.round(v * 10) / 10);
/** Strongest colour 255, and a little closer to white than the lamp's light, as a glow is. */
const pale = (c: Vec3, dim = 1) => { const top = Math.max(...c, 1e-6); return c.map((v) => Math.round(255 * dim * (0.55 + 0.45 * (v / top) ** (1 / 2.2)))).join(' '); };
type Keys = [string, string][];

/** One glow for each piece of a glowing face, the largest faces first. */
export function glows(s: LightScene, most = GLOWS, /** How bright, 1 being usual. */ much = 1): Keys[] {
  if (!(much > 0)) return [];
  const made: { area: number; emit: Vec3; at: Vec3[]; keys: Keys[] }[] = [];
  for (const g of s.glow) {
    const f = s.frames[g.face]; if (!f || f.poly.length < 3 || Math.max(...g.emit) <= 0) continue;
    // Longest edge, and the way across it.
    let u: Vec3 = [1, 0, 0], far = 0; f.poly.forEach((a, i) => { const e = sub(f.poly[(i + 1) % f.poly.length], a), l = len(e); if (l > far) { far = l; u = e.map((v) => v / l) as Vec3; } });
    const n = f.normal, v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]], along = (d: Vec3) => { const k = f.poly.map((p) => p[0] * d[0] + p[1] * d[1] + p[2] * d[2]); return [Math.min(...k), Math.max(...k)]; }, [a0, a1] = along(u), [c0, c1] = along(v), long = a1 - a0, wide = c1 - c0;
    // Specks are not lamps, and whole glowing walls or ceilings need no glow around them.
    if (long < 12 || wide < 3 || wide > 160 || long > 1024) continue;
    const parts = Math.max(1, Math.min(4, Math.round(long / Math.max(96, wide)))), piece = long / parts, off = f.dist + 8, size = Math.max(16, Math.min(80, wide * 0.8 + 8)), pitch = -Math.asin(Math.max(-1, Math.min(1, n[2]))) * 180 / Math.PI, yaw = Math.hypot(n[0], n[1]) > 1e-3 ? Math.atan2(n[1], n[0]) * 180 / Math.PI : 0, upright = Math.abs(u[2]) > 0.7;
    const spots = Array.from({ length: parts }, (_, i) => { const x = a0 + piece * (i + 0.5), y = (c0 + c1) / 2; return [0, 1, 2].map((k) => u[k] * x + v[k] * y + n[k] * off) as Vec3; });
    const keys = spots.map((at): Keys => { const stretch = Math.max(size, Math.min(160, piece * 0.6)); return [['classname', 'env_lightglow'], ['origin', at.map(n1).join(' ')], ['angles', `${n1(pitch)} ${n1(yaw)} 0`], ['HorizontalGlowSize', n1(upright ? size : stretch)], ['VerticalGlowSize', n1(upright ? stretch : size)], ['MinDist', '32'], ['MaxDist', '400'], ['OuterMaxDist', String(GONE)], ['GlowProxySize', n1(Math.max(2, Math.min(16, wide / 3)))], ['HDRColorScale', '0.4'], ['spawnflags', '1']]; });
    made.push({ area: long * wide, emit: g.emit, at: spots, keys });
  }
  const kept: typeof made = []; let n = 0; for (const m of made.sort((a, b) => b.area - a.area)) if (n + m.keys.length <= most) { n += m.keys.length; kept.push(m); }
  // They add up on screen, so lamps close together share.
  const all = kept.flatMap((m) => m.at);
  return kept.flatMap((m) => m.keys.map((k, i): Keys => [...k, ['rendercolor', pale(m.emit, (BRIGHT * much / all.reduce((a, p) => a + Math.max(0, 1 - len(sub(p, m.at[i])) / SHARE), 0)) ** (1 / 2.2))]]));
}
/** A shaft for spotlights that always burn and hang in a lamp, the strongest first. */
export function shafts(b: Bsp, s: LightScene, most = SHAFTS, much = 1): Keys[] {
  if (!(much > 0)) return [];
  const E = entities(b), P = staticProps(b).filter((p) => LAMP.test(p.model.split(/[\\/]/).pop() ?? '')), kind = (e: (typeof E)[number]) => (get(e, 'classname') ?? '').toLowerCase(), have = E.filter((e) => kind(e) === 'point_spotlight').map((e) => nums(get(e, 'origin')) as Vec3), out: { power: number; at: Vec3; keys: Keys }[] = [];
  for (const e of E) {
    if (kind(e) !== 'light_spot' || get(e, 'targetname') || +(get(e, 'style') ?? 0) || get(e, 'target') || get(e, 'parentname')) continue;
    const at = nums(get(e, 'origin')) as Vec3, c = nums(get(e, '_light')), power = c[3] ?? 200, cone = parseFloat(get(e, '_cone') ?? '') || 45, near = (p: Vec3) => len(sub(p, at));
    if (at.length !== 3 || !at.every(Number.isFinite) || c.length < 3 || !(power >= 40) || cone > 65 || have.some((p) => near(p) < 96) || !P.some((p) => near(p.origin) < 40)) continue;
    const l = s.lights.find((x) => x.type === EMIT.spot && near(x.origin) < 0.5); if (!l) continue;
    const { dir } = l, pitch = -Math.asin(Math.max(-1, Math.min(1, dir[2]))) * 180 / Math.PI, yaw = Math.hypot(dir[0], dir[1]) > 1e-3 ? Math.atan2(dir[1], dir[0]) * 180 / Math.PI : 0, length = Math.min(200, 70 + power / 8);
    out.push({ power, at, keys: [['classname', 'point_spotlight'], ['origin', at.map(n1).join(' ')], ['angles', `${n1(pitch)} ${n1(yaw)} 0`], ['spotlightlength', n1(length)], ['spotlightwidth', n1(Math.max(12, Math.min(48, length * Math.tan(cone * Math.PI / 180) * 0.4)))], ['rendercolor', pale(c.slice(0, 3).map((v) => (v / 255) ** 2.2) as Vec3)], ['renderamt', '255'], ['HDRColorScale', String(Math.round(30 * much) / 100)], ['haloscale', '1'], ['spawnflags', '3']] });
  }
  const kept: typeof out = []; for (const x of out.sort((p, q) => q.power - p.power)) if (kept.length < most && !kept.some((k) => len(sub(k.at, x.at)) < 96)) kept.push(x);
  return kept.map((k) => k.keys);
}
/** The map with all of it put in. Left alone where it already holds many things. A map with colours of its own keeps those. */
export function withHalos(b: Bsp, s: LightScene, style: Style = STYLE): { bsp: Bsp; glows: number; shafts: number; graded: boolean } {
  const E = entities(b), room = ROOM - E.length; if (room <= 0) return { bsp: b, glows: 0, shafts: 0, graded: false };
  const much = style.glow / 100, how = { contrast: style.contrast / 100, color: style.color / 100 }, file = gradeName(how), own = !(how.contrast || how.color) || E.some((e) => /^color_correction/i.test(get(e, 'classname') ?? '')), T = shafts(b, s, Math.min(SHAFTS, Math.floor(room / 3)), much), G = glows(s, Math.min(GLOWS, room - T.length * 3), much), all = [...G, ...T, ...(own ? [] : [gradeKeys(file)])]; if (!all.length) return { bsp: b, glows: 0, shafts: 0, graded: false };
  const l = b.lumps[LUMP.ENTITIES]; let end = l.data.length; while (end && l.data[end - 1] === 0) end--;
  const text = new TextEncoder().encode(all.map((k) => `{\n${k.map(([a, v]) => `"${a}" "${v}"`).join('\n')}\n}\n`).join('') + '\0'), gap = end && l.data[end - 1] !== 10 ? 1 : 0, data = new Uint8Array(end + gap + text.length); data.set(l.data.subarray(0, end)); if (gap) data[end] = 10; data.set(text, end + gap);
  const made = withLumps(b, { [LUMP.ENTITIES]: { data, version: l.version } });
  return { bsp: own || readPak(b).some((f) => f.name === file) ? made : withPak(made, [{ name: file, data: gradeFile(how) }]), glows: G.length, shafts: T.length, graded: !own };
}
