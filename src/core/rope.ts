import { add, len, sub, type Vec3 } from './math';

/** Points along a rope hanging between two ends, evenly spaced. The game makes it `slack - 100` longer than the gap. */
export function hang(a: Vec3, b: Vec3, slack: number, parts: number, free = false): Vec3[] {
  const d = sub(b, a), gap = len(d), L = Math.max(gap, gap + slack - 100);
  const at = (f: (s: number) => Vec3) => Array.from({ length: parts + 1 }, (_, i) => f(i / parts));
  if (free) return at((s) => add(a, [0, 0, -L * s]));
  if (L - gap < 0.01) return at((s) => add(a, [d[0] * s, d[1] * s, d[2] * s]));
  const flat = Math.hypot(d[0], d[1]), h = Math.max(flat, L * 0.004), v = d[2], want = Math.sqrt(L * L - v * v) / h;
  // A hanging chain: sinh(x) / x = want.
  let lo = 0, hi = 1; while (Math.sinh(hi) / hi < want) hi *= 2;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (m > 0 && Math.sinh(m) / m < want) lo = m; else hi = m; }
  const k = h / 2 / hi, low = h / 2 - k * Math.atanh(v / L), s0 = k * Math.sinh(-low / k), z0 = k * Math.cosh(low / k);
  return at((s) => { const t = (low + k * Math.asinh((s0 + L * s) / k)) / h; return [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + k * Math.cosh((t * h - low) / k) - z0]; });
}
