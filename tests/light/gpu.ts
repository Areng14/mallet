import { app } from 'electron';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Content } from '../../electron/content';
import { findGames } from '../../electron/games';
import { runLight } from '../../electron/light';
import { compareLight } from '../../src/light/compare';
import { readBSP } from '../../src/core/bsp';
import { features } from './features';

// Started by gpu.mjs, with its options as one line of JSON.
const o = JSON.parse(process.env.MALLET_LIGHT!) as { maps: string[]; out?: string; quality?: 'fast' | 'full' | 'best'; bounces?: number; args?: string[]; score: boolean; features?: string };
app.setPath('userData', path.join(__dirname, 'user')); app.on('window-all-closed', () => {});
void app.whenReady().then(async () => {
  let code = 0;
  const games = await findGames(), open = new Map<string, Content>();
  if (o.features) try { const g = games.find((x) => /^portal2$/i.test(path.basename(x.dir))); if (!g) throw new Error('Portal 2 was not found.'); code = await features(o.features, __dirname, g, await Content.open(g)); } catch (e) { console.error(e); code = 1; }
  // For trying what happens when mray cannot do it: another program in its place, its test switches, and stopping after so many milliseconds.
  const E = process.env, native = E.NATIVE_EXE || E.NATIVE_ARGS ? { exe: E.NATIVE_EXE || path.join(__dirname, 'mray.exe'), entry: path.join(__dirname, 'native.cjs'), args: E.NATIVE_ARGS?.split(' ') } : undefined;
  for (const map of o.maps) try {
    const v = readBSP(readFileSync(map)).version, g = games.find((x) => /community/i.test(x.name) === (v === 25)) ?? games[0];
    if (!g) throw new Error('No Source game was found.');
    const c = open.get(g.id) ?? await Content.open(g), out = o.out ?? path.join(__dirname, 'out.bsp'), t = Date.now(); open.set(g.id, c);
    const r = await runLight(map, g, c, { quality: o.quality, bounces: o.bounces, args: o.args, asVrad: o.score, out, native }, undefined, E.STOP_MS ? AbortSignal.timeout(+E.STOP_MS) : undefined);
    let line = `${path.basename(map)}: ${((Date.now() - t) / 1000).toFixed(1)} s, ${r.faces} faces, ${r.lights} lights, ${r.bounces} bounces, ${(r.rays / 1e9).toFixed(1)} billion rays, ${r.card}`;
    if (process.env.STEPS) line += '\n  ' + r.steps.map((s) => `${s.name} ${s.ms}`).join(', ');
    if (o.score) { const s = compareLight(readBSP(readFileSync(out)), readBSP(readFileSync(map))); line += `, error ${(s.weighted * 100).toFixed(2)}%, bias ${(s.bias * 100).toFixed(2)}%`; if (!(s.weighted < 0.005)) code = 1; }
    console.log([line, ...r.warnings].join('\n  '));
  } catch (e) { console.error(path.basename(map), e instanceof Error ? e.message : e); code = 1; }
  app.exit(code);
});
