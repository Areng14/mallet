import type { ToolInfo } from '../schema';
import { viewTools } from './view.tools';
import { shapesTools } from './shapes.tools';
import { terrainTools } from './terrain.tools';
import { facesTools } from './faces.tools';
import { entitiesTools } from './entities.tools';
import { craftTools } from './craft.tools';
import { filesTools } from './files.tools';

/** The descriptions of the tools kept in this folder, one file per part of the editor. */
export const MORE: ToolInfo[] = [
  ...viewTools,
  ...filesTools,
  ...entitiesTools,
  ...shapesTools,
  ...craftTools,
  ...facesTools,
  ...terrainTools,
];
