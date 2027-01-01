import { crc32 } from './bsp';

/** Packs files into one .vpk, in the older form that every Source game with packages reads. */
export function writeVPK(files: { path: string; data: Uint8Array }[]): Uint8Array {
  const tree = new Map<string, Map<string, { name: string; data: Uint8Array }[]>>(), enc = new TextEncoder();
  for (const f of files) {
    const p = f.path.toLowerCase().replace(/\\/g, '/'), cut = p.lastIndexOf('/'), base = p.slice(cut + 1), dot = base.lastIndexOf('.'), ext = dot < 0 ? ' ' : base.slice(dot + 1) || ' ', dir = cut < 0 ? ' ' : p.slice(0, cut), name = dot < 0 ? base : base.slice(0, dot);
    if (/[^\x20-\x7e]/.test(p) || !name) throw new Error(`${f.path} has a name that a package cannot hold.`);
    let d = tree.get(ext); if (!d) tree.set(ext, d = new Map()); let l = d.get(dir); if (!l) d.set(dir, l = []); if (l.some((x) => x.name === name)) throw new Error(`There are two files named ${p}.`); l.push({ name, data: f.data });
  }
  const parts: Uint8Array[] = [], body: Uint8Array[] = []; let at = 0; const str = (s: string) => parts.push(enc.encode(s + '\0')), end = () => parts.push(new Uint8Array(1));
  for (const [ext, dirs] of tree) { str(ext); for (const [dir, l] of dirs) { str(dir); for (const f of l) { str(f.name); const e = new Uint8Array(18), v = new DataView(e.buffer); v.setUint32(0, crc32(f.data) >>> 0, true); v.setUint16(6, 0x7fff, true); v.setUint32(8, at, true); v.setUint32(12, f.data.length, true); v.setUint16(16, 0xffff, true); parts.push(e); body.push(f.data); at += f.data.length; } end(); } end(); } end();
  if (at > 0x7fffffff) throw new Error('These files are too large for one package.');
  const size = parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(12 + size + at), v = new DataView(out.buffer); v.setUint32(0, 0x55aa1234, true); v.setUint32(4, 1, true); v.setUint32(8, size, true); let p = 12; for (const x of [...parts, ...body]) { out.set(x, p); p += x.length; } return out;
}
