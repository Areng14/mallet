/** How the letters of a text file are stored, so it is saved the way it came. */
export type Letters = 'utf8' | 'latin1' | 'utf16';
export function readText(b: Uint8Array): { text: string; as: Letters } {
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b), as: 'utf16' };
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b), as: 'utf8' }; } catch { return { text: Array.from(b, (c) => String.fromCharCode(c)).join(''), as: 'latin1' }; }
}
/** Letters the old form has no room for turn the file into UTF-8. */
export function textBytes(text: string, as: Letters = 'utf8'): Uint8Array {
  if (as === 'utf16') { const b = new Uint8Array(2 + text.length * 2), v = new DataView(b.buffer); v.setUint16(0, 0xfeff, true); for (let i = 0; i < text.length; i++) v.setUint16(2 + i * 2, text.charCodeAt(i), true); return b; }
  if (as === 'latin1' && !/[^\0-\xff]/.test(text)) return Uint8Array.from(text, (c) => c.charCodeAt(0)); return new TextEncoder().encode(text);
}
