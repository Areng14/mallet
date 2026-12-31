import type { KV } from '../core/kv';
import { get } from '../core/kv';
import { anglesToMat, norm, parseVec, sub, type Vec3 } from '../core/math';
import { type Beam, pictureName } from './beam';

/** Numbers match the `type` field of the world light lump. */
export const EMIT = { surface: 0, point: 1, spot: 2, sun: 3, bounce: 4, sky: 5 } as const;
export interface Light {
  type: number; origin: Vec3; color: Vec3; dir: Vec3; style: number; stopdot: number; stopdot2: number; exponent: number; constant: number; linear: number; quadratic: number;
  /** `radius` cuts the light off; between `fadeStart` and `fadeEnd` it eases out; past `cap` the falloff stops changing. Zero, or -1 for `fadeEnd`, means unused. */
  radius: number; fadeStart: number; fadeEnd: number; cap: number; spread: number; entity: number;
  /** Community Edition can leave a light out of the baked direct light, the bounced light or both. */
  direct: boolean; indirect: boolean;
  /** Only for the engine, which draws some lights itself. `keep` is false for lights that end with the compile. */
  flags?: number; mode?: number; offset?: number; keep?: boolean; /** Where a light that shines every way points. */ aim?: Vec3; /** Of a glowing texture: square units. */ area?: number; /** Of a glowing texture: from its middle to the middles of two sides. */ half?: [Vec3, Vec3]; /** The radius its entity asks for, for soft shadows. */ size?: number; /** The picture it throws. */ beam?: Beam;
}

/** A light colour: gamma 2.2 per channel, then the fourth number over 255. One number means grey; eight carry an HDR set after the LDR one. */
export function lightColor(s: string | undefined, hdr = false): Vec3 | null {
  let v = (s ?? '').trim().split(/\s+/).map(Number);
  if (!s?.trim() || v.some((x) => !Number.isFinite(x))) return null;
  if (v.length >= 8) v = hdr ? v.slice(4, 8) : v.slice(0, 4);
  const [r, g, b] = v.length === 1 ? [v[0], v[0], v[0]] : [v[0], ...(v.length < 3 ? [0, 0] : v.slice(1))];
  if (r < 0) return null;
  const k = v.length >= 4 ? v[3] / 255 : 1, f = (x: number) => Math.pow(Math.max(0, x) / 255, 2.2) * 255 * k;
  return [f(r), f(g), f(b)];
}
function colorOf(e: KV[], key: string, scaleKey: string, hdr: boolean): Vec3 {
  if (hdr) {
    const c = lightColor(get(e, key + 'HDR'), true), k = get(e, scaleKey), s = k === undefined ? 1 : Number(k) || 0;
    const v = c ?? lightColor(get(e, key), true) ?? [0, 0, 0];
    return [v[0] * s, v[1] * s, v[2] * s];
  }
  return lightColor(get(e, key)) ?? [0, 0, 0];
}

/** Fits a d^2 + b d + c to 1, 2 and 256 at distances 0, d50 and d0. Slides the middle toward a straight line until the curve rises at the start. */
function solveFalloff(d50: number, d0: number): [number, number, number] {
  // No curve goes through two heights at one distance. vrad then lets the light fade in a straight line.
  if (d0 === d50) return [0, 2 / d50, 0];
  const fit = (y: number): [number, number, number] => {
    const c = 1, a = ((256 - c) / d0 - (y - c) / d50) / (d0 - d50), b = (y - c) / d50 - a * d50;
    return [a, b, c];
  };
  const line = 1 + 255 * d50 / d0;
  let r = fit(2);
  for (let k = 1; k < 20 && 2 * r[0] + r[1] < 0; k++) r = fit(2 + (line - 2) * k * 0.05);
  // Scaled so the light is at half strength at d50, wherever the middle ended up.
  const k = 2 / (r[2] + d50 * (r[1] + d50 * r[0]));
  return [r[0] * k, r[1] * k, r[2] * k];
}
const N = (e: KV[], k: string) => parseFloat(get(e, k) ?? '') || 0;

/** How a light points: `target` first, then `pitch`, or else the pitch of `angles`, where up is positive in both, and the yaw of `angles`. */
function direction(e: KV[], origin: Vec3, targets: Map<string, Vec3>): Vec3 {
  const t = get(e, 'target'), at = t && targets.get(t.toLowerCase());
  if (at) return norm(sub(at, origin));
  const a = parseVec(get(e, 'angles')), p = N(e, 'pitch'), old = N(e, 'angle');
  if (!a[1] && old === -1) return [0, 0, 1];
  if (!a[1] && old === -2) return [0, 0, -1];
  const m = anglesToMat([-(p || a[0]), a[1] || old, 0]);
  return [m[0], m[4], m[8]];
}

/** Which way is up for a lamp, from its own angles or its target, turned by the roll of `angles`. */
function topOf(e: KV[], dir: Vec3): Vec3 {
  const a = parseVec(get(e, 'angles')), flat = Math.hypot(dir[0], dir[1]), m = anglesToMat([Math.atan2(-dir[2], flat) * 180 / Math.PI, flat > 1e-4 ? Math.atan2(dir[1], dir[0]) * 180 / Math.PI : a[1] || N(e, 'angle'), a[2]]);
  return [m[2], m[6], m[10]];
}

export function readLights(ents: KV[][], hdr: boolean): { lights: Light[]; warnings: string[] } {
  const lights: Light[] = [], warnings: string[] = [], targets = new Map<string, Vec3>();
  for (const e of ents) { const n = get(e, 'targetname'); if (n && !targets.has(n.toLowerCase())) targets.set(n.toLowerCase(), parseVec(get(e, 'origin'))); }
  let sun = false;
  /** Leaves out a light with a number too big to work with, which would turn every surface it reaches black, and gives one with a style no map can hold a style that is always on. */
  const put = (l: Light) => {
    if (![...l.origin, ...l.color, l.constant, l.linear, l.quadratic, l.exponent, l.spread, l.fadeStart, l.fadeEnd, l.radius, l.size ?? 0, ...(l.aim ?? []), ...l.dir].every((v) => Math.abs(v) < 1e30)) { warnings.push(`Light at ${l.origin.join(' ')} has a number that is far too big and was left out.`); return; }
    if (l.style < 0 || l.style > 254) { if (l.type !== EMIT.sky) warnings.push(`Light at ${l.origin.join(' ')} has style ${l.style}. Styles go from 0 to 254, so it is always on.`); l.style = 0; }
    lights.push(l);
  };
  ents.forEach((e, entity) => {
    const c = (get(e, 'classname') ?? '').toLowerCase();
    if (!/^light(_spot|_projected|_rt|_rt_spot|_environment|_directional)?$/.test(c)) return;
    const l: Light = { type: EMIT.point, origin: parseVec(get(e, 'origin')), color: colorOf(e, '_light', '_lightscaleHDR', hdr), dir: [0, 0, 0], style: Math.trunc(N(e, 'style')), stopdot: 0, stopdot2: 0, exponent: 0, constant: 0, linear: 0, quadratic: 0, radius: 0, fadeStart: 0, fadeEnd: -1, cap: 1e22, spread: 0, entity, direct: (get(e, '_directmode') ?? '1').trim() === '1', indirect: (get(e, '_indirectmode') ?? '1').trim() !== '0', flags: ((get(e, '_castentityshadow') ?? '1').trim() === '0' ? 0 : 2) | (N(e, '_nocubemapsprite') ? 4 : 0), mode: N(e, '_specularmode'), offset: N(e, '_shadoworiginoffset'), keep: !N(e, '_removeaftercompile') };
    for (const k of ['_lightsize', '_light_radius']) if (get(e, k)?.trim()) l.size = Math.max(0, N(e, k));
    if (c === 'light_environment' || c === 'light_directional') {
      if (c === 'light_environment') { if (sun) { warnings.push('Only the first light_environment is used.'); return; } sun = true; }
      l.type = EMIT.sun; l.dir = direction(e, l.origin, targets); l.spread = Math.sin(N(e, 'SunSpreadAngle') * Math.PI / 180);
      put(l);
      if (c === 'light_environment') put({ ...l, type: EMIT.sky, color: colorOf(e, '_ambient', '_AmbientScaleHDR', hdr), dir: [0, 0, 0], spread: 0, style: 0 });
      return;
    }
    l.aim = direction(e, l.origin, targets);
    const d50 = N(e, '_fifty_percent_distance');
    if (d50) {
      let d0 = N(e, '_zero_percent_distance');
      if (d0 < d50) { warnings.push(`Light at ${l.origin.join(' ')} has its 0% distance inside its 50% distance.`); d0 = 2 * d50; }
      if (d0 === d50) warnings.push(`Light at ${l.origin.join(' ')} has its 50% and 0% distance in the same place, so it fades in a straight line.`);
      [l.quadratic, l.linear, l.constant] = solveFalloff(d50, d0);
      if (N(e, '_hardfalloff')) { l.fadeStart = 0.75 * d0 + 0.25 * d50; l.fadeEnd = d0; }
      else if (Math.abs(l.quadratic) > 0) { const m = l.linear / (-2 * l.quadratic); if (m > 0) { l.cap = m; l.fadeStart = m; l.fadeEnd = 10 * m; } }
    } else {
      l.constant = Math.max(0, N(e, '_constant_attn')); l.linear = Math.max(0, N(e, '_linear_attn')); l.quadratic = Math.max(0, N(e, '_quadratic_attn'));
      l.radius = N(e, '_distance');
      if (!l.constant && !l.linear && !l.quadratic) l.constant = 1;
      // Brightness is meant for 100 units away.
      const k = l.constant + 100 * l.linear + 10000 * l.quadratic;
      l.color = [l.color[0] * k, l.color[1] * k, l.color[2] * k];
    }
    if (c.endsWith('_spot') || c === 'light_projected') {
      const inner = N(e, '_inner_cone') || 10; let outer = N(e, '_cone') || inner;
      if (outer < inner) outer = inner;
      if (inner > 90) warnings.push(`Spotlight at ${l.origin.join(' ')} is wider than 90 degrees.`);
      l.type = EMIT.spot; l.dir = direction(e, l.origin, targets);
      l.stopdot = Math.cos(Math.min(90, inner) * Math.PI / 180); l.stopdot2 = Math.cos(Math.min(90, outer) * Math.PI / 180); l.exponent = N(e, '_exponent');
      const tex = pictureName(get(e, 'texturename') ?? ''); if (tex) l.beam = { tex, right: [0, 0, 0], up: topOf(e, l.dir), edge: l.stopdot2 };
    }
    put(l);
  });
  return { lights, warnings };
}

export interface RadFile { lights: Map<string, { ldr: Vec3; hdr: Vec3 }>; noShadow: Set<string>; textureShadow: Set<string> }
/** Whether a .rad file asks for this model's shadow to come through its textures, as Half-Life 2 does for its trees and fences. */
export const throughTexture = (r: RadFile | undefined, model: string) => !!r?.textureShadow.size && r.textureShadow.has(model.toLowerCase().replace(/\\/g, '/').replace(/^models\//, ''));
/** Whether a .rad file takes this material's shadow away. It counts wherever the name holds the words, as in vrad. */
export const shadowless = (r: RadFile | undefined, material: string) => { if (r?.noShadow.size) for (const n of r.noShadow) if (material.toLowerCase().includes(n)) return true; return false; };
/** Reads .rad files in order: a later file overrides an earlier one. Names have no "materials/" and no extension. */
export function readRad(files: string[]): RadFile {
  const out: RadFile = { lights: new Map(), noShadow: new Set(), textureShadow: new Set() };
  for (const text of files) for (const raw of text.split(/\r?\n/)) {
    const w = raw.replace(/\/\/.*|#.*/, '').trim().split(/\s+/), name = w[0].toLowerCase().replace(/\\/g, '/');
    if (w.length < 2 || name === 'hdr:' && w.length < 3) continue;
    if (name === 'noshadow') { out.noShadow.add(w[1].toLowerCase().replace(/\\/g, '/').replace(/\.vmt$/, '')); continue; }
    if (name === 'forcetextureshadow') { out.textureShadow.add(w[1].toLowerCase().replace(/\\/g, '/').replace(/^models\//, '').replace(/(\.mdl)?$/, '.mdl')); continue; }
    const only = name === 'ldr:' || name === 'hdr:' ? name : '', key = (only ? w[1].toLowerCase().replace(/\\/g, '/') : name).replace(/\.vmt$/, ''), v = w.slice(only ? 2 : 1).join(' ');
    const ldr = lightColor(v), hdr = lightColor(v, true);
    if (!ldr || !hdr) continue;
    const old = out.lights.get(key);
    out.lights.set(key, { ldr: only === 'hdr:' ? old?.ldr ?? [0, 0, 0] : ldr, hdr: only === 'ldr:' ? old?.hdr ?? [0, 0, 0] : hdr });
  }
  return out;
}
