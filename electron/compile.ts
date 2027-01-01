import { app } from 'electron';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import { constants, freemem, setPriority } from 'node:os';
import path from 'node:path';
import { instanceDirs } from './games';
import { Worker } from 'node:worker_threads';
import type { CompileEvent, CompileJob, Game } from '../src/api';
import { PLAY, splitArgs } from '../src/core/args';
import { fillIn, lookFor, ownStyle, styleOf, type Slot, type Tool } from '../src/core/expert';
import { readBSP } from '../src/core/bsp';
import { Cache } from './cache';
import { Content } from './content';
import { ownGeometry, sayReport } from './ownbsp';
import { lightRoom, runLight, samplesOf } from './light';
import { pack, shippedIn } from './pack';
import { argsFor, readArgs } from '../src/light/options';
import { fixQuotes } from './quotes';
import { dropUnused, type Resized, resizeProps } from './resize';
import { partsOf, prepare, type Prepared } from './steps';

let current: ChildProcess | null = null, busy = false, stopped = false, cancel = new AbortController();
export function stopCompile() { stopped = true; cancel.abort(); current?.kill(); }

function run(exe: string, args: string[], cwd: string, send: (e: CompileEvent) => void): Promise<number> {
  return new Promise((done) => {
    send({ type: 'line', text: `> ${path.basename(exe)} ${args.join(' ')}` });
    // cmd reads its own path again, and takes forward slashes for options.
    const p = current = spawn(path.normalize(exe), args, { cwd, windowsHide: true });
    // The tools use every core, so keep them from slowing the rest of the computer down.
    if (p.pid) try { setPriority(p.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it already ended */ }
    let rest = '';
    const eat = (d: Buffer) => { const l = (rest + d.toString('latin1')).split(/\r?\n/); rest = l.pop()!; for (const text of l) send({ type: 'line', text }); };
    p.stdout.on('data', eat); p.stderr.on('data', eat);
    p.on('error', (e) => { send({ type: 'line', text: String(e) }); done(-1); });
    p.on('close', (c) => { if (rest) send({ type: 'line', text: rest }); current = null; done(c ?? -1); });
  });
}
/** HammerAddons' step after vbsp, if this game has it. */
export const addonsOf = (g: Game) => [g.bin, path.join(g.root, 'bin')].map((d) => path.join(d, 'postcompiler', 'postcompiler.exe')).find((f) => existsSync(f));
/** Every place HammerAddons could take its settings from for this map. */
const settingsOf = (base: string) => { const out: string[] = []; for (let at = path.dirname(path.resolve(base)); ;) { out.push(path.join(at, 'srctools.vdf')); const up = path.dirname(at); if (up === at) return out; at = up; } };
/** HammerAddons looks for its settings in the folders above the map. For a map kept elsewhere, work on a copy inside the game, or it would ignore them and leave new ones beside the map. */
async function runAddons(g: Game, exe: string, flags: string[], bsp: string, send: (e: CompileEvent) => void) {
  const go = (f: string) => run(exe, [...flags, '-game', g.dir, f], path.dirname(exe), send);
  let at = path.dirname(path.resolve(bsp));
  for (;;) { if (existsSync(path.join(at, 'srctools.vdf'))) return go(bsp); const up = path.dirname(at); if (up === at) break; at = up; }
  const maps = path.join(g.dir, 'maps');
  await fs.mkdir(maps, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(maps, 'mallet-')), copy = path.join(tmp, path.basename(bsp));
  try {
    await fs.copyFile(bsp, copy);
    const code = await go(copy);
    if (code === 0 && !stopped) await fs.copyFile(copy, bsp);
    return code;
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
}
export async function compile(g: Game, job: CompileJob, send: (e: CompileEvent) => void) {
  if (busy) throw new Error('A compile is already running.');
  busy = true; stopped = false; cancel = new AbortController();
  // Opened afresh, so that files added since Mallet started are seen. Only our own steps need it.
  let content: Promise<Content> | null = null;
  try { await steps(g, job, send, () => content ??= Content.open(g)); }
  finally { busy = false; await (content as Promise<Content> | null)?.then((c) => c.close(), () => {}); }
}
/** Fills a lit map's cubemaps in a thread of its own. The map is only replaced once all of them are drawn. */
function drawCubemaps(map: string, game: Game, least: number, gloss: number | undefined, signal: AbortSignal): Promise<number> {
  return new Promise((done, fail) => {
    const w = new Worker(path.join(__dirname, 'cubes.cjs'), { workerData: { map, game, least, gloss } }), end = (e?: Error, n = 0) => { signal.removeEventListener('abort', stop); void w.terminate(); if (e) fail(e); else done(n); }, stop = () => end(new Error('Stopped'));
    signal.addEventListener('abort', stop, { once: true });
    w.on('message', (m: { n?: number; error?: string }) => end(m.error === undefined ? undefined : new Error(m.error), m.n)); w.on('error', end); w.on('exit', () => end(new Error('It ended early.')));
  });
}
async function steps(g: Game, job: CompileJob, send: (e: CompileEvent) => void, files: () => Promise<Content>) {
  const base = job.map.replace(/\.vmf$/i, ''), name = path.basename(base), tool = (n: string) => path.join(g.bin, n + '.exe'), game = ['-game', g.dir];
  // A map opened from the game's own .bsp keeps its name, and compiling would put it in place of the original.
  const stock = [path.join(g.dir, 'maps', name + '.bsp'), base + '.bsp'].find((f) => existsSync(f) && shippedIn(g.dir)?.(f)); if (stock) return send({ type: 'done', ok: false, message: `${name} is one of the game's own maps. Save this map under another name, so the original stays as it is.` });
  // Programs of the user's own. What they read is not known, so nothing they had a part in is reused.
  const mine = job.tools ?? {}, own = (job.own ?? []).filter((x) => x.on), places = { base: path.resolve(base), name, maps: path.join(g.dir, 'maps'), game: g.dir, root: g.root }, more = (k: Tool) => splitArgs(job.more?.[k]).map((a) => fillIn(a, places)), fresh = own.length > 0 || Object.values(mine).some(Boolean);
  const use = (k: 'vbsp' | 'vvis' | 'vrad', args: string[], to = send) => run(mine[k] || tool(k), args, mine[k] ? path.dirname(mine[k]!) : g.bin, to);
  const missing = [...(['vbsp', ...(job.addons !== false ? ['addons'] : []), ...(job.vis !== 'off' && !job.onlyEnts ? ['vvis'] : []), ...(job.light !== 'off' && !job.onlyEnts ? ['vrad'] : []), ...(job.run ? ['game'] : [])] as Tool[]).map((k) => mine[k]), ...own.map((x) => x.exe)].find((f) => f && (!/\.exe$/i.test(f) || !existsSync(f)));
  if (missing) return send({ type: 'done', ok: false, message: existsSync(missing) ? `${path.basename(missing)} is not an .exe file, so it cannot be a step.` : `${missing} was not found.` });
  /** Runs the user's steps that come after one of the usual ones. Answers what went wrong, if the compile should stop. */
  const after = async (at: Slot): Promise<string | null> => {
    for (const x of own.filter((o) => o.at === at)) {
      send({ type: 'stage', name: `Running ${x.name}` });
      const code = await run(x.exe, splitArgs(x.args).map((a) => fillIn(a, places)), path.dirname(x.exe), send);
      if (stopped) return ''; if (code !== 0) { if (!x.skip) return `${x.name} failed. The log says why.`; send({ type: 'line', text: `Warning: ${x.name} failed with code ${code}.` }); }
    }
    return null;
  }; let wrongStep: string | null;
  const lin = base + '.lin';
  await fs.rm(lin, { force: true });
  const readLeak = async () => {
    if (!existsSync(lin)) return undefined;
    return (await fs.readFile(lin, 'latin1')).trim().split(/\r?\n/).map((l) => l.trim().split(/\s+/).map(Number)).filter((p) => p.length === 3 && p.every(Number.isFinite));
  };
  const end = async (ok: boolean, message: string) => send({ type: 'done', ok, message: stopped ? 'Stopped.' : message, leak: await readLeak() });
  const addons = mine.addons || addonsOf(g), source = await fs.readFile(base + '.vmf', 'latin1'), comp = /"classname"\s+"comp_/i.test(source), idle = comp && (!addons || job.addons === false);
  if (idle) send({ type: 'line', text: `Warning: this map uses comp_ entities, which do nothing in game because HammerAddons is ${addons ? 'turned off' : 'not installed for this game'}.` });
  const maps = path.join(g.dir, 'maps'), to = path.join(maps, name + '.bsp');
  const finish = async () => {
    await fs.mkdir(maps, { recursive: true });
    if (path.resolve(to) !== path.resolve(base + '.bsp')) await fs.copyFile(base + '.bsp', to);
    // Updating only the entities keeps the static props of the last compile, so those may still need theirs.
    if (resized && !job.onlyEnts) await dropUnused(g, base, sized.keep).catch(() => {});
    if (job.run && (mine.game || g.exe)) {
      send({ type: 'stage', name: 'Starting the game' });
      // Mods in Steam's sourcemods folder do not sit beside the game's program, so it needs their whole path.
      const beside = path.resolve(g.dir, '..').toLowerCase() === path.resolve(g.root).toLowerCase();
      spawn(mine.game || g.exe!, ['-game', beside ? path.basename(g.dir) : g.dir, ...(job.more?.game === undefined ? splitArgs(PLAY) : more('game')), '+map', name], { cwd: mine.game ? path.dirname(mine.game) : g.root, detached: true, stdio: 'ignore' }).unref();
    }
  };
  // Props in another size get a model of that size first. Everything after this builds from a copy of the map that uses those.
  let sized: Resized = { map: base + '.vmf', lines: [], clean: async () => {}, keep: new Set() }, resized = false;
  try { sized = await resizeProps(g, base); resized = true; for (const text of sized.lines) send({ type: 'line', text }); } catch (e) { send({ type: 'line', text: `Warning: the resized props could not be made, so they keep their own size. ${(e as Error).message}` }); }
  try { return await rest(); } finally { await sized.clean(); }
  async function rest() {
  if (!job.onlyEnts) send({ type: 'stage', name: 'Looking for changes' });
  const cache = await Cache.open(g, job, base, [tool('vbsp'), tool('vvis'), tool('vrad'), path.join(g.bin, 'vrad_dll.dll'), path.join(g.bin, 'vvis_dll.dll'), ...['maps/' + name + '_level_sounds.txt', 'maps/' + name + '_particles.txt'].map((f) => path.join(g.dir, f)), ...(addons ? [addons, path.join(g.dir, 'srctools.vdf'), ...settingsOf(base)] : [])], path.join(app.getPath('userData'), 'compile-cache')), reused: string[] = [];
  if (!fresh && await cache?.whole()) { await finish(); return end(true, 'Nothing changed since the last compile, so the map was reused.'); }
  if (stopped) return end(false, '');
  // vbsp writes name.bsp whatever the extension, so the changed copy sits beside the map, where its instances are still found.
  // Typed options can be longer than a file name may be, so results are kept under a short mark of them.
  const tag = (k: Tool) => (more(k).length ? ' ' + createHash('sha1').update(more(k).join('\n')).digest('hex').slice(0, 12) : '');
  const lean = base + '.mopt', ce = /p2ce|strata|momentum|revolution/i.test(g.dir + (g.exe ?? '')), sealing = job.mseal !== false && !job.onlyEnts, sorting = job.mopt !== false && !job.onlyEnts, plain: Prepared = { wrote: false, moved: 0, message: '', cubes: '', rides: '', sealed: null };
  // Mallet's look lights the map on a finer grid, and Ultra on the finest. Some maps are too much for vbsp on that, so it is made wider until they fit.
  const look = job.look ?? lookFor(job.light);
  let fine = job.mrad === false || job.onlyEnts || mine.vrad ? 0 : job.light === 'best' ? 4 : job.light === 'full' && look === 'mallet' ? 8 : 0;
  const ready = async (o: { seal: boolean; leaks: boolean; opt: boolean }) => {
    if (!o.seal && !o.opt && !sorting && !fine && !/"classname"\s+"func_instance"/i.test(source)) return plain;
    send({ type: 'stage', name: 'Preparing the map' });
    try { return await prepare({ map: sized.map, maps, more: instanceDirs(g, base), ce, cubes: sorting, rides: sorting, fine, ...o }, lean, await files(), cancel.signal); }
    catch (e) { if (!stopped) send({ type: 'line', text: `Mallet could not prepare this map, so it is compiled as it is. ${(e as Error).message}` }); return plain; }
  };
  // Portal 2's tools cannot write anywhere outside the game's own folder.
  let locked = false, odd = false, code = -1, map = plain;
  const watch = (e: CompileEvent) => { if (e.type === 'line') { if (/can't create logfile/i.test(e.text)) locked = true; if (/areaportal/i.test(e.text) && /warning|error|leak|doesn't touch/i.test(e.text)) odd = true; } send(e); };
  if ((wrongStep = await after('start')) !== null) return end(false, wrongStep);
  // Only Portal 2's own kind of map file is written so far.
  let ourGeo = job.mbsp !== false && !job.onlyEnts && !mine.vbsp && !ce && /^portal2/i.test(path.basename(g.dir));
  const build = async (m: Prepared) => {
    map = m; odd = false; await fs.rm(lin, { force: true });
    send({ type: 'stage', name: 'Building geometry' });
    if (ourGeo) try {
      const from = Date.now(), made = await ownGeometry({ map: m.wrote ? lean : sized.map, base, maps: [path.dirname(base), maps], fgd: g.fgd, fgds: [g.bin, path.join(g.root, 'bin'), path.dirname(g.fgd)] }, await files(), cancel.signal);
      if ('report' in made) { for (const text of sayReport(made.report, (Date.now() - from) / 1000)) watch({ type: 'line', text }); code = 0; return; }
      // A coarser light grid makes fewer faces, so that comes before handing the map over.
      if (made.big && fine) { code = 1; return; }
      ourGeo = false; send({ type: 'line', text: `mbsp cannot build this map yet because ${made.unfit}, so Valve's vbsp builds it.` });
    } catch (e) { if (stopped) return; ourGeo = false; send({ type: 'line', text: `mbsp could not build this map, so Valve's vbsp builds it. ${(e as Error).message}` }); }
    code = await use('vbsp', [...(job.onlyEnts ? ['-onlyents'] : []), ...more('vbsp'), ...game, m.wrote ? lean : sized.map === base + '.vmf' ? base : sized.map], watch);
  };
  try {
    let first = await ready({ seal: sealing, leaks: false, opt: sorting });
    if (!stopped) await build(first);
    // Running out of memory in the middle of lighting can take the graphics card down, so a map that would is lit on a wider grid.
    const heavy = async () => { try { const n = samplesOf(readBSP(await fs.readFile(base + '.bsp'))); return lightRoom(n) > freemem() * 0.6; } catch { return false; } };
    let much = false;
    while (fine && !stopped && !locked && ((much = code === 0 && await heavy()) || code !== 0)) {
      fine = fine < 8 ? 8 : 0; send({ type: 'line', text: much ? `Lighting this map on so fine a grid could use up this PC's memory, so it is built again with ${fine ? `${fine} units between samples` : 'the normal grid'}.` : fine ? `The map is too big for so fine a light grid, so it is built again with ${fine} units between samples.` : 'The map could not be built with a finer light grid, so it is built again without one.' });
      first = await ready({ seal: sealing, leaks: false, opt: sorting }); if (!stopped) await build(first);
    }
    const known = !first.sealed || first.sealed.holes.length + first.sealed.outside.length > 0, thin = existsSync(lin) && !known;
    if (!stopped && !locked && (thin || first.moved && (code !== 0 || odd || existsSync(lin)))) {
      // Either brushes should have stayed where they were, or a gap is so thin that only a closer look finds it.
      const again = await ready({ seal: sealing, leaks: thin, opt: false });
      if (!stopped && (first.wrote || again.wrote)) { send({ type: 'line', text: thin ? 'There is a leak, so the map is built again after a closer look.' : 'Something was wrong with the map after mopt, so it is built again without it.' }); await build(again); }
    }
    if (code !== 0 && map.wrote && !stopped && !locked) { send({ type: 'line', text: 'The changed copy could not be built, so the map is built as it is.' }); await build(plain); }
  } finally { await fs.rm(lean, { force: true }); await fs.rm(partsOf(lean), { recursive: true, force: true }); }
  if (map.message && !(map.sealed && map.sealed.holes.length + map.sealed.outside.length)) send({ type: 'line', text: 'mopt: ' + map.message });
  if (map.cubes) send({ type: 'line', text: 'mopt: ' + map.cubes });
  if (map.rides) send({ type: 'line', text: 'mopt: ' + map.rides });
  const spot = (p: number[]) => `(${p.map((x) => Math.round(x)).join(' ')})`, wide = (p: number[]) => p.map((x) => +x.toFixed(x < 1 ? 2 : 0)).join(' by '), sealed = map.sealed, closed = sealed?.patches.length ?? 0;
  if (sealed && !stopped) {
    for (const p of sealed.patches.slice(0, 5)) send({ type: 'line', text: `mseal: closed a gap at ${spot(p.at)} with a ${p.sky ? 'sky' : 'nodraw'} brush, ${wide(p.size)} units` });
    if (closed > 5) send({ type: 'line', text: `mseal: closed them with ${closed - 5} more brushes` });
    for (const h of sealed.holes) send({ type: 'line', text: `mseal: ${h.missing ? `there is a gap beside the instance ${h.missing}, which could not be read,` : 'the map is open'} at ${spot(h.at)}` });
    for (const o of sealed.outside) send({ type: 'line', text: `mseal: entity ${o.id} (${o.classname}) is ${o.wall ? 'too close to a thin wall' : 'outside the map'}` });
  }
  if (code !== 0 || stopped) return end(false, locked ? `This game only compiles maps saved inside its own folder. Save the map in ${g.mapDir} and compile again.` : 'The geometry step failed.');
  if ((wrongStep = await after('geo')) !== null) return end(false, wrongStep);
  let grumbled = false; const final = job.light === 'full' || job.light === 'best';
  if (addons && job.addons !== false) {
    send({ type: 'stage', name: 'Running HammerAddons' });
    const see = (e: CompileEvent) => { if (e.type === 'line' && /^\[(E|ERROR)\]/.test(e.text)) grumbled = true; send(e); };
    if (await runAddons(g, addons, [...(final && !job.onlyEnts ? ['--propcombine'] : []), ...more('addons')], base + '.bsp', see) !== 0 || stopped) return end(false, 'HammerAddons failed. The log says why.');
  }
  if ((wrongStep = await after('addons')) !== null) return end(false, wrongStep);
  if (!job.onlyEnts) {
    const leaked = existsSync(lin);
    if (job.vis !== 'off' && !leaked) {
      send({ type: 'stage', name: 'Working out visibility' });
      const fast = job.vis === 'fast' ? ['-fast'] : [], mvis = path.join(__dirname, 'mvis.exe'), ours = job.mvis !== false && !mine.vvis && existsSync(mvis);
      let made = false, failed = false;
      const work = async () => {
        made = ours && await run(mvis, [...fast, base], g.bin, send) === 0;
        if (ours && !made && !stopped) send({ type: 'line', text: "Mallet's visibility step could not do this map, so Valve's is running instead." });
        failed = stopped || (!made && await use('vvis', [...fast, ...more('vvis'), ...game, base]) !== 0) || stopped;
        return !failed && made === ours;
      };
      if (cache && !mine.vvis ? await cache.step('vis', `${job.vis} ${ours}${tag('vvis')}`, work) : (await work(), false)) reused.push('visibility');
      if (failed || stopped) return end(false, 'The visibility step failed.');
    }
    if ((wrongStep = await after('vis')) !== null) return end(false, wrongStep);
    if (job.light !== 'off') {
      send({ type: 'stage', name: 'Lighting' });
      let lit = false, failed = false;
      const work = async () => {
        if (job.mrad !== false && !mine.vrad) try {
          let at = '';
          const r = await runLight(base + '.bsp', g, await files(), { quality: job.light as 'fast' | 'full' | 'best', look, style: styleOf(job.style), ranges: job.hdr ? ['ldr', 'hdr'] : ['ldr'], args: argsFor(job.light, more('vrad')) }, (_step, part) => { const n = `Lighting, ${Math.floor(part * 100)}%`; if (n !== at) send({ type: 'stage', name: at = n }); }, cancel.signal);
          lit = true;
          if (r.glows || r.shafts) send({ type: 'line', text: `mrad: put a glow on lamps in ${r.glows ?? 0} places and ${r.shafts ?? 0} light shafts under spotlights` });
          if (r.graded) send({ type: 'line', text: "mrad: put the colours of Mallet's look over the picture" });
          for (const w of [...r.warnings, ...r.missing]) send({ type: 'line', text: 'Warning: ' + w });
          send({ type: 'line', text: `mrad: ${r.faces} faces, ${r.props} props and ${r.lights} lights in ${(r.ms / 1000).toFixed(1)} seconds on ${r.card}` });
        } catch (e) { if (!stopped) send({ type: 'line', text: `Mallet's lighting step could not do this map, so Valve's is running instead. ${(e as Error).message}` }); }
        if (!stopped && !lit && job.light === 'best') send({ type: 'line', text: "Only Mallet's lighting step has Ultra quality, so this one runs at Full." });
        else if (!stopped && !lit && look === 'mallet' && job.mrad !== false && !mine.vrad) send({ type: 'line', text: "Only Mallet's lighting step has Mallet's look, so this one looks like Valve's." });
        if (!stopped && !lit && await use('vrad', [job.hdr ? '-both' : '-ldr', ...(job.light === 'fast' ? ['-fast'] : ['-final', '-StaticPropLighting', '-StaticPropPolys']), ...(mine.vrad || job.mrad === false ? more('vrad') : readArgs(more('vrad')).valve), ...game, base]) !== 0) failed = true;
        if (!failed && !stopped && job.hdr) {
          send({ type: 'stage', name: 'Drawing reflections' });
          try { const n = await drawCubemaps(base + '.bsp', g, job.light === 'best' || lit && look === 'mallet' ? 64 : 0, lit && look === 'mallet' ? styleOf(job.style).shine / 100 : undefined, cancel.signal); if (n) send({ type: 'line', text: `mrad: drew the reflections of ${n === 1 ? '1 cubemap' : `${n} cubemaps`}` }); }
          catch (e) { if (!stopped) send({ type: 'line', text: `Warning: the cubemaps could not be drawn, so shiny surfaces have nothing to reflect. ${(e as Error).message}` }); }
        }
        return !failed && !stopped && lit === (job.mrad !== false);
      };
      if (cache && !mine.vrad ? await cache.step('light', `${job.light} ${look}${look === 'mallet' ? Object.values(ownStyle(job.style) ?? {}).map((v) => ` ${v}`).join('') : ''} ${job.hdr} ${job.mrad !== false}${tag('vrad')}`, work) : (await work(), false)) reused.push('lighting');
      if (failed || stopped) return end(false, 'The lighting step failed.');
    }
  } else if ((wrongStep = await after('vis')) !== null) return end(false, wrongStep);
  if ((wrongStep = await after('light')) !== null) return end(false, wrongStep);
  let packed = 0, unpacked = '';
  if (job.carry || (job.pack ?? final)) {
    send({ type: 'stage', name: 'Packing custom files' });
    try {
      const r = await pack(base + '.bsp', g, { lists: true, carry: job.carry });
      packed = r.added.length;
      if (packed) send({ type: 'line', text: `Packed ${packed === 1 ? '1 file' : packed + ' files'}, ${(r.bytes / 1e6).toFixed(1)} MB: ${r.added.map((f) => f.path).join(', ')}` });
      const from = (l: { by: string[] }) => l.by.length ? ` It is used by ${l.by.slice(0, 3).join(', ')}.` : '';
      for (const m of r.missing) send({ type: 'line', text: `Warning: ${m.path} was not found.${from(m)}` });
      for (const m of r.changed) send({ type: 'line', text: `Warning: your copy of ${m.path} differs from the game's. Other players see the game's.` });
      for (const m of r.other) send({ type: 'line', text: `Warning: ${m.path} comes from ${m.game}, so other players need that too.${from(m)}` });
      for (const m of r.apart) send({ type: 'line', text: `Warning: ${m.path} cannot be packed in a map. Share it separately.${from(m)}` });
      for (const n of r.notes) send({ type: 'line', text: n });
    } catch (e) { unpacked = (e as Error).message; send({ type: 'line', text: `Warning: ${unpacked}` }); }
    if (stopped) return end(false, '');
  }
  if (!stopped) try { for (const text of await fixQuotes(base + '.bsp', name)) send({ type: 'line', text }); } catch (e) { send({ type: 'line', text: `Warning: quotes in the map's values could not be handled. ${(e as Error).message}` }); }
  if ((wrongStep = await after('pack')) !== null) return end(false, wrongStep);
  if (reused.length) send({ type: 'line', text: `Reused from the last compile: ${reused.join(' and ')}.` });
  const wrong = existsSync(lin) ? 'Compiled, but the map leaks.' : idle ? 'Compiled, but the comp_ entities do nothing without HammerAddons.' : grumbled ? 'Compiled, but HammerAddons reported errors. The log lists them.' : unpacked ? 'Compiled, but the custom files could not be packed. The log says why.' : '';
  await finish();
  // A compile with something wrong runs again, so that it says so again.
  if (!wrong && !fresh) await cache?.keepWhole();
  const also = [closed ? 'Small leaks were closed.' : '', packed ? `${packed === 1 ? '1 custom file is' : `${packed} custom files are`} packed in it.` : '', reused.length ? `The ${reused.join(' and ')} had not changed, so ${reused.length > 1 ? 'they were' : 'it was'} reused.` : ''];
  return end(true, wrong || ['Compiled.', ...also].filter(Boolean).join(' '));
  }
}
