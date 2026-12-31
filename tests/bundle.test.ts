import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { bundle, unbundle, unzip, zip } from '../electron/bundle';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'mallet-bundle-')); afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f: string, s: string | Buffer) => { const p = path.join(tmp, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, s); };
test('a project goes into one file and comes back the same', async () => {
  const noise = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 251));
  put('a/room/project.json', JSON.stringify({ mallet: 1, name: 'room', map: 'two.vmf', game: 'Portal 2' })); put('a/room/one.vmf', 'world'.repeat(500)); put('a/room/two.vmf', 'x'); put('a/room/materials/room/wall.vtf', noise); put('a/room/scripts/vscripts/é.nut', 'print(1)'); put('a/room/secret.txt', 'no');
  const f = await bundle(path.join(tmp, 'a/room'), 'room'); expect(unzip(f).map((x) => x.name)).not.toContain('room/secret.txt');
  const r = await unbundle(f, path.join(tmp, 'b')); expect(path.basename(r.map)).toBe('two.vmf'); expect(r).toMatchObject({ name: 'room', files: 4, left: [] });
  expect(readFileSync(path.join(tmp, 'b/room/materials/room/wall.vtf')).equals(noise)).toBe(true); expect(readFileSync(path.join(tmp, 'b/room/scripts/vscripts/é.nut'), 'utf8')).toBe('print(1)');
  const again = await unbundle(f, path.join(tmp, 'b')); expect(again.name).toBe('room_2'); expect(JSON.parse(readFileSync(path.join(tmp, 'b/room_2/project.json'), 'utf8')).name).toBe('room_2');
});
test('nothing in the file can land outside the project', async () => {
  const j = { name: 'p/project.json', data: Buffer.from('{"mallet":1,"name":"../../evil","map":"m.vmf"}') }, m = { name: 'p/m.vmf', data: Buffer.from('m') };
  const r = await unbundle(zip([j, m, ...['p/../../out.vmf', 'p/materials/../../out.vmt', 'p/run.exe', 'p/scripts/a:b.nut'].map((name) => ({ name, data: Buffer.from('bad') }))]), path.join(tmp, 'c'));
  expect(r.name).toBe('evil'); expect(r.left).toHaveLength(4); expect(existsSync(path.join(tmp, 'out.vmf'))).toBe(false);
});
test('damaged files are refused', async () => {
  const f = zip([{ name: 'p/project.json', data: Buffer.from('{"mallet":1}'.padEnd(400)) }]); f[60] ^= 255;
  await expect(unbundle(f, tmp)).rejects.toThrow('damaged'); await expect(unbundle(Buffer.from('hello'), tmp)).rejects.toThrow('not a Mallet'); await expect(unbundle(zip([{ name: 'a.txt', data: Buffer.from('a') }]), tmp)).rejects.toThrow('no Mallet project');
});
