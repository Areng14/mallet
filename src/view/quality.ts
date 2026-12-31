export type Quality = 'low' | 'medium' | 'high' | 'best';
export const QUALITIES: [Quality, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['best', 'Best']];
interface Level { /** Pixels drawn for each one on screen, along one side. */ scale: number; /** Samples that smooth the edges in the game's own light. */ samples: number; /** Shadows are this many times coarser. */ shadow: number; /** The most pixels across what a shiny surface reflects. */ shine: number; /** Size of the mirror picture in water next to the view, 0 for none. */ water: number }
const LEVELS: Record<Quality, Level> = {
  low: { scale: 0.5, samples: 0, shadow: 4, shine: 32, water: 0 }, medium: { scale: 0.75, samples: 2, shadow: 2, shine: 64, water: 0.25 },
  high: { scale: 1, samples: 4, shadow: 1, shine: 128, water: 0.5 }, best: { scale: 1.5, samples: 4, shadow: 1, shine: 128, water: 1 },
};
/** How well 3D views are drawn now. Shared by everything that draws. */
export const DRAWN: Level = { ...LEVELS.high };
export function drawAt(q: Quality) { Object.assign(DRAWN, LEVELS[q] ?? LEVELS.high); }
