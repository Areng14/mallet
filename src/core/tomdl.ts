import type { Vec3 } from './math';
import { corner, ONE_BONE, solidRows, turned } from './smd';

// Turns shapes from another program into what Valve's model tool takes.

/** A shape in the game's directions, with its picture counted from the top. */
export interface Shape3 { mat: string; pos: number[]; nor: number[]; uv: number[] }
export type Hit = 'none' | 'box' | 'hull' | 'parts';
export interface ModelJob { /** Its place in the models folder, without a file type. */ name: string; ref: string; phys: string | null; pieces: number; surface: string; /** Its materials and textures, by their path in the game. */ files: Record<string, string | Uint8Array> }
export const sizeOf = (l: Shape3[]) => { const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity]; for (const s of l) for (let i = 0; i < s.pos.length; i++) { const a = i % 3; if (s.pos[i] < lo[a]) lo[a] = s.pos[i]; if (s.pos[i] > hi[a]) hi[a] = s.pos[i]; } return { lo, hi, size: [0, 1, 2].map((a) => Math.max(0, hi[a] - lo[a])) as Vec3 }; };
/** The pieces of a shape that do not touch each other. */
export function islands(l: Shape3[]): Vec3[][] {
  const at = new Map<string, number>(), pts: Vec3[] = [], up: number[] = [], top = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, { size } = sizeOf(l), k = 2000 / Math.max(...size, 1e-6);
  for (const s of l) for (let i = 0; i < s.pos.length; i += 9) { const ids = [0, 3, 6].map((o) => { const p = [s.pos[i + o], s.pos[i + o + 1], s.pos[i + o + 2]] as Vec3, key = p.map((x) => Math.round(x * k)).join(); let n = at.get(key); if (n === undefined) { at.set(key, n = pts.length); pts.push(p); up.push(n); } return n; }); const a = top(ids[0]); up[top(ids[1])] = a; up[top(ids[2])] = a; }
  const out = new Map<number, Vec3[]>(); pts.forEach((p, i) => { const t = top(i); (out.get(t) ?? out.set(t, []).get(t)!).push(p); }); return [...out.values()];
}
/** Few points stand in for many, or the collision would be too heavy for the game. */
const few = (p: Vec3[]) => { if (p.length <= 40) return p; const keep = new Set<Vec3>(); for (let i = 0; i < 48; i++) { const z = 1 - (2 * i + 1) / 48, r = Math.sqrt(1 - z * z), a = i * 2.39996, d = [Math.cos(a) * r, Math.sin(a) * r, z]; let best = p[0], far = -Infinity; for (const q of p) { const x = q[0] * d[0] + q[1] * d[1] + q[2] * d[2]; if (x > far) { far = x; best = q; } } keep.add(best); } return [...keep]; };
export const MOST_PARTS = 64;
/** `names` gives each material's name inside the model. */
export function toSource(l: Shape3[], hit: Hit, names: (mat: string) => string): Pick<ModelJob, 'ref' | 'phys' | 'pieces'> {
  const rows: string[] = [], { lo, hi } = sizeOf(l); let all: Vec3[][] = [];
  for (const s of l) { const n = names(s.mat); for (let i = 0; i < s.pos.length / 3; i += 3) { rows.push(n); for (let k = i; k < i + 3; k++) rows.push(corner(turned([s.pos[k * 3], s.pos[k * 3 + 1], s.pos[k * 3 + 2]]), turned([s.nor[k * 3], s.nor[k * 3 + 1], s.nor[k * 3 + 2]]), s.uv[k * 2], s.uv[k * 2 + 1])); } }
  if (hit === 'box') all = [[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]])]; else if (hit !== 'none') { all = hit === 'parts' ? islands(l) : []; if (hit === 'hull' || all.length > MOST_PARTS) all = [islands(l).flat()]; all = all.map(few); }
  const p = solidRows(all, (v) => turned(v)), smd = (r: string[]) => `${ONE_BONE}triangles\n${r.join('\n')}\nend\n`; return { ref: smd(rows), phys: p.pieces ? smd(p.rows) : null, pieces: p.pieces };
}
