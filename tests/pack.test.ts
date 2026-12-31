import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { addToPak, checkPack, pack, shippedIn } from '../electron/pack';
import { readParts, tidy } from '../src/core/assets';
import { crc32, LUMP, packPak, readBSP, readGame, readPak, withLumps, writeBSP } from '../src/core/bsp';
import type { Game } from '../src/api';
import { P2CE } from './util';

const P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2';
const bytes = (s: string) => Buffer.from(s, 'latin1');

/** A model file with one texture and no shape: enough to be followed. */
function mdl(texture: string, dir: string): Buffer {
  const d = Buffer.alloc(600); let p = 480;
  const str = (s: string) => { const at = p; d.write(s + '\0', p, 'latin1'); p += s.length + 1; return at; };
  d.write('IDST'); d.writeInt32LE(49, 4);
  d.writeInt32LE(1, 204); d.writeInt32LE(408, 208); d.writeInt32LE(str(texture) - 408, 408);
  d.writeInt32LE(1, 212); d.writeInt32LE(472, 216); d.writeInt32LE(str(dir), 472);
  d.writeInt32LE(1, 220); d.writeInt32LE(1, 224); d.writeInt32LE(476, 228);
  return d;
}
const model = (name: string, phy = '') => Object.fromEntries([['.mdl', mdl('skin', 'models\\zz\\')], ['.vvd', bytes('vvd')], ['.dx90.vtx', bytes('vtx')], ['.dx80.vtx', bytes('old')], ['.phy', bytes(`solid ${phy}\0`)]].map(([e, d]) => [name + e, d as Buffer]));
const basic = (t: string) => bytes(`"UnlitGeneric"\n{\n"$basetexture" "${t}"\n}\n`);
const CUSTOM: Record<string, Buffer> = {
  'materials/zz/wall_base.vmt': bytes('LightmappedGeneric\n{\n$basetexture "zz\\wall"\n"$bumpmap" "zz/wall_normal"\n"$envmap" "env_cubemap"\n}\n'),
  'materials/zz/wall.vmt': bytes('patch\n{\ninclude "materials/zz/wall_base.vmt"\ninsert\n{\n$detail zz/wall_detail.vtf\n}\n}\n'),
  'materials/zz/broken.vmt': basic('zz/not_here'), 'materials/zz/glow.vmt': basic('zz/glow'), 'materials/zz/lay.vmt': basic('zz/glow'), 'materials/zz/unused.vmt': basic('zz/unused'), 'materials/zz/unused.vtf': bytes('x'),
  ...Object.fromEntries(['wall', 'wall_normal', 'wall_detail', 'glow', 'flash', 'skin'].map((t) => [`materials/zz/${t}.vtf`, bytes('VTF ' + t)])), 'materials/models/zz/skin.vmt': basic('zz/skin'),
  ...model('models/zz/crate', 'break { "model" "zz\\gib" "health" "1" }'), ...model('models/zz/gib'), ...model('models/zz/spawned'),
  ...Object.fromEntries(['hum', 'a', 'b', 'scr', 'vo', 'loop'].map((s) => [`sound/zz/${s}.wav`, bytes('RIFF' + s)])),
  'scripts/game_sounds_zz.txt': bytes('"ZZ.Rnd"\n{\n"rndwave"\n{\n"wave" ")zz/a.wav"\n"wave" "zz\\b.wav"\n}\n}\n"ZZ.Scr"\n{\n"wave" "zz/scr.wav"\n}\n'),
  'scripts/soundscapes_other.txt': bytes('"zz.scape"\n{\n"playlooping"\n{\n"wave" "zz/loop.wav"\n}\n}\n'),
  'scripts/vscripts/zz/main.nut': bytes('// IncludeScript("zz/commented")\nIncludeScript("zz/lib");\nself.PrecacheModel("models/zz/spawned.mdl");\nself.EmitSound("ZZ.Scr")\nSendToConsole("r_screenoverlay zz/lay")\n'),
  'scripts/vscripts/zz/lib.nut': bytes('function f() { DoIncludeScript("zz/gone", this) }\n'), 'scripts/vscripts/zz/run.nut': bytes('x <- 1\n'),
  'scenes/zz/hi.vcd': bytes('event speak "x"\n{\ntime 0 1\nparam "zz/vo.wav"\n}\n'), 'materials/correction/zz.raw': bytes('raw'),
};
const UNUSED = ['materials/zz/unused.vmt', 'materials/zz/unused.vtf', ...['crate', 'gib', 'spawned'].map((m) => `models/zz/${m}.dx80.vtx`)];
const WANTED = Object.keys(CUSTOM).filter((k) => !UNUSED.includes(k)).sort();
const LOST = ['materials/zz/not_here.vtf', 'scripts/vscripts/zz/gone.nut', 'sound/zz/lost.wav'];
const ent = (o: Record<string, string>) => `{\n${Object.entries(o).map(([k, v]) => `"${k}" "${v}"\n`).join('')}}\n`;
const ENTS = ([
  { classname: 'prop_dynamic', model: 'models/zz/crate.mdl', targetname: 'box' }, { classname: 'ambient_generic', message: 'zz/hum.wav' }, { classname: 'ambient_generic', message: 'ZZ.Rnd' }, { classname: 'ambient_generic', message: 'zz/lost.wav', targetname: 'lost' },
  { classname: 'logic_script', vscripts: 'zz/main.nut' }, { classname: 'logic_relay', OnTrigger: 'scr\x1bRunScriptFile\x1bzz/run\x1b0\x1b-1' }, { classname: 'logic_choreographed_scene', SceneFile: 'scenes/zz/hi.vcd' }, { classname: 'env_soundscape', soundscape: 'zz.scape' },
  { classname: 'env_soundscape_proxy', MainSoundscapeName: 'an_entity' }, { classname: 'color_correction', filename: 'materials/correction/zz.raw' }, { classname: 'env_sprite', model: 'zz/glow.vmt' }, { classname: 'env_projectedtexture', texturename: 'zz/flash' },
  { classname: 'infodecal', texture: 'zz/wall' }, { classname: 'infodecal', texture: 'zz/broken' }, { classname: 'point_teleport', model: 'models/editor/zz_helper.mdl' }, { classname: 'prop_dynamic', model: '*1' },
] as Record<string, string>[]).map(ent).join('');

let dir = '', n = 0;
beforeAll(() => { dir = mkdtempSync(path.join(tmpdir(), 'mallet-pack-')); put(path.join(dir, 'custom'), CUSTOM); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function put(root: string, files: Record<string, Buffer>) { for (const [k, d] of Object.entries(files)) { const f = path.join(root, k); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, d); } }
function game(folders: string[], app?: number): Game {
  const root = path.join(dir, `game${n++}`); mkdirSync(root);
  writeFileSync(path.join(root, 'gameinfo.txt'), `"GameInfo"\n{\nFileSystem\n{\n${app ? `SteamAppId ${app}\n` : ''}SearchPaths\n{\n${folders.map((f) => `Game "${f.replace(/\\/g, '/')}"\n`).join('')}}\n}\n}\n`);
  return { id: path.join(root, 'gameinfo.txt'), name: 'Test', root, bin: P2 + '/bin', dir: root, fgd: P2 + '/bin/portal2.fgd', exe: null, mapDir: root };
}
/** A copy of a compiled test map with entities that use the made-up files, and one file already packed. */
function map(name: string): string {
  const b = readBSP(readFileSync(path.join('tests/light/maps', name))), old = Buffer.from(b.lumps[LUMP.ENTITIES].data).toString('latin1').replace(/\0+$/, '');
  const f = path.join(dir, `m${n++}.bsp`);
  writeFileSync(f, writeBSP(withLumps(b, { [LUMP.ENTITIES]: { data: bytes(old + ENTS + '\0') }, [LUMP.PAKFILE]: { data: packPak([...readPak(b), { name: 'materials/maps/x/c0_0_0.vtf', data: bytes('cubemap') }]) } })));
  return f;
}
const ours = (l: { path: string }[]) => l.map((x) => x.path).filter((p) => /zz|soundscapes_other/.test(p));

test('paths', () => { expect(tidy(' Materials\\Zz//a/../B.vmt ')).toBe('materials/zz/b.vmt'); expect(tidy('../x')).toBe(''); });
test('model parts', () => expect(readParts(mdl('skin', 'models\\zz\\'))).toMatchObject({ textures: ['skin'], dirs: ['models/zz'], skins: [[0]] }));
test('adding to a pack leaves its bytes alone', () => {
  const old = packPak([{ name: 'a.txt', data: bytes('one') }, { name: 'b.txt', data: bytes('two') }]), now = addToPak(old, [{ name: 'c.txt', data: bytes('three') }]);
  const at = new DataView(old.buffer, old.byteOffset).getUint32(old.length - 6, true);
  expect(Buffer.compare(now.subarray(0, at), old.subarray(0, at))).toBe(0);
  expect(addToPak(new Uint8Array(0), [{ name: 'c.txt', data: bytes('three') }]).length).toBeGreaterThan(0);
  expect(() => addToPak(bytes('x'.repeat(40)), [])).toThrow();
});

describe.each(['p2_bump.bsp', 'ce_bump.bsp'])('made-up files in %s', (name) => {
  test('finds, packs and keeps', async () => {
    const f = map(name), g = game([path.join(dir, 'custom')]), before = readFileSync(f), look = await checkPack(f, g);
    expect(readFileSync(f).equals(before)).toBe(true); expect(look.wrote).toBe(false);
    expect(ours(look.added)).toEqual(WANTED); expect(ours(look.missing)).toEqual(LOST);
    expect(look.missing.find((m) => m.path === LOST[2])!.by).toEqual(['ambient_generic "lost"']);
    expect(look.notes.join('\n')).toMatch(/game_sounds_zz\.txt by itself/);
    const r = await pack(f, g), was = readBSP(before), now = readBSP(readFileSync(f)), files = new Map(readPak(now).map((x) => [x.name, x]));
    expect(r.wrote).toBe(true); expect(r.added).toEqual(look.added); expect(r.bytes).toBe(r.added.reduce((s, x) => s + x.size, 0));
    for (const k of WANTED) { expect(CUSTOM[k].equals(files.get(k)!.data), k).toBe(true); expect(files.get(k)!.crc).toBe(crc32(CUSTOM[k])); }
    for (const x of readPak(was)) expect(Buffer.compare(files.get(x.name)!.data, x.data), x.name).toBe(0);
    now.lumps.forEach((l, i) => { if (i !== LUMP.PAKFILE && i !== LUMP.GAME) expect(Buffer.compare(l.data, was.lumps[i].data), `lump ${i}`).toBe(0); });
    expect(readGame(now).map((x) => Buffer.from(x.data).toString('hex'))).toEqual(readGame(was).map((x) => Buffer.from(x.data).toString('hex')));
    // Someone else's computer, without the folder.
    const bare = await checkPack(f, game([]));
    expect(ours(bare.added)).toEqual([]); expect(ours(bare.missing)).toEqual(LOST);
    // Nothing left to add: not even the time of the file changes.
    const done = readFileSync(f), old = new Date(1e12); utimesSync(f, old, old);
    const again = await pack(f, g);
    expect(again.wrote).toBe(false); expect(again.added).toEqual([]); expect(readFileSync(f).equals(done)).toBe(true); expect(statSync(f).mtimeMs).toBe(1e12);
    expect(readdirSync(dir).filter((x) => x.startsWith(path.basename(f)))).toEqual([path.basename(f)]);
  });
  test('writes the lists the game loads with the map', async () => {
    const f = map(name), g = game([path.join(dir, 'custom')]), id = path.basename(f, '.bsp'), r = await pack(f, g, { lists: true });
    expect(r.added.map((a) => a.path)).toEqual(expect.arrayContaining([`maps/${id}_level_sounds.txt`, `scripts/soundscapes_${id}.txt`]));
    expect((await checkPack(f, g)).notes.join('\n')).not.toMatch(/by itself/);
  });
  test('a failed write leaves the map', async () => {
    const f = map(name), before = readFileSync(f);
    await expect(pack(f, game([path.join(dir, 'custom')]), { out: path.join(dir, 'no', 'folder.bsp') })).rejects.toThrow();
    expect(readFileSync(f).equals(before)).toBe(true);
  });
});

describe('hard cases', () => {
  /** What a map with these entities gets from a folder with these files. */
  async function run(files: Record<string, Buffer>, ents: Record<string, string>[], pak: Parameters<typeof packPak>[0] = []) {
    const root = path.join(dir, `hard${n++}`), f = path.join(root, 'Odd Name (v2).BSP'), b = readBSP(readFileSync('tests/light/maps/p2_bump.bsp')); mkdirSync(root); put(root, files);
    writeFileSync(f, writeBSP(withLumps(b, { [LUMP.ENTITIES]: { data: bytes(ents.map(ent).join('') + '\0') }, [LUMP.PAKFILE]: { data: packPak([...readPak(b), ...pak]) } })));
    const r = await pack(f, game([root]));
    return { f, r, added: r.added.map((a) => a.path), missing: r.missing.map((m) => m.path) };
  }
  const sprite = (m: string) => ({ classname: 'env_sprite', model: m }), one = { 'materials/zz/a.vmt': basic('zz/a'), 'materials/zz/a.vtf': bytes('x') }, both = Object.keys(one);
  test('capitals, backslashes, spaces and names that look like numbers', async () => {
    const files = { 'Materials/ZZ Dir/My Wall.VMT': bytes('UnlitGeneric\n{\n$basetexture "3DZZ\\Wall.TGA"\n$bumpmap "-zz/n"\n$detail _zz/d\n$envmapmask 0\n$phongexponenttexture 4zz/gone\n}\n'), 'materials/3dzz/wall.vtf': bytes('x'), 'materials/-zz/n.vtf': bytes('x'), 'materials/_zz/d.vtf': bytes('x') };
    const r = await run(files, [sprite('MATERIALS\\ZZ Dir/./my wall')]);
    expect(r.added).toEqual(Object.keys(files).map((k) => k.toLowerCase()).sort()); expect(r.missing).toContain('materials/4zz/gone.vtf');
  });
  test('stand-ins for what the game draws stay out', async () => {
    const r = await run({ 'materials/zz/a.vmt': basic('_rt_Camera'), 'materials/_rt_camera.vtf': bytes('x') }, [sprite('zz/a')]);
    expect(r.added).toEqual(['materials/zz/a.vmt']); expect(r.missing).not.toContain('materials/_rt_camera.vtf');
  });
  test('accents, and a name that cannot be stored', async () => {
    const r = await run({ 'materials/zz/caf\u00e9.vmt': basic('zz/caf\u00e9'), 'materials/zz/caf\u00e9.vtf': bytes('x'), 'scripts/soundscapes_\u0436.txt': bytes('zz.s\n{\nwave zz/l.wav\n}\n'), 'sound/zz/l.wav': bytes('x') }, [sprite('zz/caf\u00e9'), { classname: 'env_soundscape', soundscape: 'zz.s' }]);
    expect(r.added).toEqual(['materials/zz/caf\u00e9.vmt', 'materials/zz/caf\u00e9.vtf', 'sound/zz/l.wav']); expect(r.r.notes.join()).toMatch(/soundscapes_\u0436\.txt was not packed/);
  });
  test('a name packed twice, and a compressed material', async () => {
    const v = basic('zz/a'), r = await run(one, [sprite('zz/a')], [{ name: 'zz/dup', data: bytes('one') }, { name: 'ZZ/Dup', data: bytes('three') }, { name: 'Materials/ZZ/A.vmt', data: deflateRawSync(v), method: 8, crc: crc32(v), size: v.length }]);
    expect(r.added).toEqual([both[1]]); expect(readPak(readBSP(readFileSync(r.f))).filter((x) => x.name === 'zz/dup').map((x) => x.data.length)).toEqual([3, 5]);
  });
  test('a sound list with a byte order mark', async () => {
    const files = { 'scripts/game_sounds_zz.txt': bytes('\xef\xbb\xbf"ZZ.One"\n{\n"wave" "zz/one.wav"\n}\n'), 'sound/zz/one.wav': bytes('x') };
    expect((await run(files, [{ classname: 'ambient_generic', message: 'ZZ.One' }])).added).toEqual(Object.keys(files));
  });
  test('swapped skies, slideshows, and names in outputs', async () => {
    const sky = Object.fromEntries(['rt', 'bk', 'lf', 'ft', 'up'].flatMap((s) => [[`materials/skybox/zz${s}.vmt`, basic(`skybox/zz${s}`)], [`materials/skybox/zz${s}.vtf`, bytes('x')]])), files = { ...sky, 'materials/vgui/zz/1.vmt': basic('zz/a'), ...one, 'materials/zz/cookie.vtf': bytes('x'), 'sound/zz/late.wav': bytes('x') };
    const r = await run(files, [{ classname: 'skybox_swapper', SkyboxName: 'ZZ' }, { classname: 'vgui_slideshow_display', directory: 'ZZ' }, sprite('zz/a'), { classname: 'logic_relay', OnTrigger: 'l\x1bSpotlightTexture\x1bzz/cookie\x1b0\x1b-1', OnSpawn: 'l\x1bAddOutput\x1bOnUser1 p:Command:play zz/late.wav:0:-1\x1b0\x1b-1' }]);
    expect(r.added).toEqual(Object.keys(files).sort()); expect(r.missing).toContain('materials/skybox/zzdn.vmt');
  });
  test('a read-only map is left alone', async () => {
    const { f } = await run({}, [sprite('zz/a')]), before = readFileSync(f), g = game([path.join(dir, 'late')]); put(path.join(dir, 'late'), one); chmodSync(f, 0o444);
    await expect(pack(f, g)).rejects.toThrow('read-only'); expect(readFileSync(f).equals(before)).toBe(true); chmodSync(f, 0o666);
    expect((await pack(f, g)).added.map((a) => a.path)).toEqual(both);
  });
});

describe.runIf(existsSync(P2 + '/portal2/gameinfo.txt'))('with Portal 2', () => {
  const own = ['portal2_dlc2', 'portal2_dlc1', 'update', 'portal2'].map((d) => `${P2}/${d}`);
  test('the game\'s own files stay out', async () => {
    const f = map('p2_bump.bsp'), g = game([path.join(dir, 'custom'), ...own], 620), r = await pack(f, g);
    expect(r.added.map((a) => a.path).sort()).toEqual(WANTED); expect(r.missing.map((m) => m.path)).toEqual(LOST); expect(r.changed).toEqual([]);
    const bare = await checkPack(f, game(own, 620));
    expect(bare.added).toEqual([]); expect(bare.missing.map((m) => m.path)).toEqual(LOST);
  }, 60000);
  test('a project\'s own files go in unused, the game\'s do not', async () => {
    const root = path.join(dir, 'proj'); put(root, { 'scripts/vscripts/zz/inner.nut': bytes('x <- 1') });
    const f = map('p2_bump.bsp'), g = game([root, ...own], 620), carry = ['scripts/vscripts/zz/inner.nut', 'Scripts\\VScripts\\ZZ\\inner.nut', 'materials/tools/toolsnodraw.vmt', 'scripts/not_there.nut'];
    expect((await checkPack(f, g)).added).toEqual([]);
    const r = await pack(f, g, { carry }); expect(r.added.map((a) => a.path)).toEqual(['scripts/vscripts/zz/inner.nut']); expect(r.wrote).toBe(true);
    expect((await pack(f, g, { carry })).wrote).toBe(false);
  }, 60000);
  test('a changed copy of a game file is told apart', async () => {
    const root = path.join(dir, 'over'); put(root, { 'materials/tools/toolsnodraw.vmt': basic('zz/glow') });
    const f = map('p2_bump.bsp'), t = 'materials/tools/toolsnodraw.vmt';
    writeFileSync(f, writeBSP(withLumps(readBSP(readFileSync(f)), { [LUMP.ENTITIES]: { data: bytes('{\n"classname" "worldspawn"\n}\n{\n"classname" "infodecal"\n"texture" "tools/toolsnodraw"\n}\n\0') } })));
    const g = game([root, path.join(dir, 'custom'), ...own], 620), r = await checkPack(f, g);
    expect(r.changed.map((c) => c.path)).toEqual([t]); expect(r.added).toEqual([]);
    expect((await checkPack(f, g, { changed: true })).added.map((a) => a.path).sort()).toEqual([t, 'materials/zz/glow.vtf']);
  }, 60000);
  const real = ['sp_a1_intro2', 'sp_a2_laser_intro', 'mp_coop_start'].map((m) => `${P2}/portal2/maps/${m}.bsp`).filter((m) => existsSync(m));
  test('Valve\'s maps need nothing', async () => { for (const m of real) { const r = await checkPack(m, game(own, 620)); expect(r.added, m).toEqual([]); } }, 60000);
});
describe.runIf(existsSync(P2CE + '/p2ce/gameinfo.txt'))('with Community Edition', () => {
  test('the game\'s own files stay out', async () => {
    const own = [P2CE + '/p2ce', P2CE + '/portal2/portal2/portal2_dir.vpk', P2CE + '/portal2/portal2'], f = map('ce_bump.bsp'), r = await pack(f, game([path.join(dir, 'custom'), ...own], 440000));
    expect(r.added.map((a) => a.path).sort()).toEqual(WANTED); expect(r.missing.map((m) => m.path)).toEqual(LOST);
    expect((await checkPack(f, game(own, 440000))).added).toEqual([]);
  }, 60000);
});
describe.runIf(existsSync(P2 + '/portal2/scripts/vscripts/choreo/demo/glados.nut'))('files Steam installed', () => {
  test('loose game files are told from others', () => {
    const is = shippedIn(P2)!;
    expect(is).toBeTruthy(); expect(is(P2 + '/portal2/scripts/vscripts/choreo/demo/glados.nut')).toBe(true); expect(is(P2 + '/PORTAL2/SCRIPTS/VSCRIPTS/CHOREO/DEMO/GLADOS.NUT')).toBe(true);
    expect(is(P2 + '/portal2/scripts/vscripts/not_there.nut')).toBe(false); expect(is(import.meta.filename)).toBe(false);
    expect(shippedIn(tmpdir())).toBe(null);
  });
});
