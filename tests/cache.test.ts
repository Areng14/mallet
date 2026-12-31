import { execFileSync } from 'node:child_process';
import { promises as fs, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { Cache } from '../electron/cache';
import type { CompileJob, Game } from '../src/api';
import { entities, LUMP, readBSP, readPak, withLumps, withPak, writeBSP } from '../src/core/bsp';

const tmp = mkdtempSync(path.join(tmpdir(), 'mallet-cache-')), own = path.join(import.meta.dirname, 'light/maps/ce_sun.bsp'), base = path.join(tmp, 'maps/m'), store = path.join(tmp, 'store'), dir = path.join(tmp, 'game');
const g: Game = { id: path.join(dir, 'gameinfo.txt'), name: 'g', root: tmp, bin: tmp, dir, fgd: '', exe: null, mapDir: path.join(tmp, 'maps') } as Game;
const job: CompileJob = { map: base + '.vmf', vis: 'fast', light: 'fast', hdr: true, onlyEnts: false, run: false };
beforeAll(() => { process.env.MALLET_STAMP = path.join(tmp, 'mstamp.exe'); execFileSync('go', ['build', '-o', process.env.MALLET_STAMP, '.'], { cwd: path.join(import.meta.dirname, '../compiler/stamp') }); }, 60000);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const vmf = (extra = '', version = 1) => `versioninfo\n{\n\t"mapversion" "${version}"\n}\nworld\n{\n\t"id" "1"\n\t"mapversion" "${version}"\n\t"classname" "worldspawn"\n${extra}}\n`;
const open = (j: Partial<CompileJob> = {}) => Cache.open(g, { ...job, ...j }, base, [], store).then((c) => c!);
const text = (s: string) => new TextEncoder().encode(s + '\0'), ents = (b: Uint8Array) => entities(readBSP(b)).map((e) => `{\n${e.map((x) => `"${x.key}" "${x.value}"`).join('\n')}\n}`).join('\n');
/** The map as vbsp would leave it, with more entities. */
const built = async (more = '') => { const d = await fs.readFile(own), b = readBSP(d); await fs.writeFile(base + '.bsp', writeBSP(withLumps(b, { [LUMP.ENTITIES]: { data: text(ents(d) + '\n' + more) } }))); };
let runs = 0;
const light = async () => { runs++; const f = base + '.bsp', b = readBSP(await fs.readFile(f)); await fs.writeFile(f, writeBSP(withPak(withLumps(b, { [LUMP.LIGHTING_HDR]: { data: new Uint8Array(4321).fill(7), version: 3 } }), [{ name: 'sp_hdr_0.vhv', data: new Uint8Array([1, 2, 3]) }]))); return true; };
const relit = async (more: string, j?: Partial<CompileJob>, options = 'fast') => { await built(more); const n = runs, r = await (await open(j)).step('light', options, light); expect(r).toBe(runs === n); return r; };
beforeEach(async () => { for (const d of [store, dir]) rmSync(d, { recursive: true, force: true }); for (const d of ['maps/instances', 'game/materials']) await fs.mkdir(path.join(tmp, d), { recursive: true }); await fs.writeFile(path.join(dir, 'gameinfo.txt'), '"GameInfo"\n{\n\tFileSystem\n\t{\n\t\tSearchPaths\n\t\t{\n\t\t\tGame |gameinfo_path|.\n\t\t}\n\t}\n}\n'); await fs.writeFile(base + '.vmf', vmf()); await fs.writeFile(base + '.prt', 'PRT1'); });
const relay = '{\n"classname" "logic_relay"\n"targetname" "a"\n"OnTrigger" "b,Kill,,0,-1"\n}', lamp = (c: string) => `{\n"classname" "light"\n"_light" "${c}"\n"origin" "0 0 0"\n}`;

test('a logic change keeps the light and the new entities', async () => {
  expect(await relit('')).toBe(false); expect(await relit('')).toBe(true); expect(await relit(relay)).toBe(true);
  const reused = await fs.readFile(base + '.bsp'); await built(relay); await light(); const fresh = await fs.readFile(base + '.bsp');
  expect(Buffer.compare(reused, fresh)).toBe(0); expect(ents(reused)).toContain('logic_relay'); expect(readPak(readBSP(reused)).some((f) => f.name === 'sp_hdr_0.vhv')).toBe(true);
});
test('glows that lighting added come back with the light, after the entities of now', async () => {
  const glow = '{\n"classname" "env_lightglow"\n"origin" "1 2 3"\n}\n', lit = async () => { await light(); const f = base + '.bsp', d = await fs.readFile(f); await fs.writeFile(f, writeBSP(withLumps(readBSP(d), { [LUMP.ENTITIES]: { data: text(ents(d) + '\n' + glow) } }))); return true; };
  const step = async (more: string) => { await built(more); const n = runs; await (await open()).step('light', 'fast', lit); return runs === n; };
  expect(await step('')).toBe(false); expect(await step(relay)).toBe(true);
  const e = ents(await fs.readFile(base + '.bsp')); expect(e.split('env_lightglow').length).toBe(2); expect(e.indexOf('logic_relay')).toBeLessThan(e.indexOf('env_lightglow')); expect(e).toContain('logic_relay');
});
test('a change that light depends on runs the step again', async () => {
  await relit(lamp('255 255 255 200'));
  expect(await relit(lamp('255 0 0 200'))).toBe(false);
  expect(await relit(lamp('255 0 0 200'), {}, 'full')).toBe(false); expect(await relit(lamp('255 0 0 200'))).toBe(true);
  // A light can point at a logic entity, whose place then matters.
  const spot = (o: string) => `{\n"classname" "light_spot"\n"target" "a"\n}\n{\n"classname" "info_target"\n"targetname" "A"\n"origin" "${o}"\n}`;
  await relit(spot('0 0 0')); expect(await relit(spot('0 0 64'))).toBe(false);
  // An output changes nothing; an ordinary setting of a door does.
  const door = (o: string, k: string) => `{\n"classname" "func_door"\n"model" "*1"\n"OnOpen" "${o},Kill,,0,-1"\n"vrad_brush_cast_shadows" "${k}"\n}`;
  await relit(door('x', '0')); expect(await relit(door('y', '0'))).toBe(true); expect(await relit(door('y', '1'))).toBe(false);
});
test('a new or edited game file runs the step again', async () => {
  const f = path.join(dir, 'materials/a.vmt');
  await relit(''); await fs.writeFile(f, 'one'); expect(await relit('')).toBe(false); expect(await relit('')).toBe(true);
  await fs.mkdir(path.join(dir, 'sound')); await fs.writeFile(path.join(dir, 'sound/a.wav'), 'x'); expect(await relit('')).toBe(true);
  await fs.mkdir(path.join(dir, 'models/deep/er'), { recursive: true }); await fs.writeFile(path.join(dir, 'models/deep/er/a.mdl'), 'x'); expect(await relit('')).toBe(false);
  await fs.writeFile(path.join(dir, 'lights.rad'), 'x'); expect(await relit('')).toBe(false);
  utimesSync(f, new Date(5e11), new Date(5e11)); expect(await relit('')).toBe(false);
});
test('a failed step, a step that changed entities and a damaged file are not reused', async () => {
  await built(); await (await open()).step('light', 'fast', async () => { await light(); return false; }); expect(await relit('')).toBe(false);
  rmSync(store, { recursive: true }); await built(); await (await open()).step('light', 'fast', async () => { const f = base + '.bsp', d = await fs.readFile(f); await fs.writeFile(f, writeBSP(withLumps(readBSP(d), { [LUMP.ENTITIES]: { data: text(relay + '\n' + ents(d)) } }))); return true; }); expect(await relit('')).toBe(false);
  const f = path.join(store, readdirSync(store)[0], 'light-fast'), d = await fs.readFile(f); d[200] ^= 1; await fs.writeFile(f, d); expect(await relit('')).toBe(false);
  expect(await relit('', { scratch: true })).toBe(false); expect(await relit('')).toBe(true);
});
test('the whole map is reused only while nothing it came from has changed', async () => {
  const keep = async () => { await built(); await (await open()).keepWhole(); }, hit = async (j?: Partial<CompileJob>) => (await open(j)).whole();
  await keep(); const d = await fs.readFile(base + '.bsp'); await fs.writeFile(base + '.bsp', 'other'); expect(await hit()).toBe(true); expect(Buffer.compare(d, await fs.readFile(base + '.bsp'))).toBe(0);
  await fs.writeFile(base + '.vmf', vmf('', 2)); expect(await hit()).toBe(true); expect(await hit({ run: true })).toBe(true); expect(await hit({ light: 'full' })).toBe(false); expect(await hit({ scratch: true })).toBe(false);
  await fs.writeFile(base + '.vmf', vmf('\t"skyname" "x"\n')); expect(await hit()).toBe(false);
  // Instances count too, also one inside another and one that is not there yet.
  const file = (n: string) => `\t"file" "instances/${n}.vmf"\n`, inst = (n: string) => path.join(tmp, `maps/instances/${n}.vmf`);
  await fs.writeFile(base + '.vmf', vmf(file('a'))); await fs.writeFile(inst('a'), vmf(file('b'))); await keep(); expect(await hit()).toBe(true);
  await fs.writeFile(inst('b'), vmf()); expect(await hit()).toBe(false); await keep(); expect(await hit()).toBe(true);
  await fs.writeFile(inst('b'), vmf('\t"skyname" "x"\n')); expect(await hit()).toBe(false);
});
