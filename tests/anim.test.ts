import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { P2CE } from './util';
import { findGames } from '../electron/games';
import { Content } from '../electron/content';
import { type AnimFile, bend, clipOf, filesOf } from '../src/core/anim';
import { poseOf, readMDL } from '../src/core/mdl';
import { readNotes } from '../src/core/sequences';

const flat = (m: number[][]) => m.flat();
describe.runIf(existsSync(P2CE))('animations of the game', () => {
  let c: Content; beforeAll(async () => { c = await Content.open((await findGames())[0]); }, 60000); afterAll(() => c.close());
  const files = async (k: string) => { const out: AnimFile[] = [], seen = new Set<string>(), take = async (f: string) => { const n = f.toLowerCase().replace(/\\/g, '/'); if (seen.has(n)) return; seen.add(n); const mdl = await c.read(n); if (!mdl) return; const x = filesOf(mdl); out.push({ mdl, ani: x.ani ? (await c.read(x.ani.toLowerCase().replace(/\\/g, '/'))) ?? null : null }); for (const i of x.includes) await take(i); }; await take(`models/${k}.mdl`); return out; };
  test('the door opens', async () => {
    const f = await files('props/portal_door_combined'), open = clipOf(f, 'OPEN')!, shut = clipOf(f, 'idleclose')!; expect(open.frames).toBeGreaterThan(5); expect(open.loop).toBe(false);
    const a = open.at(0)!, b = open.at(open.frames - 1)!, moved = (x: number[][], y: number[][]) => Math.max(...x.map((m, i) => Math.hypot(m[3] - y[i][3], m[7] - y[i][7], m[11] - y[i][11])));
    expect(moved(a, shut.at(0)!)).toBeLessThan(3); expect(moved(a, b)).toBeGreaterThan(20); expect(moved(open.at(1)!, open.at(1.5)!)).toBeLessThan(moved(a, b)); expect(clipOf(f, 'nothing like it')).toBeNull();
    const m = readMDL(f[0].mdl, await c.read('models/props/portal_door_combined.vvd'), await c.read('models/props/portal_door_combined.dx90.vtx'), b), g = m.meshes[0], pos = new Float32Array(g.pos.length), nor = new Float32Array(g.pos.length); bend(g.skin!, b, pos, nor); for (let i = 0; i < pos.length; i += 97) expect(pos[i]).toBeCloseTo(g.pos[i], 2);
  }, 30000);
  test('every animation reads, and the first agrees with the still pose', async () => {
    const names = c.list('models/', '.mdl').filter((n: string) => /^(props|anim_wp|npcs|elevator|props_|a4_)/.test(n)), pick = names.filter((_: string, i: number) => i % 23 === 0); let clips = 0, same = 0, empty = 0, longest = 0; const bad: string[] = [];
    for (const n of pick) {
      const k = n.replace(/^models\//, '').replace(/\.mdl$/, ''), f = await files(k); if (!f.length) continue; const l = f.flatMap((x) => readNotes(x.mdl).sequences).slice(0, 12), still = poseOf(f[0].mdl);
      l.forEach((s, i) => { const q = clipOf(f, s); if (!q) return; clips++; longest = Math.max(longest, q.frames); for (const t of [0, (q.frames - 1) * 0.37, q.frames - 1]) { const p = q.at(t); if (!p) { empty++; continue; } if (p.some((m) => Math.abs(Math.hypot(m[0], m[4], m[8]) - 1) > 0.05)) bad.push(`${k} ${s} ${t}`); } if (!i && still) { const p = q.at(0); if (p) { same++; flat(p).forEach((v, j) => { if (Math.abs(v - flat(still)[j]) > 0.02) bad.push(`${k} first ${j} ${v} ${flat(still)[j]}`); }); } } });
    }
    console.log(JSON.stringify({ models: pick.length, clips, same, empty, longest, bad: bad.length })); expect(bad.slice(0, 5)).toEqual([]); expect(clips).toBeGreaterThan(50); expect(empty / clips).toBeLessThan(0.05);
  }, 60000);
});
