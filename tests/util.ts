import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
export const P2CE = 'A:/SteamLibrary/steamapps/common/Portal 2 Community Edition';
export const read = (p: string) => readFileSync(p, 'latin1');
export function maps(dir = P2CE + '/sdk_content/maps', deep = false): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => { const p = path.join(dir, f); return statSync(p).isDirectory() ? (deep ? maps(p, true) : []) : /\.vmf$/i.test(f) ? [p] : []; });
}
