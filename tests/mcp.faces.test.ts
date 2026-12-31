import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { getTexture, writeVTF } from '../src/core/vtfwrite';
import { GAME, letIn, type Rig, rig } from './mcp.util';

const start = 'world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n', LOOK = process.env.MALLET_LOOK;
/** An 8 x 4 picture whose left half is red. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAFElEQVR4nGP4z8AAR0jM/wzUkwAAOn4f4QhCQp4AAAAASUVORK5CYII=';

describe.skipIf(!GAME)('Texturing through Claude', () => {
  let r: Rig, dir: string;
  const ok = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t}: ${x.text}`).toBe(false); return x.json; };
  const bad = async (t: string, a: object = {}) => { const x = await r.call(t, a); expect(x.error, `${t} should have failed: ${x.text}`).toBe(true); return x.text; };
  const look = async (name: string, shot: object) => { if (!LOOK) return; const x = await r.call('screenshot', { shots: [shot], size: 800, bright: true }); expect(x.error, x.text).toBe(false); writeFileSync(path.join(LOOK, name + '.jpg'), Buffer.from(x.images[0], 'base64')); };
  const tex = async (...items: object[]) => ok('texture', { items });
  /** Each side of a brush, by the way it faces. */
  const sides = async (id: number) => { const x = await ok('inspect', { target: id }); return Object.fromEntries(x.faces.map((f: any, i: number) => [f.faces, { ...f, ...x.texturing[i] }])) as Record<string, any>; };
  const make = async (...items: object[]) => (await ok('create', { items })).objects.map((o: any) => o.id) as number[];
  const hist = async () => (await ok('map_info')).recent_changes as string[];
  const WALL = 'metal/black_wall_metal_002a', WHITE = 'tile/white_wall_tile003a';
  let a: number, b: number, c: number;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mallet-faces-')); const home = path.join(dir, 'proj'), rel = 'materials/proj/own'; mkdirSync(path.join(home, 'materials/proj'), { recursive: true });
    writeFileSync(path.join(home, 'project.json'), JSON.stringify({ mallet: 1, name: 'proj', game: '' })); writeFileSync(path.join(home, 'room.vmf'), start);
    writeFileSync(path.join(home, rel + '.vtf'), writeVTF(getTexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64))); writeFileSync(path.join(home, rel + '.vmt'), '"LightmappedGeneric"\n{\n"$basetexture" "proj/own"\n}\n');
    writeFileSync(path.join(dir, 'pic.png'), Buffer.from(PNG, 'base64')); writeFileSync(path.join(dir, 'fake.png'), 'not a picture');
    r = await rig(path.join(home, 'room.vmf')); await letIn(r); await r.page.keyboard.press('Escape');
    // A long wall of two brushes, one round the corner, and a door.
    [a, b, c] = await make({ min: [0, 0, 0], max: [128, 16, 128], material: WALL }, { min: [128, 0, 0], max: [256, 16, 128], material: WALL }, { min: [256, 0, 0], max: [272, 256, 128], material: WALL }, { class: 'func_door', min: [400, 0, 0], max: [464, 16, 128], material: WALL, name: 'gate' });
  }, 90000);
  afterAll(async () => { await r?.close(); for (const d of [dir, r?.dir]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }, 30000);

  test('sets how a texture lies', async () => {
    const info = await ok('asset_info', { kind: 'material', name: WALL }), [w, h] = info.pixels; expect(w).toBeGreaterThan(0);
    let x = await tex({ target: a, faces: ['north'], repeats: [2, 1] }); expect(x.faces[0]).toMatchObject({ brush: a, faces: 'north', repeats: [2, 1], size: [128, 128], scale: [128 / w / 2, 128 / h] });
    await ok('undo'); expect((await sides(a)).north.texture_scale).toEqual([0.25, 0.25]);
    x = await tex({ target: a, faces: ['north'], scale: [0.5, 0.125], shift: [16, 32], lightmap: 8, smooth: 3 }); expect(x.faces[0]).toMatchObject({ scale: [0.5, 0.125], shift: [16, 32], lightmap: 8, smooth: [3] });
    x = await tex({ target: a, faces: ['north'], smooth: false, flip: 'x' }); expect(x.faces[0].smooth).toBeUndefined(); expect(x.faces[0].scale).toEqual([-0.5, 0.125]);
    x = await tex({ target: a, faces: ['north'], reset: 'scale', turn: 30 }); expect(x.faces[0]).toMatchObject({ scale: [0.25, 0.25] }); expect([30, 330]).toContain(x.faces[0].rotation);
    x = await tex({ target: a, faces: ['north'], rotation: 90 }); expect(x.faces[0].rotation).toBe(90);
    x = await tex({ target: a, faces: ['north'], reset: 'all' }); expect(x.faces[0]).toMatchObject({ scale: [0.25, 0.25], shift: [0, 0] }); expect(x.faces[0].rotation).toBeUndefined();
    x = await tex({ target: a, faces: ['north'], move: [16, 0, 0] }); expect(Math.abs(x.faces[0].shift[0])).toBe(64);
    x = await tex({ target: [a, b], faces: ['north'], as_one: true, repeats: [1, 1] }); expect(x.faces.map((f: any) => f.repeats)).toEqual([[0.5, 1], [0.5, 1]]); expect(x.faces[0].shift).toEqual(x.faces[1].shift);
    x = await tex({ target: a, faces: ['north'], scale: 0.1, line_up: ['left', 'top'], align: 'face' }); expect(x.faces[0].scale).toEqual([0.1, 0.1]);
    expect(await tex({ target: a, random: true, material: WHITE })).toMatchObject({ done: '6 faces on 1 brush changed.' });
    const n = (await hist()).length; expect((await hist())[n - 1]).toBe('Texture faces (Claude)');
  }, 60000);

  test('turns clockwise for the viewer and runs textures round corners', async () => {
    // Seen from the north, right is west: turning clockwise by 90 takes the picture's right to down.
    const [t] = await make({ min: [0, 1000, 0], max: [128, 1016, 128], material: 'tools/toolsnodraw' }); await tex({ target: t, faces: ['north', 'top', 'east'], material: 'signage/signage_exit', align: 'face', repeats: [1, 1] }, { target: t, faces: ['north'], turn: 90 });
    await look('turn', { from: [64, 1200, 64], at: [64, 1016, 64] }); await look('turn0', { from: [300, 1008, 64], at: [128, 1008, 64] });
    // From the south face of one wall, along the next one, and round the corner onto the third.
    await tex({ target: a, faces: ['south'], material: WHITE, scale: 0.3, shift: [7, 11] }); const x = await tex({ target: [b, c], faces: ['south', 'east'], wrap: { target: a, face: 'south' }, });
    const [p, q] = [await sides(a), await sides(b)]; expect(q.south).toMatchObject({ material: WHITE, shift: p.south.shift, texture_scale: p.south.texture_scale });
    expect(x.done).toMatch(/4 faces on 2 brushes/); const e = (await sides(c)).east; expect(e.material).toBe(WHITE); expect(e.texture_scale[0]).toBeCloseTo(0.3);
    // The same pixel shows on both sides of the corner at x 272, y 0.
    const at = (await ok('save')).file, text = readFileSync(at, 'utf8'), ax = (id: number, k: string) => { const m = new RegExp(`"id" "${id}"[\\s\\S]*?"${k}" "\\[(.*?) (.*?) (.*?) (.*?)\\] (.*?)"`).exec(text)!.slice(1).map(Number); return (v: number[]) => (v[0] * m[0] + v[1] * m[1] + v[2] * m[2]) / m[4] + m[3]; }, south = (await sides(c)).south.side;
    for (const v of [[272, 0, 0], [272, 0, 128]]) for (const k of ['uaxis', 'vaxis']) expect(ax(e.side, k)(v)).toBeCloseTo(ax(south, k)(v), 1);
    await look('wrap', { from: [420, -200, 200], at: [240, 40, 64] });
  }, 60000);

  test('replaces a material everywhere and spreads over a surface', async () => {
    await tex({ target: [a, b, c], material: WALL }); let x = await tex({ target: a, faces: ['north'], spread: true, material: WHITE }); expect(x.done).toBe('2 faces on 2 brushes changed.');
    x = await tex({ target: 'all', only_material: WHITE.toUpperCase().replace('/', '\\'), material: WALL }); expect(x.done).toBe('2 faces on 2 brushes changed.');
    expect(await bad('texture', { items: [{ target: 'all', material: WHITE }] })).toMatch(/only_material or faces/); expect(await bad('texture', { items: [{ target: 'all', only_material: WHITE, material: WALL }] })).toMatch(/no face matched/);
    const was = await hist(), t = (await sides(a)).north;
    for (const [i, m] of [[{ target: a, faces: ['north'], scale: 1 }, null], [{ target: a, faces: ['nroth'], scale: 1 }, /no face "nroth"/], [{ target: a }, /nothing to change/], [{ target: a, scale: 0 }, /cannot be 0/], [{ target: a, scale: 1, repeats: [1, 1] }, /do not go together/], [{ target: a, material: 'no/such' }, /no material/], [{ target: a, as_one: true, repeats: [1, 1] }, /same way/], [{ target: 'picked', scale: 1 }, /no faces picked/], [{ target: a, hotspot: 'first' }, /no hotspots/]] as [object, RegExp | null][]) if (m) expect(await bad('texture', { items: [{ target: a, faces: ['north'], scale: 1 }, i] })).toMatch(m);
    expect(await hist()).toEqual(was); expect((await sides(a)).north).toEqual(t);
  }, 60000);

  test('uses the faces the user picked', async () => {
    await ok('select', { target: b }); await r.page.keyboard.press('Escape'); await ok('select', { target: b }); await r.page.getByRole('button', { name: /^Texture/ }).first().click();
    const m = await ok('map_info'); expect(m.picked_faces.length).toBe(6); expect(m.picked_faces[0]).toMatchObject({ brush: b });
    expect((await tex({ target: 'picked', lightmap: 32 })).done).toBe('6 faces on 1 brush changed.'); expect((await sides(b)).top.lightmap).toBe(32);
    await r.page.keyboard.press('Escape'); await ok('undo');
  }, 30000);

  test('places overlays and decals', async () => {
    const SIGN = 'signage/signage_exit', n = (await ok('map_info')).entities;
    let x = await ok('place_picture', { items: [{ material: SIGN, on: a, face: 'south' }, { material: SIGN, at: [192, -100, 64], toward: 'north', size: [64, 32], angle: 90, repeats: [2, 1], order: 2 }, { material: SIGN, kind: 'decal', on: 'gate', face: 'south' }] });
    expect(x.pictures.length).toBe(3); const [p, q, z] = x.pictures; expect(p.overlay).toMatchObject({ faces_out: 'south', angle: 0, repeats: [1, 1], shows_on: [{ brush: a, faces: 'south' }] }); expect(p.overlay.size[0]).toBeLessThanOrEqual(128);
    expect(q.overlay).toMatchObject({ size: [64, 32], angle: 90, repeats: [2, 1], order: 2, shows_on: [{ brush: b }] }); expect(z.decal).toMatchObject({ faces_out: 'south', shows_on: [{ brush: expect.any(Number) }] });
    expect((await ok('undo')).undone).toEqual(['Place 3 pictures (Claude)']); expect((await ok('map_info')).entities).toBe(n); await ok('undo', { redo: true }); expect((await ok('inspect', { target: q.id })).overlay.angle).toBe(90); expect((await sides(b)).south.overlays[0]).toMatch(`#${q.id}`);
    await look('pictures', { from: [200, -260, 90], at: [200, 0, 64] });
    // Over the seam it lies on both brushes, and a hand-picked face stays through a resize.
    x = await ok('place_picture', { items: [{ target: q.id, at: [128, 0, 64], angle: 0, repeats: [1, 1], flip: 'x' }] }); expect(x.pictures[0].overlay.shows_on.map((s: any) => s.brush).sort()).toEqual([a, b].sort()); expect(x.pictures[0].overlay).toMatchObject({ flipped_x: true, angle: 0 }); expect(x.notes).toBeUndefined();
    const s = (await sides(a)).south.side; x = await ok('place_picture', { items: [{ target: q.id, faces: [s] }] }); x = await ok('place_picture', { items: [{ target: q.id, size: [80, 40] }] }); expect(x.pictures[0].overlay).toMatchObject({ size: [80, 40], shows_on: [{ side: s }] }); expect(x.pictures[0].overlay.shows_on.length).toBe(1);
    x = await ok('place_picture', { items: [{ target: q.id, at: [100, 0, 64], faces: 'auto', order: 0 }] }); expect(x.pictures[0].overlay.shows_on.length).toBe(2); expect(x.notes[0]).toMatch(/same order/);
    x = await ok('place_picture', { items: [{ target: q.id, on: c, face: 'top', fit: true }] }); expect(x.pictures[0].overlay).toMatchObject({ faces_out: 'top', shows_on: [{ brush: c }] }); expect([...x.pictures[0].overlay.size].sort()).toEqual([16, 256]);
    x = await ok('place_picture', { items: [{ target: z.id, on: a, face: 'north' }] }); expect(x.pictures[0].decal.shows_on).toMatchObject([{ brush: a, faces: 'north' }]);
    // Following a replaced material.
    x = await tex({ target: 'all', only_material: SIGN, material: WHITE, pictures: true }); expect(x.done).toMatch(/3 overlays or decals/); await ok('undo');
    for (const [i, m] of [[{ material: SIGN }, /where it goes/], [{ on: a, face: 'top' }, /needs a material/], [{ material: SIGN, on: 'gate', face: 'south' }, /only on world brushes/], [{ material: SIGN, at: [0, -4000, 0] }, /no surface is within/], [{ material: SIGN, on: a, face: 'south', at: [900, 0, 0] }, /not in front/], [{ target: z.id, angle: 5 }, /only for overlays/], [{ target: 'gate', order: 1 }, /not an overlay/], [{ target: p.id, faces: [999999] }, /no brush has side/]] as [object, RegExp][]) expect(await bad('place_picture', { items: [i] })).toMatch(m);
  }, 60000);

  test('overlays lie on slopes and on raised terrain', async () => {
    const SIGN = 'signage/signage_exit', M = 'dev/dev_measuregeneric01', [flat, low] = await make({ min: [3000, 0, 0], max: [3256, 256, 16], material: M }, { min: [3400, 0, 0], max: [3656, 256, 16], material: M });
    await ok('reshape', { target: low, action: 'corners', moves: [0, 256].map((y) => ({ from: [3656, y, 16], by: [0, 0, 6] })) });
    // Even a lean of about one degree turns the picture along with it.
    const o = (await ok('place_picture', { items: [{ material: SIGN, on: flat, face: 'top', size: [128, 128] }] })).pictures[0].id, x = await ok('place_picture', { items: [{ target: o, at: [3528, 128, 19] }] });
    expect(x.pictures[0].overlay.shows_on).toMatchObject([{ brush: low }]); for (const [px, , pz] of x.pictures[0].overlay.corners) expect(pz).toBeCloseTo(16 + (px - 3400) / 256 * 6, 1);
    const g = (await ok('terrain', { action: 'ground', area: { min: [3000, 1000], max: [3512, 1512] }, z: 0, material: M })).pieces[0].id; await ok('terrain', { action: 'sculpt', strokes: [{ mode: 'raise', at: [3256, 1256], radius: 250, hard: 0.5, amount: 200 }] });
    for (const i of [{ on: g, face: 'top' }, { on: g, at: [3256, 1256, 0] }, { at: [3256, 1256, 190] }]) { const p = (await ok('place_picture', { items: [{ material: SIGN, ...i }] })).pictures[0].overlay; expect(p.shows_on).toMatchObject([{ brush: g }]); expect(p.corners[0][2]).toBeCloseTo(200, 0); await ok('undo'); }
    expect(await bad('place_picture', { items: [{ material: SIGN, at: [3256, 1256, 100] }] })).toMatch(/no surface is within/);
    await ok('delete', { target: [flat, low, o, g] });
  }, 60000);

  test('leaves locked brushes and overlays alone', async () => {
    const [m, k] = await make({ min: [900, 0, 0], max: [964, 16, 64], material: 'dev/dev_measuregeneric01' }, { min: [1100, 0, 0], max: [1164, 16, 64], material: 'dev/dev_measuregeneric01' }), o = (await ok('place_picture', { items: [{ material: 'signage/signage_exit', on: m, face: 'south' }] })).pictures[0].id;
    await ok('select', { target: [m, o] }); await r.page.keyboard.press('Escape'); await ok('select', { target: [m, o] }); await r.page.keyboard.press('k');
    expect(await bad('texture', { items: [{ target: m, scale: 1 }] })).toMatch(/locked/); expect(await bad('place_picture', { items: [{ target: o, order: 1 }] })).toMatch(/locked/); expect(await bad('mix_textures', { target: m, face: 'south', materials: [WALL, WHITE] })).toMatch(/locked/);
    const x = await tex({ target: 'all', only_material: 'dev/dev_measuregeneric01', material: WHITE }); expect(x.done).toBe('6 faces on 1 brush changed.'); expect(x.faces[0].brush).toBe(k); expect(x.notes[0]).toMatch(/1 locked brush was/); expect((await sides(m)).top.material).toMatch(/dev_measure/i);
    await r.page.keyboard.press('Alt+k'); await tex({ target: m, scale: 1 });
  }, 30000);

  test('mixes textures over a wall', async () => {
    const [m, k] = await make({ min: [0, 2000, 0], max: [256, 2016, 256], material: WHITE }, { min: [256, 2000, 0], max: [512, 2016, 256], material: WHITE }), before = (await ok('map_info')).world_brushes, set = { target: m, face: 'south', materials: [WHITE, WALL], seed: 5 };
    const x = await ok('mix_textures', set); expect(x.brushes.length).toBeGreaterThan(2); expect(x.brushes).toContain(k); expect(Object.keys(x.faces_per_material).length).toBe(2); await look('mix', { from: [256, 1600, 128], at: [256, 2000, 128] });
    await ok('undo'); expect((await ok('map_info')).world_brushes).toBe(before); expect((await ok('mix_textures', set)).brushes.length).toBe(x.brushes.length); await ok('undo');
    await ok('mix_textures', { ...set, cut: false }); expect((await ok('map_info')).world_brushes).toBe(before);
    expect(await bad('mix_textures', { ...set, materials: [WHITE, WHITE] })).toMatch(/two different/);
  }, 60000);

  test('asks before changing hotspots, and uses them', async () => {
    const OWN = 'proj/own', file = path.join(dir, 'proj/materials/proj/own.rect'); expect(await ok('hotspots', { material: OWN })).toMatchObject({ size: [64, 64], hotspots: [] });
    const set = [{ x: 0, y: 0, w: 64, h: 32 }, { x: 0, y: 32, w: 16, h: 32, turn: true, second: true }]; expect(await bad('hotspots', { material: OWN, set: [{ x: 60, y: 0, w: 32, h: 8 }] })).toMatch(/goes past/);
    let p = r.call('hotspots', { material: OWN, set }); await r.page.getByText(/^Let Claude change the hotspots of own/).waitFor(); expect(existsSync(file)).toBe(false); await r.page.getByRole('dialog').getByRole('button', { name: /^(No|Cancel|Don't)/ }).click(); expect((await p).error).toBe(true); expect(existsSync(file)).toBe(false);
    p = r.call('hotspots', { material: OWN, set }); await r.page.getByRole('dialog').getByRole('button', { name: 'Change', exact: true }).click(); expect((await p).json).toMatchObject({ hotspots: set }); expect(readFileSync(file, 'utf8')).toMatch(/rectangle/);
    const h = await r.call('hotspots', { material: OWN, picture: true }); expect(h.images.length).toBe(1); if (LOOK) writeFileSync(path.join(LOOK, 'hot.png'), Buffer.from(h.images[0], 'base64'));
    const x = await tex({ target: a, faces: ['north'], material: OWN, hotspot: 'first' }); expect(x.faces[0].repeats).toEqual([1, 0.5]);
    expect(JSON.parse(readFileSync(path.join(r.data, 'settings.json'), 'utf8')).prefs?.hotspots?.[OWN]).toBeUndefined();
  }, 60000);

  test('looks at game files', async () => {
    const all = await ok('search_assets', { kind: 'model', query: 'portal_button' }); expect(all.models[0]).toMatch(/^models\/.*\.mdl$/);
    const m = await r.call('asset_info', { kind: 'model', name: 'models/props/portal_button.mdl', picture: true, turn: 90 }); expect(m.error, m.text).toBe(false); expect(m.json.animations.length).toBeGreaterThan(0); expect(m.json.size[0]).toBeGreaterThan(16); expect(m.images.length).toBe(1); if (LOOK) { writeFileSync(path.join(LOOK, 'model.png'), Buffer.from(m.images[0], 'base64')); writeFileSync(path.join(LOOK, 'model.json'), m.text); }
    const w = await r.call('asset_info', { kind: 'material', name: [WALL, 'tools/toolsnodraw', 'no/such'], text: true, picture: true }); expect(w.json[0].file).toMatch(/basetexture/i); expect(w.json[1].is).toContain('not_drawn_in_game'); expect(w.json[2].missing).toBeTruthy(); expect(w.images.length).toBe(2); expect(await bad('asset_info', { kind: 'material', name: 'no/such' })).toMatch(/no such material/);
    const s = await ok('search_assets', { kind: 'sound', query: 'button', limit: 5 }); expect(s.sound_names.length).toBe(5); expect(s.sounds.length).toBe(5); expect(s.more).toMatch(/offset 5/); const next = await ok('search_assets', { kind: 'sound', query: 'button', limit: 5, offset: 5 }); expect(next.sounds).not.toEqual(s.sounds);
    const cue = await ok('asset_info', { kind: 'sound', name: s.sound_names[0] }); expect(cue.files.length).toBeGreaterThan(0); expect(cue.volume).toBeGreaterThan(0); if (LOOK) writeFileSync(path.join(LOOK, 'sound.json'), JSON.stringify(cue));
    const f = await ok('search_assets', { kind: 'particle', query: 'portal' }); expect(f.particles.length).toBeGreaterThan(0); expect(await ok('asset_info', { kind: 'particle', name: f.particles[0] })).toMatchObject({ name: f.particles[0], file: expect.stringMatching(/\.pcf$/) });
    expect((await ok('search_assets', { kind: 'material', from: 'project' })).materials).toEqual(['proj/own']); expect((await ok('search_assets', { kind: 'material', from: 'map' })).materials).toContain(WALL);
    const pics = await r.call('search_assets', { kind: 'model', query: 'props portal_button', pictures: true }); expect(pics.images.length).toBeGreaterThan(0);
    expect(await bad('search_assets', { kind: 'material' })).toMatch(/Give query/); expect(await bad('search_assets', { kind: 'material', from: 'starred' })).toMatch(/starred/); expect(await bad('search_assets', { kind: 'sound', query: 'x', from: 'starred' })).toMatch(/Only materials/);
    mkdirSync(path.join(dir, 'proj/instances/sub'), { recursive: true }); writeFileSync(path.join(dir, 'proj/instances/sub/zq_piece.vmf'), start); expect((await ok('search_assets', { kind: 'instance', query: 'zq_piece' })).instances).toEqual(['instances/sub/zq_piece.vmf']);
  }, 90000);

  test('adds a texture to the project without replacing one', async () => {
    const x = await ok('add_texture', { name: 'My Sign', picture: PNG, use: 'unlit' }); expect(x).toMatchObject({ pixels: [8, 4] }); const vmt = path.join(dir, 'proj/materials', x.material + '.vmt'); expect(readFileSync(vmt, 'utf8')).toMatch(/UnlitGeneric/);
    expect((await tex({ target: a, faces: ['north'], material: x.material, repeats: [1, 1] })).faces[0].repeats).toEqual([1, 1]);
    const y = await ok('add_texture', { name: 'My Sign', picture: PNG }); expect(y.material).not.toBe(x.material); expect(readFileSync(vmt, 'utf8')).toMatch(/UnlitGeneric/);
    let p = r.call('add_texture', { name: 'pic', file: path.join(dir, 'pic.png') }); await r.page.getByText('Let Claude read a picture?').waitFor(); await r.page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click(); expect((await p).json.material).toBe('proj/pic');
    p = r.call('add_texture', { name: 'pic', file: path.join(dir, 'fake.png') }); await r.page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click(); expect((await p).text).toMatch(/not a picture/);
    expect(await bad('add_texture', { name: 'z', file: '//server/share/a.png' })).toMatch(/full path/); expect(await bad('add_texture', { name: 'z' })).toMatch(/either file/); expect(await bad('add_texture', { name: 'z', picture: 'AAAA' })).toMatch(/not a picture/);
  }, 60000);
});
