import { existsSync, promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { writeBSP } from '../src/core/bsp';
import { readCompiled } from '../src/core/flood';
import { type Fgd, parseFGD } from '../src/core/fgd';
import { flatten } from '../src/core/instances';
import { type MbspMaterial, type MbspProp, type MbspReport, mbsp, unfit } from '../src/core/mbsp';
import { type Growth, growthModels, overGame, readGrowth, shoreOverlays } from '../src/core/mbspextra';
import { classOf, type Entity, keyOf } from '../src/core/model';
import type { MapData } from '../src/core/vmf';

// Builds a map's geometry, apart from the main process. Nothing is written unless the whole map could be built.
export interface MbspWork { /** The map to read. */ map: string; /** Where the results go, without an ending. */ base: string; /** Where instances are looked for, in this order. */ maps: string[]; /** The game's entity list, and the folders its parts are in. */ fgd: string; fgds: string[] }
export type MbspSaid = { ask: string[]; props: string[] } | { unfit: string; /** There is too much of something. */ big?: boolean } | { report: MbspReport };
const port = parentPort!, w = workerData as MbspWork, say = (m: MbspSaid) => port.postMessage(m);
const held = new Map<string, MapData | undefined>(), find = (n: string) => w.maps.flatMap((d) => (/\.vmf$/i.test(n) ? [n] : [n, n + '.vmf']).map((x) => path.resolve(d, x))).find((x) => existsSync(x));
const ask = (f: string) => { if (!held.has(f)) { const at = find(f.replace(/\\/g, '/')); let d: MapData | undefined; try { d = at ? readCompiled(readFileSync(at, 'latin1')) : undefined; } catch { /* as good as missing */ } held.set(f, d); } return held.get(f); };
let fgd: Fgd | null = null;
try { fgd = parseFGD(readFileSync(w.fgd, 'latin1'), (n) => { const f = w.fgds.map((d) => path.join(d, path.basename(n))).find((x) => existsSync(x)); return f ? readFileSync(f, 'latin1') : null; }); } catch { /* names inside instances are then all kept */ }
const { data, missing } = flatten(readCompiled(readFileSync(w.map, 'latin1')), ask, fgd), names = new Set<string>(), models = new Set<string>();
for (const o of data.objects) if (o.kind === 'solid') for (const s of o.sides) names.add(s.material); else { const c = classOf(o).toLowerCase(); if (/^(prop_static|prop_detail|detail_prop)$/.test(c)) models.add(keyOf(o, 'model') ?? ''); else if (c === 'info_overlay') names.add(keyOf(o, 'material') ?? ''); }
for (const s of shoreOverlays(data.objects.filter((o): o is Entity => o.kind === 'entity'))) names.add(s.material);
// The list of what grows on which surface lies loose in the game's folder, or else in one of its packs, which only the main process can read.
const kinds = (data.meta.world.find(([k]) => k.toLowerCase() === 'detailvbsp')?.[1] || 'detail.vbsp').toLowerCase(), homes = w.maps.map((d) => path.dirname(d)).reverse().flatMap((d) => [3, 2, 1].map((i) => `${d}_dlc${i}`).concat(d)), at = homes.map((d) => path.join(d, kinds)).find((x) => existsSync(x));
let growth: Map<string, Growth> | undefined, bad = ''; const grown = (text: string) => { try { growth = readGrowth(text); } catch (e) { bad = `${kinds} cannot be used, so nothing grows in the map. ${(e as Error).message}`; } };
if (at) { grown(readFileSync(at, 'latin1')); if (growth) for (const m of growthModels(growth)) models.add(m); } else models.add(kinds);
port.once('message', async ({ mats, props }: { mats: Map<string, MbspMaterial>; props: Map<string, MbspProp> }) => {
  if (!fgd && held.size) return say({ unfit: 'the list of the game\'s entities, which its instances need, cannot be read' });
  const material = (n: string) => mats.get(n), why = unfit(data, material);
  if (why) return say({ unfit: why });
  const revision = Number(/"mapversion"\s+"(\d+)"/.exec(readFileSync(w.map, 'latin1').slice(0, 4096))?.[1] ?? 0);
  const list = props.get(kinds)?.list; if (list && !at) grown(list);
  const r = mbsp(data, { material, prop: (n) => props.get(n), growth, revision, name: path.basename(w.base) }), out = writeBSP(r.bsp), over = overGame(out);
  // Fewer cuts for the light grid help against some of it.
  if (over) return say({ ...(over.coarser ? { big: true } : {}), unfit: over.why });
  if (bad) r.report.warnings.push(bad);
  await fs.writeFile(w.base + '.bsp', out);
  // A map that leaks has no file of openings, and an old one would not fit.
  if (r.report.leak) { await fs.rm(w.base + '.prt', { force: true }); await fs.writeFile(w.base + '.lin', r.report.leak.path.map((p) => p.map((x) => x.toFixed(6)).join(' ') + '\n').join('')); }
  else { await fs.writeFile(w.base + '.prt', r.prt); if (existsSync(w.base + '.lin')) await fs.rm(w.base + '.lin'); }
  r.report.warnings.unshift(...missing.map((f) => `The instance ${f} was not found.`));
  say({ report: r.report });
});
say({ ask: [...names], props: [...models] });
