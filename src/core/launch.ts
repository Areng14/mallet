import { add, aimOf, type Box, boxCenter, dot, len, mul, sub, type Vec3 } from './math';
import { classOf, type Entity, keyOf } from './model';
import { type Walls } from './sweep';

export type Flier = 'player' | 'prop';
/** Half the size of what flies, measured from its middle. */
export const HALF: Record<Flier, Vec3> = { player: [16, 16, 36], prop: [18, 18, 18] };
export interface Flight { who: Flier; /** Where its middle is, sixty times a second. */ path: Vec3[]; /** How fast it goes at each of those. */ speeds: number[]; /** It came to rest on something. */ lands: boolean; /** One of two ways to reach the target. The game picks by how the thing arrives. */ other?: boolean; /** Which of the game's two exact solutions this is: 1 goes high and 2 goes low. */ way?: 1 | 2 }
const G = 600, TICK = 1 / 60, LONGEST = 10;
/** Fastest a player may go along one axis, how hard the ground brakes a player, and below what speed it brakes as if at that speed. */
const FASTEST = 3500, BRAKE = 4, SLOW = 100;
/** A cube weighs 40 and loses a tenth of its speed a second. Its friction is that of the box times that of the floor. A catapult takes the damping away, and no cube has air resistance. */
const DAMP = 0.1, GRIP = 0.64;
const num = (e: Entity, k: string, d: number) => { const n = parseFloat(keyOf(e, k) ?? ''); return Number.isFinite(n) ? n : d; };
export const launches = (e: Entity) => /^trigger_(catapult|push)$/i.test(classOf(e));

/** The speeds a catapult may give to something at `from`, so that it reaches `to`. This is the game's own math. */
export function aimed(from: Vec3, to: Vec3, speed: number, exact: boolean, choice: number): Vec3[] {
  const d = sub(to, from), far = Math.hypot(d[0], d[1]), t = len(d) / Math.max(1, speed), plain: Vec3 = [d[0] / Math.max(t, 1e-6), d[1] / Math.max(t, 1e-6), d[2] / Math.max(t, 1e-6) + G * t / 2];
  if (!exact || far < 1e-3) return [plain];
  const s2 = speed * speed, root = s2 * s2 - G * (G * far * far + 2 * d[2] * s2); if (root <= 0) return [plain];
  const both = [1, -1].map((k): Vec3 => { const a = Math.atan((s2 + k * Math.sqrt(root)) / (G * far)), c = speed * Math.cos(a) / far; return [d[0] * c, d[1] * c, speed * Math.sin(a)]; });
  return choice === 1 ? [both[0]] : choice === 2 ? [both[1]] : [both[1], both[0]];
}

/** What a push trigger adds while something is inside it. `once` is a single shove when it is touched. */
export interface Push { inside: (p: Vec3) => boolean; dir: Vec3; speed: number; once?: boolean }
/** Follows something from `p` until it lands, one game tick at a time, in the order the game does things. After a push along the ground it goes on until it has slid to a stop. */
export function fly(who: Flier, p: Vec3, v: Vec3, walls: Walls, push?: Push): Flight {
  const path = [p], speeds = [len(v)], half = HALF[who], man = who === 'player'; let was = false, lands = false, shoved = false, ground = false, flew = false;
  for (let i = 0; i < LONGEST / TICK && !lands; i++) {
    const inside = !!push?.inside(p); let carry: Vec3 = [0, 0, 0], lift = 0;
    if (push && inside && push.once) { if (!shoved) v = add(v, mul(push.dir, push.speed)); shoved = true; if (push.dir[2] > 0) ground = false; }
    else if (push && inside && man) {
      // The game moves a player along at the push speed, but turns the upward part into a climb, and lifts them off the ground first.
      carry = [push.dir[0] * push.speed, push.dir[1] * push.speed, 0]; lift = push.dir[2] * push.speed; if (lift > 0 && ground) { ground = false; p = add(p, [0, 0, 1]); }
    } else if (push && inside) v = add(v, mul(push.dir, push.speed * TICK));
    // Leaving the trigger, a player keeps the push as speed of their own, and half a tick more.
    else if (push && was && man && !push.once) v = add(v, mul([push.dir[0], push.dir[1], 0], push.speed * (1 + TICK / 2)));
    was = inside;
    if (ground && (man || v[2] <= G * TICK)) { const s = Math.hypot(v[0], v[1]), drop = man ? Math.max(s, SLOW) * BRAKE * TICK : G * GRIP * TICK, k = s > drop ? (s - drop) / s : 0; v = [v[0] * k, v[1] * k, v[2]]; }
    // A player gets half of the fall before the move and half after it. A prop gets all of it before.
    if (man) v = [v[0], v[1], v[2] - G * TICK / 2 + lift * TICK]; else { v = [v[0], v[1], v[2] - G * TICK]; if (push) v = mul(v, 1 - DAMP * TICK); }
    if (man) v = v.map((x) => Math.max(-FASTEST, Math.min(FASTEST, x))) as Vec3;
    let left = mul(add(v, carry), TICK); const from = p; ground = false;
    for (let k = 0; k < 4; k++) {
      const hit = walls.sweep(p, add(p, left), half, man); if (!hit) { p = add(p, left); break; }
      p = hit.p; const into = dot(v, hit.n); if (into < 0) v = sub(v, mul(hit.n, into)); left = mul(left, 1 - hit.t); const more = dot(left, hit.n); if (more < 0) left = sub(left, mul(hit.n, more));
      if (hit.n[2] > 0.7) { ground = true; if (flew && !inside) { lands = true; break; } }
    }
    // Something that isn't going up and has a floor just below it stands on it.
    if (!ground && !flew && v[2] <= 0) { const under = walls.sweep(p, [p[0], p[1], p[2] - 2], half, man); if (under && under.n[2] > 0.7) { ground = true; p = under.p; v = [v[0], v[1], 0]; } }
    if (man && !ground) v = [v[0], v[1], v[2] - G * TICK / 2]; if (!ground && i > 2) flew = true;
    path.push(p); speeds.push(len(add(v, carry))); if (inside && push && i > 3 / TICK) break;
    // It never got going, or it has slid to a stop.
    if (ground && i > 2 && !lands && Math.hypot(p[0] - from[0], p[1] - from[1]) < 0.02) { lands = !inside; if (!inside || i > 30) break; }
  }
  return { who, path, speeds, lands };
}

/** Without a target, the game throws a player who goes straight up or down half as fast again, and always up. */
const straight = (w: Flier, v: Vec3, speed: number): Vec3 => (w === 'player' && Math.abs(v[0]) <= 0.001 && Math.abs(v[1]) <= 0.001 ? [v[0], v[1], speed * 1.5] : v);

/** Who a trigger's flags let in. */
export const lets = (e: Entity): Flier[] => { const f = num(e, 'spawnflags', 1); return [...(f & 1 || f & 64 ? ['player' as const] : []), ...(f & 8 || f & 64 ? ['prop' as const] : [])]; };
/** Where something in the trigger is: on the floor below its middle, or on the trigger's own bottom when there is none. */
const standing = (w: Flier, box: Box, walls: Walls): Vec3 => { const mid = boxCenter(box), floor = walls.sweep(mid, [mid[0], mid[1], box.min[2] - 24]); return [mid[0], mid[1], Math.max(floor ? floor.p[2] : box.min[2], box.min[2] - 24) + HALF[w][2] + 0.1]; };
/** The speeds a catapult gives to someone at `at`. */
function throws(e: Entity, w: Flier, at: Vec3, target: Vec3 | null, speed: number): Vec3[] {
  const to = target && (w === 'player' ? add(target, [0, 0, -32]) : target); return to ? aimed(w === 'player' ? [at[0], at[1], at[2] - 36] : at, to, speed, num(e, 'useexactvelocity', 0) === 1, num(e, 'exactvelocitychoicetype', 0)) : [straight(w, mul(aimOf(keyOf(e, 'launchdirection') || '0 0 0'), speed), speed)];
}
const speedOf = (e: Entity, w: Flier) => num(e, w === 'player' ? 'playerspeed' : 'physicsspeed', 450);
/** How fast something must already move for a catapult with a threshold check to throw it. */
export interface Limit { who: Flier; /** The speed the thresholds are parts of. With a target this is the whole speed of the throw, which is more than the speed that was typed in. Without one the game uses the player speed, also for props. */ base: number; min: number; max: number; /** The least speed that can reach the target. Below it the game leaves the exact speed out. */ least: number | null; }
export function limits(e: Entity, box: Box, target: Vec3 | null, walls: Walls): Limit[] {
  if (box.min[0] > box.max[0] || !/catapult/i.test(classOf(e))) return []; const part = (k: string) => Math.max(0, Math.min(1, num(e, k, 0)));
  return lets(e).flatMap((who) => {
    const speed = speedOf(e, who); if (speed <= 0) return []; const at = standing(who, box, walls), base = target ? len(throws(e, who, at, target, speed)[0]) : speedOf(e, 'player');
    const d = target && sub(target, who === 'player' ? add(at, [0, 0, -4]) : at), far = d ? Math.hypot(d[0], d[1]) : 0, least = d && far >= 1e-3 ? Math.sqrt(G * (d[2] + Math.hypot(d[2], far))) : null;
    return [{ who, base, min: base * (1 - part('lowerthreshold')), max: base * (1 + part('upperthreshold')), least }];
  });
}

/** Every way a catapult or push trigger can throw a player or a prop that is in the middle of it. */
export function flights(e: Entity, box: Box, target: Vec3 | null, walls: Walls): Flight[] {
  if (box.min[0] > box.max[0]) return []; const flags = num(e, 'spawnflags', 1), out: Flight[] = [], cat = /catapult/i.test(classOf(e));
  for (const w of lets(e)) {
    const at = standing(w, box, walls);
    if (!cat) { const speed = num(e, 'speed', 40), dir = aimOf(keyOf(e, 'pushdir') || '0 0 0'); if (speed) out.push(fly(w, at, [0, 0, 0], walls, { inside: (p) => p.every((x, i) => x + HALF[w][i] > box.min[i] && x - HALF[w][i] < box.max[i]), dir, once: !!(flags & 128), speed: w === 'prop' && !(flags & 4096) && !(flags & 128) ? speed * 2.5 : speed })); continue; }
    const speed = speedOf(e, w); if (speed <= 0) continue; const l = throws(e, w, at, target, speed), pick = num(e, 'exactvelocitychoicetype', 0), exact = !!target && num(e, 'useexactvelocity', 0) === 1 && Math.abs(len(l[0]) - speed) < 0.01;
    l.forEach((v, i) => out.push({ ...fly(w, at, v, walls), other: i > 0, way: !exact ? undefined : l.length > 1 ? (i ? 1 : 2) : pick === 1 ? 1 : 2 }));
  }
  return out;
}
