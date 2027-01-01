import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Game, GameShot } from '../src/api';

/** A Portal 2 that was started here, and the line to its console. */
interface Live { p: ChildProcess; dir: string; s: net.Socket; out: string; gone: boolean; map: string; flying: boolean; gravity: string; /** The user plays in it now, so it is not ours to close. */ theirs: boolean; /** Hears everything the console says. */ ear: ((s: string) => void) | null; /** What the note key did before, as a line of the game's settings. */ key: string | null; undo(): Promise<void> }
type Launch = (args: string[]) => ChildProcess;
const zz = (t: number) => new Promise<void>((r) => setTimeout(r, t)), EYE = 64, WIDE = 1280, HIGH = 720;
let live: Live | null = null, busy = false;

/** Only the first Portal 2 is known to work this way. */
export const canShoot = (g: Game | null) => !!g?.exe && /[\\/]portal2$/i.test(g.dir);
const running = (exe: string) => new Promise<boolean>((done) => execFile('tasklist', ['/FI', `IMAGENAME eq ${path.basename(exe)}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (e, out) => done(!e && out.toLowerCase().includes(path.basename(exe).toLowerCase()))));
const freePort = () => new Promise<number>((done, fail) => { const s = net.createServer(); s.once('error', fail); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)); }); });
const connect = (port: number) => new Promise<net.Socket | null>((done) => { const s = net.connect(port, '127.0.0.1', () => done(s)); s.once('error', () => { s.destroy(); done(null); }); });
const say = (l: Live, c: string) => { if (!l.gone) l.s.write(c + '\n'); };
const alive = (l: Live) => { if (l.gone) throw new Error('Portal 2 was closed.'); };
/** Sends a command and gives back what the console says to it, once that fits. */
async function hear(l: Live, c: string, want: RegExp, most = 1500) { l.out = ''; say(l, c); for (const end = Date.now() + most; Date.now() < end && !l.gone;) { await zz(50); const m = want.exec(l.out); if (m) return m; } return null; }
const N = '(-?[\\d.]+(?:e[-+]?\\d+)?)', POS = new RegExp(`setpos ${N} ${N} ${N};\\s*setang ${N} ${N} ${N}`);

/** Gives the note key back. The game saved it with the others when it closed. */
const unkeyed = (cfg: string, was: string) => { const nl = cfg.includes('\r\n') ? '\r\n' : '\n', l = cfg.split(/\r?\n/), i = l.findIndex((x) => KEYLINE.test(x)); if (i < 0) return was ? cfg.replace(/\s*$/, nl) + was + nl : cfg; l.splice(i, 1, ...(was ? [was] : [])); return l.join(nl); };

async function start(g: Game, launch: Launch | undefined, wait: number, play?: string[]): Promise<Live> {
  if (!launch && await running(g.exe!)) throw new Error('Portal 2 is open already. It has to be closed first.');
  const port = await freePort(), pass = randomBytes(16).toString('hex'), cfg = path.join(g.dir, 'cfg'), kept = new Map<string, Buffer>();
  // The game writes the size of its window to these when it closes.
  for (const f of ['config.cfg', 'video.txt']) { const b = await fs.readFile(path.join(cfg, f)).catch(() => null); if (b) kept.set(f, b); }
  const args = ['-game', path.basename(g.dir), ...(play ?? ['-windowed', '-noborder', '-w', String(WIDE), '-h', String(HIGH), '-novid']), '-netconport', String(port), '-netconpassword', pass];
  const p = launch ? launch(args) : spawn(g.exe!, args, { cwd: g.root, detached: true, stdio: 'ignore' }); let gone = false, wrong = ''; p.once('exit', () => { gone = true; }); p.once('error', (e) => { gone = true; wrong = e.message; }); p.unref();
  let s: net.Socket | null = null; for (const end = Date.now() + wait; !s; await zz(500)) { if (gone) throw new Error(wrong || 'Portal 2 closed again while it was starting.'); if (Date.now() > end) { p.kill(); throw new Error('Portal 2 did not start in time.'); } s = await connect(port); }
  const l: Live = { p, dir: g.dir, s, out: '', gone: false, map: '', flying: false, gravity: '600', theirs: false, ear: null, key: null, undo: async () => { const f = path.join(cfg, 'config.cfg'); if (l.key !== null && l.theirs) { const t = await fs.readFile(f, 'latin1').catch(() => null); if (t !== null) await fs.writeFile(f, unkeyed(t, l.key), 'latin1').catch(() => {}); } for (const [f, b] of kept) if (!l.theirs || f !== 'config.cfg') await fs.writeFile(path.join(cfg, f), b).catch(() => {}); } };
  s.setEncoding('latin1'); s.on('data', (d: string) => { l.out = (l.out + d).slice(-200000); l.ear?.(d); }); s.on('error', () => {}); s.on('close', () => { l.gone = true; });
  p.once('exit', () => { l.gone = true; s!.destroy(); if (live === l) live = null; void l.undo(); }); say(l, 'PASS ' + pass);
  return live = l;
}
async function load(l: Live, name: string, stamp: string, wait: number) {
  const key = name + ' ' + stamp; if (l.map === key) return; l.map = ''; l.flying = false; say(l, `map "${name}"`); await zz(Math.min(3000, wait / 4));
  for (const end = Date.now() + wait; !await hear(l, 'getpos', POS, 1000);) { alive(l); if (Date.now() > end) throw new Error('The map did not load in the game.'); }
  await zz(Math.min(1500, wait / 4)); l.map = key;
}
async function pose(l: Live, shot: GameShot): Promise<boolean> {
  if (!l.flying) {
    for (const c of ['hud_saytext_time 0', 'sv_cheats 1', 'god', 'notarget', 'ent_fire point_viewcontrol disable', 'ent_fire point_viewcontrol_multiplayer disable']) { say(l, c); await zz(100); }
    l.gravity = (await hear(l, 'sv_gravity', /"sv_gravity" = "([\d.]+)"/))?.[1] ?? '600'; say(l, 'sv_gravity 0'); say(l, 'noclip'); l.flying = true; await zz(300);
  }
  say(l, 'cl_drawhud 0'); say(l, 'r_drawviewmodel 0'); const [x, y, z] = shot.eye;
  for (let i = 0; i < 6; i++) {
    alive(l); say(l, `setpos_exact ${x} ${y} ${z - EYE}`); say(l, `setang_exact ${shot.pitch} ${shot.yaw} 0`); await zz(i ? 400 : 700); const m = (await hear(l, 'getpos', POS))?.slice(1).map(Number); if (!m) continue;
    // Some consoles tell where the feet are, others the eyes.
    if (Math.abs(m[0] - x) < 1.5 && Math.abs(m[1] - y) < 1.5 && Math.min(Math.abs(m[2] - z), Math.abs(m[2] - z + EYE)) < 2 && Math.abs(m[3] - shot.pitch) < 1 && Math.abs(((m[4] - shot.yaw + 540) % 360 + 360) % 360 - 180) < 1) return true;
  }
  return false;
}
async function snap(l: Live, rest = 1200): Promise<string> {
  const name = 'mallet_ai_' + randomBytes(4).toString('hex'), f = path.join(l.dir, 'screenshots', name + '.jpg'); if (rest) await zz(rest); say(l, `jpeg ${name} 90`); let size = -1;
  // It is whole once it stops growing.
  try { for (const end = Date.now() + 10000; Date.now() < end;) { alive(l); await zz(200); const n = (await fs.stat(f).catch(() => null))?.size ?? -1; if (n > 1000 && n === size) return (await fs.readFile(f)).toString('base64'); size = n; } }
  finally { await fs.rm(f, { force: true }).catch(() => {}); }
  throw new Error('The game took no picture.');
}
async function close(l: Live) { say(l, 'quit'); for (let i = 0; i < 60 && l.p.exitCode === null && !l.p.killed; i++) await zz(250); if (l.p.exitCode === null) l.p.kill(); if (live === l) live = null; }
/** Leaves the player standing where the last picture was taken. */
function handOver(l: Live) { for (const c of [...(l.flying ? ['noclip', `sv_gravity ${l.gravity}`] : []), 'cl_drawhud 1', 'hud_saytext_time 12', 'r_drawviewmodel 1', 'god', 'notarget']) say(l, c); l.flying = false; l.theirs = true; }

export const gameOpen = () => !!live && !live.gone;
/** Starts Portal 2 with a compiled map, or uses the one that was left open, and takes a picture from each place. */
export async function shootGame(g: Game, name: string, shots: GameShot[], keep: boolean, o: { launch?: Launch; wait?: number } = {}): Promise<{ pictures: string[]; held: boolean[] }> {
  if (!/^[\w .()+-]+$/.test(name)) throw new Error('The game cannot open a map with these characters in its name. Save it under another name.');
  const bsp = path.join(g.dir, 'maps', name + '.bsp'); if (!existsSync(bsp)) throw new Error('The map is not compiled yet.'); if (busy) throw new Error('The game is already taking pictures.');
  busy = true; let l = live; const mine = !l || l.gone;
  try {
    if (!l || l.gone) l = await start(g, o.launch, o.wait ?? 120000); await load(l, name, String((await fs.stat(bsp)).mtimeMs), o.wait ?? 90000);
    const pictures: string[] = [], held: boolean[] = []; for (const s of shots) { held.push(await pose(l, s)); pictures.push(await snap(l)); }
    if (keep || !mine) handOver(l); else await close(l); return { pictures, held };
  } catch (e) { if (l && mine) await close(l).catch(() => {}); throw e; } finally { busy = false; }
}

export type PlayOptions = { launch?: Launch; wait?: number; args?: string[] };
export interface Player { ready(): void; /** Called for every few steps. `jump` means they did not walk there from the last place. */ step(at: number[], jump: boolean): void; /** The note key was pressed. */ mark(at: number[], pitch: number, yaw: number, picture: () => Promise<Buffer>): Promise<void> }
const KEY = 'F8', KEYLINE = /^\s*bind\s+"?F8"?\s/i, EVERY = 100;
/** Lets the user play a compiled map, and follows where they go and what they mark until the game closes. */
export async function playGame(g: Game, name: string, to: Player, o: PlayOptions = {}) {
  if (!/^[\w .()+-]+$/.test(name)) throw new Error('The game cannot open a map with these characters in its name. Save it under another name.');
  const bsp = path.join(g.dir, 'maps', name + '.bsp'); if (!existsSync(bsp)) throw new Error('The map is not compiled yet.'); if (busy) throw new Error('The game is busy taking pictures for an AI app. Try again when it is done.'); if (live?.ear) throw new Error('A playtest is already running.');
  busy = true; let l = live;
  try {
    // Messages for developers would cover the pictures.
    if (!l || l.gone) l = await start(g, o.launch, o.wait ?? 120000, (o.args ?? ['-novid']).filter((a) => !/^-(dev|developer)$/i.test(a))); else if (l.flying) handOver(l);
    l.theirs = true; l.map = ''; await load(l, name, String((await fs.stat(bsp)).mtimeMs), o.wait ?? 90000);
    if (l.key === null) { const was = (await hear(l, `bind "${KEY}"`, /"F8" (?:= "(.*)"|is not bound)/i))?.[1] ?? ''; l.key = was && !/mallet_mark/.test(was) ? `bind "${KEY}" "${was}"` : ''; }
    for (const c of ['alias mallet_mark "getpos;echo mallet_mark"', `bind "${KEY}" "mallet_mark"`]) say(l, c);
  } catch (e) { if (l && !l.gone) l.theirs = true; throw e; } finally { busy = false; }
  const me = l; let text = '', here = true, last: number[] | null = null, far = 0, pos: number[] | null = null, marks = Promise.resolve();
  me.ear = (d) => {
    const all = (text + d).split('\n'); text = all.pop()!;
    for (const s of all) {
      const m = POS.exec(s), on = /"host_map" = "([^"]*)"/.exec(s);
      if (on) { const is = on[1].replace(/^.*[\\/]|\.bsp$/gi, '').toLowerCase() === name.toLowerCase(); if (!is) last = null; here = is; }
      else if (/Host_NewGame on map/.test(s)) { here = false; last = null; }
      else if (m) {
        pos = m.slice(1).map(Number); if (!here) continue; const at = pos.slice(0, 3).map((v) => Math.round(v * 10) / 10), way = last ? Math.hypot(at[0] - last[0], at[1] - last[1], at[2] - last[2]) : 0;
        if (last && way < 8) { far = way; continue; }
        // Through a portal, or back to the start.
        to.step(at, !last || way > Math.max(128, far * 2.5 + 64)); far = way; last = at;
      } else if (/^mallet_mark/.test(s) && here && pos) { const p = pos; marks = marks.then(() => to.mark(p.slice(0, 3), p[3], p[4], async () => { const b = Buffer.from(await snap(me, 0), 'base64'); say(me, 'play buttons/button14.wav'); return b; })).catch(() => {}); }
    }
  };
  to.ready(); for (let i = 0; !me.gone; i++) { say(me, i % 10 ? 'getpos' : 'host_map'); await zz(EVERY); }
  me.ear = null; await marks;
}
/** Closes the game that was left open. */
export const closeGame = () => { live?.p.kill(); };
/** For when Mallet closes in the middle of it. */
export const dropGame = () => { if (live && !live.theirs) live.p.kill(); else if (live?.key != null) say(live, live.key || `unbind "${KEY}"`); };
