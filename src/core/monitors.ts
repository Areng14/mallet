import { anglesOf, originOf } from './doc';
import { type Fog, fogOf } from './looks';
import { anglesToMat, applyPoint, applyVec, type Box, boxCenter, compose, emptyBox, growBox, IDENT, type Mat, translation, type Vec3 } from './math';
import { classOf, type Entity, keyOf, type Obj, WORLD } from './model';
import { geoOf } from './solid';
import type { Told } from './start';

/** What a camera in the map sees. `uid` is set for one in the map itself, not in an instance. */
export interface Cam { uid: number | null; at: Vec3; way: Vec3; up: Vec3; /** Side to side, in degrees. */ fov: number; /** Its picture is as wide as the screen, squeezed into a square. */ wide: boolean; fog: Fog | null }
/** Something that shows a camera's picture, and where it is. */
export interface Screen { at: Vec3; cam: Cam }

/** Every monitor in the map that has a camera which is on. A camera shows nowhere until a func_monitor or an info_camera_link asks for it. */
export function screensOf(objects: Iterable<Obj>, inside: (e: Entity) => Iterable<Obj> | null | undefined, told: Map<number, Told> = new Map()): Screen[] {
  const cams = new Map<string, Cam | null>(), places = new Map<string, Vec3>(), asks: { at?: Vec3; of?: string; cam: string }[] = [];
  const take = (list: Iterable<Obj>, m: Mat, full: (n: string) => string, depth: number) => {
    const l = [...list], boxes = new Map<number, Box>(); for (const o of l) if (o.kind === 'solid' && o.parent !== WORLD) { const g = geoOf(o); if (!g.valid) continue; const b = boxes.get(o.parent) ?? boxes.set(o.parent, emptyBox()).get(o.parent)!; for (const v of g.verts) growBox(b, applyPoint(m, v)); }
    for (const e of l) {
      if (e.kind !== 'entity') continue; const c = classOf(e).toLowerCase(), key = (k: string) => (keyOf(e, k) ?? '').trim().toLowerCase(), name = full(key('targetname')), t = depth ? undefined : told.get(e.uid), b = boxes.get(e.uid), at = b ? boxCenter(b) : applyPoint(m, originOf(e));
      if (name && !places.has(name)) places.set(name, at);
      if (c === 'func_instance') {
        const how = keyOf(e, 'fixup_style') ?? '0', kids = depth < 6 ? inside(e) : null;
        if (kids) take(kids, compose(m, compose(translation(originOf(e)), anglesToMat(anglesOf(e)))), (n) => (!n || /^[@!]/.test(n) || how === '2' || !name ? n : how === '1' ? `${n}-${name}` : `${name}-${n}`), depth + 1);
      } else if (c === 'point_camera' && name && !cams.has(name)) {
        const a = anglesToMat(anglesOf(e)), fov = parseFloat(keyOf(e, 'fov') ?? ''), on = t?.on ?? !((parseInt(keyOf(e, 'spawnflags') ?? '0', 10) || 0) & 1);
        cams.set(name, on ? { uid: depth ? null : e.uid, at, way: applyVec(m, [a[0], a[4], a[8]]), up: applyVec(m, [a[2], a[6], a[10]]), fov: Math.max(1, Math.min(170, fov > 0 ? fov : 90)), wide: key('usescreenaspectratio') === '1', fog: key('fogenable') === '1' ? fogOf(e) : null } : null);
      } else if (c === 'func_monitor') { if (key('startdisabled') !== '1') asks.push({ at, cam: t?.camera ?? full(key('target')) }); }
      else if (c === 'info_camera_link') asks.push({ of: full(key('target')), cam: t?.camera ?? full(key('pointcamera')) });
    }
  };
  take(objects, IDENT, (n) => n, 0);
  return asks.flatMap((a) => { const cam = cams.get(a.cam), at = a.at ?? places.get(a.of ?? ''); return cam && at ? [{ at, cam }] : []; });
}
