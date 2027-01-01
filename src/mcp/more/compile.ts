// Compiling for AI apps: the same steps as the user's own compile, on a copy of the map.
import type { AiJob, CompileEvent } from '../../api';
import { areaOf, withArea, areasOf, withAreas, pickedOf } from '../../core/area';
import { geoOf } from '../../core/solid';
import type { Doc } from '../../core/doc';
import { BASIC, type CompilePrefs, ownStyle, presetOf, usePreset } from '../../core/expert';
import { limitsOfBsp } from '../../core/limits';
import type { Box, Vec3 } from '../../core/math';
import type { Obj } from '../../core/model';
import { keepTimes, leftText, Progress, timesOf } from '../../core/progress';
import type { Editor, Sheet } from '../../view/editor';
import { type Args, type Claude, round, type Run, wait } from '../host';
import { NO_GAME, Say } from '../say';

type Done = Extract<CompileEvent, { type: 'done' }>;
interface Job { stage: string; lines: string[]; done: Done | null; name: string; /** When it was made. */ at?: number; /** The tab it was compiled from. */ sheet: Sheet; map: string; /** The map as it was, to look numbers up in. */ objects: Obj[]; progress: Progress | null; times: string; key: string; notes: string[]; built?: Record<string, string> }
/** What was compiled for one window. */
class Compiles {
  job: Job | null = null; /** The user's own last compile. */ user: Job | null = null;
  /** A question about playing that the user has not answered. */ asking = '';
  /** The brushes each map had in its last whole compile. Updating only the entities needs the same ones. */
  whole = new WeakMap<Doc, { solids: Obj[]; path: string | null }>();
}
const kept = new WeakMap<Claude, Compiles>(), of = (c: Claude) => kept.get(c) ?? kept.set(c, new Compiles()).get(c)!;
const now = () => performance.now() / 1000, solidsOf = (d: Doc) => [...d.objects.values()].filter((o) => o.kind === 'solid');
const newJob = (ed: Editor, more: Partial<Job> = {}): Job => ({ stage: 'Starting', lines: [], done: null, name: '', sheet: ed.sheet, map: ed.fileName, objects: [...ed.doc.objects.values()], progress: null, times: '', key: '', notes: [], ...more });

/** Follows the AI's compiles and the user's own. */
export function watchCompiles(c: Claude): (() => void)[] {
  const s = of(c), take = (j: Job, e: CompileEvent) => {
    if (e.type === 'line') { j.lines.push(e.text); j.progress?.line(e.text); if (j.lines.length > 60000) j.lines.splice(0, 10000); }
    else if (e.type === 'stage') { j.stage = e.name; j.progress?.stage(e.name, now()); }
    else { j.done = e; if (e.ok && j.progress) keepTimes(j.times, j.progress.finish(now()), localStorage); }
  };
  return [window.api.onMcpCompile((e) => {
    const j = s.job; if (!j) return; take(j, e); if (e.type !== 'done') return;
    // The leak belongs to the map it was compiled from, which may not be the one in front any more.
    if (j.sheet === c.ed.sheet) c.ed.setLeak(e.leak); else j.sheet.leak = e.leak?.length ? e.leak as Vec3[] : null;
  }), window.api.onCompile((e) => { if (!s.user || s.user.done) s.user = newJob(c.ed); take(s.user, e); })];
}

const FROM: Record<string, AiJob['light']> = { off: 'off', fast: 'fast', full: 'full', ultra: 'best' }, WORD: Record<string, string> = { best: 'ultra' };
/** A setup from the compile window as a job, with what an AI may not run left out and named. */
function setup(p: CompilePrefs, pro: boolean): { job: AiJob; left: string[] } {
  const left = pro ? [...(p.own ?? []).filter((x) => x.on).map((x) => `the user's step "${x.name}"`), ...Object.entries(p.tools ?? {}).filter(([k, v]) => v && k !== 'game').map(([k]) => `another program for ${k}`), ...Object.entries(p.more ?? {}).filter(([k, v]) => v && k !== 'game').map(([k]) => `typed options for ${k}`)] : [];
  return { left, job: { vis: p.vis as 'fast', light: (p.light === 'best' && pro && (p.mrad === false || p.tools?.vrad) ? 'full' : p.light) as 'fast', look: p.look, style: ownStyle(p.style), hdr: p.hdr, onlyEnts: p.onlyEnts, run: false, pack: p.pack, ...(pro ? { addons: p.addons !== false, mvis: p.mvis !== false, mbsp: p.mbsp !== false, mseal: p.mseal !== false, mopt: p.mopt !== false, mrad: p.mrad !== false } : {}) } };
}
const isPro = (p: CompilePrefs) => p.advanced ?? [p.addons, p.mvis, p.mseal, p.mopt, p.mrad].includes(false);
function presets(ed: Editor) {
  const p = ed.prefs.compile, saved = ed.prefs.presets, show = (name: string, q: CompilePrefs, pro: boolean) => { const { job: j, left } = setup(q, pro); return { name, visibility: j.vis, lighting: WORD[j.light] ?? j.light, hdr: j.hdr, ...(j.onlyEnts ? { only_entities: true } : {}), ...(j.addons === false ? { hammer_addons: false } : {}), ...(j.mseal === false ? { seal: false } : {}), ...(j.mopt === false ? { optimize: false } : {}), ...(j.pack === undefined ? {} : { pack: j.pack }), ...(left.length ? { left_out: left } : {}) }; };
  return [show('current', p, isPro(p)), ...BASIC.map((b) => show(b.name, usePreset(p, b.name, saved), isPro(p))), ...saved.map((b) => show(b.name, usePreset(p, b.name, saved), true))];
}

/** The box around some objects, rounded out to the grid as Fit selection does. */
const fit = (c: Claude, ref: unknown): Box => { const b = c.ed.bounds(c.resolve(ref, 'area_around').map((o) => o.uid)), g = c.ed.prefs.grid; return { min: b.min.map((x) => Math.floor(x / g) * g) as Vec3, max: b.max.map((x) => Math.max(Math.ceil(x / g) * g, x + 1)) as Vec3 }; };
function boxOf(c: Claude, a: Args): Box | null {
  if (a.area !== undefined && a.area_around !== undefined) throw new Say('Give area or area_around, not both.');
  if (a.area_around !== undefined) return fit(c, a.area_around);
  if (a.area === undefined) return null;
  if (typeof a.area === 'string') { const b = areaOf(c.d.meta); if (a.area !== 'chosen') { const { list } = areasOf(c.d.meta), hit = list.find((x) => x.name.toLowerCase() === a.area.trim().toLowerCase()); if (!hit) throw new Say(`There is no area named "${a.area}". ${list.length ? `There are: ${list.map((x) => x.name).join(', ')}.` : 'None is saved.'} Give {min, max}, a name, or "chosen".`); return hit.box; } if (!b) throw new Say('The user has not chosen an area in this map. Give area as {min, max}.'); return b; }
  const b = a.area as Box, ok = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite); if (!ok(b?.min) || !ok(b?.max)) throw new Say('area: give {min, max} as points, a saved name, or "chosen".'); if (b.min.some((x, i) => x >= b.max[i])) throw new Say('area: min must be below max on every axis.');
  return b;
}
/** The areas to compile together, the first one leading. */
function boxesOf(c: Claude, a: Args): Box[] {
  const all = a.area === undefined ? [a] : (Array.isArray(a.area) ? a.area : [a.area]).map((area: unknown) => ({ ...a, area })); if (!all.length) throw new Say('area: the list is empty.');
  return all.flatMap((x: Args) => { const b = boxOf(c, x); if (!b) return []; if (x.area !== 'chosen') return [b]; const { list } = areasOf(c.d.meta); return pickedOf(c.d.meta).map((i) => list[i].box); });
}
const eyeOf = (ed: Editor) => { const v = ed.views[0]; return { at: [v.eye[0], v.eye[1], v.eye[2] - 64], yaw: v.yaw }; };

/** Turns the arguments into a job. Nothing of the user's own settings is changed. */
function plan(c: Claude, a: Args): { job: AiJob; notes: string[] } {
  const ed = c.ed, p = ed.prefs.compile, notes: string[] = []; let job: AiJob;
  if (a.preset !== undefined) {
    if (a.quality) throw new Say('Give preset or quality, not both.');
    const saved = ed.prefs.presets, all = [...saved, ...BASIC], want = String(a.preset).trim().toLowerCase(), hit = all.find((x) => x.name.toLowerCase() === want);
    if (!hit && want !== 'current') throw new Say(`There is no preset named "${a.preset}". There are: current, ${all.map((x) => x.name).join(', ')}.`);
    const r = setup(hit ? usePreset(p, hit.name, saved) : p, hit && saved.includes(hit as never) ? true : isPro(p)); job = r.job;
    if (r.left.length) notes.push(`Left out, because an AI cannot run it: ${r.left.join(', ')}.`);
  } else { const q = a.quality ?? 'check'; job = { vis: q === 'check' ? 'off' : q, light: q === 'check' ? 'off' : q, style: ownStyle(p.style), hdr: p.hdr, onlyEnts: false, run: false }; }
  if (a.visibility) job.vis = a.visibility; if (a.lighting) job.light = FROM[a.lighting]; if (a.lighting_look) { if (!/^(full|best)$/.test(job.light)) throw new Say('lighting_look goes with full or ultra lighting.'); job.look = a.lighting_look; }
  for (const [k, to] of [['hdr', 'hdr'], ['only_entities', 'onlyEnts'], ['pack', 'pack'], ['seal', 'mseal'], ['optimize', 'mopt'], ['hammer_addons', 'addons'], ['from_scratch', 'scratch']] as const) if (a[k] !== undefined) job[to] = a[k];
  if (a.valve_tools) Object.assign(job, { mbsp: !a.valve_tools.includes('geometry'), mvis: !a.valve_tools.includes('visibility'), mrad: !a.valve_tools.includes('lighting') });
  if (job.light === 'best' && job.mrad === false) throw new Say("Ultra lighting needs Mallet's own lighting tool. Use lighting full, or leave lighting out of valve_tools.");
  const boxes = boxesOf(c, a), s = a.start_at;
  if (typeof s === 'string' && s !== 'user_camera') throw new Say('start_at must be {at, yaw}, or "user_camera".');
  const here = s === undefined ? undefined : typeof s === 'string' ? eyeOf(ed) : { at: s.at as number[], yaw: s.yaw ?? 0 };
  if (here) job.here = here;
  if (boxes.length) {
    if (job.onlyEnts) { if (a.only_entities) throw new Say('only_entities does not work with an area.'); job.onlyEnts = false; }
    if (!c.d.entities().length && !solidsOf(c.d).length || ![...c.d.objects.values()].some((o) => { const b = o.kind === 'solid' ? geoOf(o).box : ed.bounds([o.uid]); return boxes.some((box) => b.min.every((x, i) => x < box.max[i] && b.max[i] > box.min[i])); })) throw new Say(boxes.length > 1 ? 'There is nothing in those areas.' : 'There is nothing in that area.');
    const [box, ...more] = boxes; job.part = { min: box.min, max: box.max, ...(more.length ? { more } : {}), eye: here ?? eyeOf(ed) };
  }
  if (job.onlyEnts) {
    const was = of(c).whole.get(c.d), l = solidsOf(c.d);
    if (!was || was.path !== ed.path) throw new Say('Only the entities can be updated after you compiled the whole map once in this session. Do that first.');
    if (was.solids.length !== l.length || was.solids.some((x, i) => x !== l[i])) throw new Say('Brushes changed since your last whole compile, so updating only the entities would not show them. Compile the whole map.');
    notes.push('Only entities were updated. Lights, static props, overlays and cubemaps are as in the last whole compile.');
  }
  return { job, notes };
}

function begin(c: Claude, a: Args, key: string) {
  const ed = c.ed, s = of(c); if (s.job && !s.job.done) throw new Say('A compile is already running. Use action status to wait for it, or stop.');
  if (s.user && !s.user.done) throw new Say('The user is compiling right now. Follow it with action users_last and try again when it is done.');
  const { job, notes } = plan(c, a), times = `${ed.path ?? 'untitled'}|ai${job.part ? '|part' : ''}`; job.run = !!a.play;
  const j = s.job = newJob(ed, { key, notes, times, progress: new Progress(job, timesOf(times, localStorage)) }), doc = c.d, solids = solidsOf(doc), path = ed.path; ed.setLeak(undefined);
  void window.api.mcpCompile(path, doc.text(), job).then(({ name, head }) => { const b = head && limitsOfBsp(head); j.built = b ? row(b) : {}; j.name = name; j.at = Date.now(); if (j.done?.ok && !job.part && !job.here) s.whole.set(doc, { solids, path }); }, (e) => { j.done ??= { type: 'done', ok: false, message: String((e as Error).message).replace(/^Error invoking.*?Error: /, '') }; });
}

const POINT = '\\((-?[\\d.]+)[ ,]+(-?[\\d.]+)[ ,]+(-?[\\d.]+)\\)';
/** A message with the objects and the place it names, as numbers in the map it was compiled from. */
function told(c: Claude, j: Job, text: string) {
  const objects: object[] = [];
  for (const m of text.matchAll(/\b(brush|entity|side)\s+#?(\d+)/gi)) {
    const n = Number(m[2]), kind = m[1].toLowerCase(), o = j.objects.find((x) => (kind === 'side' ? x.kind === 'solid' && x.sides.some((q) => q.id === n) : x.id === n && (x.kind === 'solid') === (kind === 'brush')));
    if (!o || objects.length > 5) continue; const live = j.sheet.doc === c.d && c.d.objects.has(o.uid);
    objects.push({ id: o.id, ...(live ? { what: c.label(c.d.objects.get(o.uid)!) } : { gone: true }), ...(kind === 'side' ? { side: n } : {}) });
  }
  const p = new RegExp(POINT).exec(text)?.slice(1).map(Number);
  return { text: text.slice(0, 400), ...(objects.length ? { objects } : {}), ...(p?.every(Number.isFinite) ? { at: p } : {}) };
}
/** What was sealed and what is still open, out of the lines the geometry step writes. */
function sealing(lines: string[]) {
  const closed: object[] = [], open: object[] = [], outside: object[] = []; let more = 0;
  for (const l of lines) {
    if (!l.startsWith('mseal:')) continue; const at = new RegExp(POINT).exec(l)?.slice(1).map(Number); let m;
    if ((m = /closed a gap at .* with a (\w+) brush, (.*) units/.exec(l))) closed.push({ at, size: m[2].split(' by ').map(Number), with: m[1] });
    else if ((m = /closed them with (\d+) more/.exec(l))) more = Number(m[1]);
    else if (at) open.push({ at, ...((m = /beside the instance (.*), which/.exec(l)) ? { beside_unreadable_instance: m[1] } : {}) });
    else if ((m = /entity (\d+) \((.*?)\) is (.*)$/.exec(l))) outside.push({ id: Number(m[1]), class: m[2], problem: m[3] });
  }
  return { ...(closed.length ? { closed_gaps: closed, ...(more ? { more_closed_gaps: more } : {}), about_gaps: 'These gaps were closed only in the compiled copy. The map itself still has them.' } : {}), ...(open.length ? { open_gaps: open } : {}), ...(outside.length ? { entities_outside: outside } : {}) };
}
function page(lines: string[], log: Args) {
  const o = typeof log === 'object' ? log : {}, most = o.lines ?? 150, find = o.find?.toLowerCase(), all = lines.map((text, i) => ({ i: i + 1, text })).filter((l) => !find || l.text.toLowerCase().includes(find));
  const from = o.from !== undefined ? all.findIndex((l) => l.i >= o.from) : find ? 0 : Math.max(0, all.length - most), some = from < 0 ? [] : all.slice(from, from + most), out: string[] = []; let size = 0;
  for (const l of some) { const t = `${l.i}: ${l.text.slice(0, 500)}`; if ((size += t.length) > 24000) break; out.push(t); }
  const left = from < 0 ? 0 : all.length - from - out.length;
  return { total_lines: lines.length, ...(find ? { matching: all.length } : {}), lines: out, ...(left > 0 ? { more: `Use log {"from": ${some[out.length]?.i ?? all[from + out.length]?.i}${find ? `, "find": ${JSON.stringify(o.find)}` : ''}} for the next ${left}.` } : {}) };
}
const row = (l: { name: string; used: number; max: number }[]) => Object.fromEntries(l.map((x) => [x.name, `${x.used} of ${x.max}`]));

async function report(c: Claude, j: Job, a: Args, mine: boolean) {
  if (!j.done) { const p = j.progress?.at(now()); return { running: true, stage: j.stage, ...(p ? { progress: `${Math.round(p.part * 100)}%`, ...(p.left !== null ? { time_left: leftText(p.left) } : {}) } : {}), ...(a.log ? { log: page(j.lines, a.log) } : { last_lines: j.lines.slice(-5) }), next: mine ? 'Call compile with action status to keep waiting.' : 'The user is still compiling. Ask again later.' }; }
  const lines = j.lines.filter((l) => !/^mseal:/.test(l)), bad = [...new Set(lines.filter((l) => /error|leaked|\*\*\*\*|failed|can't|cannot|couldn't|could not|not found|missing/i.test(l) && !/^>|^\[W\]|^(mopt|Warning):/.test(l) && !/0 errors/i.test(l)))], warn = [...new Set(lines.filter((l) => /^\[W\]|warning/i.test(l) && !bad.includes(l)))];
  const steps = lines.filter((l) => /^(mopt:|mrad:|mbsp cannot|Packed |Reused )/.test(l)).slice(0, 8), leak = j.done.leak, file = mine ? j.name : j.map.replace(/\.vm[fx]$/i, '');
  if (j.done.ok && !j.built) { const b = await window.api.read(`maps/${file}.bsp`).then((x) => x && limitsOfBsp(x), () => null); j.built = b ? row(b) : {}; }
  return {
    ...(mine ? {} : { map: j.map }), ok: j.done.ok, message: j.done.message, leaks: !!leak?.length,
    ...(leak?.length ? { leak: { path: [...leak.slice(0, a.full_leak ? 400 : 12), ...(!a.full_leak && leak.length > 12 ? [leak[leak.length - 1]] : [])].map((p) => round(p as Vec3)), points: leak.length, help: 'The line runs from an entity inside the map to the outside, through the gap. It is drawn in red in the user\'s views.' } } : {}),
    ...sealing(j.lines), errors: bad.slice(0, 60).map((l) => told(c, j, l)), ...(bad.length > 60 ? { more_errors: bad.length - 60 } : {}), warnings: warn.slice(0, 40).map((l) => told(c, j, l)), ...(warn.length > 40 ? { more_warnings: warn.length - 40 } : {}),
    ...(steps.length ? { steps: steps.map((x) => x.slice(0, 400)) } : {}), ...(j.notes.length ? { notes: j.notes } : {}), ...(j.built && Object.keys(j.built).length ? { compiled_limits: j.built } : {}),
    ...(j.done.ok && file ? { play_with: `In the game's console: map ${file}` } : {}), ...(a.log || !j.done.ok ? { log: page(j.lines, a.log ?? { lines: 25 }) } : {}) };
}

export const compileRun: Record<string, Run> = {
  async compile(c, a) {
    const ed = c.ed, s = of(c), act = a.action ?? 'start', till = performance.now() + 45000;
    if (act === 'stop') { if (!s.job || s.job.done) throw new Say('Nothing you started is compiling.'); await window.api.mcpStopCompile(); }
    else if (act === 'status') { if (!s.job) throw new Say('You have not compiled anything yet. Use action start.'); }
    else if (act === 'users_last') { if (!s.user) throw new Say('The user has not compiled anything since Mallet was opened.'); return report(c, s.user, a, false); }
    else if (act === 'setups') { const now = presetOf(ed.prefs.compile, ed.prefs.presets); return { presets: presets(ed), current_is: now ? now.name + (now.changed ? ', changed' : '') : 'not saved', users_window: { plays_when_done: ed.prefs.compile.run, chosen_area: areaOf(c.d.meta), areas: areasOf(c.d.meta).list } }; }
    else if (act === 'hide_leak') { if (!ed.leak) throw new Say('No leak line is shown in this map.'); ed.setLeak(undefined); return { done: 'The red leak line is gone.' }; }
    else if (act === 'set_area') {
      if (ed.busy) throw new Say('The user is dragging something in the map right now. Try again in a moment.');
      if (Array.isArray(a.area)) throw new Say('set_area takes one area. Give several to action start instead.');
      const b = boxOf(c, a), was = areaOf(c.d.meta); if (!b && !was) throw new Say('Give area or area_around. No area is chosen now, so there is none to remove.');
      if (a.area_name !== undefined && (!b || !a.area_name.trim())) throw new Say('area_name goes with area or area_around.');
      const had = areasOf(c.d.meta), who = a.area_name?.trim(), at = had.list.findIndex((x) => who && x.name.toLowerCase() === who.toLowerCase()), list = who ? at < 0 ? [...had.list, { name: who, box: b! }] : had.list.map((x, i) => (i === at ? { ...x, box: b! } : x)) : had.list, next = who ? withAreas(c.d.meta, list, at < 0 ? list.length - 1 : at) : withArea(c.d.meta, b); if (b && !areaOf(next)) throw new Say('A box from -1024 to 1024 on every axis counts as no area in map files. Make it a little larger or smaller.');
      c.edit(b ? 'Choose area' : 'Remove area', (t) => { t.meta = next; }); return b ? { done: 'The area is chosen.', area: b } : { done: 'The area was removed.' };
    } else {
      if (!ed.game) throw new Say(NO_GAME);
      if (!c.d.objects.size) throw new Say('The map is empty, so there is nothing to compile.');
      const key = 'compile ' + JSON.stringify(a);
      if (s.asking !== key && s.job && !s.job.done) throw new Say('A compile is already running. Use action status to wait for it, or stop.');
      if (a.play) {
        if (!ed.game.exe) throw new Say(`The program of ${ed.game.name} was not found, so the map cannot be played from here.`);
        if (s.asking !== key) plan(c, a); // So the user is not asked about something that cannot work.
        s.asking = key; let r: unknown;
        try { r = await c.permit(key, { title: `Let ${c.who} start ${ed.game.name}?`, text: [`It compiles a copy of ${ed.fileName} and then starts ${ed.game.name} with it.`, 'If the game is open already, close it first.'], yes: 'Compile and play' }, () => { begin(c, a, key); return true; }); } catch (e) { s.asking = ''; throw e; }
        if (r !== true) return r; s.asking = '';
      } else begin(c, a, key);
    }
    const j = s.job!; while (performance.now() < till && !(j.done && (j.name || !j.done.ok))) await wait(100);
    return report(c, j, a, true);
  },
};
/** The last map an AI compiled from this one, if it is there to play. */
export const lastBuild = (c: Claude) => { const j = of(c).job; return j?.done?.ok && j.name && j.sheet === c.ed.sheet ? { name: j.name, time: j.at ?? 0 } : null; };
/** For map_info. */
export function compileFacts(c: Claude) {
  const s = of(c), u = s.user, area = areaOf(c.d.meta);
  return { ...(area ? { chosen_compile_area: area } : {}), ...(c.ed.leak ? { leak_line_shown: true } : {}), ...(u ? { users_last_compile: { map: u.map, ...(u.done ? { ok: u.done.ok, message: u.done.message } : { running: true }) } } : {}) };
}
