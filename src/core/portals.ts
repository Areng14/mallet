import type { Vec3 } from './math';

/** The openings between areas of a compiled map, from its .prt file. */
export function readPortals(text: string): Vec3[][] {
  const out: Vec3[][] = [], l = text.split(/\r?\n/); if (!/^PRT/.test(l[0] ?? '')) return out;
  for (const s of l) { const p = [...s.matchAll(/\(\s*(\S+)\s+(\S+)\s+(\S+)\s*\)/g)].map((m) => [+m[1], +m[2], +m[3]] as Vec3); if (p.length > 2 && p.every((q) => q.every(Number.isFinite))) out.push(p); }
  return out;
}
/** The path a .lin file draws. */
export const readLeak = (text: string): Vec3[] => text.trim().split(/\r?\n/).map((l) => l.trim().split(/\s+/).map(Number)).filter((p) => p.length === 3 && p.every(Number.isFinite)) as Vec3[];
