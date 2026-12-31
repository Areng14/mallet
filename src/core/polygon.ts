export type P2 = [number, number];
const turn = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export const areaOf = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
/** Drops doubled points and points in the middle of a straight side. */
export function tidyOutline(p: P2[]): P2[] {
  let l = p.filter((a, i) => { const b = p[(i + 1) % p.length]; return a[0] !== b[0] || a[1] !== b[1]; });
  for (let again = true; again && l.length > 2;) { again = false; l = l.filter((b, i) => { if (again) return true; const a = l[(i + l.length - 1) % l.length], c = l[(i + 1) % l.length]; if (Math.abs(turn(a, b, c)) > 1e-6) return true; again = true; return false; }); }
  return l;
}
const cross2 = (a: P2, b: P2, c: P2, d: P2) => { const x = turn(a, b, c), y = turn(a, b, d), z = turn(c, d, a), w = turn(c, d, b); return x * y < 0 && z * w < 0; };
const on = (a: P2, b: P2, p: P2) => Math.abs(turn(a, b, p)) < 1e-6 && Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
/** Whether an outline crosses or touches itself. */
export function crosses(p: P2[]): boolean {
  const n = p.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const a = p[i], b = p[(i + 1) % n], c = p[j], d = p[(j + 1) % n], next = j === i + 1 || (i === 0 && j === n - 1); if (next) { const [s, m, e] = j === i + 1 ? [a, b, d] : [c, a, b]; if (on(m, e, s) || on(s, m, e)) return true; continue; } if (cross2(a, b, c, d) || on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return true; }
  return false;
}
/** Splits any outline into pieces without dents, since a brush cannot have one. */
export function convexParts(outline: P2[]): P2[][] {
  const l = tidyOutline(outline); if (l.length < 3) return []; if (areaOf(l) < 0) l.reverse();
  const left = [...l], tris: P2[][] = [];
  while (left.length > 3) {
    let k = left.findIndex((b, i) => { const a = left[(i + left.length - 1) % left.length], c = left[(i + 1) % left.length]; return turn(a, b, c) > 1e-9 && !left.some((p) => p !== a && p !== b && p !== c && turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0); });
    if (k < 0) k = left.findIndex((b, i) => Math.abs(turn(left[(i + left.length - 1) % left.length], b, left[(i + 1) % left.length])) <= 1e-9); if (k < 0) return [];
    const a = left[(k + left.length - 1) % left.length], b = left[k], c = left[(k + 1) % left.length]; if (turn(a, b, c) > 1e-9) tris.push([a, b, c]); left.splice(k, 1);
  }
  tris.push(left);
  // Pieces that share a side are joined again while the result has no dent.
  const same = (a: P2, b: P2) => a[0] === b[0] && a[1] === b[1];
  for (let again = true; again;) {
    again = false;
    out: for (let i = 0; i < tris.length; i++) for (let j = i + 1; j < tris.length; j++) for (let s = 0; s < tris[i].length; s++) {
      const A = tris[i], B = tris[j], a = A[s], b = A[(s + 1) % A.length], t = B.findIndex((p, x) => same(p, b) && same(B[(x + 1) % B.length], a)); if (t < 0) continue;
      const m = [...A.slice(0, s + 1), ...Array.from({ length: B.length - 2 }, (_, x) => B[(t + 2 + x) % B.length]), ...A.slice(s + 1)]; if (m.some((p, x) => turn(m[(x + m.length - 1) % m.length], p, m[(x + 1) % m.length]) < -1e-9)) continue;
      tris[i] = m; tris.splice(j, 1); again = true; break out;
    }
  }
  return tris;
}
