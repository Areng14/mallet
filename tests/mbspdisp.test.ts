import { describe, expect, test } from 'vitest';
import { brushes, dispInfos, dispVerts, faces, leafFaces, LUMP, models, readBSP, writeBSP } from '../src/core/bsp';
import { newDisp } from '../src/core/disp';
import { newEntity } from '../src/core/doc';
import { add, cross, dist, dot, len, mul, sub, type Vec3 } from '../src/core/math';
import { type MbspMaterial, mbsp, unfit } from '../src/core/mbsp';
import { cornersOf, dispAllowed, dispMesh, dispNear, dispSize, hullOf, lightStep, physDisp } from '../src/core/mbspdisp';
import { type Disp, type Obj, type Solid, WORLD } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { geoOf } from '../src/core/solid';
import { blankMeta, type MapData } from '../src/core/vmf';
import { readScene } from '../src/light/scene';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 };
const material = (): MbspMaterial => ({ contents: 1, flags: 0, width: 512, height: 512, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' });
const top = (s: Solid) => geoOf(s).planes.findIndex((p) => p.n[2] > 0.99);
const flatTile = (x: number, y: number, w = 128, h = 128): Vec3[] => [[x, y, 0], [x, y + h, 0], [x + w, y + h, 0], [x + w, y, 0]];
function hall() {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3, parent = WORLD): Solid => { const s = { ...buildShape('box', { min: a, max: b }, O, 'WALL')[0], uid: n, id: n++, parent }; objects.push(s); return s; };
  const ent = (cls: string, at: Vec3) => { const e = { ...newEntity([['classname', cls], ['origin', at.join(' ')]]), uid: n, id: n++ }; objects.push(e); return e; };
  const hill = (a: Vec3, b: Vec3, power: number, up: (i: number) => number = () => 0, more: Partial<Disp> = {}, parent = WORLD) => {
    const s = box(a, b, parent), k = top(s), d = newDisp(geoOf(s).faces[k], power); s.sides[k].disp = { ...d, normals: d.normals.map(() => [0, 0, 1] as Vec3), distances: d.distances.map((_, i) => up(i)), ...more }; return s;
  };
  for (let i = 0; i < 3; i++) for (const s of [0, 1]) { const lo: Vec3 = [-16, -16, -16], hi: Vec3 = [528, 528, 272]; if (s) lo[i] = i === 2 ? 256 : 512; else hi[i] = 0; box(lo, hi); }
  ent('info_player_start', [400, 400, 8]);
  const data = (): MapData => ({ objects, meta: blankMeta() });
  return { box, ent, hill, data, build: () => { const r = mbsp(data(), { material, name: 'Test', prop: () => undefined }); return { ...r, b: readBSP(writeBSP(r.bsp)) }; } };
}
/** The hulls as corners of the grid, read back from bytes: an edge runs forwards the first time and backwards the second. */
function hulls(d: Uint8Array) {
  let at = 4 + d[0] * 5;
  const out = Array.from({ length: d[0] }, (_, h) => { const [tris, , edges, , base] = d.subarray(4 + h * 5), T = at, E = at + tris * 4, seen = new Set<number>(); at = E + edges * 2; return Array.from({ length: tris }, (_, t) => [0, 1, 2].map((k) => { const e = d[T + t * 4 + k], back = seen.has(e); seen.add(e); return d[E + e * 2 + (back ? 1 : 0)] + base; })); });
  expect(at).toBe(d.length); return out;
}

describe('displacements', () => {
  test('a brush with one is only that surface', () => {
    const m = hall(); m.hill([64, 64, 0], [192, 192, 16], 3, (i) => i % 9 * 2); expect(unfit(m.data(), material)).toBeUndefined();
    const { b, report } = m.build(), [d] = dispInfos(b), F = faces(b), f = F[d.face];
    expect(report).toMatchObject({ brushes: 6, faces: 7, leak: null, warnings: [] }); expect(brushes(b)).toHaveLength(6);
    expect(f).toMatchObject({ dispinfo: 0, onNode: 0, numedges: 4, smoothing: 0 }); expect(models(b)[0].numfaces).toBe(F.length); expect([...leafFaces(b)]).not.toContain(d.face);
    expect(d).toMatchObject({ power: 3, contents: 1, firstVert: 0, firstTri: 0 }); expect(dispVerts(b)).toHaveLength(81); expect(b.lumps[LUMP.DISP_TRIS].data).toHaveLength(256);
    expect(b.lumps[LUMP.DISP_SAMPLES].data).toHaveLength((f.size[0] + 1) * (f.size[1] + 1) * 4);
  });
  test('the light reads it where the map has it', () => {
    const m = hall(); m.hill([64, 64, 0], [192, 192, 16], 2, (i) => i); const s = readScene(m.build().b), [d] = s.disps, w = 5;
    expect(s.disps).toHaveLength(1); d.pts.forEach((p, i) => expect(p[2]).toBeCloseTo(16 + i, 4)); expect(d.normals.every((n) => n[2] > 0)).toBe(true); expect(d.pts).toHaveLength(w * w);
  });
  test('flags and tags are kept, and an entity has to do without', () => {
    const m = hall(); m.hill([64, 64, 0], [192, 192, 16], 2, undefined, { flags: '6', tags: Array.from({ length: 32 }, (_, i) => [0, 1, 8, 9, 2, 6, 3, 48][i % 8]) });
    const { b } = m.build(), T = new Uint16Array(b.lumps[LUMP.DISP_TRIS].data.slice().buffer); expect(dispInfos(b)[0].minTess >>> 0).toBe(0x80000006); expect([...T.slice(0, 8)]).toEqual([0, 2, 4, 6, 0, 2, 0, 4]);
    const door = hall(), e = door.ent('func_brush', [0, 0, 0]); door.hill([64, 64, 0], [192, 192, 16], 2, undefined, {}, e.uid); const r = door.build(); expect(r.report.warnings.join()).toMatch(/only work in the world/); expect(dispInfos(r.b)).toHaveLength(0); expect(brushes(r.b)).toHaveLength(7);
    const part = hall(), p = part.ent('func_detail', [0, 0, 0]); part.hill([64, 64, 0], [192, 192, 16], 2, undefined, {}, p.uid); expect(dispInfos(part.build().b)).toHaveLength(1);
  });
  test('light that is too fine for the game is made coarser', () => {
    const m = hall(), s = m.hill([32, 32, 0], [480, 480, 16], 2); for (const x of s.sides) x.lightmap = 1; const { b, report } = m.build();
    expect(report.warnings).toHaveLength(1); expect(Math.max(...faces(b)[dispInfos(b)[0].face].size)).toBeLessThanOrEqual(125);
  });
  test('never more light samples than the game takes', () => {
    // 13 units come out as 12 after rounding, and 1600 units then hold 134 samples.
    const m = hall(), s = m.hill([64, 64, 0], [1664, 192, 16], 2), k = top(s), d = s.sides[k]; d.lightmap = 12; expect([12, 13].map((lightmap) => lightStep({ ...d, lightmap }))).toEqual([12, 12]);
    const { b, report } = m.build(), f = faces(b)[dispInfos(b)[0].face]; expect(Math.max(...f.size)).toBeLessThanOrEqual(125); expect(report.warnings.join()).toContain('at most 125');
  });
  test('light samples follow the sides', () => {
    const s = buildShape('box', { min: [0, 0, 0], max: [128, 64, 16] }, O, 'WALL')[0], poly = flatTile(0, 0, 128, 64), d = newDisp(poly, 2); s.sides[0].lightmap = 16;
    expect(lightStep(s.sides[0])).toBe(16); expect(dispSize(d, poly, 16)).toEqual([9, 5]); expect(dispSize({ ...d, start: poly[1] }, poly, 16)).toEqual([5, 9]); expect(cornersOf({ ...d, start: [127, 63, 0] }, poly)[0]).toEqual(poly[2]);
  });
  test('neighbours: whole sides, halves and corners', () => {
    const [a, b, c, d] = dispNear([flatTile(0, 0), flatTile(128, 0), flatTile(128, 128), flatTile(0, 128, 64)]);
    expect(a.edges[2][0]).toEqual({ to: 1, turn: 0, span: 0, there: 0 }); expect(b.edges[0][0]).toMatchObject({ to: 0 }); expect(a.corners[2]).toEqual([2]); expect(c.corners[0]).toEqual([0]);
    expect(a.edges[1]).toEqual([{ to: 3, turn: 0, span: 1, there: 0 }, null]); expect(d.edges[3][0]).toEqual({ to: 0, turn: 0, span: 0, there: 1 });
    // Corners that were pulled apart do not touch.
    const two = [flatTile(0, 0), flatTile(128, 128)], up = two.map((p, i) => p.map((q) => add(q, [0, 0, i * 8]))); expect(dispNear(two)[0].corners[2]).toEqual([1]); expect(dispNear(two, up)[0].corners[2]).toEqual([]);
  });
  test('points a coarser neighbour lacks are left out on both sides', () => {
    const near = dispNear([flatTile(0, 0), flatTile(128, 0)]), [fine, coarse] = dispAllowed([3, 2], near), row = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((y) => fine[y * 9 + 8]);
    expect(row).toEqual([1, 0, 1, 0, 1, 0, 1, 0, 1]); expect(coarse.every((x) => x === 1)).toBe(true);
    // What is left still covers the whole square once.
    const t = dispMesh(3, fine); let area = 0; for (let i = 0; i < t.length; i += 3) { const [p, q, r] = [t[i], t[i + 1], t[i + 2]].map((v) => [v % 9, Math.floor(v / 9)]); expect([p, q, r].every(([x, y]) => fine[y * 9 + x])).toBe(true); area += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2; } expect(area).toBe(64);
  });
  test('hulls are closed and hold every point', () => {
    for (const power of [2, 3, 4]) {
      const n = 2 ** power, w = n + 1, pts = Array.from({ length: w * w }, (_, i): Vec3 => [i % w * 16, Math.floor(i / w) * 16, Math.sin(i * 7.3) * 20]), list = hulls(physDisp(pts, power, dispMesh(power))); expect(list).toHaveLength(power === 4 ? 2 : 1);
      list.forEach((tris, h) => {
        const used = new Map<string, number>(); for (const t of tris) t.forEach((v, i) => { const k = `${v},${t[(i + 1) % 3]}`; used.set(k, (used.get(k) ?? 0) + 1); }); for (const [k, c] of used) { expect(c).toBe(1); expect(used.has(k.split(',').reverse().join())).toBe(true); }
        const rows = power === 4 ? [h * 8, h * 8 + 8] : [0, n];
        for (const t of tris) { const [a, b, c] = t.map((v) => pts[v]), x = cross(sub(b, a), sub(c, a)), m = mul(x, 1 / len(x)); for (let i = rows[0] * w; i < (rows[1] + 1) * w; i++) expect(dot(m, sub(pts[i], a))).toBeLessThan(0.05); }
      });
    }
    const flat = Array.from({ length: 25 }, (_, i): Vec3 => [i % 5, Math.floor(i / 5), 0]); expect(hullOf(flat, flat.map((_, i) => i))).toBeNull(); expect(hulls(physDisp(flat, 2, dispMesh(2)))[0]).toHaveLength(6); expect(dist(flat[0], flat[1])).toBe(1);
  });
  test('a size the game does not know goes to vbsp', () => {
    for (const [power, ok] of [[2, true], [4, true], [5, false], [0.5, false], [-3, false]] as const) { const m = hall(), s = m.hill([128, 128, 0], [256, 256, 16], 2); s.sides[top(s)].disp!.power = power; expect(unfit(m.data(), material) === undefined).toBe(ok); }
  });
});
