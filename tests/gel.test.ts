import { expect, test } from 'vitest';
import { newEntity } from '../src/core/doc';
import { coat, type Mark, type Spray, spray } from '../src/core/gel';
import { aimed, flights, fly, limits } from '../src/core/launch';
import { looksOf } from '../src/core/looks';
import { Blobs, SKIN } from '../src/core/blobs';
import { cross, dot, sub, type Vec3 } from '../src/core/math';
import { buildShape } from '../src/core/shapes';
import { geoOf } from '../src/core/solid';
import { type Wall, wallOf, Walls } from '../src/core/sweep';

const box = (min: Vec3, max: Vec3, mat = 'WALL'): Wall => { const s = buildShape('box', { min, max }, { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, mat)[0], g = geoOf(s); return wallOf(g.planes, g.faces, s.sides); };
const FLOOR = box([-2000, -2000, -16], [2000, 2000, 0]), room = (...l: Wall[]) => new Walls([FLOOR, ...l]);
const S: Spray = { at: [0, 0, 300], dir: [0, 0, -1], kind: 0, rate: 20, most: 250, speed: [100, 100], spread: 0, angle: 8, streaks: 0, streakTime: [0.2, 0.5], streakSlow: [500, 1000], silent: false, dry: false };
test('a box stops where its side meets the brush, not its middle', () => {
  const w = room(box([100, -50, 0], [120, 50, 200])); const h = w.sweep([0, 0, 60], [200, 0, 60], [16, 16, 36])!;
  expect(h.p[0]).toBeCloseTo(84, 0); expect(h.n).toEqual([-1, 0, 0]); expect(w.sweep([0, 0, 60], [200, 0, 60])!.p[0]).toBeCloseTo(100, 0); expect(w.sweep([0, 70, 60], [200, 70, 60], [16, 16, 36])).toBeNull(); expect(w.sweep([0, 60, 60], [200, 60, 60], [16, 16, 36])).not.toBeNull();
  expect(w.sweep([110, 0, 100], [300, 0, 100])).toBeNull();
});
test('gel falls below its sprayer and paints there', () => {
  const r = spray(S, room()); expect(r.marks.length).toBe(r.drops.length); for (const m of r.marks) { expect(m.p[2]).toBeCloseTo(0, 0); expect(Math.hypot(m.p[0], m.p[1])).toBeLessThan(60); }
  // 300 units at 100 to start with and 600 of gravity.
  expect(r.drops[0].life).toBeGreaterThan(0.8); expect(r.drops[0].life).toBeLessThan(0.9); expect(spray(S, room())).toEqual(r);
  expect(spray({ ...S, dry: true }, room()).marks).toEqual([]); const clean = box([-100, -100, 100], [100, 100, 120]); clean.cleans = true; expect(spray(S, room(clean)).marks).toEqual([]);
  const flat = { ...S, dir: [0.96, 0, -0.28] as Vec3, speed: [900, 900] as [number, number] }; expect(spray({ ...flat, streaks: 100 }, room()).marks.length).toBeGreaterThan(spray(flat, room()).marks.length * 2);
});
test('paint reaches around a corner, not through a wall, and not onto what refuses it', () => {
  const m: Mark[] = Array.from({ length: 4 }, () => ({ p: [80, 0, 0], n: [0, 0, 1], r: 60, kind: 2 })), w = room(box([100, -200, 0], [116, 200, 300]), box([117, -200, 0], [130, 200, 300], 'BEHIND'));
  const c = coat(m, w, () => true), wall = c.filter((x) => x.n[2] === 0); expect(c.some((x) => x.n[2] === 1)).toBe(true); expect(wall.length).toBe(1); expect(wall[0].n[0]).toBe(-1); expect(Math.max(...wall[0].cover.filter((_, i) => i % 4 === 1))).toBeGreaterThan(0.5); expect(Math.max(...wall[0].cover.filter((_, i) => i % 4 !== 1))).toBe(0);
  expect(coat(m, w, () => false)).toEqual([]); const wiped = coat([...m, ...m.map((x) => ({ ...x, kind: 4 })), ...m.map((x) => ({ ...x, kind: 4 }))], w, () => true); expect(Math.max(...wiped.flatMap((x) => [...x.cover]))).toBeLessThan(0.3);
});
test('a catapult hits its target, with the plain way and both exact ones', () => {
  const at: Vec3 = [0, 0, 18.1], to: Vec3 = [600, 0, 200]; for (const v of [...aimed(at, to, 450, false, 0), ...aimed(at, to, 900, true, 0)]) { const f = fly('prop', at, v, new Walls([])), near = Math.min(...f.path.map((p) => Math.hypot(p[0] - to[0], p[1] - to[1], p[2] - to[2]))); expect(near).toBeLessThan(18); }
  const two = aimed(at, to, 900, true, 0); expect(two.length).toBe(2); for (const v of two) expect(Math.hypot(...v)).toBeCloseTo(900, 3); expect(two[0][2]).toBeLessThan(two[1][2]); expect(aimed(at, to, 900, true, 1)[0]).toEqual(two[1]); expect(aimed(at, to, 100, true, 0)).toEqual(aimed(at, to, 100, false, 0));
});
test('a trigger throws what its flags let in', () => {
  const e = (k: Record<string, string>) => newEntity(Object.entries({ classname: 'trigger_catapult', spawnflags: '9', playerspeed: '500', physicsspeed: '400', launchdirection: '-45 0 0', ...k })), b = { min: [-32, -32, 0] as Vec3, max: [32, 32, 32] as Vec3 };
  const f = flights(e({}), b, null, room()); expect(f.map((x) => x.who)).toEqual(['player', 'prop']); expect(f.every((x) => x.lands)).toBe(true); expect(f[0].path[0][2]).toBeCloseTo(36.1, 1); expect(f[0].path.at(-1)![0]).toBeGreaterThan(380); expect(f[0].path.at(-1)![0]).toBeLessThan(430);
  expect(flights(e({ spawnflags: '8' }), b, null, room()).map((x) => x.who)).toEqual(['prop']);
  const push = (k: Record<string, string>) => flights(e({ classname: 'trigger_push', spawnflags: '1', speed: '1200', pushdir: '-90 0 0', ...k }), { min: [-32, -32, 0], max: [32, 32, 200] }, null, room())[0]; expect(Math.max(...push({}).path.map((p) => p[2]))).toBeGreaterThan(230); expect(Math.max(...push({ speed: '300' }).path.map((p) => p[2]))).toBeLessThan(40);
});
test('things fly and slide the way the game moves them', () => {
  const none = new Walls([]), up = (f: { path: Vec3[] }) => Math.max(...f.path.map((p) => p[2])), v: Vec3 = [300, 0, 450];
  // A player follows the exact curve. A prop gets each tick of gravity before it moves, so it runs half a tick of it lower.
  const a = fly('player', [0, 0, 0], v, none).path[60], b = fly('prop', [0, 0, 0], v, none).path[60]; expect(a[0]).toBeCloseTo(300, 6); expect(a[2]).toBeCloseTo(450 - 300, 6); expect(b[2]).toBeCloseTo(450 - 300 - 5, 6);
  const e = (k: Record<string, string>) => newEntity(Object.entries({ classname: 'trigger_catapult', spawnflags: '9', playerspeed: '400', physicsspeed: '400', launchdirection: '-90 0 0', ...k })), b0 = { min: [-32, -32, 0] as Vec3, max: [32, 32, 32] as Vec3 };
  // Straight up without a target, a player gets half as much again: 600 climbs 300, and 400 climbs 133.
  const [man, prop] = flights(e({}), b0, null, room()); expect(up(man) - 36.1).toBeCloseTo(300, 0); expect(up(prop) - 18.1).toBeGreaterThan(128); expect(up(prop) - 18.1).toBeLessThan(134);
  const push = (k: Record<string, string>) => flights(e({ classname: 'trigger_push', pushdir: '0 0 0', ...k }), { min: [-32, -32, 0], max: [96, 32, 64] }, null, room()), end = (k: Record<string, string>, i: number) => push(k)[i].path.at(-1)![0];
  // Carried at 400 until it leaves at 112, then braked: from 400 down to 100 at 4 a second gives 75, and the last 100 gives 12.
  expect(end({ speed: '400' }, 0)).toBeGreaterThan(112 + 75); expect(end({ speed: '400' }, 0)).toBeLessThan(112 + 100); expect(push({ speed: '400' })[0].lands).toBe(true);
  // A cube is pushed 2.5 times as hard, but 100 is not enough to get it over the floor's grip. Without weight it is, from 384 on.
  expect(end({ speed: '100' }, 1)).toBeLessThan(33); expect(end({ speed: '300' }, 1)).toBeGreaterThan(114); expect(end({ speed: '300', spawnflags: '4104' }, 0)).toBeLessThan(33); expect(end({ speed: '500', spawnflags: '4104' }, 0)).toBeGreaterThan(100);
  // One shove upwards at 600 climbs 300 for a player, and the damping takes a little from a cube.
  const once = push({ speed: '600', pushdir: '-90 0 0', spawnflags: '137' }); expect(up(once[0]) - 36.1).toBeCloseTo(300, 0); expect(up(once[1]) - 18.1).toBeGreaterThan(275); expect(up(once[1]) - 18.1).toBeLessThan(296);
});
test('a catapult lets in the speeds the game lets in', () => {
  const e = (k: Record<string, string>) => newEntity(Object.entries({ classname: 'trigger_catapult', spawnflags: '9', playerspeed: '500', physicsspeed: '400', launchdirection: '0 0 0', usethresholdcheck: '1', lowerthreshold: '0.2', upperthreshold: '0.3', ...k })), b = { min: [-32, -32, 0] as Vec3, max: [32, 32, 32] as Vec3 }, to: Vec3 = [600, 0, 100], w = room();
  // With a target, the limits are parts of the whole speed of the throw, the upward speed the game adds included.
  const [man, prop] = limits(e({}), b, to, w), f = flights(e({}), b, to, w); expect(man.base).toBeGreaterThan(550); expect(man.base).toBeCloseTo(f[0].speeds[0], 6); expect(prop.base).toBeCloseTo(f[1].speeds[0], 6); expect(man.min).toBeCloseTo(man.base * 0.8, 6); expect(man.max).toBeCloseTo(man.base * 1.3, 6);
  // Without one, the game measures props against the player speed too.
  expect(limits(e({}), b, null, w).map((x) => [x.min, x.max])).toEqual([[400, 650], [400, 650]]);
  // The least speed that reaches the target: a little less finds no exact way.
  const least = man.least!; expect(aimed([0, 0, 0.1], [600, 0, 68], least + 0.5, true, 0).length).toBe(2); expect(aimed([0, 0, 0.1], [600, 0, 68], least - 0.5, true, 0).length).toBe(1);
});
test('each exact solution says which one it is', () => {
  const ways = (k: Record<string, string>) => flights(newEntity(Object.entries({ classname: 'trigger_catapult', spawnflags: '1', playerspeed: '900', useexactvelocity: '1', ...k })), { min: [-32, -32, 0], max: [32, 32, 32] }, [600, 0, 100], room()), top = (f: { path: Vec3[] }) => Math.max(...f.path.map((p) => p[2]));
  const both = ways({}); expect(both.map((f) => f.way)).toEqual([2, 1]); expect(top(both[1])).toBeGreaterThan(top(both[0]));
  for (const n of [1, 2]) { const f = ways({ exactvelocitychoicetype: String(n) }); expect(f.map((x) => x.way)).toEqual([n]); expect(f[0].path).toEqual(both.find((x) => x.way === n)!.path); }
  expect(ways({ useexactvelocity: '0' })[0].way).toBeUndefined(); expect(ways({ playerspeed: '100' })[0].way).toBeUndefined();
});
test('a sprayer reads its settings', () => {
  const e = newEntity([['classname', 'info_paint_sprayer'], ['origin', '1 2 3'], ['angles', '90 0 0'], ['painttype', '2'], ['start_active', '1'], ['min_speed', '300'], ['max_speed', '200']]), l = looksOf(e, () => [1, 2, 3], () => undefined)[0];
  expect(l).toMatchObject({ k: 'gel', runs: true, at: [1, 2, 3], kind: 2, speed: [200, 300], rate: 20, angle: 8 }); if (l.k === 'gel') expect(l.dir[2]).toBeCloseTo(-1);
});
const closed = (b: Blobs) => { const edges = new Map<string, number>(); for (let i = 0; i < b.count; i += 3) for (const [x, y] of [[0, 1], [1, 2], [2, 0]]) { const p = b.index[i + x], q = b.index[i + y], k = p < q ? `${p},${q}` : `${q},${p}`; edges.set(k, (edges.get(k) ?? 0) + (p < q ? 1 : -1)); } return edges.size > 0 && [...edges.values()].every((v) => v === 0); };
const parts = (b: Blobs) => { const to = Array.from({ length: b.points }, (_, i) => i), top = (i: number): number => (to[i] === i ? i : (to[i] = top(to[i]))); for (let i = 0; i < b.count; i += 3) { to[top(b.index[i])] = top(b.index[i + 1]); to[top(b.index[i])] = top(b.index[i + 2]); } return new Set(to.map((_, i) => top(i))).size; };
test('drops melt together when they are close, in one closed skin that faces out', () => {
  const b = new Blobs(); b.build(new Float32Array([5, 3, 1, 1]), 1); expect(closed(b)).toBe(true); expect(parts(b)).toBe(1); for (let i = 0; i < b.points; i++) { const d = [0, 1, 2].map((k) => b.position[i * 3 + k] - [5, 3, 1][k]), r = Math.hypot(...d); expect(r).toBeGreaterThan(SKIN - 2); expect(r).toBeLessThan(SKIN + 1); expect(d.reduce((s, x, k) => s + x * b.normal[i * 3 + k], 0) / r).toBeGreaterThan(0.9); }
  const [p, q, r] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => b.position[b.index[k] * 3 + j]) as Vec3), n = cross(sub(q, p), sub(r, p)); expect(dot(n, sub(p, [5, 3, 1]))).toBeGreaterThan(0);
  b.build(new Float32Array([0, 0, 0, 1, 20, 0, 0, 1]), 2); expect(parts(b)).toBe(1); expect(closed(b)).toBe(true); b.build(new Float32Array([0, 0, 0, 1, 60, 0, 0, 1]), 2); expect(parts(b)).toBe(2); b.build(new Float32Array([0, 0, 0, 0]), 1); expect(b.count).toBe(0);
  const all = new Float32Array(1000); for (let i = 0; i < 250; i++) all.set([(i * 37) % 300, (i * 53) % 300, i * 4, 0.7 + (i % 4) / 10], i * 4); b.build(all, 250); const t = performance.now(); for (let i = 0; i < 10; i++) b.build(all, 250); console.log('250 drops, ms each', (performance.now() - t) / 10, 'points', b.points); expect(closed(b)).toBe(true);
});
