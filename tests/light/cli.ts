import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Content } from '../../electron/content';
import { findGames } from '../../electron/games';
import { openScene } from '../../electron/light';
import { readBSP } from '../../src/core/bsp';
import { compareLight, compareRest, describe, describeRest } from '../../src/light/compare';
import type { Range } from '../../src/light/lightmap';
import { KIND } from '../../src/light/scene';

export async function run(a: string[]): Promise<number> {
  const opt = (k: string) => { const i = a.indexOf(`--${k}`); return i < 0 ? undefined : a.splice(i, 2)[1]; }, range = opt('range') as Range | undefined, floor = opt('floor'), worst = opt('worst'), game = opt('game'), js = a.indexOf('--json');
  if (js >= 0) a.splice(js, 1);
  if (a[0] === 'compare' && a[2]) {
    const s = compareLight(readBSP(readFileSync(a[1])), readBSP(readFileSync(a[2])), range, floor === undefined ? undefined : +floor);
    const r = compareRest(readBSP(readFileSync(a[1])), readBSP(readFileSync(a[2])), s.range);
    console.log(js >= 0 ? JSON.stringify({ ...s, rest: r }) : `${describe(s, worst === undefined ? 20 : +worst)}\n${describeRest(r)}`);
    return 0;
  }
  if (a[0] === 'info' && a[1]) {
    const games = await findGames(), v = readBSP(readFileSync(a[1])).version, g = games.find((x) => x.id === game || x.name === game) ?? games.find((x) => /community/i.test(x.name) === (v === 25)) ?? games[0];
    if (!g) throw new Error('No Source game was found.');
    const c = await Content.open(g), t = performance.now(), { scene: s } = await openScene(path.resolve(a[1]), g, c), ms = Math.round(performance.now() - t);
    await c.close();
    const n = (k: number) => s.occluders.kind.reduce((x, y) => x + (y === k ? 1 : 0), 0);
    console.log(`${g.name}, scene read in ${ms} ms\n${s.faces.length} lit faces, ${s.luxels} luxels, ${s.faces.filter((f) => f.bump).length} bumped faces, ${s.disps.length} displacements, ${s.glow.length} glowing faces\nTriangles: ${n(KIND.brush)} brush, ${n(KIND.sky)} sky, ${n(KIND.disp)} displacement, ${n(KIND.prop)} from ${s.props.length} props\n${s.lights.length} lights, ${new Set(s.lights.map((l) => l.style)).size} styles\n${s.warnings.join('\n')}`);
    return 0;
  }
  console.log('compare <map to score> <reference map> [--range hdr|ldr] [--floor 1] [--worst 20] [--json]\ninfo <map> [--game id]');
  return 1;
}
