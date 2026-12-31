import { expect, test } from 'vitest';
import { readADPCM, readCues, soundFile } from '../src/core/sound';
import { readVMT } from '../src/core/vmt';

test('sound scripts give the files behind a name', () => {
  const m = readCues('"World.Power" { "channel" "CHAN_AUTO" "volume" "0.4,0.6" "pitch" "PITCH_LOW" "rndwave" { "wave" ")world/a.wav" "wave" "*world\\b.wav" } } "Music.X" { "volume" "VOL_NORM" "wave" "#music/x.mp3" }');
  expect(m.get('world.power')).toEqual({ waves: [')world/a.wav', '*world\\b.wav'], volume: 0.5, pitch: 95 });
  expect(m.get('music.x')!.waves.map(soundFile)).toEqual(['music/x.mp3']);
  expect(soundFile('*world\\b.wav')).toBe('world/b.wav');
});
test('packed wave files unpack', () => {
  const b = new Uint8Array(12 + 8 + 50 + 8 + 9), v = new DataView(b.buffer), w = (o: number, s: string) => [...s].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
  w(0, 'RIFF'); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 50, true); v.setUint16(20, 2, true); v.setUint16(22, 1, true); v.setUint32(24, 22050, true); v.setUint16(32, 9, true); v.setUint16(38, 6, true); v.setUint16(40, 7, true);
  [[256, 0], [512, -256], [0, 0], [192, 64], [240, 0], [460, -208], [392, -232]].forEach(([p, q], i) => { v.setInt16(42 + i * 4, p, true); v.setInt16(44 + i * 4, q, true); });
  w(70, 'data'); v.setUint32(74, 9, true); v.setInt16(79, 16, true); v.setInt16(81, 200, true); v.setInt16(83, 100, true); b[85] = 0x10; b[86] = 0xf0;
  const r = readADPCM(b)!;
  expect(r.rate).toBe(22050);
  expect([...r.channels[0]].map((x) => Math.round(x * 32768))).toEqual([100, 200, 216, 216, 200, 200]);
  expect(readADPCM(new Uint8Array(40))).toBeNull();
});
test('only editor surfaces count as tools', async () => {
  const t = async (s: string) => (await readVMT(`"LightmappedGeneric" { ${s} }`, async () => null)).tool;
  expect(await t('"%compilepassbullets" 1')).toBe(false); expect(await t('"%compilewater" 1')).toBe(false);
  expect(await t('"%compiletrigger" 1')).toBe(true); expect(await t('"%compilePlayerClip" 1')).toBe(true); expect(await t('"%compilenodraw" 1')).toBe(true);
});
