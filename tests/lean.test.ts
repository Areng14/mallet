import { expect, test } from 'vitest';
import { dispPoints } from '../src/core/disp';
import { cross, dot, sub, type Vec3 } from '../src/core/math';
import type { Solid } from '../src/core/model';
import { geoOf } from '../src/core/solid';
import { dab, ground, leans, type Sculpt, withPoints } from '../src/core/terrain';

const face = (s: Solid) => { const i = s.sides.findIndex((x) => x.disp), g = geoOf(s); return { i, d: s.sides[i].disp!, poly: g.faces[i], n: g.planes[i].n }; };
const pts = (s: Solid) => { const f = face(s); return dispPoints(f.d, f.poly, f.n); };
const land = (f: (p: Vec3) => number) => ground([0, 0, 0], [1024, 512, 0], 0, 'x/y', 0.25).map((s, k) => { const q = face(s), p = pts(s).map((v) => [v[0], v[1], f(v)] as Vec3); return { ...s, uid: k + 1, sides: s.sides.map((x, i) => (i === q.i ? { ...x, disp: withPoints(q.d, q.poly, q.n, p) } : x)) }; });
const press = (l: Solid[], at: Vec3, mode: Sculpt, strength = 10, radius = 200, lean = leans(l)) => l.map((s) => { const f = face(s); return { ...s, sides: s.sides.map((x, i) => (i === f.i ? dab(x, f.poly, f.n, { at, radius, strength, mode, level: [0, 0, 0], lean: lean.get(`${s.uid}:${i}`) }) : x)) }; });
const seam = (l: Solid[]) => { const [a, b] = l.map((s, k) => { const w = Math.sqrt(pts(s).length); return pts(s).filter((_, i) => { const r = Math.floor(i / w), c = i % w; return (r === 0 || c === 0 || r === w - 1 || c === w - 1) && Math.abs(pts(base[k])[i][0] - 512) < 0.5; }).sort((x, y) => x[1] - y[1]); }); return Math.max(...a.map((p, i) => Math.hypot(...sub(p, b[i])))); };
let base: Solid[] = [];
/** How many bits of ground are turned over. */
const over = (s: Solid) => { const p = pts(s), w = Math.sqrt(p.length); let n = 0; const sign = (() => { const q = pts(base[0]); return Math.sign(cross(sub(q[1], q[0]), sub(q[w], q[0]))[2]); })(); for (let r = 0; r < w - 1; r++) for (let c = 0; c < w - 1; c++) { const i = r * w + c; if (cross(sub(p[i + 1], p[i]), sub(p[i + w], p[i]))[2] * sign < -1) n++; } return n; };

test('flat ground goes straight up, as before', () => {
  base = land(() => 0); const now = press(base, [256, 256, 0], 'raise'); pts(now[0]).forEach((p, i) => { const q = pts(base[0])[i]; expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeLessThan(1e-6); });
  expect(Math.max(...pts(now[0]).map((p) => p[2]))).toBeCloseTo(10, 1);
});
test('a slope is pulled out of the slope and pushed into it', () => {
  base = land((p) => p[0] / 2); const up: Vec3 = [-1 / Math.hypot(1, 2), 0, 2 / Math.hypot(1, 2)];
  for (const [mode, way] of [['raise', 1], ['lower', -1]] as const) {
    const now = press(base, [256, 256, 128], mode); let moved = 0;
    pts(now[0]).forEach((p, i) => { const v = sub(p, pts(base[0])[i]), l = Math.hypot(...v); if (l > 0.5) { moved++; expect(dot(v, up) / l * way).toBeGreaterThan(0.999); } }); expect(moved).toBeGreaterThan(3);
  }
});
test('pieces side by side stay together on uneven ground', () => { base = land((p) => 60 * Math.sin(p[0] / 90) + 40 * Math.cos(p[1] / 70)); expect(seam(base)).toBeLessThan(0.01); expect(seam(press(press(base, [512, 256, 0], 'raise'), [512, 200, 0], 'lower'))).toBeLessThan(0.5); });
test('a long pull or push never folds the ground over', () => {
  for (const mode of ['raise', 'lower'] as const) { base = land((p) => 80 * Math.exp(-((p[0] - 256) ** 2 + (p[1] - 256) ** 2) / 12000)); let l = base; const lean = leans(l); const at = pts(l[0]).reduce((a, b) => (Math.hypot(b[0] - 256, b[1] - 256) < Math.hypot(a[0] - 256, a[1] - 256) ? b : a)); for (let i = 0; i < 60; i++) l = press(l, at, mode, 6, 200, lean); for (const s of l) for (const p of pts(s)) expect(p.every(Number.isFinite)).toBe(true); expect(over(l[0])).toBe(0); }
});
