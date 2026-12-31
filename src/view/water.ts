import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { HDR, UNDO } from './film';
import { DRAWN } from './quality';
import type { Viewport } from './viewport';

const NOTHING = (() => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t.needsUpdate = true; return t; })();
/** Shared by all water: the time, what it mirrors, and at which height. `uPoolAt` holds the view's size, that height, and 1 while it counts. */
export const WATER = { uTime: { value: 0 }, uPool: { value: NOTHING as THREE.Texture }, uPoolAt: { value: new THREE.Vector4(1, 1, 0, 0) } };
/** Settings of one water material, read from its file. */
export const waterUniforms = () => ({ ...WATER, uFlow: { value: new THREE.Vector4() }, uRipple: { value: new THREE.Vector4() }, uScum: { value: new THREE.Vector4() }, uWet: { value: new THREE.Vector4() }, uDeep: { value: new THREE.Vector4() }, uMirror: { value: new THREE.Vector4() } });

/** Water as the game draws it. Textures are borrowed from the ordinary surface: `map` floats on top, `map2` holds the currents, `map3` staggers them and `uBumpTex` makes the ripples.
 * uFlow: size of the currents, ripples and scum, and of the staggering. uRipple: seconds per step, how far a step goes, height, and how much ripples bend reflections.
 * uScum: seconds, distance, sharpness, and how much ripples move it. uWet: has currents, has scum, how solid it is, and has reflections. uDeep: its colour, and 1 if light falls on that. */
const DRIFT = /* glsl */`/** Two copies that drift along the current and take turns, so the picture never stretches far. */
vec4 drift(sampler2D m, vec2 at, vec2 way, float phase, float reach, float sharp) {
  float p1 = fract(phase), p2 = fract(phase + 0.5); vec2 o1 = vec2(floor(phase) * 0.311), o2 = vec2(floor(phase + 0.5) * 0.311 + 0.5), gx = dFdx(at), gy = dFdy(at);
  float k = pow(abs(2.0 * p1 - 1.0), sharp);
  return mix(textureGrad(m, at + o1 + (p1 - 0.5) * reach * way, gx, gy), textureGrad(m, at + o2 + (p2 - 0.5) * reach * way, gx, gy), k);
}`;
export const WATER_GLSL = /* glsl */`
uniform float uTime; uniform sampler2D uPool; uniform vec4 uPoolAt; uniform vec4 uFlow; uniform vec4 uRipple; uniform vec4 uScum; uniform vec4 uWet; uniform vec4 uDeep; uniform vec4 uMirror;
${DRIFT}
bool water() {
  if (uGhost > 1.5 || uShade > 0.5) return false;
  vec3 up = normalize(vN), eye = normalize(cameraPosition - vP); vec2 w = vec2(vP.x, -vP.y); vec4 cur = vec4(0.5, 0.5, 0.0, 1.0), b; vec2 way = vec2(0.0); float late = 0.0;
  if (uWet.x > 0.5) {
    cur = texture2D(map2, vUv * uFlow.x); way = cur.rg * 2.0 - 1.0; late = texture2D(map3, w * uFlow.w).g;
    b = drift(uBumpTex, w * uFlow.y, way, uTime / (uRipple.x * 2.0) + late, uRipple.y, 1.0);
  } else b = mix(texture2D(uBumpTex, vUv + uTime * vec2(0.013, 0.008)), texture2D(uBumpTex, vUv * 1.37 - uTime * vec2(0.009, 0.012)), 0.5);
  vec2 r = (b.xy * 2.0 - 1.0) * uRipple.z * (uWet.x > 0.5 ? length(way) + 0.1 : 1.0);
  // Ripples only tilt level water. On other slopes the surface keeps its own direction.
  vec3 N = abs(up.z) > 0.9 ? normalize(vec3(r.x, -r.y, 1.0) * vec3(1.0, 1.0, sign(up.z))) : up;
  vec3 light = uLit > 0.5 ? lightAt(vP, up) : vec3(uHdr > 0.5 ? 1.0 : 0.33), c = mix(uDeep.rgb, vec3(dot(uDeep.rgb, vec3(0.3, 0.59, 0.11))), 0.25) * mix(vec3(1.0), light * 0.8, uDeep.w); float solid = uWet.z;
  if (uWet.y > 0.5) {
    vec4 s = drift(map, w * uFlow.z + r * uScum.w, way, uTime / (uScum.x * 2.0) + late, uScum.y, uScum.z); float on = SCUM;
    c = mix(c, pow(s.rgb, vec3(2.2)) * light, on); solid = max(solid, on);
  }
  float F = 0.03 + 0.97 * pow(1.0 - clamp(dot(eye, normalize(mix(up, N, 0.25))), 0.0, 1.0), 5.0);
  if (uPoolAt.w > 0.5 && uWet.w > 0.5 && abs(vP.z - uPoolAt.z) < 1.0 && uHdr > 0.5) {
    vec2 at = gl_FragCoord.xy / uPoolAt.xy; at.y = 1.0 - at.y;
    vec4 bent = texture2D(uPool, clamp(at + r * b.a * uRipple.w * min(1.0, 700.0 / distance(cameraPosition, vP)), 0.002, 0.998)), still = texture2D(uPool, at);
    // A ripple beside a wall can bend the view past it, to the bright sky outside. The mirror has no opacity there, so the unbent picture is used.
    c = mix(c, mix(bent.rgb, still.rgb, step(bent.a + 0.02, still.a)) * uMirror.rgb, F); solid = max(solid, F);
  }
  float f = uFogAt.w > 0.5 ? fogged(vP) : 0.0; 
  if (uHdr > 0.5) { gl_FragColor = vec4(mix(c, uFogCol, f), solid); return true; }
  // While editing, you can still see what is under it.
  c *= 3.0; c = c * (1.0 + c * 0.12) / (1.0 + c * 0.55); c = pow(mix(c, uFogCol, f), vec3(1.0 / 2.2));
  c = mix(c, vec3(1.0, 0.42, 0.24) * (0.55 + 0.65 * dot(c, vec3(0.3, 0.5, 0.2))), uSel * 0.42); gl_FragColor = vec4(c, min(solid, 0.8)); return true;
}
`.replace('SCUM', 'mix(s.a * cur.a, clamp(s.a + cur.a - 1.0, 0.0, 1.0), 0.5)');

export const fieldUniforms = () => ({ uTime: WATER.uTime, uUndo: UNDO, uFlow: { value: new THREE.Vector4() }, uRipple: { value: new THREE.Vector4() }, uFlick: { value: new THREE.Vector3(1, 1, 1) } });
/** A flowing energy field, such as a fizzler, by the same sums as the game's own shader. It adds its glow to what is behind it. The pattern keeps its size in the world, and only the bounds are stretched over the brush.
 * `map` holds the ripples in its alpha, `map2` the currents, `map3` staggers them and `uBumpTex` holds the bounds: how strong the current is, a still glow, and how much of it all shows. uFlow: size of the ripples, currents and staggering, and 1 with bounds. uRipple: seconds per step, how far it goes, and sharpness. uFlick: its dimmest, its brightest, and seconds per flicker. */
export const FIELD_GLSL = /* glsl */`
uniform float uTime; uniform float uUndo; uniform vec4 uFlow; uniform vec4 uRipple; uniform vec3 uFlick;
/** The way the picture runs over the face. Straight ones are made exact, or the pattern would tremble far from the middle of the map. */
vec3 along(vec3 v) { v = normalize(v); vec3 a = abs(v); return max(a.x, max(a.y, a.z)) > 0.9995 ? sign(v) * step(vec3(0.5), a) : v; }
bool field() {
  if (uGhost > 1.5 || uShade > 0.5) return false;
  vec3 px = dFdx(vP), py = dFdy(vP); vec2 ux = dFdx(vUv), uy = dFdy(vUv); float turn = ux.x * uy.y - ux.y * uy.x < 0.0 ? -1.0 : 1.0;
  vec2 w = vec2(dot(vP, along((px * uy.y - py * ux.y) * turn)), dot(vP, along((py * ux.x - px * uy.x) * turn)));
  vec3 b = uFlow.w > 0.5 ? texture2D(uBumpTex, vUv).rgb : vec3(1.0, 0.0, 1.0); vec2 at = w * uFlow.x, way = (texture2D(map2, w * uFlow.y).rg * 2.0 - 1.0) * b.r * uRipple.y;
  float p1 = uTime / (2.0 * uRipple.x) + texture2D(map3, w * uFlow.z).g, p2 = p1 + 0.5, f1 = fract(p1), f2 = fract(p2); vec2 gx = dFdx(at), gy = dFdy(at);
  // Two copies drift along and take turns.
  float s = textureGrad(map, at + floor(p1) * 0.311 + (f1 - 0.5) * way, gx, gy).a * pow(abs(2.0 * f2 - 1.0), uRipple.z) + textureGrad(map, at + floor(p2) * 0.311 + 0.5 + (f2 - 0.5) * way, gx, gy).a * pow(abs(2.0 * f1 - 1.0), uRipple.z);
  float lit = (s + b.g) * b.b * mix(uFlick.x, uFlick.y, 0.5 + 0.5 * sin(fract(uTime / uFlick.z) * 6.2831853)); vec3 c = uColor.rgb * lit; if (uHdr > 0.5) c *= min(1.0, uUndo); if (uFogAt.w > 0.5) c *= 1.0 - fogged(vP);
  if (uHdr < 0.5) c = pow(c, vec3(1.0 / 2.2)); c = mix(c, vec3(1.0, 0.147, 0.047) * (0.1 + lit), uSel * 0.45); gl_FragColor = vec4(c, 1.0); return true;
}
`;

/** An energy field with its own colors, such as a laser field. `map2` drifts over the pattern, and `map3` makes it flicker. uFlow: brightness, drift per second, and the drifting layer's turn. */
export const LAYER_GLSL = /* glsl */`
uniform float uTime; uniform float uUndo; uniform vec4 uFlow;
bool field() {
  if (uGhost > 1.5 || uShade > 0.5) return false;
  float s = sin(uFlow.z), k = cos(uFlow.z), late = 0.03 * sin(uTime * 6.2831853 / 0.18) - 0.02; vec3 c = texture2D(map, vUv).rgb;
  c *= texture2D(map2, mat2(k, s, -s, k) * vUv + vec2(uTime * uFlow.y, 0.0)).rgb; c *= 2.0 * texture2D(map3, vUv + vec2(0.0, late)).rgb; c *= uFlow.x;
  c = mix(c, vec3(1.0, 0.42, 0.24) * (0.3 + dot(c, vec3(0.5))), uSel * 0.45); // The game never lets the exposure lift these.
  if (uHdr > 0.5) c = pow(max(c, 0.0), vec3(2.2)) * min(1.0, uUndo); if (uFogAt.w > 0.5) c *= 1.0 - fogged(vP); gl_FragColor = vec4(c, 1.0); return true;
}
`;

interface Level { z: number; min: [number, number]; max: [number, number] }
/** Draws what level water mirrors. One height at a time, as in the game: the nearest one below the view. */
export class Pond {
  private to = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }); private cam = new THREE.PerspectiveCamera(75, 1, 4, 60000);
  private key = ''; private levels: Level[] = []; private mats = new Set<THREE.Material>();
  constructor() { this.cam.up.set(0, 0, 1); }
  private find(root: THREE.Object3D, key: string) {
    if (key === this.key) return; this.key = key; this.levels = []; this.mats.clear(); const p = new THREE.Vector3(), n = new THREE.Vector3();
    root.traverse((o) => {
      const m = o as THREE.Mesh, k = m.material as THREE.Material | undefined; if (!m.isMesh || Array.isArray(m.material) || !k?.userData.water) return; this.mats.add(k);
      const at = m.geometry.getAttribute('position'), up = m.geometry.getAttribute('normal'); if (!at || !up || !k.userData.mirrors || (m as THREE.InstancedMesh).isInstancedMesh) return;
      for (let i = 0; i < at.count; i++) {
        if (n.fromBufferAttribute(up, i).transformDirection(m.matrixWorld).z < 0.99) continue; p.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld);
        let l = this.levels.find((x) => Math.abs(x.z - p.z) < 0.5); if (!l) this.levels.push(l = { z: p.z, min: [p.x, p.y], max: [p.x, p.y] });
        l.min[0] = Math.min(l.min[0], p.x); l.min[1] = Math.min(l.min[1], p.y); l.max[0] = Math.max(l.max[0], p.x); l.max[1] = Math.max(l.max[1], p.y);
      }
    });
  }
  /** Draws the mirrored picture for a view of `w` by `h` screen pixels. `behind` draws the sky first, and is told where the view is. */
  reflect(gl: THREE.WebGLRenderer, root: THREE.Object3D, v: Viewport, key: string, w: number, h: number, behind: (v: Viewport) => () => void) {
    this.find(root, key); const [x, y, z] = v.eye, at = WATER.uPoolAt.value; at.w = 0; if (!DRAWN.water) return; const W = Math.max(1, Math.round(w * DRAWN.water)), H = Math.max(1, Math.round(h * DRAWN.water));
    const far = (l: Level) => Math.hypot(Math.max(l.min[0] - x, 0, x - l.max[0]), Math.max(l.min[1] - y, 0, y - l.max[1]), z - l.z), l = this.levels.filter((q) => q.z < z - 1).sort((a, b) => far(a) - far(b))[0]; if (!l) return;
    if (this.to.width !== W || this.to.height !== H) this.to.setSize(W, H);
    // Seen from as far under the surface as the eye is above it. That picture is the mirror image upside down, so nothing has to be turned inside out.
    const f = v.forward, eye: Vec3 = [x, y, 2 * l.z - z], look: Vec3 = [f[0], f[1], -f[2]], c = this.cam, was = [...this.mats].map((m) => m.visible), hdr = HDR.value;
    const main = v.camera(false, true) as THREE.PerspectiveCamera; c.layers.mask = main.layers.mask; c.fov = main.fov; c.aspect = v.w / v.h; c.position.set(...eye); c.lookAt(eye[0] + look[0], eye[1] + look[1], eye[2] + look[2]); c.updateProjectionMatrix(); c.updateMatrixWorld();
    // Everything under the surface is cut off by tilting the near side of the view onto it.
    const cut = new THREE.Plane(new THREE.Vector3(0, 0, 1), 4 - l.z).applyMatrix4(c.matrixWorldInverse), k = new THREE.Vector4(cut.normal.x, cut.normal.y, cut.normal.z, cut.constant), e = c.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(k.x) + e[8]) / e[0], (Math.sign(k.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); k.multiplyScalar(2 / k.dot(q)); e[2] = k.x; e[6] = k.y; e[10] = k.z + 1; e[14] = k.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    for (const m of this.mats) m.visible = false; WATER.uPool.value = NOTHING; HDR.value = 1; gl.setRenderTarget(this.to); gl.setScissorTest(false); gl.setClearColor(0, 0); gl.clear();
    const done = behind(Object.create(v, { eye: { value: eye }, forward: { value: look } }) as Viewport), x2 = gl.getContext(); x2.colorMask(false, false, false, true); x2.clearColor(0, 0, 0, 0); x2.clear(x2.COLOR_BUFFER_BIT); x2.colorMask(true, true, true, true); gl.render(root, c); done();
    gl.setRenderTarget(null); HDR.value = hdr; [...this.mats].forEach((m, i) => { m.visible = was[i]; }); WATER.uPool.value = this.to.texture; at.set(w, h, l.z, 1);
  }
}
