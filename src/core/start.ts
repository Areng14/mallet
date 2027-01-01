import { classOf, type Entity, keyOf, type Obj, type Output } from './model';

/** What a map's own logic has set by the time the player can look around. */
export interface Start { /** The fog the player was given, by name. */ fog: string | null; /** The exposure controllers, each with what it was told by now, by input name in lower case. */ eyes: Eye[]; /** Places that change the exposure when the player walks in or out. */ rooms: Room[]; /** What it switched on or off in the first second, by number. Things inside instances are left out. */ on: Map<number, boolean>; /** What else it told things in that second, by number. */ told: Map<number, Told> }
/** What the map's logic told one entity. */
export interface Told { skin?: number; body?: number; /** Played once. */ anim?: string; /** Played from then on. */ usual?: string; /** How a light changes, a letter for each tenth of a second. */ pattern?: string; /** Lights and cameras: whether it is on. */ on?: boolean; /** The camera a monitor shows, by its full name. */ camera?: string }
/** One env_tonemap_controller. */
export interface Eye { name: string; /** Used when nothing else is asked for. */ main: boolean; told: Map<string, number> }
export interface Tell { eye: number; input: string; param: string }
/** A trigger of the map itself, by number. `eye` is the controller that counts while the player is inside. */
export interface Room { uid: number; eye: number | null; into: Tell[]; out: Tell[] }
/** Tells a controller something, the way the game understands it. */
export function tell(told: Map<string, number>, input: string, param: string) {
  if (input === 'usedefaultautoexposure') { told.delete('setautoexposuremin'); told.delete('setautoexposuremax'); return; }
  if (input === 'usedefaultbloomscale') { told.delete('setbloomscale'); return; }
  // These two take a list, and what counts here comes first in it.
  const v = parseFloat(param), as = input === 'blendtonemapscale' ? 'settonemapscale' : input === 'setbloomscalerange' ? 'setbloomscale' : input;
  if (Number.isFinite(v)) { told.delete(as); told.set(as, v); }
}
const SWITCH: Record<string, boolean> = { enable: true, turnon: true, enabledraw: true, showsprite: true, start: true, forcespawn: true, lighton: true, disable: false, turnoff: false, disabledraw: false, hidesprite: false, stop: false, kill: false, lightoff: false };
/** What an input changes on an entity, or null if it changes nothing that shows. */
function hear(e: Entity, c: string, input: string, param: string, was: Told | undefined, full: (n: string) => string): Told | null {
  const flag = (parseInt(keyOf(e, 'spawnflags') ?? '0') & 1) > 0, n = parseInt(param, 10);
  if (/^(light|env_projectedtexture$)/.test(c)) {
    if (input === 'turnon' || input === 'turnoff') return { on: input === 'turnon' };
    if (input === 'toggle' && c.startsWith('light')) return { on: !(was?.on ?? !flag) };
    return (input === 'setpattern' || input === 'fadetopattern') && param ? { pattern: param, on: true } : null;
  }
  if (c === 'point_camera') return /^(seton|setonandturnothersoff|activate)$/.test(input) ? { on: true } : /^(setoff|deactivate)$/.test(input) ? { on: false } : null;
  if (c === 'func_monitor' || c === 'info_camera_link') return input === 'setcamera' && param ? { camera: full(param.toLowerCase()) } : null;
  if (!/^(prop_|npc_)/.test(c)) return null;
  if (input === 'skin' && n >= 0) return { skin: n }; if (input === 'setbodygroup' && n >= 0) return { body: n };
  if (/^setanimation(noreset)?$/.test(input) && param) return { anim: param }; if (input === 'setdefaultanimation' && param) return { usual: param };
  return null;
}
interface Named { e: Entity; name: string; /** Turns a name used inside the same file into its full name. */ full: (n: string) => string }

/** Follows the map's logic from the moment it starts, through relays and instances, but not into anything a player has to do first. */
export function startOf(objects: Iterable<Obj>, inside: (e: Entity) => Iterable<Obj> | null | undefined, soon = 5): Start {
  const all: Named[] = [], by = new Map<string, Named[]>(), out: Start = { fog: null, eyes: [], rooms: [], on: new Map(), told: new Map() }, top = new Set<Entity>();
  const eyes = new Map<Named, number>(), rooms: Named[] = [];
  const take = (list: Iterable<Obj>, full: (n: string) => string, depth: number) => {
    for (const o of list) {
      if (o.kind !== 'entity') continue; const c = classOf(o).toLowerCase(), at = { e: o, name: full((keyOf(o, 'targetname') ?? '').toLowerCase()), full };
      if (c === 'func_instance') {
        // Instances put their own name before, after or nowhere on the names inside them. Names with @ always stay.
        const how = keyOf(o, 'fixup_style') ?? '0', kids = depth < 6 ? inside(o) : null;
        if (kids) take(kids, (n) => (!n || /^[@!]/.test(n) || how === '2' || !at.name ? n : how === '1' ? `${n}-${at.name}` : `${at.name}-${n}`), depth + 1);
      } else if (c === 'env_tonemap_controller') { all.push(at); eyes.set(at, out.eyes.push({ name: at.name, main: (parseInt(keyOf(o, 'spawnflags') ?? '0') & 1) > 0, told: new Map() }) - 1); if (at.name) by.set(at.name, [...(by.get(at.name) ?? []), at]);
      } else if (/^trigger_/.test(c)) { if (!depth) { rooms.push(at); top.add(o); all.push(at); if (at.name) by.set(at.name, [...(by.get(at.name) ?? []), at]); }
      } else if (at.name ? !/^(trigger_|info_(?!camera_link$)|ambient_|func_instance_)/.test(c) : /^logic_auto$/.test(c)) { if (!depth) top.add(o); all.push(at); if (at.name) by.set(at.name, [...(by.get(at.name) ?? []), at]); }
    }
  };
  take(objects, (n) => n, 0);
  let queue: { o: Output; from: Named; at: number }[] = [], tells: Tell[] | null = null; const add = (n: Named, event: RegExp, at: number) => { for (const o of n.e.outputs) { const t = at + (parseFloat(o.delay) || 0); if (event.test(o.name) && t <= soon) queue.push({ o, from: n, at: t }); } };
  for (const n of all) if (classOf(n.e).toLowerCase() === 'logic_auto') add(n, /^On(MapSpawn|NewGame|MultiNewMap)$/i, 0); else if (classOf(n.e).toLowerCase() === 'logic_relay') add(n, /^OnSpawn$/i, 0);
  // Later calls win, so they are taken in the order in which they happen.
  const run = () => { for (let left = 5000; queue.length && left; left--) {
    let k = 0; for (let i = 1; i < queue.length; i++) if (queue[i].at < queue[k].at) k = i;
    const { o, from, at } = queue.splice(k, 1)[0], way = /^instance:(.+);(.+)$/i.exec(o.input), input = (way ? way[2] : o.input).toLowerCase();
    let target = from.full(o.target.toLowerCase()); if (way) target = /^@/.test(way[1]) ? way[1].toLowerCase() : `${target}-${way[1].toLowerCase()}`;
    if (input === 'setfogcontroller') { if (!tells) out.fog = from.full(o.param.toLowerCase()); continue; }
    const hits = target.endsWith('*') ? all.filter((n) => n.name.startsWith(target.slice(0, -1))) : by.get(target) ?? (target === 'env_tonemap_controller' ? [...eyes.keys()] : []);
    for (const n of hits) {
      const c = classOf(n.e).toLowerCase(), lit = SWITCH[input], early = !tells && at <= 1 && top.has(n.e); if (early && lit !== undefined && !/^(logic_|light)/.test(c)) out.on.set(n.e.uid, lit);
      if (early) { const was = out.told.get(n.e.uid), now = hear(n.e, c, input, o.param.trim(), was, from.full); if (now) out.told.set(n.e.uid, { ...was, ...now }); }
      if (c === 'logic_relay' && input === 'trigger' && keyOf(n.e, 'StartDisabled') !== '1') add(n, /^OnTrigger$/i, at);
      else if (c === 'env_tonemap_controller') { const eye = eyes.get(n)!; if (tells) tells.push({ eye, input, param: o.param }); else tell(out.eyes[eye].told, input, o.param); }
    }
  } };
  run();
  if (out.eyes.length) for (const n of rooms) {
    if (out.on.get(n.e.uid) === false || (keyOf(n.e, 'StartDisabled') === '1' && !out.on.get(n.e.uid))) continue;
    const when = (event: RegExp): Tell[] => { queue = []; tells = []; add(n, event, 0); run(); return tells.filter((t) => /exposure|bloom|tonemap/.test(t.input)); };
    const into = when(/^On(StartTouch|StartTouchAll|Trigger)$/i), left = when(/^On(EndTouch|EndTouchAll)$/i), want = classOf(n.e).toLowerCase() === 'trigger_tonemap' ? n.full((keyOf(n.e, 'TonemapName') ?? '').toLowerCase()) : '', eye = want ? out.eyes.findIndex((x) => x.name === want) : -1;
    if (into.length || left.length || eye >= 0) out.rooms.push({ uid: n.e.uid, eye: eye < 0 ? null : eye, into, out: left });
  }
  return out;
}
