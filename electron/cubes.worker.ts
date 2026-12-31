import { parentPort, workerData } from 'node:worker_threads';
import type { Game } from '../src/api';
import { sceneOf } from '../src/light/cubes';
import { drawSpots, fillCubes, type Help } from './cubes';

// Draws a lit map's cubemaps, apart from the main process since that takes seconds.
const w = workerData as { map: string; game: Game; least: number; gloss?: boolean; /** Only draw some of another thread's. */ help?: Help };
if (w.help) parentPort!.postMessage(drawSpots(sceneOf(w.help.scene), w.help));
else void fillCubes(w.map, w.game, w.map, w.least, __filename, w.gloss).then((n) => parentPort!.postMessage({ n }), (e) => parentPort!.postMessage({ error: (e as Error).message }));
