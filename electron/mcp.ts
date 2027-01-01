import type { BrowserWindow, IpcMain } from 'electron';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, promises as fs, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { AiAdvice, AiApp, AiJob, CompileEvent, Game, GameShot, MapFile } from '../src/api';
import { stopCompile } from './compile';
import { Content } from './content';
import { instancesFor, readPicture } from './mcp-assets';
import { aiApps, aiName, COMMAND, setUpAi } from './mcp-apps';
import { canShoot, dropGame, shootGame } from './ingame';
import { make } from './play';
import { partsOf, prepare } from './steps';

/** What the desktop side needs from the rest of Mallet. */
interface Env { win(): BrowserWindow | null; data: string; game(): Game | null; instance(map: string | null, file: string): Promise<MapFile | null> }
/** One compile at a time, for the user and the AI apps together. Two would take each other's project files out of the game. */
export const turn = { taken: false };
/** What an AI app may choose for a compile. Programs, typed options and paths are not among them. */
const MAY = ['vis', 'light', 'look', 'style', 'hdr', 'onlyEnts', 'run', 'here', 'part', 'addons', 'mvis', 'mbsp', 'mseal', 'mopt', 'mrad', 'pack', 'scratch'] as const;
const HELLO_MAX = 1024, LINE_MAX = 16 * 1024 * 1024;

/**
 * The door AI apps come in through. It listens on this computer only, on a port picked by Windows, and
 * drops anyone who does not start with this run's secret. The secret sits in a file in the user's own
 * profile, so web pages cannot read it, and it changes every time this is turned on.
 */
export function startMcp(ipc: IpcMain, env: Env) {
  const file = path.join(env.data, 'mcp.json'), clients = new Map<net.Socket, string>(), open = new Set<net.Socket>(), waiting = new Map<number, { s: net.Socket; id: unknown }>();
  let server: net.Server | null = null, next = 1, compiling = false, halted = false;
  const send = (ch: string, v: unknown) => { const w = env.win(); if (w && !w.isDestroyed()) w.webContents.send(ch, v); };
  const state = () => ({ on: !!server, connected: [...new Set(clients.values())], command: COMMAND, apps: aiApps() });
  const tell = () => send('mcp-state', state());
  const reply = (s: net.Socket, v: unknown) => { if (!s.destroyed) s.write(JSON.stringify(v) + '\n'); };

  const accept = (secret: Buffer) => (s: net.Socket) => {
    let ok = false, parts: Buffer[] = [], size = 0;
    const local = /^(::ffff:)?127\.0\.0\.1$/.test(s.remoteAddress ?? ''), slow = setTimeout(() => { if (!ok) s.destroy(); }, 3000);
    if (!local) { s.destroy(); return; }
    open.add(s); s.setNoDelay(true);
    s.on('error', () => s.destroy());
    s.on('close', () => { clearTimeout(slow); open.delete(s); for (const [k, w] of waiting) if (w.s === s) waiting.delete(k); if (clients.delete(s)) tell(); });
    const line = (text: string) => {
      let m: any; try { m = JSON.parse(text); } catch { s.destroy(); return; }
      if (!ok) {
        const got = Buffer.from(String(m?.secret ?? ''));
        if (got.length !== secret.length || !timingSafeEqual(got, secret)) { s.end(JSON.stringify({ error: 'Wrong secret.' }) + '\n'); s.destroySoon(); return; }
        ok = true; clearTimeout(slow); clients.set(s, aiName(m.name)); reply(s, { ok: true }); tell(); return;
      }
      if (typeof m?.tool !== 'string') return;
      const n = next++; waiting.set(n, { s, id: m.id });
      if (env.win()) send('mcp-call', { n, who: clients.get(s) ?? 'AI app', tool: m.tool, args: m.args ?? {} }); else answer(n, { isError: true, content: [{ type: 'text', text: 'Mallet has no window open.' }] });
    };
    s.on('data', (d: Buffer) => {
      let at = 0;
      for (let i = d.indexOf(10); i >= 0; i = d.indexOf(10, at)) { parts.push(d.subarray(at, i)); const text = Buffer.concat(parts).toString('utf8'); parts = []; size = 0; at = i + 1; line(text); if (s.destroyed || s.writableEnded) return; }
      const rest = d.subarray(at); if (rest.length) { parts.push(rest); size += rest.length; }
      if (size > (ok ? LINE_MAX : HELLO_MAX)) s.destroy();
    });
  };
  const answer = (n: number, result: unknown) => { const w = waiting.get(n); if (w) { waiting.delete(n); reply(w.s, { id: w.id, result }); } };

  const mine = () => { try { return JSON.parse(readFileSync(file, 'utf8')).pid === process.pid; } catch { return false; } };
  const stop = () => {
    if (mine()) rmSync(file, { force: true });
    server?.close(); server = null;
    for (const s of open) s.destroy();
    if (compiling) { halted = true; stopCompile(); }
    dropGame();
  };
  const start = () => new Promise<void>((done, fail) => {
    const secret = randomBytes(32).toString('hex'), s = net.createServer(accept(Buffer.from(secret)));
    s.once('error', fail);
    s.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      server = s; mkdirSync(env.data, { recursive: true });
      writeFileSync(file, JSON.stringify({ port: (s.address() as net.AddressInfo).port, secret, pid: process.pid }), { mode: 0o600 });
      done();
    });
  });

  ipc.handle('mcpSet', async (_e, on: boolean) => { if (on && !server) await start(); else if (!on) stop(); tell(); return state(); });
  /** Returns what went wrong, or null. */
  ipc.handle('mcpHook', async (_e, app: AiApp) => { try { await setUpAi(app); return null; } catch (e) { return (e as Error).message; } finally { tell(); } });
  ipc.handle('mcpReply', (_e, n: number, result: unknown) => answer(n, result));
  ipc.handle('mcpFlash', (_e, on: boolean) => { const w = env.win(); if (w && !(on && w.isFocused())) w.flashFrame(on); });
  /** The compiled maps made here, and how each was left. One the user made or changed is never written over. */
  const made = path.join(env.data, 'ai-maps.json'), mark = (f: string) => { try { const s = statSync(f); return `${s.size} ${Math.round(s.mtimeMs)}`; } catch { return ''; } }, low = (f: string) => path.resolve(f).toLowerCase();
  const madeNow = (): Record<string, string> => { try { return JSON.parse(readFileSync(made, 'utf8')) ?? {}; } catch { return {}; } }, free = (f: string) => !existsSync(f) || madeNow()[low(f)] === mark(f);
  /** Where a copy of the map goes for a moment: beside it, so that its instances are still found. */
  const beside = (g: Game, from: string | null) => ({ dir: from ? path.dirname(from) : g.mapDir, stem: from ? path.basename(from).replace(/\.vm[fx]$/i, '') : 'untitled' });
  /** Compiles a copy of the open map under another name, the way the user's own compile does, so the user's own files stay as they are. */
  ipc.handle('mcpCompile', async (_e, from: string | null, text: string, ask: AiJob) => {
    const g = env.game(), out = (e: CompileEvent) => send('mcp-compile', e);
    if (!g) throw new Error('No game is chosen in Mallet.');
    if (turn.taken) throw new Error('A compile is already running.');
    const job = Object.fromEntries(MAY.filter((k) => ask[k] !== undefined).map((k) => [k, ask[k]])) as unknown as AiJob;
    const { dir, stem } = beside(g, from), maps = path.join(g.dir, 'maps'), home = low(dir) === low(maps), tail = job.part ? '_part' : job.here ? '_here' : '';
    // What the tools write beside the map is thrown away at the end, so none of those names may be in use either.
    const used = (n: string) => [n, n + tail].some((x) => ['.vmf', '.vmx', '.prt', '.log', '.lin', '.mopt'].some((e) => existsSync(path.join(dir, x + e))));
    let name = stem + '_ai'; for (let i = 2; used(name) || !free(path.join(maps, name + tail + '.bsp')) || !free(path.join(maps, name + '.bsp')) || !home && existsSync(path.join(dir, name + '.bsp')); i++) name = stem + '_ai' + i;
    const base = path.join(dir, name), end = path.join(maps, name + tail + '.bsp');
    if (job.onlyEnts && !existsSync(path.join(maps, name + '.bsp'))) throw new Error('The last whole compile is gone, so compile the whole map again.');
    // The name goes on the game's command line, where a ; would begin another console command.
    if (job.run && name.includes(';')) throw new Error('The map cannot be played from here while its name has a ; in it. Save it under another name.');
    turn.taken = compiling = true; halted = false;
    // A file that got there first is not ours, so it must not reach the clean-up below.
    try { await fs.writeFile(base + '.vmf', text, { flag: 'wx' }); } catch (e) { turn.taken = compiling = false; throw e; }
    try {
      if (job.onlyEnts && !home) await fs.copyFile(path.join(maps, name + '.bsp'), base + '.bsp');
      if (job.onlyEnts) {
        // Mallet's own light step can leave the light data marked as version 0, which vbsp refuses to read. It is laid out as version 1.
        const f = await fs.open(base + '.bsp', 'r+'), b = Buffer.alloc(16);
        try { for (const lump of [8, 53]) { await f.read(b, 0, 16, 8 + lump * 16); if (b.readUInt32LE(4) && !b.readUInt32LE(8)) { b.writeUInt32LE(1, 8); await f.write(b, 0, 16, 8 + lump * 16); } } } finally { await f.close(); }
      }
      let last: CompileEvent | null = null;
      // A stop that came before the tools were running is passed on once they are.
      await make(g, { ...job, map: base + '.vmf' }, (e) => { if (halted) stopCompile(); if (e.type === 'done') last = e; else out(e); }, env.instance);
      out(last ?? { type: 'done', ok: false, message: 'The compile ended early.' });
      // The start of the file says how much of each limit it uses.
      const h = await fs.open(end).catch(() => null), head = new Uint8Array(1036); if (h) try { await h.read(head, 0, 1036, 0); } finally { await h.close(); }
      return { name: name + tail, head: h && head };
    } finally {
      for (const x of ['.vmf', '.prt', '.log', '.lin', ...(home ? [] : ['.bsp'])]) await fs.rm(base + x, { force: true }).catch(() => {});
      try { const l = madeNow(); for (const f of new Set([end, ...(home ? [base + '.bsp'] : [])])) if (existsSync(f)) l[low(f)] = mark(f); writeFileSync(made, JSON.stringify(Object.fromEntries(Object.entries(l).slice(-500)))); } catch { /* the next compile takes another name */ }
      turn.taken = compiling = false;
    }
  });
  ipc.handle('mcpGame', (_e, name: string, shots: GameShot[], keep: boolean) => {
    const g = env.game(); if (!g || !canShoot(g)) throw new Error('This works with Portal 2 only.'); if (turn.taken) throw new Error('A compile is running. Wait until it is done.');
    return shootGame(g, name, shots.slice(0, 6), keep);
  });
  /** Works out what a compile would move into func_detail or give a cubemap, without compiling. The changed copy only comes back as text. */
  ipc.handle('mcpAdvise', async (_e, from: string | null, text: string, what: AiAdvice['what']): Promise<AiAdvice> => {
    const g = env.game(); if (!g) throw new Error('No game is chosen in Mallet.');
    const { dir, stem } = beside(g, from); let base = path.join(dir, stem + '_ai_look'); for (let i = 2; ['.vmf', '.mopt', '.mopt-parts'].some((x) => existsSync(base + x)); i++) base = path.join(dir, `${stem}_ai_look${i}`);
    const to = base + '.mopt'; await fs.writeFile(base + '.vmf', text, { flag: 'wx' }); let c: Content | null = null;
    try {
      c = await Content.open(g);
      const r = await prepare({ map: base + '.vmf', maps: path.join(g.dir, 'maps'), ce: /p2ce|strata|momentum|revolution/i.test(g.dir + (g.exe ?? '')), cubes: what === 'cubemaps', opt: what === 'func_detail', seal: false, leaks: false, fine: 0 }, to, c, new AbortController().signal, 40);
      return { what, text: r.wrote ? await fs.readFile(to, 'latin1') : null, message: r.message || r.cubes || '' };
    } finally { await c?.close(); for (const f of [base + '.vmf', to]) await fs.rm(f, { force: true }).catch(() => {}); await fs.rm(partsOf(to), { recursive: true, force: true }).catch(() => {}); }
  });
  /**
   * Saves the open map as a file of the app's own, such as room_claude.vmf beside room.vmf. A file is only written over
   * when it is this map's copy and still exactly as the app left it, so nothing the user made or changed is lost.
   */
  const notes = path.join(env.data, 'ai-copies.json'), hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex'), same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  let copying: Promise<unknown> = Promise.resolve();
  const copy = async (who: string, from: string | null, last: string | null, open: string[], text: string) => {
    const g = env.game(), dir = from ? path.dirname(from) : g?.mapDir; if (!dir) throw new Error('The map has no file yet and no game is chosen, so there is no folder to save in.');
    const tag = who.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'ai', stem = (from ? path.basename(from).replace(/\.vm[fx]$/i, '').replace(new RegExp(`_${tag}(_\\d+)?$`, 'i'), '') : 'untitled') + '_' + tag;
    let known: Record<string, { hash: string; from: string | null }> = {}; try { known = JSON.parse(readFileSync(notes, 'utf8')) ?? {}; } catch { /* none yet */ }
    const free = (f: string) => {
      if (open.some((o) => same(o, f))) return false; if (!existsSync(f)) return true;
      const k = known[path.resolve(f).toLowerCase()]; return !!k && (last !== null && same(last, f) || k.from !== null && from !== null && same(k.from, from)) && hash(readFileSync(f)) === k.hash;
    };
    await fs.mkdir(dir, { recursive: true }); let to = '';
    for (let i = 1; !to; i++) {
      const f = path.join(dir, i > 1 ? `${stem}_${i}.vmf` : stem + '.vmf'); if (!free(f)) continue;
      // A new file never lands on one that appeared just now. Our own copy is swapped, so a crash cannot leave half of it.
      if (existsSync(f)) { const tmp = `${f}.${randomBytes(6).toString('hex')}.tmp`; await fs.writeFile(tmp, text, { flag: 'wx' }); await fs.rename(tmp, f).catch(async (e) => { await fs.rm(tmp, { force: true }); throw e; }); }
      else try { await fs.writeFile(f, text, { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue; throw e; }
      to = f;
    }
    known[path.resolve(to).toLowerCase()] = { hash: hash(text), from }; mkdirSync(env.data, { recursive: true }); writeFileSync(notes, JSON.stringify(known));
    return to;
  };
  ipc.handle('mcpCopy', (_e, who: string, from: string | null, last: string | null, open: string[], text: string) => { const r = copying.then(() => copy(who, from, last, open, text)); copying = r.catch(() => {}); return r; });
  ipc.handle('mcpInstances', (_e, map: string | null) => instancesFor(map, env.game()));
  ipc.handle('mcpPicture', (_e, file: string) => readPicture(file));
  ipc.handle('mcpStopCompile', () => { if (compiling) { halted = true; stopCompile(); } });
  return { stop };
}
