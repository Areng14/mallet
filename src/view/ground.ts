import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { LAYER_EDIT } from './scene';

/** The grid drawn on a level plane in the 3D view. Lines closer together than a few pixels fade out, and so does the distance. */
export class Ground {
  private at = { value: new THREE.Vector3() }; private step = { value: 16 };
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uAt: this.at, uStep: this.step },
    vertexShader: 'uniform vec3 uAt; varying vec2 vP; void main() { vec2 p = uAt.xy + position.xy * 6000.0; vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, uAt.z, 1.0); }',
    fragmentShader: `uniform vec3 uAt; uniform float uStep; varying vec2 vP;
      float rule(float s) { vec2 q = vP / s, w = max(fwidth(q), vec2(1e-6)), d = abs(fract(q - 0.5) - 0.5) / w; vec2 l = clamp(1.0 - d, 0.0, 1.0) * (1.0 - smoothstep(0.08, 0.3, w)); return max(l.x, l.y); }
      void main() { float a = max(rule(uStep) * 0.3, rule(max(uStep * 8.0, 64.0)) * 0.6) * (1.0 - smoothstep(1500.0, 6000.0, distance(vP, uAt.xy))); if (a < 0.01) discard; gl_FragColor = vec4(vec3(0.62), a); }`,
  }));
  constructor() { this.mesh.frustumCulled = false; this.mesh.renderOrder = 15; this.mesh.layers.enable(LAYER_EDIT); }
  place(eye: Vec3, z: number, step: number) { this.at.value.set(eye[0], eye[1], z + 0.1); this.step.value = step; }
}
