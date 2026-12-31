import type { Obj } from '../../core/model';
import type { Claude } from '../host';
import { viewFacts } from './view';
import { aboutShape, infoShapes } from './shapes';
import { aboutTerrain, terrainInfo } from './terrain';
import { aboutFaces, pickedFaces } from './faces';
import { facts, info } from './entities';

/** Extra facts for inspect, by part of the editor. Each returns what it knows about an object, or nothing. */
export const ABOUT: ((c: Claude, o: Obj) => object | null | undefined | Promise<object | null | undefined>)[] = [
  facts,
  aboutShape,
  aboutFaces,
  aboutTerrain,
];
/** Extra facts for map_info. */
export const INFO: ((c: Claude) => object | null | undefined | Promise<object | null | undefined>)[] = [
  viewFacts,
  info,
  infoShapes,
  pickedFaces,
  ...terrainInfo,
];
