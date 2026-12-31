import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { crc32 } from '../src/core/bsp';
import { filesOf, inside, mapsOf } from './project';

// A .mallet file is a whole project in one file. Inside it is a plain zip, so any zip program can look into one.
interface Item { name: string; data: Buffer }
/** Writes a zip, with everything squeezed that gets smaller from it. */
export function zip(list: Item[]): Buffer {
  const body: Buffer[] = [], rows: Buffer[] = []; let at = 0;
  if (list.length > 65535) throw new Error('The project has too many files for one file.');
  for (const f of list) {
    const name = Buffer.from(f.name, 'utf8'), small = zlib.deflateRawSync(f.data), use = small.length < f.data.length ? small : f.data, h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(use === small ? 8 : 0, 4); h.writeUInt16LE(0x21, 8); h.writeUInt32LE(crc32(f.data), 10); h.writeUInt32LE(use.length, 14); h.writeUInt32LE(f.data.length, 18); h.writeUInt16LE(name.length, 22);
    const row = Buffer.alloc(16); row.writeUInt32LE(at, 12);
    body.push(Buffer.from('PK\x03\x04', 'latin1'), h, name, use); rows.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, row.subarray(2), name);
    at += 30 + name.length + use.length; if (at > 0xf0000000) throw new Error('The project is too big for one file.');
  }
  const dir = Buffer.concat(rows), end = Buffer.alloc(22); end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}
const MOST = 4e9;
/** Reads a zip. The sizes it claims are checked, so a broken or hostile one cannot fill the memory. */
export function unzip(d: Buffer): Item[] {
  let e = d.length - 22; while (e >= 0 && d.readUInt32LE(e) !== 0x06054b50) e--;
  const bad = () => new Error('This is not a Mallet project file, or it is damaged.'); if (e < 0) throw bad();
  const out: Item[] = []; let sum = 0;
  try {
    for (let i = 0, o = d.readUInt32LE(e + 16), n = d.readUInt16LE(e + 10); i < n; i++) {
      if (d.readUInt32LE(o) !== 0x02014b50) throw bad();
      const how = d.readUInt16LE(o + 10), crc = d.readUInt32LE(o + 16), small = d.readUInt32LE(o + 20), size = d.readUInt32LE(o + 24), ln = d.readUInt16LE(o + 28), at = d.readUInt32LE(o + 42), from = at + 30 + d.readUInt16LE(at + 26) + d.readUInt16LE(at + 28), name = d.toString('utf8', o + 46, o + 46 + ln).replace(/\\/g, '/');
      o += 46 + ln + d.readUInt16LE(o + 30) + d.readUInt16LE(o + 32); if (name.endsWith('/')) continue;
      if ((sum += size) > MOST || from + small > d.length || (how !== 0 && how !== 8)) throw bad();
      const raw = d.subarray(from, from + small), data = how ? zlib.inflateRawSync(raw, { maxOutputLength: size + 1 }) : raw; if (data.length !== size || crc32(data) !== crc) throw bad();
      out.push({ name, data });
    }
  } catch { throw bad(); }
  return out;
}
/** The whole project as one file: its maps, its scripts, textures and other files, and its settings. */
export async function bundle(root: string, name: string): Promise<Buffer> {
  const list = ['project.json', ...(await mapsOf(root)).map((f) => f.path), ...(await filesOf(root)).map((f) => f.path)];
  return zip(await Promise.all(list.map(async (f) => ({ name: `${name}/${f}`, data: await fs.readFile(path.join(root, f)) }))));
}
/** Unpacks a project into a new folder inside `parent`. Nothing that exists is written over. Answers the map to open and what was left out. */
export async function unbundle(file: Buffer, parent: string): Promise<{ map: string; name: string; files: number; left: string[] }> {
  const all = unzip(file), head = all.filter((f) => /(^|\/)project\.json$/i.test(f.name)).sort((a, b) => a.name.length - b.name.length)[0]; let info: { mallet?: number; name?: string; map?: string } = {};
  try { info = JSON.parse(head.data.toString('utf8')) as typeof info; } catch { /* said below */ }
  if (!info?.mallet) throw new Error('There is no Mallet project in this file.');
  const top = head.name.slice(0, -'project.json'.length), base = String(info.name ?? 'project').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'project';
  let name = base; for (let i = 2; existsSync(path.join(parent, name)); i++) name = `${base}_${i}`;
  const root = path.join(parent, name), tmp = `${root}.${process.pid}.tmp`, left: string[] = [], maps: string[] = []; let files = 0;
  await fs.mkdir(tmp, { recursive: true });
  try {
    for (const f of all) {
      if (f === head || !f.name.startsWith(top)) continue; const rel = f.name.slice(top.length);
      let to: string; try { if (/[:*?"<>|\0]|[. ](\/|$)/.test(rel)) throw new Error(); to = inside(tmp, rel); } catch { left.push(rel); continue; }
      await fs.mkdir(path.dirname(to), { recursive: true }); await fs.writeFile(to, f.data); files++; if (!rel.includes('/')) maps.push(rel);
    }
    const map = maps.find((m) => m.toLowerCase() === String(info.map).toLowerCase()) ?? maps.sort()[0]; if (!map) throw new Error('There is no map in this project.');
    await fs.writeFile(path.join(tmp, 'project.json'), JSON.stringify({ ...info, name, map }, null, 2) + '\n');
    await fs.rename(tmp, root); return { map: path.join(root, map), name, files, left };
  } catch (e) { await fs.rm(tmp, { recursive: true, force: true }); throw e; }
}
