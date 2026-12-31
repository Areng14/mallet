import type { Doc } from './doc';
import { targetsOf } from './io';
import { classOf, type Entity, keyOf } from './model';

/** One connection firing: output `i` of `from` leaves at `t` and arrives at `at`. */
export interface Hit { t: number; at: number; from: number; i: number; to: number[]; /** Order among things happening at one moment, when leaving and arriving. */ step: number; end: number }
export interface Run { hits: Hit[]; /** Why it ended early, if it did. */ stopped?: string }
interface State { off: boolean; value: number; other: number; busy: number; top: boolean; bottom: boolean; timer: number }

const SIMPLE: Record<string, string[]> = {
  fireuser1: ['OnUser1'], fireuser2: ['OnUser2'], fireuser3: ['OnUser3'], fireuser4: ['OnUser4'], open: ['OnOpen'], close: ['OnClose'], press: ['OnPressed'], pressin: ['OnPressed'], pressout: ['OnUnPressed'],
  start: ['OnStart'], cancel: ['OnCanceled'], forcespawn: ['OnEntitySpawned'], firetimer: ['OnTimer'], break: ['OnBreak'], trigger: ['OnTrigger'],
};
/** Follows a signal the way the engine's logic entities pass it on. Things only the running game knows, like how long a door takes, are left out. */
export function follow(d: Doc, start: { uid: number; output: string }, max = 400, seconds = 120): Run {
  const hits: Hit[] = [], fired = new Map<string, number>(), states = new Map<number, State>(), gone = new Set<number>();
  const queue: { t: number; n: number; run(): void }[] = [];
  let order = 0, stopped: string | undefined;
  const later = (t: number, run: () => void) => { const x = { t, n: order++, run }; let i = queue.length; while (i > 0 && (queue[i - 1].t > t)) i--; queue.splice(i, 0, x); };
  const num = (e: Entity, k: string, def = 0) => { const v = Number(keyOf(e, k)); return keyOf(e, k) && Number.isFinite(v) ? v : def; };
  const st = (e: Entity) => { let s = states.get(e.uid); if (!s) states.set(e.uid, s = { off: num(e, 'StartDisabled') !== 0, value: num(e, classOf(e).toLowerCase() === 'math_counter' ? 'startvalue' : 'InitialValue'), other: num(e, 'CompareValue'), busy: 0, top: false, bottom: false, timer: 0 }); return s; };
  /** Fires one output of an entity. Returns the longest delay among its connections. */
  const fire = (e: Entity, output: string, t: number, value = '', step = 0): number => {
    let long = 0;
    if (gone.has(e.uid)) return 0;
    e.outputs.forEach((o, i) => {
      if (o.name.toLowerCase() !== output.toLowerCase()) return;
      const key = e.uid + '/' + i, n = fired.get(key) ?? 0, times = Number(o.times);
      if (times > 0 && n >= times) return;
      if (hits.length >= max) { stopped = `Stopped after ${max} connections. The signal may be going in a loop.`; return; }
      fired.set(key, n + 1);
      const wait = Math.max(0, Number(o.delay) || 0), to = /^!caller$/i.test(o.target) ? [e] : targetsOf(d, e, o).filter((x) => !gone.has(x.uid));
      long = Math.max(long, wait); hits.push({ t, at: t + wait, from: e.uid, i, to: to.map((x) => x.uid), step, end: wait ? 0 : step + 1 });
      if (t + wait > seconds) { stopped = `Stopped after ${seconds} seconds.`; return; }
      later(t + wait, () => { for (const x of to) if (!gone.has(x.uid)) take(x, o.input, o.param || value, t + wait, wait ? 0 : step + 1); });
    });
    return long;
  };
  const gate = (e: Entity, s: State) => { const a = s.value !== 0, b = s.other !== 0; return [a && b, a || b, !a, !(a && b), !(a || b), a !== b, a === b][s.busy] ?? a; };
  /** Tells the listeners watching a branch that it changed, or tests one directly. */
  const listen = (l: Entity, t: number, step: number) => {
    const on = l.keys.filter(([k, v]) => /^branch\d+$/i.test(k) && v).flatMap(([, v]) => d.named(v)).filter((b) => classOf(b).toLowerCase() === 'logic_branch' && !gone.has(b.uid)).map((b) => st(b).value !== 0);
    if (on.length) fire(l, on.every(Boolean) ? 'OnAllTrue' : on.some(Boolean) ? 'OnMixed' : 'OnAllFalse', t, '', step);
  };
  const take = (e: Entity, input: string, v: string, t: number, step: number) => {
    const c = classOf(e).toLowerCase(), i = input.toLowerCase(), s = st(e), n = Number(v) || 0;
    if (i === 'kill' || i === 'killhierarchy') { gone.add(e.uid); return; }
    if (/^fireuser[1-4]$/.test(i)) { fire(e, 'OnUser' + i.slice(-1), t, v, step); return; }
    if (i === 'disable') { s.off = true; s.timer++; return; }
    if (i === 'enable' || (i === 'toggle' && c !== 'logic_branch')) { s.off = i === 'toggle' ? !s.off : false; s.timer++; if (c === 'logic_timer' && !s.off) tick(e, s, t); return; }
    // Passes on what goes in or out of an instance.
    if (c === 'func_instance_io_proxy') { if (/^(on)?proxyrelay\d*$/.test(i)) fire(e, i.startsWith('on') ? input : 'OnProxyRelay', t, v, step); return; }
    if (c === 'logic_relay') {
      const flags = num(e, 'spawnflags');
      if (i === 'cancelpending') return;
      // A relay waits for its slowest output before it can go again, unless fast retrigger is on.
      if (i !== 'trigger' || s.off || t < s.busy) return;
      const long = fire(e, 'OnTrigger', t, v, step);
      if (flags & 1) s.off = true; else if (!(flags & 2)) s.busy = t + long + 0.01;
    } else if (c === 'logic_gate') {
      const flags = num(e, 'spawnflags');
      if (!s.timer) { s.timer = 1; s.value = flags & 1; s.other = flags & 2; s.busy = num(e, 'mode', 1); s.top = gate(e, s); }
      if (i === 'getvalue') { fire(e, 'OutValue', t, s.top ? '1' : '0', step); return; }
      if (i === 'setstatea') s.value = n; else if (i === 'setstateb') s.other = n; else if (i === 'setmode') s.busy = n; else return;
      const now = gate(e, s), was = s.top; s.top = now;
      if (now !== was || flags & 4) fire(e, now ? 'OnResultTrue' : 'OnResultFalse', t, '', step);
    } else if (c === 'logic_branch_listener') { if (i === 'test') listen(e, t, step);
    } else if (c === 'logic_branch') {
      const was = s.value;
      if (i.startsWith('setvalue')) s.value = n ? 1 : 0; else if (i.startsWith('toggle')) s.value = s.value ? 0 : 1; else if (i !== 'test') return;
      if (s.value !== was) for (const l of d.entities()) if (classOf(l).toLowerCase() === 'logic_branch_listener' && !gone.has(l.uid) && l.keys.some(([k, v]) => /^branch\d+$/i.test(k) && v && d.named(v).includes(e))) listen(l, t, step);
      if (i.endsWith('test')) fire(e, s.value ? 'OnTrue' : 'OnFalse', t, String(s.value), step);
    } else if (c === 'math_counter') {
      if (s.off) return;
      const lo = num(e, 'min'), hi = num(e, 'max'), was = s.value;
      const f: Record<string, () => number> = { add: () => was + n, subtract: () => was - n, multiply: () => was * n, divide: () => (n ? was / n : was), setvalue: () => n, setvaluenofire: () => n, getvalue: () => was };
      if (!f[i]) return;
      s.value = f[i](); if (lo !== 0 || hi !== 0) s.value = Math.min(hi, Math.max(lo, s.value));
      if (i === 'setvaluenofire') return;
      if (i === 'getvalue') { fire(e, 'OnGetValue', t, String(was), step); return; }
      const top = (lo !== 0 || hi !== 0) && s.value >= hi, bottom = (lo !== 0 || hi !== 0) && s.value <= lo;
      if (top && !s.top) fire(e, 'OnHitMax', t, '', step); if (!top && s.top) fire(e, 'OnChangedFromMax', t, '', step);
      if (bottom && !s.bottom) fire(e, 'OnHitMin', t, '', step); if (!bottom && s.bottom) fire(e, 'OnChangedFromMin', t, '', step);
      s.top = top; s.bottom = bottom; fire(e, 'OutValue', t, String(s.value), step);
    } else if (c === 'logic_case') {
      const cases = Array.from({ length: 32 }, (_, k) => String(k + 1).padStart(2, '0'));
      if (i === 'invalue') { const k = cases.find((x) => { const w = keyOf(e, 'Case' + x); return w !== undefined && w !== '' && w.toLowerCase() === v.toLowerCase(); }); fire(e, k ? 'OnCase' + k : 'OnDefault', t, v, step); }
      else if (i.startsWith('pickrandom')) { const l = cases.filter((x) => e.outputs.some((o) => o.name.toLowerCase() === 'oncase' + x)); if (l.length) fire(e, 'OnCase' + l[Math.floor(Math.random() * l.length)], t, '', step); }
    } else if (c === 'logic_compare') {
      if (i.startsWith('setvalue')) s.value = n; else if (i === 'setcomparevalue') { s.other = n; return; } else if (i !== 'compare') return;
      if (i === 'setvalue') return;
      fire(e, s.value === s.other ? 'OnEqualTo' : 'OnNotEqualTo', t, String(s.value), step); if (s.value !== s.other) fire(e, s.value < s.other ? 'OnLessThan' : 'OnGreaterThan', t, String(s.value), step);
    } else for (const o of SIMPLE[i] ?? []) fire(e, o, t, v, step);
  };
  const tick = (e: Entity, s: State, t: number) => { const every = num(e, 'RefireTime'), mine = s.timer; if (every > 0) later(t + every, () => { if (s.timer === mine && !s.off && !gone.has(e.uid)) { fire(e, 'OnTimer', t + every); if (t + every < seconds) tick(e, s, t + every); } }); };
  const first = d.objects.get(start.uid);
  if (first?.kind === 'entity') fire(first, start.output, 0);
  while (queue.length && queue[0].t <= seconds && hits.length < max) queue.shift()!.run();
  if (queue.length && hits.length >= max) stopped ??= `Stopped after ${max} connections. The signal may be going in a loop.`;
  hits.sort((a, b) => a.t - b.t || a.step - b.step || a.at - b.at);
  return { hits, stopped };
}
