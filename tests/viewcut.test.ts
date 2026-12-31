import * as THREE from 'three';
import { expect, test } from 'vitest';
import type { Vec3 } from '../src/core/math';
import { Viewport } from '../src/view/viewport';

test('a wall in front of the camera is cut off along its own face, and nothing moves', () => {
  const at = (v: Viewport, p: Vec3) => new THREE.Vector3(...p).project(v.camera()), v = new Viewport('3d'); v.w = 640; v.h = 400; v.eye = [0, 0, 50]; v.yaw = 20; v.pitch = 15; v.fov = 50;
  const seen: Vec3[] = [[100, 40, 0], [140, 90, 60], [600, 100, 0]], was = seen.map((p) => at(v, p)); v.cut = { n: [1, 0, 0], d: 100 };
  seen.forEach((p, i) => { const q = at(v, p); expect(q.x).toBeCloseTo(was[i].x, 5); expect(q.y).toBeCloseTo(was[i].y, 5); });
  // On the plane is the very start of what is drawn, wherever on it. Behind it is not drawn, and beyond it is.
  for (const p of [[100, 40, 0], [100, 0, 30], [100, 70, 60]] as Vec3[]) expect(at(v, p).z).toBeCloseTo(-1, 4);
  expect(at(v, [99, 40, 0]).z).toBeLessThan(-1); for (const p of [[101, 40, 0], [600, 100, 0], [5000, 900, 0]] as Vec3[]) { const z = at(v, p).z; expect(z).toBeGreaterThan(-1); expect(z).toBeLessThan(1); }
  v.cut = null; expect(at(v, [99, 40, 0]).z).toBeGreaterThan(-1);
});
