import * as THREE from 'three';
import { dispPoints, dispTris } from '../core/disp';
import { dot, mul, sub, type Vec3 } from '../core/math';
import type { Solid } from '../core/model';
import { geoOf } from '../core/solid';

/** Squares as big as each lighting sample, laid over every face. Small ones are orange, large ones blue. */
export class LuxGrid {
  readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    vertexShader: 'attribute vec3 lux; varying vec3 vL; varying vec3 vN; void main() { vL = lux; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vL; varying vec3 vN;
      void main() { vec2 q = vL.xy, w = max(fwidth(q), vec2(1e-6)), g = 1.0 - clamp(abs(fract(q - 0.5) - 0.5) / w, 0.0, 1.0); float far = smoothstep(0.35, 0.9, max(w.x, w.y)), check = mod(floor(q.x) + floor(q.y), 2.0);
        float k = clamp((log2(vL.z) - 1.0) / 6.0, 0.0, 1.0); vec3 c = k < 0.5 ? mix(vec3(1.0, 0.42, 0.18), vec3(0.72, 0.72, 0.70), k * 2.0) : mix(vec3(0.72, 0.72, 0.70), vec3(0.25, 0.5, 0.95), k * 2.0 - 1.0);
        float shade = 0.72 + 0.28 * abs(dot(normalize(vN), normalize(vec3(0.3, 0.5, 0.8)))); c *= shade * mix(mix(0.82, 1.0, check), 0.91, far); c = mix(c, vec3(0.08), max(g.x, g.y) * (1.0 - far) * 0.75); gl_FragColor = vec4(c, 1.0); }`,
  }));
  private made = '';
  constructor() { this.mesh.frustumCulled = false; }
  update(key: string, solids: () => Iterable<Solid>) {
    if (key === this.made) return; this.made = key;
    const pos: number[] = [], nor: number[] = [], lux: number[] = [];
    for (const s of solids()) {
      const g = geoOf(s), land = s.sides.some((x) => x.disp); if (!g.valid) continue;
      s.sides.forEach((x, i) => {
        const f = g.faces[i], n = g.planes[i].n, m = Math.max(1, x.lightmap || 16); if (f.length < 3 || (land && !x.disp) || /^tools[\\/]/i.test(x.material)) return;
        const put = (p: Vec3, q: Vec3) => { pos.push(...p); nor.push(...n); lux.push((dot(q, x.u.axis) + x.u.shift * x.u.scale) / m, (dot(q, x.v.axis) + x.v.shift * x.v.scale) / m, m); };
        if (x.disp && f.length === 4) { const p = dispPoints(x.disp, f, n), flat = p.map((q) => sub(q, mul(n, dot(n, q) - g.planes[i].d))); for (const t of dispTris(x.disp.power)) put(p[t], flat[t]); return; }
        for (let k = 2; k < f.length; k++) for (const p of [f[0], f[k - 1], f[k]]) put(p, p);
      });
    }
    this.mesh.geometry.dispose(); const b = this.mesh.geometry = new THREE.BufferGeometry();
    for (const [k, v] of [['position', pos], ['normal', nor], ['lux', lux]] as const) b.setAttribute(k, new THREE.Float32BufferAttribute(v, 3));
  }
}
