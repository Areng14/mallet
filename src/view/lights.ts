import { DRAWN } from './quality';
import { OneShader } from './shader';
import * as THREE from 'three';
import { anglesOf, originOf } from '../core/doc';
import { add, anglesToMat, applyPoint, applyVec, cross, len, type Mat, mul, norm, sub, type Vec3 } from '../core/math';
import { classOf, type Entity, keyOf } from '../core/model';
import { levelAt, meanOf, peakOf, shineOf } from '../core/flicker';
import type { Told } from '../core/start';
import { EMIT, readLights } from '../light/lights';
import { SIDE, STEP } from './grid';

/** A light as the game's lighting tool sees it. `color` is 1 for full light on a white surface. `area` marks a piece of glowing texture. */
export interface Light { pos: Vec3; dir: Vec3; color: Vec3; radius: number; att: Vec3; spot: boolean; area: boolean; cos0: number; cos1: number; exp: number; cone: number; fade: [number, number]; cap: number; bounce: boolean; /** How its brightness changes, a letter for each tenth of a second. `color` is then its normal brightness. */ beat?: string; /** The picture an env_projectedtexture throws, which way up, and how wide. */ cast?: { map: string; up: Vec3; tan: number; near: number; shadows: boolean; world: boolean } }
export interface Sun { dir: Vec3; color: Vec3; sky: Vec3 }

/** Meshes that block light are also on this layer. */
export const LAYER_CAST = 3, /** Things that move, whose shadows the game drops onto what is under them. */ LAYER_DROP = 6;
/** How wide the picture of moving things' shadows is, and how far from the viewer it reaches. It lies below the sun's in one texture. */
const DROP = 2048, REACH = 1536;
/** How the game drops shadows from moving things. */
export interface Drop { dir: Vec3; /** What is left of the light, from 0 to 1. */ color: Vec3; far: number }
const FAINT = 0.0015, PER_CELL = 96;

const k255 = (v: Vec3): Vec3 => [v[0] / 255, v[1] / 255, v[2] / 255];
/** How far a light reaches before it is too faint to see. */
function reach(color: Vec3, att: Vec3, cap: number, end: number): number {
  const need = Math.max(...color) / FAINT - att[0];
  let r = need <= 0 ? 0 : att[2] > 0 ? (-att[1] + Math.sqrt(att[1] ** 2 + 4 * att[2] * need)) / (2 * att[2]) : att[1] > 0 ? need / att[1] : 6000;
  if (!Number.isFinite(r) || r > cap) r = 6000;
  return Math.min(6000, end > 0 ? Math.min(r, end) : r);
}
const raw = (e: Entity, targets: Entity[] = []) => readLights([e, ...targets].map((x) => x.keys.map(([key, value]) => ({ key, value }))), true).lights.filter((l) => l.entity === 0);
/** `find` looks up the entity a light is aimed at, and `told` is what the map's logic does to it at the start. */
export function readLight(e: Entity, find?: (name: string) => Entity[], told?: Told): Light | null {
  const c = classOf(e).toLowerCase();
  if (c !== 'light' && c !== 'light_spot' && c !== 'light_rt' && c !== 'light_rt_spot') return null;
  const shine = shineOf(e, told); if (!shine) return null;
  const aim = keyOf(e, 'target'), l = raw(e, aim && find ? find(aim) : [])[0];
  if (!l) return null;
  const color = mul(k255(l.color), shine.level), att: Vec3 = [l.constant, l.linear, l.quadratic], radius = Math.max(...color) > 0 ? reach(mul(color, shine.beat ? peakOf(shine.beat) : 1), att, l.cap, l.fadeEnd) : 0;
  if (!(radius > 1)) return null;
  return { pos: l.origin, dir: l.type === EMIT.spot ? l.dir : [0, 0, -1], color, radius, att, spot: l.type === EMIT.spot, area: false, cos0: l.stopdot, cos1: l.stopdot2, exp: l.exponent || 1, cone: Math.acos(Math.min(1, l.stopdot2)) * 180 / Math.PI, fade: [l.fadeStart, l.fadeEnd], cap: Math.min(1e6, l.cap), bounce: l.indirect, ...(shine.beat ? { beat: shine.beat } : {}) };
}
/** One piece of a glowing texture: `power` is its light times its area. */
export function areaLight(pos: Vec3, dir: Vec3, power: Vec3): Light {
  const color = k255(power); return { pos: add(pos, dir), dir, color, radius: reach(color, [0, 0, 1], Infinity, 0), att: [0, 0, 1], spot: false, area: true, cos0: 0, cos1: 0, exp: 1, cone: 90, fade: [0, -1], cap: 1e6, bounce: true };
}
export function readSun(e: Entity): Sun | null {
  if (classOf(e).toLowerCase() !== 'light_environment') return null;
  const l = raw(e), sun = l.find((x) => x.type === EMIT.sun), sky = l.find((x) => x.type === EMIT.sky);
  return sun ? { dir: sun.dir, color: k255(sun.color), sky: k255(sky?.color ?? [0, 0, 0]) } : null;
}
export const moveLight = (l: Light, m: Mat): Light => ({ ...l, pos: applyPoint(m, l.pos), dir: norm(applyVec(m, l.dir)), ...(l.cast ? { cast: { ...l.cast, up: norm(applyVec(m, l.cast.up)) } } : {}) });
/** An env_projectedtexture. The game lights with it as it draws, so it never bounces. Full light reaches 100 units, then it falls off evenly, and fades out over the last part of its range. */
export function readProjected(e: Entity, find?: (name: string) => Entity[], told?: Told): Light | null {
  const shine = classOf(e).toLowerCase() === 'env_projectedtexture' ? shineOf(e, told) : null; if (!shine) return null;
  const n = (k: string, or: number) => { const v = parseFloat(keyOf(e, k) ?? ''); return Number.isFinite(v) ? v : or; }, c = (keyOf(e, 'lightcolor') ?? '255 255 255 200').trim().split(/\s+/).map(Number), power = (Number.isFinite(c[3]) ? c[3] : 255) / 255 * n('brightnessscale', 1) / 255;
  const color = [0, 1, 2].map((i) => Math.max(0, (c[i] || 0) * power * shine.level)) as Vec3, far = Math.min(6000, n('farz', 750)), fov = Math.min(170, Math.max(1, n('lightfov', 90))); if (!(Math.max(...color) > 0) || !(far > 1)) return null;
  const pos = originOf(e), m = anglesToMat(anglesOf(e)), aim = keyOf(e, 'target'), to = aim && find ? find(aim)[0] : undefined; let dir: Vec3 = [m[0], m[4], m[8]], up: Vec3 = [m[2], m[6], m[10]];
  if (to) { const d = sub(originOf(to), pos); if (len(d) > 0.1) { dir = norm(d); const side = norm(cross(dir, Math.abs(dir[2]) > 0.999 ? [1, 0, 0] : [0, 0, 1])); up = cross(side, dir); } }
  const tan = Math.tan(fov * Math.PI / 360), cone = Math.min(89, Math.atan(tan * Math.SQRT2) * 180 / Math.PI);
  return { pos, dir, color, radius: far, att: [0, 0.01, 0], spot: true, area: false, cos0: 0, cos1: 0, exp: 1, cone, fade: [0, -1], cap: 1e6, bounce: false, ...(shine.beat ? { beat: shine.beat } : {}), cast: { map: (keyOf(e, 'texturename') || 'effects/flashlight001').toLowerCase().replace(/\\/g, '/').replace(/^materials\//, '').replace(/\.(vtf|vmt)$/, ''), up, tan, near: Math.max(1, n('nearz', 4)), shadows: n('enableshadows', 0) !== 0, world: n('lightworld', 1) !== 0 } };
}

const U = <T>(value: T) => ({ value });
/** Shared by every material, so one change lights the whole view. */
export const LIGHT = {
  uLit: U(0), uLights: U<THREE.Texture | null>(null), uCells: U<THREE.Texture | null>(null), uItems: U<THREE.Texture | null>(null), uShadow: U<THREE.Texture | null>(null), uSunMap: U<THREE.Texture | null>(null),
  uMin: U(new THREE.Vector3()), uDim: U(new THREE.Vector3()), uCell: U(256), uTiles: U(new THREE.Vector2(256, 16)),
  uSunDir: U(new THREE.Vector3(0, 0, -1)), uSunCol: U(new THREE.Vector3()), uSky: U(new THREE.Vector3()), uSunAt: U(new THREE.Vector4(0, 0, 0, 1)), uBend: U(0),
  uDropAt: U(new THREE.Vector4(0, 0, 0, 0)), uDropDir: U(new THREE.Vector4(0, 0, -1, 50)), uDropCol: U(new THREE.Vector3(1, 1, 1)),
  uGrid: U<THREE.Texture | null>(null), uGridIx: U<THREE.Texture | null>(null), uGridMin: U(new THREE.Vector3()), uGridDim: U(new THREE.Vector3()), uGridBk: U(new THREE.Vector2(1, 1)), uGridOn: U(0),
};

/** Projected pictures are kept at this size, below the list of lights in the same texture. */
export const CAST = 256;
export const LIGHT_GLSL = /* glsl */`
/** 1 on a model, for projected textures that leave the world alone. */
float isModel = 0.0;
/** For shiny models: which way the eye is mirrored, how small highlights and edge light are, and what they add up to. wrap lets light reach around the side. */
float shiny = 0.0, wrapped = 0.0; vec3 mirrorOf = vec3(0.0); vec2 tight = vec2(1.0); vec3 hot = vec3(0.0), rimmed = vec3(0.0);
vec3 glint(float m) { return vec3(pow(m, tight.x)); }
uniform float uLit; uniform sampler2D uLights; uniform sampler2D uCells; uniform sampler2D uItems; uniform sampler2D uShadow; uniform sampler2D uSunMap;
uniform vec3 uMin; uniform vec3 uDim; uniform float uCell; uniform vec2 uTiles; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSky; uniform vec4 uSunAt; uniform float uBend;
uniform highp sampler3D uGrid; uniform highp sampler3D uGridIx; uniform vec3 uGridMin; uniform vec3 uGridDim; uniform vec2 uGridBk; uniform float uGridOn; uniform float uRampOn; uniform vec3 uRamp[16];
/** What a strip of colours makes of an amount of light. */
vec3 ramp(float x) { x = clamp(x, 0.0, 1.0) * 15.0; int i = int(min(floor(x), 14.0)); return 2.0 * mix(uRamp[i], uRamp[i + 1], x - float(i)); }
/** Bounced light from the grid. Points behind the surface, inside something or behind a wall do not count. */
vec3 bounced(vec3 P, vec3 N) {
  vec3 g = (P + N * 3.0 - uGridMin) / ${STEP}.0, b = floor(g / ${SIDE - 1}.0);
  if (any(lessThan(b, vec3(0.0))) || any(greaterThanEqual(b, uGridDim))) return vec3(0.0);
  float m = texelFetch(uGridIx, ivec3(b), 0).r - 1.0; if (m < 0.0) return vec3(0.0);
  ivec3 at = ivec3(mod(m, uGridBk.x), mod(floor(m / uGridBk.x), uGridBk.y), floor(m / uGridBk.x / uGridBk.y)) * ${SIDE};
  vec3 l = g - b * ${SIDE - 1}.0, f0 = min(floor(l), vec3(${SIDE - 2}.0)), f = l - f0, sum = vec3(0.0), any_ = vec3(0.0); float all = 0.0, some = 0.0;
  for (int i = 0; i < 8; i++) {
    vec3 c = vec3(i & 1, (i >> 1) & 1, i >> 2), r = (c - f) * ${STEP}.0, t = mix(1.0 - f, f, c); float w = t.x * t.y * t.z + 0.0001, open = clamp((dot(r, N) + 6.0) / 12.0, 0.0, 1.0);
    ivec3 q = at + ivec3(f0 + c); vec3 e = vec3(0.0); bool bad = false;
    for (int a = 0; a < 3; a++) {
      bool up = abs(N[a]) > 0.1 ? N[a] > 0.0 : r[a] > 0.0;
      vec4 v = texelFetch(uGrid, ivec3(q.x * 6 + a * 2 + (up ? 0 : 1), q.yz), 0);
      if (v.a < 0.0) { bad = true; break; }
      if (up == (r[a] > 0.0) && abs(r[a]) > v.a + 3.0) open *= 0.02;
      e += v.rgb * N[a] * N[a];
    }
    if (bad) continue;
    any_ += e * w; some += w; sum += e * w * open; all += w * open;
  }
  return all > 0.002 ? sum / all : some > 0.0 ? any_ / some : vec3(0.0);
}
float lit4(sampler2D m, ivec2 at, vec2 uv, float size, float d) {
  vec2 p = clamp(uv * size - 0.5, vec2(0.0), vec2(size - 1.001)), f = fract(p);
  ivec2 b = at + ivec2(p), e = at + ivec2(size) - 1;
  float a0 = step(d, texelFetch(m, b, 0).r), a1 = step(d, texelFetch(m, min(b + ivec2(1, 0), e), 0).r), a2 = step(d, texelFetch(m, min(b + ivec2(0, 1), e), 0).r), a3 = step(d, texelFetch(m, min(b + ivec2(1, 1), e), 0).r);
  return mix(mix(a0, a1, f.x), mix(a2, a3, f.x), f.y);
}
vec3 picture(float row, vec2 uv) {
  vec2 p = clamp(uv * ${CAST}.0 - 0.5, vec2(0.0), vec2(${CAST}.0 - 1.001)), f = fract(p); ivec2 b = ivec2(p) + ivec2(0, int(row + 0.5));
  return mix(mix(texelFetch(uLights, b, 0).rgb, texelFetch(uLights, b + ivec2(1, 0), 0).rgb, f.x), mix(texelFetch(uLights, b + ivec2(0, 1), 0).rgb, texelFetch(uLights, b + ivec2(1, 1), 0).rgb, f.x), f.y);
}
void basis(vec3 d, out vec3 r, out vec3 u) { r = normalize(cross(d, abs(d.z) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0))); u = cross(r, d); }
float tileShadow(float tile, vec2 q, float d) {
  int t = int(tile + 0.5), cols = int(uTiles.y);
  return lit4(uShadow, ivec2(t % cols, t / cols) * int(uTiles.x), q * 0.5 + 0.5, uTiles.x, d);
}
uniform vec4 uDropAt; uniform vec4 uDropDir; uniform vec3 uDropCol;
/** What the shadows of moving things leave of the light. uDropAt.w is where their picture begins, plus one. */
vec3 dropped(vec3 P, vec3 N) {
  if (uDropAt.w < 0.5 || isModel > 0.5 || dot(N, uDropDir.xyz) > -0.1) return vec3(1.0);
  vec3 r, u; basis(uDropDir.xyz, r, u); vec3 W = P - uDropAt.xyz; vec2 q = vec2(dot(W, r), dot(W, u)) / ${REACH}.0; if (abs(q.x) > 0.99 || abs(q.y) > 0.99) return vec3(1.0);
  float d = dot(W, uDropDir.xyz), dark = 0.0; vec2 p = (q * 0.5 + 0.5) * ${DROP}.0 - 0.5, f = fract(p); ivec2 b = ivec2(p) + ivec2(0, int(uDropAt.w + 0.5) - 1);
  for (int y = -1; y < 3; y++) for (int x = -1; x < 3; x++) {
    float c = d - (texelFetch(uSunMap, b + ivec2(x, y), 0).r - 0.5) * 80000.0, wx = x < 0 ? 1.0 - f.x : x > 1 ? f.x : 1.0, wy = y < 0 ? 1.0 - f.y : y > 1 ? f.y : 1.0;
    if (c > -2.0 && c < uDropDir.w) dark += wx * wy * (1.0 - max(c, 0.0) / uDropDir.w);
  }
  return mix(vec3(1.0), uDropCol, dark / 9.0);
}
vec3 lightAt(vec3 P, vec3 N) {
  vec3 sum = vec3(0.0), g = (P + N * 2.0 - uMin) / uCell;
  if (all(greaterThanEqual(g, vec3(0.0))) && all(lessThan(g, uDim))) {
    ivec3 c = ivec3(g), D = ivec3(uDim);
    int k = c.x + D.x * (c.y + D.y * c.z);
    vec2 oc = texelFetch(uCells, ivec2(k % 512, k / 512), 0).rg;
    int o = int(oc.x), n = int(oc.y);
    for (int i = 0; i < n; i++) {
      int q = o + i, l = int(texelFetch(uItems, ivec2(q % 1024, q / 1024), 0).r);
      vec4 a = texelFetch(uLights, ivec2(0, l), 0), b = texelFetch(uLights, ivec2(1, l), 0), s = texelFetch(uLights, ivec2(2, l), 0), f = texelFetch(uLights, ivec2(3, l), 0), h = texelFetch(uLights, ivec2(4, l), 0), z4 = texelFetch(uLights, ivec2(5, l), 0);
      vec3 V = P - a.xyz; float d = length(V);
      if (d >= a.w) continue;
      vec3 v = V / max(d, 0.01), tone = b.rgb; vec4 j = texelFetch(uLights, ivec2(6, l), 0);
      float x = min(z4.z, max(1.0, d)), fall = 1.0 / max(f.y + x * (f.z + x * f.w), 0.0001), edge = 1.0 - d / a.w;
      if (z4.y > z4.x) { float k = 1.0 - clamp((d - z4.x) / (z4.y - z4.x), 0.0, 1.0); fall *= k * k * k * (k * (k * 6.0 - 15.0) + 10.0); }
      fall *= smoothstep(0.0, 0.25, edge);
      if (b.a > 0.5) fall *= max(0.0, dot(v, s.xyz));
      if (j.w > 0.5) {
        vec4 w4 = texelFetch(uLights, ivec2(7, l), 0); if (w4.y < 0.5 && isModel < 0.5) continue;
        float z = dot(V, s.xyz); if (z < 1.0) continue;
        vec2 uv = vec2(dot(V, cross(s.xyz, j.xyz)), -dot(V, j.xyz)) / (z * w4.x) * 0.5 + 0.5; if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
        tone *= picture(j.w, uv); fall = min(1.0, 100.0 / max(d, 1.0)) * clamp((a.w - d) / (a.w * 0.4), 0.0, 1.0);
      } else if (h.y > 0.0) {
        float cone = dot(v, s.xyz);
        if (cone <= f.x) continue;
        fall *= cone * (cone >= s.w ? 1.0 : pow(clamp((cone - f.x) / max(s.w - f.x, 0.0001), 0.0, 1.0), h.z));
      }
      float face = max(0.0, -dot(v, N));
      if (uBend > 0.5) face = (face + face * face) * 0.5;
      float front = face; if (wrapped > 0.5) { face = 0.5 - 0.5 * dot(v, N); face *= face; }
      vec3 warp = vec3(1.0); if (uRampOn > 0.5) { warp = ramp(wrapped > 0.5 ? 0.5 - 0.5 * dot(v, N) : front); face = 1.0; }
      // Until bounced light is ready, surfaces turned away get a little instead.
      float amount = fall * (uGridOn > 0.5 ? face : face + (j.w > 0.5 ? 0.0 : 0.13));
      if (amount * max(b.r, max(b.g, b.b)) < 0.0003) continue;
      if (h.x >= 0.0) {
        // Lifted off the surface by about a texel and a half of the shadow, more where light only grazes it.
        float up = -dot(v, N); vec3 W = V - (wrapped > 0.5 && up < 0.3 ? v * min(d * 0.5, 40.0) * min(1.0, (0.3 - up) * 3.0) : vec3(0.0)) + N * (0.5 + d * 3.0 * (h.y > 0.0 && h.w < 0.5 ? h.y : 1.0) / uTiles.x * (0.15 + 0.85 * sqrt(max(0.0, 1.0 - up * up))));
        float w = length(W) / a.w;
        if (h.y > 0.0 && h.w < 0.5) {
          vec3 r, u; basis(s.xyz, r, u);
          float z = dot(W, s.xyz);
          if (z > 0.0) amount *= tileShadow(h.x, vec2(dot(W, r), dot(W, u)) / (z * h.y), w);
        } else {
          vec3 m = abs(W); float t = h.x, z; vec2 e;
          if (m.x >= m.y && m.x >= m.z) { t += W.x > 0.0 ? 0.0 : 1.0; z = m.x; e = W.yz; } else if (m.y >= m.z) { t += W.y > 0.0 ? 2.0 : 3.0; z = m.y; e = W.zx; } else { t += W.z > 0.0 ? 4.0 : 5.0; z = m.z; e = W.xy; }
          amount *= tileShadow(t, e / (z * (1.0 + 4.0 / uTiles.x)), w);
        }
      }
      sum += tone * warp * amount;
      if (shiny > 0.5 && face > 0.0) { vec3 q3 = tone * amount / face * front; float m1 = max(0.0, -dot(v, mirrorOf)); hot += q3 * glint(m1); rimmed += q3 * pow(m1, tight.y); }
    }
  }
  if (uSunCol.r + uSunCol.g + uSunCol.b + uSky.r + uSky.g + uSky.b > 0.0) {
    vec3 r, u; basis(uSunDir, r, u);
    vec3 W = P + N * 5.0 - uSunAt.xyz;
    vec2 q = vec2(dot(W, r), dot(W, u)) / uSunAt.w;
    float open = abs(q.x) < 1.0 && abs(q.y) < 1.0 ? lit4(uSunMap, ivec2(0), q * 0.5 + 0.5, 4096.0, dot(W, uSunDir) / 80000.0 + 0.5) : 1.0;
    float c = max(0.0, -dot(uSunDir, N)); if (shiny > 0.5) { float m1 = max(0.0, -dot(uSunDir, mirrorOf)); hot += open * uSunCol * c * glint(m1); rimmed += open * uSunCol * c * pow(m1, tight.y); }
    if (uRampOn > 0.5) sum += open * uSunCol * ramp(wrapped > 0.5 ? 0.5 - 0.5 * dot(uSunDir, N) : c); else if (wrapped > 0.5) { c = 0.5 - 0.5 * dot(uSunDir, N); c *= c; sum += open * uSunCol * c; } else sum += open * uSunCol * (uBend > 0.5 ? (c + c * c) * 0.5 : c);
    if (uGridOn < 0.5) sum += open * uSky * 0.5 + uSky * 0.08 * (0.6 + 0.4 * N.z);
  }
  if (uGridOn > 0.5) sum += bounced(P, N);
  return sum * dropped(P, N);
}`;

const DEPTH_VERT = /* glsl */`
varying vec3 vP;
void main() {
  vec4 p = vec4(position, 1.0);
  if (instanceMatrix[0].w < 0.5) p = instanceMatrix * p;
  p = modelMatrix * p; vP = p.xyz;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;
const DEPTH_FRAG = /* glsl */`
varying vec3 vP; uniform vec3 uFrom; uniform vec3 uAlong; uniform float uRange; uniform float uSun;
void main() { vec3 v = vP - uFrom; gl_FragColor = vec4(uSun > 0.5 ? dot(v, uAlong) / 80000.0 + 0.5 : length(v) / uRange, 0.0, 0.0, 1.0); }`;

interface Slot { sig: string; first: number; count: number; light: Light; done: number }
const data = (w: number, h: number, a: Float32Array, f: THREE.PixelFormat) => { const t = new THREE.DataTexture(a, w, h, f, THREE.FloatType); t.needsUpdate = true; return t; };

/** Lights the 3D view from the map's own light entities, with shadows drawn a few at a time. */
export class Lighting {
  count = 0;
  private slots: Slot[] = []; private queue = new Set<string>();
  private atlas: THREE.WebGLRenderTarget | null = null; private sunMap: THREE.WebGLRenderTarget | null = null;
  private tex: Partial<Record<'uLights' | 'uCells' | 'uItems', THREE.DataTexture>> = {};
  private sun: Sun | null = null; private sunCenter: Vec3 | null = null; private sunStale = false;
  private stale = 0; private flags = true; private sigs = '';
  private cam = new THREE.Camera();
  depth = new OneShader(DEPTH_VERT, DEPTH_FRAG, { side: THREE.DoubleSide, blending: THREE.NoBlending, uniforms: { uFrom: U(new THREE.Vector3()), uAlong: U(new THREE.Vector3()), uRange: U(1), uSun: U(0) } });
  constructor() { this.cam.matrixAutoUpdate = false; this.cam.matrixWorldAutoUpdate = false; this.cam.layers.set(LAYER_CAST); }

  get active() { return this.count > 0 || !!this.sun; }
  /** Meshes were replaced: work out again which ones block light. */
  touched() { this.flags = true; }
  /** Something that blocks light changed. Redraws wait for edits to settle. */
  geometry(now: number) { this.stale = now; }

  /** `picture` gives what a projected texture shows, or nothing while it loads. */
  set(lights: Light[], sun: Sun | null, picture: (map: string) => Float32Array | undefined = () => undefined) {
    const shows = new Map<string, Float32Array>(); for (const l of lights) if (l.cast && !shows.has(l.cast.map) && shows.size < 16) { const p = picture(l.cast.map); if (p) shows.set(l.cast.map, p); }
    const list = lights.filter((l) => !l.cast || shows.has(l.cast.map)).slice(0, 4000), maps = [...shows.keys()];
    this.count = list.length;
    const sunSig = JSON.stringify(sun);
    if (sunSig !== JSON.stringify(this.sun)) { this.sun = sun; this.sunStale = true; }
    const sigs = DRAWN.shadow + JSON.stringify(list);
    if (sigs === this.sigs) return;
    this.sigs = sigs;
    for (const t of Object.values(this.tex)) t.dispose();
    this.tex = {}; this.beats = [];
    if (!list.length) { this.slots = []; this.queue.clear(); return; }

    const tiles = (l: Light) => (l.cast && !l.cast.shadows ? 0 : l.spot && l.cone <= 75 ? 1 : 6), total = list.reduce((n, l) => n + tiles(l), 0);
    const size = Math.max(64, (total <= 128 ? 512 : total <= 512 ? 256 : total <= 2048 ? 128 : 64) / DRAWN.shadow), cols = 4096 / size, max = cols * 8192 / size;
    const height = Math.min(8192, Math.max(1024, Math.ceil(Math.ceil(total / cols) * size / 1024) * 1024));
    if (!this.atlas || this.atlas.height !== height || LIGHT.uTiles.value.x !== size) {
      this.atlas?.dispose(); this.atlas = target(4096, height); this.slots = []; this.queue.clear();
    }
    LIGHT.uTiles.value.set(size, cols);
    const was = this.slots;
    let next = 0;
    this.slots = list.map((light, i) => {
      const count = tiles(light), first = count && next + count <= max ? next : -1, sig = first + JSON.stringify([light.pos, light.dir, light.radius, light.cone, light.spot, light.cast?.near]);
      if (first >= 0) next += count;
      if (first >= 0 && was[i]?.sig !== sig) for (let k = 0; k < count; k++) this.queue.add(i + ':' + k);
      return { sig, first, count, light, done: 0 };
    });
    for (const q of this.queue) { const [i, k] = q.split(':').map(Number); if (!this.slots[i] || k >= this.slots[i].count) this.queue.delete(q); }

    const wide = shows.size ? CAST : 8, tall = list.length + shows.size * CAST, a = new Float32Array(wide * tall * 4);
    list.forEach((l, i) => {
      const single = tiles(l) === 1;
      a.set([...l.pos, l.radius, ...l.color, l.area ? 1 : 0, ...l.dir, l.cos0, l.cos1, ...l.att, this.slots[i].first, l.spot ? Math.tan(Math.min(75, l.cone) * Math.PI / 180) * (1 + 4 / size) : 0, l.exp, single ? 0 : 1, ...l.fade, l.cap, 0, ...(l.cast ? [...l.cast.up, list.length + maps.indexOf(l.cast.map) * CAST, l.cast.tan, l.cast.world ? 1 : 0] : [])], i * wide * 4);
    });
    list.forEach((l, i) => { if (l.beat) this.beats.push({ at: i * wide * 4 + 4, beat: l.beat, color: l.color, now: 1 }); }); this.values = a; this.dimTo(this.beatAt);
    maps.forEach((m, i) => a.set(shows.get(m)!, (list.length + i * CAST) * CAST * 4));
    this.tex.uLights = data(wide, tall, a, THREE.RGBAFormat);
    this.cells(list);
  }
  private beats: { at: number; beat: string; color: Vec3; now: number }[] = []; private values = new Float32Array(0); private beatAt: number | null = null;
  /** Writes how bright each flickering light is. Null stands for its usual brightness. True if any changed. */
  private dimTo(seconds: number | null): boolean {
    let hit = false; for (const b of this.beats) { const k = seconds === null ? meanOf(b.beat) : levelAt(b.beat, seconds); if (k === b.now) continue; b.now = k; hit = true; for (let c = 0; c < 3; c++) this.values[b.at + c] = b.color[c] * k; }
    if (hit && this.tex.uLights) this.tex.uLights.needsUpdate = true; return hit;
  }
  /** Moves flickering lights on to a moment, or holds them still. True if any changed. */
  flicker(seconds: number | null) { this.beatAt = seconds; return this.dimTo(seconds); }
  /** Holds flickering lights at their usual brightness while something is measured. */
  steady(f: () => void) { this.dimTo(null); try { f(); } finally { this.dimTo(this.beatAt); } }
  /** Which boxes each light reaches, kept so that moving one light leaves the others alone. */
  private reach = new Map<string, { at: Int32Array; w: Float32Array }>();
  private box: { lo: Vec3; dim: number[]; cell: number; from: Vec3; to: Vec3 } | null = null;
  /** Splits space into boxes that each list the lights reaching them. */
  private cells(list: Light[]) {
    const from: Vec3 = [Infinity, Infinity, Infinity], to: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const l of list) for (let i = 0; i < 3; i++) { from[i] = Math.min(from[i], l.pos[i] - l.radius); to[i] = Math.max(to[i], l.pos[i] + l.radius); }
    // The boxes stay where they are until a light leaves them or they have grown far too big for the lights.
    const old = this.box;
    if (!old || [0, 1, 2].some((i) => from[i] < old.from[i] || to[i] > old.to[i] || (to[i] - from[i] + 1536) * 1.5 < old.to[i] - old.from[i])) {
      for (let i = 0; i < 3; i++) { from[i] -= 256; to[i] += 256; }
      let cell = 192, dim: number[];
      for (;;) { dim = [0, 1, 2].map((i) => Math.ceil((to[i] - from[i]) / cell) + 1); if (dim[0] * dim[1] * dim[2] <= 160000) break; cell *= 1.2; }
      this.box = { lo: from, dim, cell, from, to }; this.reach.clear();
    }
    const { lo, dim, cell } = this.box!, n = dim[0] * dim[1] * dim[2], next: typeof this.reach = new Map(), all: { at: Int32Array; w: Float32Array }[] = [], many = new Int32Array(n);
    for (const l of list) {
      const key = l.pos + '|' + l.radius + '|' + l.color + '|' + l.att; let r = next.get(key) ?? this.reach.get(key);
      if (!r) {
        const a = [0, 1, 2].map((c) => Math.max(0, Math.floor((l.pos[c] - l.radius - lo[c]) / cell))), b = [0, 1, 2].map((c) => Math.min(dim[c] - 1, Math.floor((l.pos[c] + l.radius - lo[c]) / cell))), peak = Math.max(...l.color), R2 = l.radius * l.radius, at: number[] = [], w: number[] = [];
        const off = (c: number, i: number) => { const m = lo[c] + i * cell, v = l.pos[c], e = v < m ? m - v : v > m + cell ? v - m - cell : 0; return e * e; };
        for (let z = a[2]; z <= b[2]; z++) { const dz = off(2, z); for (let y = a[1]; y <= b[1]; y++) { const dy = dz + off(1, y); if (dy >= R2) continue; for (let x = a[0]; x <= b[0]; x++) {
          const d2 = dy + off(0, x); if (d2 >= R2) continue;
          const d = Math.sqrt(d2); at.push(x + dim[0] * (y + dim[1] * z)); w.push(peak / Math.max(1e-4, l.att[0] + d * (l.att[1] + d * l.att[2])));
        } } }
        r = { at: Int32Array.from(at), w: Float32Array.from(w) };
      }
      next.set(key, r); all.push(r); for (let i = 0; i < r.at.length; i++) many[r.at[i]]++;
    }
    this.reach = next;
    const start = new Int32Array(n + 1); for (let k = 0; k < n; k++) start[k + 1] = start[k] + many[k];
    const ids = new Int32Array(start[n]), ws = new Float32Array(start[n]), put = start.slice(0, n);
    all.forEach((r, i) => { for (let j = 0; j < r.at.length; j++) { const q = put[r.at[j]]++; ids[q] = i; ws[q] = r.w[j]; } });
    const cells = new Float32Array(512 * Math.ceil(n / 512) * 2), it = new Float32Array(1024 * Math.max(1, Math.ceil(start[n] / 1024))); let end = 0;
    for (let k = 0; k < n; k++) {
      const a = start[k], c = many[k]; if (!c) continue;
      cells[k * 2] = end;
      if (c <= PER_CELL) for (let j = 0; j < c; j++) it[end++] = ids[a + j];
      else for (const j of Array.from({ length: c }, (_, i) => a + i).sort((p, q) => ws[q] - ws[p]).slice(0, PER_CELL)) it[end++] = ids[j];
      cells[k * 2 + 1] = end - cells[k * 2];
    }
    this.tex.uCells = data(512, Math.ceil(n / 512), cells, THREE.RGFormat); this.tex.uItems = data(1024, it.length / 1024, it, THREE.RedFormat);
    LIGHT.uMin.value.set(...lo); LIGHT.uDim.value.set(dim[0], dim[1], dim[2]); LIGHT.uCell.value = cell;
  }

  private drop: Drop | null = null; private dropKey = ''; private dropAt: Vec3 = [0, 0, 0];
  /** Draws the shadows of moving things near the viewer again, when `key` or the view changed. Null leaves them out. */
  drops(gl: THREE.WebGLRenderer, scene: THREE.Scene, eye: Vec3, d: Drop | null, key: string) {
    this.drop = d; if (!d || !this.active) { this.drop = null; this.dropKey = ''; return; }
    const c = eye.map((v) => Math.round(v / 256) * 256) as Vec3, k = `${key}|${c}|${JSON.stringify(d)}|${!!this.sun}`, map = this.sunFor(); if (k === this.dropKey) return; this.dropKey = k; this.dropAt = c;
    const n = norm(d.dir), [r, u] = basis(n), old = scene.overrideMaterial, scissor = gl.getScissorTest(); scene.overrideMaterial = this.depth; gl.setClearColor(0xffffff, 1); this.cam.layers.set(LAYER_DROP);
    // Seen from below, because a shadow starts to fade at the underside of what drops it.
    this.aim(c, r, u, mul(n, -1), null, REACH); this.draw(gl, scene, map, 0, map.height - DROP, DROP, c, n, 1, true);
    this.cam.layers.set(LAYER_CAST); scene.overrideMaterial = old; gl.setRenderTarget(null); gl.setScissorTest(scissor); gl.setClearColor(0, 0);
  }
  /** The texture for the sun's shadows, when there is a sun, and for those of moving things. */
  private sunFor() { const h = (this.sun ? 4096 : 0) + DROP; if (this.sunMap?.height !== h) { this.sunMap?.dispose(); this.sunMap = target(this.sun ? 4096 : DROP, h); this.sunStale = true; this.dropKey = ''; } return this.sunMap; }
  /** Redraws the most useful out-of-date shadows. True while there are more to do. */
  shadows(gl: THREE.WebGLRenderer, scene: THREE.Scene, eye: Vec3, now: number): boolean {
    if (!this.active) return false;
    if (this.stale && now - this.stale > 250) {
      this.stale = 0; this.sunStale = true;
      this.slots.forEach((s, i) => { if (s.first >= 0) for (let k = 0; k < s.count; k++) this.queue.add(i + ':' + k); });
    }
    if (this.sun) { const c = eye.map((v) => Math.round(v / 1024) * 1024) as Vec3; if (!this.sunCenter || len(sub(c, this.sunCenter)) > 1) { this.sunCenter = c; this.sunStale = true; } }
    if (!this.queue.size && !(this.sun && this.sunStale)) return this.stale > 0;
    if (this.flags) {
      this.flags = false;
      scene.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; if ((m.material as THREE.Material).userData.cast && !m.userData.noCast) m.layers.enable(LAYER_CAST); else m.layers.disable(LAYER_CAST); });
    }
    const size = LIGHT.uTiles.value.x, cols = LIGHT.uTiles.value.y, start = performance.now();
    const old = scene.overrideMaterial, scissor = gl.getScissorTest(); scene.overrideMaterial = this.depth; gl.setClearColor(0xffffff, 1);
    if (this.sun && this.sunStale) {
      const map = this.sunFor(); this.sunStale = false;
      const d = norm(this.sun.dir), c = this.sunCenter!, [r, u] = basis(d);
      this.aim(c, r, u, d, null, 6144); this.draw(gl, scene, map, 0, 0, 4096, c, d, 1, true);
      LIGHT.uSunAt.value.set(c[0], c[1], c[2], 6144);
    }
    const order = [...this.queue].map((q) => { const [i, k] = q.split(':').map(Number); return { q, i, k, d: len(sub(this.slots[i].light.pos, eye)) - this.slots[i].light.radius * 0.5 }; }).sort((a, b) => a.d - b.d);
    for (const { q, i, k } of order) {
      const s = this.slots[i], l = s.light, t = s.first + k;
      this.queue.delete(q);
      if (s.count === 1) { const d = norm(l.dir), [r, u] = basis(d); this.aim(l.pos, r, u, d, Math.tan(l.cone * Math.PI / 180) * (1 + 4 / size), l.radius, l.cast?.near); }
      else { const a = k >> 1, e = (n: number, v = 1) => [0, 1, 2].map((x) => (x === n % 3 ? v : 0)) as Vec3; this.aim(l.pos, e(a + 1), e(a + 2), e(a, k % 2 ? -1 : 1), 1 + 4 / size, l.radius, l.cast?.near); }
      this.draw(gl, scene, this.atlas!, (t % cols) * size, Math.floor(t / cols) * size, size, l.pos, l.dir, l.radius, false);
      if (performance.now() - start > 6) break;
    }
    scene.overrideMaterial = old; gl.setRenderTarget(null); gl.setScissorTest(scissor); gl.setClearColor(0, 0);
    return this.queue.size > 0 || this.stale > 0;
  }
  private aim(p: Vec3, r: Vec3, u: Vec3, f: Vec3, tan: number | null, far: number, near = 1) {
    const c = this.cam, dot = (a: Vec3) => -(a[0] * p[0] + a[1] * p[1] + a[2] * p[2]);
    c.matrixWorldInverse.set(r[0], r[1], r[2], dot(r), u[0], u[1], u[2], dot(u), -f[0], -f[1], -f[2], -dot(f), 0, 0, 0, 1);
    c.matrixWorld.copy(c.matrixWorldInverse).invert();
    if (tan === null) c.projectionMatrix.set(1 / far, 0, 0, 0, 0, 1 / far, 0, 0, 0, 0, -1 / 40000, 0, 0, 0, 0, 1);
    else { const n = Math.min(near, far / 2); c.projectionMatrix.set(1 / tan, 0, 0, 0, 0, 1 / tan, 0, 0, 0, 0, -(far + n) / (far - n), -2 * far * n / (far - n), 0, 0, -1, 0); }
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  }
  private draw(gl: THREE.WebGLRenderer, scene: THREE.Scene, to: THREE.WebGLRenderTarget, x: number, y: number, s: number, from: Vec3, along: Vec3, range: number, sun: boolean) {
    const u = this.depth.uniforms;
    u.uFrom.value.set(...from); u.uAlong.value.set(...norm(along)); u.uRange.value = range; u.uSun.value = sun ? 1 : 0; this.depth.uniformsNeedUpdate = true;
    to.viewport.set(x, y, s, s); to.scissor.set(x, y, s, s); to.scissorTest = true;
    gl.setRenderTarget(to); gl.clear(); gl.render(scene, this.cam);
  }
  /** Switches lighting on for the next draw. Previews share the materials, so `off` must follow. */
  on() {
    LIGHT.uLit.value = 1;
    LIGHT.uLights.value = this.tex.uLights ?? null; LIGHT.uCells.value = this.tex.uCells ?? null; LIGHT.uItems.value = this.tex.uItems ?? null;
    LIGHT.uShadow.value = this.atlas?.texture ?? null; LIGHT.uSunMap.value = this.sunMap?.texture ?? null;
    if (!this.count) LIGHT.uDim.value.set(0, 0, 0);
    const q = this.drop; LIGHT.uDropAt.value.set(...this.dropAt, q && this.sunMap ? this.sunMap.height - DROP + 1 : 0); if (q) { LIGHT.uDropDir.value.set(...norm(q.dir), q.far); LIGHT.uDropCol.value.set(...q.color); }
    const s = this.sun; LIGHT.uSunCol.value.set(...(s?.color ?? [0, 0, 0] as Vec3)); LIGHT.uSky.value.set(...(s?.sky ?? [0, 0, 0] as Vec3)); if (s) LIGHT.uSunDir.value.set(...norm(s.dir));
  }
  off() { LIGHT.uLit.value = 0; LIGHT.uDropAt.value.w = 0; for (const k of ['uLights', 'uCells', 'uItems', 'uShadow', 'uSunMap'] as const) LIGHT[k].value = null; }
}
function target(w: number, h: number) {
  return new THREE.WebGLRenderTarget(w, h, { format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true });
}
/** Matches basis() in the shader. */
function basis(d: Vec3): [Vec3, Vec3] { const r = norm(cross(d, Math.abs(d[2]) > 0.99 ? [1, 0, 0] : [0, 0, 1])); return [r, cross(r, d)]; }
