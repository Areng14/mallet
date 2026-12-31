import type { Vec3 } from '../src/core/math';
import type { MbspProp } from '../src/core/mbsp';
import { growthModels, readGrowth } from '../src/core/mbspextra';
import { readMDL } from '../src/core/mdl';

/** Whether a model breaks, moves or burns by itself. vbsp takes no such model for something that stands still, unless the model says it may be. */
const alive = (mdl: Uint8Array) => { const v = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength), at = v.getInt32(312, true), size = v.getInt32(316, true), t = at > 0 && size > 0 ? Buffer.from(mdl.subarray(at, at + size)).toString('latin1') : '', p = /"?prop_data"?\s*\{([^}]*)/i.exec(t); return !!p && !/"?allowstatic"?\s+"?[1-9]/i.test(p[1]); };
/** What mbsp has to know about the models of a map's static props, by their names in small letters. A name that ends in .vbsp is a list of detail types, whose models come along. */
export async function mbspProps(names: Iterable<string>, read: (p: string) => Promise<Uint8Array | null>): Promise<Map<string, MbspProp>> {
  const todo = [...new Set([...names].map((n) => n.toLowerCase().replace(/\\/g, '/')))], out = new Map<string, MbspProp>();
  for (const n of todo.filter((x) => x.endsWith('.vbsp'))) { todo.splice(todo.indexOf(n), 1); const f = await read(n); if (!f) continue; const list = Buffer.from(f).toString('latin1'); out.set(n, { hulls: [], fixed: false, list }); try { for (const m of growthModels(readGrowth(list))) { const k = m.toLowerCase().replace(/\\/g, '/'); if (!todo.includes(k)) todo.push(k); } } catch { /* mbsp says what is wrong with it */ } }
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let n = todo.pop(); n; n = todo.pop()) {
      const k = n.replace(/\.mdl$/, ''), mdl = await read(`${k}.mdl`); if (!mdl || mdl.length < 156) continue;
      const v = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength), fixed = (v.getInt32(152, true) & 16) !== 0 && !alive(mdl), at = (o: number): Vec3 => [v.getFloat32(o, true), v.getFloat32(o + 4, true), v.getFloat32(o + 8, true)];
      let pts: Vec3[] = [];
      // Its own points show best which rooms it reaches into. They only mean something with the files they were built with.
      try {
        const vvd = await read(`${k}.vvd`), vtx = await read(`${k}.dx90.vtx`) ?? await read(`${k}.vtx`), stamp = (f: Uint8Array, o: number) => new DataView(f.buffer, f.byteOffset).getInt32(o, true), id = v.getInt32(8, true);
        if (vvd && vtx && stamp(vvd, 8) === id && stamp(vtx, 16) === id) { const seen = new Set<string>(); for (const m of readMDL(mdl, vvd, vtx).meshes) for (let i = 0; i < m.pos.length; i += 3) { const p: Vec3 = [m.pos[i], m.pos[i + 1], m.pos[i + 2]], s = p.join(); if (!seen.has(s)) { seen.add(s); pts.push(p); } } }
      } catch { pts = []; }
      if (!pts.length) { const a = at(104), b = at(116); for (let i = 0; i < 8; i++) pts.push([i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]]); }
      out.set(n, { hulls: [pts], fixed });
    }
  }));
  return out;
}
