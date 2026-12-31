import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { P2CE } from './util';
import { findGames } from '../electron/games';
import { Content } from '../electron/content';
import { parseFGD } from '../src/core/fgd';
import type { Game } from '../src/api';

describe.runIf(existsSync(P2CE))('game files', () => {
  let games: Game[], c: Content;
  beforeAll(async () => { games = await findGames(); c = await Content.open(games[0]); }, 60000);
  afterAll(() => c.close());
  test('finds games', () => { console.log(games.map((g) => `${g.name} | ${g.fgd} | ${g.exe}`)); expect(games[0].root).toMatch(/\\Portal 2$/i); expect(games.some((g) => /Community/.test(g.root))).toBe(true); });
  test('every game has a name of its own, and mods come last with a real game behind them', () => {
    expect(new Set(games.map((g) => g.name)).size).toBe(games.length); expect(new Set(games.map((g) => g.id.toLowerCase())).size).toBe(games.length); const first = games.findIndex((g) => g.modOf); if (first >= 0) expect(games.slice(first).every((g) => g.modOf)).toBe(true);
    for (const g of games.filter((x) => x.modOf)) { expect(existsSync(g.bin + '/vbsp.exe'), g.name).toBe(true); expect(g.dir).toMatch(/sourcemods/i); }
  });
  test('every FGD parses', () => {
    for (const g of games) {
      const f = parseFGD(readFileSync(g.fgd, 'latin1'), (n) => { for (const d of [g.bin, g.root + '/bin', g.dir]) if (existsSync(d + '/' + n)) return readFileSync(d + '/' + n, 'latin1'); return null; });
      expect(f.classes.size, g.name).toBeGreaterThan(100);
      const relay = f.classes.get('logic_relay')!;
      expect(relay.inputs.some((i) => i.name === 'Trigger'), g.name).toBe(true);
      expect(relay.outputs.some((i) => i.name === 'OnTrigger')).toBe(true);
      expect(relay.props.find((p) => p.name === 'spawnflags')?.choices?.length).toBeGreaterThan(0);
    }
  });
});
