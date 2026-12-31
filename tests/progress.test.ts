import { expect, test } from 'vitest';
import { keepTimes, leftText, Progress, timesOf } from '../src/core/progress';

const job = { vis: 'full', light: 'full', hdr: true, onlyEnts: false };
/** Plays a compile and returns what it showed each second. */
function play(p: Progress, steps: [string, number][], line?: string) {
  let t = 0; const seen: { part: number; left: number | null }[] = [];
  for (const [name, secs] of steps) { p.stage(name, t); for (let i = 0; i < secs; i++) seen.push(p.at(t++)); }
  if (line) p.line(line);
  return { seen, times: p.finish(t) };
}
const RUN: [string, number][] = [['Looking for changes', 1], ['Preparing the map', 2], ['Building geometry', 10], ['Working out visibility', 20], ['Lighting', 5], ['Lighting, 50%', 5], ['Drawing reflections', 4], ['Packing custom files', 3]];

test('never goes back or claims to be done', () => {
  const { seen } = play(new Progress(job), [...RUN.slice(0, 3), ['Preparing the map', 3], ['Building geometry', 30], ...RUN.slice(3), ['Starting the game', 2]]);
  seen.forEach((s, i) => { expect(s.part).toBeLessThan(1); if (i) expect(s.part).toBeGreaterThanOrEqual(seen[i - 1].part); expect(s.left).toBeNull(); });
});
test('the second compile knows the time left', () => {
  const { times } = play(new Progress(job), RUN), { seen } = play(new Progress(job, times), RUN);
  expect(times['Running HammerAddons']).toBe(0);
  expect(seen[0].left).toBeCloseTo(50); expect(seen[25].left).toBeCloseTo(25); expect(seen[25].part).toBeCloseTo(0.5);
});
test('reused steps keep their old time and are jumped over', () => {
  const { times } = play(new Progress(job), RUN), quick = RUN.map(([n, s]): [string, number] => [n, /vis|Light/.test(n) ? 0 : s]).filter(([n]) => n !== 'Drawing reflections'), r = play(new Progress(job, times), quick, 'Reused from the last compile: visibility and lighting.');
  expect(r.times).toEqual(times); expect(r.seen.at(-1)!.part).toBeGreaterThan(0.9);
});
test('a map reused whole changes nothing', () => { const old = { 'Building geometry': 9 }; expect(play(new Progress(job, old), [['Looking for changes', 1], ['Starting the game', 1]]).times).toEqual(old); });
test('other settings have times of their own', () => { const { times } = play(new Progress(job), RUN); expect(new Progress({ ...job, light: 'best' }, times).at(0).left).toBeNull(); });
test('time in words', () => expect([null, 2, 38, 57, 70, 150].map(leftText)).toEqual(['', 'A few seconds left', 'About 40 seconds left', 'About 55 seconds left', 'About a minute left', 'About 3 minutes left']));
test('times are kept for each map', () => {
  let kept: string | null = 'broken'; const shelf = { getItem: () => kept, setItem: (_: string, v: string) => { kept = v; } };
  keepTimes('A.vmf', { x: 1 }, shelf); keepTimes('b.vmf', { x: 2 }, shelf); expect(timesOf('a.VMF', shelf)).toEqual({ x: 1 }); expect(timesOf('c.vmf', shelf)).toEqual({});
});
