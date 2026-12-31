import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { keepVersion, readVersion, spare, versions } from '../electron/versions';

it('keeps what a save replaces, and reads it back', async () => {
  const d = await mkdtemp(path.join(os.tmpdir(), 'mallet-versions-')), map = path.join(d, 'a.vmf'), root = path.join(d, 'keep');
  try {
    expect(await versions(root, map)).toEqual([]);
    for (const [i, t] of ['one', 'twenty'].entries()) { await writeFile(map, t); await utimes(map, 1000 + i, 1000 + i); await keepVersion(root, map); await keepVersion(root, map); }
    const l = await versions(root, map.toUpperCase()); expect(l.map((v) => [v.time, v.size])).toEqual([[1001000, 6], [1000000, 3]]);
    expect((await readVersion(root, map, l[1].id)).toString()).toBe('one'); await expect(readVersion(root, map, '../x')).rejects.toThrow();
  } finally { await rm(d, { recursive: true, force: true }); }
});
it('lets old ones go, but keeps one a day', () => {
  const H = 3600000, now = 100 * 24 * H, l = Array.from({ length: 24 * 40 }, (_, i) => ({ id: String(i), time: now - 1 - i * H, size: 1 })), gone = new Set(spare(l, now).map((v) => v.id)), left = l.filter((v) => !gone.has(v.id));
  expect(left.length).toBe(20 + 30); expect(left.slice(0, 20)).toEqual(l.slice(0, 20));
  expect(l.length - spare(l, now, 50).length).toBeGreaterThan(50 + 27); expect(spare(l, now, 50)).not.toContainEqual(l[49]);
});
