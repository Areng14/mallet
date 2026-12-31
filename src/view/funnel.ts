import * as THREE from 'three';
import { GLOW, HDR } from './film';
import { add, mul, type Vec3 } from '../core/math';

/** The beam of an Excursion Funnel. Its walls are clear: three ribbons wind around it, with smoke behind each and thin streaks between. Lengths are from the game's own textures and screenshots. */
export interface Funnel { a: Vec3; dir: Vec3; side: Vec3; up: Vec3; far: number; /** The smaller emitter. */ small: boolean; back: boolean; /** No glow and sparkles at the emitter. */ plain: boolean }
/** One tile of the texture along the beam. A ribbon takes one and a half of them for a full turn. */
const TILE = 278, START = 18;
/** Where the tips of the emitter's three arms are: how far out, how far from the middle, and the angle of the first. */
const tips = (f: Funnel) => f.small ? { out: 35, r: 45, turn: 1.485 } : { out: 27.4, r: 63, turn: 0.93 };

const TUBE_VERT = 'attribute vec3 along; varying vec2 vUv; varying vec3 vTo, vAlong; varying float vFrom; void main() { vec3 at = (modelMatrix * vec4(position, 1.0)).xyz; vUv = uv; vFrom = uv.x * 278.0; vAlong = along; vTo = cameraPosition - at; gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0); }';
const TUBE_FRAG = `uniform sampler2D a, b, c; uniform float uHdr, uTime, uSpeed; uniform vec3 uTint; varying vec2 vUv; varying vec3 vTo, vAlong; varying float vFrom;
vec3 lin(vec3 x) { return pow(max(x, 0.0), vec3(2.2)); }
void main() {
  float t = uTime * uSpeed * 0.35;
  float one = lin(texture2D(a, vUv - vec2(t, 0.0)).rgb).g, two = lin(texture2D(a, vUv - vec2(t * 0.9, 0.045 + 0.04 * sin(uTime * 0.31))).rgb).g;
  float cloud = lin(texture2D(b, vUv + vec2(0.1 * t, 0.0)).rgb).g, streak = lin(texture2D(c, vUv - vec2(1.15 * t, 0.0)).rgb).g;
  float x = (one + 0.4 * two) * (0.35 + 1.9 * cloud) + streak * 0.5;
  // Looking down the beam, its walls thin out.
  x *= mix(1.0, 0.45, smoothstep(0.8, 1.0, abs(dot(normalize(vTo), vAlong)))) * smoothstep(0.0, 24.0, vFrom);
  vec3 o = uTint * x * 0.62; gl_FragColor = vec4(uHdr > 0.5 ? o : pow(o, vec3(0.4545)) * 0.8, 1.0);
}`;
export const FUNNEL_ART = ['effects/tractor_beam_core', 'effects/tractor_beam_core2', 'effects/tractor_beam_core1'];
export const funnelTint = (back: boolean): Vec3 => (back ? [1, 0.4, 0.05] : [0.03, 0.36, 1]);
export const tubeMat = (time: { value: number }, speed: number, [a, b, c]: { value: THREE.Texture | null }[]) => new THREE.ShaderMaterial({ vertexShader: TUBE_VERT, fragmentShader: TUBE_FRAG, uniforms: { uHdr: HDR, uTime: time, uTint: { value: new THREE.Vector3(...funnelTint(speed < 0)) }, uSpeed: { value: speed }, a, b, c }, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...GLOW });
export function tubeGeo(f: Funnel): THREE.BufferGeometry {
  const n = 40, pos: number[] = [], uv: number[] = [], along: number[] = [], ix: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = i / n * Math.PI * 2, off = add(mul(f.side, Math.cos(a)), mul(f.up, Math.sin(a)));
    for (const d of [Math.min(START, f.far), f.far]) { pos.push(...add(add(f.a, mul(f.dir, d)), off)); uv.push((d - START) / TILE, -i / n); along.push(...f.dir); }
    if (i) { const b = i * 2 - 2; ix.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const g = new THREE.BufferGeometry(); for (const [k, v, s] of [['position', pos, 3], ['uv', uv, 2], ['along', along, 3]] as const) g.setAttribute(k, new THREE.Float32BufferAttribute(v, s)); g.setIndex(ix); return g;
}

/** Kinds: 0 sparkles by the emitter, 1 dust along the beam, 2 glow on an arm's tip, 3 ring of light between the tips, 4 soft ring on a wall. */
const GLOW_VERT = `attribute vec3 way, side, up; attribute vec4 look, more; uniform float uTime; varying vec2 vUv; varying vec4 vC; varying float vKind;
float rnd(float n) { return fract(sin(n * 12.9898 + look.y * 78.233) * 43758.5453); }
void main() {
  float kind = look.x, seed = look.y, far = more.x, back = more.y, R = more.z, X = more.w; vec2 k = look.zw; vKind = kind; vUv = k; vec3 p = position;
  vec3 x = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 deep = mix(vec3(0.03, 0.1, 1.0), vec3(1.0, 0.07, 0.03), back), light = mix(vec3(0.12, 0.42, 1.0), vec3(1.0, 0.36, 0.08), back);
  if (kind < 0.5) {
    float life = mix(1.0, 2.0, rnd(1.0)), T = uTime / life + rnd(2.0), t = fract(T), turn = floor(T) * 3.71, r = sqrt(rnd(turn + 3.0)) * R * 0.95 * mix(1.0, 0.72, t), a = rnd(turn + 4.0) * 6.2832, from = mix(-6.0, 34.0, rnd(turn + 5.0));
    float s = uTime * mix(2.0, 5.0, rnd(6.0)); vec3 wob = vec3(sin(s), cos(s * 1.3), sin(s * 0.7 + 1.0)) * 3.0;
    p += way * (mix(from + life * 78.0 * t, 60.0 - life * 40.0 * t, back)) + side * cos(a) * r + up * sin(a) * r + wob; if (dot(p - position, way) > far) p = position;
    float size = mix(1.6, 5.5, pow(rnd(turn + 7.0), 2.5)) * mix(1.0, 0.45, t); p += (x * k.x + y * k.y) * size;
    vC = vec4(mix(deep, light, rnd(turn + 8.0)) * 1.8, smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.6, 1.0, t)));
  } else if (kind < 1.5) {
    float len = far - X, at = fract((uTime * mix(28.0, 48.0, rnd(1.0)) * (1.0 - 2.0 * back)) / len + rnd(2.0)), a = rnd(3.0) * 6.2832 + uTime * 0.56, r = R * mix(0.75, 1.0, rnd(4.0));
    p += way * (X + at * len) + side * cos(a) * r + up * sin(a) * r; float size = mix(0.7, 1.8, rnd(5.0)); p += (x * k.x + y * k.y) * size;
    vC = vec4(mix(deep, light, 0.35) * 1.2, smoothstep(0.0, 0.05, at) * smoothstep(0.0, 0.05, 1.0 - at) * (0.6 + 0.4 * sin(uTime * 3.0 + rnd(6.0) * 6.0)));
  } else if (kind < 2.5) {
    float a = seed; p += way * X + side * cos(a) * R + up * sin(a) * R; float f = 0.9 + 0.1 * sin(uTime * 17.0 + a * 5.0); vec3 to = cameraPosition - p; p += normalize(to) * min(length(to) * 0.5, 8.0) + (x * k.x + y * k.y) * 58.0; vC = vec4(deep, f);
  } else if (kind < 3.5) {
    // A line that keeps its width toward the camera, brightest just behind each arm.
    float a = seed + k.y; vec3 o = side * cos(a) + up * sin(a), run = up * cos(a) - side * sin(a); p += way * X + o * R; vec3 to = cameraPosition - p, s = cross(run, to); s /= max(length(s), 0.001); p += s * k.x * 7.0; vUv.y = 0.0; float d = k.y / 2.0944;
    vC = vec4(mix(deep, light, 0.4), mix(1.0, 0.3, d));
  } else { p += way * X + (side * k.x + up * k.y) * R; vC = vec4(mix(deep, light, 0.5), 0.045); }
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); if (kind > 3.5) gl_Position.z -= 0.00004 * gl_Position.w;
}`;
const GLOW_FRAG = `uniform float uHdr; varying vec2 vUv; varying vec4 vC; varying float vKind;
void main() {
  float d = length(vUv), g = max(0.0, 1.0 - d); vec3 c = vC.rgb;
  if (vKind < 1.5) { float core = pow(g, 5.0); c = c * (g * g * 0.8 + core * 1.5) + vec3(0.6) * core * core; }
  else if (vKind < 2.5) { c = c * (g * g * g * 0.75 + pow(g, 8.0) * 1.5) + vec3(0.7) * (c + 0.3) * smoothstep(0.87, 0.95, g) * 1.6; }
  else if (vKind < 3.5) { float e = max(0.0, 1.0 - abs(vUv.x)); c = c * (0.3 * e * e + 1.3 * pow(e, 9.0)) + vec3(0.25) * pow(e, 24.0); }
  else c *= smoothstep(0.55, 0.85, d) * smoothstep(1.0, 0.86, d);
  c *= vC.a; gl_FragColor = vec4(uHdr > 0.5 ? c : pow(max(c, 0.0), vec3(0.4545)) * 0.85, 1.0);
}`;
export const glowMat = (time: { value: number }) => new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: { uHdr: HDR, uTime: time }, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...GLOW });
/** Everything around the beams, in one mesh that the graphics card moves by itself. */
export function glowGeo(list: Funnel[]): THREE.BufferGeometry {
  const data: Record<'position' | 'way' | 'side' | 'up' | 'look' | 'more', number[]> = { position: [], way: [], side: [], up: [], look: [], more: [] }, ix: number[] = [];
  for (const f of list) {
    const wide = Math.hypot(...f.side), side = mul(f.side, 1 / wide), up = mul(f.up, 1 / Math.hypot(...f.up)), t = tips(f);
    const quad = (kind: number, seed: number, r: number, x: number, corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]) => { const v = data.position.length / 3; for (const c of corners) { data.position.push(...f.a); data.way.push(...f.dir); data.side.push(...side); data.up.push(...up); data.look.push(kind, seed, ...c); data.more.push(f.far, f.back ? 1 : 0, r, x); } ix.push(v, v + 1, v + 2, v, v + 2, v + 3); };
    if (f.far < 48) continue;
    const dust = Math.min(120, Math.round(f.far / 9)); for (let i = 0; i < dust; i++) quad(1, i % 997, wide, START);
    quad(4, 0, 72, f.far - 0.5);
    if (f.plain) continue;
    for (let i = 0; i < (f.back ? 60 : 130); i++) quad(0, i, t.r * 0.95, 0);
    for (let i = 0; i < 3; i++) { const a = t.turn + i * Math.PI * 2 / 3, n = 16, step = Math.PI * 2 / 3 / n; quad(2, a, t.r, t.out); for (let j = 0; j < n; j++) quad(3, a, t.r, t.out, [[-1, j * step], [1, j * step], [1, (j + 1) * step], [-1, (j + 1) * step]]); }
  }
  const g = new THREE.BufferGeometry(); for (const [k, v] of Object.entries(data)) g.setAttribute(k, new THREE.Float32BufferAttribute(v, k === 'look' || k === 'more' ? 4 : 3)); g.setIndex(ix); return g;
}
