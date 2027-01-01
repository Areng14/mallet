import { promises as fs } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Game } from '../src/api';
import { type Bsp, entities, faces, readBSP, readPak, staticProps, texinfos, texNames, writeBSP } from '../src/core/bsp';
import { type Mdl, type MdlMesh, readMDL } from '../src/core/mdl';
import type { Vec3 } from '../src/core/math';
import { type LightReport, type Look, richer } from '../src/light/light';
import type { Style } from '../src/core/expert';
import { CODE, GENTLE, hostNative, NativeError } from '../src/light/native';
import { readVMT, texPath } from '../src/core/vmt';
import { isBlock, readVTF, toRGBA, unblock } from '../src/core/vtf';
import { type Picture, pictureName, pictureOf } from '../src/light/beam';
import { readArgs } from '../src/light/options';
import { type Mask, maskOf } from '../src/light/veil';
import { type Bake, readBake } from '../src/light/props';
import { readRad, shadowless, throughTexture } from '../src/light/lights';
import type { Reply, Request } from '../src/light/page';
import { get } from '../src/core/kv';
import { casters, type LightScene, readScene } from '../src/light/scene';
import type { Content } from './content';
import { mountsOf } from './games';

const text = async (p: string) => { try { return await fs.readFile(p, 'latin1'); } catch { return null; } };

export type PropModel = Omit<Mdl, 'meshes'> & { meshes: (MdlMesh & { tint: Vec3[] })[]; bake: Bake | null };
/** Models of a map's static props: from the map's own pack first, then from the game. */
export async function propModels(b: Bsp, c: Content, more: string[] = []): Promise<Map<string, PropModel | null>> {
  const pak = new Map(readPak(b).map((f) => [f.name.toLowerCase().replace(/\\/g, '/'), f])), out = new Map<string, PropModel | null>(), tints = new Map<string, Promise<Vec3 | null>>(), bumps = new Map<string, Promise<boolean>>();
  const read = async (p: string): Promise<Uint8Array | null> => { const f = pak.get(p); return f && f.method === 0 ? f.data : c.read(p); };
  /** Whether a material has a bump map. Patch materials are followed to what they include. */
  const bumped = (p: string, deep = 0): Promise<boolean> => {
    let r = bumps.get(p);
    if (!r) bumps.set(p, r = read(p).then((f) => { const t = f ? Buffer.from(f).toString('latin1').replace(/\/\/.*/g, '') : ''; if (/["\s]\$bumpmap["\s]/i.test(t)) return true; const on = /["\s]include"?\s+"([^"]+)"/i.exec(t)?.[1]; return !!on && deep < 4 && bumped(on.toLowerCase().replace(/\\/g, '/'), deep + 1); }));
    return r;
  };
  /** The average colour of a material's texture, which the texture file keeps. */
  const tintOf = (p: string, deep = 0): Promise<Vec3 | null> => {
    let r = tints.get(p);
    if (!r) tints.set(p, r = read(p).then(async (f) => {
      const t = f ? Buffer.from(f).toString('latin1').replace(/\/\/.*/g, '') : '', name = /["\s]\$basetexture"?\s+"?([^"\s]+)/i.exec(t)?.[1], on = /["\s]include"?\s+"([^"]+)"/i.exec(t)?.[1];
      if (!name) return on && deep < 4 ? tintOf(on.toLowerCase().replace(/\\/g, '/'), deep + 1) : null;
      const v = await read(`materials/${name}`.toLowerCase().replace(/[\\/]+/g, '/').replace(/(\.vtf)?$/, '.vtf'));
      if (!v || v.length < 44 || v[0] !== 0x56 || v[1] !== 0x54 || v[2] !== 0x46) return null;
      const d = new DataView(v.buffer, v.byteOffset), c = [32, 36, 40].map((o) => d.getFloat32(o, true));
      return c.every((x) => Number.isFinite(x) && x >= 0) ? c.map((x) => Math.min(1, x)) as Vec3 : null;
    }));
    return r;
  };
  const colour = async (m: Mdl): Promise<PropModel['meshes']> => {
    const one = await Promise.all(m.textures.map(async (t) => { for (const d of m.dirs) { const p = `materials/${d}${t}.vmt`.toLowerCase().replace(/[\\/]+/g, '/'), c = await tintOf(p); if (c) return c; } return [0.3, 0.3, 0.3] as Vec3; })), skins = m.skins.length ? m.skins : [m.textures.map((_, i) => i)];
    return m.meshes.map((g) => ({ ...g, tint: skins.map((s) => one[s[g.material]] ?? [0.3, 0.3, 0.3]) }));
  };
  const bakeOf = async (m: Mdl, mdl: Uint8Array, vvd: Uint8Array, vtx: Uint8Array): Promise<Bake | null> => {
    let k: Bake;
    try { k = readBake(mdl, vvd, vtx); } catch { return null; }
    const one = await Promise.all(m.textures.map(async (t) => { for (const d of m.dirs) { const p = `materials/${d}${t}.vmt`.toLowerCase().replace(/[\\/]+/g, '/'); if (await read(p)) return bumped(p); } return false; }));
    k.bumped = (m.skins.length ? m.skins : [m.textures.map((_, i) => i)]).map((s) => s.map((i) => one[i] ?? false));
    return k;
  };
  const names = [...new Set([...staticProps(b).map((p) => p.model), ...more].map((n) => n.toLowerCase().replace(/\\/g, '/')))];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let n = names.pop(); n; n = names.pop()) {
      const k = n.replace(/\.mdl$/, ''), mdl = await read(`${k}.mdl`);
      let m: Mdl | null = null;
      // Mounted games can mix versions of one model. Parts that do not carry the model's own stamp hold other vertices.
      const stamp = (f: Uint8Array | null, at: number) => f && f.length > at + 4 ? new DataView(f.buffer, f.byteOffset).getInt32(at, true) : NaN, id = stamp(mdl, 8);
      const vvd = await read(`${k}.vvd`); let vtx: Uint8Array | null = null;
      for (const e of ['.dx90.vtx', '.vtx']) if (!vtx) { const f = await read(k + e); if (stamp(f, 16) === id) vtx = f; }
      try { if (mdl && vtx && stamp(vvd, 8) === id) m = readMDL(mdl, vvd, vtx); } catch { /* reported as not usable */ }
      out.set(n, m?.meshes.length ? { ...m, meshes: await colour(m), bake: await bakeOf(m, mdl!, vvd!, vtx!) } : null);
    }
  }));
  return out;
}

/** What each see-through material of a map lets through, and for the props which of their parts wear one. With `only`, just the props it picks. */
export async function masksOf(b: Bsp, c: Content, models: Map<string, PropModel | null>, only?: (model: string) => boolean): Promise<{ masks: [string, Mask][]; veils: Map<PropModel, (string | null)[][]> }> {
  const pak = new Map(readPak(b).map((f) => [f.name.toLowerCase().replace(/\\/g, '/'), f])), read = async (p: string): Promise<Uint8Array | null> => { p = p.toLowerCase().replace(/[\\/]+/g, '/'); const f = pak.get(p); return f && f.method === 0 ? f.data : c.read(p); };
  const text = async (p: string) => { const f = await read(p); return f ? Buffer.from(f).toString('latin1') : null; }, held = new Map<string, Promise<Mask | null>>();
  const mask = (n: string) => {
    let r = held.get(n);
    if (!r) held.set(n, r = (async () => {
      const t = await text(`materials/${n}.vmt`); if (!t) return null;
      const v = await readVMT(t, text);
      if (v.through && !v.noDraw && !v.tool && !v.water && !v.tint) {
        const f = v.through.tex ? await read(`materials/${v.through.tex}.vtf`) : null, p = f && await readVTF(f, 512), m = p?.mips[0];
        return p && m ? maskOf(isBlock(p.format) ? unblock(m, p.format) : toRGBA(m, p.format), m.width, m.height, { cut: false, color: v.through.tint, times: true }) : maskOf(Uint8Array.of(255, 255, 255, 255), 1, 1, { cut: false, color: v.through.tint, times: true });
      }
      if (v.noDraw || v.tool || v.water || v.additive || !v.base || !(v.translucent || v.alphatest || v.alpha < 1) || /refract|sprite|decal/.test(v.shader)) return null;
      const f = await read(`materials/${texPath(v.base)}.vtf`); if (!f) return null;
      const p = await readVTF(f, 512), m = p.mips[0]; return maskOf(isBlock(p.format) ? unblock(m, p.format) : toRGBA(m, p.format), m.width, m.height, { cut: v.alphatest, alpha: v.alpha, color: v.color });
    })().catch(() => null));
    return r;
  };
  if (!only) await Promise.all([...new Set(texNames(b).map((n) => n.toLowerCase().replace(/\\/g, '/')))].filter((n) => !/^tools\//.test(n)).map(mask));
  const veils = new Map<PropModel, (string | null)[][]>();
  await Promise.all([...models].map(async ([name, m]) => {
    if (!m || only && !only(name)) return;
    const one = await Promise.all(m.textures.map(async (t) => { for (const d of m.dirs) { const n = `${d}${t}`.toLowerCase().replace(/[\\/]+/g, '/').replace(/^\//, ''); if (await read(`materials/${n}.vmt`)) return await mask(n) ? n : null; } return null; })), skins = m.skins.length ? m.skins : [m.textures.map((_, i) => i)];
    veils.set(m, m.meshes.map((g) => skins.map((s) => one[s[g.material]] ?? null)));
  }));
  const masks: [string, Mask][] = []; for (const [n, r] of held) { const m = await r; if (m) masks.push([n, m]); }
  return { masks, veils };
}

/** The pictures that lamps in a map throw. A material's name works too: then it is the material's own texture. */
export async function picturesOf(b: Bsp, c: Content): Promise<[string, Picture][]> {
  const names = new Set(entities(b).filter((e) => /^light_(spot|projected)$/i.test(get(e, 'classname') ?? '')).map((e) => pictureName(get(e, 'texturename') ?? '')).filter(Boolean)), out: [string, Picture][] = [];
  if (!names.size) return out;
  const pak = new Map(readPak(b).map((f) => [f.name.toLowerCase().replace(/\\/g, '/'), f])), read = async (p: string): Promise<Uint8Array | null> => { const f = pak.get(p); return f && f.method === 0 ? f.data : c.read(p); };
  for (const n of names) try {
    let f = await read(`materials/${n}.vtf`);
    if (!f) { const t = await read(`materials/${n}.vmt`), v = t && await readVMT(Buffer.from(t).toString('latin1'), async (p) => { const x = await read(p.toLowerCase().replace(/[\\/]+/g, '/')); return x ? Buffer.from(x).toString('latin1') : null; }); if (v && v.base) f = await read(`materials/${texPath(v.base)}.vtf`); }
    if (!f) continue;
    const p = await readVTF(f, 1024), m = p.mips[0]; out.push([n, pictureOf(isBlock(p.format) ? unblock(m, p.format) : toRGBA(m, p.format), m.width, m.height)]);
  } catch { /* said to be missing */ }
  return out;
}

/** Texture lights that apply to a map: the game's lights.rad, then a .rad file with the map's name beside it, then any others asked for. */
export async function radFiles(g: Game, map: string, more: string[] = [], missing: (name: string) => void = () => {}, /** Finds lights.rad where the game would. Older games keep it in an archive, sometimes with an outdated one beside it. */ c?: Content): Promise<string[]> {
  const dirs = [g.dir, ...mountsOf(g).filter((m) => m.kind === 'dir').map((m) => m.path)];
  let first = (await c?.read('lights.rad'))?.toString('latin1') ?? null;
  if (first === null) for (const d of dirs) if ((first = await text(path.join(d, 'lights.rad'))) !== null) break;
  const others = await Promise.all(more.map(async (n) => { for (const p of path.isAbsolute(n) ? [n] : [path.dirname(map), ...dirs].map((d) => path.join(d, n))) for (const e of ['', '.rad']) { const t = await text(p + e); if (t !== null) return t; } missing(n); return null; }));
  return [first, await text(map.replace(/\.bsp$/i, '.rad')), ...others].filter((t): t is string => t !== null);
}

/** Everything a lighting pass needs from a compiled map. The file is only read. */
export async function openScene(map: string, g: Game, c: Content, hdr = true): Promise<{ bsp: Bsp; scene: LightScene }> {
  const bsp = readBSP(await fs.readFile(map)), models = await propModels(bsp, c);
  return { bsp, scene: readScene(bsp, { hdr, rad: readRad(await radFiles(g, map, [], undefined, c)), model: (n) => models.get(n.toLowerCase().replace(/\\/g, '/')) ?? null }) };
}

/** Writes a map through a file beside it, so a failure never leaves half a map. */
export async function saveBSP(file: string, b: Bsp | Uint8Array): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  try { await fs.writeFile(tmp, b instanceof Uint8Array ? b : writeBSP(b)); await fs.rename(tmp, file); } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
}

export interface LightRun { quality?: 'fast' | 'full' | 'best'; look?: Look; style?: Style; bounces?: number; ranges?: ('hdr' | 'ldr')[]; props?: boolean; asVrad?: boolean; /** Options typed for this step, one word each. */ args?: string[]; /** Where to write. The map itself by default. */ out?: string; /** The hidden page, `light.html`, with `light.js` and `light-preload.cjs` beside it. */ page?: string; /** mray, for ray tracing hardware, and `native.ts` built for Node. Those beside the page by default. False leaves it out. */ native?: { exe: string; entry: string; args?: string[] } | false }
/** Light samples of a map that has no light yet. */
export function samplesOf(b: Bsp): number { const T = texinfos(b); let n = 0; for (const f of faces(b)) if (!((T[f.texinfo]?.flags ?? UNLIT) & UNLIT)) n += (f.size[0] + 1) * (f.size[1] + 1); return n; }
const /** Sky, hint, skip, nodraw and "no light". */ UNLIT = 0x786;
/** About how much memory lighting a map takes, in bytes. Measured with Mallet's look, with a third on top. */
export const lightRoom = (samples: number): number => 1.5e9 + samples * 3500;
/** Set once the graphics card stopped in the middle of a map. Nothing here uses it again until Mallet restarts, since the next try could take the desktop down. */
let lost = false;
/** Lights a map on the graphics card, in a hidden window. The map is only replaced once everything has worked. Aborting closes the window and rejects with "Stopped". */
export async function runLight(map: string, g: Game, c: Content, o: LightRun = {}, onProgress: (step: string, part: number) => void = () => {}, signal?: AbortSignal): Promise<LightReport> {
  if (lost) throw new Error('The graphics card stopped answering earlier. Restart Mallet to use it again.');
  const stop = () => { if (signal?.aborted) throw new Error('Stopped'); }, typed = readArgs(o.args ?? []), page = o.page ?? path.join(__dirname, 'light.html');
  const read = async (): Promise<Request> => {
    const file = await fs.readFile(map), bsp = readBSP(file), ents = entities(bsp), named = get(ents.find((e) => /^worldspawn$/i.test(get(e, 'classname') ?? '')) ?? [], '_lightsrad')?.trim();
    const [models, rad, pictures] = await Promise.all([propModels(bsp, c, casters(ents).map((p) => p.model)), radFiles(g, map, [...(named ? [named] : []), ...(typed.set.rad ?? [])], (n) => typed.notes.push(`The file ${n} with glowing textures was not found.`), c), picturesOf(bsp, c)]), rules = readRad(rad), forced = (n: string) => throughTexture(rules, n), see = richer(o) || typed.set.veils ? await masksOf(bsp, c, models) : [...models.keys()].some(forced) ? await masksOf(bsp, c, models, forced) : null;
    return { file: new Uint8Array(file.buffer, file.byteOffset, file.byteLength), models: [...models].map(([n, m]) => [n, m && { meshes: m.meshes.flatMap(({ pos, index, tint, uv, material }, i) => { if (shadowless(rules, m.textures[m.skins[0]?.[material] ?? material] ?? '')) return []; const veil = see?.veils.get(m)?.[i]; return veil?.some(Boolean) ? { pos, index, tint, uv, veil } : { pos, index, tint }; }), bake: o.props === false ? null : m.bake }]), masks: see?.masks, pictures, rad, options: { extras: typed.set, quality: o.quality, look: o.look, style: o.style, bounces: o.bounces, ranges: o.ranges, props: o.props, asVrad: o.asVrad } };
  };
  const dir = path.dirname(page), native = o.native ?? { exe: path.join(dir, 'mray.exe'), entry: path.join(dir, 'native.cjs') }, asked = read(); asked.catch(() => {});
  if (native && existsSync(native.exe) && existsSync(native.entry)) try {
    // The card opens while the map is read.
    stop(); const r = await hostNative(native.entry, { exe: native.exe, args: [...(o.quality === 'best' ? GENTLE : []), ...(native.args ?? [])], ask: asked }, onProgress, signal);
    stop(); await saveBSP(o.out ?? map, r.bsp); r.report.warnings.unshift(...typed.notes); return r.report;
  } catch (e) {
    stop(); if (e instanceof NativeError && e.code === CODE.lost) lost = true;
    if (!(e instanceof NativeError) || !e.fallback) throw e;
    // Most PCs without such hardware are fine with the page below, so only a real fault is worth a note.
    if (e.code !== CODE.unfit) typed.notes.push(`Lighting went on without ray tracing hardware: ${e.message}`);
  }
  const ask = await asked;
  // Loaded here so that the command line tools can use the rest of this file without Electron.
  const { BrowserWindow, MessageChannelMain } = await import('electron');
  stop();
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(path.dirname(page), 'light-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  let abort = () => {};
  try {
    const ended = new Promise<never>((_, no) => {
      abort = () => no(new Error('Stopped'));
      signal?.addEventListener('abort', abort);
      win.webContents.once('render-process-gone', (_e, d) => no(new Error(`The lighting window closed: ${d.reason}`)));
      win.once('closed', () => no(new Error('The lighting window was closed.')));
    });
    ended.catch(() => {});
    await Promise.race([win.loadFile(page), ended]);
    const { port1, port2 } = new MessageChannelMain();
    const answer = new Promise<Extract<Reply, { bsp: Uint8Array }>>((yes, no) => {
      port1.on('message', (e) => { const r = e.data as Reply; if ('step' in r) onProgress(r.step, r.part); else if ('error' in r) no(new Error(r.error)); else yes(r); });
      port1.start();
    });
    win.webContents.postMessage('light', ask, [port2]);
    const r = await Promise.race([answer, ended]);
    stop(); await saveBSP(o.out ?? map, r.bsp);
    r.report.warnings.unshift(...typed.notes);
    return r.report;
  } finally { signal?.removeEventListener('abort', abort); if (!win.isDestroyed()) win.destroy(); }
}
