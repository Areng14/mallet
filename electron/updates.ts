/** Keeps a packed Mallet up to date. New versions come from the project's releases on GitHub, and mupdate.exe swaps them in once Mallet has closed. */
import { app, type BrowserWindow, type IpcMain, net } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createWriteStream, existsSync, promises as fs, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { UpdateState } from '../src/api';
import { type Found, newer, pick } from '../src/core/release';

const HOUR = 3600e3;
export function startUpdates(ipc: IpcMain, o: { win: () => BrowserWindow | null; /** Whether the user wants this to happen by itself. */ wanted: () => boolean; close: () => void }) {
  // Only for tests: a stand-in for GitHub on this computer.
  const test = /^http:\/\/127\.0\.0\.1:\d+$/.exec(process.env.MALLET_UPDATES ?? '')?.[0], home = path.dirname(process.execPath), box = path.join(home, '.update'), fresh = path.join(box, 'new'), at = (...p: string[]) => path.join(box, ...p);
  const from: string = app.isPackaged ? JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).updates ?? '' : '';
  const s: UpdateState = { version: app.getVersion(), step: from ? 'idle' : 'none', part: 0 };
  let busy: Promise<void> | null = null, restart: string[] | null = null, ending = false;
  const tell = (x: Partial<UpdateState>) => { Object.assign(s, x); const w = o.win(); if (w && !w.isDestroyed()) w.webContents.send('update', { ...s }); };
  const versionIn = (d: string): string => { try { return JSON.parse(readFileSync(path.join(d, 'resources', 'app', 'package.json'), 'utf8')).version; } catch { return ''; } };
  const whole = (d: string, v: string) => versionIn(d) === v && ['Mallet.exe', 'resources/app/dist/main.cjs', 'resources/app/dist/mupdate.exe'].every((f) => existsSync(path.join(d, f)));

  /** What the last update left behind. */
  async function tidy() {
    if (!existsSync(box)) return;
    const wrong = await fs.readFile(at('failed.txt'), 'utf8').catch(() => null);
    for (const f of ['failed.txt', 'download.zip', 'mupdate.exe', 'unpack']) await fs.rm(at(f), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    // The old version is only needed until the new one has opened.
    if (wrong === null) await fs.rm(at('old'), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    const v = versionIn(fresh); if (newer(v, s.version) && whole(fresh, v)) tell({ step: 'ready', next: v }); else await fs.rm(fresh, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    if (wrong !== null) tell({ problem: 'The last update could not be put in place, so this version stayed.' }); else await fs.rmdir(box).catch(() => {});
  }
  async function look() {
    const r = await net.fetch(`${test ?? 'https://api.github.com'}/repos/${from}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Mallet' }, cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return null; if (!r.ok) throw new Error(`GitHub answered with error ${r.status}.`);
    const f = pick(await r.json(), test ? `${test}/` : `https://github.com/${from}/releases/download/`); return f && newer(f.version, s.version) ? f : null;
  }
  async function load(f: Found) {
    try { await fs.mkdir(box, { recursive: true }); await fs.writeFile(at('download.zip'), ''); } catch { throw new Error('Mallet may not change its own folder. Move it somewhere else, such as your Documents folder.'); }
    const r = await net.fetch(f.url, { headers: { 'User-Agent': 'Mallet' }, cache: 'no-store' }); if (!r.ok || !r.body) throw new Error(`The download failed with error ${r.status}.`);
    const out = createWriteStream(at('download.zip')), sum = createHash('sha256'); let got = 0, told = 0; const broke = new Promise<never>((_d, fail) => out.once('error', fail)); broke.catch(() => {});
    try {
      for await (const b of r.body as unknown as AsyncIterable<Uint8Array>) {
        got += b.length; if (got > f.size) break; sum.update(b); if (!out.write(b)) await Promise.race([new Promise((d) => out.once('drain', d)), broke]);
        if (got / f.size >= told + 0.01) tell({ part: told = got / f.size });
      }
    } finally { await Promise.race([new Promise<void>((d) => out.end(d)), broke]); }
    if (got !== f.size || sum.digest('hex') !== f.sha256) throw new Error('The download arrived damaged.');
    for (const d of ['unpack', 'new']) await fs.rm(at(d), { recursive: true, force: true, maxRetries: 5 }); await fs.mkdir(at('unpack'));
    await new Promise<void>((done, fail) => execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', at('download.zip'), '-C', at('unpack')], { windowsHide: true }, (e) => (e ? fail(new Error('The download could not be unpacked.')) : done())));
    if (!whole(at('unpack', 'Mallet'), f.version)) throw new Error('The download is not a whole Mallet.');
    // It only gets this name once it is complete.
    for (let i = 0; ; i++) try { await fs.rename(at('unpack', 'Mallet'), fresh); break; } catch (e) { if (i > 20) throw e; await new Promise((d) => setTimeout(d, 300)); } // virus scanners hold new files for a moment
    await fs.rm(at('unpack'), { recursive: true, force: true }); await fs.rm(at('download.zip'), { force: true });
  }
  const check = (asked: boolean) => busy ??= (async () => {
    const was = s.step; if (was === 'none') return;
    try {
      if (was !== 'ready') tell({ step: 'checking', problem: undefined });
      const f = await look(); if (!f || (was === 'ready' && !newer(f.version, s.next ?? ''))) { tell({ step: was === 'ready' ? was : 'latest' }); return; }
      tell({ step: 'loading', next: f.version, part: 0, problem: undefined }); await load(f); tell({ step: 'ready', part: 1 });
    } catch (e) {
      const m = (e as Error).message, v = versionIn(fresh);
      // Being offline is no news, unless the user asked.
      tell({ step: newer(v, s.version) ? 'ready' : 'idle', next: v || undefined, problem: /^net::|aborted|timeout/i.test(m) ? (asked ? 'GitHub could not be reached. Check your internet connection.' : undefined) : m });
      for (const d of ['unpack', 'download.zip']) await fs.rm(at(d), { recursive: true, force: true }).catch(() => {});
    }
  })().finally(() => { busy = null; });

  ipc.handle('updates', () => ({ ...s }));
  ipc.handle('checkUpdates', async () => { await check(true); return { ...s }; });
  /** Closes Mallet, puts the new version in place and opens it again with the same maps, the last one in front. */
  ipc.handle('restartToUpdate', (_e, files: unknown) => { if (s.step !== 'ready') return; restart = (Array.isArray(files) ? files : []).filter((f): f is string => typeof f === 'string' && /\.(vmf|vmx)$/i.test(f) && path.isAbsolute(f)).slice(-40); o.close(); });
  if (!from) return { stop() {}, ending() {} };
  const auto = async () => { if (o.wanted()) await check(false); };
  void tidy().catch(() => {}).then(() => setTimeout(() => void auto(), test ? 500 : 8000)); setInterval(() => void auto(), 6 * HOUR).unref();
  return {
    /** Windows is shutting down, so there may be no time to swap anything. */
    ending() { ending = true; },
    stop() {
      if (s.step !== 'ready' || ending) return;
      if (!restart && !o.wanted()) return;
      // It runs from a copy, since its own file is replaced too.
      try { copyFileSync(path.join(__dirname, 'mupdate.exe'), at('mupdate.exe')); spawn(at('mupdate.exe'), [home, String(process.pid), ...(restart ? ['start', ...restart] : [])], { cwd: tmpdir(), detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* next time, then */ }
    },
  };
}
