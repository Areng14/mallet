import * as THREE from 'three';
import { HDR } from './film';
import { add, cross, mul, norm, type Vec3 } from '../core/math';

/** Where a laser meets a wall, and where it leaves its emitter. Speeds, sizes, colors and lifetimes are those of the game's own effects, `discouragement_beam_sparks` and `laser_start_glow`. */
const VERT = `attribute vec3 way; attribute vec4 look; uniform float uTime; uniform float uHdr; varying vec2 vUv; varying vec4 vC; varying float vKind;
float rnd(float n) { return fract(sin(n * 12.9898 + look.y * 78.233) * 43758.5453); }
void main() {
  float kind = look.x, seed = look.y; vec2 k = look.zw; vKind = kind; vUv = k; vC = vec4(1.0); vec3 o = (modelMatrix * vec4(position, 1.0)).xyz, p = o;
  if (kind < 1.5) {
    // A spark: thrown off the wall, pulled down, drawn as a streak along its path. Kind 0 is fast and short, kind 1 slower and longer lived.
    float slow = kind, life = mix(mix(0.05, 0.25, pow(rnd(1.0), 2.0)), mix(0.1, 1.0, pow(rnd(1.0), 2.5)), slow), T = uTime / life + rnd(2.0), turn = floor(T), t = fract(T) * life;
    float a = turn * 7.31; vec3 r = vec3(rnd(a + 3.0), rnd(a + 4.0), rnd(a + 5.0)), side = normalize(cross(way, abs(way.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0))), up = cross(side, way);
    vec3 v = way * mix(mix(550.0, 950.0, r.x), mix(250.0, 350.0, r.x), slow) + (side * (r.y * 2.0 - 1.0) + up * (r.z * 2.0 - 1.0)) * mix(400.0, 280.0, slow), g = vec3(0.0, 0.0, mix(-300.0, -500.0, slow));
    float slip = mix(3.0, 0.8, slow), q = (1.0 - exp(-slip * t)) / slip, tail = max(0.0, t - mix(0.02, 0.035, slow)), q0 = (1.0 - exp(-slip * tail)) / slip;
    vec3 head = o + way * 0.5 + v * q + g * t * t, end = o + way * 0.5 + v * q0 + g * tail * tail; if (distance(head, end) > 25.0) end = head + normalize(end - head) * 25.0;
    p = mix(end, head, k.y * 0.5 + 0.5); vec3 along = head - end, s = cross(along, cameraPosition - p); float wide = mix(0.25, 0.5, rnd(a + 6.0)), thin = max(wide, distance(cameraPosition, p) * 0.0009);
    p += s / max(length(s), 0.0001) * k.x * thin; vC = vec4(mix(vec3(1.0, 0.86, 0.55), vec3(0.663, 0.773, 1.0), step(0.6, rnd(a + 7.0)) * 0.8) * 1.35, mix(0.5, 1.0, rnd(a + 8.0)) * wide / thin * smoothstep(0.0, 0.2, 1.0 - t / life) * smoothstep(12.0, 60.0, distance(cameraPosition, p)));
  } else if (kind < 4.5) {
    // Round glows that face you: 2 flickers on the wall, 3 sits in the emitter, 4 is the thin smoke.
    float beat = floor(uTime * 24.0), f = mix(rnd(beat), rnd(beat + 1.0), fract(uTime * 24.0)), size = 22.0 * (0.75 + 0.5 * f); vec3 x = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vC = vec4(vec3(1.0, 0.45, 0.4) * 1.3, 0.55 + 0.45 * f);
    if (kind > 2.5) {
      // Glows that leave the emitter one after another and shrink on their way out, which makes a cone along the beam.
      float t = fract(uTime + seed / 20.0), b = t / (1.0 - 0.6667 * (1.0 - t)); size = 8.0 * mix(6.0, 1.0, b); p += way * mix(-2.0, 40.0, t);
      vC = vec4(mix(vec3(1.0, 0.345, 0.424), vec3(0.733, 0.204, 0.204), t), 7.5 * smoothstep(0.0, 0.125, t) * (1.0 - smoothstep(0.75, 1.0, t)));
    }
    if (kind > 3.5) { float T = uTime * 1.6 + rnd(1.0), t = fract(T), a = floor(T); size = mix(3.0, 20.0, t); p += way * (4.0 + 18.0 * t) + vec3(0.0, 0.0, 16.0 * t * t); vC = vec4(vec3(0.2 + 0.1 * rnd(a)), 0.16 * (1.0 - t) * smoothstep(0.0, 0.15, t)); }
    vec3 to = cameraPosition - p; p += normalize(to) * min(length(to) * 0.5, 2.0) + (x * k.x + y * k.y) * size;
  } else {
    // The hot spot burnt into the wall.
    vec3 side = normalize(cross(way, abs(way.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0))), up = cross(side, way);
    p = o + way * 0.35 + (side * k.x + up * k.y) * 10.0; vC = vec4(1.0, 0.24, 0.2, 0.9 + 0.1 * rnd(floor(uTime * 20.0)));
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  // A glow is hidden or shown by its middle, so the wall behind it does not cut it in half.
  if (kind > 1.5 && kind < 2.5) { vec3 to = cameraPosition - o; vec4 z = projectionMatrix * viewMatrix * vec4(o + normalize(to) * min(length(to) * 0.8, 45.0), 1.0); gl_Position.z = z.z / z.w * gl_Position.w; }
  if (kind > 4.5) gl_Position.z -= 0.00004 * gl_Position.w;
}`;
const FRAG = `uniform float uHdr; varying vec2 vUv; varying vec4 vC; varying float vKind;
void main() {
  float d = length(vUv), a; vec3 c = vC.rgb;
  if (vKind < 1.5) { a = (1.0 - vUv.x * vUv.x) * (0.25 + 0.75 * (vUv.y * 0.5 + 0.5)); }
  else if (vKind > 2.5 && vKind < 3.5) { float v = d < 1.0 ? exp(-4.4 * d) * (1.0 - d * d * d * d) : 0.0; c = pow(c * v, vec3(2.2)) * vC.a; gl_FragColor = vec4(uHdr > 0.5 ? c : pow(min(c, vec3(1.0)), vec3(1.0 / 2.2)), 0.0); return; }
  else if (vKind < 3.5) { float g = max(0.0, 1.0 - d); a = g * g * (0.35 + 0.65 * g) + 1.2 * pow(g, 14.0); c = mix(c, vec3(1.0, 0.92, 0.86) * 1.5, pow(g, 8.0)); }
  else if (vKind < 4.5) { float g = max(0.0, 1.0 - d); gl_FragColor = vec4((uHdr > 0.5 ? pow(c, vec3(2.2)) : c) * g * vC.a, g * vC.a); return; }
  else { float g = max(0.0, 1.0 - d); a = g * g; c = mix(c, vec3(1.0, 0.8, 0.62) * 2.0, smoothstep(0.45, 0.95, g)); }
  a *= vC.a; gl_FragColor = vec4((uHdr > 0.5 ? pow(c, vec3(2.2)) : min(c, vec3(1.0))) * a, 0.0);
}`;
export const burnMat = (time: { value: number }) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uHdr: HDR, uTime: time }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });

export interface Burn { at: Vec3; /** Out of the wall, or along the beam for an emitter. */ way: Vec3; start?: boolean; /** Sparks only. */ clean?: boolean }
/** One mesh for all of them, animated by the graphics card alone. */
export function burnGeo(list: Burn[]): THREE.BufferGeometry {
  const pos: number[] = [], way: number[] = [], look: number[] = [], ix: number[] = [];
  list.forEach((b, i) => {
    const one = (kind: number, n: number) => { const v = pos.length / 3; for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(...b.at); way.push(...b.way); look.push(kind, (i * 61 + n) % 997, x, y); } ix.push(v, v + 1, v + 2, v, v + 2, v + 3); };
    if (b.start) { for (let k = 0; k < 20; k++) { one(3, k); for (let j = look.length - 16; j < look.length; j += 4) look[j + 1] = k; } return; }
    one(5, 0); for (let k = 0; k < 3; k++) one(4, 1 + k); for (let k = 0; k < 10; k++) one(0, 4 + k); for (let k = 0; k < 40; k++) one(1, 14 + k); one(2, 54);
  });
  const g = new THREE.BufferGeometry(); for (const [n, a, s] of [['position', pos, 3], ['way', way, 3], ['look', look, 4]] as const) g.setAttribute(n, new THREE.Float32BufferAttribute(a, s)); g.setIndex(ix); return g;
}
/** The dark mark around the hot spot, a flat square on the wall. */
export function scorchGeo(list: Burn[], half = 18): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], ix: number[] = [];
  for (const b of list) { if (b.start) continue; const v = pos.length / 3, s = norm(cross(b.way, Math.abs(b.way[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), u = cross(s, b.way); for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(...add(add(b.at, mul(b.way, 0.2)), add(mul(s, x * half), mul(u, y * half)))); uv.push(x * 0.5 + 0.5, y * 0.5 + 0.5); } ix.push(v, v + 1, v + 2, v, v + 2, v + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); return g;
}
