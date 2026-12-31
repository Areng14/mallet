import * as THREE from 'three';

const PIXEL = (c: number[]) => { const t = new THREE.DataTexture(new Uint8Array(c), 1, 1); t.needsUpdate = true; return t; };
export const CLEAR = PIXEL([255, 255, 255, 255]); export const LEVEL = PIXEL([128, 128, 255, 255]);
/** The view without any glass in it, and where it sits on the screen: left, bottom, width and height in pixels. A width of 0 means there is none. */
export const BEHIND = { uBehind: { value: CLEAR as THREE.Texture }, uBehindAt: { value: new THREE.Vector4() } };
export const BEHIND_GLSL = /* glsl */`
uniform sampler2D uBehind; uniform vec4 uBehindAt;
/** What is behind this spot, moved by part of the screen and softened a little. */
vec4 behind(vec2 off, float soft) {
  vec2 at = (gl_FragCoord.xy - uBehindAt.xy) / uBehindAt.zw + off, px = soft * vec2(uBehindAt.w / uBehindAt.z, 1.0) * 0.0022; vec4 c = texture2D(uBehind, clamp(at, 0.001, 0.999)) * 0.28;
  for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398; c += texture2D(uBehind, clamp(at + vec2(cos(a), sin(a)) * px * (i % 2 == 0 ? 1.0 : 0.6), 0.001, 0.999)) * 0.09; } return c;
}
`;
/** uWarp: how far the relief moves the picture, how soft it is, 1 for a lit picture inside the glass, and how deep that is. `map` is the tint or that picture. */
export const GLASS_GLSL = BEHIND_GLSL + /* glsl */`
uniform vec4 uWarp; uniform vec3 uTintGlass;
bool glass() {
  if (uGhost > 1.5 || uShade > 0.5) return false;
  vec4 b = texture2D(uBumpTex, vUv); vec2 r = (b.xy * 2.0 - 1.0) * uWarp.x; vec3 c; float a = 1.0;
  if (uWarp.z > 0.5) {
    // The picture sits a little inside, so it shifts as you walk past.
    vec3 N = normalize(vN), I = normalize(cameraPosition - vP), p1 = dFdx(vP), p2 = dFdy(vP); vec2 t1 = dFdx(vUv), t2 = dFdy(vUv); float w = t1.x * t2.y - t2.x * t1.y; vec2 way = vec2(0.0);
    if (abs(w) > 1e-12) { vec3 T = normalize((p1 * t2.y - p2 * t1.y) * sign(w)), B = normalize((p2 * t1.x - p1 * t2.x) * sign(w)); way = vec2(dot(I, T), dot(I, B)) / max(0.35, abs(dot(I, N))); }
    c = pow(textureGrad(map, vUv + r - way * uWarp.w, t1, t2).rgb, vec3(2.2)) * uTintGlass;
  } else {
    vec3 tint = uTintGlass * pow(texture2D(map, vUv).rgb, vec3(2.2));
    if (uBehindAt.z < 1.0) { c = tint * 0.5; a = 0.3; }
    else { vec4 q = behind(r * b.a, uWarp.y); if (uHdr < 0.5) q.rgb = pow(max(q.rgb, 0.0), vec3(2.2)); c = mix(vec3(0.3), q.rgb, q.a) * tint; a = mix(0.3, 1.0, q.a); }
  }
  if (uEnvHow.x > 0.5 && uCubeHow.x > 0.5) {
    vec3 N0 = normalize(vN), I = normalize(vP - cameraPosition); if (dot(N0, I) > 0.0) N0 = -N0; vec3 N = relief(N0, b).xyz;
    c += roomSeen(vP, N0, reflect(I, N), vKin) * uEnvTint.rgb * (uEnvHow.x > 1.5 && uEnvHow.x < 2.5 ? b.a : 1.0) * mix(pow(1.0 - max(0.0, -dot(I, N0)), 5.0), 1.0, uEnvHow.w);
  }
  // What was behind already has its fog, so only the lit pictures get their own.
  if (uWarp.z > 0.5 && uFogAt.w > 0.5) c = mix(c, uFogCol, fogged(vP));
  if (uHdr < 0.5) { c = pow(max(c, 0.0), vec3(1.0 / 2.2)); c = mix(c, vec3(1.0, 0.42, 0.24) * (0.55 + 0.65 * dot(c, vec3(0.3, 0.5, 0.2))), uSel * 0.42); }
  gl_FragColor = vec4(c, a); return true;
}
`;
/** Takes the picture that glass bends. It costs one more drawing of the view, so it only happens while some is in sight. */
export class Panes {
  private to: THREE.WebGLRenderTarget | null = null; private key = ''; private list: THREE.Mesh[] = []; private mats = new Set<THREE.Material>(); private look = new THREE.Frustum(); private m = new THREE.Matrix4();
  private find(root: THREE.Object3D, key: string) {
    if (key === this.key) return; this.key = key; this.list = []; this.mats.clear();
    root.traverse((o) => { const k = (o as THREE.Mesh).material as THREE.Material | undefined; if ((o as THREE.Mesh).isMesh && !Array.isArray(k) && k?.userData.bends) { this.list.push(o as THREE.Mesh); this.mats.add(k); } });
  }
  private seen(cam: THREE.Camera) {
    this.look.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    return this.list.some((x) => { for (let o: THREE.Object3D | null = x; o; o = o.parent) if (!o.visible) return false; return cam.layers.test(x.layers) && (!x.frustumCulled || this.look.intersectsObject(x)); });
  }
  /** `x`, `y`, `w` and `h` are where the view goes, in screen pixels. `sky` draws what is far behind and returns how to put it back. */
  take(gl: THREE.WebGLRenderer, root: THREE.Object3D, cam: THREE.Camera, key: string, x: number, y: number, w: number, h: number, sky: () => () => void) {
    this.off(); this.find(root, key); if (!this.list.length || !this.seen(cam)) return;
    if (!this.to) this.to = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }); else if (this.to.width !== w || this.to.height !== h) this.to.setSize(w, h);
    const was = [...this.mats].map((m) => m.visible); for (const m of this.mats) m.visible = false;
    gl.setRenderTarget(this.to); gl.setScissorTest(false); gl.setClearColor(0, 0); gl.clear(); const done = sky(); gl.render(root, cam); done(); gl.setRenderTarget(null); gl.setScissorTest(true);
    [...this.mats].forEach((m, i) => { m.visible = was[i]; }); BEHIND.uBehind.value = this.to.texture; BEHIND.uBehindAt.value.set(x, y, w, h);
  }
  off() { BEHIND.uBehindAt.value.set(0, 0, 0, 0); BEHIND.uBehind.value = CLEAR; }
}
