import * as THREE from 'three';
import { dist, type Vec3 } from '../core/math';
import { LIGHT, LIGHT_GLSL } from './lights';
import { Viewport } from './viewport';
import { DRAWN } from './quality';

/** 1 while a view keeps real light values for the exposure step. Shared by every material. */
/** For things that add light. Leaves how see-through the picture is alone, or a dark edge would show where nothing is behind. */
export const GLOW = { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;
export const HDR = { value: 0 };
/** Undoes the exposure for things that are not part of the map's light, such as the icons of lights. */
export const UNDO = { value: 1 };
/** Teaches three's own materials, which work in screen colors, to hand over light values. */
export function filmed<T extends THREE.Material>(m: T, icon = false): T {
  m.onBeforeCompile = (s) => { s.uniforms.uHdr = HDR; s.uniforms.uUndo = icon ? UNDO : { value: 1 }; s.fragmentShader = 'uniform float uHdr; uniform float uUndo;\n' + s.fragmentShader.replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\nif (uHdr > 0.5) gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.0), vec3(2.2)) * uUndo;'); };
  m.customProgramCacheKey = () => 'filmed'; return m;
}
/** Lights an icon or an entity's box with the light that reaches the place where it stands. It has no surface to
 *  speak of, so light counts from every side. Whatever is selected is drawn after the exposure, at full brightness. */
export function inRoom<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, LIGHT, { uHdr: HDR });
    s.vertexShader = `uniform float uHdr; varying vec3 vRoom;\n${LIGHT_GLSL}\n` + s.vertexShader.replace('void main() {', `void main() {
  vRoom = vec3(1.0);
  if (uHdr > 0.5 && uLit > 0.5) {
    vec3 at = (modelMatrix * vec4(${m instanceof THREE.SpriteMaterial ? '0.0, 0.0, 0.0' : 'position'}, 1.0)).xyz; isModel = 1.0;
    vRoom = (lightAt(at, vec3(1.0, 0.0, 0.0)) + lightAt(at, vec3(-1.0, 0.0, 0.0)) + lightAt(at, vec3(0.0, 1.0, 0.0)) + lightAt(at, vec3(0.0, -1.0, 0.0)) + lightAt(at, vec3(0.0, 0.0, 1.0)) + lightAt(at, vec3(0.0, 0.0, -1.0))) / 3.0;
  }`);
    s.fragmentShader = 'uniform float uHdr; varying vec3 vRoom;\n' + s.fragmentShader.replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\nif (uHdr > 0.5) gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.0), vec3(2.2)) * vRoom;');
  };
  m.customProgramCacheKey = () => 'inRoom' + m.type; return m;
}
/** How a map asks to be exposed. The numbers are the game's own defaults. */
export interface Exposure { min: number; max: number; bright: number; target: number; average: number; bloom: number; /** Held at this instead of adjusting. */ fixed: number | null; /** How fast the eyes adjust, 1 being the usual. */ rate: number }
export const EXPOSURE: Exposure = { min: 0.5, max: 2, bright: 2, target: 60, average: 3, bloom: 1, fixed: null, rate: 1 };

const VERT = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
/** Which ways the light is measured, as yaw and pitch, and how many dots across each picture is. */
const WAYS = [[0, 0], [90, 0], [180, 0], [270, 0], [0, 89], [0, -89]], TILE = 24, MW = TILE * WAYS.length, MH = TILE;
const NO_TABLE = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1); NO_TABLE.needsUpdate = true;
const pass = (frag: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: 'varying vec2 vUv; uniform sampler2D uFrom; uniform vec2 uPx;\n' + frag, uniforms: { uFrom: { value: null }, uPx: { value: new THREE.Vector2() }, ...uniforms }, depthTest: false, depthWrite: false, blending: THREE.NoBlending });

/** Shows a view the way the game does: eyes that adjust to the light, and a glow around bright things. */
export class Film {
  private full: THREE.WebGLRenderTarget | null = null; private small = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
  private meter = new THREE.WebGLRenderTarget(MW, MH, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private scene = new THREE.Scene(); private cam = new THREE.Camera(); private quad: THREE.Mesh; private reading = false; private jump = true;
  exposure = 1; private want = 1;
  private shrink = pass('uniform float uGain; uniform float uBloom; void main() { vec3 c = vec3(0.0); for (int y = -1; y <= 1; y += 2) for (int x = -1; x <= 1; x += 2) c += min(texture2D(uFrom, vUv + vec2(x, y) * uPx).rgb * uGain, vec3(4.0)); c *= 0.25; if (uBloom > 0.5) c *= pow(clamp(dot(c, vec3(0.3, 0.59, 0.11)), 0.0, 1.0), 1.5); gl_FragColor = vec4(c, 1.0); }', { uGain: { value: 1 }, uBloom: { value: 0 } });
  private blur = pass('void main() { vec3 c = texture2D(uFrom, vUv).rgb * 0.1964; for (int i = 1; i <= 4; i++) { float w = i == 1 ? 0.1747 : i == 2 ? 0.1210 : i == 3 ? 0.0656 : 0.0278; vec2 d = uPx * (float(i) * 2.0 - 0.5); c += (texture2D(uFrom, vUv + d).rgb + texture2D(uFrom, vUv - d).rgb) * w; } gl_FragColor = vec4(c, 1.0); }', {});
  private show = pass(`uniform highp sampler3D uTable; uniform float uGrade; uniform sampler2D uGlow; uniform float uGain; uniform float uBloom;
void main() {
  vec4 s = texture2D(uFrom, vUv); vec3 c = s.rgb * uGain + texture2D(uGlow, vUv).rgb * uBloom;
  c = mix(12.92 * c, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  if (uGrade > 0.0) { c = clamp(c, 0.0, 1.0); c = mix(c, texture(uTable, c * 31.0 / 32.0 + 0.5 / 32.0).rgb, uGrade); }
  gl_FragColor = vec4(c, s.a);
}`, { uTable: { value: NO_TABLE }, uGrade: { value: 0 }, uGlow: { value: null }, uGain: { value: 1 }, uBloom: { value: 0 } });
  constructor(private redraw: () => void) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, this.show); this.quad.frustumCulled = false; this.scene.add(this.quad);
  }
  private spot: Vec3 = [0, 0, 0]; private stamp = ''; private left = 0; private probe = new Viewport('3d');
  /** Measures the light all around the camera, one direction per picture. Turning the camera alone changes nothing, so the brightness holds still while you look around. */
  measure(gl: THREE.WebGLRenderer, eye: Vec3, stamp: string, e: Exposure, draw: (v: Viewport) => void) {
    stamp += `|${e.min} ${e.max} ${e.bright} ${e.target} ${e.average} ${e.fixed}`;
    if (!this.left && !this.reading && (stamp !== this.stamp || dist(eye, this.spot) > 64)) { this.stamp = stamp; this.spot = [...eye]; this.left = WAYS.length; }
    if (this.left) {
      const i = WAYS.length - this.left--, v = this.probe, fov = Viewport.fov, hdr = HDR.value; [v.yaw, v.pitch] = WAYS[i]; v.eye = this.spot; v.w = v.h = TILE;
      this.meter.viewport.set(i * TILE, 0, TILE, TILE); this.meter.scissor.set(i * TILE, 0, TILE, TILE); this.meter.scissorTest = true;
      gl.setRenderTarget(this.meter); gl.setClearColor(0, 0); gl.clear(); HDR.value = 1; Viewport.fov = 90;
      try { draw(v); } finally { Viewport.fov = fov; HDR.value = hdr; gl.setRenderTarget(null); }
      if (this.left) this.redraw(); else this.read(gl, e);
    }
  }
  /** Another map or view: take the new exposure at once instead of easing into it. */
  reset() { this.jump = true; this.stamp = ''; }
  /** Turns a picture of light into one of plain colors, without adjusting eyes or glow. */
  develop(gl: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
    const u = this.show.uniforms; u.uGain.value = 1; u.uBloom.value = 0; u.uGrade.value = 0; u.uTable.value = NO_TABLE; u.uGlow.value = this.small[1].texture; u.uFrom.value = from.texture; this.quad.material = this.show; gl.setRenderTarget(to); gl.render(this.scene, this.cam);
  }
  /** Starts collecting a view of `w` by `h` screen pixels. */
  begin(gl: THREE.WebGLRenderer, w: number, h: number) {
    if (!this.full || this.full.width !== w || this.full.height !== h || this.full.samples !== DRAWN.samples) {
      this.full?.dispose(); this.full = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: DRAWN.samples });
      for (const t of this.small) t.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
    }
    gl.setRenderTarget(this.full); gl.setScissorTest(false); gl.setClearColor(0, 0); gl.clear(); HDR.value = 1; UNDO.value = 1 / this.exposure;
  }
  /** Puts the view on screen. `x`, `y`, `w` and `h` are where, as the renderer counts. */
  end(gl: THREE.WebGLRenderer, x: number, y: number, w: number, h: number, e: Exposure, grade: { table: THREE.Data3DTexture; weight: number } | null = null) {
    HDR.value = 0; const f = this.full!, [a, b] = this.small, go = (m: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, px: number, py: number, to: THREE.WebGLRenderTarget | null) => { m.uniforms.uFrom.value = from.texture; m.uniforms.uPx.value.set(px, py); this.quad.material = m; gl.setRenderTarget(to); gl.render(this.scene, this.cam); };
    this.shrink.uniforms.uGain.value = this.exposure; this.shrink.uniforms.uBloom.value = 1; go(this.shrink, f, 1 / f.width, 1 / f.height, a);
    for (let i = 0; i < 2; i++) { go(this.blur, a, (1 + i) / a.width, 0, b); go(this.blur, b, 0, (1 + i) / a.height, a); }
    gl.setRenderTarget(null); gl.setScissorTest(true); gl.setViewport(x, y, w, h); gl.setScissor(x, y, w, h);
    const u = this.show.uniforms; u.uGlow.value = a.texture; u.uGain.value = this.exposure; u.uBloom.value = e.bloom * 0.12; u.uTable.value = grade?.table ?? NO_TABLE; u.uGrade.value = grade?.weight ?? 0; go(this.show, f, 0, 0, null);
    if (this.exposure !== this.want) { this.exposure = Math.abs(this.want / this.exposure - 1) < 0.01 ? this.want : this.exposure + (this.want - this.exposure) * Math.min(1, 0.12 * Math.max(0.05, e.rate)); this.redraw(); }
  }
  /** The game's rule: the brightest few percent of the picture should sit at a set brightness, and the whole picture not below another. Each direction gets its own answer, and the picture uses the middle of them. */
  private read(gl: THREE.WebGLRenderer, e: Exposure) {
    const px = new Float32Array(MW * MH * 4); this.reading = true;
    void gl.readRenderTargetPixelsAsync(this.meter, 0, 0, MW, MH, px).then(() => {
      this.reading = false; let all = 0;
      for (let w = 0; w < WAYS.length; w++) {
        const l = new Float32Array(TILE * TILE); let sum = 0; for (let i = 0; i < l.length; i++) { const k = (Math.floor(i / TILE) * MW + w * TILE + i % TILE) * 4; sum += l[i] = Math.min(4, px[k] * 0.299 + px[k + 1] * 0.587 + px[k + 2] * 0.114); }
        l.sort(); const top = l[Math.floor(l.length * (1 - e.bright / 100))], want = Math.max(e.target / 100 / Math.max(1e-4, top), e.average / 100 / Math.max(1e-4, sum / l.length));
        all += Math.log(Math.min(e.max, Math.max(e.min, want)));
      }
      this.want = e.fixed ?? Math.exp(all / WAYS.length);
      if (this.jump) this.exposure = this.want; this.jump = false; this.redraw();
    }).catch(() => { this.reading = false; });
  }
}
