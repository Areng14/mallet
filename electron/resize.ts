import { createHash } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import type { Game } from '../src/api';
import { classOf, type Entity, keyOf, type Obj, withKey } from '../src/core/model';
import { paintReady, paints, readyPaint } from '../src/core/paintmap';
import { readCompiled } from '../src/core/optimize';
import { fixedSize, isEven, resizeModel, sayText, SIZED, sizeOf, stretches } from '../src/core/resize';
import type { Vec3 } from '../src/core/math';
import { type MapData, writeVMF } from '../src/core/vmf';
import { Content } from './content';

// Makes the resized props of a map real: each one gets a copy of its model in that size, and the map that is compiled uses those.

const sized = (o: Obj): o is Entity => o.kind === 'entity' && SIZED.test(classOf(o)) && /\.mdl$/i.test(keyOf(o, 'model') ?? '') && sizeOf(keyOf(o, 'modelscale') ?? keyOf(o, 'uniformscale')).some((x) => x !== 1);
const fileOf = (o: Obj) => (o.kind === 'entity' && /^func_instance$/i.test(classOf(o)) ? keyOf(o, 'file') : undefined);
const without = (e: Entity): Entity => ({ ...e, keys: e.keys.filter(([k]) => !/^(modelscale|uniformscale)$/i.test(k)) });
const plain = (s: string, n: number) => s.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, n), mark = (n: number, ...p: (string | Uint8Array)[]) => { const h = createHash('sha1'); for (const x of p) { h.update(`${x.length}:`); h.update(x); } return h.digest('hex').slice(0, n); };
/** Changes when copies made before would come out differently. */
const FORMAT = 'size-1';

export interface Resized { /** The map to compile. */ map: string; lines: string[]; clean: () => Promise<void>; /** The names of the copies it uses. */ keep: ReadonlySet<string> }
/** The folder of a map's resized models, seen from the models folder. */
export const folderOf = (base: string) => { const n = path.basename(base).toLowerCase(), p = plain(n, 20); return `mallet/${p === n ? p : `${p.slice(0, 14)}_${mark(5, n)}`}`; };
export async function resizeProps(g: Game, base: string): Promise<Resized> {
  const main = base + '.vmf', none: Resized = { map: main, lines: [], clean: async () => {}, keep: new Set() }, folder = folderOf(base), maps = path.join(g.dir, 'maps');
  const held = new Map<string, MapData>(), quick = async (f: string) => { const t = await fs.readFile(f, 'latin1'); return /"(modelscale|uniformscale|func_instance|info_paint_sprayer|paint_sphere|prop_paint_bomb|weapon_paintgun)"/i.test(t) ? readCompiled(t) : null; };
  const data = await quick(main); if (!data) return none;
  const seen = new Set<string>(), todo = [data];
  while (todo.length) for (const o of todo.pop()!.objects) {
    const f = fileOf(o); if (!f || seen.has(f)) continue; seen.add(f); const n = f.replace(/\\/g, '/');
    const at = [path.dirname(main), maps].flatMap((d) => (/\.vmf$/i.test(n) ? [n] : [n, n + '.vmf']).map((x) => path.resolve(d, x))).find((x) => existsSync(x));
    try { const d = at ? await quick(at) : null; if (d) { held.set(f, d); todo.push(d); } } catch { /* the geometry step says so */ }
  }
  const all = [data, ...held.values()].flatMap((d) => d.objects.filter(sized)); const paint = !paintReady(data.meta.world) && [data, ...held.values()].some((d) => d.objects.some(paints)); if (!all.length && !paint) return none;

  const lines: string[] = paint ? ['Turned on paint for this map, because the game closes when paint flies without it.'] : [], made = new Map<string, { model: string } | { why: string }>(), keep = new Set<string>(), content = await Content.open(g);
  const key = (e: Entity) => `${keyOf(e, 'model')!.toLowerCase().replace(/\\/g, '/')}|${sayText(sizeOf(keyOf(e, 'modelscale') ?? keyOf(e, 'uniformscale')))}`;
  const put = async (name: string, d: Uint8Array) => { const f = path.join(g.dir, 'models', name); keep.add(path.basename(f)); const was = await fs.readFile(f).catch(() => null); if (!was || Buffer.compare(was, d) !== 0) { await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, d); } };
  try {
    for (const e of all) {
      const k = key(e); if (made.has(k)) continue; const [file, text] = k.split('|'), from = file.replace(/\.mdl$/, ''); let by = sizeOf(text);
      try {
        const [mdl, vvd, dx90, vtx, phy] = await Promise.all(['.mdl', '.vvd', '.dx90.vtx', '.vtx', '.phy'].map((x) => content.read(from + x)));
        if (!mdl || !vvd || !(dx90 ?? vtx)) throw new Error('its files were not found'); const why = fixedSize(mdl); if (why) throw new Error(why);
        if (!isEven(by) && !stretches(mdl)) { const k3 = Math.cbrt(by[0] * by[1] * by[2]); by = [k3, k3, k3]; lines.push(`Warning: ${file} has moving parts and cannot be stretched, so it is ${sayText(by)} times as big in every direction.`); }
        const name = `${folder}/${plain(path.posix.basename(from), 20)}_${mark(8, FORMAT, sayText(by), mdl, vvd, phy ?? '')}`, r = resizeModel({ mdl, vvd, phy }, by, name + '.mdl');
        await put(name + '.mdl', r.mdl); await put(name + '.vvd', r.vvd); await put(name + '.dx90.vtx', (dx90 ?? vtx)!); if (r.phy) await put(name + '.phy', r.phy);
        made.set(k, { model: `models/${name}.mdl` });
      } catch (x) { made.set(k, { why: (x as Error).message }); }
    }
  } finally { await content.close(); }
  const good = [...made.values()].filter((x) => 'model' in x).length; if (good) lines.push(`Made ${good === 1 ? '1 resized model' : `${good} resized models`}.`);
  for (const [k, x] of made) if ('why' in x) { const [file, text] = k.split('|'), still = all.some((e) => key(e) === k && /^prop_static$/i.test(classOf(e))), s: Vec3 = sizeOf(text); lines.push(`Warning: ${file} could not be made in another size because ${x.why}. ${still || !isEven(s) ? 'It keeps its own size.' : 'The game draws it bigger or smaller, but its collision keeps its own size.'}`); }

  const swap = (d: MapData): MapData => { let any = false; const objects = d.objects.map((o) => { if (!sized(o)) return o; any = true; const m = made.get(key(o))!; if ('model' in m) return withKey(without(o), 'model', m.model); return isEven(sizeOf(keyOf(o, 'modelscale') ?? keyOf(o, 'uniformscale'))) ? o : without(o); }); return any ? { ...d, objects } : d; };
  const next = new Map([...held].map(([f, d]) => [f, swap(d)])), copy = new Set([...next].filter(([f, d]) => d !== held.get(f)).map(([f]) => f)), uses = new Map([...next].map(([f, d]) => [f, d.objects.map(fileOf).filter((x): x is string => !!x)]));
  for (let more = true; more;) { more = false; for (const [f, u] of uses) if (!copy.has(f) && u.some((x) => copy.has(x))) { copy.add(f); more = true; } }
  const map = base + '.msize', parts = map + '-parts', names = new Map([...copy].map((f, i) => [f, `${path.basename(parts)}/${i}.vmf`])), point = (d: MapData): MapData => ({ ...d, objects: d.objects.map((o) => { const f = fileOf(o), n = f && names.get(f); return n && o.kind === 'entity' ? withKey(o, 'file', n) : o; }) });
  const clean = async () => { await fs.rm(map, { force: true }); await fs.rm(parts, { recursive: true, force: true }); };
  await clean(); if (names.size) await fs.mkdir(parts, { recursive: true });
  for (const [f, n] of names) await fs.writeFile(path.join(path.dirname(map), n), writeVMF(point(next.get(f)!)), 'latin1');
  await fs.writeFile(map, writeVMF(point(swap(paint ? { ...data, meta: { ...data.meta, world: readyPaint(data.meta.world) } } : data))), 'latin1');
  return { map, lines, clean, keep };
}
/** Deletes the copies that a map which was just compiled no longer uses, and those of maps that are gone. Only touches files that Mallet made. */
export async function dropUnused(g: Game, base: string, keep: ReadonlySet<string>): Promise<void> {
  const top = path.join(g.dir, 'models', 'mallet'), folders = await fs.readdir(top).catch(() => []); if (!folders.length) return;
  const mine = path.posix.basename(folderOf(base)), maps = await fs.readdir(path.join(g.dir, 'maps'), { recursive: true }).catch(() => null), known = maps && new Set(maps.filter((f) => /\.bsp$/i.test(f)).map((f) => path.posix.basename(folderOf(f.replace(/\.bsp$/i, '')))));
  for (const d of folders) {
    if (d !== mine && (!known || known.has(d))) continue; const at = path.join(top, d);
    for (const f of await fs.readdir(at).catch(() => [])) if ((d !== mine || !keep.has(f)) && /_[0-9a-f]{8}\.(mdl|vvd|phy|dx90\.vtx)$/.test(f)) await fs.rm(path.join(at, f), { force: true });
    // Only goes when nothing is left in it.
    await fs.rmdir(at).catch(() => {});
  }
  await fs.rmdir(top).catch(() => {});
}
