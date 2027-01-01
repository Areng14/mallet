import { carveAll, type Carved } from './carve';
import { boxSolid } from './area';
import { type Tx, transformObj } from './doc';
import type { Box, Mat, Vec3 } from './math';
import { applyVec, boxCenter, compose, rotation, translation } from './math';
import { classOf, isTool, type Solid, WORLD } from './model';
import { stockOf } from './stock';

/** How one of the game's pieces belongs in a wall, floor or ceiling. All of it is measured on the piece as Valve made it. */
export interface Seat { /** The side people look at. */ front: Vec3; /** How far along that side the wall's own surface is. */ at: number; /** What it fills, as a hole in the wall. */ hole: Box; /** It stands on the floor under the pointer. */ stand?: boolean }
const box = (a: number, b: number, c: number, x: number, y: number, z: number): Box => ({ min: [a, b, c], max: [x, y, z] });
const X: Vec3 = [1, 0, 0], BACK: Vec3 = [0, -1, 0], DOWN: Vec3 = [0, 0, -1];
// The rim around most of them is for hiding behind the wall, so only what people see gets a hole.
const wall = (front: Vec3, at: number, hole: Box, stand = false): Seat => ({ front, at, hole, stand }), gel = (low: number): Seat => wall(DOWN, -low, box(-64, -64, low, 64, 64, 288));
// A light is only closed off as deep as its lamp goes.
const light = (w: number, h: number): Seat => wall(X, 0, box(-14, -w / 2, -h / 2, 0, w / 2, h / 2)), look = (w: number, deep: number): Seat => wall(X, 0, box(-deep, -w / 2, -64, 0, w / 2, 64));
const SEATS: [RegExp, Seat][] = [
  [/^door\/portal_/, wall(BACK, 0, box(-96, 0, 0, 96, 24, 128), true)], [/^door\/vertical_security_door$/, wall(BACK, 8, box(-96, -8, 0, 96, 24, 192), true)], [/^underground\/test_chamber_door$/, wall(X, 4, box(-28, -80, 0, 4, 80, 160), true)],
  [/^gameplay\/\w+_dropper_normal/, wall(DOWN, 440, box(-64, -64, -440, 64, 64, 16))], [/^gameplay\/cube_dropper_large$/, wall(DOWN, 256, box(-128, -128, -256, 128, 128, 0))], [/^gameplay\/paint_dropper_speed$/, gel(-88)], [/^gameplay\/paint_dropper_/, gel(-96)],
  [/^gameplay\/faithplate_/, wall([0, 0, 1], 0, box(-192, 0, -64, 0, 128, 0))], [/^gameplay\/tractorbeam_/, wall(BACK, 0, box(-96, 0, -96, 96, 144, 96))], [/^gameplay\/holeinwall_/, wall(X, 8, box(-24, -64, 0, 8, 64, 128), true)],
  [/^labs\/observation_room_128x/, look(128, 144)], [/^labs\/observation_room_192x/, look(192, 232)], [/^labs\/observation_room_256x/, look(256, 160)], [/^signs\//, wall(BACK, 0, box(-48, 0, 0, 48, 8, 192), true)],
  [/^lights\/light_panel_128_/, light(128, 128)], [/^lights\/light_panel_64_/, light(64, 64)], [/^lights\/light_panel_32x128_/, light(32, 128)], [/^lights\/light_panel_32x256_/, light(32, 256)],
];
/** How a piece from the prefab list sits, if that is known. */
export function seatOf(name: string): Seat | null { const f = stockOf(name)?.file.replace(/^instances\/|\.vmf$/g, ''); return (f && SEATS.find(([r]) => r.test(f))?.[1]) || null; }

/** Where a piece goes when it is put on a surface: turned to look away from it, flush with it, and on the grid. Null when it does not belong on a surface like that. */
export function seatAt(s: Seat, point: Vec3, normal: Vec3, turn: number, snap: (v: number) => number, floor: number | null): Mat | null {
  const ax = [0, 1, 2].find((i) => Math.abs(normal[i]) > 0.999); if (ax === undefined) return null;
  const up = Math.sign(normal[ax]), n = [0, 0, 0] as Vec3; n[ax] = up; let r: Mat;
  if (Math.abs(s.front[2]) > 0.5) { if (ax !== 2 || up !== s.front[2]) return null; r = rotation(2, turn); }
  else if (ax === 2) { if (s.front !== X) return null; r = compose(rotation(2, turn), rotation(1, -90 * up)); }
  else { const yaw = Math.round((Math.atan2(n[1], n[0]) - Math.atan2(s.front[1], s.front[0])) * 180 / Math.PI); r = rotation(2, yaw); if (turn && !s.stand) r = compose(rotation(ax, turn * up), r); }
  const c = applyVec(r, boxCenter(s.hole)), to = point.map((v, i) => snap(v - c[i])) as Vec3;
  to[ax] = point[ax] - up * s.at; if (s.stand && floor !== null) to[2] = floor;
  return compose(translation(to), r);
}
/** Makes room in the walls for a piece. */
export function cutSeat(t: Tx, s: Seat, m: Mat, shown: (uid: number) => boolean): Carved {
  const by = transformObj(boxSolid(s.hole, () => 'TOOLS/TOOLSNODRAW'), m, { lock: false, scaleLock: false }) as Solid, l: Solid[] = [];
  for (const o of t.doc.objects.values()) if (o.kind === 'solid' && shown(o.uid) && !o.sides.every((x) => isTool(x.material) && !/nodraw$/i.test(x.material))) { const e = t.doc.objects.get(o.parent); if (o.parent === WORLD || (e?.kind === 'entity' && /^func_detail$/i.test(classOf(e)))) l.push(o); }
  // The piece has its own inside, right where the sides of the hole are.
  return carveAll(t, l, [by], true);
}
