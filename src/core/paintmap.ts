import { classOf, type Entity, type Obj } from './model';

// Portal 2 only keeps track of paint when the map's own properties say so, and closes itself when a drop flies in a map without a limit for drops.

type Keys = [string, string][];
const PAINTS = /^(info_paint_sprayer|paint_sphere|prop_paint_bomb|weapon_paintgun)$/i, NEED: Keys = [['paintinmap', '1'], ['maxblobcount', '250']];
export const paints = (o: Obj | undefined): o is Entity => o?.kind === 'entity' && PAINTS.test(classOf(o));
const has = (world: Keys, key: string) => world.some(([k, v]) => k.toLowerCase() === key && parseFloat(v) > 0);
/** True when the map's properties let the game handle paint. */
export const paintReady = (world: Keys) => NEED.every(([k]) => has(world, k));
/** The map's properties with what paint needs. Gives back the same list when nothing is missing. */
export const readyPaint = (world: Keys): Keys => (paintReady(world) ? world : [...world.filter(([k]) => !NEED.some(([n]) => n === k.toLowerCase()) || has(world, k.toLowerCase())), ...NEED.filter(([k]) => !has(world, k))]);
