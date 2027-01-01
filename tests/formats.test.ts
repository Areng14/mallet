import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { readDMX, writeDMX } from '../src/core/dmx';
import { addChild, addEffect, addPart, attr, childrenOf, copyEffect, dropEffect, dropPart, effectsIn, freeEffect, movePart, nameEffect, newFile, partsOf, playable, plays, setAttr, workOf } from '../src/core/effectedit';
import { ALWAYS, PARTS } from '../src/core/effectparts';
import { readPCF } from '../src/core/pcf';
import { addCue, copyCue, freeName, nameCue, openCues, removeCue, setCue, setWaves } from '../src/core/cuefile';
import { drop, fade, keep, lengthOf, loudest, mono, peak, readWave, writeWave } from '../src/core/wave';
import { packCaptions, readCaptions } from '../src/core/captions';
import { writeVPK } from '../src/core/vpkwrite';
import { crc32 } from '../src/core/bsp';
import { usesOf } from '../electron/project';

test('a new effect plays and comes back the same from its file', () => {
  const a = addEffect(newFile(), 'puff'), b = writeDMX(a.file), c = readDMX(b); expect(writeDMX(c)).toEqual(b); expect(playable(c)).toEqual(playable(a.file)); expect(playable(c)).toEqual(readPCF(b));
  for (const v of [2, 3, 4, 5]) { const f = { ...a.file, ver: v, head: `<!-- dmx encoding binary ${v} format pcf ${v === 2 ? 1 : 2} -->\n\0` }; expect(playable(readDMX(writeDMX(f)))).toEqual(playable(a.file)); }
});
test('parts are added, moved, changed and taken out', () => {
  let { file: f, at } = addEffect(newFile(), 'puff'); const n = f.els.length; f = addPart(f, at, 'operators', 'Radius Scale', PARTS.operators['Radius Scale'][2]); const p = partsOf(f, at, 'operators').at(-1)!; expect(workOf(f.els[p])).toBe('Radius Scale');
  f = movePart(f, at, 'operators', p, -1); expect(partsOf(f, at, 'operators').indexOf(p)).toBe(1); f = setAttr(f, p, 'RADIUS_end_scale', 3, 4); expect(f.els[p].at.filter((x) => /radius_end/i.test(x.key)).length).toBe(1); expect(playable(f)[0].operators[1].at.get('radius_end_scale')).toBe(4);
  f = setAttr(f, p, 'radius_end_scale', 3, null); expect(attr(f.els[p], 'radius_end_scale')).toBeUndefined(); f = dropPart(f, at, 'operators', p); expect(f.els.length).toBe(n);
});
test('effects are copied, joined, renamed and removed', () => {
  const a = addEffect(newFile(), 'a'), b = copyEffect(a.file, a.at, freeEffect(a.file, 'a')); let f = addChild(b.file, a.at, b.at); expect(childrenOf(f, a.at).map((c) => c.name)).toEqual(['a_2']); expect(plays(f, a.at, b.at)).toBe(true); expect(plays(f, b.at, a.at)).toBe(false);
  const own = partsOf(f, b.at, 'renderers')[0]; expect(own).not.toBe(partsOf(f, a.at, 'renderers')[0]); f = nameEffect(f, b.at, 'z'); expect(childrenOf(f, a.at)[0].name).toBe('z'); expect(playable(readDMX(writeDMX(f)))[0].kids).toEqual([{ name: 'z', delay: 0 }]);
  f = dropEffect(f, b.at); expect(effectsIn(f).length).toBe(1); expect(childrenOf(f, effectsIn(f)[0])).toEqual([]); expect(f.els.length).toBe(a.file.els.length);
});
test('broken effect files are turned down', () => { const b = writeDMX(addEffect(newFile(), 'a').file); for (let n = 0; n < b.length; n += 7) expect(() => readDMX(b.subarray(0, n))).toThrow(); });
test('every part starts with settings it knows', () => { for (const l of Object.values(PARTS)) for (const [n, [, all, start]] of Object.entries(l)) for (const [k, kind] of start) { const s = all.find((x) => x[0].toLowerCase() === k.toLowerCase()); expect([n, k, s?.[1]]).toEqual([n, k, kind]); } expect(ALWAYS.length).toBeGreaterThan(20); });

const T = '// mine\r\n"A.One"\r\n{\r\n\t"channel"\t"CHAN_AUTO" // why\r\n\t"volume"\t"0.5"\r\n\t"wave"\t"a/b.wav"\r\n}\r\n\r\nB.Two { channel CHAN_STATIC rndwave { wave "x.wav" wave ")y.wav" } operator_stacks { update_stack { import_stack "u" } } }\r\n';
test('sound scripts are read and changed in place', () => {
  const l = openCues(T)!; expect(l.map((c) => [c.name, c.waves, c.others])).toEqual([['A.One', ['a/b.wav'], []], ['B.Two', ['x.wav', ')y.wav'], ['operator_stacks']]]);
  expect(setCue(T, 0, 'Volume', '1')).toBe(T.replace('"0.5"', '"1"')); expect(setCue(T, 0, 'pitch', '90')).toBe(T.replace('"a/b.wav"\r\n', '"a/b.wav"\r\n\t"pitch"\t"90"\r\n')); expect(setCue(T, 0, 'volume', null)).toBe(T.replace('\t"volume"\t"0.5"\r\n', ''));
  expect(openCues(setCue(T, 1, 'pitch', 'x"}'))![1].values.at(-1)!.value).toBe('x}'); expect(openCues(setWaves(T, 0, ['1.wav', '2.wav']))![0].waves).toEqual(['1.wav', '2.wav']); const one = setWaves(T, 1, ['q.wav']); expect(openCues(one)![1].waves).toEqual(['q.wav']); expect(one).toContain('operator_stacks'); expect(setWaves(setWaves(T, 0, ['1.wav', '2.wav']), 0, ['a/b.wav'])).toBe(T);
});
test('sounds are added, copied, named and removed', () => {
  let t = addCue(T, 'C.New', ['n.wav']); expect(openCues(t)!.at(-1)).toMatchObject({ name: 'C.New', waves: ['n.wav'] }); t = copyCue(t, 0, freeName(openCues(t)!, 'A.One')); expect(openCues(t)!.map((c) => c.name)).toEqual(['A.One', 'A.One2', 'B.Two', 'C.New']); t = nameCue(t, 1, 'Z'); t = removeCue(t, 1); expect(openCues(t)!.length).toBe(3); expect(removeCue(addCue(T, 'C.New'), 2).trim()).toBe(T.trim()); expect(openCues(addCue('', 'X', ['a.wav']))!.length).toBe(1); expect(openCues('"A" {')).toBeNull(); expect(openCues('')).toEqual([]);
});

const tone = (n = 1000, ch = 2) => ({ rate: 44100, loop: 250 as number | null, channels: Array.from({ length: ch }, (_, c) => Float32Array.from({ length: n }, (_, i) => Math.round(Math.sin(i / 9) * 8000 * (c + 1)) / 32768)) });
test('sounds come back sample for sample', () => { const w = tone(), r = readWave(writeWave(w))!; expect(r.loop).toBe(250); expect(r.rate).toBe(44100); expect(r.channels).toEqual(w.channels); expect(readWave(writeWave({ ...w, loop: null }))!.loop).toBeNull(); expect(readWave(new Uint8Array(40))).toBeNull(); });
test('sounds are cut, faded and made louder', () => {
  const w = tone(); expect([lengthOf(keep(w, 200, 500)), keep(w, 200, 500).loop, keep(w, 300, 500).loop]).toEqual([300, 50, 0]); expect([lengthOf(drop(w, 100, 200)), drop(w, 100, 200).loop]).toEqual([900, 150]);
  const f = fade(w, 900, 1000, 'out'); expect(f.channels[0][999]).toBeCloseTo(0); expect(f.channels[0][500]).toBe(w.channels[0][500]); expect(peak(loudest(w))).toBeCloseTo(0.97); expect(mono(w).channels.length).toBe(1);
});
test('captions are packed where the game looks', () => {
  const t = '"lang"\n{\n"Language" "english"\n"Tokens"\n{\n"A.b" "<sfx>[Say \\"hi\\"]" // no\n"[english]A.b" "x"\n"c" "1"\n"C" "two"\n"d" "no" [$X360]\n}\n}', l = readCaptions(t); expect(l).toEqual([['A.b', '<sfx>[Say "hi"]'], ['C', 'two']]);
  const b = packCaptions(l), v = new DataView(b.buffer); expect([v.getUint32(8, true), v.getUint32(16, true), v.getUint32(20, true), b.length]).toEqual([1, 2, 512, 8704]); expect(v.getUint32(24, true)).toBe(crc32(new TextEncoder().encode('a.b'))); expect(() => readCaptions('"a" { }')).toThrow();
});
test('packages turn down names that clash', () => { const d = new Uint8Array([1]); expect(() => writeVPK([{ path: 'a/b.txt', data: d }, { path: 'A/B.txt', data: d }])).toThrow(); expect(writeVPK([{ path: 'a/b.txt', data: d }]).length).toBeGreaterThan(12); });
test('a map that names a sound or an effect uses its files', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'mallet-names-')), put = (p: string, d: string | Uint8Array) => { const f = path.join(root, p); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, d); };
  put('a.vmf', ''); put('scripts/my_sounds.txt', addCue('', 'My.Hum', [')my/hum.wav'])); put('sound/my/hum.wav', 'x'); put('sound/my/other.wav', 'x'); put('particles/mine.pcf', writeDMX(addEffect(newFile(), 'my_puff', 'my/puff').file)); put('materials/my/puff.vmt', ''); put('particles/rest.pcf', writeDMX(addEffect(newFile(), 'rest').file));
  const u = await usesOf({ root, name: 'a', map: path.join(root, 'a.vmf'), game: '' }, '"message" "my.hum"\n"effect_name" "MY_PUFF"\n', async () => null); rmSync(root, { recursive: true });
  expect([...u.here].sort()).toEqual(['materials/my/puff.vmt', 'particles/mine.pcf', 'scripts/my_sounds.txt', 'sound/my/hum.wav']);
});
