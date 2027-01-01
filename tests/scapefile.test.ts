import { expect, test } from 'vitest';
import { openCues, setCue, setWaves } from '../src/core/cuefile';
import { addPart, addScape, mixed, openScapes, placeOf, placeText, readScapes, removePart, scapeOf, setPart, setPartWaves } from '../src/core/scapefile';

const FILE = `// Mine
"Hall.Big"
{
	"dsp"	"1"

	"playlooping" // hum
	{
		"volume"	"0.5"
		"wave"		"ambient/hum.wav"
		"pitch"		"90"
	}
	"playsoundscape"
	{
		"name"	"Hall.Drips"
		"volume"	"0.5"
	}
}

"Hall.Drips"
{
	"playrandom"
	{
		"time"	"2, 4"
		"volume"	"0.4, 0.8"
		"pitch"	"100"
		"position"	"random"
		"rndwave"
		{
			"wave"	"water/a.wav"
			"wave"	"water/b.wav"
		}
	}
	"playsoundscape"
	{
		"name" "hall.big"
	}
}
`;
test('a soundscape is read with its parts', () => {
  const l = openScapes(FILE)!; expect(l.map((c) => [c.name, c.parts.map((p) => p.name)])).toEqual([['Hall.Big', ['playlooping', 'playsoundscape']], ['Hall.Drips', ['playrandom', 'playsoundscape']]]);
  const m = readScapes(FILE); expect(m.get('hall.big')!.loops).toEqual([{ wave: 'ambient/hum.wav', volume: 0.5, pitch: 90 }]);
  // The two bring in each other, which must not go on forever.
  const all = mixed(m.get('hall.big')!, (n) => m.get(n.toLowerCase())); expect(all.loops.length).toBe(1); expect(all.randoms[0]).toMatchObject({ volume: [0.2, 0.4], time: [2, 4], around: true });
  const lost: string[] = []; mixed({ ...m.get('hall.big')!, scapes: [{ name: 'Nope', volume: 1 }] }, () => undefined, lost); expect(lost).toEqual(['Nope']);
});
test('changes leave the rest of the file as it was', () => {
  const t = setPart(FILE, 0, 0, 'volume', '0.7'); expect(t).toBe(FILE.replace('"0.5"', '"0.7"'));
  expect(setPart(FILE, 0, 0, 'origin', '1, 2, 3;')).toBe(FILE.replace('\t\t"pitch"\t\t"90"\n', '\t\t"pitch"\t\t"90"\n\t\t"origin"\t"1, 2, 3;"\n'));
  expect(setPart(setPart(FILE, 0, 0, 'origin', 'x'), 0, 0, 'origin', null)).toBe(FILE);
  expect(openScapes(removePart(FILE, 0, 0))![0].parts.map((p) => p.name)).toEqual(['playsoundscape']); expect(setCue(FILE, 0, 'dsp', '0')).toContain('"dsp"\t"0"');
  // One random sound stays in a list, which is where the game looks for it.
  const one = setPartWaves(FILE, 1, 0, ['c.wav']); expect(one).toContain('\t\t"rndwave"\n\t\t{\n\t\t\t"wave"\t"c.wav"\n\t\t}'); expect(scapeOf(openScapes(one)![1]).randoms[0].waves).toEqual(['c.wav']);
});
test('new soundscapes and parts can be read back', () => {
  let t = addScape('', 'A.B'), k: number; [t, k] = addPart(t, 0, 'playlooping', 'a.wav'); expect(k).toBe(0); [t, k] = addPart(t, 0, 'playrandom', 'b.wav'); expect(k).toBe(1); [t, k] = addPart(t, 0, 'playsoundscape', 'C'); expect(k).toBe(2);
  t = addScape(t, 'D'); const s = scapeOf(openScapes(t)![0]); expect([s.loops[0].wave, s.randoms[0].waves, s.scapes[0].name]).toEqual(['a.wav', ['b.wav'], 'C']); expect(openScapes(t)!.length).toBe(2); expect(t).not.toMatch(/[^\r]\n/);
  expect(placeOf(placeText([1.234, -5, 6]))).toEqual([1.23, -5, 6]); expect(placeOf('672.29284,7 -63.2, 896.03;')[0]).toBe(672.29284);
});
test('sound scripts are still written as before', () => { const t = setWaves('"a"\n{\n\t"wave"\t"x.wav"\n}\n', 0, ['x.wav', 'y.wav']); expect(t).toBe('"a"\n{\n\t"rndwave"\n\t{\n\t\t"wave"\t"x.wav"\n\t\t"wave"\t"y.wav"\n\t}\n}\n'); expect(openCues(t)![0].waves.length).toBe(2); });
