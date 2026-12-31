/** What a compiled model says about itself besides its shape: animations, spots to attach things to, and what it is made of. */
export interface ModelNotes { sequences: string[]; attachments: string[]; includes: string[]; surface: string; mass: number }
export function readNotes(b: Uint8Array): ModelNotes {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), I = (o: number) => (o >= 0 && o + 4 <= b.length ? v.getInt32(o, true) : 0);
  const str = (o: number) => { if (o <= 0 || o >= b.length) return ''; let e = o; while (e < b.length && b[e] && e - o < 256) e++; return new TextDecoder('latin1').decode(b.subarray(o, e)); };
  const list = (n: number, size: number, name: number) => { const c = Math.min(4096, Math.max(0, I(n))), at = I(n + 4); return Array.from({ length: c }, (_, i) => { const o = at + i * size; return str(o + I(o + name)); }).filter(Boolean); };
  if (b.length < 408 || I(0) !== 0x54534449) return { sequences: [], attachments: [], includes: [], surface: '', mass: 0 };
  return { sequences: list(188, 212, 4), attachments: list(240, 92, 0), includes: list(336, 8, 4), surface: str(I(308)), mass: v.getFloat32(328, true) };
}
