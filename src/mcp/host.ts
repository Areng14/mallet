import type { AiApp, McpState } from '../api';
import { isPoint, newEntity, originOf, type Tx } from '../core/doc';
import { type EntClass, isBrushClass } from '../core/fgd';
import { gatesOf } from '../core/gates';
import { allLinks, freeName, renameTarget, targetsOf } from '../core/io';
import { type Box, boxCenter, boxSize, len, mul, sub, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, keyOf, newEditor, type Obj, type Output, type Side, type Solid, WORLD, withKey } from '../core/model';
import { buildShape } from '../core/shapes';
import { geoOf, hollow } from '../core/solid';
import { type MapData } from '../core/vmf';
import { inputsOf, outputsOf } from '../ui/links';
import type { Editor } from '../view/editor';
import { defaultKeys } from '../view/tools';
import type { ViewKind } from '../view/viewport';
import { atStart, guess, namesIn, type Pair, parseLogic, planLogic } from './logic';
import { aim, loaded, newView, shoot, standBack } from './shot';
import { searchAssets } from './more/assets';
import { copied, faced, family, fixed, flagged, follows, guard, inside, marks, scriptsWith, unclaimed } from './more/entities';
import { RUN } from './more/run';
import { watchCompiles } from './more/compile';
import { hiddenFacts, lookOf, stand } from './more/view';
import { create, hits, isBox, passes, shared, transform } from './more/shapes';
import { find, inArea, inspect, mapInfo, testLogic, trace } from './more/look';
import { filling, innerSpot, insideNamed, warm } from './more/inside';
import { beforeSave, saveAs } from './more/files';
import type { Viewport } from '../view/viewport';
import { type Content, NO_GAME, Pack, Say } from './say';
import { TOOLS, wrong } from './tools';

export type Args = any;
/** What the user is asked. `title` is a short question that starts with "Let", `text` what will happen. */
export interface Question { title: string; text: string[]; yes: string; danger?: boolean }
/** One tool kept outside this file. It gets the class below to find, name and change things with. */
export type Run = (c: Claude, a: Args) => unknown;

/** Whether Claude is let in, and what it is doing. The interface reads this. */
export class Claude {
  on = false; connected: string[] = []; command = ''; apps: McpState['apps'] | null = null; who = 'AI app'; busy = 0;
  /** Setting up an app: the one running now, and how the last one went. */
  hooking: AiApp | null = null; last: { app: AiApp; error: string | null } | null = null;
  /** The connection window is open. */
  open = false;
  /** Claude asked to save and the user has not answered. */
  ask: { who: string; reason: string; answer(yes: boolean): void } | null = null;
  /** Something else an AI wants to do that needs the user's yes first. */
  question: (Question & { who: string; answer(yes: boolean): void }) | null = null;
  wish: { key: string; who: string; end: Promise<unknown>; /** When it was over, answered and done. */ over: number } | null = null;
  private asked: Promise<string> | null = null; /** The map the user let an AI save, while that is not told yet. */ private kept: { doc: object; file: string | null } | null = null; private line: Promise<unknown> = Promise.resolve();
  /** Undo steps Claude made, so it does not take back the user's work by mistake. */
  readonly own = new WeakSet<object>();
  /** The running tool changes the map, so a loose reference must not reach more than was meant. */
  private changing = false; private saver = 'AI app';
  constructor(readonly ed: Editor) {}
  get up() { return this.open || !!this.ask || !!this.question; }

  start() {
    const api = window.api, off = [
      api.onMcpState((s) => { Object.assign(this, { on: s.on, connected: s.connected, command: s.command, apps: s.apps }); this.ed.notify(); }),
      api.onMcpCall((c) => { const run = () => this.answer(c.n, c.who, c.tool, c.args); if (c.tool === 'compile' || (c.tool === 'save' && (c.args as Args)?.original)) void run(); else this.line = this.line.then(run); }),
      ...watchCompiles(this)];
    return () => off.forEach((f) => f());
  }
  /** Turned on once, it is on again at the next start, until the user turns it off. */
  async set(on: boolean) {
    try { const s = await window.api.mcpSet(on); Object.assign(this, { on: s.on, connected: s.connected, command: s.command, apps: s.apps }); this.ed.settings.claude = on; this.ed.saveSettings(); } catch (e) { this.ed.say('AI apps could not be let in: ' + (e as Error).message, true); }
    if (!on) this.ask?.answer(false); if (!on) this.question?.answer(false);
    this.ed.notify();
  }
  /** Adds Mallet to one of the apps and lets it in, so one click is the whole setup. */
  async hook(app: AiApp) {
    if (this.hooking) return; this.hooking = app; this.last = null; this.ed.notify();
    const bad = await window.api.mcpHook(app).catch((e: Error) => e.message);
    this.hooking = null; this.last = { app, error: bad };
    if (!bad && !this.on) await this.set(true); this.ed.notify();
  }
  private async answer(n: number, who: string, tool: string, args: Args) {
    let content: Content[], isError = false;
    this.busy++; if (tool === 'save' && args?.original) this.saver = who; else if (tool !== 'compile' || this.busy === 1) this.who = who; this.ed.notify();
    try { content = pack(await this.call(tool, args, who)); } catch (e) { isError = true; content = [{ type: 'text', text: (e as Error).message || String(e) }]; if (!(e instanceof Say)) console.error(e); }
    this.busy--; this.ed.notify();
    await window.api.mcpReply(n, { content, isError });
  }
  /** The map each app last looked at. Numbers and names from one tab must not be used on another. */
  private seen = new Map<string, WeakRef<object>>();
  private sameMap(tool: string, args: Args, who: string) {
    if ((tool === 'compile' && /^(status|stop|users_last)$/.test(args.action ?? '')) || (tool === 'save' && args.original && this.asked)) return;
    const was = this.seen.get(who);
    if (!/^(map_info|new_map)$/.test(tool) && !(tool === 'open_map' && args.instance === undefined && !args.back) && was && was.deref() !== this.d) throw new Say(`The user has switched to another map: ${this.ed.path ?? 'a new one, not saved yet'}. Nothing was done. Call map_info to look at this one before going on, and do not reuse numbers from the other map. If your work belongs in the other map, go back to it with open_map.`);
    this.seen.set(who, new WeakRef(this.d));
  }
  /** Called by a tool that itself brought another map to the front, so the app may go on there. */
  here() { this.seen.set(this.who, new WeakRef(this.d)); }
  /** Runs one tool. Everything it can throw is worded for Claude to act on. */
  async call(tool: string, args: Args, who: string): Promise<unknown> {
    const t = TOOLS.find((x) => x.name === tool), f = (this as unknown as Record<string, (a: Args) => unknown>)['do_' + tool] ?? (RUN[tool] && ((x: Args) => RUN[tool](this, x)));
    if (!t || !f) throw new Say(`There is no tool named ${tool}.`);
    const bad = wrong(args, t.input); if (bad) throw new Say(bad);
    if (this.ed.loading) throw new Say(`Mallet is busy (${this.ed.loading.toLowerCase()}). Try again in a moment.`);
    if (!t.reads && !/^(save|compile|problems)$/.test(tool) || (tool === 'problems' && (args.fix || args.fix_all || args.fix_kind))) { for (let i = 0; this.ed.busy && i < 30; i++) await wait(100); if (this.ed.busy) throw new Say('The user is dragging something in the map right now. Try again in a moment.'); }
    await warm(this.ed);
    this.sameMap(tool, args, who);
    this.changing = !t.reads;
    // A compile can start while another app's call still runs, and must ask under its own name.
    const now = this.who; if (tool === 'compile') this.who = who; try { return f.call(this, args); } finally { this.who = now; }
  }

  // ---- finding things
  get d() { return this.ed.doc; }
  resolve(r: unknown, what = 'target', d = this.d): Obj[] {
    const out = new Map<number, Obj>();
    for (const x of [r].flat() as (string | number)[]) {
      if (x && typeof x === 'object') { for (const h of inArea(this, x, d)) out.set(h.uid, h); continue; }
      const s = String(x).trim(), num = /^#?(\d+)$/.exec(s);
      if (/^selected$/i.test(s)) { if (!d.selection.size) throw new Say('The user has nothing selected.'); for (const u of d.selection) out.set(u, d.objects.get(u)!); continue; }
      const kin = family(this, s, d); if (kin) { for (const o of kin) out.set(o.uid, o); continue; }
      let hit: Obj[] = [];
      if (s && (typeof x === 'string' && !s.startsWith('#'))) { const m = glob(s); const es = d.entities(); hit = es.filter((e) => m(keyOf(e, 'targetname') ?? '')); if (!hit.length) {
          hit = es.filter((e) => m(classOf(e)));
          if (this.changing && hit.length > 1 && !s.includes('*')) throw new Say(`"${s}" is a class, and ${hit.length} entities have it: ${hit.slice(0, 8).map((e) => this.label(e)).join(', ')}${hit.length > 8 ? ' and more' : ''}. Give numbers or names, or write "${s}*" to mean all of them.`);
        } }
      if (!hit.length && num) {
        hit = [...d.objects.values()].filter((o) => o.id === Number(num[1]));
        if (hit.length > 1) throw new Say(`${hit.length} objects share the number ${num[1]}. Use a name instead, or fix it first with problems.`);
      }
      if (!hit.length && /^#?[^/]+\/./.test(s) && d.entities().some((e) => /^func_instance$/i.test(classOf(e)) && [String(e.id), (keyOf(e, 'targetname') ?? '').toLowerCase()].includes(s.replace(/^#/, '').split('/')[0].toLowerCase()))) throw new Say(`${s} is inside an instance, which is a file of its own, so it cannot be used as ${what} here. To change it, go into the instance with open_map.`);
      const deep = !hit.length && !num && s && d === this.d ? insideNamed(this.ed, s) : null; if (deep) throw new Say(`${s} is inside the instance ${this.label(deep.top)}, which is a file of its own, so it cannot be used as ${what} here. To change it, go into the instance with open_map.${deep.name ? ` To fire at it, connect to ${keyOf(deep.top, 'targetname')} with an input such as instance:${deep.name};Trigger.` : ''}`);
      if (!hit.length) throw new Say(/^world$/i.test(s) ? `"world" does not work as ${what} here. Only edit and inspect take it.` : `Nothing in this map is ${num ? `numbered ${num[1]}` : `named "${s}", and no entity has that class`}.${num ? ' Numbers come from find.' : near(s, d.entities().flatMap((e) => [keyOf(e, 'targetname') ?? '', classOf(e)]))}`);
      for (const h of hit) out.set(h.uid, h);
    }
    return [...out.values()];
  }
  entities(r: unknown, what?: string): Entity[] {
    const l = new Map<number, Entity>();
    for (const o of this.resolve(r, what)) { const e = o.kind === 'solid' ? this.d.objects.get(o.parent) : o; if (e?.kind !== 'entity') throw new Say(`Brush ${o.id} is part of the world, not an entity, so it has no connections. Give an entity.`); l.set(e.uid, e); }
    return [...l.values()];
  }
  /** Turns a point or an object into bounds. */
  spot(p: unknown): { box: Box; at: Vec3; uids: Set<number>; label: string } {
    if (Array.isArray(p) && p.every((x) => typeof x === 'number')) { if (p.length !== 3) throw new Say('A point needs exactly three numbers, [x, y, z].'); const at = p as Vec3; return { box: { min: at, max: at }, at, uids: new Set(), label: `[${at.join(', ')}]` }; }
    const deep = innerSpot(this, p); if (deep) return deep;
    const l = this.resolve(p), box = this.ed.bounds(l.map((o) => o.uid));
    return { box, at: l.length === 1 && l[0].kind === 'entity' && isPoint(this.d, l[0]) ? originOf(l[0]) : boxCenter(box), uids: this.d.leaves(l.map((o) => o.uid)), label: l.length === 1 ? this.label(l[0]) : `${l.length} objects` };
  }
  label(o: Obj): string { if (o.kind === 'solid') { const p = this.d.objects.get(o.parent); return p?.kind === 'entity' ? `brush #${o.id} of ${this.label(p)}` : `brush #${o.id}`; } const n = keyOf(o, 'targetname'); return `${n ? n + ' ' : ''}(${classOf(o)} #${o.id})`; }
  brief(o: Obj) {
    const b = this.ed.bounds([o.uid]), box = { min: round(b.min), max: round(b.max) };
    if (o.kind === 'solid') { const p = this.d.objects.get(o.parent); return { id: o.id, brush: true, ...box, materials: [...new Set(o.sides.map((s) => s.material.toLowerCase()))], ...(isBox(o) ? {} : { shape: 'not a box' }), ...(p ? { part_of: this.label(p) } : {}), ...marks(this, o) }; }
    const n = keyOf(o, 'targetname'), f = keyOf(o, 'file') ?? keyOf(o, 'model');
    return { id: o.id, class: classOf(o), ...(n ? { name: n } : {}), ...(isPoint(this.d, o) ? { at: round(originOf(o)) } : box), ...(f && !f.startsWith('*') ? { file: f } : {}), ...(o.outputs.length ? { outputs: o.outputs.length } : {}), ...marks(this, o) };
  }
  /**
   * Asks the user in Mallet and does it only after their yes. `key` says what is asked, so calling the tool again with the
   * same arguments waits on, and gets the result. `act` runs right after the yes. It is refused if another map came to the front.
   */
  async permit(key: string, q: Question, act: () => unknown): Promise<unknown> {
    const w = this.wish, mine = w?.key === key && w.who === this.who, ago = w?.over ? Date.now() - w.over : 0;
    // An answer nobody came back for must not stand in the way of the next question, nor count for a much later one.
    if (ago && ago > (mine ? 600000 : w!.who === this.who ? 0 : 60000)) this.wish = null;
    if (!this.wish && !q.title) throw new Say('That question is over. Call this once more.');
    if (this.wish && !mine || this.ask) throw new Say('Mallet is already asking the user something. Wait for their answer first.');
    if (!this.wish) {
      const doc = this.d, who = this.who;
      const yes = new Promise<boolean>((done) => { this.question = { ...q, who, answer: (y) => { this.question = null; void window.api.mcpFlash(false); this.ed.notify(); done(y); } }; });
      void window.api.mcpFlash(true); this.ed.notify();
      const end = yes.then((y) => { if (!y) throw new Say('The user said no. Do not ask again unless they bring it up.'); if (this.d !== doc) throw new Say('The user opened another map in the meantime, so nothing was done.'); return act(); });
      const wish = this.wish = { key, who, end, over: 0 }; end.catch(() => {}).then(() => { wish.over = Date.now() - 1; });
    }
    const WAIT = {}, r = await Promise.race([this.wish.end, wait(40000).then(() => WAIT)]).catch((e) => { this.wish = null; throw e; });
    if (r === WAIT) return { waiting: true, next: 'The user has not answered yet, or it is still being done. Call this again with the same arguments to keep waiting.' };
    this.wish = null; return r;
  }
  /** Runs one of the window's own commands, which work on the selection and make their own undo steps, as if the AI had. True if the map changed. */
  adopt(name: string, uids: Iterable<number> | null, f: () => void): boolean {
    const d = this.d, was = d.lastStep, sel = d.selection; if (uids) d.selection = new Set(uids);
    try { f(); } catch (e) { if (d.lastStep === was) d.selection = sel; throw e; }
    const l = d.undoSteps, made = l.slice(was ? l.lastIndexOf(was) + 1 : 0);
    if (!made.length) { d.selection = sel; return false; }
    made[0].sel[0] = sel; for (const s of made) { s.name = `${name} (${this.who})`; this.own.add(s); }
    this.ed.notify(); return true;
  }
  /** The one place a map is changed from. Marks the step as Claude's. */
  edit(name: string, f: (t: Tx) => void) {
    const d = this.d, was = d.lastStep;
    d.edit(`${name} (${this.who})`, f);
    if (d.lastStep && d.lastStep !== was) { this.own.add(d.lastStep); return true; }
    return false;
  }

  // ---- looking
  do_map_info() { return mapInfo(this); }
  do_find(a: Args) { return find(this, a); }
  out(e: Entity, o: Output) { const d = this.d; return { number: e.outputs.indexOf(o) + 1, output: o.name, to: o.target, input: o.input, ...(o.param ? { parameter: o.param } : {}), ...(Number(o.delay) ? { delay: Number(o.delay) } : {}), ...(Number(o.times) === 1 ? { once: true } : Number(o.times) > 1 ? { times: Number(o.times) } : {}), reaches: targetsOf(d, e, o).slice(0, 6).map((x) => this.label(x)) }; }
  do_inspect(a: Args) { return inspect(this, a); }
  do_trace(a: Args) { return trace(this, a); }
  /** Puts a 3D view where a shot asks for it, and tells what it looks at. */
  stand(v: Viewport, s: Args, where: string): string {
    let how = '';
    if (s.camera !== undefined || s.kept_view !== undefined) { if (s.from || s.at !== undefined || s.target !== undefined || s.yaw !== undefined) throw new Say(`${where}: camera and kept_view say where to look by themselves.`); within(where, () => stand(this, v, s)); }
    else if (s.from) { const at = s.at ?? s.target; if (at !== undefined) { const t = this.spot(at).at; if (len(sub(t, s.from)) < 0.1) throw new Say(`${where}: from and at are the same point.`); aim(v, s.from, t); } else if (s.yaw !== undefined) { v.eye = s.from; v.yaw = s.yaw; v.pitch = s.pitch ?? 0; } else throw new Say(`${where}: say where to look, with at, target or yaw.`); }
    else if (s.target !== undefined || s.at !== undefined) { const t = this.spot(s.target ?? s.at), p = standBack(this.ed, t.box, t.uids, s.side); aim(v, p.eye, p.at); how = `, looking at ${t.label}`; }
    else throw new Say(`${where}: give from with at, or a target to look at.`);
    return how;
  }
  async do_screenshot(a: Args) {
    const ed = this.ed, own = ed.views[0], out: Content[] = [], look = lookOf(this, a), dark = hiddenFacts(this).hidden;
    if (a.bright && a.style && a.style !== 'textured') throw new Say('bright is the same as style textured. Give only one of them.');
    const shots: Args[] = a.shots ?? [{ from: own.eye, yaw: own.yaw, pitch: own.pitch }];
    const plan = shots.map((s, i) => {
      const v = newView((s.view ?? '3d') as ViewKind), where = `Shot ${i + 1}`;
      if (v.flat) {
        if (s.from || s.yaw !== undefined || s.camera !== undefined || s.kept_view !== undefined) throw new Say(`${where}: from, yaw, pitch, camera and kept_view only work in 3D. Give a flat view at or target, and width.`);
        const t = s.target !== undefined ? this.spot(s.target).box : s.at !== undefined ? this.spot(s.at).box : null, box = t ?? ed.bounds([...this.d.objects.keys()]);
        return { v, note: '', then: () => { v.frame(box); if (s.width) v.zoom = v.w / s.width; const [r, u] = v.axes; return `${v.kind} view, ${'xyz'[r]} from ${Math.round(v.center[r] - v.w / 2 / v.zoom)} to ${Math.round(v.center[r] + v.w / 2 / v.zoom)}, ${'xyz'[u]} from ${Math.round(v.center[u] - v.h / 2 / v.zoom)} to ${Math.round(v.center[u] + v.h / 2 / v.zoom)}`; } };
      }
      if (s.width) throw new Say(`${where}: width is for flat views.`);
      const how = this.stand(v, s, where);
      return { v, note: how, then: () => `3D from [${round(v.eye).join(', ')}], yaw ${Math.round(v.yaw)}, pitch ${Math.round(v.pitch)}` };
    });
    await loaded(ed);
    for (const [i, p] of plan.entries()) {
      const over = (ed as unknown as { overC: HTMLCanvasElement }).overC, w = Math.min(a.size ?? 1024, over?.clientWidth || 1024); p.v.w = w; p.v.h = Math.min(over?.clientHeight || 640, w * 0.625);
      const text = p.then(), data = await shoot(ed, p.v, a.game_look ?? !p.v.flat, !!a.bright, a.size ?? 1024, look);
      out.push({ type: 'text', text: `${i + 1}. ${text}${p.note}` }, { type: 'image', data, mimeType: 'image/jpeg' });
    }
    if (dark && !a.include_hidden && (dark.by_user || dark.in_the_file || !a.without && dark.kinds_left_out_of_view?.some((k) => k !== 'tool_textures'))) out.push({ type: 'text', text: `Missing from these pictures, because it is hidden: ${JSON.stringify(dark)}. Use include_hidden to draw it.` });
    return new Pack(out);
  }
  do_entity_help(a: Args) {
    const f = this.ed.lib.fgd; if (!f) throw new Say(NO_GAME);
    const c = this.ed.lib.cls(a.class.trim());
    if (!c || c.kind === 'baseclass') {
      const w = a.class.toLowerCase().split(/[\s_]+/).filter(Boolean), l = [...f.classes.values()].filter((x) => x.kind !== 'baseclass' && w.every((y: string) => (x.name + ' ' + x.help).toLowerCase().includes(y))).sort((x, y) => +y.name.toLowerCase().includes(a.class.toLowerCase()) - +x.name.toLowerCase().includes(a.class.toLowerCase()) || x.name.length - y.name.length);
      if (!l.length) throw new Say(`${this.ed.game?.name} has no class like "${a.class}".${near(a.class, [...f.classes.values()].filter((x) => x.kind !== 'baseclass').map((x) => x.name))}`);
      return { note: 'No class has exactly that name. These match.', classes: l.slice(0, 40).map((x) => `${x.name}: ${x.help.replace(/\s+/g, ' ').slice(0, 140)}`) };
    }
    // What a lot of classes have is only named, or it would bury what is special about this one.
    const real = [...f.classes.values()].filter((x) => x.kind !== 'baseclass'), often = (g: (x: EntClass) => { name: string }[]) => { const n = new Map<string, number>(); for (const x of real) for (const q of new Set(g(x).map((y) => y.name.toLowerCase()))) n.set(q, (n.get(q) ?? 0) + 1); return (q: { name: string }) => !a.full && !/^(solid|target|model|skin|enable|disable|toggle)$/i.test(q.name) && (n.get(q.name.toLowerCase()) ?? 0) > real.length * 0.14; };
    const plainKey = often((x) => x.props), plainIn = often((x) => x.inputs), plainOut = often((x) => x.outputs), usual = { keys: c.props.filter((p) => p.type !== 'flags' && !/^linedivider/i.test(p.name) && plainKey(p)).map((p) => p.name), inputs: c.inputs.filter(plainIn).map((i) => i.name), outputs: c.outputs.filter(plainOut).map((i) => i.name) };
    const cut = (s: string) => s.replace(/\s+/g, ' ').slice(0, 300), flags = c.props.find((p) => p.type === 'flags'), io = (l: typeof c.inputs) => Object.fromEntries(l.map((i) => [i.name + (i.type && i.type !== 'void' ? ` (${i.type})` : ''), cut(i.help)]));
    return { class: c.name, made_of: isBrushClass(c) ? 'brushes' : 'a point', about: cut(c.help), keys: c.props.filter((p) => p.type !== 'flags' && !/^linedivider/i.test(p.name) && !plainKey(p)).map((p) => ({ key: p.name, label: p.label, type: p.type, ...(p.def ? { default: p.def } : {}), ...(p.help ? { help: cut(p.help) } : {}), ...(p.choices?.length ? { choices: Object.fromEntries(p.choices.slice(0, 40).map((x) => [x.value, x.name])) } : {}) })), ...(flags ? { spawnflags: Object.fromEntries((flags.choices ?? []).map((x) => [x.value, x.name + (x.on ? ' (on by default)' : '')])) } : {}), inputs: io(c.inputs.filter((i) => !plainIn(i))), outputs: io(c.outputs.filter((i) => !plainOut(i))), ...(Object.values(usual).some((l) => l.length) ? { also_has: { ...usual, note: 'These work here too, as in many classes. full explains them.' } } : {}) };
  }
  do_search_assets(a: Args) { return searchAssets(this, a); }

  // ---- changing
  cls(name: string) {
    const c = this.ed.lib.cls(name);
    if (!this.ed.lib.fgd) throw new Say(NO_GAME);
    if (!c || c.kind === 'baseclass') throw new Say(`${this.ed.game?.name} has no entity class "${name}".${near(name, [...this.ed.lib.fgd.classes.values()].filter((x) => x.kind !== 'baseclass').map((x) => x.name))}`);
    return c;
  }
  mat(name: string) {
    const m = name.replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.vmt$/i, '');
    if (!this.ed.lib.hasMaterial(m)) throw new Say(`The game has no material "${m}".${near(m.split('/').pop()!, this.ed.lib.materials, (x) => x.split('/').pop()!)} Use search_assets to find one.`);
    return m;
  }
  /** Keyvalues as text, with a note for each that the class does not know. */
  keyvals(cls: string, keys: Record<string, unknown> | undefined, notes: Set<string>): [string, string | undefined][] {
    const c = this.ed.lib.cls(cls), known = new Map((c?.props ?? []).map((p) => [p.name.toLowerCase(), p]));
    return Object.entries(keys ?? {}).map(([k, v]) => {
      if (!/^[^"\s{}]+$/.test(k)) throw new Say(`"${k}" cannot be a key name.`);
      if (/^(id|classname)$/i.test(k)) throw new Say(k.toLowerCase() === 'id' ? 'Numbers (id) cannot be set.' : 'Use class to set the class, not the classname key.');
      if (v === null) return [k, undefined];
      const t = typeof v === 'boolean' ? (v ? '1' : '0') : quotes(String(v)), p = known.get(k.toLowerCase());
      if (/[\r\n\x1b]/.test(t)) throw new Say(`The value of "${k}" cannot contain line breaks.`);
      if (/^(targetname|parentname)$/i.test(k) && t.includes('"')) throw new Say(`The value of "${k}" cannot contain quotes.`);
      if (!p && known.size && !/^(origin|angles|targetname|parentname|spawnflags|model|pitch|hammerid)$/i.test(k)) notes.add(`${cls} has no key "${k}" in the game's files, so it may do nothing.${near(k, [...known.keys()])}`);
      if (p?.choices?.length && p.type !== 'flags' && !p.choices.some((x) => x.value.toLowerCase() === t.toLowerCase()) && /^(choices|boolean)$/.test(p.type) && !/model|\.mdl/i.test(k + t)) notes.add(`"${k}" of ${cls} is normally one of ${p.choices.slice(0, 12).map((x) => `${x.value} (${x.name})`).join(', ')}, not ${t}.`);
      if (/^model$/i.test(k) && /\.mdl$/i.test(t) && !this.ed.lib.hasModel(t)) notes.add(`The game has no model "${t}". Use search_assets to find one.`);
      return [p?.name ?? k, t];
    });
  }
  overlaps(made: Solid[]): string | null {
    const hit = new Set([...hits(this.d, made)].map((u) => this.d.objects.get(u)!.id));
    const l = made.filter((s) => s.parent === WORLD && !passes(s)), inst = new Set(filling(this.ed).filter((x) => x.o.kind === 'solid' && x.o.parent === WORLD && !passes(x.o) && l.some((s) => shared(x.o as Solid, s) > 0)).map((x) => this.label(x.top.raw)));
    const in1 = inst.size ? `The new brushes overlap brushes inside ${[...inst].slice(0, 6).join(', ')}${inst.size > 6 ? ' and more' : ''}.` : '';
    return hit.size ? `The new brushes overlap ${hit.size === 1 ? 'brush' : 'brushes'} ${[...hit].slice(0, 12).map((x) => '#' + x).join(', ')}${hit.size > 12 ? ' and more' : ''}.${in1 && ' ' + in1}` : in1 || null;
  }
  done(what: string, uids: number[], notes: Set<string>) { const l = uids.map((u) => this.d.objects.get(u)).filter((o): o is Obj => !!o); return { done: what, ...(l.length ? { objects: l.slice(0, 60).map((o) => this.brief(o)) } : {}), ...(notes.size ? { notes: [...notes] } : {}) }; }

  do_create(a: Args) { return create(this, a); }
  do_build_room(a: Args) {
    const ed = this.ed, d = this.d, size = sub(a.max, a.min), wall = a.wall ?? 16, notes = new Set<string>(), made: number[] = [], solids: Solid[] = [];
    if (size.some((v) => v < 16)) throw new Say(`The room is too small: max must be at least 16 units above min on every axis. It is ${size.join(' x ')}.`);
    if (size[2] < 72 || size[0] < 32 || size[1] < 32) notes.add('A standing player (32 wide, 72 tall) does not fit in this room.');
    const m = a.material ? this.mat(a.material) : ed.prefs.material, floor = a.floor ? this.mat(a.floor) : m, ceil = a.ceiling ? this.mat(a.ceiling) : m, nodraw = 'tools/toolsnodraw';
    const [space] = buildShape('box', { min: a.min, max: a.max }, ed.prefs.shapeOpts, m), walls = space && hollow(space, -wall);
    if (!walls?.length) throw new Say('That room could not be built. Check min, max and wall.');
    this.edit('Build room', (t) => {
      const id = d.nextId++; t.meta = { ...t.meta, groups: [...t.meta.groups, { id, ed: { visgroups: [], shown: true, extra: [], color: '0 180 0' } }] };
      for (const w of walls) {
        const g = geoOf(w), s = t.add({ ...w, parent: WORLD, ed: { ...newEditor(), group: id }, sides: w.sides.map((x, i): Side => {
          const n = g.planes[i].n, dd = g.planes[i].d, k = [0, 1, 2].findIndex((q) => Math.abs(n[q]) > 0.9), inner = k >= 0 && Math.abs(dd * Math.sign(n[k]) - (n[k] > 0 ? a.min[k] : a.max[k])) < 0.01;
          return { ...x, material: !inner ? nodraw : k === 2 ? (n[2] > 0 ? floor : ceil) : m };
        }) });
        solids.push(s); made.push(s.uid);
      }
      const c = boxCenter({ min: a.min, max: a.max }).map(Math.round) as Vec3, put = (cls: string, at: Vec3) => { this.cls(cls); made.push(t.add(newEntity(defaultKeys(ed, cls, at))).uid); };
      if (a.light) put('light', [c[0], c[1], Math.round(a.max[2] - Math.min(48, size[2] / 4))]);
      if (a.player_start) { if (d.entities().some((e) => /^info_player_start$/i.test(classOf(e)))) notes.add('The map already has a player start, so none was added.'); else put('info_player_start', [c[0], c[1], a.min[2] + 1]); }
    });
    const over = this.overlaps(solids); if (over) notes.add(over);
    return { ...this.done('Built a sealed room.', made, notes), inside: { min: a.min, max: a.max } };
  }
  async do_edit(a: Args): Promise<unknown> {
    const doc = this.d, files = new Map<string, MapData | null>(), key = `scripts ${JSON.stringify(a.items)}`;
    if (a.update_scripts && this.wish?.key === key) return this.permit(key, { title: '', text: [], yes: '' }, () => {}); // Asked already, so this only waits.
    // Instance files are read first, since a change to the map cannot wait.
    for (const x of a.items) if (x.fixups || x.fixup_style) for (const f of [x.keys?.file, ...this.resolve(x.target).map((o) => o.kind === 'entity' && keyOf(o, 'file'))]) if (f && !files.has(String(f))) files.set(String(f), await inside(this, String(f)));
    if (this.d !== doc) throw new Say('The user opened another map in the meantime, so nothing was done.');
    if (a.update_scripts) {
      const names: [string, string][] = [], stop = {}; this.changing = true; try { this.editAll(a, files, names, stop); } catch (e) { if (e !== stop) throw e; }
      const use = scriptsWith(this, names); if (names.some(([, now]) => names.some(([was]) => was.toLowerCase() === now.toLowerCase()))) throw new Say('One new name is the old name of another entity, so the scripts cannot be updated in one go. Rename them in separate calls.');
      if (use.l.length) return this.permit(key, { title: `Let ${this.who} change ${use.l.length === 1 ? 'a script' : `${use.l.length} scripts`}?`, text: [`${use.l.map((x) => `${x.path} (${x.n} ${x.n === 1 ? 'place' : 'places'})`).slice(0, 12).join(', ')}${use.l.length > 12 ? ' and more' : ''} will use the new ${names.length === 1 ? `name ${names[0][1]} instead of ${names[0][0]}` : 'names'}.`, 'Undo does not take back changes to scripts.'], yes: 'Change' }, async () => { this.changing = true; const r = this.editAll(a, files, [], undefined, true); for (const [was, now] of use.names) await this.ed.project.replace(was, now); return { ...r, scripts_updated: use.l.map((x) => x.path) }; });
    }
    return this.editAll(a, files, []);
  }
  /** The changes themselves. With `stop` it only finds out which names would change, and throws that. */
  private editAll(a: Args, files: Map<string, MapData | null>, names: [string, string][], stop?: object, quiet = false) {
    const d = this.d, notes = new Set<string>(), touched = new Set<number>(), n = a.items.length, later = new Map<number, { mark: string; now: string; pair: [string, string] }>(); let renamed = 0;
    this.edit(n === 1 ? 'Edit' : `${n} edits`, (t) => {
      a.items.forEach((x: Args, i: number) => within(`Item ${i + 1}`, () => {
        const own = x.keys || x.flags || x.copy_from !== undefined || x.fixups || x.fixup_style || x.face; if (!own && !x.class && !x.material && !x.texture_scale) throw new Say('nothing to change. Give keys, class, flags, copy_from, fixups, face, material or texture_scale.');
        if (x.only && x.copy_from === undefined) throw new Say('only goes with copy_from.');
        if ((x.faces || x.only_material) && !x.material && !x.texture_scale) throw new Say('faces and only_material need material or texture_scale.');
        if (x.target === 'world') {
          if (!x.keys || Object.keys(x).some((k) => k !== 'target' && k !== 'keys')) throw new Say('"world" only takes keys.');
          let w = { ...newEntity(t.meta.world) }; for (const [k, v] of this.keyvals('worldspawn', x.keys, notes)) w = withKey(w, k, v); t.meta = { ...t.meta, world: w.keys }; return;
        }
        const l = this.resolve(x.target).map((o) => t.get(o.uid)).filter((o): o is Obj => !!o), ents = new Map(l.filter((o): o is Entity => o.kind === 'entity').map((o) => [o.uid, o])), kids = (u: number) => d.childrenOf(u).map((s) => t.get(s.uid)).filter((s): s is Solid => s?.kind === 'solid' && s.parent === u);
        const brushes = [...l.filter((o): o is Solid => o.kind === 'solid'), ...[...ents.keys()].flatMap(kids)]; guard(this, l); if (x.class) for (const e of ents.values()) if (gatesOf(d).main.get(e.uid)?.made) throw new Say(`${this.label(e)} is a gate, so its class stays. Use the gate tool to change its kind.`);
        if (x.material || x.texture_scale) {
          if (!brushes.length) throw new Say(`${this.label(l[0])} has no brushes to put a material on.`);
          const m = x.material && this.mat(x.material), only = x.only_material?.toLowerCase(), f = x.faces?.map((q: unknown) => String(q).toLowerCase()); let hit = 0;
          for (const q of f ?? []) if (!SIDE[q] && !brushes.some((b) => b.sides.some((s) => String(s.id) === q))) throw new Say(`these brushes have no face "${q}". Use top, bottom, north, south, east, west, or a side number from inspect.`);
          for (const b of brushes) { const g = geoOf(b), sides = b.sides.map((s, k) => { if ((f && !f.includes(String(s.id)) && !f.includes(facing(g.planes[k].n))) || (only && s.material.toLowerCase() !== only)) return s; hit++; return { ...s, material: m || s.material, ...(x.texture_scale ? { u: { ...s.u, scale: x.texture_scale }, v: { ...s.v, scale: x.texture_scale } } : {}) }; }); t.set({ ...b, sides }); touched.add(b.uid); }
          if (!hit) throw new Say(`no face matched${only ? ` "${x.only_material}"` : ''}. inspect shows the faces and their materials.`);
        }
        if (x.class) {
          const cls = x.class, loose = l.filter((o): o is Solid => o.kind === 'solid');
          if (/^world(spawn)?$/i.test(cls)) { if (!brushes.length) throw new Say('only brushes can move to the world.'); if (own) throw new Say('brushes in the world have no keys.'); for (const b of brushes) { t.set({ ...(t.get(b.uid) as Solid), parent: WORLD }); touched.add(b.uid); } for (const b of new Set(brushes.map((q) => q.parent))) if (b !== WORLD && !kids(b).length) { t.remove(b); ents.delete(b); touched.delete(b); } return; }
          const c = this.cls(cls);
          if (loose.length) {
            if (ents.size) throw new Say('give either brushes or entities, not both, when setting a class.');
            if (!isBrushClass(c)) throw new Say(`${c.name} is a point entity and cannot be made of brushes.`);
            const e = t.add(newEntity(defaultKeys(this.ed, c.name))), old = new Set(loose.map((b) => b.parent)); for (const b of loose) t.set({ ...(t.get(b.uid) as Solid), parent: e.uid }); for (const u of old) if (u !== WORLD && !kids(u).length) t.remove(u);
            ents.set(e.uid, e);
          } else for (const [u, e] of ents) { if (isBrushClass(c) !== d.kids.has(u)) throw new Say(`${c.name} is ${isBrushClass(c) ? 'made of brushes' : 'a point entity'}, and ${this.label(e)} is not.`); const r = withKey(t.get(u) as Entity, 'classname', c.name); t.set(r); ents.set(u, r); }
        }
        if (own) {
          if (!ents.size) for (const b of l as Solid[]) { const e = b.parent !== WORLD && t.get(b.parent); if (e && e.kind === 'entity') guard(this, [d.objects.get(e.uid) ?? e]); if (!e || e.kind !== 'entity') throw new Say(`brush #${b.id} is a plain world brush and has no keys. Set class first to turn it into an entity.`); ents.set(e.uid, e); }
          for (const u of ents.keys()) {
            let e = t.get(u) as Entity; const was = keyOf(e, 'targetname'), alone = was && d.named(was).filter((q) => keyOf(q, 'targetname')?.toLowerCase() === was.toLowerCase()).length === 1;
            if (x.copy_from !== undefined) e = copied(this, t, e, x, notes);
            for (const [k, v] of this.keyvals(classOf(e), x.keys, notes)) e = withKey(e, k, k.toLowerCase() === 'targetname' && v ? name(v) : v);
            if (x.flags) e = flagged(this, e, x.flags); if (x.fixups || x.fixup_style) e = fixed(this, e, x, files.get(keyOf(e, 'file') ?? ''), notes); if (x.face) e = faced(this, e, x.face, notes);
            follows(this, t, e, x); t.set(e); touched.add(u);
            const now = keyOf(e, 'targetname'), old = later.get(u); if (now && now.toLowerCase() !== was?.toLowerCase()) unclaimed(this, now);
            // What used the old name gets a mark first, so that names can be swapped or passed on in one call.
            if (old && now) { old.now = old.pair[1] = now; } else if (was && now && now !== was && alone) { const l = { mark: `\x00${u}`, now, pair: [was, now] as [string, string] }; later.set(u, l); names.push(l.pair); renamed += renameTarget(t, d, this.ed.lib.fgd, was, l.mark); } else if (was && now !== was && this.d.entities().some((q) => q.outputs.some((o) => o.target.toLowerCase() === was.toLowerCase()))) notes.add(`Connections still use the old name ${was}${alone ? '' : ', because other entities have it too'}.`);
          }
        }
        for (const u of ents.keys()) touched.add(u);
      }));
      for (const x of later.values()) renameTarget(t, d, this.ed.lib.fgd, x.mark, x.now);
      if (stop) throw stop;
    });
    const use = scriptsWith(this, names); if (use.note && !quiet) notes.add(use.note);
    if (renamed) notes.add(`${renamed} ${renamed === 1 ? 'place that used the old name was' : 'places that used the old name were'} updated.`);
    return this.done('Changed.', [...touched], notes);
  }
  do_transform(a: Args) { return transform(this, a); }
  pickName(list: string[], want: string, e: Entity[], what: 'output' | 'input') {
    const hit = list.find((x) => x.toLowerCase() === want.toLowerCase()); if (hit) return hit;
    if (/^(instance:|onuser[1-4]$)/i.test(want) && what === 'output') return want;
    if (what === 'input' && /^(instance:|kill$|killhierarchy$|addoutput$|fireuser[1-4]$|use$|setparent\w*$|clearparent$|runscript\w*$|callscriptfunction$|enabledraw$|disabledraw$|skin$|color$|alpha$)/i.test(want)) return want;
    if (!list.length) throw new Say(`${e[0] ? classOf(e[0]) : 'That'} has no known ${what}s.`);
    throw new Say(`${classOf(e[0])} has no ${what} "${want}".${near(want, list)} Its ${what}s are: ${list.slice(0, 60).join(', ')}.`);
  }
  do_set_logic(a: Args) {
    const ed = this.ed, d = this.d, { target, expr } = parseSafe(a.logic), notes = new Set<string>(), sig = a.signals ?? {}, get = (n: string) => Object.entries(sig as Record<string, { on: string; off?: string | null }>).find(([k]) => k.toLowerCase() === n.toLowerCase())?.[1];
    for (const c of ['logic_branch', 'logic_branch_listener']) this.cls(c);
    for (const k of Object.keys(sig)) if (![target, ...namesIn(expr)].some((n) => n.toLowerCase() === k.toLowerCase())) throw new Say(`signals has "${k}", which is not in the logic.`);
    const goal = this.entities(target), pair = (n: string, es: Entity[], what: 'outputs' | 'inputs'): Pair => {
      const has = what === 'outputs' ? outputsOf(ed, es) : inputsOf(ed, es), s = get(n), one = what === 'outputs' ? 'output' as const : 'input' as const;
      if (s) return { on: this.pickName(has, s.on, es, one), off: s.off === null ? null : s.off ? this.pickName(has, s.off, es, one) : guess(has, what)?.on.toLowerCase() === s.on.toLowerCase() ? guess(has, what)!.off : null };
      const g = what === 'outputs' && es.every((e) => gatesOf(d).main.get(e.uid)?.kind) ? { on: 'OnAllTrue', off: 'OnAllFalse' } : guess(has, what); if (g) return g;
      throw new Say(`Cannot tell which ${what} of ${this.label(es[0])} mean on and off. Set signals, such as {"${n}": {"on": "...", "off": "..."}}, with off null if it never turns off. Its ${what} are: ${has.slice(0, 60).join(', ')}.`);
    };
    const from = new Map(namesIn(expr).map((n) => [n, this.entities(n)])); guard(this, goal); for (const es of from.values()) guard(this, es); const signals = new Map([...from].map(([n, es]) => { const p = pair(n, es, 'outputs'); if (es.length > 1) notes.add(`"${n}" is ${es.length} entities. They count as one signal, which follows whichever changed last.`); if (!p.off) notes.add(`"${n}" never turns off again once it is on.`); return [n, p] as const; }));
    for (const [n, es] of from) if (es.some((e) => goal.includes(e))) throw new Say(`"${n}" is the target itself.`);
    const on = pair(target, goal, 'inputs'), tname = keyOf(goal[0], 'targetname') || freeName(d, goal[0]);
    if (goal.some((g) => (keyOf(g, 'targetname') || tname).toLowerCase() !== tname.toLowerCase())) throw new Say(`"${target}" is several entities with different names. Give one name.`);
    const base = tname.replace(/[^\w-]+/g, '_') + '_logic', old = d.entities().filter((e) => (keyOf(e, 'targetname') ?? '').toLowerCase().startsWith(base.toLowerCase() + '_') && /^logic_(branch|branch_listener|auto)$/i.test(classOf(e)) && !gatesOf(d).main.get(e.uid)?.kind && !gatesOf(d).owner.get(e.uid)?.kind), oldNames = new Set(old.map((e) => keyOf(e, 'targetname')!.toLowerCase()));
    const { made, wires } = planLogic(expr, base, signals, on), sep = allLinks(d)[0]?.o.sep ?? '\x1b';
    const box = ed.bounds([goal[0].uid]), size = boxSize(box), ax = size.indexOf(Math.max(...size)), mid = boxCenter(box), uids: number[] = [];
    this.edit(`Set logic of ${tname}`, (t) => {
      old.forEach((e) => t.remove(e.uid));
      const hits = (e: Entity, o: Output) => targetsOf(d, e, o).some((x) => goal.includes(x)) && [on.on, on.off].some((x) => x?.toLowerCase() === o.input.toLowerCase());
      for (const e of d.entities()) { if (old.includes(e)) continue; const keep = e.outputs.filter((o) => !oldNames.has(o.target.toLowerCase()) && !(a.replace && hits(e, o))), others = e.outputs.filter((o) => !a.replace && hits(e, o)); if (keep.length !== e.outputs.length) t.set({ ...e, outputs: keep }); for (const o of others) notes.add(`${this.label(e)} also fires ${o.name} > ${tname} ${o.input}, outside this logic. Use replace to remove such connections.`); }
      for (const g of goal) if (!keyOf(g, 'targetname')) t.set(withKey(t.get(g.uid) as Entity, 'targetname', tname));
      const by = new Map<string, number[]>([...from].map(([n, es]) => ['@' + n, es.map((e) => e.uid)]));
      // Kept inside the target's own bounds, so they cannot end up outside the sealed map.
      made.forEach((m, i) => { const at = [...mid] as Vec3, reach = Math.max(0, size[ax] / 2 - 8); at[ax] += made.length > 1 ? -reach + 2 * reach * i / (made.length - 1) : 0; let e = newEntity(defaultKeys(ed, m.cls, round(at))); e = withKey(e, 'targetname', m.name); for (const [k, v] of m.keys) e = withKey(e, k, v); const r = t.add(e); by.set(m.name, [r.uid]); uids.push(r.uid); });
      for (const w of wires) for (const u of by.get(w.from) ?? []) { const e = t.get(u) as Entity; t.set({ ...e, outputs: [...e.outputs, { name: w.output, target: w.to === '@@' ? tname : w.to, input: w.input, param: w.param, delay: '0', times: '-1', sep }] }); }
    });
    return { ...this.done(`${tname} now gets ${on.on} when the condition becomes true${on.off ? ` and ${on.off} when it stops being true` : ''}.${atStart(expr) ? ' The condition is already true when the map starts.' : ''}`, uids, notes), signals: Object.fromEntries([...signals].map(([n, p]) => [n, `on ${p.on}${p.off ? `, off ${p.off}` : ''}`])), next: 'Use test_logic to check it.' };
  }

  // ---- checking
  do_test_logic(a: Args) { return testLogic(this, a); }

  // ---- with the user
  /** Where each app's copy of a map went. */
  readonly copies = new WeakMap<object, Map<string, string>>();
  async do_save(a: Args) {
    const ed = this.ed;
    if (a.name !== undefined) { if (a.original) throw new Say('Give name or original, not both.'); return saveAs(this, a.name); }
    if (!a.original) {
      const who = this.who, doc = this.d, mine = this.copies.get(doc) ?? new Map<string, string>(); if (!doc.objects.size) throw new Say('The map is empty, so there is nothing to save.');
      let file: string; try { file = await window.api.mcpCopy(who, ed.path, mine.get(who) ?? null, ed.sheets.flatMap((s) => (s.path ? [s.path] : [])), ed.mapText()); } catch (e) { throw new Say(`The copy was not saved: ${(e as Error).message.replace(/^Error invoking.*?Error: /, '')}`); }
      mine.set(who, file); this.copies.set(doc, mine); ed.say(`${who} saved a copy: ${file.split(/[\\/]/).pop()}`);
      return { saved: true, file, note: 'This is your own copy. The user\'s file was not changed.', ...beforeSave(this, true) };
    }
    // Saved after an earlier call gave up waiting. What changed since then is not in the file, so that needs a new yes.
    if (this.kept) { const k = this.kept; this.asked = this.kept = null; if (k.doc !== this.d) return { saved: true, file: k.file, note: 'This is the map you asked about. Another one is open now.' }; }
    if (!this.asked) {
      if (this.question) throw new Say('Mallet is already asking the user something. Wait for their answer first.');
      if (!this.d.dirty && ed.path) return { saved: true, note: 'There was nothing new to save.', file: ed.path };
      const doc = this.d, sheet = ed.sheet;
      this.asked = new Promise<string>((done) => {
        this.ask = { who: this.saver, reason: a.reason ?? '', answer: (yes) => {
          this.ask = null; void window.api.mcpFlash(false); ed.notify();
          if (!yes) done('no'); else if (this.d !== doc) done('changed'); else void ed.save().then((ok) => { if (ok) this.kept = { doc, file: sheet.path }; done(ok ? 'yes' : 'failed'); });
        } };
        void window.api.mcpFlash(true); ed.notify();
      });
    }
    const r = await Promise.race([this.asked, wait(45000).then(() => 'waiting')]);
    if (r === 'waiting') return { saved: false, waiting: true, next: 'The user has not answered yet. Call save again to keep waiting, or go on without saving.' };
    this.asked = this.kept = null;
    if (r === 'yes') return { saved: true, file: ed.path, ...beforeSave(this, false) };
    throw new Say(r === 'no' ? 'The user chose not to save. Do not ask again unless they bring it up.' : r === 'changed' ? 'The user opened another map in the meantime, so nothing was saved.' : 'It was not saved: the user closed the file window, or the file could not be written. Mallet shows the reason.');
  }
}

const pack = (r: unknown): Content[] => (r instanceof Pack ? r.content : [{ type: 'text', text: JSON.stringify(r) }]);
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export function within<T>(where: string, f: () => T): T { try { return f(); } catch (e) { if (e instanceof Say) throw new Say(`${where}: ${e.message}`); throw e; } }
function parseSafe(s: string) { try { return parseLogic(s); } catch (e) { throw new Say((e as Error).message); } }
export const fix = (v: number) => Math.round(v * 100) / 100 + 0;
export const round = (v: Vec3): Vec3 => v.map(fix) as Vec3;
export const glob = (p: string) => { const l = p.trim().toLowerCase(); if (!l.includes('*')) return (s: string) => s.toLowerCase() === l; const r = new RegExp('^' + l.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'); return (s: string) => !!s && r.test(s.toLowerCase()); };
export const gap = (a: Box, b: Box): Vec3 => [0, 1, 2].map((i) => Math.max(0, b.min[i] - a.max[i], a.min[i] - b.max[i])) as Vec3;
export const SIDE: Record<string, Vec3> = { top: [0, 0, 1], bottom: [0, 0, -1], north: [0, 1, 0], south: [0, -1, 0], east: [1, 0, 0], west: [-1, 0, 0] };
export const facing = (n: Vec3) => Object.entries(SIDE).find(([, s]) => s[0] * n[0] + s[1] * n[1] + s[2] * n[2] > 0.999)?.[0] ?? `slanted ${vecStr(mul(n, 100).map(Math.round) as Vec3).split(' ').map((x) => Number(x) / 100).join(' ')}`;
/** A map file keeps a quote as a backtick, so in an open map both mean a quote. */
export function quotes(v: string) { return v.replace(/`/g, '"'); }
export function name(v: string) { if (/["\r\n\s,*]/.test(v.trim()) || /^[!@]/.test(v) || !v.trim()) throw new Say(`"${v}" cannot be a name. Use letters, numbers and _ without spaces.`); return v.trim(); }
export function angles(v: string | number[]) { const l = Array.isArray(v) ? v : v.trim().split(/\s+/).map(Number); if (l.length !== 3 || !l.every(Number.isFinite)) throw new Say('angles needs three numbers: pitch, yaw, roll.'); return vecStr(l as Vec3); }
/** Suggests names close to one that does not exist. */
export function near(want: string, all: string[], key = (s: string) => s): string {
  const w = want.toLowerCase().replace(/\*/g, ''), two = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2))), a = two(w);
  const l = [...new Set(all.filter(Boolean))].map((s) => { const k = key(s).toLowerCase(), b = two(k); let n = 0; for (const x of a) if (b.has(x)) n++; return { s, v: 2 * n / (a.size + b.size || 1) + (w.length > 2 && (k.includes(w) || w.includes(k)) ? 0.3 : 0) }; }).filter((x) => x.v > 0.42).sort((x, y) => y.v - x.v).slice(0, 6);
  return l.length ? ` Close matches: ${l.map((x) => x.s).join(', ')}.` : '';
}
let one: Claude | null = null;
export const claudeFor = (ed: Editor) => (one ??= new Claude(ed));
