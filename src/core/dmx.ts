/** Reads and writes the binary DMX files that particle effects are kept in, without losing anything a file holds. */
export type DVal = number | boolean | string | number[] | Uint8Array;
/** One value of an element. `kind` is the file's own number for its type. Rare kinds stay as raw bytes. */
export interface DAttr { key: string; kind: number; value: DVal }
export interface DEl { type: string; name: string; id: Uint8Array; at: DAttr[] }
export interface Dmx { ver: number; head: string; dict: string[]; els: DEl[] }
export const KIND = { el: 1, int: 2, float: 3, bool: 4, string: 5, color: 8, vec2: 9, vec3: 10, vec4: 11, angle: 12, els: 15 } as const;

const latin = new TextDecoder('latin1'), FLOATS: Record<number, number> = { 9: 2, 10: 3, 11: 4, 12: 3, 13: 4 }, SIZE: Record<number, number> = { 1: 4, 2: 4, 3: 4, 4: 1, 7: 4, 8: 4, 9: 8, 10: 12, 11: 16, 12: 12, 13: 16, 14: 64 };
export function readDMX(d: Uint8Array): Dmx {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), head = /^<!-- dmx encoding binary (\d+) format \w+ \d+ -->\n\0/.exec(latin.decode(d.subarray(0, 80))), ver = Number(head?.[1]);
  if (!head || ver < 2 || ver > 5) throw new Error('This particle file has an unknown format.');
  let p = head[0].length; const short = () => new Error('This particle file stops early.'), need = (n: number) => { if (n < 0 || p + n > d.length) throw short(); };
  const i32 = () => { need(4); const x = v.getInt32(p, true); p += 4; return x; }, ref = () => { if (ver > 4) return i32(); need(2); const x = v.getUint16(p, true); p += 2; return x; };
  const str = () => { const e = d.indexOf(0, p); if (e < 0) throw short(); const s = latin.decode(d.subarray(p, e)); p = e + 1; return s; }, count = (n: number, min: number) => { if (n < 0 || n * min > d.length - p) throw short(); return n; };
  const dict: string[] = []; for (let n = count(ver > 3 ? i32() : ref(), 1); n > 0; n--) dict.push(str());
  const word = () => { const s = dict[ref()]; if (s === undefined) throw new Error('This particle file names a string it does not have.'); return s; }, els: DEl[] = [];
  for (let n = count(i32(), 17); n > 0; n--) { const type = word(), name = ver > 3 ? word() : str(); need(16); els.push({ type, name, id: d.slice(p, p += 16), at: [] }); }
  for (const e of els) for (let n = count(i32(), 3); n > 0; n--) {
    const key = word(); need(1); const kind = d[p++]; let value: DVal; const from = p;
    if (kind === KIND.els) { value = []; for (let k = count(i32(), 4); k > 0; k--) { const x = i32(); if (x === -2) throw new Error('This particle file points into another file.'); value.push(x); } }
    else if (kind > 14) { const k = kind - 14, many = i32(); if (k === 5) for (let i = count(many, 1); i > 0; i--) str(); else if (k === 6) for (let i = count(many, 4); i > 0; i--) { const z = i32(); need(z); p += z; } else { const z = k === 7 && ver < 3 ? 16 : SIZE[k]; if (!z) throw new Error('This particle file holds an unknown kind of value.'); p += count(many, z) * z; } value = d.slice(from, p); }
    else if (kind === KIND.el) { value = i32(); if (value === -2) throw new Error('This particle file points into another file.'); }
    else if (kind === 2) value = i32(); else if (kind === 3) { need(4); value = v.getFloat32(p, true); p += 4; } else if (kind === 4) { need(1); value = d[p++] !== 0; } else if (kind === 5) value = ver > 3 ? word() : str();
    else if (kind === 8) { need(4); value = [...d.subarray(p, p += 4)]; } else if (FLOATS[kind]) { need(FLOATS[kind] * 4); value = Array.from({ length: FLOATS[kind] }, (_, i) => v.getFloat32(p + i * 4, true)); p += FLOATS[kind] * 4; }
    else { const z = kind === 6 ? 4 + i32() : kind === 7 && ver < 3 ? 16 : SIZE[kind]; if (!z) throw new Error('This particle file holds an unknown kind of value.'); p = from; need(z); value = d.slice(p, p += z); }
    e.at.push({ key, kind, value });
  }
  return { ver, head: head[0], dict, els };
}
export function writeDMX(f: Dmx): Uint8Array {
  const dict = [...f.dict], at = new Map(dict.map((s, i) => [s, i])), { ver } = f, word = (s: string) => { let i = at.get(s); if (i === undefined) { at.set(s, i = dict.length); dict.push(s); } return i; };
  let b = new Uint8Array(1 << 16), v = new DataView(b.buffer), p = 0; const room = (n: number) => { if (p + n <= b.length) return; const x = new Uint8Array(Math.max(b.length * 2, p + n)); x.set(b); b = x; v = new DataView(b.buffer); };
  const i32 = (x: number) => { room(4); v.setInt32(p, x, true); p += 4; }, f32 = (x: number) => { room(4); v.setFloat32(p, x, true); p += 4; }, raw = (x: Uint8Array) => { room(x.length); b.set(x, p); p += x.length; }, str = (s: string) => { room(s.length + 1); for (let i = 0; i < s.length; i++) b[p++] = s.charCodeAt(i) & 255; b[p++] = 0; }, ref = (s: string) => { const i = word(s); if (ver > 4) return i32(i); room(2); v.setUint16(p, i, true); p += 2; };
  i32(f.els.length); for (const e of f.els) { ref(e.type); if (ver > 3) ref(e.name); else str(e.name); raw(e.id); }
  for (const e of f.els) { i32(e.at.length); for (const { key, kind, value } of e.at) {
    ref(key); room(1); b[p++] = kind;
    if (value instanceof Uint8Array) raw(value); else if (kind === KIND.els) { i32((value as number[]).length); for (const x of value as number[]) i32(x); } else if (kind === 1 || kind === 2) i32(Math.round(value as number)); else if (kind === 3) f32(value as number); else if (kind === 4) { room(1); b[p++] = value ? 1 : 0; }
    else if (kind === 5) { if (ver > 3) ref(value as string); else str(value as string); } else if (kind === 8) { room(4); for (const x of value as number[]) b[p++] = Math.max(0, Math.min(255, Math.round(x))); } else for (const x of value as number[]) f32(x);
  } }
  const body = b.slice(0, p); if (ver < 5 && dict.length > 0xffff) throw new Error('This particle file has no room for more names.');
  p = 0; for (let i = 0; i < f.head.length; i++) { room(1); b[p++] = f.head.charCodeAt(i); } if (ver > 3) i32(dict.length); else { room(2); v.setUint16(p, dict.length, true); p += 2; } for (const s of dict) str(s); raw(body); return b.slice(0, p);
}
