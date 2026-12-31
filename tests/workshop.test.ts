import { expect, test } from 'vitest';
import type { Bsp } from '../src/core/bsp';
import { LUMP, packPak } from '../src/core/bsp';
import { editOf, fresh, itemFor, jobOf, missing, ownTags, tagsOf, titleOf, type WorkshopItem, withTags } from '../src/core/workshop';

const item = (p: Partial<WorkshopItem> = {}): WorkshopItem => ({ id: '5', title: 'A', description: 'd', visible: 0, tags: ['Singleplayer', 'Turret'], file: 'mymaps/sp_a.bsp', size: 1, updated: 1, picture: '', ...p });
const bsp = (ents: string, files: string[]): Bsp => { const lumps = Array.from({ length: 64 }, () => ({ data: new Uint8Array(), version: 0, fourCC: 0, at: 0, pad: new Uint8Array() })); lumps[LUMP.ENTITIES].data = new TextEncoder().encode(ents); lumps[LUMP.PAKFILE].data = packPak(files.map((name) => ({ name, data: new Uint8Array([1]) }))) as Uint8Array<ArrayBuffer>; return { version: 21, revision: 1, lumps, tail: new Uint8Array() }; };

test('tags come from what is in the map', () => {
  expect(tagsOf(bsp('{\n"classname" "worldspawn"\n}\n{\n"classname" "info_paint_sprayer"\n"PaintType" "2"\n}\n{\n"classname" "npc_portal_turret_floor"\n}\n', ['materials/maps/sp_a/c0_0_0.vtf']))).toEqual(['Singleplayer', 'Speed Gel', 'Turret']);
  expect(tagsOf(bsp('{\n"classname" "info_coop_spawn"\n}\n', ['materials/my/wall.vmt']))).toEqual(['Cooperative', 'Custom Visuals']);
});
test('an update sends only what is different', () => {
  const i = item(), d = editOf(i, false); expect(missing(d, i, true)).toBe('Nothing has changed yet.'); expect(jobOf({ ...d, tags: ['Turret', 'Singleplayer'] }, i)).toEqual({ id: '5', map: false, picture: null, note: '' });
  expect(jobOf({ ...d, title: ' B ', visible: 2, note: ' x ' }, i)).toEqual({ id: '5', map: false, picture: null, note: 'x', title: 'B', visible: 2 }); expect(missing({ ...d, map: true }, i, true)).toBeNull(); expect(missing({ ...d, map: true }, i, false)).toBe('Compile the map first.');
});
test('a new map needs a title, a compile and a picture', () => {
  const d = fresh('My map', ['Singleplayer']); expect(missing(d, null, false)).toBe('Compile the map first.'); expect(missing(d, null, true)).toBe('Add a picture.'); expect(missing({ ...d, picture: 'x', title: ' ' }, null, true)).toBe('Give the map a title.'); expect(missing({ ...d, picture: 'x', title: 'ü'.repeat(65) }, null, true)).toContain('too long'); expect(missing({ ...d, picture: 'x' }, null, true)).toBeNull();
  expect(jobOf({ ...d, map: false }, null)).toMatchObject({ map: true, title: 'My map', description: '', visible: 0, tags: ['Singleplayer'] });
});
test('the item of a map is found by its file, newest first', () => { expect(itemFor([item(), item({ id: '6', updated: 9 }), item({ id: '7', file: 'mymaps/b.bsp', updated: 20 })], 'SP_A')?.id).toBe('6'); expect(itemFor([], 'x')).toBeNull(); });
test('titles read well', () => { expect(titleOf('sp_my_first_map')).toBe('My first map'); expect(titleOf('mp_coop_bridge')).toBe('Bridge'); expect(titleOf('sp_')).toBe('Sp_'); });
test('own tags join the list once, and known ones keep their name', () => { const l = withTags(['Singleplayer', 'Turret'], ' Hard ,turret, hard,, laser emitter,Cooperative'); expect(l).toEqual(['Singleplayer', 'Turret', 'Hard', 'Laser Emitter']); expect(ownTags(l)).toEqual(['Hard']); expect(withTags(l, ' , ')).toEqual(l); });
