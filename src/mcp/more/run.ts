import type { Run } from '../host';
import { viewRun } from './view';
import { shapesRun } from './shapes';
import { terrainRun } from './terrain';
import { facesRun } from './faces';
import { entitiesRun } from './entities';
import { craftRun } from './craft';
import { ingameRun } from './ingame';
import { filesRun } from './files';

/** The work behind the tools in this folder, by tool name. */
export const RUN: Record<string, Run> = {
  ...viewRun,
  ...ingameRun,
  ...filesRun,
  ...entitiesRun,
  ...shapesRun,
  ...craftRun,
  ...facesRun,
  ...terrainRun,
};
