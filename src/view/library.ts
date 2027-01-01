import type { MatType } from '../core/mattype';
import * as THREE from 'three';
import type { Game, OpenedGame } from '../api';
import { type EntClass, type Fgd, parseFGD } from '../core/fgd';
import { type AnimFile, bend, type Clip, clipOf, filesOf, type Spot, spotsOf } from '../core/anim';
import { fill, fillKey, valuesOf } from '../core/fill';
import { dressed, type M34, type Mdl, type MdlMesh, poseOf, readMDL } from '../core/mdl';
import { readNotes } from '../core/sequences';
import { wearOf } from '../core/wear';
import { readPHY } from '../core/physics';
import type { Vec3 } from '../core/math';
import { readVMF } from '../core/vmf';
import type { MapData } from '../core/vmf';
import { OneShader } from './shader';
import { runner } from '../core/proxies';
import { cutOf, cutOut, type Grain, readVMT, texPath, type Vmt } from '../core/vmt';
import { readRad } from '../light/lights';
import { HDR, UNDO } from './film';
import { CAST, LIGHT, LIGHT_GLSL } from './lights';
import { CUBES, CUBES_GLSL } from './mirrors';
import { FIELD_GLSL, fieldUniforms, LAYER_GLSL, WATER, WATER_GLSL, waterUniforms } from './water';
import { SCREEN } from './monitors';
import { BEHIND, CLEAR, GLASS_GLSL, LEVEL } from './glass';
import { Sounds } from './sound';
import { type Entity, isTool, keyOf } from '../core/model';
import { type MadeFor, madeFor } from '../core/propuse';
import { fixedSize, SIZED, stretches } from '../core/resize';
import { SCALE } from './anchor';
import { drawnAs, FMT, isBlock, readVTF, toRGBA, unblock } from '../core/vtf';

const VERT = /* glsl */`
attribute float blend;
attribute vec4 tint;
varying vec2 vUv; varying vec3 vN; varying float vB; varying vec3 vP; varying vec4 vT; varying float vKin; varying vec2 vRaw;
uniform vec2 uInv; uniform mat3 uTm; uniform vec4 uSway; uniform vec3 uWind;
void main() {
  vRaw = uv * uInv;
  vUv = (uTm * vec3(uv * uInv, 1.0)).xy; vB = blend;
  vT = vec4(1.0 - tint.rgb, tint.a);
  if (instanceColor.r >= 0.0) { float hid = floor(instanceColor.r / 4.0); vT = vec4(instanceColor.r - hid * 4.0, instanceColor.gb, 1.0 - hid / 63.0); }
  vec4 p = vec4(position, 1.0); vec3 n = normal;
  vKin = 0.0; if (instanceMatrix[0].w < 0.5) { vKin = 1.0; p = instanceMatrix * p; mat3 t = mat3(instanceMatrix); n = t * (n / max(vec3(dot(t[0], t[0]), dot(t[1], t[1]), dot(t[2], t[2])), 1e-6)); }
  p = modelMatrix * p; mat3 w = mat3(modelMatrix); n = w * (n / max(vec3(dot(w[0], w[0]), dot(w[1], w[1]), dot(w[2], w[2])), 1e-6));
  // A plant leans with the wind, more toward its top, and each one in its own time.
  if (uSway.x > 0.0) { vec3 o = (modelMatrix * (vKin > 0.5 ? instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0) : vec4(0.0, 0.0, 0.0, 1.0))).xyz; float t = uWind.z * uSway.y + dot(o.xy, vec2(0.013, 0.021)), k = pow(clamp(((p.z - o.z) / max(uSway.z, 1.0) - uSway.w) / max(1.0 - uSway.w, 0.01), 0.0, 1.0), 1.5); p.xy += uWind.xy * uSway.x * k * (0.6 + 0.3 * sin(t * 1.7) + 0.1 * sin(t * 5.3 + p.z * 0.02)); }
  vN = n; vP = p.xyz;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;
/** How much fog is in the way. The game squares it, so nearby things stay clear. */
export const FOG_GLSL = 'uniform vec4 uFogAt; uniform vec3 uFogCol; float fogged(vec3 p) { float f = min(uFogAt.z, clamp((distance(cameraPosition, p) - uFogAt.x) / (uFogAt.y - uFogAt.x), 0.0, 1.0)); return f * f; }\n';
const FRAG = FOG_GLSL + /* glsl */`
varying vec2 vUv; varying vec3 vN; varying float vB; varying vec3 vP; varying vec4 vT; varying float vKin; varying vec2 vRaw; uniform mat3 uBumpTm; uniform float uBumpOwn; uniform vec4 uShine;
uniform float uAdd; uniform float uRoom; uniform vec3 uLo; uniform vec3 uHi;
uniform sampler2D map; uniform sampler2D map2; uniform sampler2D map3; uniform vec2 uOver; uniform float uDetail; uniform vec4 uGlowTint; uniform vec4 uColor; uniform float uCut; uniform float uBlend; uniform float uSel; uniform float uFlat; uniform float uOpaque; uniform float uGhost; uniform float uSeam; uniform float uGlow; uniform float uShade; uniform float uHdr;
${LIGHT_GLSL.replace('vec3 glint(float m) { return vec3(pow(m, tight.x)); }', () => 'uniform sampler2D uEnvMask; uniform float uSheen; float leaning = 0.0;\nvec3 glint(float m) { float k = pow(m, tight.x); vec3 r = vec3(k); if (uSheen > 0.5) r *= textureLod(uEnvMask, clamp(vec2(k, leaning), 0.01, 0.99), 0.0).rgb; return r; }')}${CUBES_GLSL}
uniform mat3 uFineTm; uniform vec4 uFineTint; uniform vec4 uGlowRim;
/** Where the fine pattern is read: laid out by itself, or following the texture. */
vec2 fineAt() { return (uFineTm * vec3(uFineTint.w > 0.5 ? vRaw : vUv, 1.0)).xy; }
uniform sampler2D uMixTex; uniform vec2 uMix; uniform vec4 uPhong; uniform vec3 uRanges; uniform vec2 uEdge; uniform float uWrap;
uniform float uHdrEnv; uniform float uTintBy; uniform sampler2D uBumpTex; uniform vec2 uBump; uniform samplerCube uEnv; uniform vec4 uEnvTint; uniform vec4 uEnvHow;
/** Mixes the fine pattern into the surface's color. The numbers are the game's own ways of doing it. */
vec3 fine(vec3 c, float open) {
  vec4 d = texture2D(map3, fineAt()); vec3 l = pow(d.rgb, vec3(2.2)) * uFineTint.rgb; d.rgb *= uFineTint.rgb; int m = int(uDetail + 0.5) - 1;
  if (m == 0) return c * mix(vec3(1.0), 2.0 * d.rgb, uOver.y);
  if (m == 1) return c + l * uOver.y;
  if (m == 2) return mix(c, l, d.a * uOver.y);
  if (m == 3) return mix(c, l, uOver.y);
  if (m == 7) return c * mix(1.0, 2.0 * mix(d.r, d.a, open), uOver.y);
  if (m == 8) return c * mix(vec3(1.0), l, uOver.y);
  if (m == 11) return c * dot(d.rgb, vec3(0.6666667));
  return c;
}
/** The surface's direction with its relief, and in w how open that spot is to light. */
vec4 relief(vec3 N, vec4 b) {
  vec3 p1 = dFdx(vP), p2 = dFdy(vP); vec2 t1 = dFdx(vUv), t2 = dFdy(vUv); float w = t1.x * t2.y - t2.x * t1.y; if (abs(w) < 1e-12) return vec4(N, 1.0);
  vec3 T = (p1 * t2.y - p2 * t1.y) * sign(w), B = (p2 * t1.x - p1 * t2.x) * sign(w); T = normalize(T - N * dot(N, T)); B = normalize(B - N * dot(N, B)); vec3 q; float open = 1.0;
  if (uBump.x > 2.5) { q.xy = b.xy * 2.0 - 1.0; q.z = sqrt(max(0.0, 1.0 - dot(q.xy, q.xy))); }
  else if (uBump.x > 1.5) { if (uDetail > 10.5 && uDetail < 11.5) b.xyz *= 2.0 * texture2D(map3, fineAt()).rgb; q = vec3(0.8164966, 0.0, 0.5773503) * b.x + vec3(-0.4082483, 0.7071068, 0.5773503) * b.y + vec3(-0.4082483, -0.7071068, 0.5773503) * b.z; open = (b.x + b.y + b.z) * uBump.y; }
  else q = b.xyz * 2.0 - 1.0;
  q = normalize(q + vec3(0.0, 0.0, 1e-4)); return vec4(normalize(T * q.x + B * q.y + N * max(q.z, 0.05)), open);
}
vec4 tex(sampler2D m, vec3 w) { return uSeam > 0.0 ? texture2D(m, vP.yz * uSeam) * w.x + texture2D(m, vP.zx * uSeam) * w.y + texture2D(m, vP.xy * uSeam) * w.z : texture2D(m, vUv); }
void main() {
  isModel = vKin;
  if (uRoom > 0.5 && (any(lessThan(vP, uLo)) || any(greaterThan(vP, uHi)))) discard;
  // Flat views draw models see-through, so brush lines behind them stay readable.
  if (uGhost > 0.5 && uGhost < 1.5 && uSel < 0.5 && mod(floor(gl_FragCoord.x) + 2.0 * floor(gl_FragCoord.y), 4.0) > 0.5) discard;
  // Ground is something to stand on up to about 45 degrees. Anything steeper makes players slide.
  if (uShade > 2.5) { vec3 q = normalize(vN); float l = 0.62 + 0.24 * q.z + 0.14 * abs(q.x); vec3 k = q.z >= 0.7 ? vec3(0.36, 0.69, 0.42) : q.z > 0.02 ? vec3(0.925, 0.54, 0.18) : vec3(0.55, 0.57, 0.6); gl_FragColor = vec4(mix((isModel > 0.5 ? vec3(0.45) : k) * l, vec3(1.0, 0.42, 0.24), uSel > 0.5 ? 0.35 : 0.0), 1.0); return; }
  if (uShade > 1.5) { gl_FragColor = vec4(uSel > 0.5 ? vec3(1.0, 0.42, 0.24) : mix(vec3(0.19, 0.22, 0.25), vec3(0.34, 0.52, 0.56), clamp(260.0 / distance(cameraPosition, vP), 0.0, 1.0)), 1.0); return; }
  vec3 n = normalize(vN), a = n * n;
  vec4 t = tex(map, a), base = t;
  // Signs that darken and brighten the wall: middle grey leaves it alone, and fog only fades the sign.
  if (uGlow > 5.5 && uGlow < 6.5) { vec3 m = uHdr > 0.5 ? 0.5 * pow(2.0 * t.rgb, vec3(2.2)) : t.rgb; gl_FragColor = vec4(mix(m, vec3(0.5), uFogAt.w > 0.5 ? pow(fogged(vP), 0.4) : 0.0), 1.0); return; }
  // What glows: the texture's alpha, a mask picture, or a reflection mask's alpha, which can go past full.
  vec3 glow = (uGlow < 0.5 ? vec3(0.0) : uGlow < 1.5 ? vec3(t.a) : uGlow < 2.5 ? texture2D(map2, vUv).rgb : uGlow > 4.5 && uGlow < 5.5 ? vec3(texture2D(map2, vUv).a * 8.0) : vec3(0.0)) * uGlowTint.a;
  // Signs and indicator lights: a white shape times its color picture.
  if (uGlow > 2.5 && uGlow < 3.5) t.rgb *= texture2D(map2, vUv).rgb * 1.04;
  // Screens and lasers: one picture times another that slides over it.
  if (uGlow > 6.5) t.rgb *= texture2D(map2, vUv * uGlowTint.z + uGlowTint.xy).rgb;
  if (uGlow > 3.5 && uGlow < 4.5) t.rgb = vec3(0.17 + 1.1 * max(t.r, max(t.g, t.b)));
  float seam = vB;
  if (uBlend > 0.5) {
    // A picture can shape the seam between the two, so dirt fills cracks first.
    if (uMix.x > 0.5) { vec2 m = texture2D(uMixTex, vUv).rg; float lo = clamp(m.g - m.r, 0.0, 1.0); seam = smoothstep(lo, max(clamp(m.g + m.r, 0.0, 1.0), lo + 0.0001), vB); }
    vec4 o = tex(map2, a); t = vec4(pow(mix(pow(t.rgb, vec3(2.2)), pow(o.rgb, vec3(2.2)), seam), vec3(1.0 / 2.2)), mix(t.a, o.a, seam)); base = t;
  }
  if (uOpaque > 0.5) t.a = 1.0;
  if (t.a < uCut) discard;
  if (vT.g > 3.5) t.rgb = vec3(vT.r, vT.g - 4.0, vT.b);
  // The game mixes the color in by the texture's alpha, in linear light.
  else if (uTintBy > 0.5) t.rgb *= uTintBy > 1.5 ? vec3(1.0) : pow(mix(vec3(1.0), pow(vT.rgb, vec3(2.2)), base.a), vec3(1.0 / 2.2));
  else t.rgb *= vT.rgb;
  // See-through entities drop a pattern of pixels, so nothing has to be sorted.
  if (vT.a < 0.995 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) > vT.a) discard;
  float s = a.x * 0.76 + a.y * 0.88 + a.z * (n.z > 0.0 ? 1.0 : 0.6);
  // Light models show the light's own color, not the light that falls on them.
  bool lamp = vT.g > 3.5; vec3 c = lamp ? t.rgb * mix(s, 1.0, 0.4) : t.rgb * uColor.rgb * mix(s, 1.0, max(uFlat, uShade));
  vec3 part = clamp(glow, 0.0, 1.0), shine = pow(t.rgb, vec3(2.2)) * uColor.rgb * uGlowTint.rgb * max(vec3(1.0), glow), extra = uOver.y > 0.0 && uDetail < 0.5 ? pow(texture2D(map3, fineAt()).rgb, vec3(2.2)) * uFineTint.rgb * uOver.y : vec3(0.0);
  if (uGlowRim.x != 0.0 || uGlowRim.w != 1.0) { part *= clamp(pow(abs(dot(n, normalize(cameraPosition - vP))), uGlowRim.z) * uGlowRim.x + uGlowRim.y, 0.0, 1.0); shine *= uGlowRim.w; }
  if (uLit > 0.5 && uFlat < 0.1 && !lamp) {
    vec3 N = dot(n, cameraPosition - vP) < 0.0 ? -n : n, albedo = pow(t.rgb, vec3(2.2)) * uColor.rgb, spec = vec3(0.0); float open = 1.0; vec4 bt = vec4(0.5, 0.5, 1.0, 1.0); vec3 F = N;
    if (uBump.x > 0.5) { bt = uBumpOwn > 0.5 ? texture2D(uBumpTex, (uBumpTm * vec3(vRaw, 1.0)).xy) : tex(uBumpTex, a); if (uMix.y > 0.5) bt = mix(bt, tex(uEnvMask, a), seam); vec4 r = relief(N, bt); N = r.xyz; open = r.w; }
    vec3 I = normalize(vP - cameraPosition), R = reflect(I, N); float turned = 1.0 - max(0.0, -dot(I, N)), ring = turned * turned, rise = ring > 0.5 ? mix(uRanges.y, uRanges.z, ring * 2.0 - 1.0) : mix(uRanges.x, uRanges.y, ring * 2.0);
    leaning = rise; wrapped = uWrap; if (uPhong.x > 0.0) { shiny = 1.0; mirrorOf = R; tight = vec2(uPhong.y > 0.0 ? uPhong.y : 1.0 + 149.0 * texture2D(uMixTex, vUv).r, uEdge.x); }
    if (uDetail > 0.5) albedo = fine(albedo, base.a);
    vec3 light = lightAt(vP, N) * open;
    if (uEnvHow.x > 0.5) {
      vec3 m = uEnvHow.x < 1.5 ? vec3(1.0) : uEnvHow.x < 2.5 ? vec3(bt.a) : uEnvHow.x < 3.5 ? vec3(1.0 - base.a) : uEnvHow.x < 4.5 ? texture2D(uEnvMask, vUv).rgb : vec3(base.a);
      if (uHdrEnv > 1.5) spec = uCubeHow.x > 0.5 ? roomSeen(vP, F, R, vKin) : vec3(0.0); else spec = textureCube(uEnv, R).rgb; if (uHdrEnv < 0.5) spec = pow(spec, vec3(2.2)); else if (uHdrEnv < 1.5) spec *= 0.71; spec *= m * uEnvTint.rgb; spec = mix(spec, spec * spec, uEnvTint.w); spec = mix(vec3(dot(spec, vec3(0.299, 0.587, 0.114))), spec, uEnvHow.y);
      spec *= mix(vec3(1.0), clamp(light, 0.0, 1.0), uEnvHow.z) * mix(pow(1.0 - max(0.0, -dot(I, F)), 5.0), 1.0, uEnvHow.w) * mix(1.0, rise, uPhong.w);
    }
    if (shiny > 0.5) {
      float where = uPhong.z < 1.5 ? 1.0 : uPhong.z < 2.5 ? bt.a : uPhong.z < 3.5 ? base.a : dot(base.rgb, vec3(0.299, 0.587, 0.114)); if (uShine.w > 0.5) where = 1.0 - where;
      vec3 top = hot * uPhong.x * (uSheen > 0.5 ? 1.0 : rise) * where * (uShine.x < 0.0 ? mix(vec3(1.0), pow(base.rgb, vec3(2.2)), uPhong.y > 0.0 ? 1.0 : texture2D(uMixTex, vUv).g) : uShine.rgb);
      if (uEdge.y > 0.0) { float k = ring * ring; top = max(top, rimmed * k) + (uGridOn > 0.5 ? bounced(vP, -I) : vec3(0.0)) * uEdge.y * clamp(k * N.z, 0.0, 1.0); }
      spec += top;
    }
    // The game look keeps real light values, and a later step picks the exposure.
    if (uHdr > 0.5) c = mix(albedo * light + spec, shine, part) + extra; else {
    c = albedo * (light * 3.0 + 0.055 + 0.055 * s) + spec * 3.0;
    c = c * (1.0 + c * 0.12) / (1.0 + c * 0.55);
    c = pow(mix(c, shine * 1.4, part) + extra, vec3(1.0 / 2.2)); }
  } else if (!lamp) { c = mix(pow(max(c, 0.0), vec3(2.2)), shine, part) + extra; if (uHdr < 0.5) c = pow(c, vec3(1.0 / 2.2)); }
  else if (uHdr > 0.5) c = pow(max(c, 0.0), vec3(2.2));
  if (uHdr > 0.5) {
    if (uFogAt.w > 0.5) c = mix(c, uFogCol * (1.0 - uAdd), fogged(vP));
    if (uGhost > 1.5) c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, 0.45) * 0.27 + vec3(0.001);
    c = mix(c, vec3(1.0, 0.147, 0.047) * (0.12 + 0.88 * min(1.0, dot(c, vec3(0.3, 0.5, 0.2)))), uSel * 0.45);
    gl_FragColor = vec4(c, t.a * uColor.a); return;
  }
  if (uFogAt.w > 0.5 && uShade < 0.5) { float f = fogged(vP); c = pow(mix(pow(max(c, 0.0), vec3(2.2)), uFogCol * (1.0 - uAdd), f), vec3(1.0 / 2.2)); }
  // The map around an instance stays in the background.
  if (uGhost > 1.5) c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, 0.45) * 0.55 + vec3(0.03, 0.035, 0.045);
  c = mix(c, vec3(1.0, 0.42, 0.24) * (0.35 + 0.65 * dot(c, vec3(0.3, 0.5, 0.2)) + 0.2), uSel * 0.42);
  gl_FragColor = vec4(c, t.a * uColor.a);
}`;

function checker(a: number[], b: number[]): THREE.DataTexture {
  const d = new Uint8Array(8 * 8 * 4);
  for (let i = 0; i < 64; i++) { const c = ((i % 8 >> 2) + (i >> 5)) % 2 ? a : b; d.set([...c, 255], i * 4); }
  const t = new THREE.DataTexture(d, 8, 8);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}
const LOADING = checker([96, 98, 104], [88, 90, 96]), MISSING = checker([255, 0, 220], [20, 20, 20]);

/** Fog for the view being drawn: start, end, strongest, on. Shared by every material. */
export const FOG = { uFogAt: { value: new THREE.Vector4() }, uFogCol: { value: new THREE.Vector3() } };
/** While the 3D skybox is drawn, only what is inside its room shows. */
export const SKYBOX = { uRoom: { value: 0 }, uLo: { value: new THREE.Vector3() }, uHi: { value: new THREE.Vector3() } };
/** 1 while a flat view is being drawn. Shared by every material. */
export const GHOST = { value: 0 };
/** Which way the map's wind blows and how hard, and the time. Shared by every material. */
export const WIND = { value: new THREE.Vector3() };
/** 1 draws textures without shading, 2 draws plain lines. Shared by every material. */
export const SHADE = { value: 0 };
/** What every surface and model is drawn with. */
export const surface = (sel: number) => new OneShader(VERT, FRAG, { uniforms: {
      map: { value: LOADING }, map2: { value: LOADING }, map3: { value: LOADING }, uBumpTex: { value: LOADING }, uBump: { value: new THREE.Vector2() }, uDetail: { value: 0 }, uEnv: { value: null }, uMixTex: { value: LOADING }, uMix: { value: new THREE.Vector2() }, uPhong: { value: new THREE.Vector4() }, uRanges: { value: new THREE.Vector3(0, 0.5, 1) }, uEdge: { value: new THREE.Vector2(4, 0) }, uWrap: { value: 0 }, ...CUBES, uEnvMask: { value: LOADING }, uEnvTint: { value: new THREE.Vector4() }, uEnvHow: { value: new THREE.Vector4() }, uHdrEnv: { value: 0 }, uTintBy: { value: 0 }, uOver: { value: new THREE.Vector2(1, 0) }, uGlowTint: { value: new THREE.Vector4(1, 1, 1, 1) }, uInv: { value: new THREE.Vector2(1 / 64, 1 / 64) }, uColor: { value: new THREE.Vector4(1, 1, 1, 1) },
      uCut: { value: 0 }, uBlend: { value: 0 }, uSel: { value: sel }, uFlat: { value: 0 }, uOpaque: { value: 1 }, uGhost: GHOST, uShade: SHADE, uHdr: HDR, uTm: { value: new THREE.Matrix3() }, uSeam: { value: 0 }, uGlow: { value: 0 }, uAdd: { value: 0 }, uSway: { value: new THREE.Vector4() }, uWind: WIND, uBumpTm: { value: new THREE.Matrix3() }, uBumpOwn: { value: 0 }, uFineTm: { value: new THREE.Matrix3() }, uFineTint: { value: new THREE.Vector4(1, 1, 1, 0) }, uGlowRim: { value: new THREE.Vector4(0, 1, 1, 1) }, uSheen: { value: 0 }, uShine: { value: new THREE.Vector4(1, 1, 1, 0) }, uRampOn: { value: 0 }, uRamp: { value: Array.from({ length: 16 }, () => new THREE.Vector3(1, 1, 1)) }, ...LIGHT, ...FOG, ...SKYBOX } });
/** Places a material's fine pattern. */
function laid(u: Record<string, THREE.IUniform>, d: { scale: number } & Grain) { const a = d.at ?? [1, 0, 0, 0, 1, 0], x = d.scale, y = d.tall ?? x; u.uFineTm.value.set(a[0] * x, a[1] * x, a[2] * x, a[3] * y, a[4] * y, a[5] * y, 0, 0, 1); u.uFineTint.value.set(...(d.tint ?? [1, 1, 1] as const), d.at ? 1 : 0); }
/** A surface with some of its shader changed. */
export const surfaceWith = (vert: string | null, change: (frag: string) => string) => new OneShader(vert ?? VERT, change(FRAG), { uniforms: surface(0).uniforms });
/** The same surface with the game's water in it. Only used by water, so other maps never build it. */
const WATER_FRAG = FRAG.replace('void main() {', () => WATER_GLSL + 'void main() {').replace('  vec3 n = normalize(vN), a = n * n;', (s) => '  if (water()) return;\n' + s);
const LAYER_FRAG = FRAG.replace('void main() {', () => LAYER_GLSL + 'void main() {').replace('  vec3 n = normalize(vN), a = n * n;', (s) => '  if (field()) return;\n' + s);
const FIELD_FRAG = FRAG.replace('void main() {', () => FIELD_GLSL + 'void main() {').replace('  vec3 n = normalize(vN), a = n * n;', (s) => '  if (field()) return;\n' + s);
const GLASS_FRAG = FRAG.replace('void main() {', () => GLASS_GLSL + 'void main() {').replace('  vec3 n = normalize(vN), a = n * n;', (s) => '  if (glass()) return;\n' + s);
export interface Mat { name: string; vmt: Vmt | null; state: 'loading' | 'ok' | 'missing'; width: number; height: number; normal: THREE.ShaderMaterial; selected: THREE.ShaderMaterial; model: THREE.ShaderMaterial; modelSel: THREE.ShaderMaterial; /** How much light it gives back, per colour. */ reflect: [number, number, number]; /** For overlays: drawn over the surface below. */ decal: THREE.ShaderMaterial; ready: Promise<void> }
export interface ModelRes { path: string; mdl: Mdl; /** How a copy of it can be sized: in any direction, only evenly, or not at all. */ grows: 'any' | 'even' | null; made: MadeFor; geos: { geo: THREE.BufferGeometry; material: number }[]; matNames: (skin: number) => string[]; /** The animation it is shown in. `rest` is the frame it stands still in. */ clip?: Clip & { rest: number }; shown?: number; /** It is moving now. */ running?: boolean; /** Where things can be attached, with the pose it is shown in and the one it starts in, which is when the game attaches things. */ spots: Spot[]; pose: M34[] | null; still: M34[] | null; /** False once it went out of view. */ drawn?: boolean }

const ROOT = 'materials/';
/** A text file with named sounds in it. */
export const isCues = (p: string) => /^(scripts\/(.+\/)?[^/]*sounds?[^/]*|maps\/[^/]*_level_sounds)\.txt$/i.test(p) && !/manifest|soundscape|surface/i.test(p);
/** A text file with soundscapes in it: the background sounds of places. */
export const isScapes = (p: string) => /^scripts\/(.+\/)?[^/]*soundscape[^/]*\.txt$/i.test(p) && !/manifest/i.test(p);
export class Library {
  game: Game | null = null; /** HammerAddons is installed for the game. */ addons = false; fgd: Fgd | null = null; /** Textures that give off light, from the game's lights.rad. */ glows = new Map<string, [number, number, number]>();
  materials: string[] = []; models: string[] = []; particles: string[] = []; sounds: string[] = []; scripts: string[] = []; scenes: string[] = [];
  private matSet = new Set<string>(); private modelSet = new Set<string>();
  private mats = new Map<string, Mat>(); private textures = new Map<string, Promise<{ tex: THREE.Texture; format: number; w: number; h: number; alpha: boolean; reflect: [number, number, number] } | null>>();
  private modelRes = new Map<string, ModelRes | null | Promise<ModelRes | null>>();
  private instRes = new Map<string, MapData | null | Promise<MapData | null>>();
  private thumbs = new Map<string, Promise<string | null>>();
  /** Called when something finished loading: materials only need a redraw, the rest a rebuild. */
  readonly audio = new Sounds(() => this.onSound()); onSound: () => void = () => {};
  onReady: (kind: 'material' | 'model' | 'instance', name: string) => void = () => {};

  open(o: OpenedGame) {
    this.game = o.game; this.addons = !!o.addons; this.materials = o.materials; this.models = o.models; this.particles = o.particles; this.sounds = o.sounds; this.scripts = o.scripts; this.scenes = o.scenes; this.cueFiles = o.soundScripts; this.scapeFiles = o.scapeScripts ?? []; this.audio.open(o.soundScripts); this.audio.openScapes(this.scapeFiles);
    this.matSet = new Set(o.materials); this.modelSet = new Set(o.models); this.base = null; if (this.own.length) this.setProject(this.own, []);
    this.glows = new Map([...readRad(o.rad).lights].map(([k, v]) => [k, v.hdr]));
    this.fgd = parseFGD(o.fgd, (n) => o.includes[n.toLowerCase()] ?? null);
    // Mallet sizes these itself when it compiles, whatever the game can do.
    for (const c of this.fgd?.classes.values() ?? []) if (SIZED.test(c.name) && c.props.some((p) => /^model$/i.test(p.name))) {
      const i = c.props.findIndex((p) => SCALE.test(p.name)), size = { name: i < 0 ? 'modelscale' : c.props[i].name, type: 'string', label: 'Model Scale', def: '1', help: 'How many times bigger the prop is. Three numbers stretch it along its own X, Y and Z. Mallet makes a copy of the model in this size when it compiles the map, and the collision matches.' };
      c.props = i < 0 ? c.props.flatMap((p) => (/^model$/i.test(p.name) ? [p, size] : [p])) : c.props.map((p, j) => (j === i ? size : p));
    }
    for (const m of this.mats.values()) for (const x of [m.normal, m.selected, m.model, m.modelSel]) x.dispose();
    for (const t of this.textures.values()) void t.then((x) => x?.tex.dispose());
    this.mats.clear(); this.textures.clear(); this.cubes.clear(); this.modelRes.clear(); this.animFiles.clear(); this.playing.clear(); this.instRes.clear(); this.filled = new WeakMap(); this.thumbs.clear();
    for (const x of this.moving.values()) for (const t of x.frames) t.dispose();
    this.moving.clear(); this.wet = false;
  }
  /** Files of the game that changed while Mallet runs. Textures that did not change stay loaded. */
  changed(l: { path: string; there: boolean }[]) {
    const own = this.own, to = this.base ?? this, fix = (list: string[], dir: string, ext: RegExp, cut: boolean) => { const on = l.filter((f) => f.path.startsWith(dir) && ext.test(f.path)); if (!on.length) return list; const s = new Set(list); let n = false; for (const f of on) { const k = f.path.slice(dir.length).replace(cut ? ext : /$^/, ''); if (s.has(k) !== f.there) n = true; if (f.there) s.add(k); else s.delete(k); } return n ? [...s].sort() : list; };
    to.materials = fix(to.materials, 'materials/', /\.vmt$/, true); to.models = fix(to.models, 'models/', /\.mdl$/, true); to.sounds = fix(to.sounds, 'sound/', /\.(wav|mp3)$/, false); to.particles = fix(to.particles, 'particles/', /\.pcf$/, true); for (const f of l) if (isCues(f.path) && f.there && !this.cueFiles.includes(f.path)) this.cueFiles = [f.path, ...this.cueFiles]; else if (isScapes(f.path) && f.there && !this.scapeFiles.includes(f.path)) this.scapeFiles = [f.path, ...this.scapeFiles];
    const names = l.map((f) => f.path); this.setProject(own, names);
    // Any material may use a picture that changed.
    if (names.some((f) => f.endsWith('.vtf'))) { this.mats.clear(); this.moving.clear(); this.thumbs.clear(); }
  }
  private own: string[] = []; private base: { materials: string[]; models: string[]; sounds: string[]; particles: string[] } | null = null; private cueFiles: string[] = []; private scapeFiles: string[] = [];
  /** Adds the open project's files to the game's. `changed` ones are read again. */
  setProject(files: string[], changed: string[]) {
    this.own = files; this.base ??= { materials: this.materials, models: this.models, sounds: this.sounds, particles: this.particles };
    const pick = (dir: string, ext: RegExp, cut: boolean) => files.filter((f) => f.startsWith(dir) && ext.test(f)).map((f) => f.slice(dir.length).replace(cut ? ext : /$^/, '')), all = (a: string[], b: string[]) => (b.length ? [...new Set([...a, ...b])].sort() : a);
    this.materials = all(this.base.materials, this.ownMaterials = pick('materials/', /\.vmt$/, true)); this.models = all(this.base.models, pick('models/', /\.mdl$/, true)); this.sounds = all(this.base.sounds, pick('sound/', /\.(wav|mp3)$/, false)); this.particles = all(this.base.particles, pick('particles/', /\.pcf$/, true));
    // The project's own sound names come first, as they do in the game once the map is packed.
    const cues = [...new Set([...files.filter(isCues), ...this.cueFiles])]; if (cues.join() !== this.audio.files.join() || changed.some(isCues)) this.audio.open(cues);
    const scapes = [...new Set([...files.filter(isScapes), ...this.scapeFiles])]; if (scapes.join() !== this.audio.scapeFiles.join() || changed.some(isScapes)) this.audio.openScapes(scapes);
    this.matSet = new Set(this.materials); this.modelSet = new Set(this.models);
    for (const f of changed) {
      if (f.endsWith('.vtf')) { const k = f.slice(10, -4); for (const t of [...this.textures.keys()]) if (t.startsWith(k + '|')) this.textures.delete(t); if (this.pictures.delete(k)) this.shown++; }
      if (f.startsWith('models/')) { const k = modelKey(f.replace(/\.[^/]*$/, '')); for (const x of [...this.modelRes.keys()]) if (x === k || x.startsWith(k + '|')) this.modelRes.delete(x); this.animFiles.clear(); }
    }
    // A picture can be used by any material, so all the project's materials are read again.
    if (changed.some((f) => f.startsWith('materials/'))) { const gone = new Set([...this.ownMaterials, ...changed.filter((f) => f.endsWith('.vmt')).map((f) => f.slice(10, -4))]); for (const k of gone) { this.mats.delete(k); for (const t of [...this.thumbs.keys()]) if (t.startsWith(k + '|')) this.thumbs.delete(t); this.moving.delete(k); } }
  }
  /** Materials that belong to the open project. */
  ownMaterials: string[] = [];
  cls(name: string): EntClass | undefined { return this.fgd?.classes.get(name.toLowerCase()); }
  /** True once something has used this material. */
  has(n: string) { return this.mats.has(texPath(n)); }
  /** Draws surfaces with editor-only textures, or leaves them out. Selected ones always show. */
  showTools(on: boolean) { for (const [n, m] of this.mats) if (isTool(n)) m.normal.visible = on; }
  /** Textures, models and instances read since the last quiet moment, and how many of them are in. */
  readonly work = { done: 0, all: 0 };
  /** True while files are still being read. */
  get waiting() { return this.work.done < this.work.all; }
  private track(p: Promise<unknown>) { const w = this.work; if (w.done === w.all) w.done = w.all = 0; w.all++; const end = () => { w.done++; }; void p.then(end, end); }
  hasMaterial(n: string) { return !this.game || this.matSet.has(texPath(n)); }
  hasModel(n: string) { return !this.game || this.modelSet.has(modelKey(n)); }

  private kinds: { of: string[]; got: Promise<Record<string, MatType>> } | null = null;
  /** What every material is made of. Read once, and again when the project's files change. */
  matTypes() { if (this.kinds?.of !== this.materials) this.kinds = { of: this.materials, got: window.api.matTypes(this.materials).catch(() => ({})) }; return this.kinds.got; }
  private async vmtText(p: string) { const b = await window.api.read(ROOT + p.replace(/^materials\//, '').replace(/\.vmt$/, '') + '.vmt'); return b ? new TextDecoder('latin1').decode(b) : null; }
  private texture(path: string, max = 1024) {
    const k = path + '|' + max;
    let t = this.textures.get(k);
    if (!t) this.textures.set(k, t = this.loadTexture(path, max).catch((e) => { console.warn('Texture failed', path, e); return null; }));
    return t;
  }
  private pictures = new Map<string, Float32Array | undefined>(); /** Goes up when a projected picture is ready. */ shown = 0;
  /** What an env_projectedtexture shows, in linear light. Nothing while it loads, and plain white if the game has no such file. */
  picture(path: string): Float32Array | undefined {
    if (!this.pictures.has(path)) { this.pictures.set(path, undefined); void this.loadPicture(path).catch(() => null).then((p) => { this.pictures.set(path, p ?? new Float32Array(CAST * CAST * 4).fill(1)); this.shown++; this.onReady('material', path); }); }
    return this.pictures.get(path);
  }
  private async loadPicture(path: string): Promise<Float32Array | null> {
    const b = await window.api.read(ROOT + path + '.vtf'); if (!b) return null;
    const v = await readVTF(b, CAST, (d, m) => window.api.inflate(d.slice(), m)), m = v.mips[0], px = isBlock(v.format) ? unblock(m, v.format) : toRGBA(m, v.format), out = new Float32Array(CAST * CAST * 4);
    const at = (i: number, n: number): [number, number, number] => { const p = Math.max(0, Math.min(n - 1, (i + 0.5) * n / CAST - 0.5)), a = Math.floor(p); return [a, Math.min(n - 1, a + 1), p - a]; }, lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
    for (let y = 0; y < CAST; y++) { const [y0, y1, fy] = at(y, m.height); for (let x = 0; x < CAST; x++) { const [x0, x1, fx] = at(x, m.width), k = (y * CAST + x) * 4; for (let c = 0; c < 3; c++) { const g = (X: number, Y: number) => lin[px[(Y * m.width + X) * 4 + c]]; out[k + c] = (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy; } out[k + 3] = 1; } }
    return out;
  }
  private async loadTexture(path: string, max: number, frame = 0, file?: Uint8Array) {
    const { path: name, rect } = cutOf(path), b = file ?? await window.api.read(ROOT + name + '.vtf');
    if (!b) return null;
    const v = await readVTF(b, rect ? 4096 : max, (d, m) => window.api.inflate(d.slice(), m), frame);
    let tex: THREE.Texture;
    const m0 = v.mips[0], as = drawnAs(v.flags); if (as.flat) v.mips.length = 1;
    if (rect) {
      const c = cutOut(isBlock(v.format) ? unblock(m0, v.format) : toRGBA(m0, v.format), m0.width, m0.height, [v.width, v.height], rect); tex = new THREE.DataTexture(c.data as Uint8Array<ArrayBuffer>, c.width, c.height); tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; v.width = rect[2]; v.height = rect[3];
    } else if (isBlock(v.format)) {
      const f = ({ [FMT.DXT1]: 33777, [FMT.DXT1A]: 33777, [FMT.DXT3]: 33778, [FMT.DXT5]: 33779, [FMT.ATI2N]: 36285, [FMT.ATI1N]: 36283, [FMT.BC7]: 36492, [FMT.BC6H]: 36494 } as Record<number, number>)[v.format];
      if (m0.width % 4 || m0.height % 4) return null;
      const c = new THREE.CompressedTexture(v.mips as unknown as THREE.CompressedTextureMipmap[], m0.width, m0.height, f as THREE.CompressedPixelFormat);
      c.minFilter = v.mips.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      tex = c;
    } else {
      tex = new THREE.DataTexture(toRGBA(m0, v.format), m0.width, m0.height);
      tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
    }
    if (as.flat) { tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; }
    if (as.point) tex.minFilter = tex.minFilter === THREE.LinearFilter ? THREE.NearestFilter : THREE.NearestMipmapNearestFilter;
    tex.magFilter = as.point ? THREE.NearestFilter : THREE.LinearFilter; tex.wrapS = as.clampS ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping; tex.wrapT = as.clampT ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping; tex.anisotropy = as.point ? 1 : 8; tex.needsUpdate = true;
    return { tex, format: v.format, w: v.width, h: v.height, alpha: (v.flags & 0x3000) !== 0, reflect: v.reflect };
  }

  private cubes = new Map<string, Promise<{ tex: THREE.CubeTexture; hdr: boolean } | null>>();
  /** The six pictures of a reflection. */
  private cube(path: string) {
    let p = this.cubes.get(path);
    if (!p) this.cubes.set(path, p = (async () => {
      const b = await window.api.read(ROOT + path + '.vtf') ?? await window.api.read(ROOT + path + '.hdr.vtf'); if (!b || !(new DataView(b.buffer, b.byteOffset).getUint32(20, true) & 0x4000)) return null;
      const l = await Promise.all([0, 1, 2, 3, 4, 5].map((f) => readVTF(b, 256, (d, m) => window.api.inflate(d.slice(), m), 0, f))), hdr = l[0].format === FMT.RGBA16F, sides = l.map((v) => { const m = v.mips[0]; return hdr ? new THREE.DataTexture(new Uint16Array(m.data.slice().buffer), m.width, m.height, THREE.RGBAFormat, THREE.HalfFloatType) : new THREE.DataTexture(toRGBA(m, v.format), m.width, m.height); });
      if (l[0].width !== l[0].height) return null; const t = new THREE.CubeTexture(sides as unknown as HTMLImageElement[]); t.format = THREE.RGBAFormat; t.type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.flipY = false; t.needsUpdate = true; return { tex: t, hdr };
    })().catch((e) => { console.warn('Reflection failed', path, e); return null; }));
    return p;
  }

  /** The model an entity shows, as the game picks it: its own, the one its class starts with, or one chosen by number. */
  modelOf(e: { keys: [string, string][] }): string | undefined { return this.wear(e).path; }
  /** The same with its skin, and a name for `model` that also says which animation it stands in. */
  wear(e: { keys: [string, string][] }): { path?: string; skin: number; name?: string } {
    const own = this.plainModel(e), w = wearOf(e, own); if (w.path && w.path !== own && !this.modelSet.has(modelKey(w.path))) return { path: own, skin: w.skin, name: own };
    return { path: w.path, skin: w.skin, name: w.path && w.anim ? `${w.path}|${w.anim}${w.hold ? '|h' : ''}` : w.path };
  }
  private plainModel(e: { keys: [string, string][] }): string | undefined {
    const c = this.cls(keyOf(e, 'classname') ?? ''), own = keyOf(e, 'model'); if (own && /\.mdl$/i.test(own)) return own;
    if (/^npc_portal_turret_floor$/i.test(c?.name ?? '')) { const kind = ['', '_boxed', '_backwards', '_skeleton'][[0, 0, 1, 2, 3][Number(keyOf(e, 'modelindex')) || 0]] ?? ''; return `models/npcs/turret/turret${kind}.mdl`; }
    if (c?.model) return c.model; const def = c?.modelFromKey && !own ? c.props.find((p) => p.name.toLowerCase() === 'model')?.def : undefined; return def && /\.mdl$/i.test(def) ? def : undefined;
  }

  /** A material read from text that may not be saved yet. The map goes on using the saved one. */
  trial(name: string, text: string): Mat { const k = '~' + texPath(name), was = this.mats.get(k); this.mats.delete(k); this.moving.delete(k); if (was) void was.ready.then(() => { for (const x of [was.normal, was.selected, was.model, was.modelSel, was.decal]) x.dispose(); }); return this.material(k, text); }
  dropTrial(name: string) { const k = '~' + texPath(name); this.mats.delete(k); this.moving.delete(k); }
  /** True when a material changes by itself. */
  lives(m: Mat) { return this.moving.has(m.name) || !!m.vmt && (!!m.vmt.water || !!m.vmt.field || !!m.vmt.layers); }
  material(name: string, text?: string): Mat {
    const k = text === undefined ? texPath(name) : name;
    const hit = this.mats.get(k);
    if (hit) return hit;
    const all0 = [surface(0), surface(1), surface(0), surface(1), surface(0)]; for (const x of all0) (x.defaultAttributeValues as Record<string, number[]>).tint = [0, 0, 0, 1];
    const m: Mat = { name: k, vmt: null, state: 'loading', width: 512, height: 512, normal: all0[0], selected: all0[1], model: all0[2], modelSel: all0[3], decal: all0[4], reflect: [0.3, 0.3, 0.3], ready: Promise.resolve() };
    this.mats.set(k, m);
    const all = [m.normal, m.selected, m.model, m.modelSel, m.decal], over = (x: THREE.ShaderMaterial) => { x.transparent = true; x.depthWrite = false; x.polygonOffset = true; x.polygonOffsetFactor = -2; x.polygonOffsetUnits = -16; }; over(m.decal);
    const set = (f: (u: Record<string, THREE.IUniform>, mat: THREE.ShaderMaterial, model: boolean) => void) => all.forEach((x) => f(x.uniforms, x, x === m.model || x === m.modelSel || x === m.decal));
    m.ready = (async () => {
      const src = text ?? (this.matSet.has(k) ? await this.vmtText(k) : null);
      const v = src ? await readVMT(src, (p) => this.vmtText(p)).catch(() => null) : null;
      const t = v?.base ? await this.texture(v.base) : null, t2 = v?.base2 ? await this.texture(v.base2) : null, tg = v?.tint ? await this.texture(v.tint) : v?.glowEnv && !v.base2 ? await this.texture(v.glowEnv) : v?.glow && v.glowMask && !v.base2 ? await this.texture(v.glowMask) : v?.second ? await this.texture(v.second.tex) : null, t3 = v?.over ?? v?.detail ? await this.texture((v!.over ?? v!.detail)!.tex) : null, tb = v?.bump ? await this.texture(v.bump.tex) : null, te = v?.env ? await this.cube(v.env.tex) : null, tm = te && v?.env?.mask === 'own' ? await this.texture(v.env.own!) : null;
      const tr = v?.room?.mask === 'own' ? await this.texture(v.room.own!) : null, tx = v?.seam && t2 ? await this.texture(v.seam) : v?.phong?.tex ? await this.texture(v.phong.tex) : null, t2b = t2 && tb && v?.bump2 ? await this.texture(v.bump2) : null;
      const wet = v?.water, pic = (p?: string) => (p ? this.texture(p) : null), [wn, wf, wo, ws, wz] = await Promise.all([pic(wet?.normal), pic(wet?.flow?.tex), pic(wet?.flow?.noise), pic(wet?.scum?.tex), pic(wet?.size)]);
      const bend = v?.tint && tg && t ? undefined : v?.bend, [bn, bt] = await Promise.all([pic(bend?.normal), pic(bend?.tex)]);
      const fl = v?.field, [ff, fb, fo] = await Promise.all([pic(fl?.flow), pic(fl?.bounds), pic(fl?.noise)]); if (fb) fb.tex.wrapS = fb.tex.wrapT = THREE.ClampToEdgeWrapping;
      const ly = v?.layers, [l1, l2] = await Promise.all([pic(ly?.drift), pic(ly?.flicker)]);
      const sheen = v?.phong?.warp ? await this.texture(v.phong.warp) : null;
      const ramp = v?.ramp ? await this.strip(v.ramp).catch(() => null) : null;
      if (this.mats.get(k) !== m) return;
      m.vmt = v;
      if (!v || (!t && v.base && !v.shader.includes('water'))) {
        m.state = 'missing';
        set((u, x, model) => { x.userData.cast = true; u.map.value = MISSING; u.uInv.value.set(model ? 1 : 1 / 64, model ? 1 : 1 / 64); });
      } else {
        m.state = 'ok';
        if (t) { m.width = t.w; m.height = t.h; m.reflect = t.reflect; }
        if (wz) { m.width = wz.w; m.height = wz.h; }
        // A picture from a render target starts at its lower edge.
        if (v.camera) { this.screens = true; m.width = m.height = 256; const q = v.transform ?? [1, 0, 0, 0, 1, 0]; v.transform = [q[0], q[1], q[2], -q[3], -q[4], 1 - q[5]]; }
        if (v?.reflect) m.reflect = v.reflect;
        const tint = !!(v.tint && tg && t), water = !tint && (v.shader.includes('water') || v.shader.includes('refract'));
        set((u, x, model) => {
          if (t && !water) u.map.value = t.tex;
          u.uInv.value.set(model ? 1 : 1 / m.width, model ? 1 : 1 / m.height);
          if (v.transform) u.uTm.value.set(...v.transform as [number, number, number, number, number, number], 0, 0, 1);
          if (v.seamless && !model) u.uSeam.value = v.seamless;
          // Like the game, a glow mask in the base texture only counts if that texture has transparency.
          if (tint) { x.polygonOffset = true; x.polygonOffsetFactor = -1; x.polygonOffsetUnits = -8; u.uGlow.value = 3; u.map2.value = tg!.tex; } else if (v.energy) u.uGlow.value = 4;
          else if (v.glowEnv && tg) { u.uGlow.value = 5; u.map2.value = tg.tex; }
          else if (v.second && tg) { u.uGlow.value = 7; u.map2.value = tg.tex; }
          else if (v.glow && (tg || (!v.glowMask && t?.alpha))) { u.uGlow.value = tg ? 2 : 1; if (tg) u.map2.value = tg.tex; }
          u.uTintBy.value = v.tintOnly === 'alpha' ? 1 : v.tintOnly === 'none' ? 2 : 0;
          if (v.second && tg) u.uGlowTint.value.set(0, 0, v.second.scale, 0); else u.uGlowTint.value.set(...(v.glowTint ?? [1, 1, 1]), v.glowGain);
          if (t3 && v.over) { u.map3.value = t3.tex; u.uOver.value.set(v.over.scale, v.over.gain); laid(u, v.over); }
          else if (t3 && v.detail) { u.map3.value = t3.tex; u.uOver.value.set(v.detail.scale, v.detail.gain); laid(u, v.detail); u.uDetail.value = v.detail.mode + 1; }
          if (tb && v.bump) { u.uBumpTex.value = tb.tex; u.uBump.value.set(v.bump.self ? 2 : tb.format === FMT.ATI2N ? 3 : 1, 0.5773503); }
          if (te && v.env) { const e = v.env; u.uEnv.value = te.tex; u.uHdrEnv.value = te.hdr ? 1 : 0; u.uEnvTint.value.set(...e.tint, e.contrast); if (tm) u.uEnvMask.value = tm.tex; u.uEnvHow.value.set(e.mask === 'bump' ? (tb ? 2 : 1) : e.mask === 'base' ? 3 : e.mask === 'own' && tm ? 4 : 1, e.saturation, e.light, e.fresnel); }
          if (v.room) { const e = v.room, k = { all: 1, bump: tb || bn ? 2 : 1, base: 3, own: tr ? 4 : 1, solid: 5 }[e.mask]; u.uHdrEnv.value = 2; u.uEnvTint.value.set(...e.tint, e.contrast); if (tr) u.uEnvMask.value = tr.tex; u.uEnvHow.value.set(k, e.saturation, e.light, e.fresnel); }
          if (v.phong) { const q = v.phong; u.uPhong.value.set(q.boost, tx || q.size ? q.size : 150, q.mask === 'bump' && tb ? 2 : q.mask === 'base' ? 3 : q.mask === 'bright' ? 4 : 1, q.fresnel); u.uShine.value.set(...(q.tint === 'own' ? [-1, 0, 0] as const : q.tint ?? [1, 1, 1] as const), q.flip ? 1 : 0); if (tx) u.uMixTex.value = tx.tex; u.uRanges.value.set(...q.ranges); if (q.edge) u.uEdge.value.set(q.edge.size, q.edge.gain); }
          if (sheen && !tm && !tr && !t2b) { u.uSheen.value = 1; u.uEnvMask.value = sheen.tex; }
          if (v.glowRim) { const [lo, hi, k] = v.glowRim, b = hi ? lo / hi : 0; u.uGlowRim.value.set(1 - b, b, k, hi); }
          if (v.wrap) u.uWrap.value = 1;
          if (ramp && model) { u.uRampOn.value = 1; u.uRamp.value = ramp; x.userData.ramp = true; }
          if (tb && v.bumpAt) { u.uBumpOwn.value = 1; u.uBumpTm.value.set(...v.bumpAt as [number, number, number, number, number, number], 0, 0, 1); }
          if (v.sway && model) { u.uSway.value.set(v.sway.by, v.sway.rate, v.sway.high, v.sway.from); this.sways = true; }
          if (t2 && !model) { u.map2.value = t2.tex; u.uBlend.value = 1; if (tx && v.seam) { u.uMixTex.value = tx.tex; u.uMix.value.x = 1; } if (t2b) { u.uEnvMask.value = t2b.tex; u.uMix.value.y = 1; } }
          const c = v.energy ?? v.color ?? [1, 1, 1];
          u.uColor.value.set(...(water ? [0.25, 0.5, 0.6] as const : c), water ? 0.6 : v.alpha);
          const glass = v.translucent || v.additive || v.alpha < 1 || water || !!v.live?.steps.some((s) => s.with.resultvar?.toLowerCase() === '$alpha');
          u.uCut.value = v.alphatest ? v.cut : glass ? 0.004 : 0;
          u.uOpaque.value = glass || v.alphatest ? 0 : 1;
          u.uFlat.value = tint || v.camera ? 1 : /^(unlit|black)/.test(v.shader) || (v.shader === 'solidenergy' && !v.energy) ? 1 : v.energy ? 0.7 : 0;
          // A material without a picture is one plain colour. A monitor shows what a camera in the map sees.
          if (!t && !water) { u.map.value = CLEAR; if (v.shader === 'black') u.uColor.value.set(0, 0, 0, 1); else if (v.camera) u.map = SCREEN; }
          x.transparent = glass; x.depthWrite = !glass; x.side = v.nocull ? THREE.DoubleSide : THREE.FrontSide;
          if (wet && wn && !model) {
            Object.assign(u, waterUniforms()); x.fragmentShader = x.fragmentShader.replace(FRAG, () => WATER_FRAG); x.userData.water = true; x.userData.mirrors = !!wet.mirror && wet.above; x.depthWrite = true;
            const f = wet.flow, s = wet.scum, lin = (c: number[]) => c.map((q) => q ** 2.2) as [number, number, number]; u.uBumpTex.value = wn.tex; if (wf) u.map2.value = wf.tex; if (wo) u.map3.value = wo.tex; if (ws) u.map.value = ws.tex;
            u.uFlow.value.set(f?.scale ?? 1, 1 / (f?.size ?? 256), 1 / (s?.size ?? 256), f?.noiseScale ?? 0); u.uRipple.value.set(f?.time ?? 1, f?.reach ?? 0, f?.height ?? 1, wet.mirror?.bend ?? 0); if (s) u.uScum.value.set(s.time, s.reach, s.sharp, s.shift);
            u.uWet.value.set(wf ? 1 : 0, s && ws ? 1 : 0, wet.clear ? Math.min(0.9, Math.max(0.25, 100 / wet.end)) : 1, wet.mirror ? 1 : 0); u.uDeep.value.set(...lin(wet.deep), wet.lit ? 1 : 0); u.uMirror.value.set(...lin(wet.mirror?.tint ?? [0, 0, 0]), 0);
          }
          if (ly && l1 && l2 && t && !model) { this.wet = true; Object.assign(u, { uTime: WATER.uTime, uUndo: UNDO, uFlow: { value: new THREE.Vector4(ly.gain, ly.rate, ly.turn, 0) } }); x.fragmentShader = x.fragmentShader.replace(FRAG, () => LAYER_FRAG); u.map2.value = l1.tex; u.map3.value = l2.tex; }
          if (fl && ff && t && !model) { Object.assign(u, fieldUniforms()); x.fragmentShader = x.fragmentShader.replace(FRAG, () => FIELD_FRAG); u.map2.value = ff.tex; if (fo) u.map3.value = fo.tex; if (fb) u.uBumpTex.value = fb.tex; u.uFlow.value.set(fl.size, fl.world, fl.noiseScale, fb ? 1 : 0); u.uRipple.value.set(fl.time, fl.reach, fl.sharp, 0); if (fl.flicker) u.uFlick.value.set(...fl.flicker); u.uColor.value.set(...fl.color, 1); }
          if (bend) {
            Object.assign(u, BEHIND, { uWarp: { value: new THREE.Vector4(bend.amount, bend.soft, bend.depth === undefined ? 0 : 1, bend.depth ?? 0) }, uTintGlass: { value: new THREE.Vector3(...bend.tint.map((q) => q ** 2.2)) } });
            x.fragmentShader = x.fragmentShader.replace(FRAG, () => GLASS_FRAG); u.uBumpTex.value = bn?.tex ?? LEVEL; u.map.value = bend.depth === undefined ? bt?.tex ?? CLEAR : t?.tex ?? CLEAR; u.uFlat.value = 1; u.uCut.value = 0;
            if (bend.depth === undefined) { u.uColor.value.set(...bend.tint, 0.3); x.userData.bends = true; } else { u.uColor.value.set(...bend.tint, 1); u.uOpaque.value = 1; x.transparent = false; x.depthWrite = true; }
          }
          if (v.additive && !bend) { x.blending = THREE.AdditiveBlending; u.uAdd.value = 1; }
          x.userData.tool = v.tool || /toolsareaportal/.test(k); // The game never draws that one, but its material does not say so.
          // Glass, grates and editor-only surfaces let light through.
          x.userData.cast = !glass && !v.alphatest && (!v.tool || /toolsnodraw|toolsblack|toolsblock_?light/.test(k));
          if (x === m.decal) { over(x); if (v.shader.includes('decalmodulate')) { x.blending = THREE.CustomBlending; x.blendSrc = THREE.DstColorFactor; x.blendDst = THREE.SrcColorFactor; u.uFlat.value = 1; u.uGlow.value = 6; u.uCut.value = 0; } }
          x.needsUpdate = true;
        });
      }
      if ((wet && wn) || (fl && ff)) this.wet = true;
      if (v && (t || v.camera) && m.state === 'ok' && (v.scroll || v.fps || v.second?.scroll || v.live)) void this.animate(m, v);
      this.onReady('material', k);
    })(); this.track(m.ready);
    return m;
  }

  private wet = false;
  /** True once something shows a camera's picture. */ screens = false;
  private moving = new Map<string, { m: Mat; frames: THREE.Texture[]; run?: ReturnType<typeof runner> }>();
  /** True once a plant that bends in the wind is loaded. */ private sways = false;
  /** Sixteen colours from left to right along a picture. */
  private async strip(path: string): Promise<THREE.Vector3[] | null> {
    const b = await window.api.read(ROOT + path + '.vtf'); if (!b) return null; const v = await readVTF(b, 256, (d, m) => window.api.inflate(d.slice(), m)), m = v.mips[0], px = isBlock(v.format) ? unblock(m, v.format) : toRGBA(m, v.format), y = m.height >> 1;
    return Array.from({ length: 16 }, (_, i) => { const k = (y * m.width + Math.min(m.width - 1, Math.round(i / 15 * (m.width - 1)))) * 4; return new THREE.Vector3(px[k] / 255, px[k + 1] / 255, px[k + 2] / 255); });
  }
  private async animate(m: Mat, v: Vmt) {
    const frames: THREE.Texture[] = [];
    if (v.fps && v.base) {
      const b = await window.api.read(ROOT + v.base + '.vtf'), n = b ? Math.min(64, new DataView(b.buffer, b.byteOffset).getUint16(24, true)) : 0;
      if (b && n > 1) for (let i = 0; i < n; i++) { const t = await this.loadTexture(v.base, 512, i, b).catch(() => null); if (t) frames.push(t.tex); }
    }
    if (this.mats.get(m.name) === m && (v.scroll || v.second?.scroll || v.live || frames.length > 1)) this.moving.set(m.name, { m, frames, ...(v.live ? { run: runner(v.live) } : {}) });
  }
  /** Moves animated materials on. True if there are any. */
  tick(seconds: number): boolean {
    for (const { m, frames, run } of this.moving.values()) {
      if (run) {
        const q = run(seconds), w = m.vmt!, c = q.$color2 ?? q.$color, on = w.glow || !!w.glowEnv;
        for (const x of [m.normal, m.selected, m.model, m.modelSel, m.decal]) { const u = x.uniforms; if (q.$alpha) u.uColor.value.w = Math.max(0, Math.min(1, q.$alpha[0])); if (c && !w.energy) u.uColor.value.set(c[0], c[1] ?? c[0], c[2] ?? c[0], u.uColor.value.w); if (on && q.$selfillumtint) { const g = q.$selfillumtint; u.uGlowTint.value.set(g[0], g[1] ?? g[0], g[2] ?? g[0], u.uGlowTint.value.w); } if (on && q.$selfillummaskscale) u.uGlowTint.value.w = q.$selfillummaskscale[0]; const t = q.$basetexturetransform; if (t?.length === 6 && !w.scroll && !w.camera) u.uTm.value.set(t[0], t[1], t[2], t[3], t[4], t[5], 0, 0, 1); }
      }
      const v = m.vmt!, f = frames.length > 1 ? frames[Math.floor(seconds * v.fps!) % frames.length] : null, s = v.scroll, s2 = v.second?.scroll, tm = v.transform ?? [1, 0, 0, 0, 1, 0];
      for (const x of [m.normal, m.selected, m.model, m.modelSel, m.decal]) { if (f) x.uniforms.map.value = f; if (s2 && x.uniforms.uGlow.value === 7) { x.uniforms.uGlowTint.value.x = (s2[0] * seconds) % 1; x.uniforms.uGlowTint.value.y = (s2[1] * seconds) % 1; } if (s) x.uniforms.uTm.value.set(tm[0], tm[1], tm[2] + (s[0] * seconds) % 1, tm[3], tm[4], tm[5] + (s[1] * seconds) % 1, 0, 0, 1); }
    }
    WATER.uTime.value = seconds % 3600; WIND.value.z = seconds % 3600; return this.wet || this.moving.size > 0 || (this.sways && (WIND.value.x !== 0 || WIND.value.y !== 0));
  }
  /** The model if it is loaded; otherwise starts loading and returns undefined. */
  model(path: string): ModelRes | null | undefined {
    const hash = path.lastIndexOf('#'); if (hash > 0) { const m = this.model(path.slice(0, hash)); return m && this.dress(m, Number(path.slice(hash + 1))); }
    const k = modelName(path), r = this.modelRes.get(k);
    if (r === undefined) { void this.loadModel(path); return undefined; }
    return r instanceof Promise ? undefined : r;
  }
  private outfits = new Map<string, ModelRes>();
  /** A model with some of its parts swapped, for things whose body number is not 0. */
  dress(m: ModelRes, body: number): ModelRes {
    if (!body || !m.mdl.parts.some((p) => p.forms.length > 1)) return m; const k = `${m.path}#${body}`, hit = this.outfits.get(k); if (hit?.mdl.parts === m.mdl.parts) return hit;
    const meshes = dressed(m.mdl, body), r: ModelRes = { ...m, path: k, mdl: { ...m.mdl, meshes }, geos: meshes.map(meshGeo) }; this.outfits.set(k, r); return r;
  }
  loadModel(path: string): Promise<ModelRes | null> {
    const [base, anim, hold] = path.split('|'), k = modelName(path), file = modelKey(base), was = this.modelRes.get(k);
    if (was !== undefined) return Promise.resolve(was);
    const p = (async (): Promise<ModelRes | null> => {
      if (!this.modelSet.has(file)) return null;
      const rd = (e: string) => window.api.read(`models/${file}${e}`);
      const [m, v, x] = await Promise.all([rd('.mdl'), rd('.vvd'), rd('.dx90.vtx').then((b) => b ?? rd('.vtx'))]);
      if (!m) return null;
      const found = anim ? clipOf(await this.animsOf(file), anim) : null, rest = found && hold && !found.loop ? found.frames - 1 : 0, pose = found?.at(rest);
      const mdl = readMDL(m, v, x, pose), geos = mdl.meshes.map(meshGeo), clip = found && pose && found.frames > 1 ? { ...found, rest } : undefined;
      // Room for every pose it takes, so it is not left out of view too early.
      if (clip) { const n = 8, poses = Array.from({ length: n + 1 }, (_, i) => clip.at((clip.frames - 1) * i / n)).filter((q) => q !== null); mdl.meshes.forEach((g, i) => { if (!g.skin) return; const b = new THREE.Box3(), pos = new Float32Array(g.pos.length), nor = new Float32Array(g.pos.length), a = new THREE.BufferAttribute(pos, 3); for (const q of poses) { bend(g.skin, q, pos, nor); b.union(new THREE.Box3().setFromBufferAttribute(a)); } geos[i].geo.boundingBox = b; geos[i].geo.boundingSphere = b.getBoundingSphere(new THREE.Sphere()); }); }
      const find = (t: string) => { for (const d of [...mdl.dirs, '']) { const n = texPath(d + '/' + t); if (this.matSet.has(n)) return n; } return texPath((mdl.dirs[0] ?? '') + '/' + t); };
      const names = mdl.textures.map(find);
      const still = found?.at(0) ?? poseOf(m); return { path: k, mdl, made: madeFor(m), grows: fixedSize(m) ? null : stretches(m) ? 'any' : 'even', geos, clip, shown: rest, spots: spotsOf(m), pose: pose ?? still, still, drawn: true, matNames: (skin) => { const s = mdl.skins[skin] ?? mdl.skins[0]; return names.map((n, i) => names[s?.[i] ?? i] ?? n); } };
    })().catch((e) => { console.warn('Model failed', path, e); return null; });
    this.modelRes.set(k, p); this.track(p);
    void p.then((r) => { if (this.modelRes.get(k) === p) { this.modelRes.set(k, r); this.onReady('model', k); } });
    return p;
  }
  /** A picture straight from the game's files, without a material. */
  async cubeOf(path: string): Promise<THREE.CubeTexture | null> { const c = await this.cube(path); return c?.tex ?? null; }
  async textureOf(path: string): Promise<THREE.Texture | null> { const t = await this.texture(path).catch(() => null); return t?.tex ?? null; }
  private animFiles = new Map<string, Promise<AnimFile[]>>(); private anims = new Map<string, string[] | null>();
  /** A model's own file and every file it takes animations from. */
  private animsOf(k: string): Promise<AnimFile[]> {
    let p = this.animFiles.get(k); if (p) return p; const rd = (f: string) => window.api.read(f.toLowerCase().replace(/\\/g, '/').replace(/\/+/g, '/'));
    this.animFiles.set(k, p = (async () => {
      const seen = new Set<string>(), out: AnimFile[] = [], take = async (f: string, depth: number) => { const n = f.toLowerCase().replace(/\\/g, '/'); if (seen.has(n) || depth > 4) return; seen.add(n); const mdl = await rd(n); if (!mdl) return; const { includes, ani } = filesOf(mdl); /* Some of the game's models were moved and still name the file of another, so the one beside it goes first. */ out.push({ mdl, ani: ani ? await rd(n.replace(/\.mdl$/, '.ani')) ?? await rd(ani) : null }); for (const q of includes) await take(q, depth + 1); };
      await take(`models/${k}.mdl`, 0); return out;
    })()); return p;
  }
  /** The same as `animations`, for those who can wait. */
  async animationsOf(path: string): Promise<string[]> { await this.animsOf(modelKey(path)).catch(() => {}); this.animations(path); await Promise.resolve(); await Promise.resolve(); return this.animations(path); }
  /** The names of a model's animations. Empty until they are read. */
  animations(path: string): string[] {
    const k = modelKey(path), hit = this.anims.get(k); if (hit !== undefined) return hit ?? []; this.anims.set(k, null);
    void this.animsOf(k).then((l) => { this.anims.set(k, [...new Set(l.flatMap((f) => readNotes(f.mdl).sequences))].filter((n) => !/^(ragdoll|a_.*_(delta|corrective.*))$/i.test(n))); this.onReady('material', k); }).catch(() => {}); return [];
  }
  /** Animations started by hand, by model name, with the moment they began. */
  readonly playing = new Map<string, number>();
  /** Starts or stops one model's animation. */
  play(name: string, on: boolean) { this.playing.set(modelName(name), on ? -1 : NaN); }
  /** Everything plays by itself, except what was stopped by hand and what holds its last frame. */
  private playsAll = true; onStop: () => void = () => {};
  isPlaying(name: string) { const k = modelName(name), at = this.playing.get(k), r = this.modelRes.get(k), c = r && !(r instanceof Promise) ? r.clip : undefined; return !!c && (at !== undefined ? !Number.isNaN(at) : this.playsAll && (c.loop || !c.rest)); }
  /** Moves animated models on to a moment in seconds. `all` plays every one, as the game does. True when a visible one changed. */
  playAll(list: Iterable<ModelRes>, seconds: number, all: boolean): boolean {
    let moved = false; const t0 = performance.now(); this.playsAll = all;
    for (const r of list) {
      const c = r.clip; if (!c) continue; const k = r.path.split('#')[0]; let from = this.playing.get(k); if (from === -1) this.playing.set(k, from = seconds);
      let run = from !== undefined ? !Number.isNaN(from) : all && (c.loop || !c.rest);
      // One that holds its last frame plays once and stays there.
      if (run && c.rest && (seconds - (from ?? 0)) * c.fps >= c.frames - 1) { this.playing.delete(k); run = false; this.onStop(); }
      r.running = run; const at = run ? ((seconds - (from ?? 0)) * c.fps) % (c.frames - 1) : c.rest; if (Math.abs(at - (r.shown ?? -1)) < 0.01) continue;
      // One out of view keeps its pose until it is seen again. A slow frame leaves the rest for the next one.
      if (run && (!r.drawn || performance.now() - t0 > 12)) { moved ||= !!r.drawn; continue; }
      const pose = c.at(at); if (!pose) continue; r.shown = at; r.pose = pose; r.drawn = false; moved = true;
      r.mdl.meshes.forEach((g, i) => { if (!g.skin) return; bend(g.skin, pose, g.pos, g.nor); const a = r.geos[i].geo.attributes; a.position.needsUpdate = true; a.normal.needsUpdate = true; });
    }
    return moved;
  }
  private phys = new Map<string, Promise<Vec3[][]>>();
  /** Points of each solid piece of a model, empty when it has none. */
  solids(path: string): Promise<Vec3[][]> { const k = modelKey(path); let p = this.phys.get(k); if (!p) this.phys.set(k, p = window.api.read(`models/${k}.phy`).then((b) => (b ? readPHY(b) : [])).catch(() => [])); return p; }
  instance(map: string | null, file: string): MapData | null | undefined {
    const k = file.toLowerCase().replace(/\\/g, '/'), r = this.instRes.get(k);
    if (r === undefined) {
      const p = window.api.readInstance(map, file).then((f) => (f ? readVMF(f.text) : null)).catch(() => null);
      this.instRes.set(k, p); this.track(p);
      void p.then((d) => { if (this.instRes.get(k) === p) { this.instRes.set(k, d); this.onReady('instance', k); } });
      return undefined;
    }
    return r instanceof Promise ? undefined : r;
  }
  forgetInstances() { this.instRes.clear(); this.filled = new WeakMap(); }
  private filled = new WeakMap<MapData, Map<string, MapData>>();
  /** An instance's map with the values that this instance gives to the names inside it. */
  instanceOf(map: string | null, e: Entity): MapData | null | undefined {
    const d = this.instance(map, keyOf(e, 'file') ?? ''); if (!d) return d; const k = fillKey(e); let l = this.filled.get(d); if (!l) this.filled.set(d, l = new Map());
    let r = l.get(k); if (!r) l.set(k, r = fill(d, valuesOf(e, d))); return r;
  }

  private thumbGL: { r: THREE.WebGLRenderer; s: THREE.Scene; c: THREE.OrthographicCamera; m: THREE.MeshBasicMaterial; f: THREE.ShaderMaterial; o: THREE.Mesh } | null = null;
  /** A small picture of a material as a data URL. `alpha` shows how solid each part of its texture is instead, from black to white. */
  thumb(name: string, size = 128, alpha = false): Promise<string | null> {
    const k = texPath(name), id = k + '|' + size + (alpha ? 'a' : '');
    let p = this.thumbs.get(id);
    if (!p) this.thumbs.set(id, p = (async () => {
      const src = await this.vmtText(k), v = src ? await readVMT(src, (q) => this.vmtText(q)).catch(() => null) : null;
      const pic = v?.tint ?? v?.base, t = pic ? await this.texture(pic, size) : null;
      if (!t) return null;
      if (!this.thumbGL) {
        const r = new THREE.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true });
        r.setSize(128, 128, false); r.outputColorSpace = THREE.LinearSRGBColorSpace;
        const s = new THREE.Scene(), m = new THREE.MeshBasicMaterial({ transparent: true });
        const g = new THREE.PlaneGeometry(2, 2), uv = g.attributes.uv as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
        const f = new THREE.ShaderMaterial({ uniforms: { map: { value: null } }, vertexShader: 'varying vec2 q; void main() { q = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: 'varying vec2 q; uniform sampler2D map; void main() { gl_FragColor = vec4(vec3(texture2D(map, q).a), 1.0); }' });
        const o: THREE.Mesh = new THREE.Mesh(g, m); s.add(o);
        this.thumbGL = { r, s, f, o, c: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), m };
      }
      const g = this.thumbGL, k2 = t.w / t.h;
      g.m.map = t.tex; g.m.needsUpdate = true; g.f.uniforms.map.value = t.tex; g.o.material = alpha ? g.f : g.m;
      g.m.transparent = !!(v!.translucent || v!.alphatest || v!.shader.includes('sprite'));
      g.r.setSize(k2 >= 1 ? size : Math.max(8, Math.round(size * k2)), k2 >= 1 ? Math.max(8, Math.round(size / k2)) : size, false);
      g.r.setClearColor(0, 0); g.r.clear(); g.r.render(g.s, g.c);
      const url = g.r.domElement.toDataURL();
      t.tex.dispose(); this.textures.delete(pic + '|' + size);
      return url;
    })().catch(() => null));
    return p;
  }
}
const meshGeo = (g: MdlMesh) => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(g.nor, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
  geo.setAttribute('blend', new THREE.BufferAttribute(new Float32Array(g.pos.length / 3), 1)); geo.setIndex(new THREE.BufferAttribute(g.index, 1));
  return { geo, material: g.material };
};
/** A model's name with the animation it is in: file, bar, animation, and |h when it stays in its last frame. */
const modelName = (p: string) => { const [f, a, h] = p.split('|'); return modelKey(f) + (a ? '|' + a.toLowerCase() + (h ? '|h' : '') : ''); };
export const modelKey = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase().replace(/^\/?models\//, '').replace(/\.mdl$/, '');
