import * as THREE from 'three';
import { add, type Box, boxCenter, boxSize, cross, dot, len, mul, norm, sub, type Vec3 } from '../core/math';
import { LAYER_2D, LAYER_3D, LAYER_GAME } from './scene';

export type ViewKind = '3d' | 'top' | 'front' | 'side';
export const VIEW_NAMES: Record<ViewKind, string> = { '3d': '3D', top: 'Top', front: 'Front', side: 'Side' };
/** Screen right, screen up and depth axis of each flat view. */
const AXES = { top: [0, 1, 2], front: [1, 2, 0], side: [0, 2, 1] } as const;

/** Tilts the near plane of a camera onto a plane whose far side stays. */
function slant(c: THREE.PerspectiveCamera, { n, d }: { n: Vec3; d: number }) {
  c.matrixWorldInverse.copy(c.matrixWorld).invert(); const p = new THREE.Plane(new THREE.Vector3(...n), -d).applyMatrix4(c.matrixWorldInverse), e = c.projectionMatrix.elements, q = new THREE.Vector4(p.normal.x, p.normal.y, p.normal.z, p.constant); if (p.constant >= -1) return;
  const far = new THREE.Vector4((Math.sign(q.x) + e[8]) / e[0], (Math.sign(q.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); q.multiplyScalar(2 / q.dot(far)); e[2] = q.x; e[6] = q.y; e[10] = q.z + 1; e[14] = q.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
}
export class Viewport {
  /** Top to bottom, in degrees. */
  static fov = 75; /** How far 3D views draw, in units. */ static far = 60000;
  x = 0; y = 0; w = 1; h = 1;
  eye: Vec3 = [-384, -512, 384]; yaw = 52; pitch = 28;
  center: Vec3 = [0, 0, 0]; zoom = 0.5;
  private persp = new THREE.PerspectiveCamera(75, 1, 4, 60000);
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -200000, 200000);
  /** How this view is shaded, when it differs from the usual. */ shade: string | null = null;
  /** Top to bottom in degrees, when it is not the usual. */ fov: number | null = null;
  /** Which way is up in its picture, for a camera that is rolled over. */ tilt: Vec3 | null = null;
  /** Nothing on the near side of this plane is drawn. It has to be in front of the camera. */ cut: { n: Vec3; d: number } | null = null;
  constructor(public kind: ViewKind) {
    this.persp.up.set(0, 0, 1); this.persp.layers.enable(LAYER_3D);
    this.ortho.layers.enable(LAYER_2D);
  }
  get fovNow() { return this.fov ?? Viewport.fov; }
  get flat() { return this.kind !== '3d'; }
  get axes(): readonly [number, number, number] { return this.kind === '3d' ? AXES.top : AXES[this.kind]; }
  get forward(): Vec3 {
    if (this.kind === 'top') return [0, 0, -1];
    if (this.kind === 'front') return [-1, 0, 0];
    if (this.kind === 'side') return [0, 1, 0];
    const p = this.pitch * Math.PI / 180, y = this.yaw * Math.PI / 180;
    return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
  }
  get right(): Vec3 { return norm(cross(this.forward, [0, 0, 1])); }
  get up(): Vec3 { return cross(this.right, this.forward); }
  camera(wire = false, game = false): THREE.Camera {
    if (this.kind === '3d') {
      const c = this.persp;
      if (wire) { c.layers.enable(LAYER_2D); c.layers.disable(LAYER_3D); } else { c.layers.enable(LAYER_3D); c.layers.disable(LAYER_2D); }
      if (game) c.layers.set(LAYER_GAME); else c.layers.enable(0);
      c.far = Viewport.far; c.fov = this.fovNow; c.aspect = this.w / this.h; c.position.set(...this.eye); c.up.set(...(this.tilt ?? [0, 0, 1] as Vec3)); c.lookAt(...add(this.eye, this.forward)); c.updateProjectionMatrix(); c.updateMatrixWorld(); if (this.cut) slant(c, this.cut);
      return c;
    }
    const o = this.ortho, a = this.w / 2 / this.zoom, b = this.h / 2 / this.zoom;
    o.left = -a; o.right = a; o.top = b; o.bottom = -b;
    o.position.set(...this.center); o.up.set(...(this.kind === 'top' ? [0, 1, 0] as Vec3 : [0, 0, 1] as Vec3)); o.lookAt(...add(this.center, this.forward)); o.updateProjectionMatrix(); o.updateMatrixWorld();
    return o;
  }
  private get focal() { return this.h / 2 / Math.tan(this.fovNow * Math.PI / 360); }
  /** World point to pixels inside this view. Null when behind the camera. */
  project(p: Vec3): [number, number] | null {
    if (this.flat) { const [r, u] = this.axes; return [this.w / 2 + (p[r] - this.center[r]) * this.zoom, this.h / 2 - (p[u] - this.center[u]) * this.zoom]; }
    const d = sub(p, this.eye), z = dot(d, this.forward);
    if (z < 1) return null;
    return [this.w / 2 + dot(d, this.right) / z * this.focal, this.h / 2 - dot(d, this.up) / z * this.focal];
  }
  /** Projects a line, trimmed to the part in front of the camera. */
  projectLine(a: Vec3, b: Vec3): [number, number, number, number] | null {
    if (!this.flat) {
      const f = this.forward, za = dot(sub(a, this.eye), f), zb = dot(sub(b, this.eye), f);
      if (za < 2 && zb < 2) return null;
      if (za < 2) a = add(a, mul(sub(b, a), (2 - za) / (zb - za))); else if (zb < 2) b = add(b, mul(sub(a, b), (2 - zb) / (za - zb)));
    }
    const p = this.project(a), q = this.project(b);
    return p && q ? [...p, ...q] : null;
  }
  /** World point under a pixel. Flat views only; the depth coordinate is taken from `keep`. */
  unproject(x: number, y: number, keep: Vec3 = [0, 0, 0]): Vec3 {
    const [r, u] = this.axes, o: Vec3 = [...keep];
    o[r] = this.center[r] + (x - this.w / 2) / this.zoom; o[u] = this.center[u] - (y - this.h / 2) / this.zoom;
    return o;
  }
  ray(x: number, y: number): { o: Vec3; d: Vec3 } {
    if (this.flat) return { o: sub(this.unproject(x, y), mul(this.forward, 1e5)), d: this.forward };
    return { o: this.eye, d: norm(add(this.forward, add(mul(this.right, (x - this.w / 2) / this.focal), mul(this.up, -(y - this.h / 2) / this.focal)))) };
  }
  /** World size of one pixel at a point. */
  pixel(p: Vec3): number { return this.flat ? 1 / this.zoom : Math.max(1, dot(sub(p, this.eye), this.forward)) / this.focal; }
  frame(b: Box) {
    const c = boxCenter(b), s = boxSize(b);
    if (this.flat) { const [r, u] = this.axes; this.center = c; this.zoom = Math.min(2, Math.max(0.01, Math.min(this.w / (s[r] + 32), this.h / (s[u] + 32)) * 0.8)); } else this.eye = sub(c, mul(this.forward, Math.max(140, len(s) * 0.5 + 48) * 1.5));
  }
  zoomAt(x: number, y: number, k: number) {
    const before = this.unproject(x, y, this.center);
    this.zoom = Math.min(64, Math.max(0.005, this.zoom * k));
    this.center = add(this.center, sub(before, this.unproject(x, y, this.center)));
  }
}
export function closestOnAxis(o: Vec3, d: Vec3, p: Vec3, axis: Vec3): number {
  const w = sub(p, o), b = dot(d, axis), den = 1 - b * b;
  return Math.abs(den) < 1e-6 ? 0 : (b * dot(d, w) - dot(axis, w)) / den;
}
export function rayPlane(o: Vec3, d: Vec3, n: Vec3, dist: number): Vec3 | null {
  const k = dot(n, d);
  if (Math.abs(k) < 1e-6) return null;
  const t = (dist - dot(n, o)) / k;
  return t > 0 ? add(o, mul(d, t)) : null;
}
