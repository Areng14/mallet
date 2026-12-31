import { boxSolid } from './area';
import { newEntity } from './doc';
import type { Box } from './math';
import type { Entity, Obj, Solid } from './model';
import { blankMeta, type MapData } from './vmf';

export type BarrierKind = 'fizzler' | 'laser';
export const BARRIERS: Record<BarrierKind, string> = { fizzler: 'Fizzler', laser: 'Laser field' };
/** How tall one emitter is. */
export const ROW = 128;
/** How far the emitter's own model stands off its middle, and how many pixels the pictures are across. */
const HALF = 1, SIZE = { fizzler: 1024, laser: 512 }, EMITTER = 'models/props/fizzler.mdl';

/** A field of energy between two walls, put together the way the game's own maps do it: emitters at both ends, and a thin brush in between.
 *  It runs along X from 0 to `wide`, and stands on Z 0. */
export function barrier(kind: BarrierKind, wide: number, rows: number): MapData {
  const objects: Obj[] = []; let uid = 0; const name = kind === 'fizzler' ? 'fizzler' : 'laser_field', tall = rows * ROW;
  const ent = (keys: [string, string][]): Entity => { const e = { ...newEntity(keys), uid: ++uid, id: uid }; objects.push(e); return e; };
  /** `look` gives the picture on the side that faces -Y and on the one that faces +Y. */
  const brush = (e: Entity, x0: number, x1: number, z0: number, z1: number, look: [string, string] | null, px = 1024) => {
    const b: Box = { min: [x0, -HALF, z0], max: [x1, HALF, z1] }, s = boxSolid(b, () => (look ? 'tools/toolsnodraw' : 'tools/toolstrigger'));
    const sides: Solid['sides'] = s.sides.map((f) => {
      const y = f.plane[0][1]; if (!look || !f.plane.every((p) => p[1] === y)) return f; const front = y < 0, su = (x1 - x0) / px, sv = (z1 - z0) / px;
      // The picture fills the brush, and reads from left to right on both sides.
      return { ...f, material: look[front ? 0 : 1], u: { axis: [front ? 1 : -1, 0, 0], shift: (front ? -x0 : x1) / su, scale: su }, v: { axis: [0, 0, -1], shift: z1 / sv, scale: sv }, rotation: 0 };
    });
    objects.push({ ...s, sides, uid: ++uid, id: uid, parent: e.uid });
  };
  const mid = `${wide / 2} 0 ${tall / 2}`;
  if (kind === 'fizzler') {
    const e = ent([['classname', 'trigger_portal_cleanser'], ['targetname', name], ['origin', mid], ['spawnflags', '4105'], ['StartDisabled', '0'], ['Visible', '1'], ['UseScanline', '1']]), F = 'effects/fizzler';
    for (let r = 0; r < rows; r++) { const z = r * ROW, t = z + ROW; if (wide <= ROW) { brush(e, 0, wide, z, t, [F, F]); continue; } brush(e, 0, 64, z, t, [F + '_l', F + '_r']); brush(e, 64, wide - 64, z, t, [F + '_center', F + '_center']); brush(e, wide - 64, wide, z, t, [F + '_r', F + '_l']); }
  } else {
    const p = 'effects/laserplane', e = ent([['classname', 'func_brush'], ['targetname', name], ['origin', mid], ['spawnflags', '2'], ['StartDisabled', '0'], ['Solidity', '1'], ['solidbsp', '0'], ['vrad_brush_cast_shadows', '0'], ['disablereceiveshadows', '0'], ['InputFilter', '0'], ['invert_exclusion', '0']]);
    for (let r = 0; r < rows; r++) brush(e, 0, wide, r * ROW, (r + 1) * ROW, [p, p], SIZE.laser);
    const h = ent([['classname', 'trigger_hurt'], ['targetname', name + '_hurt'], ['origin', mid], ['spawnflags', '9'], ['StartDisabled', '0'], ['damage', '500'], ['damagecap', '500'], ['damagetype', '256'], ['damagemodel', '0'], ['nodmgforce', '1']]); brush(h, 0, wide, 0, tall, null);
  }
  for (let r = 0; r < rows; r++) for (const [x, yaw] of [[0, 270], [wide, 90]]) ent([['classname', 'prop_dynamic'], ['targetname', name + '_emitter'], ['model', EMITTER], ['origin', `${x} 0 ${(r + 0.5) * ROW}`], ['angles', `0 ${yaw} 0`], ['skin', kind === 'laser' ? '2' : '0'], ['solid', '6']]);
  return { objects, meta: blankMeta() };
}
