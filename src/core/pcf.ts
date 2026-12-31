import { parseKV } from './kv';

/** Reads the game's particle files (.pcf), which are binary DMX: a table of strings, a list of elements, then what each one holds. */
export type PVal = number | boolean | string | number[];
/** One operator, renderer, initializer, emitter or force. Property names are lower case; whatever the file leaves out has the game's default. */
export interface POp { fn: string; at: Map<string, PVal> }
export interface PKid { name: string; delay: number }
export interface PSystem { name: string; at: Map<string, PVal>; material: string; renderers: POp[]; operators: POp[]; initializers: POp[]; emitters: POp[]; forces: POp[]; constraints: POp[]; kids: PKid[] }

const SIZE = [0, 4, 4, 4, 1, 0, 0, 4, 4, 8, 12, 16, 12, 16, 64], FLOATS = [0, 0, 0, 1, 0, 0, 0, 0, 0, 2, 3, 4, 3, 4, 16];
const LISTS = ['renderers', 'operators', 'initializers', 'emitters', 'forces', 'constraints'] as const;
const latin = new TextDecoder('latin1');
interface El { type: string; name: string; at: Map<string, PVal>; refs: Map<string, number[]> }

export function readPCF(d: Uint8Array): PSystem[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), head = /^<!-- dmx encoding binary (\d+) format pcf (\d+) -->\n\0/.exec(latin.decode(d.subarray(0, 80))), ver = Number(head?.[1]);
  if (!head || ver < 2 || ver > 5) throw new Error('This particle file has an unknown format');
  let p = head[0].length;
  const short = () => new Error('This particle file stops early');
  const need = (n: number) => { if (n < 0 || p + n > d.length) throw short(); };
  const i32 = () => { need(4); const x = v.getInt32(p, true); p += 4; return x; };
  const ref = () => { if (ver > 4) return i32(); need(2); const x = v.getUint16(p, true); p += 2; return x; };
  /** How many things follow. Each takes at least `min` bytes, so a made-up number is caught before any memory is set aside. */
  const count = (n: number, min: number) => { if (n < 0 || n * min > d.length - p) throw short(); return n; };
  const str = () => { const e = d.indexOf(0, p); if (e < 0) throw short(); const s = latin.decode(d.subarray(p, e)); p = e + 1; return s; };
  const dict: string[] = [], word = () => { const s = dict[ref()]; if (s === undefined) throw new Error('This particle file names a string it does not have'); return s; };
  for (let n = count(ver > 3 ? i32() : ref(), 1); n > 0; n--) dict.push(str());
  const all: El[] = [];
  for (let n = count(i32(), 17); n > 0; n--) { const type = word(), name = ver > 3 ? word() : str(); need(16); p += 16; all.push({ type, name, at: new Map(), refs: new Map() }); }
  for (const e of all) for (let n = count(i32(), 3); n > 0; n--) {
    const key = word().toLowerCase(); need(1); const t = d[p++], list = t > 14, kind = list ? t - 14 : t, many = list ? i32() : 1;
    if (kind === 1) { const l: number[] = []; for (let k = count(many, 4); k > 0; k--) { const x = i32(); if (x === -2) str(); l.push(x); } e.refs.set(key, l); }
    else if (kind === 5) { for (let k = count(many, 1); k > 0; k--) { const s = !list && ver > 3 ? word() : str(); if (!list) e.at.set(key, s); } }
    else if (kind === 6) for (let k = count(many, 4); k > 0; k--) { const z = i32(); need(z); p += z; }
    else {
      const size = kind === 7 && ver < 3 ? 16 : SIZE[kind]; if (!size) throw new Error('This particle file holds an unknown kind of value');
      count(many, size);
      if (!list) {
        if (kind === 4) e.at.set(key, d[p] !== 0);
        else if (kind === 8) e.at.set(key, [d[p], d[p + 1], d[p + 2], d[p + 3]]);
        else if (FLOATS[kind]) { const f: number[] = []; for (let k = 0; k < FLOATS[kind]; k++) { const x = v.getFloat32(p + k * 4, true); f.push(Number.isFinite(x) ? x : 0); } e.at.set(key, kind === 3 ? f[0] : f); }
        else if (kind === 2) e.at.set(key, v.getInt32(p, true));
      }
      p += size * many;
    }
  }
  return all.filter((e) => e.type === 'DmeParticleSystemDefinition').map((e): PSystem => {
    const ops = (k: string) => (e.refs.get(k) ?? []).flatMap((i): POp[] => { const o = all[i]; return o ? [{ fn: String(o.at.get('functionname') ?? o.name).toLowerCase(), at: o.at }] : []; });
    const kids = (e.refs.get('children') ?? []).flatMap((i): PKid[] => { const c = all[i]; if (!c) return []; const name = all[c.refs.get('child')?.[0] ?? -1]?.name ?? c.name, w = c.at.get('delay'); return name ? [{ name, delay: typeof w === 'number' ? Math.max(0, w) : 0 }] : []; });
    const [renderers, operators, initializers, emitters, forces, constraints] = LISTS.map(ops);
    return { name: e.name, at: e.at, material: String(e.at.get('material') ?? 'vgui/white'), renderers, operators, initializers, emitters, forces, constraints, kids };
  });
}

/** The files a particle list names, such as particles/particles_manifest.txt. A leading `!` only tells the game to load that file early. */
export function readManifest(text: string): string[] {
  const out = new Set<string>();
  for (const k of parseKV(text)) for (const f of k.kids ?? []) if (f.value && f.key.toLowerCase() === 'file') { const p = f.value.trim().replace(/^!/, '').replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase(); if (/\.pcf$/.test(p) && !p.split('/').includes('..')) out.add(p); }
  return [...out];
}

export interface Effects { /** Effect name in lower case to the file it is in. */ files: Map<string, string>; systems: Map<string, PSystem>; /** Files that could not be read, and why. */ bad: { file: string; why: string }[] }
/** Reads the files in order and says which effect is in which. The first file to name an effect keeps it. */
export async function indexEffects(files: string[], read: (path: string) => Promise<Uint8Array | null>): Promise<Effects> {
  const out: Effects = { files: new Map(), systems: new Map(), bad: [] };
  const all = await Promise.all(files.map(async (file) => { try { const b = await read(file); return b ? readPCF(b) : 'Not found'; } catch (e) { return (e as Error).message; } }));
  all.forEach((l, i) => { if (typeof l === 'string') { out.bad.push({ file: files[i], why: l }); return; } for (const s of l) { const k = s.name.toLowerCase(); if (!out.systems.has(k)) { out.systems.set(k, s); out.files.set(k, files[i]); } } });
  return out;
}

/** A sprite sheet, kept inside a texture file: each sequence is a row of frames with their place in the picture. */
export interface Sheet { seqs: Map<number, { clamp: boolean; total: number; /** Four numbers each: left, top, right, bottom. */ rects: Float32Array; ends: Float32Array }> }
export function readSheet(vtf: Uint8Array): Sheet | null {
  const v = new DataView(vtf.buffer, vtf.byteOffset, vtf.byteLength), u32 = (o: number) => v.getUint32(o, true);
  if (vtf.length < 80 || u32(0) !== 0x00465456 || u32(8) < 3) return null;
  let p = 0; for (let i = 0, n = Math.min(64, u32(68)); i < n; i++) if (80 + i * 8 + 8 <= vtf.length && (u32(80 + i * 8) & 0xffffff) === 0x10) p = u32(84 + i * 8);
  if (!p || p + 12 > vtf.length) return null;
  const ver = u32(p + 4), count = u32(p + 8), size = 4 + (ver ? 4 : 1) * 16, seqs: Sheet['seqs'] = new Map(); p += 12;
  for (let i = 0; i < count; i++) {
    if (p + 16 > vtf.length) return null;
    const id = u32(p), clamp = (u32(p + 4) & 1) !== 0, frames = u32(p + 8); p += 16;
    if (frames * size > vtf.length - p) return null;
    const rects = new Float32Array(frames * 4), ends = new Float32Array(frames); let total = 0;
    for (let f = 0; f < frames; f++, p += size) { ends[f] = total += Math.max(1e-4, v.getFloat32(p, true) || 1); for (let k = 0; k < 4; k++) rects[f * 4 + k] = v.getFloat32(p + 4 + k * 4, true); }
    if (frames) seqs.set(id, { clamp, total, rects, ends });
  }
  return seqs.size ? { seqs } : null;
}
