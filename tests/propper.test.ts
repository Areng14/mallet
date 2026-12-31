import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Content } from '../electron/content';
import { makeProp } from '../electron/propper';
import type { Game } from '../src/api';
import { newDisp } from '../src/core/disp';
import type { Vec3 } from '../src/core/math';
import { readMDL } from '../src/core/mdl';
import type { Solid } from '../src/core/model';
import { readPHY } from '../src/core/physics';
import { cleanName, modelVMT, propText } from '../src/core/propper';
import { geoOf, uvAt } from '../src/core/solid';
import { buildShape } from '../src/core/shapes';

const box = (a: Vec3, b: Vec3, m = 'metal/black_wall_metal_002a') => buildShape('box', { min: a, max: b }, { sides: 8, wall: 8, arc: 360, steps: 4, facing: 0 } as never, m)[0] as Solid;
describe('brushes to a prop', () => {
  it('cleans names', () => { expect(cleanName('models\\My Map!/Big Crate.mdl')).toBe('my_map/big_crate'); expect(cleanName('../..//')).toBe(''); });
  it('cuts big faces, skips tool textures and keeps the corners', () => {
    const s = box([0, 0, 0], [128, 64, 64]), r = propText([s], [0, 0, 0], () => [512, 512]); expect(r.pieces).toBe(1); expect(Object.keys(r.mats)).toEqual(['black_wall_metal_002a']); expect(r.triangles).toBe(2 * 2 + 4 * 2 * 2);
    const n = { ...s, sides: s.sides.map((x, i) => (i ? x : { ...x, material: 'tools/toolsnodraw' })) }; expect(propText([n], [0, 0, 0], () => [512, 512]).triangles).toBeLessThan(r.triangles);
    expect(propText([box([0, 0, 0], [64, 64, 64], 'TOOLS/TOOLSNODRAW')], [0, 0, 0], () => [1, 1]).triangles).toBe(0);
  });
  it('makes a material for models', async () => {
    const r = await modelVMT('patch { include "materials/a.vmt" insert { $color "{255 0 0}" } }', async () => 'LightmappedGeneric { $basetexture x/y $surfaceprop Metal $bumpmap x/n $ssbump 1 $envmap env_cubemap %keywords portal }');
    expect(r.surface).toBe('Metal'); expect(r.text).toContain('VertexLitGeneric'); expect(r.text).toContain('"$basetexture" "x/y"'); expect(r.text).toContain('$color'); expect(r.text).toContain('"$model" "1"'); expect(r.text).not.toMatch(/ssbump|bumpmap|keywords/); const n = await modelVMT('LightmappedGeneric { $basetexture a LightmappedGeneric_HDR_DX9 { $detail wrong } LightmappedGeneric_DX9 { $bumpmap b $ssbump 1 $detail d } LightmappedGeneric_DX8 { $x 1 } }', async () => null); expect(n.text).toContain('"$detail" "d"'); expect(n.text).not.toMatch(/bump|DX|wrong/); expect((await modelVMT('UnlitGeneric { $basetexture a }', async () => null)).text).toContain('UnlitGeneric');
  });
});
const root = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2', g = { id: root + '/portal2/gameinfo.txt', name: 'Portal 2', root, dir: root + '/portal2', bin: root + '/bin' } as Game;
describe.skipIf(!existsSync(root + '/bin/studiomdl.exe'))('with the real tool', () => {
  let c: Content; const to = mkdtempSync(path.join(tmpdir(), 'mallet-prop-t-')); beforeAll(async () => { c = await Content.open(g); }); afterAll(async () => { await c.close(); rmSync(to, { recursive: true, force: true }); });
  it('looks, stands and collides like the brushes', async () => {
    const a = box([100, 200, 0], [228, 216, 64]), b = box([228, 200, 0], [260, 264, 128], 'concrete/concrete_modular_wall001a'), at: Vec3 = [180, 232, 0], size = (): [number, number] => [512, 256], j = propText([a, b], at, size);
    const f = await makeProp(g, c, to, { ...j, name: 'mallet_t/wall', source: 'x' }); expect(f).toContain('models/mallet_t/wall.phy'); expect(existsSync(path.join(to, 'materials/models/mallet_t/wall/concrete_modular_wall001a.vmt'))).toBe(true);
    const rd = (x: string) => readFileSync(path.join(to, 'models/mallet_t/wall' + x)), m = readMDL(rd('.mdl'), rd('.vvd'), rd('.dx90.vtx')), near = (p: number[], q: number[]) => p.every((v, i) => Math.abs(v - q[i]) < 0.02);
    expect(m.min.map(Math.round)).toEqual([-80, -32, 0]); expect(m.max.map(Math.round)).toEqual([80, 32, 128]); expect(m.dirs.map((d) => d.replace(/\\/g, '/'))).toContain('models/mallet_t/wall/');
    // Every corner of the model lies on a face of the brushes, with that face's texture and direction.
    let seen = 0; for (const x of m.meshes) for (let i = 0; i < x.index.length; i += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => { const v = x.index[i + k]; return { p: [0, 1, 2].map((n) => x.pos[v * 3 + n] + at[n]) as Vec3, n: [0, 1, 2].map((n) => x.nor[v * 3 + n]), uv: [x.uv[v * 2], x.uv[v * 2 + 1]] }; });
      const hit = [a, b].flatMap((s) => s.sides.map((side, k) => ({ side, n: geoOf(s).planes[k].n, d: geoOf(s).planes[k].d }))).find((h) => h.side.material.endsWith(m.textures[x.material].toLowerCase()) && [p, q, r].every((v) => near(v.n, h.n) && Math.abs(v.p.reduce((o, e, n) => o + e * h.n[n], 0) - h.d) < 0.02 && (([u, w]) => near(v.uv, [u / 512, w / 256]))(uvAt(h.side, v.p)))); expect(hit).toBeTruthy(); seen++;
      const e = [0, 1, 2].map((n) => q.p[n] - p.p[n]), h = [0, 1, 2].map((n) => r.p[n] - p.p[n]), cr = [e[1] * h[2] - e[2] * h[1], e[2] * h[0] - e[0] * h[2], e[0] * h[1] - e[1] * h[0]]; expect(Math.sign(cr.reduce((o, v, n) => o + v * p.n[n], 0))).toBe(1);
    } expect(seen).toBe(j.triangles);
    const hulls = readPHY(rd('.phy')); expect(hulls.length).toBe(2); for (const [i, lim] of [[0, -80], [1, -32], [2, 0]]) expect(Math.min(...hulls.flat().map((p) => p[i]))).toBeCloseTo(lim, 0);
    // The game's own models are never overwritten.
    await expect(makeProp(g, c, to, { ...j, name: 'props/metal_box', source: '' })).rejects.toThrow('already has a model');
  }, 30000);
  it('takes terrain and many brushes', async () => {
    const s = box([0, 0, 0], [256, 256, 16]), top = s.sides.findIndex((_, i) => geoOf(s).planes[i].n[2] > 0.9), d = newDisp(geoOf(s).faces[top], 3); d.distances = d.distances.map((_, i) => (i % 5) * 4); const land = { ...s, sides: s.sides.map((x, i) => (i === top ? { ...x, disp: d } : x)) };
    const l = Array.from({ length: 60 }, (_, i) => box([(i % 10) * 40, Math.floor(i / 10) * 40, 100], [(i % 10) * 40 + 40, Math.floor(i / 10) * 40 + 40, 110 + i])), j = propText([land, ...l], [0, 0, 0], () => [512, 512]); await makeProp(g, c, to, { ...j, name: 'mallet_t/many', source: '' });
    const rd = (x: string) => readFileSync(path.join(to, 'models/mallet_t/many' + x)); expect(readMDL(rd('.mdl'), rd('.vvd'), rd('.dx90.vtx')).meshes.reduce((n, x) => n + x.index.length / 3, 0)).toBe(j.triangles); expect(readPHY(rd('.phy')).length).toBe(61);
  }, 30000);
});
