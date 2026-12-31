import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { HDR } from './film';
import { DRAWN } from './quality';
import { Viewport } from './viewport';

const MOST = 64, blank = () => { const t = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1); t.needsUpdate = true; return t; };
const NONE = blank();
/** What env_cubemaps see: six pictures each, stacked in one texture. Shared by every material. */
export const CUBES = { uCubes: { value: NONE as THREE.Texture }, uCubeAt: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, uCubeHow: { value: new THREE.Vector2(0, 32) } };
export const CUBES_GLSL = /* glsl */`
uniform highp sampler2DArray uCubes; uniform vec4 uCubeAt[${MOST}]; uniform vec2 uCubeHow;
vec3 cubeSee(int k, vec3 R) {
  vec3 m = abs(R); float f, z; vec2 e;
  if (m.x >= m.y && m.x >= m.z) { z = m.x; f = R.x > 0.0 ? 0.0 : 1.0; e = vec2(R.x > 0.0 ? -R.y : R.y, R.z); }
  else if (m.y >= m.z) { z = m.y; f = R.y > 0.0 ? 2.0 : 3.0; e = vec2(R.y > 0.0 ? R.x : -R.x, R.z); }
  else { z = m.z; f = R.z > 0.0 ? 4.0 : 5.0; e = vec2(-R.y, R.z > 0.0 ? -R.x : R.x); }
  return textureLod(uCubes, vec3(e / z * (uCubeHow.y - 1.0) / uCubeHow.y * 0.5 + 0.5, float(k * 6) + f), 0.0).rgb;
}
/** The nearest cubemap in front of a wall, or the nearest of all on a model. Where two are as near they are mixed. */
vec3 roomSeen(vec3 P, vec3 N, vec3 R, float model) {
  int n = int(uCubeHow.x + 0.5), a = 0, b = 0; float d = 1e18, e = 1e18;
  for (int i = 0; i < n; i++) { vec3 v = uCubeAt[i].xyz - P; float l = length(v); if (model < 0.5 && dot(v, N) < 0.0) l += 100000.0; if (l < d) { e = d; b = a; d = l; a = i; } else if (l < e) { e = l; b = i; } }
  vec3 c = cubeSee(a, R); if (n < 2) return c;
  float k = 0.5 + 0.5 * clamp((e - d) / (0.1 * (e + d) + 0.01), 0.0, 1.0); return k > 0.995 ? c : mix(cubeSee(b, R), c, k);
}
`;
const WAYS = [[0, 0], [180, 0], [90, 0], [270, 0], [0, -89.95], [0, 89.95]];

/** Draws what every env_cubemap in the map sees, a few pictures at a time. */
export class Mirrors {
  private to: THREE.WebGLArrayRenderTarget | null = null; private spots: Vec3[] = []; private at = 0; private stamp = ''; private since = 0; private probe = new Viewport('3d');
  /** True while there are pictures left to draw. `draw` draws the room for one of them. */
  step(gl: THREE.WebGLRenderer, eye: Vec3, spots: { at: Vec3; size: number }[], stamp: string, now: number, draw: (v: Viewport) => void): boolean {
    if (!spots.length) { CUBES.uCubeHow.value.x = 0; this.stamp = ''; return false; }
    stamp += '|' + DRAWN.shine; if (stamp !== this.stamp) { this.stamp = stamp; this.since = now; this.at = -1; }
    if (this.at < 0) {
      // Edits come in bursts, so the last pictures stay up until things settle.
      if (now - this.since < 350 && CUBES.uCubeHow.value.x) return true;
      const far = (p: Vec3) => Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]), list = [...spots].sort((a, b) => far(a.at) - far(b.at)).slice(0, Math.min(MOST, Math.floor(gl.capabilities.maxTextureSize ? 2048 / 6 : 40)));
      const size = Math.min(DRAWN.shine, Math.max(32, ...list.map((s) => (s.size ? 2 ** (s.size - 1) : 32)))), same = this.to && this.to.width === size && this.to.depth === list.length * 6 && list.every((s, i) => this.spots[i]?.join() === s.at.join());
      if (!same) { CUBES.uCubes.value = NONE; CUBES.uCubeHow.value.x = 0; this.to?.dispose(); this.to = new THREE.WebGLArrayRenderTarget(size, size, list.length * 6, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); this.spots = list.map((s) => [...s.at] as Vec3); }
      this.at = 0;
    }
    const all = this.spots.length * 6; if (this.at >= all || !this.to) return false;
    const how = CUBES.uCubeHow.value, was = how.x, fov = Viewport.fov, hdr = HDR.value, v = this.probe, size = this.to.width; how.x = 0; CUBES.uCubes.value = NONE; HDR.value = 1; Viewport.fov = Math.atan(size / (size - 1)) * 360 / Math.PI; v.w = v.h = size;
    try { for (let i = 0; i < 6 && this.at < all; i++, this.at++) { const k = this.at % 6; v.eye = this.spots[(this.at - k) / 6]; [v.yaw, v.pitch] = WAYS[k]; gl.setRenderTarget(this.to, this.at); gl.setScissorTest(false); gl.setClearColor(0, 1); gl.clear(); draw(v); } }
    finally { Viewport.fov = fov; HDR.value = hdr; gl.setRenderTarget(null); CUBES.uCubes.value = this.to.texture; }
    const ready = Math.max(was, Math.floor(this.at / 6)); this.spots.slice(0, ready).forEach((p, i) => CUBES.uCubeAt.value[i].set(...p, 0)); how.set(ready, size);
    return this.at < all;
  }
}
