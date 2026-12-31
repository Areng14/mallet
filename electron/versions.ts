import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

// Earlier versions of maps, kept in Mallet's own folder. Each one is the file as it was before a save replaced it.

export interface Version { id: string; time: number; size: number }
const zip = promisify(zlib.gzip), unzip = promisify(zlib.gunzip), DAY = 86400000, LAST = 20, DAYS = 30;
const at = (root: string, map: string) => path.join(root, createHash('sha1').update(path.resolve(map).toLowerCase()).digest('hex').slice(0, 16));
export async function versions(root: string, map: string): Promise<Version[]> {
  const l = (await fs.readdir(at(root, map)).catch(() => [] as string[])).map((f) => /^(\d+)-(\d+)\.gz$/.exec(f)).filter((m): m is RegExpExecArray => !!m);
  return l.map((m) => ({ id: m[0], time: Number(m[1]), size: Number(m[2]) })).sort((a, b) => b.time - a.time);
}
/** Which to let go: all but the last ones and the newest of each day before that, for a month. */
export function spare(l: Version[], now: number, last = LAST): Version[] {
  const days = new Set<number>();
  return l.slice(last).filter((v) => { const d = Math.floor(v.time / DAY); if (now - v.time > DAYS * DAY || days.has(d)) return true; days.add(d); return false; });
}
export async function keepVersion(root: string, map: string, last = LAST): Promise<void> {
  const dir = at(root, map), s = await fs.stat(map), l = await versions(root, map), id = `${Math.round(s.mtimeMs)}-${s.size}.gz`; if (!s.size || l.some((v) => v.id === id)) return;
  await fs.mkdir(dir, { recursive: true }); const f = path.join(dir, id), body = await zip(await fs.readFile(map), { level: 4 }); await fs.writeFile(f + '.part', body); await fs.rename(f + '.part', f);
  for (const v of spare(await versions(root, map), Date.now(), last)) await fs.rm(path.join(dir, v.id), { force: true });
}
export async function readVersion(root: string, map: string, id: string): Promise<Buffer> { if (!/^\d+-\d+\.gz$/.test(id)) throw new Error('No such version.'); return unzip(await fs.readFile(path.join(at(root, map), id))); }
