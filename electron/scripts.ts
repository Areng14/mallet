import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ScriptFile } from '../src/api';

const latin = new Set<string>(), mine = new Set<string>(), low = (f: string) => path.resolve(f).toLowerCase();
export interface Where { /** Where a loose copy of a game file is. */ loose(p: string): string | null; read(p: string): Promise<Uint8Array | null>; /** Whether Steam installed a file, or null when its lists cannot be read. */ shipped: ((f: string) => boolean) | null; root: string | null }
/** A script by its place on this computer, or by its name in the game. Ones that came with the game can only be read. */
export async function readScript(f: string, at: Where): Promise<ScriptFile | null> {
  if (path.isAbsolute(f)) {
    if (!/\.nut$/i.test(f)) throw new Error('Not a script.'); const b = await fs.readFile(f), k = low(f); let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); latin.delete(k); } catch { text = b.toString('latin1'); latin.add(k); }
    // Without Steam's list, a script in the game's folder might be the game's own.
    const locked = at.shipped ? at.shipped(f) : !!at.root && k.startsWith(low(at.root) + path.sep); if (locked) mine.delete(k); else mine.add(k);
    return { path: f, text, locked };
  }
  const p = `scripts/vscripts/${f.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.nut$/i, '').toLowerCase()}.nut`, l = at.loose(p); if (l) return readScript(l, at);
  const b = await at.read(p); return b ? { path: 'game:' + p, text: Buffer.from(b).toString('latin1'), locked: true } : null;
}
/** What to write into a script that was opened to be changed. Characters the file had no room for before make it UTF-8. */
export function scriptBytes(f: string, text: string): Buffer {
  const k = low(f); if (!mine.has(k)) throw new Error('This script can only be read.');
  if (latin.has(k) && !/[^\0-\xff]/.test(text)) return Buffer.from(text, 'latin1'); latin.delete(k); return Buffer.from(text, 'utf8');
}
