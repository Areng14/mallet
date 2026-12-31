import { afterAll, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Game } from '../src/api';
import { Content } from '../electron/content';

const root = mkdtempSync(path.join(tmpdir(), 'mallet-watch-')), dir = path.join(root, 'game'); let c: Content; afterAll(async () => { await c?.close(); rmSync(root, { recursive: true, force: true }); });
const put = (f: string, t = 'x') => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), t); };
test('changed game files are told apart, and the first folder still wins', async () => {
  put('game/gameinfo.txt', '"GameInfo"\n{\n"FileSystem"\n{\n"SearchPaths"\n{\nGame "|gameinfo_path|."\nGame "|gameinfo_path|../base"\n}\n}\n}'); put('game/materials/a.vmt', 'mine'); put('base/materials/a.vmt', 'base'); put('base/materials/b.vmt', 'base');
  c = await Content.open({ id: path.join(dir, 'gameinfo.txt'), dir, root, bin: root, name: 'x', fgd: '', exe: '' } as unknown as Game); expect(c.list('materials/', '.vmt')).toEqual(['a', 'b']);
  const got: { path: string; there: boolean }[] = []; c.watch((l) => got.push(...l)); await new Promise((r) => setTimeout(r, 100));
  put('game/materials/new/c.vmt', 'c'); put('game/materials/b.vmt', 'mine'); put('game/materials/maps/x/c.vmt'); put('game/save/x.vmt'); rmSync(path.join(root, 'game/materials/a.vmt'));
  for (let i = 0; i < 40 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  expect(got.map((x) => x.path + x.there).sort()).toEqual(['materials/a.vmttrue', 'materials/b.vmttrue', 'materials/new/c.vmttrue']); expect(String(await c.read('materials/a.vmt'))).toBe('base'); expect(String(await c.read('materials/b.vmt'))).toBe('mine');
  got.length = 0; rmSync(path.join(root, 'game/materials/new/c.vmt')); for (let i = 0; i < 40 && !got.length; i++) await new Promise((r) => setTimeout(r, 50)); expect(got).toEqual([{ path: 'materials/new/c.vmt', there: false }]); expect(c.has('materials/new/c.vmt')).toBe(false);
}, 15000);
