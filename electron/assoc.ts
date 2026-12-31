import { execFile } from 'node:child_process';

/** Runs reg.exe. Gives what it printed, or null when it failed. */
export type Reg = (...a: string[]) => Promise<string | null>;
export const reg: Reg = (...a) => new Promise((done) => execFile('reg', a, { windowsHide: true }, (e, out) => done(e ? null : String(out))));
const KINDS = [['.vmf', 'Mallet.Map', 'Map'], ['.mallet', 'Mallet.Project', 'Mallet project']] as const, HOME = 'HKCU\\Software', C = HOME + '\\Classes\\', OURS = HOME + '\\Mallet', CAPS = OURS + '\\Capabilities';
const CHOICE = (ext: string) => `${HOME}\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ext}\\UserChoice`;
const value = async (r: Reg, key: string, name?: string) => { const o = await r('query', key, ...(name ? ['/v', name] : ['/ve'])); return /\sREG_\w+\s+([^\r\n]*)/.exec(o ?? '')?.[1].trim() || null; };
/** Which program opens maps now. `picked` means the user chose another one in Windows, which only they can change. */
export async function opensWith(r: Reg = reg): Promise<'mallet' | 'picked' | 'other'> {
  const made = await value(r, C + 'Mallet.Map\\shell\\open\\command'), p = await value(r, CHOICE('.vmf'), 'ProgId'); if (p) return p === 'Mallet.Map' && made ? 'mallet' : 'picked';
  return made && await value(r, C + '.vmf') === 'Mallet.Map' ? 'mallet' : 'other';
}
/** Makes Mallet a program that opens maps and projects, only for this Windows user. `command` starts Mallet. */
export async function openWithMallet(command: string, icon: string, r: Reg = reg) {
  const put = async (key: string, v: string, name?: string) => { if (await r('add', key, ...(name ? ['/v', name] : ['/ve']), '/d', v, '/f') === null) throw new Error('Windows did not let Mallet change this.'); };
  await put(CAPS, 'Mallet', 'ApplicationName'); await put(CAPS, 'A map editor for Source games', 'ApplicationDescription'); await put(HOME + '\\RegisteredApplications', CAPS.slice(5), 'Mallet');
  for (const [ext, id, name] of KINDS) {
    await put(C + id, name); await put(C + id + '\\DefaultIcon', `"${icon}"`); await put(C + id + '\\shell\\open\\command', `${command} "%1"`); await put(CAPS + '\\FileAssociations', id, ext); await put(`${C}${ext}\\OpenWithProgids`, '', id);
    // What was there is kept, so it can be put back.
    const was = await value(r, C + ext); if (was !== id) { if (was) await put(OURS + '\\Before', was, ext); else await r('delete', OURS + '\\Before', '/v', ext, '/f'); await put(C + ext, id); }
  }
}
/** Takes all of it back. */
export async function openWithBefore(r: Reg = reg) {
  for (const [ext, id] of KINDS) {
    const was = await value(r, OURS + '\\Before', ext); if (await value(r, C + ext) === id) await (was ? r('add', C + ext, '/ve', '/d', was, '/f') : r('delete', C + ext, '/ve', '/f'));
    await r('delete', `${C}${ext}\\OpenWithProgids`, '/v', id, '/f'); await r('delete', C + id, '/f');
  }
  await r('delete', HOME + '\\RegisteredApplications', '/v', 'Mallet', '/f'); await r('delete', OURS, '/f');
}
