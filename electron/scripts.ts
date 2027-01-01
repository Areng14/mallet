import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ScriptFile } from '../src/api';
import { type Letters, readText, textBytes } from '../src/core/textfile';

const kept = new Map<string, Letters>(), mine = new Set<string>(), low = (f: string) => path.resolve(f).toLowerCase();
export interface Where { /** Where a loose copy of a game file is. */ loose(p: string): string | null; read(p: string): Promise<Uint8Array | null>; /** Whether Steam installed a file, or null when its lists cannot be read. */ shipped: ((f: string) => boolean) | null; root: string | null }
/** A script by its place on this computer, or by its name in the game. Ones that came with the game can only be read. */
export async function readScript(f: string, at: Where): Promise<ScriptFile | null> {
  if (path.isAbsolute(f)) {
    if (!/\.(nut|qci?|cfg|txt|res|vdf|fgd|rad|smd|vcd|gi|lst)$/i.test(f)) throw new Error('Not a text file.'); if ((await fs.stat(f)).size > 32 * 1024 * 1024) throw new Error('This file is too large.'); const b = await fs.readFile(f), k = low(f); let text: string;
    const t = readText(b); text = t.text; if (t.as === 'utf8') kept.delete(k); else kept.set(k, t.as);
    // Without Steam's list, a script in the game's folder might be the game's own.
    const locked = at.shipped ? at.shipped(f) : !!at.root && k.startsWith(low(at.root) + path.sep); if (locked) mine.delete(k); else mine.add(k);
    return { path: f, text, locked };
  }
  const p = `scripts/vscripts/${f.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.nut$/i, '').toLowerCase()}.nut`, l = at.loose(p); if (l) return readScript(l, at);
  const b = await at.read(p); return b ? { path: 'game:' + p, text: Buffer.from(b).toString('latin1'), locked: true } : null;
}
/** What to write into a script that was opened to be changed. */
export function scriptBytes(f: string, text: string): Buffer {
  const k = low(f); if (!mine.has(k)) throw new Error('This script can only be read.');
  return Buffer.from(textBytes(text, kept.get(k)));
}
