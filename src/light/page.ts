import { light, type LightOptions, type LightReport } from './light';
import type { Picture } from './beam';
import type { Shape } from './scene';
import type { Mask } from './veil';

// Runs in the hidden lighting window. The main process sends one request and a port to answer on.

export interface Request { file: Uint8Array; models: [string, Shape | null][]; /** See-through materials, for the best quality. */ masks?: [string, Mask][]; /** What lamps throw. */ pictures?: [string, Picture][]; rad: string[]; options: Omit<LightOptions, 'signal'> }
export type Reply = { step: string; part: number } | { error: string } | { bsp: Uint8Array; report: LightReport };

addEventListener('message', (e) => {
  const port = e.ports[0];
  if (e.source !== window || !port) return;
  const q = e.data as Request, models = new Map(q.models), masks = new Map(q.masks), pictures = new Map(q.pictures), say = (r: Reply) => port.postMessage(r);
  let last = 0;
  light(q.file, { rad: q.rad, model: (n) => models.get(n.toLowerCase().replace(/\\/g, '/')) ?? null, mask: (n) => masks.get(n.toLowerCase().replace(/\\/g, '/')) ?? null, picture: (n) => pictures.get(n) ?? null }, q.options, (step, part) => { const t = performance.now(); if (t - last > 100) { last = t; say({ step, part }); } })
    .then((r) => say(r), (x: unknown) => say({ error: x instanceof Error ? x.message : String(x) }));
});
