import { expect, test } from 'vitest';
import { splitArgs } from '../src/core/args';
import { type CompilePrefs, fillIn, isPreset, lightOf, LIGHTS, lookFor, losesWork, moveStep, orderOf, ownStyle, type OwnStep, pickLight, presetOf, setupOf, STYLE, styleOf, usePreset } from '../src/core/expert';

const base: CompilePrefs = { vis: 'fast', light: 'fast', hdr: true, run: true, onlyEnts: false }, own = (id: string, at: OwnStep['at']): OwnStep => ({ id, name: id, exe: `C:/${id}.exe`, args: '', at, on: true });
const ids = (c: Pick<CompilePrefs, 'own' | 'gone'>) => orderOf(c).map((x) => (typeof x === 'string' ? x : x.id)).join(' ');

test('own steps run where they are listed and can be moved everywhere but past the game', () => {
  let c: Pick<CompilePrefs, 'own' | 'gone'> = { own: [own('a', 'light'), own('b', 'light')] }; expect(ids(c)).toBe('geo addons vis light a b pack game');
  const go = (id: string, by: -1 | 1) => { const o = moveStep(c, id, by); if (o) c = { ...c, own: o }; return !!o; };
  go('b', -1); expect(ids(c)).toBe('geo addons vis light b a pack game'); go('b', -1); expect(ids(c)).toBe('geo addons vis b light a pack game');
  go('a', 1); expect(ids(c)).toBe('geo addons vis b light pack a game'); expect(go('a', 1)).toBe(false);
  c = { ...c, gone: ['addons', 'vis'] }; expect(ids(c)).toBe('geo b light pack a game'); go('b', -1); expect(ids(c)).toBe('b geo light pack a game'); expect(go('b', -1)).toBe(false);
});
test('presets keep steps and programs, and tell when they were changed', () => {
  const mine: CompilePrefs = { ...base, own: [own('a', 'vis')], tools: { vrad: 'C:/x.exe' }, here: true }, saved = [{ name: 'Mine', set: setupOf(mine) }];
  expect(presetOf(base, [])).toEqual({ name: 'Fast', changed: false }); expect(presetOf(mine, saved)).toMatchObject({ name: 'Mine', changed: false });
  const full = usePreset(mine, 'Full', saved); expect(full.own).toHaveLength(1); expect(full.tools?.vrad).toBe('C:/x.exe'); expect(full.light).toBe('full');
  const back = usePreset({ ...base, here: false, part: true }, 'Mine', saved); expect(presetOf(back, saved)).toMatchObject({ name: 'Mine', changed: false }); expect(back.part).toBe(true); expect(back.here).toBe(false);
  expect(presetOf({ ...back, hdr: false }, saved)).toMatchObject({ name: 'Mine', changed: true });
  expect(losesWork(back, 'Mine', saved)).toBe(false); expect(losesWork({ ...back, own: [] }, 'Mine', saved)).toBe(true); expect(losesWork(full, 'Ultra', saved)).toBe(false);
  expect(presetOf(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(saved)))).toMatchObject({ name: 'Mine', changed: false });
});
test('names in options become paths, and paths with spaces stay whole', () => {
  const p = { base: 'C:\\my maps\\a', name: 'a', maps: 'C:\\g\\portal2\\maps', game: 'C:\\g\\portal2', root: 'C:\\g' };
  expect(splitArgs('-x $path\\$file.bsp $gamedir "$bspdir\\$file.bsp" $FILE.$ext').map((s) => fillIn(s, p))).toEqual(['-x', 'C:\\my maps\\a.bsp', 'C:\\g\\portal2', 'C:\\g\\portal2\\maps\\a.bsp', 'a.vmf']);
});
test('light comes in a Valve and a Mallet look, and Mallet is the default', () => {
  expect([lightOf('fast'), lightOf('full'), lightOf('best'), lightOf('best', 'valve'), lightOf('off')]).toEqual(['fast', 'full mallet', 'best mallet', 'best valve', 'off']);
  for (const [v] of LIGHTS) { const p = pickLight(v); expect(lightOf(p.light, p.look)).toBe(v); }
  expect(pickLight('off')).toEqual({ light: 'off' }); expect([lookFor('fast'), lookFor('full')]).toEqual(['valve', 'mallet']);
  const mine = { ...base, light: 'full' }, saved = [{ name: 'Old', set: setupOf(mine) }]; delete saved[0].set.look;
  expect(isPreset(mine, saved[0])).toBe(true); expect(isPreset({ ...mine, look: 'valve' }, saved[0])).toBe(false); expect(usePreset({ ...mine, look: 'valve' }, 'Ultra', []).look).toBe('valve');
});

test("Mallet's style stays within its limits, goes with a preset, and is left out while it is the usual one", () => {
  expect(styleOf()).toEqual(STYLE); expect(styleOf({ shine: 900, glow: -5, color: NaN })).toEqual({ ...STYLE, shine: 200, glow: 0 }); expect(ownStyle(STYLE)).toBeUndefined(); expect(ownStyle({ glow: 50 })).toEqual({ ...STYLE, glow: 50 });
  const c = { ...base, style: { shine: 40 } }, saved = [{ name: 'Soft', set: setupOf(c) }]; expect(isPreset(c, saved[0])).toBe(true); expect(isPreset(base, saved[0])).toBe(false); expect(usePreset(base, 'Soft', saved).style?.shine).toBe(40);
  const old = setupOf(base); delete old.style; expect(isPreset(base, { name: 'Old', set: old })).toBe(true);
});
