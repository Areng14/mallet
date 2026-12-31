import { add, mul, norm, type Vec3 } from '../core/math';
import { type Entity, keyOf } from '../core/model';

/** Something with a model that a laser meets. `via` is where it goes on, for a redirection cube. */
export interface PropHit { t: number; n: Vec3; id: string; catches: boolean; via?: { at: Vec3; way: Vec3 } }
export interface Leg { a: Vec3; b: Vec3; /** Out of what it burns, at the last leg. */ out?: Vec3; /** What it burns can move, so it leaves no mark. */ prop?: boolean }
/** Lasers go through these, or they are where one comes from. */
const THRU = /^(env_portal_laser|prop_laser_relay|prop_portal)$/i;
export const stopsLaser = (e: Entity, cls: string): boolean => /^(prop_|npc_)/i.test(cls) && !THRU.test(cls) && !(/^prop_(static|dynamic)/i.test(cls) && keyOf(e, 'solid') === '0');
export const bendsLaser = (path: string | undefined): boolean => /(^|[\\/])reflection_cube(\.mdl|\||#|$)/i.test(path ?? '');
/** Where a laser goes: on until something stops it, and out of the front of each redirection cube on the way. A cube it already went through ends it. */
export function legsOf(a: Vec3, way: Vec3, far: number, wall: (o: Vec3, d: Vec3, far: number) => { t: number; n: Vec3 | null }, prop: (o: Vec3, d: Vec3, far: number, not: string) => PropHit | null, most = 32): Leg[] {
  const out: Leg[] = [], been = new Set<string>(); let o = a, d = norm(way), from = '';
  while (out.length < most) {
    const w = wall(o, d, far), p = prop(o, d, w.t, from); if (!p) { out.push({ a: o, b: add(o, mul(d, w.t)), out: w.n ?? undefined }); break; }
    const b = add(o, mul(d, p.t)); if (!p.via) { out.push({ a: o, b, out: p.catches ? undefined : p.n, prop: true }); break; }
    out.push({ a: o, b }); if (been.has(p.id)) break; been.add(p.id); from = p.id; o = p.via.at; d = norm(p.via.way);
  }
  return out;
}
