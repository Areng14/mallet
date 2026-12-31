import { type Bsp, crc32, entities, readGame, staticProps, texNames } from './bsp';
import type { Fgd } from './fgd';
import { type KV, parseKV } from './kv';
import { soundFile } from './sound';

/** Where a file is found: in the map's own pack, only on this computer, in the game itself, or in another game that is mounted. */
export type Source = 'pak' | 'custom' | 'game' | 'other';
/** Paths are lower case with forward slashes. */
export interface Files {
  where(path: string): Promise<Source | null>;
  read(path: string): Promise<Uint8Array | null>;
  /** Every copy of a file, best first. */
  copies(path: string): Promise<{ from: Source; data: Uint8Array }[]>;
  /** Paths in a folder, and in the folders below it when `deep`. */
  list(folder: string, ext: string, deep?: boolean): Promise<string[]>;
}
export interface Asset { path: string; from: Source; by: string[] }
export interface Lost { path: string; by: string[] }
export type Named = 'sound' | 'soundscape' | 'particle';
/** A list with this name is loaded together with the map. */
export const listFor = (kind: Named, map: string) => kind === 'soundscape' ? `scripts/soundscapes_${map}.txt` : `maps/${map}_${kind === 'sound' ? 'level_sounds' : 'particles'}.txt`;
export interface Assets {
  files: Asset[]; missing: Lost[];
  /** Custom lists of sounds, soundscapes and particles the game does not load by itself, with the names the map uses. */
  unlisted: { path: string; kind: Named; names: string[] }[];
  notes: string[];
}

/** One form for a path, or '' for one that leaves the game's folders. */
export function tidy(p: string): string {
  const out: string[] = [];
  for (const s of p.trim().toLowerCase().replace(/\\/g, '/').split('/')) if (s === '..') { if (!out.pop()) return ''; } else if (s && s !== '.') out.push(s);
  return out.join('/');
}
const text = (d: Uint8Array) => new TextDecoder(d[0] === 0xff && d[1] === 0xfe ? 'utf-16le' : 'latin1').decode(d[0] === 0xef && d[1] === 0xbb && d[2] === 0xbf ? d.subarray(3) : d);
const under = (folder: string, p: string) => p.startsWith(folder) ? p : folder + p;

// Particle files are DMX: a table of strings, then elements, then what each element holds.
export interface Effect { name: string; materials: string[]; models: string[]; kids: string[] }
const DMX_SIZE = [0, 4, 4, 4, 1, 0, 0, 4, 4, 8, 12, 16, 12, 16, 64];
export function readPCF(d: Uint8Array): Effect[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), head = /^<!-- dmx encoding binary (\d+) format pcf \d+ -->\n\0/.exec(text(d.subarray(0, 80)));
  const ver = Number(head?.[1]);
  if (!head || ver < 2 || ver > 5) throw new Error('This particle file has an unknown format');
  let p = head[0].length;
  const i32 = () => { const x = v.getInt32(p, true); p += 4; return x; }, ref = () => { if (ver > 4) return i32(); const x = v.getUint16(p, true); p += 2; return x; };
  const str = () => { const e = d.indexOf(0, p); if (e < 0) throw new Error('This particle file stops early'); const s = text(d.subarray(p, e)); p = e + 1; return s; };
  const dict = Array.from({ length: ver > 3 ? i32() : ref() }, str);
  interface El { type: string; name: string; at: Map<string, string | number | number[]> }
  const all = Array.from({ length: i32() }, (): El => { const type = dict[ref()], name = ver > 3 ? dict[ref()] : str(); p += 16; return { type, name, at: new Map() }; });
  for (const e of all) for (let n = i32(); n > 0; n--) {
    const key = dict[ref()].toLowerCase(), t = d[p++], list = t > 14, kind = list ? t - 14 : t, count = list ? i32() : 1;
    if (kind === 1) { const l = Array.from({ length: count }, () => { const x = i32(); if (x === -2) str(); return x; }); e.at.set(key, list ? l : l[0]); }
    else if (kind === 5) { for (let k = 0; k < count; k++) { const s = !list && ver > 3 ? dict[ref()] : str(); if (!list) e.at.set(key, s); } }
    else if (kind === 6) for (let k = 0; k < count; k++) { const z = i32(); p += z; }
    else if (DMX_SIZE[kind]) p += DMX_SIZE[kind] * count; else throw new Error('This particle file holds an unknown kind of value');
    if (p > d.length) throw new Error('This particle file stops early');
  }
  return all.filter((e) => e.type === 'DmeParticleSystemDefinition').map((e) => {
    const parts = [e, ...[...e.at.values()].flatMap((x) => Array.isArray(x) ? x : []).map((i) => all[i]).filter((x) => x && x.type !== 'DmeParticleSystemDefinition')], str = (x: El, k: RegExp) => [...x.at].flatMap(([n, s]) => k.test(n) && typeof s === 'string' && s ? [s] : []);
    const kids = e.at.get('children');
    return { name: e.name, materials: parts.flatMap((x) => str(x, /^(.* )?material$/)), models: parts.flatMap((x) => str(x, /^sequence \d+ model$/)), kids: (Array.isArray(kids) ? kids : []).map((i) => { const c = all[i], k = c?.at.get('child'); return (typeof k === 'number' ? all[k]?.name : undefined) ?? c?.name ?? ''; }).filter(Boolean) };
  });
}

/** What a compiled model needs besides its own files. */
export function readParts(d: Uint8Array): { textures: string[]; dirs: string[]; skins: number[][]; models: string[]; sounds: string[]; particles: string[] } {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), I = (o: number) => v.getInt32(o, true), str = (o: number, max = d.length) => { let e = o; while (e < max && d[e]) e++; return text(d.subarray(o, e)); };
  if (I(0) !== 0x54534449) throw new Error('Not a model file');
  const refs = I(220), sounds: string[] = [], particles: string[] = [];
  for (let s = 0, at = I(192); s < I(188); s++, at += 212) for (let k = 0, e = at + I(at + 28); k < I(at + 24); k++, e += 80) {
    const id = I(e + 4), name = I(e + 8) & 1024 ? str(e + I(e + 76)) : '', opt = str(e + 12, e + 76).trim();
    if (!opt) continue;
    if (/^AE_(CL|SV)_PLAYSOUND$/.test(name) || !name && (id === 1004 || id === 1008 || id === 5004)) sounds.push(opt);
    else if (name === 'AE_CL_CREATE_PARTICLE_EFFECT') particles.push(opt.split(/\s+/)[0]);
  }
  return {
    textures: Array.from({ length: I(204) }, (_, i) => { const o = I(208) + i * 64; return tidy(str(o + I(o))); }), dirs: Array.from({ length: I(212) }, (_, i) => tidy(str(I(I(216) + i * 4)))),
    skins: Array.from({ length: I(224) }, (_, f) => Array.from({ length: refs }, (_, r) => v.getInt16(I(228) + (f * refs + r) * 2, true))),
    models: Array.from({ length: I(336) }, (_, i) => { const o = I(340) + i * 8; return tidy(str(o + I(o + 4))); }).filter(Boolean), sounds, particles,
  };
}

type Kind = 'model' | 'material' | 'texture' | 'sound' | 'script' | 'particle' | 'scene' | 'soundscape' | 'file' | 'movie';
const TYPES: Record<string, Kind> = { studio: 'model', sprite: 'material', material: 'material', decal: 'material', texture: 'texture', sound: 'sound', scene: 'scene', script: 'script', scriptlist: 'script', particlesystem: 'particle', soundscape: 'soundscape' };
/** Settings the game's own lists call plain text, or list with the wrong kind. */
const KEYS: [RegExp, RegExp, Kind][] = [
  [/^env_projectedtexture$/, /^texturename$/, 'texture'], [/^env_soundscape/, /^soundscape$/, 'soundscape'], [/^env_screenoverlay$/, /^overlayname\d+$/, 'material'], [/^color_correction/, /^filename$/, 'file'],
  [/^info_particle_system$/, /^effect_name$/, 'particle'], [/^logic_choreographed_scene$/, /^scenefile$/, 'scene'], [/^(vgui_movie_display|logic_playmovie)$/, /^moviefilename$/, 'movie'], [/./, /^vscripts$/, 'script'], [/^prop_vehicle/, /^vehiclescript$/, 'file'],
  [/^infodecal$/, /^texture$/, 'material'], [/^ambient_generic$/, /^message$/, 'sound'],
];
/** Textures a shader cannot do without. Others are packed when they exist, but not reported. */
const NEEDED = /^\$(basetexture[234]?|bumpmap2?|normalmap2?|detail|envmap|envmapmask|selfillummask|phongexponenttexture|phongwarptexture|lightwarptexture|blendmodulatetexture|dudvmap|refracttinttexture|hdrbasetexture|hdrcompressedtexture|flowmap|flow_noise_texture)$/;
/** Made by the game or by buildcubemaps, so no file is expected. */
const MADE = /^(env_cubemap$|white$|black$|gr[ae]y$|error$|\[|<)|^maps\/.*\/(c-?\d+_-?\d+_-?\d+|cubemapdefault)(\.hdr)?$|(^|\/)models\/maps\/[^/]+\/simpleworldmodel/;
/** What the game draws into. Some tool folders hold stand-in files for these, which would hide the picture. */
const DRAWN = /^_rt/;
const LOOSE = /\.(mdl|vmt|spr|vtf|wav|mp3|ogg|nut|vcd|raw|pcf|txt|res|bik|webm)$/i, RAW = /\.(wav|mp3|ogg)$/;
const SIDES = ['rt', 'bk', 'lf', 'ft', 'up', 'dn'], EXTRA = ['.vvd', '.dx90.vtx', '.vtx', '.phy', '.ani'];
/** Named by Valve's own elevators and doors, but in neither game. Any map with one of them would be blamed for it. */
const ABSENT = new Set(['media/entry_emergency.bik', 'media/exit_emergency.bik', 'media/p2_menu01.bik', 'sound "World.UndergroundElevatorDoorClose"']);

/** Files some entities load by themselves although Portal 2 does not have them all. Packed when they exist, never reported. */
const FLAMES = [1, 2, 3, 4].map((i): [Kind, string] => ['material', `sprites/flamelet${i}`]), MISSILES: [Kind, string][] = [...['w_missile', 'w_missile_closed', 'w_missile_launch'].map((m): [Kind, string] => ['model', `models/weapons/${m}.mdl`]), ...FLAMES, ['sound', 'NPC_FloorTurret.RocketFlyLoop']];
const SPARKS: [Kind, string][] = [['sound', 'Breakable.Computer']], BALLS: [Kind, string][] = [['model', 'models/effects/combineball.mdl'], ['material', 'sprites/lgtning'], ['material', 'sprites/combineball_trail_black_1'], ...['Launch', 'KillImpact', 'Explosion', 'WhizFlyby', 'Impact', 'HoldingInPhysCannon'].map((n): [Kind, string] => ['sound', `NPC_CombineBall.${n}`])];
const LOADS: Record<string, [Kind, string][]> = {
  npc_rocket_turret: [['model', 'models/props_bts/rocket_sentry.mdl'], ['sound', 'NPC_FloorTurret.LockedBeep'], ['sound', 'NPC_FloorTurret.RocketFire'], ...MISSILES], rocket_turret_projectile: MISSILES,
  point_combine_ball_launcher: BALLS, point_energy_ball_launcher: [...BALLS, ...['AmbientLoop', 'Impact', 'KillImpact', 'Launch', 'Explosion'].map((n): [Kind, string] => ['sound', `EnergyBall.${n}`]), ['material', 'effects/eball_infinite_life'], ['material', 'effects/eball_finite_life']],
  prop_button: [['sound', 'Portal.button_locked']], prop_under_button: [['sound', 'Portal.button_locked']], func_breakable: SPARKS, func_physbox: SPARKS,
  func_door: ['Locked', 'Arrive', 'Move'].map((n) => ['sound', `DoorSound.Default${n}`]), func_door_rotating: ['Locked', 'Arrive', 'Move'].map((n) => ['sound', `RotDoorSound.Default${n}`]),
  env_bubbles: [['material', 'sprites/bubble']], func_bubbles: [['material', 'sprites/bubble']], env_embers: [['material', 'particle/fire']], env_funnel: [['material', 'sprites/flare6']], func_dustmotes: [['material', 'particle/sparkles']], func_dustcloud: [['material', 'particle/sparkles']],
  env_rockettrail: FLAMES, env_fire_trail: FLAMES, gibshooter: [['model', 'models/germanygibs.mdl']], point_tesla: [['material', 'sprites/physbeam']],
  func_breakable_surf: [...SPARKS, ...[1, 2, 3].flatMap((n) => [...'abcd'].map((c): [Kind, string] => ['material', `models/brokenglass/glassbroken_0${n}${c}`]))],
};

/** Every file a compiled map uses. The game's own scripts are not followed, since what they use ships as well. Its models and materials are, as a few name files it lacks, but losses there are not the map's. */
export async function findAssets(b: Bsp, map: string, fs: Files, fgd?: Fgd): Promise<Assets> {
  const files = new Map<string, Asset>(), lost = new Map<string, Set<string>>(), users = new Map<string, Set<string>>(), notes = new Set<string>(), skins = new Map<string, Set<number> | null>(), todo: (() => Promise<void>)[] = [], unlisted = new Map<string, { path: string; kind: Named; names: Set<string> }>();
  map = map.toLowerCase();
  const miss = (path: string, by: string) => { if (ABSENT.has(path) || /[?*<>|]/.test(path)) return; let s = lost.get(path); if (!s) lost.set(path, s = new Set()); s.add(by); };
  /** Takes a file into the list. False when it does not exist. */
  const take = async (path: string, by: string, need: boolean): Promise<Source | null> => {
    const old = files.get(path);
    if (old) { users.get(path)!.add(by); return old.from; }
    if (!path) return null;
    const from = await fs.where(path);
    if (!from) { if (need) miss(path, by); return null; }
    if (!files.has(path)) {
      files.set(path, { path, from, by: [] }); users.set(path, new Set());
      if (from === 'custom' || from === 'pak') todo.push(() => follow(path)); else if (/\.(vmt|mdl)$/.test(path)) todo.push(() => follow(path, true));
    }
    users.get(path)!.add(by);
    return from;
  };
  const wrong = (path: string, e: unknown) => { notes.add(`${path} could not be read, so what it uses is not known: ${e instanceof Error ? e.message : e}.`); };

  /** `ships`: the game's own file, where a loss is not the map's. */
  const follow = async (path: string, ships = false) => {
    const kind = /\.(vmt|vtf|mdl|nut|vcd)$/.exec(path)?.[1];
    if (!kind) return;
    if (kind === 'vtf') { if (!path.endsWith('.hdr.vtf')) await take(path.replace(/vtf$/, 'hdr.vtf'), path, false); return; }
    const d = await fs.read(path);
    if (!d) return ships ? undefined : wrong(path, 'it is compressed or damaged');
    try {
      if (kind === 'vmt') await vmt(text(d), path, !ships);
      else if (kind === 'nut') await script(text(d), path);
      else if (kind === 'vcd') { const t = text(d); if (t.startsWith('bvcd')) return wrong(path, 'it is a compiled scene'); for (const m of t.matchAll(/event\s+speak\s+"[^"]*"\s*\{[^}]*?\bparam\s+"([^"]+)"/gi)) await use('sound', m[1], path, true); }
      else await model(d, path, !ships);
    } catch (e) { if (!ships) wrong(path, e); }
  };
  const texture = async (value: string, by: string, need: boolean) => {
    const name = tidy(value).replace(/\.(vtf|tga|psd|png)$/, '');
    if (!name || DRAWN.test(name)) return false;
    const p = `materials/${name}.vtf`;
    if (await take(p, by, false)) return true;
    // A picture kept only for HDR stands in for the plain one.
    if (await take(`materials/${name}.hdr.vtf`, by, false)) return true;
    if (need && !MADE.test(name)) miss(p, by);
    return false;
  };
  const material = async (value: string, by: string, need: boolean) => {
    const name = tidy(value).replace(/^materials\//, '').replace(/\.(vmt|vtf|spr)$/, '');
    if (!name) return false;
    const p = `materials/${name}.vmt`;
    if (await take(p, by, false) || await texture(name, by, false)) return true;
    if (need && !MADE.test(name)) miss(p, by);
    return false;
  };
  /** A sky's six sides. */
  const sky = async (value: string, by: string, need: boolean) => { const n = tidy(value); if (n) for (const s of SIDES) { await material(`skybox/${n}${s}`, by, need); await material(`skybox/${n}_hdr${s}`, by, false); } };
  const vmt = async (src: string, path: string, need: boolean) => {
    const walk = async (kids: KV[], sure: boolean) => {
      for (const k of kids) {
        const key = k.key.toLowerCase(), bare = key.replace(/^.*\?/, '');
        if (k.kids) { if (bare !== 'proxies') await walk(k.kids, sure && /^(insert|replace)$/.test(bare)); continue; }
        const s = k.value!.trim();
        if (/^[[{]|^[-+\d.\s]*$/.test(s)) continue;
        if (bare === 'include') await take(tidy(s), path, sure);
        else if (bare === '$fallbackmaterial') continue; else if (/material$|^\$underwateroverlay$/.test(bare)) await material(s, path, false) || sure && /^\$(bottommaterial|crackmaterial)$/.test(bare) && miss(`materials/${tidy(s).replace(/\.vmt$/, '')}.vmt`, path);
        else if (bare[0] === '$' && !/^\$surfaceprop/.test(bare)) await texture(s, path, sure && bare === key && NEEDED.test(bare));
      }
    };
    for (const k of parseKV(src)) if (k.kids) await walk(k.kids, need);
  };
  const model = async (d: Uint8Array, path: string, need: boolean) => {
    const base = path.slice(0, -4), m = readParts(d);
    for (const e of EXTRA) await take(base + e, path, false);
    if (need && m.textures.length && !m.models.length) {
      if (!files.has(base + '.vvd')) miss(base + '.vvd', path);
      if (!files.has(base + '.dx90.vtx') && !files.has(base + '.vtx')) miss(base + '.dx90.vtx', path);
    }
    const only = skins.get(path), sets = only ? [...only].map((s) => m.skins[s] ?? m.skins[0]) : m.skins, used = new Set((sets[0] ? sets : [m.textures.map((_, i) => i)]).flat());
    for (const i of used) if (m.textures[i]) {
      let ok = false;
      const names = (m.dirs.length ? m.dirs : ['']).map((dir) => dir ? `${dir}/${m.textures[i]}` : m.textures[i]);
      for (const n of names) if (ok = !!await take(`materials/${n}.vmt`, path, false) || MADE.test(n)) break;
      if (!ok && need) miss(`materials/${names[0]}.vmt`, path);
    }
    for (const n of m.models) await use('model', n, path, need);
    for (const n of m.sounds) await use('sound', n, path, need);
    for (const n of m.particles) await use('particle', n, path, need);
    const phy = files.has(base + '.phy') ? await fs.read(base + '.phy') : null;
    if (phy) for (const m of text(phy).matchAll(/\bbreak"?\s*\{([^}]*)\}/gi)) { const n = /"model"\s+"([^"]+)"/i.exec(m[1])?.[1]; if (n) await use('model', n.replace(/(\.mdl)?$/i, '.mdl'), path, need); }
  };

  // Names that live inside other files. The game's own copy of a name wins, since every player has it.
  interface Entry { file: string; from: Source; uses: [Kind, string][] }
  const index = (load: (add: (name: string, e: Entry) => void) => Promise<void>) => { let p: Promise<Map<string, Entry>> | null = null; return () => p ??= (async () => { const m = new Map<string, Entry>(), rank = { pak: 0, game: 1, other: 2, custom: 3 }; await load((n, e) => { const k = n.toLowerCase(), o = m.get(k); if (!o || rank[e.from] < rank[o.from]) m.set(k, e); }); return m; })(); };
  const listed = async (manifest: string) => (await fs.copies(manifest)).flatMap(({ from, data }) => parseKV(text(data)).flatMap((k) => k.kids ?? []).flatMap((k) => k.value ? [{ from, path: tidy(k.value.replace(/^!/, '')) }] : []));
  /** Reads text lists: those the game's manifest names, and any other in the scripts folder. */
  const lists = (manifest: string, own: string, match: RegExp, uses: (k: KV) => [Kind, string][] | null) => index(async (add) => {
    const paths = new Set([own, ...(await listed(manifest)).map((l) => l.path), ...(await fs.list('scripts/', '.txt')).filter((p) => match.test(p))]);
    await Promise.all([...paths].map(async (p) => {
      if (p && p !== manifest) for (const { from, data } of await fs.copies(p)) for (const k of parseKV(text(data))) if (k.kids) { const u = uses(k); if (u) add(k.key, { file: p, from, uses: u }); }
    }));
  });
  const waves = (l: KV[]): [Kind, string][] => l.flatMap((k): [Kind, string][] => k.kids ? waves(k.kids) : /^wave$/i.test(k.key) && k.value ? [['sound', k.value]] : /^playsoundscape$|^name$/i.test(k.key) && k.value ? [['soundscape', k.value]] : []);
  const cues = lists('scripts/game_sounds_manifest.txt', listFor('sound', map), /sound(?!scape)/, (k) => { const u = waves(k.kids!).filter((x) => x[0] === 'sound'); return u.length ? u : null; });
  const scapes = lists('scripts/soundscapes_manifest.txt', listFor('soundscape', map), /soundscape/, (k) => waves(k.kids!));
  const effects = index(async (add) => {
    const paths = new Set([...(await listed('particles/particles_manifest.txt')).map((l) => l.path), ...await fs.list('particles/', '.pcf', true)]);
    await Promise.all([...paths].map(async (p) => {
      const from = await fs.where(p), d = from && await fs.read(p);
      if (from && d) try { for (const e of readPCF(d)) add(e.name, { file: p, from, uses: [...e.materials.map((m): [Kind, string] => ['material', m]), ...e.models.map((m): [Kind, string] => ['model', m]), ...e.kids.map((m): [Kind, string] => ['particle', m])] }); } catch (e) { if (from !== 'game' && from !== 'other') wrong(p, e); }
    }));
  });
  const once = new Set<string>();
  /** What the game loads for this map on someone else's computer. */
  const loads = (manifest: string, own: string) => { let p: Promise<Set<string>> | null = null; return () => p ??= Promise.all([listed(manifest), listed(own)]).then(([a, o]) => new Set([own, ...[...a, ...o].filter((l) => l.from === 'game' || l.from === 'pak').map((l) => l.path)])); };
  const known = { sound: loads('scripts/game_sounds_manifest.txt', listFor('sound', map)), soundscape: loads('scripts/soundscapes_manifest.txt', listFor('soundscape', map)), particle: loads('particles/particles_manifest.txt', listFor('particle', map)) };
  const named = async (kind: Named, name: string, by: string, need: boolean): Promise<boolean> => {
    const e = (await (kind === 'sound' ? cues : kind === 'particle' ? effects : scapes)()).get(name.toLowerCase());
    if (!e) { if (need) miss(`${kind} "${name}"`, by); return false; }
    await take(e.file, by, true);
    const ships = e.from === 'game' || e.from === 'other';
    if (!ships && !(await known[kind]()).has(e.file)) { let u = unlisted.get(e.file); if (!u) unlisted.set(e.file, u = { path: e.file, kind, names: new Set() }); u.names.add(name); }
    const k = `${kind} ${need} ${name.toLowerCase()}`;
    if (!once.has(k)) { once.add(k); for (const [t, v] of e.uses) await use(t, v, `${e.file} (${name})`, need && !ships); }
    return true;
  };

  /** Finds what a setting names. True when it exists. */
  const use = async (kind: Kind, value: string, by: string, need: boolean): Promise<boolean> => {
    const s = value.trim(), p = tidy(s);
    // Numbers, and settings of an instance that were never filled in.
    if (!p || /^(\d+|none|null|\$.*)$/.test(p)) return false;
    if (kind === 'material') return material(s, by, need);
    if (kind === 'texture') return texture(s.replace(/^materials[\\/]/i, ''), by, need);
    if (kind === 'particle' || kind === 'soundscape') return named(kind, s, by, need);
    if (kind === 'model') { if (p[0] === '*') return false; if (/\.(vmt|spr)$/.test(p)) return material(s, by, need); const n = under('models/', p); if (!/\.mdl$/.test(n)) return !!await take(n, by, false); const again = !!skins.get(n) && files.has(n); skins.set(n, null); const from = await take(n, by, need); if (again) todo.push(() => follow(n, from === 'game' || from === 'other')); return !!from; }
    if (kind === 'sound') {
      const f = soundFile(s);
      if (!RAW.test(f)) return named('sound', s, by, need && s[0] !== '!');
      let ok = true;
      for (const n of f.includes('$gender') ? ['male', 'female'].map((g) => f.replaceAll('$gender', g)) : [f]) ok = !!await take(`sound/${tidy(n)}`, by, need) && ok;
      return ok;
    }
    if (kind === 'script') { let ok = true; for (const n of s.split(/\s+/)) { const q = under('scripts/vscripts/', tidy(n)); ok = !!await take(/\.[a-z]+$/.test(q) ? q : q + '.nut', by, need) && ok; } return ok; }
    if (kind === 'scene') { const from = await take(p, by, false); if (from === 'custom') notes.add(`${p} may not play for other players, because the game normally reads scenes from one file, scenes.image.`); if (from) return true; if (need && !await compiledScene(p)) miss(p, by); return false; }
    if (kind === 'movie') {
      // The setting may only hold a folder, for scripts to choose from.
      if (/[\\/]$/.test(s) || p === 'media') return false;
      // Community Edition plays .webm where Portal 2 has .bik.
      const q = under('media/', p.replace(/\.(bik|webm)$/, ''));
      for (const e of ['.bik', '.webm']) if (await take(q + e, by, false)) return true;
      if (need) miss(q + '.bik', by);
      return false;
    }
    return !!await take(p, by, need);
  };
  let scenes: Promise<Set<number>> | null = null;
  /** The game keeps its scenes in one file that lists checksums of their names. */
  const compiledScene = async (p: string) => {
    scenes ??= fs.copies('scenes/scenes.image').then((l) => new Set(l.flatMap(({ data: d }) => { const v = new DataView(d.buffer, d.byteOffset, d.byteLength); if (v.getUint32(0, true) !== 0x46495356) return []; const n = v.getInt32(8, true), at = v.getInt32(16, true); return Array.from({ length: n }, (_, i) => v.getUint32(at + i * 16, true)); })));
    return (await scenes).has(crc32(new TextEncoder().encode(p.replace(/\//g, '\\'))));
  };
  /** Text that may or may not name a file: kept when the file exists, never reported. */
  const guess = async (s: string, by: string): Promise<boolean> => {
    const e = LOOSE.exec(s.trim())?.[1].toLowerCase();
    if (!e || s.length > 200) return false;
    return e === 'mdl' ? use('model', s, by, false) : e === 'vmt' || e === 'spr' ? material(s, by, false) : e === 'vtf' ? texture(s.replace(/^materials[\\/]/i, ''), by, false) : /wav|mp3|ogg/.test(e) ? use('sound', s, by, false) : e === 'nut' ? use('script', s, by, false) : !!await take(tidy(s), by, false);
  };
  const command = async (s: string, by: string) => {
    for (const c of s.split(';')) {
      const [name, ...rest] = c.trim().replace(/["']/g, ' ').split(/\s+/), arg = rest[0];
      if (!arg) continue;
      const n = name.toLowerCase();
      if (/^(play|playvol|playgamesound|playflush)$/.test(n)) await use('sound', arg, by, true); else if (n === 'r_screenoverlay') await material(arg, by, !/^(off|none|0)$/i.test(arg)); else if (n === 'sv_skyname') await sky(arg, by, true); else if (n === 'script_execute') await use('script', arg, by, true); else if (n === 'script') await script(c.trim().slice(7), by); else if (n === 'exec') await take(under('cfg/', tidy(arg)).replace(/(\.cfg)?$/, '.cfg'), by, false);
    }
  };
  /** Squirrel code. Only names written out in full can be found. */
  const script = async (src: string, by: string) => {
    const code = src.replace(/"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/.*|^\s*#.*/gm, (m) => m[0] === '"' ? m : ' ');
    for (const m of code.matchAll(/\b(\w+)\s*\(\s*"((?:\\.|[^"\\\n])*)"\s*([,)]?)/g)) {
      const kind: Kind | null = /^(Do)?IncludeScript$/.test(m[1]) ? 'script' : /^(PrecacheModel|SetModel)$/.test(m[1]) ? 'model' : /^(PrecacheSoundScript|PrecacheScriptSound|EmitSound|EmitSoundOn)$/.test(m[1]) ? 'sound' : null;
      if (kind) await use(kind, m[2].replace(/\\\\/g, '\\'), by, !!m[3]);
    }
    for (const m of code.matchAll(/\bEntFire\w*\s*\(\s*[^,]+,\s*"(\w+)"\s*,\s*"((?:\\.|[^"\\\n])*)"\s*[,)]/g)) await input(m[1], m[2].replace(/\\(.)/g, '$1'), by);
    for (const m of code.matchAll(/"((?:\\.|[^"\\\n])*)"/g)) {
      const s = m[1].replace(/\\(.)/g, '$1');
      if (/^\s*(play|playvol|playgamesound|r_screenoverlay|script_execute)\s/.test(s)) await command(s, by); else if (!await guess(s, by) && /^[\w.\/-]{3,}$/.test(s)) {
        // Names from the author's own lists are often kept in tables and passed on later.
        if (/[._]/.test(s) && (await cues()).get(s.toLowerCase())?.from === 'custom') await named('sound', s, by, false);
      }
    }
  };
  const input = async (name: string, param: string, by: string) => {
    const n = name.toLowerCase();
    if (n === 'runscriptfile') await use('script', param, by, true); else if (n === 'runscriptcode' || n === 'callscriptfunction') await script(param.replace(/`/g, '"'), by); else if (n === 'command') await command(param, by); else if (/^(spotlight|set|setcookie)texture$/.test(n)) await use('texture', param, by, true); else if (n === 'setsound') await use('sound', param, by, true); else if (n === 'setmovie') await use('movie', param, by, true); else if (n === 'addoutput') { const [, k, v] = /^\s*(\S+)\s+(.*)$/.exec(param) ?? []; if (k) await setting('', k, v, by); } else await guess(param, by);
  };
  const setting = async (cls: string, key: string, value: string, by: string) => {
    const k = key.toLowerCase(), v = value.trim(), c = fgd?.classes.get(cls);
    // Hammer shows these in place of entities that cannot be seen.
    if (/^models[\\/]editor[\\/]/i.test(v) && !/^prop_/.test(cls)) return;
    if (!v || k === 'classname' || k === 'targetname' || k === 'origin' || k === 'angles') return;
    if (v.includes('\x1b') || /^on/i.test(k) && v.split(',').length >= 5) { const [, inp, param = ''] = v.split(v.includes('\x1b') ? '\x1b' : ','); if (inp) await input(inp, param, by); return; }
    // Outputs added while the map runs are written with colons.
    const late = /^on/i.test(k) && /^[^:]*:(\w+):([^:]*)/.exec(v);
    if (late) { await input(late[1], late[2], by); return; }
    const kind = KEYS.find((x) => x[0].test(cls || ' ') && x[1].test(k))?.[2] ?? TYPES[c?.props.find((p) => p.name.toLowerCase() === k)?.type ?? ''] ?? (k === 'model' ? 'model' : undefined);
    if (kind) await use(kind, v, by, true); else await guess(v, by);
  };

  const textures = [...new Set(texNames(b).map(tidy))], solid = 'the map\'s surfaces';
  for (const p of staticProps(b)) { const k = skins.get(p.model); if (k) k.add(p.skin); else if (!skins.has(p.model)) skins.set(p.model, new Set([p.skin])); }
  const list = entities(b).map((e) => {
    const get = (n: string) => e.find((k) => k.key.toLowerCase() === n)?.value, cls = (get('classname') ?? '').toLowerCase(), name = get('targetname');
    // Any skin can show on a model that an entity also uses.
    for (const k of e) if (k.value && /\.mdl$/i.test(k.value)) skins.set(under('models/', tidy(k.value)), null);
    return { cls, get, e, by: name ? `${cls} "${name}"` : cls === 'worldspawn' ? 'map settings' : `${cls} at ${get('origin') ?? 'no position'}` };
  });
  for (const n of textures) await material(n, solid, true);
  for (const p of new Set(staticProps(b).map((x) => x.model))) await take(p, 'prop_static', true);
  const detail = readGame(b).find((g) => g.id === 'dprp')?.data;
  if (detail && detail.length > 4) { const n = new DataView(detail.buffer, detail.byteOffset, detail.byteLength).getInt32(0, true); if (n >= 0 && 4 + n * 128 <= detail.length) for (let i = 0; i < n; i++) await use('model', text(detail.subarray(4 + i * 128, 132 + i * 128)).replace(/\0.*$/s, ''), 'detail props', true); }
  for (const { cls, get, e, by } of list) {
    for (const k of e) if (k.value) await setting(cls, k.key, k.value, by);
    for (const [t, v] of LOADS[cls] ?? []) await use(t, v, by, false);
    if (cls === 'worldspawn' && get('detailmaterial')) await material(get('detailmaterial')!, by, !!detail && detail.length > 12);
    if (cls === 'worldspawn') await sky(get('skyname') ?? '', by, textures.includes('tools/toolsskybox'));
    if (cls === 'skybox_swapper') await sky(get('skyboxname') ?? '', by, true);
    // This screen shows every picture in its folder.
    if (cls === 'vgui_slideshow_display') for (const p of await fs.list(`materials/vgui/${tidy(get('directory') ?? '') || 'slideshow'}/`, '.vmt')) await take(p, by, false);
  }
  // Files the game looks for by the map's name.
  const heard = listFor('sound', map);
  for (const p of [heard, listFor('particle', map), listFor('soundscape', map), `maps/${map}_commentary.txt`, `maps/${map}.txt`, `maps/${map}.nav`]) await take(p, 'the map\'s name', false);
  if (files.has(heard)) for (const [, e] of await cues()) if (e.file === heard) for (const [t, v] of e.uses) await use(t, v, heard, true);
  for (let i = 0; i < todo.length; i++) await todo[i]();

  const few = (s: Set<string>) => s.size > 12 ? [...[...s].slice(0, 12), `and ${s.size - 12} more`] : [...s];
  return {
    files: [...files.values()].map((f) => ({ ...f, by: few(users.get(f.path)!) })).sort((a, b) => a.path < b.path ? -1 : 1),
    missing: [...lost].map(([path, by]) => ({ path, by: few(by) })).sort((a, b) => a.path < b.path ? -1 : 1),
    unlisted: [...unlisted.values()].map((u) => ({ ...u, names: [...u.names].sort() })).sort((a, b) => a.path < b.path ? -1 : 1), notes: [...notes],
  };
}
