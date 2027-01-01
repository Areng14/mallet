import { promises as fs } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openBSP } from '../src/core/unbsp';
import { Doc } from '../src/core/doc';
import { writeVMF } from '../src/core/vmf';
import { KINDS } from './project';

/** A name from inside a map may only lead into the folders the game reads. */
const fine = (n: string) => !/[:*?"<>|\0]|(^|\/)\.\.?(\/|$)/.test(n) && KINDS.includes(n.split('/')[0]);
/** Turns a compiled map into an editable one. The files packed in it go to `to`, so the map looks right at once. */
export async function openCompiled(file: string, to: string): Promise<{ text: string; lost: string[]; files: [string, string][] }> {
  const r = openBSP(await fs.readFile(file)), files: [string, string][] = [], lost = [...r.lost]; let shut = 0;
  await fs.rm(to, { recursive: true, force: true });
  for (const f of r.files) {
    const n = f.name.toLowerCase().replace(/\\/g, '/'); if (!fine(n)) continue; let data: Buffer;
    try { if (f.method !== 0 && f.method !== 8) throw new Error('packed in another way'); data = f.method ? zlib.inflateRawSync(f.data, { maxOutputLength: 1 << 28 }) : Buffer.from(f.data); } catch { shut++; continue; }
    const at = path.join(to, n); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, data); files.push([n, at]);
  }
  if (shut) lost.push(shut === 1 ? 'One packed file could not be read.' : `${shut} packed files could not be read.`);
  const d = new Doc(); d.reset(r.data); return { text: writeVMF({ objects: d.objects.values(), meta: d.meta }), lost, files };
}
