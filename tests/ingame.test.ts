import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { canShoot, gameOpen, shootGame } from '../electron/ingame';
import { notePicture, playtest, walkOf } from '../electron/playtest';
import type { Game, PlayEvent } from '../src/api';

// A stand-in for Portal 2: a console on a port, a camera, and pictures that arrive in pieces.
const FAKE = `const net=require('net'),fs=require('fs'),a=process.argv,at=(k)=>a[a.indexOf(k)+1],dir=at('--dir'),log=(t)=>fs.appendFileSync(dir+'/log.txt',t+'\\n');
let map='',p=[0,0,64],r=[0,0,0],fly=false; fs.writeFileSync(dir+'/cfg/config.cfg','changed'); setTimeout(()=>net.createServer((s)=>{ let ok=false,b=''; s.on('error',()=>{}); s.on('data',(d)=>{ b+=d; const l=b.split('\\n'); b=l.pop(); for(const c of l){ if(!ok){ if(c==='PASS '+at('-netconpassword')) ok=true; else s.destroy(); continue; } log(c); const w=c.split(' ');
 if(w[0]==='map'){ map=''; if(!c.includes('stuck')) setTimeout(()=>{map=c;p=[0,0,64];fly=false;},300); } if(w[0]==='noclip') fly=!fly; if(w[0]==='sv_gravity'&&!w[1]) s.write('"sv_gravity" = "550"\\n'); if(w[0]==='setpos_exact'&&fly) p=[+w[1],+w[2],+w[3]+64]; if(w[0]==='setang_exact') r=w.slice(1).map(Number);
 if(w[0]==='getpos'&&map) s.write('setpos '+p.map((x)=>x.toFixed(6)).join(' ')+';setang '+r.map((x)=>x.toFixed(6)).join(' ')+'\\n'); if(w[0]==='jpeg'){ const f=dir+'/screenshots/'+w[1]+'.jpg'; fs.writeFileSync(f,Buffer.alloc(3000,65)); setTimeout(()=>fs.appendFileSync(f,p.join(',')),150); } if(w[0]==='host_map') s.write('"host_map" = "'+(map.split('"')[1]||'')+'.bsp" ( def. "" )\\n'); if(c==='bind "F8"') s.write(a.includes('--bound')?'"F8" = "say hi"\\n':'"F8" is not bound\\n');
 if(c==='bind "F8" "mallet_mark"'&&a.includes('--play')){ const say=()=>s.write('setpos '+p.map((x)=>x.toFixed(6)).join(' ')+';setang 10.000000 90.000000 0.000000\\n'); let i=0; setInterval(()=>{ i++; if(i<=6) p[0]+=20; if(i===7) p=[5000,0,64]; if(i>7&&i<10) p[1]+=20; if(i===11){ say(); s.write('mallet_mark \\n'); } if(i===18){ fs.writeFileSync(dir+'/cfg/config.cfg','unbindall\\nbind "F7" "x"\\nbind "F8" "mallet_mark"\\nvolume 1\\n'); process.exit(0); } },130); }
 if(w[0]==='quit') process.exit(0); } }); }).listen(+at('-netconport'),'127.0.0.1'),400);`;
let dir = '', g: Game; const log = () => readFileSync(dir + '/log.txt', 'utf8').split('\n'), text = (b: string) => Buffer.from(b, 'base64').toString('latin1').replace(/^A+/, '');
const launch = (args: string[]) => spawn(process.execPath, [dir + '/game.cjs', '--dir', dir, ...args], { stdio: 'ignore' }), o = { launch, wait: 4000 };
beforeAll(() => { dir = path.join(mkdtempSync(path.join(tmpdir(), 'mallet-ingame-')), 'portal2'); for (const d of ['maps', 'screenshots', 'cfg']) mkdirSync(path.join(dir, d), { recursive: true }); for (const n of ['room', 'stuck']) writeFileSync(`${dir}/maps/${n}.bsp`, 'x'); writeFileSync(dir + '/cfg/config.cfg', 'mine'); writeFileSync(dir + '/game.cjs', FAKE); g = { id: '', name: 'Portal 2', root: dir, bin: dir, dir, fgd: '', exe: dir + '/portal2.exe', mapDir: dir }; });
afterAll(() => rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

test('takes pictures at exact places, then closes the game and leaves nothing behind', async () => {
  const r = await shootGame(g, 'room', [{ eye: [100, -50, 200], pitch: 10, yaw: 90 }, { eye: [1, 2, 3], pitch: -20, yaw: -179.5 }], false, o); expect(r.held).toEqual([true, true]); expect(r.pictures.map(text)).toEqual(['100,-50,200', '1,2,3']);
  expect(gameOpen()).toBe(false); expect(readdirSync(dir + '/screenshots')).toEqual([]); await expect.poll(() => readFileSync(dir + '/cfg/config.cfg', 'utf8')).toBe('mine'); expect(log().filter((x) => /^map /.test(x))).toEqual(['map "room"']);
}, 30000);
test('stays open for the user, and is used again', async () => {
  rmSync(dir + '/log.txt'); await shootGame(g, 'room', [{ eye: [5, 5, 70], pitch: 0, yaw: 0 }], true, o); expect(gameOpen()).toBe(true); await expect.poll(log).toEqual(expect.arrayContaining(['sv_gravity 550', 'cl_drawhud 1'])); expect(log().filter((x) => x === 'noclip')).toHaveLength(2);
  const r = await shootGame(g, 'room', [{ eye: [9, 9, 90], pitch: 0, yaw: 0 }], false, o); expect(r.held).toEqual([true]); expect(gameOpen()).toBe(true); expect(log().filter((x) => /^map /.test(x))).toHaveLength(1);
  await expect(shootGame(g, 'stuck', [{ eye: [0, 0, 0], pitch: 0, yaw: 0 }], false, { launch, wait: 1500 })).rejects.toThrow(/did not load/); expect(gameOpen()).toBe(true); (await import('../electron/ingame')).closeGame(); await expect.poll(gameOpen).toBe(false);
}, 40000);
test('follows a playtest, keeps its notes, and gives the key back', async () => {
  const store = path.join(path.dirname(dir), 'play'); for (const bound of [false, true]) {
    writeFileSync(dir + '/cfg/config.cfg', bound ? 'bind "F8" "say hi"' : 'mine'); const seen: PlayEvent[] = []; await playtest(g, store, 'k', 'C:/a/room.vmf', 'room', (e) => seen.push(e), { launch: (a) => launch([...a, '--play', ...(bound ? ['--bound'] : [])]), wait: 4000, args: ['-novid', '-dev'] });
    expect(seen[0].type).toBe('ready'); expect(seen.at(-1)).toMatchObject({ type: 'done', notes: 1 }); expect((seen.at(-1) as { error?: string }).error).toBeUndefined();
    const lines = await walkOf(store, 'k'); expect(lines).toHaveLength(2); expect(lines[0].at(-1)![0]).toBeGreaterThanOrEqual(100); expect(lines[1][0][0]).toBe(5000); expect(lines[1].at(-1)).toEqual([5000, 40, 64]);
    const m = seen.find((e) => e.type === 'mark') as Extract<PlayEvent, { type: 'mark' }>; expect(m).toMatchObject({ at: [5000, 40, 64], pitch: 10, yaw: 90 }); expect((await notePicture(store, m.picture!))!.length).toBeGreaterThan(2999);
    await expect.poll(() => readFileSync(dir + '/cfg/config.cfg', 'utf8')).toBe(`unbindall\nbind "F7" "x"\n${bound ? 'bind "F8" "say hi"\n' : ''}volume 1\n`); await expect.poll(gameOpen).toBe(false); expect(readdirSync(dir + '/screenshots')).toEqual([]);
  }
  expect(await notePicture(store, '../k')).toBeNull(); const seen: PlayEvent[] = []; await playtest(g, store, 'k', 'm', 'none', (e) => seen.push(e), o); expect(seen).toEqual([{ type: 'done', map: 'm', notes: 0, error: 'The map is not compiled yet.' }]); expect(await walkOf(store, 'k')).toHaveLength(2); writeFileSync(dir + '/cfg/config.cfg', 'mine');
}, 30000);
test('says what is wrong', async () => {
  const shot = [{ eye: [0, 0, 0] as [number, number, number], pitch: 0, yaw: 0 }]; await expect(shootGame(g, 'none', shot, false, o)).rejects.toThrow(/not compiled/); await expect(shootGame(g, 'a"; quit', shot, false, o)).rejects.toThrow(/characters/);
  await expect(shootGame(g, 'stuck', shot, false, { launch, wait: 1500 })).rejects.toThrow(/did not load/); expect(gameOpen()).toBe(false); await expect(shootGame(g, 'room', shot, false, { launch: () => spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' }), wait: 4000 })).rejects.toThrow(/closed again/);
  expect(canShoot(g)).toBe(true); expect(canShoot({ ...g, dir: 'C:/x/p2ce' })).toBe(false); expect(existsSync(dir + '/cfg/config.cfg')).toBe(true);
}, 40000);
