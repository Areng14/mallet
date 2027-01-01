import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PackageFile } from '../src/api';
import { writeVPK } from '../src/core/vpkwrite';
import { Vpk } from './vpk';

/** A package of several files is opened by the one that lists them. */
const listOf = async (f: string) => { const d = f.replace(/_\d{3}\.vpk$/i, '_dir.vpk'); return d !== f && await fs.stat(d).then(() => true, () => false) ? d : f; };
const open = new Map<string, Promise<Vpk>>(), low = (f: string) => path.resolve(f).toLowerCase();
async function get(f: string): Promise<Vpk> { const k = low(f); let p = open.get(k); if (!p) { open.set(k, p = Vpk.open(f)); p.catch(() => open.delete(k)); } return p; }
export async function openPackage(f: string): Promise<{ path: string; files: PackageFile[] }> {
  const at = await listOf(f); await closePackage(at); let v: Vpk; try { v = await get(at); } catch (e) { throw new Error(/Not a VPK/.test((e as Error).message) ? 'This is not a package, or it is one part of a package whose _dir file is missing.' : (e as Error).message); }
  return { path: at, files: [...v.files].map(([path, e]) => ({ path, size: e.length + (e.preload?.length ?? 0) })).sort((a, b) => (a.path < b.path ? -1 : 1)) };
}
export async function closePackage(f: string) { const k = low(f), p = open.get(k); open.delete(k); await p?.then((v) => v.close()).catch(() => {}); }
/** A file out of any package that is open, for looking at it. */
export async function fromPackages(p: string): Promise<Buffer | null> { for (const o of open.values()) { const v = await o.catch(() => null), e = v?.files.get(p); if (e) return v!.read(e); } return null; }
/** Writes files of a package into a folder, which already has to be there. Files that exist are left alone. */
export async function unpack(f: string, files: string[], to: string): Promise<{ made: string[]; left: string[] }> {
  const v = await get(f), made: string[] = [], left: string[] = [], root = path.resolve(to);
  for (const p of files) {
    const e = v.files.get(p), at = path.resolve(root, p); if (!e || !at.startsWith(root + path.sep) || /[:*?"<>|\0]/.test(p)) { left.push(p); continue; }
    await fs.mkdir(path.dirname(at), { recursive: true }); try { await fs.writeFile(at, await v.read(e), { flag: 'wx' }); made.push(p); } catch (x) { if ((x as NodeJS.ErrnoException).code !== 'EEXIST') throw x; left.push(p); }
  }
  return { made, left };
}
export async function makePackage(files: { path: string; file: string }[]): Promise<Uint8Array> { if (!files.length) throw new Error('The project has no files to pack.'); return writeVPK(await Promise.all(files.map(async (f) => ({ path: f.path, data: await fs.readFile(f.file) })))); }
