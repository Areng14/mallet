import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, test } from 'vitest';
import type { Game } from '../src/api';
import { readVTF } from '../src/core/vtf';
import { getTexture, writeVTF } from '../src/core/vtfwrite';
import { addMap, addTexture, inside, makeProject, mapsOf, projectOf, stage, usedBy, usesOf } from '../electron/project';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'mallet-project-')); afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f: string, s = f) => { const p = path.join(tmp, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, s); return p; };
const game = { name: 'Portal 2', dir: path.join(tmp, 'game') } as Game; mkdirSync(game.dir, { recursive: true });
const vmf = '"entity"\n{\n"classname" "func_instance"\n"file" "instances/door.vmf"\n}\n"side"\n{\n"material" "MINE/WALL"\n}\n';

test('finds custom files a map uses, through materials, scripts and instances', async () => {
  const own = new Map(Object.entries({ 'materials/mine/wall.vmt': '"LightmappedGeneric" { "$basetexture" "mine/wall_color" }', 'materials/mine/wall_color.vtf': 'x', 'scripts/vscripts/door.nut': 'IncludeScript("lib/more")', 'scripts/vscripts/lib/more.nut': '', 'sound/mine/hum.wav': '', 'materials/mine/unused.vmt': '' }).map(([k, v]) => [k, put('loose/' + k, v)]));
  const inst = put('maps/instances/door.vmf', '\t"vscripts" "door.nut"\n\t"message" "mine/hum.wav"\n');
  const u = await usedBy(vmf, (p) => own.get(p) ?? null, async (f) => f === 'instances/door.vmf' ? { path: inst, text: readFileSync(inst, 'utf8') } : null);
  expect([...u.files.keys()].sort()).toEqual([...own.keys()].filter((k) => !k.includes('unused')).sort());
  const p = await makeProject({ parent: tmp, name: 'Exit Chamber', text: vmf, game, used: [...u.files, ...u.maps] });
  expect(path.basename(p.map)).toBe('exit_chamber.vmf'); expect(p.copied).toBe(6);
  expect(readFileSync(p.map, 'utf8')).toBe(vmf); expect(existsSync(inst)).toBe(true);
  expect(existsSync(path.join(tmp, 'exit_chamber/instances/door.vmf'))).toBe(true);
  expect((await projectOf(p.map))?.name).toBe('exit_chamber'); expect(await projectOf(inst)).toBeNull();
  await expect(makeProject({ parent: tmp, name: 'exit chamber', text: '', game, used: [] })).rejects.toThrow('already');
});
test('a compile borrows the game folder and leaves it as it was', async () => {
  const map = path.join(tmp, 'exit_chamber/exit_chamber.vmf'), theirs = put('game/materials/mine/wall.vmt', 'theirs'), before = readdirSync(game.dir, { recursive: true }).sort();
  const s = (await stage(game, map))!;
  expect(s.clash).toEqual(['materials/mine/wall.vmt']); expect(existsSync(path.join(game.dir, 'scripts/vscripts/lib/more.nut'))).toBe(true); expect(readFileSync(theirs, 'utf8')).toBe('theirs');
  // Someone changes a copy while it is there: that one stays.
  put('game/sound/mine/hum.wav', 'changed by hand'); await s.undo();
  expect(readdirSync(game.dir, { recursive: true }).sort()).toEqual([...before, 'sound', path.join('sound', 'mine'), path.join('sound', 'mine', 'hum.wav')].sort()); rmSync(path.join(game.dir, 'sound'), { recursive: true });
  // After a crash, the next compile clears the copies first.
  await stage(game, map); const again = (await stage(game, map))!; await again.undo();
  expect(readdirSync(game.dir, { recursive: true }).sort()).toEqual(before);
  expect(await stage(game, path.join(tmp, 'maps/instances/door.vmf'))).toBeNull();
});
test('a project holds several maps that share its files', async () => {
  const one = await makeProject({ parent: tmp, name: 'Pack', text: '"entity"\n{\n"vscripts" "both.nut"\n"message" "a/one.wav"\n}\n', game, used: [['scripts/vscripts/both.nut', put('loose/both.nut', 'x')], ['sound/a/one.wav', put('loose/one.wav')]] }), p = (await projectOf(one.map))!;
  const text = '"entity"\n{\n"vscripts" "both.nut"\n"message" "a/two.wav"\n}\n', two = await addMap(p, { name: 'Second Room', text, used: [['scripts/vscripts/both.nut', put('loose/other.nut', 'different')], ['sound/a/two.wav', put('loose/two.wav')]] });
  expect(path.basename(two.map)).toBe('second_room.vmf'); expect(two.copied).toBe(1); expect(two.kept).toEqual(['scripts/vscripts/both.nut']); expect(readFileSync(path.join(p.root, 'scripts/vscripts/both.nut'), 'utf8')).toBe('x');
  writeFileSync(path.join(p.root, 'pack_here.vmf'), '"mallet_here" "1"'); writeFileSync(path.join(p.root, 'right_here.vmf'), '');
  expect((await mapsOf(p.root)).map((m) => m.path)).toEqual(['pack.vmf', 'right_here.vmf', 'second_room.vmf']);
  const q = (await projectOf(two.map))!; expect([q.name, q.map]).toEqual(['pack', two.map]);
  const u = await usesOf(q, text, async () => null); expect([...u.here].sort()).toEqual(['scripts/vscripts/both.nut', 'sound/a/two.wav']); expect([...u.others].sort()).toEqual(['scripts/vscripts/both.nut', 'sound/a/one.wav']);
  await expect(addMap(q, { name: 'PACK', text: '' })).rejects.toThrow('already'); expect(inside(p.root, 'second_room.vmf')).toBe(two.map); expect(() => inside(p.root, '../x.vmf')).toThrow();
});
test('paths cannot leave the project', () => { for (const f of ['../a.nut', 'scripts/../../a', 'C:/x', 'project.json', '']) expect(() => inside(tmp, f)).toThrow(); expect(inside(tmp, 'scripts/vscripts/a.nut')).toBe(path.join(tmp, 'scripts/vscripts/a.nut')); });

/** Reads the blocks back the way a graphics card does. */
function show(d: Uint8Array, w: number, h: number, size: number) {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), out = new Uint8Array(w * h * 4), c = (x: number) => [((x >> 11) & 31) * 255 / 31, ((x >> 5) & 63) * 255 / 63, (x & 31) * 255 / 31];
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
    const at = ((y >> 2) * (w >> 2) + (x >> 2)) * size, q = at + size - 8, a = v.getUint16(q, true), b = v.getUint16(q + 2, true), A = c(a), B = c(b), bits = v.getUint32(q + 4, true);
    if (size === 8 && a < b) throw new Error('A block means something else'); const al = size === 16 ? BigInt(v.getUint32(at + 2, true)) | BigInt(v.getUint16(at + 6, true)) << 32n : 0n, a0 = d[at], a1 = d[at + 1];
    for (let i = 0; i < 16; i++) { const k = (bits >>> (i * 2)) & 3, o = ((y + (i >> 2)) * w + x + (i & 3)) * 4; for (let n = 0; n < 3; n++) out[o + n] = Math.round([A[n], B[n], (2 * A[n] + B[n]) / 3, (A[n] + 2 * B[n]) / 3][k]); const s = Number((al >> BigInt(i * 3)) & 7n); out[o + 3] = size === 8 ? 255 : s === 0 ? a0 : s === 1 ? a1 : Math.round((a0 * (8 - s) + a1 * (s - 1)) / 7); }
  }
  return out;
}
test('a picture becomes a texture that looks the same', async () => {
  for (const clear of [false, true]) {
    const w = 64, h = 32, px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x * 4, y * 8, 255 - x * 4, clear ? Math.min(255, x * 5) : 255], (y * w + x) * 4);
    const v = await readVTF(writeVTF(getTexture(px, w, h)), 4096); expect([v.width, v.height, v.mips.length, v.format]).toEqual([64, 32, 7, clear ? 15 : 13]);
    const got = show(v.mips[0].data, w, h, clear ? 16 : 8); let e = 0; for (let i = 0; i < px.length; i++) e += Math.abs(got[i] - px[i]); expect(e / px.length).toBeLessThan(6);
  }
  expect(() => getTexture(new Uint8Array(12), 3, 1)).toThrow('powers of two');
  const p = (await projectOf(path.join(tmp, 'exit_chamber/exit_chamber.vmf')))!, flat = new Uint8Array(256).fill(255);
  expect(await addTexture(p, 'C:\\pics\\My Wall!.png', flat, 8, 8)).toBe('exit_chamber/my_wall'); expect(await addTexture(p, 'my wall.png', flat, 8, 8)).toBe('exit_chamber/my_wall_2');
});
