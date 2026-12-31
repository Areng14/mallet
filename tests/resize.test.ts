import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Content } from '../electron/content';
import { dropUnused, folderOf } from '../electron/resize';
import type { Game } from '../src/api';
import { readMDL } from '../src/core/mdl';
import { readPHY } from '../src/core/physics';
import type { Vec3 } from '../src/core/math';
import { fixedSize, isEven, resizeModel, sayText, sizeOf, stretches } from '../src/core/resize';

describe('sizes', () => {
  it('reads one number or three', () => { expect(sizeOf('2')).toEqual([2, 2, 2]); expect(sizeOf(' 1 2.5  3 ')).toEqual([1, 2.5, 3]); for (const v of [undefined, '', 'x', '0', '-2', '1 0 2']) expect(sizeOf(v)).toEqual([1, 1, 1]); });
  it('writes them short', () => { expect(sayText([2, 2, 2])).toBe('2'); expect(sayText([1, 2.00001, 3])).toBe('1 2 3'); expect(isEven([1, 1, 2])).toBe(false); });
  it('gives each map a folder the game can read', () => { expect(folderOf('A:/maps/my_map')).toBe('mallet/my_map'); expect(folderOf('A:/maps/My Map!')).toMatch(/^mallet\/my_map__[0-9a-f]{5}$/); expect(folderOf('x/' + 'a'.repeat(60)).length).toBeLessThan(28); });
});

it('deletes only its own copies that nothing uses', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mallet-size-')), g = { dir } as Game, put = (f: string) => { const at = path.join(dir, f); mkdirSync(path.dirname(at), { recursive: true }); writeFileSync(at, 'x'); return () => existsSync(at); };
  put('maps/one.bsp'); put('maps/sub/two.bsp');
  const used = put('models/mallet/one/a_00000001.mdl'), old = put('models/mallet/one/b_00000002.mdl'), other = put('models/mallet/two/c_00000003.phy'), gone = put('models/mallet/three/d_00000004.dx90.vtx'), theirs = put('models/mallet/three/mine.mdl'), model = put('models/props/e_00000005.mdl');
  await dropUnused(g, 'A:/x/one', new Set(['a_00000001.mdl'])); expect([used(), old(), other(), gone(), theirs(), model()]).toEqual([true, false, true, false, true, true]);
  await dropUnused(g, 'A:/x/one', new Set()); expect(used()).toBe(false); expect(existsSync(path.join(dir, 'models/mallet/one'))).toBe(false); expect(other()).toBe(true); rmSync(dir, { recursive: true, force: true });
});

const root = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2', g = { id: root + '/portal2/gameinfo.txt', name: 'Portal 2', root, dir: root + '/portal2', bin: root + '/bin' } as Game;
describe.skipIf(!existsSync(g.id))('models in another size', () => {
  let c: Content; beforeAll(async () => { c = await Content.open(g); }); afterAll(() => c.close());
  const load = async (m: string) => { const [mdl, vvd, vtx, phy] = await Promise.all(['.mdl', '.vvd', '.dx90.vtx', '.phy'].map((x) => c.read(`models/${m}${x}`))); return { mdl: mdl!, vvd: vvd!, vtx: vtx!, phy }; };
  const box = (p: Vec3[]) => [Math.min, Math.max].flatMap((f) => [0, 1, 2].map((a) => p.reduce((m, q) => f(m, q[a]), p[0][a])));
  for (const [m, by] of [['props/metal_box', [2, 2, 2]], ['props/metal_box', [1, 3, 0.5]], ['npcs/turret/turret', [1.5, 1.5, 1.5]]] as [string, Vec3][]) it(`${m} ${by.join(' ')}`, async () => {
    const o = await load(m), was = Buffer.from(o.mdl), r = resizeModel(o, by, 'mallet/test/a.mdl'), a = readMDL(o.mdl, o.vvd, o.vtx), b = readMDL(r.mdl, r.vvd, o.vtx);
    expect(Buffer.compare(was, o.mdl)).toBe(0); expect(b.name).toBe('mallet/test/a.mdl'); expect(r.mdl.length).toBe(o.mdl.length);
    let off = 0; a.meshes.forEach((x, i) => x.pos.forEach((v, j) => { off = Math.max(off, Math.abs(b.meshes[i].pos[j] - v * by[j % 3])); })); expect(off).toBeLessThan(0.05);
    for (const x of b.meshes) for (let i = 0; i < x.nor.length; i += 300) expect(Math.hypot(x.nor[i], x.nor[i + 1], x.nor[i + 2])).toBeCloseTo(1, 2);
    if (o.phy && m !== 'npcs/turret/turret') { const p = box(readPHY(o.phy).flat()), q = box(readPHY(r.phy!).flat()); q.forEach((v, i) => expect(v).toBeCloseTo(p[i] * by[i % 3], 2)); }
  });
  it('stretches only what holds still', async () => { const o = await load('npcs/turret/turret'); expect(fixedSize(o.mdl)).toBeNull(); expect(stretches(o.mdl)).toBe(false); expect(() => resizeModel(o, [1, 2, 1], 'a.mdl')).toThrow('evenly'); });
});
