import { crc32 } from './bsp';

const BLOCK = 8192, SECTOR = 512;
/** The captions in a list: the sound they belong to, and the words. Translators' copies of the English words, marked [english], are left out. */
export function readCaptions(text: string): [string, string][] {
  const l: string[] = [], out = new Map<string, [string, string]>(), ends: string[] = []; let m: RegExpExecArray | null;
  // Unlike in other lists, a quote in the words is written \".
  for (const r = /\/\/[^\n]*|"((?:\\[^]|[^"\\])*)"|(\[\$?[^\]\s]*\])|([{}])|([^\s"{}]+)/g; (m = r.exec(text));) if (m[1] !== undefined) l.push('"' + m[1].replace(/\\([nt\\"])/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c))); else if (m[2] || m[3] || m[4]) l.push(m[2] ?? m[3] ?? '"' + m[4]);
  for (let i = 0; i < l.length; i++) {
    if (l[i] === '{') { ends.push((l[i - 1] ?? '').slice(1).toLowerCase()); continue; } if (l[i] === '}') { ends.pop(); continue; }
    if (ends.at(-1) !== 'tokens' || l[i][0] !== '"' || l[i + 1]?.[0] !== '"') continue;
    const k = l[i].slice(1), v = l[++i].slice(1), only = l[i + 1]?.[0] === '[' ? l[++i].toLowerCase() : ''; if (/^\[english\]/i.test(k) || /\$(x360|ps3|osx|linux)/.test(only) && !only.includes('!')) continue; out.set(k.toLowerCase(), [k, v]);
  }
  if (!/"?tokens"?\s*\{/i.test(text)) throw new Error('This is not a list of captions.'); return [...out.values()];
}
/** Makes the packed file that the game reads captions from. */
export function packCaptions(l: [string, string][]): Uint8Array {
  const dir: { hash: number; block: number; at: number; size: number; text: string }[] = []; let block = 0, used = 0;
  for (const [k, text] of l) { const size = (text.length + 1) * 2; if (size > BLOCK) throw new Error(`The caption for ${k} is too long.`); if (used + size > BLOCK) { block++; used = 0; } dir.push({ hash: crc32(new TextEncoder().encode(k.toLowerCase())) >>> 0, block, at: used, size, text }); used += size; }
  const start = Math.ceil((24 + dir.length * 12) / SECTOR) * SECTOR, blocks = dir.length ? block + 1 : 0, b = new Uint8Array(start + blocks * BLOCK), v = new DataView(b.buffer);
  [0x44434356, 1, blocks, BLOCK, dir.length, start].forEach((x, i) => v.setUint32(i * 4, x, true));
  dir.forEach((d, i) => { const o = 24 + i * 12; v.setUint32(o, d.hash, true); v.setInt32(o + 4, d.block, true); v.setUint16(o + 8, d.at, true); v.setUint16(o + 10, d.size, true); for (let c = 0, p = start + d.block * BLOCK + d.at; c < d.text.length; c++, p += 2) v.setUint16(p, d.text.charCodeAt(c), true); });
  return b;
}
