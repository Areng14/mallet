import { expect, test } from 'vitest';
import { areaOf, convexParts, crosses, type P2, tidyOutline } from '../src/core/polygon';
const L: P2[] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]], total = (l: P2[][]) => l.reduce((n, p) => n + areaOf(p), 0);
const dents = (p: P2[]) => p.some((b, i) => { const a = p[(i + p.length - 1) % p.length], c = p[(i + 1) % p.length]; return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < -1e-9; });
test('an L becomes two pieces', () => { const r = convexParts(L); expect(r).toHaveLength(2); expect(total(r)).toBeCloseTo(12); expect(r.some(dents)).toBe(false); });
test('either direction and a plain square work', () => { expect(total(convexParts([...L].reverse()))).toBeCloseTo(12); expect(convexParts([[0, 0], [4, 0], [4, 4], [0, 4]])).toHaveLength(1); });
test('extra points on a side are dropped', () => { expect(tidyOutline([[0, 0], [2, 0], [4, 0], [4, 4], [4, 4], [0, 4]])).toHaveLength(4); });
test('crossing outlines are found', () => { expect(crosses([[0, 0], [4, 4], [4, 0], [0, 4]])).toBe(true); expect(crosses(L)).toBe(false); });
test('random stars keep their area', () => { for (let k = 0; k < 200; k++) { const n = 5 + k % 14, p = Array.from({ length: n }, (_, i) => { const r = 20 + ((k * 7919 + i * 104729) % 97), t = i / n * Math.PI * 2; return [Math.round(Math.cos(t) * r), Math.round(Math.sin(t) * r)] as P2; }); if (crosses(tidyOutline(p))) continue; const r = convexParts(p); expect(total(r)).toBeCloseTo(Math.abs(areaOf(p)), 3); expect(r.some(dents)).toBe(false); } });
