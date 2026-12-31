import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { P2CE } from './util';
import { findGames } from '../electron/games';
import { Content } from '../electron/content';
import { texPath } from '../src/core/vmt';
import { readMDL } from '../src/core/mdl';
import type { Game } from '../src/api';

describe.runIf(existsSync(P2CE))('game files', () => {
  let games: Game[], c: Content;
  beforeAll(async () => { games = await findGames(); c = await Content.open(games[0]); }, 60000);
  afterAll(() => c.close());
  const sample = (l: string[], n: number) => l.filter((_, i) => i % Math.max(1, Math.floor(l.length / n)) === 0);
  /** Reads eight at a time: the disk is the slow part. */
  const pool = async <T>(l: T[], f: (x: T) => Promise<void>) => { const q = [...l]; await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) await f(q.pop()!); })); };
  test('models decode with their materials', async () => {
    let ok = 0, empty = 0, noMat = 0; const bad: string[] = [];
    await pool(sample(c.list('models/', '.mdl'), 300), async (n) => {
      try {
        const m = readMDL((await c.read(`models/${n}.mdl`))!, await c.read(`models/${n}.vvd`), await c.read(`models/${n}.dx90.vtx`) ?? await c.read(`models/${n}.vtx`));
        if (!m.meshes.length) { empty++; return; }
        for (const g of m.meshes) for (const i of g.index) if (i >= g.pos.length / 3) throw new Error('index');
        if (m.min.some((v) => !Number.isFinite(v) || Math.abs(v) > 50000)) throw new Error('bounds');
        if (m.textures[0] && !['', ...m.dirs].some((d) => c.has(`materials/${texPath(d + m.textures[0])}.vmt`))) noMat++;
        ok++;
      } catch (e) { bad.push(n + ': ' + (e as Error).message); }
    });
    console.log({ ok, empty, noMat, bad: bad.length }, bad.slice(0, 8));
    expect(bad.length).toBeLessThan(ok * 0.02);
  }, 60000);
});
