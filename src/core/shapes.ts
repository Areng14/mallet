import { add, type Box, boxCenter, boxSize, mul, type Vec3 } from './math';
import type { Solid } from './model';
import { hullSolid } from './solid';

export type Shape = 'box' | 'wedge' | 'cylinder' | 'spike' | 'sphere' | 'arch' | 'torus' | 'stairs' | 'surf' | 'polygon';
export const SHAPES: { id: Shape; name: string }[] = [
  { id: 'box', name: 'Box' }, { id: 'wedge', name: 'Wedge' }, { id: 'cylinder', name: 'Cylinder' }, { id: 'spike', name: 'Cone' },
  { id: 'sphere', name: 'Sphere' }, { id: 'arch', name: 'Arch' }, { id: 'torus', name: 'Ring' }, { id: 'stairs', name: 'Stairs' }, { id: 'surf', name: 'Surf ramp' }, { id: 'polygon', name: 'Polygon' }];
export interface ShapeOpts { sides: number; wall: number; arc: number; steps: number; facing: number; /** Where an arch begins, in degrees. */ from?: number; /** How much higher each arch piece sits than the one before. */ rise?: number; /** Puts the corners of round shapes on whole units. */ whole?: boolean }

const ROUND = new Set<Shape>(['cylinder', 'spike', 'sphere', 'arch', 'torus']);
/** `ax` is the axis a round shape goes along, and `dir` the way a cone points. */
export function buildShape(shape: Shape, box: Box, o: ShapeOpts, material: string, ax = 2, dir = 1): Solid[] {
  // Built standing up, then the axes are swapped around, which never mirrors it.
  const side = ROUND.has(shape) ? ax : 2, into = (p: Vec3): Vec3 => [p[(side + 1) % 3], p[(side + 2) % 3], p[side]], out3 = (p: Vec3): Vec3 => { const r: Vec3 = [0, 0, 0]; r[(side + 1) % 3] = p[0]; r[(side + 2) % 3] = p[1]; r[side] = p[2]; return r; };
  const b: Box = { min: into(box.min), max: into(box.max) };
  const c = boxCenter(b), h = mul(boxSize(b), 0.5), [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const fine = o.whole && ROUND.has(shape) && shape !== 'sphere' && shape !== 'torus' ? 1 : 1000, make = (p: Vec3[]) => { const s = hullSolid(p.map((q) => out3(q).map((v) => Math.round(v * fine) / fine) as Vec3), undefined, material); return s ? [s] : []; };
  const cube = (a: Vec3, e: Vec3): Vec3[] => { const r: Vec3[] = []; for (let i = 0; i < 8; i++) r.push([i & 1 ? e[0] : a[0], i & 2 ? e[1] : a[1], i & 4 ? e[2] : a[2]]); return r; };
  // Round shapes: with 4n sides, start half a step in so flat sides touch the box.
  const ring = (n: number, z: number, k = 1): Vec3[] => {
    const f = 1 / Math.cos(Math.PI / n), off = n % 4 === 0 ? 0.5 : 0, g = n % 4 === 0 ? f : 1;
    return Array.from({ length: n }, (_, i) => { const t = (i + off) / n * Math.PI * 2; return [c[0] + Math.cos(t) * h[0] * k * g, c[1] + Math.sin(t) * h[1] * k * g, z]; });
  };
  const turn = o.facing % 4;
  switch (shape) {
    // Drawn corner by corner instead.
    case 'polygon': return [];
    case 'box': return make(cube(b.min, b.max));
    case 'wedge': {
      const edge: Vec3[][] = [[[x1, y0, z1], [x1, y1, z1]], [[x0, y1, z1], [x1, y1, z1]], [[x0, y0, z1], [x0, y1, z1]], [[x0, y0, z1], [x1, y0, z1]]];
      return make([[x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x1, y1, z0], ...edge[turn]]);
    }
    // Two slopes that meet in a sharp top, which runs along the longer side.
    case 'surf': return make(h[0] >= h[1] ? [[x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x1, y1, z0], [x0, c[1], z1], [x1, c[1], z1]] : [[x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x1, y1, z0], [c[0], y0, z1], [c[0], y1, z1]]);
    case 'cylinder': return make([...ring(o.sides, z0), ...ring(o.sides, z1)]);
    case 'spike': return make([...ring(o.sides, dir < 0 ? z1 : z0), [c[0], c[1], dir < 0 ? z0 : z1]]);
    case 'sphere': {
      const n = Math.min(o.sides, 16), rows = Math.max(3, Math.round(n / 2)), p: Vec3[] = [[c[0], c[1], z0], [c[0], c[1], z1]];
      for (let i = 1; i < rows; i++) { const t = i / rows * Math.PI; p.push(...ring(n, c[2] - Math.cos(t) * h[2], Math.sin(t))); }
      return make(p);
    }
    case 'arch': {
      const out: Solid[] = [], w = Math.min(o.wall, h[0] - 1, h[1] - 1);
      const at = (i: number, r: number, z: number): Vec3 => { const t = ((o.from ?? 0) + i / o.sides * o.arc) * Math.PI / 180; return [c[0] + Math.cos(t) * (h[0] - r), c[1] + Math.sin(t) * (h[1] - r), z]; };
      for (let i = 0; i < o.sides; i++) out.push(...make([z0 + i * (o.rise ?? 0), z1 + i * (o.rise ?? 0)].flatMap((z) => [at(i, 0, z), at(i + 1, 0, z), at(i, w, z), at(i + 1, w, z)])));
      return out;
    }
    // A round tube bent into a circle, one piece for each side.
    case 'torus': {
      const out: Solid[] = [], w = Math.max(1, Math.min(o.wall, h[0] - 1, h[1] - 1)) / 2, n = 8;
      const slice = (i: number): Vec3[] => { const t = ((o.from ?? 0) + i / o.sides * o.arc) * Math.PI / 180; return Array.from({ length: n }, (_, k) => { const a = (k + 0.5) / n * Math.PI * 2, r = w + Math.cos(a) * w / Math.cos(Math.PI / n); return [c[0] + Math.cos(t) * (h[0] - r), c[1] + Math.sin(t) * (h[1] - r), c[2] + Math.sin(a) * h[2] / Math.cos(Math.PI / n)]; }); };
      for (let i = 0; i < o.sides; i++) out.push(...make([...slice(i), ...slice(i + 1)]));
      return out;
    }
    case 'stairs': {
      const out: Solid[] = [], ax = turn % 2, n = o.steps;
      for (let i = 0; i < n; i++) {
        const a: Vec3 = [...b.min], e: Vec3 = [...b.max], w = (b.max[ax] - b.min[ax]) / n, k = turn < 2 ? i : n - 1 - i;
        a[ax] = b.min[ax] + w * k; e[ax] = a[ax] + w; e[2] = z0 + (z1 - z0) * (i + 1) / n;
        out.push(...make(cube(a, e)));
      }
      return out;
    }
  }
}
export { add };
