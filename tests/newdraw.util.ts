import type { Box, Vec3 } from '../src/core/math';
import type { Solid } from '../src/core/model';
import { geoOf } from '../src/core/solid';
export const boundsOfPoints = (l: Solid[]): Box => { const min: Vec3 = [1e9, 1e9, 1e9], max: Vec3 = [-1e9, -1e9, -1e9]; for (const s of l) for (const f of geoOf(s).faces) for (const p of f) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); } return { min, max }; };
