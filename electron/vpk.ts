import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface Entry { crc: number; archive: number; offset: number; length: number; preload?: Buffer }
export class Vpk {
  files = new Map<string, Entry>();
  private handles = new Map<number, Promise<fs.FileHandle>>();
  private constructor(readonly dir: string, private dataStart: number) {}

  static async open(dir: string): Promise<Vpk> {
    const b = await fs.readFile(dir);
    if (b.readUInt32LE(0) !== 0x55aa1234) throw new Error('Not a VPK: ' + dir);
    const ver = b.readUInt32LE(4), tree = b.readUInt32LE(8), head = ver === 2 ? 28 : 12;
    const v = new Vpk(dir, head + tree);
    let p = head;
    const str = () => { const e = b.indexOf(0, p), s = b.toString('latin1', p, e); p = e + 1; return s; };
    for (;;) {
      const ext = str(); if (!ext) break;
      for (;;) {
        const folder = str(); if (!folder) break;
        const base = folder === ' ' ? '' : folder.toLowerCase().replace(/\\/g, '/') + '/';
        for (;;) {
          const name = str(); if (!name) break;
          const pre = b.readUInt16LE(p + 4);
          const e: Entry = { crc: b.readUInt32LE(p), archive: b.readUInt16LE(p + 6), offset: b.readUInt32LE(p + 8), length: b.readUInt32LE(p + 12) };
          p += 18;
          if (pre) { e.preload = Buffer.from(b.subarray(p, p + pre)); p += pre; }
          v.files.set(base + name.toLowerCase() + (ext === ' ' ? '' : '.' + ext.toLowerCase()), e);
        }
      }
    }
    return v;
  }
  async read(e: Entry): Promise<Buffer> {
    const pre = e.preload ?? Buffer.alloc(0);
    if (!e.length) return pre;
    const own = e.archive === 0x7fff;
    const file = own ? this.dir : this.dir.replace(/_dir\.vpk$/i, `_${String(e.archive).padStart(3, '0')}.vpk`);
    let h = this.handles.get(e.archive);
    if (!h) this.handles.set(e.archive, h = fs.open(file, 'r'));
    const out = Buffer.alloc(e.length);
    await (await h).read(out, 0, e.length, e.offset + (own ? this.dataStart : 0));
    return pre.length ? Buffer.concat([pre, out]) : out;
  }
  async close() { for (const h of this.handles.values()) await (await h).close().catch(() => {}); this.handles.clear(); }
  get name() { return path.basename(this.dir); }
}
