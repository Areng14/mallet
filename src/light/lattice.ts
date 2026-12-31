/** `n` points spread evenly over a square that wraps around: the point `i` is at `(i, i * k) / n`. `cell` holds two short steps between neighbouring points, and moving all points by up to one of each gives every other place its turn. */
export interface Lattice { n: number; k: number; cell: [[number, number], [number, number]] }
/** The two shortest steps between points. */
function steps(n: number, k: number): Lattice['cell'] {
  let a: [number, number] = [0, n], b: [number, number] = [1, k];
  for (;;) {
    if (a[0] ** 2 + a[1] ** 2 < b[0] ** 2 + b[1] ** 2) [a, b] = [b, a];
    const m = Math.round((a[0] * b[0] + a[1] * b[1]) / (b[0] ** 2 + b[1] ** 2)); if (!m) return [b, a];
    a = [a[0] - m * b[0], a[1] - m * b[1]];
  }
}
/** How far from any upright or level line the points keep, at most about 0.45. The edges of walls run that way seen from a face, so a lattice that lines up with them would count many rays at once as in or out. The points nearest to a line are found by the steps of Euclid's rule. */
function skew(n: number, k: number): number {
  let r0 = n, r1 = k % n, q0 = 0, q1 = 1, low = Infinity;
  while (r1) { low = Math.min(low, q1 * r1 / n); const a = Math.floor(r0 / r1); [r0, r1] = [r1, r0 - a * r1]; [q0, q1] = [q1, q0 + a * q1]; }
  return q1 < n ? 0 : low;
}
const made = new Map<string, Lattice>();
/** The best one there is, where every `part`-th point is about as good by itself. */
export function lattice(n: number, part = 1): Lattice {
  const id = `${n}/${part}`; let best = made.get(id); if (best) return best;
  let top = 0;
  for (let k = 1; k < n; k++) {
    let far = Infinity; for (let m = n; m >= n / part && far > top; m /= 2) far = Math.min(far, skew(m, k % m));
    if (far > top + 1e-9) { top = far; best = { n, k, cell: steps(n / part, k % (n / part)) }; }
  }
  best ??= { n, k: 1, cell: [[0, 1], [1, 0]] };
  best.cell = best.cell.map((v) => v.map((x) => x * part)) as Lattice['cell']; made.set(id, best);
  return best;
}
/** The numbers a shader needs, as in its `Job` from `stride` on: whole turns are 2 to the 32. */
export const latticeSet = (l: Lattice, stride = 1) => { const u = 2 ** 32 / l.n, f = Float32Array.of(...l.cell[0].map((v) => v * u), ...l.cell[1].map((v) => v * u)); return [stride, Math.round(u) >>> 0, Math.round(u * l.k) >>> 0, ...new Uint32Array(f.buffer)]; };
