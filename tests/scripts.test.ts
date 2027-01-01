import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { opensWith, openWithBefore, openWithMallet, type Reg } from '../electron/assoc';
import { readScript, scriptBytes, type Where } from '../electron/scripts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'mallet-scripts-')); afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f: string, b: string | Buffer) => { const p = path.join(tmp, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, b); return p; };
test('only scripts that did not come with the game can be changed', async () => {
  const valve = put('game/scripts/vscripts/valve.nut', 'a'), own = put('game/scripts/vscripts/own.nut', Buffer.from('caf\xe9', 'latin1')), away = put('away.nut', 'b'), loose: Record<string, string> = { 'scripts/vscripts/valve.nut': valve, 'scripts/vscripts/own.nut': own };
  const at: Where = { loose: (p) => loose[p] ?? null, read: async (p) => (p === 'scripts/vscripts/packed.nut' ? Buffer.from('c') : null), shipped: (f) => f === valve, root: path.join(tmp, 'game') };
  expect(await readScript('Valve.nut', at)).toEqual({ path: valve, text: 'a', locked: true }); expect(() => scriptBytes(valve, 'x')).toThrow('only be read');
  expect(await readScript('packed', at)).toEqual({ path: 'game:scripts/vscripts/packed.nut', text: 'c', locked: true }); expect(await readScript('nothing', at)).toBeNull();
  // The file's own way of storing letters is kept until it has no room for one.
  expect(await readScript('own', at)).toEqual({ path: own, text: 'café', locked: false }); expect(scriptBytes(own, 'é')).toEqual(Buffer.from([0xe9])); expect(scriptBytes(own, 'é€').toString('utf8')).toBe('é€');
  expect(() => scriptBytes(away, 'x')).toThrow(); expect((await readScript(away, at))!.locked).toBe(false); expect(scriptBytes(away, 'x').toString()).toBe('x');
  // Without Steam's list, everything in the game's folder is left alone.
  const blind = { ...at, shipped: null }; expect((await readScript(own, blind))!.locked).toBe(true); expect((await readScript(away, blind))!.locked).toBe(false); await expect(readScript(put('x.exe', ''), at)).rejects.toThrow('Not a text file');
  const wide = Buffer.concat([Buffer.from([255, 254]), Buffer.from('é"', 'utf16le')]), cap = put('captions.txt', wide); expect((await readScript(cap, at))!.text).toBe('é"'); expect(scriptBytes(cap, 'é"')).toEqual(wide);
});
test('opening maps with Mallet can be turned on and back', async () => {
  const keys = new Map<string, Map<string, string>>(), r: Reg = async (op, key, ...a) => {
    const v = a.indexOf('/v'), n = v >= 0 ? a[v + 1] : '', k = keys.get(key);
    if (op === 'add') { if (!k) keys.set(key, new Map()); keys.get(key)!.set(n, a[a.indexOf('/d') + 1]); return ''; }
    if (op === 'query') return k?.has(n) ? `\r\n${key}\r\n    ${n || '(Default)'}    REG_SZ    ${k.get(n)}\r\n` : null;
    if (v >= 0 || a.includes('/ve')) return k?.delete(n) ? '' : null; for (const x of [...keys.keys()]) if (x === key || x.startsWith(key + '\\')) keys.delete(x); return '';
  };
  const C = 'HKCU\\Software\\Classes\\'; await r('add', C + '.vmf', '/ve', '/d', 'vmf_auto_file', '/f'); expect(await opensWith(r)).toBe('other');
  await openWithMallet('"C:\\el.exe" "A:\\m"', 'i.ico', r); await openWithMallet('"C:\\el.exe" "A:\\m"', 'i.ico', r); expect(await opensWith(r)).toBe('mallet'); expect(keys.get(C + 'Mallet.Map\\shell\\open\\command')!.get('')).toBe('"C:\\el.exe" "A:\\m" "%1"');
  const choice = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.vmf\\UserChoice'; await r('add', choice, '/v', 'ProgId', '/d', 'Hammer', '/f'); expect(await opensWith(r)).toBe('picked'); await r('delete', choice);
  await openWithBefore(r); expect(await opensWith(r)).toBe('other'); expect(keys.get(C + '.vmf')!.get('')).toBe('vmf_auto_file'); expect(JSON.stringify([...keys].map(([k, v]) => [k, [...v]]))).not.toContain('Mallet');
});
