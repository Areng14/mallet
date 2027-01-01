import { expect, test } from 'vitest';
import { readScene, sceneFile, spoken } from '../src/core/scene';

test('reads who says what and when, in order', () => {
  const s = readScene(`// Choreo version 1
event gesture "global" { time 0 9 param "ignored" }
actor "@glados"
{
  channel "audio"
  {
    event speak "second" { time 2.5 4.0 param "glados.two" fixedlength }
    event speak "first"
    {
      time -0.1 2.0
      param "glados.one"
      event_ramp { 0.5 1.0 }
      tags { "time" 0.5 }
    }
    event expression "x" { time 0 1 param "not.said" }
  }
}
actor "player" { channel "c" { event speak "" { time 5 6 param "me.too" } } }
fps 60`);
  expect(s.lines).toEqual([{ at: -0.1, end: 2, sound: 'glados.one', actor: '@glados' }, { at: 2.5, end: 4, sound: 'glados.two', actor: '@glados' }, { at: 5, end: 6, sound: 'me.too', actor: 'player' }]);
  expect(s.actors).toEqual(['@glados', 'player']); expect(readScene('')).toEqual({ lines: [], actors: [] });
});
test('finds the file of a scene by any way to write it', () => {
  for (const n of ['scenes/npc/a.vcd', 'npc\\A', '/Scenes//npc/a.VCD', ' npc/a.vcd ']) expect(sceneFile(n)).toBe('scenes/npc/a.vcd'); expect(sceneFile('')).toBe('');
});
test('takes the marks out of a caption', () => { expect(spoken('<clr:1,2,3><len:4>GLaDOS: Hi.<cr>Bye <I>now<I>.')).toBe('GLaDOS: Hi. Bye now.'); });
