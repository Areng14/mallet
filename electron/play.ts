import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import type { CompileEvent, CompileJob, Game } from '../src/api';
import { compile } from './compile';
import { type Box, type Vec3 } from '../src/core/math';
import { partOf } from '../src/core/area';
import { readCompiled } from '../src/core/flood';
import { keyOf } from '../src/core/model';
import { type MapData, writeVMF } from '../src/core/vmf';
import { projectOf, stage, usesOf } from './project';

const MARK = '"mallet_here" "1"';
/** The map with a start of its own, which the game prefers over the others. */
export const withStart = (text: string, h: NonNullable<CompileJob['here']>) => `${text.trimEnd()}\nentity\n{\n\t"id" "${Math.max(0, ...[...text.matchAll(/^\s*"id" "(\d+)"/gm)].map((m) => Number(m[1]))) + 1}"\n\t"classname" "info_player_start"\n\t"origin" "${h.at.map((x) => Math.round(x)).join(' ')}"\n\t"angles" "0 ${Math.round(h.yaw)} 0"\n\t"spawnflags" "1"\n\t${MARK}\n}\n`;
/** Every instance a map uses, and the ones inside those. */
async function instancesOf(data: MapData, map: string, read: Parameters<typeof usesOf>[2]) {
  const all = new Map<string, MapData | null>();
  const look = async (d: MapData): Promise<void> => {
    for (const o of d.objects) {
      const f = o.kind === 'entity' && /^func_instance$/i.test(keyOf(o, 'classname') ?? '') && keyOf(o, 'file'); if (!f || all.has(f.toLowerCase())) continue;
      all.set(f.toLowerCase(), null); const r = await read(map, f).catch(() => null); if (!r) continue;
      try { const k = readCompiled(r.text); all.set(f.toLowerCase(), k); await look(k); } catch { /* vbsp will say what is wrong with it */ }
    }
  };
  await look(data); return (f: string) => all.get(f.toLowerCase()) ?? undefined;
}
const within = (b: Box, p: number[]) => p.every((x, i) => x > b.min[i] + 1 && x < b.max[i] - 1);
/** Writes the chosen part of a map as a map of its own, and says where the player starts if that has to be added. */
async function writePart(job: CompileJob, file: string, instance: Parameters<typeof usesOf>[2], send: (e: CompileEvent) => void) {
  send({ type: 'stage', name: job.part!.more?.length ? 'Cutting out the areas' : 'Cutting out the area' });
  const p = job.part!, data = readCompiled(await fs.readFile(job.map, 'latin1')), part = partOf(data, [p, ...(p.more ?? [])].map((b) => ({ min: b.min as Vec3, max: b.max as Vec3 })), await instancesOf(data, job.map, instance));
  const runs = (b: Box) => `from (${b.min.join(' ')}) to (${b.max.join(' ')})`, holds = (q: number[]) => part.boxes.some((b) => within(b, q));
  if (part.grew) send({ type: 'line', text: part.boxes.length > 1 ? `Areas were made bigger to fit the instances at their edges. They run ${part.boxes.map(runs).join(', ')}.` : `The area was made bigger to fit the instances at its edge. It runs ${runs(part.box)}.` });
  const { meta } = part.data;
  await fs.writeFile(file, Buffer.from(writeVMF({ objects: part.data.objects, meta: { ...meta, world: [...meta.world, ['mallet_here', '1']] } }), 'latin1'));
  if (job.here && holds(job.here.at)) return job.here;
  if (job.here) send({ type: 'line', text: 'The camera is outside the area, so the player starts inside it instead.' });
  return !part.start ? undefined : holds(p.eye.at) ? p.eye : { at: part.start, yaw: 0 };
}
/** Compiles a map, with a project's own files and a start of its own where asked, and plays it. */
export async function make(g: Game, job: CompileJob, send: (e: CompileEvent) => void, instance: Parameters<typeof usesOf>[2]) {
  let own: Awaited<ReturnType<typeof stage>> = null; const base = job.map.replace(/\.vmf$/i, ''), here = base + (job.part ? '_part' : '_here'), temp: string[] = [];
  try {
    own = await stage(g, job.map);
    if (own?.clash.length) send({ type: 'line', text: `Warning: the game already has a different ${own.clash.slice(0, 5).join(', ')}, so the project's own copy was not used.` });
    if (job.here || job.part) {
      const f = here + '.vmf'; if (existsSync(f) && !(await fs.readFile(f, 'latin1')).includes(MARK)) throw new Error(`${path.basename(f)} is a map of yours, and ${job.part ? 'compiling one area' : 'starting at the camera'} needs that name. Rename it first.`);
      if (job.onlyEnts && !job.part && !existsSync(base + '.bsp')) throw new Error('Compile the whole map once before updating only its entities.');
      temp.push(...['.vmf', '.vmx', '.prt', '.log', '.lin', '.mopt', '.bsp'].map((x) => here + x));
      const at = job.part ? await writePart(job, f, instance, send) : job.here;
      if (at) await fs.writeFile(f, Buffer.from(withStart(await fs.readFile(job.part ? f : job.map, 'latin1'), at), 'latin1'));
      if (job.onlyEnts && !job.part) await fs.copyFile(base + '.bsp', here + '.bsp');
    }
    const map = job.here || job.part ? here + '.vmf' : job.map;
    if (path.resolve(path.dirname(here)).toLowerCase() === path.resolve(g.dir, 'maps').toLowerCase()) temp.splice(temp.indexOf(here + '.bsp') >>> 0, 1);
    // A project's files leave the game's folders again, so they go into the map. Ones that only its other maps use stay out.
    let carry: string[] | undefined; if (own) { const p = await projectOf(job.map), u = p && await usesOf(p, await fs.readFile(job.map, 'latin1'), instance); carry = u ? own.files.filter((f) => u.here.has(f) || !u.others.has(f)) : own.files; }
    await compile(g, { ...job, map, ...(job.part ? { onlyEnts: false } : {}), ...(carry ? { carry } : {}) }, send);
  } catch (e) { send({ type: 'done', ok: false, message: (e as Error).message }); } finally { for (const f of temp) await fs.rm(f, { force: true }).catch(() => {}); await own?.undo(); }
}
