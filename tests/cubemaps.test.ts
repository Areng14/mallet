import { describe, expect, test } from 'vitest';
import { placeCubemaps } from '../src/core/cubemaps';
import { newEntity } from '../src/core/doc';
import type { Vec3 } from '../src/core/math';
import { classOf, type Entity, keyOf, type Obj, type Solid, WORLD } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import { blankMeta, type MapData, readVMF, writeVMF } from '../src/core/vmf';
import { cubeWay, fillFile } from '../src/light/cubes';
import { FMT, unblock } from '../src/core/vtf';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 };
function make() {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3): Solid => { const s = { ...buildShape('box', { min: a, max: b }, O, 'BRICK/A')[0], uid: n, id: n++, parent: WORLD }; objects.push(s); return s; };
  const ent = (cls: string, at: Vec3): Entity => { const e = { ...newEntity([['classname', cls], ['origin', at.join(' ')]]), uid: n, id: n++ }; objects.push(e); return e; };
  const room = (a: Vec3, b: Vec3) => { for (let i = 0; i < 3; i++) for (const s of [0, 1]) { const lo = a.map((x) => x - 16) as Vec3, hi = b.map((x) => x + 16) as Vec3; if (s) lo[i] = b[i]; else hi[i] = a[i]; box(lo, hi); } };
  return { objects, box, ent, room, data: (): MapData => ({ objects, meta: blankMeta() }) };
}
const hall = () => { const m = make(); m.room([0, 0, 0], [1024, 1024, 256]); m.ent('info_player_start', [100, 100, 8]); return m; };

describe('placing cubemaps', () => {
  test('a room gets one near its middle at eye height', () => {
    const { data, report } = placeCubemaps(hall().data());
    expect(report.added).toHaveLength(1);
    const [x, y, z] = report.added[0]; expect(z).toBe(64);
    for (const v of [x, y]) { expect(v).toBeGreaterThan(256); expect(v).toBeLessThan(768); }
    const again = readVMF(writeVMF(data)).objects.filter((o): o is Entity => o.kind === 'entity' && classOf(o) === 'env_cubemap');
    expect(again.map((e) => keyOf(e, 'origin'))).toEqual([report.added[0].join(' ')]);
    expect(new Set(data.objects.map((o) => o.id)).size).toBe(data.objects.length);
  });
  test('a room that has one is left alone', () => { const m = hall(); m.ent('env_cubemap', [500, 500, 64]); const d = m.data(), r = placeCubemaps(d); expect(r.report.added).toEqual([]); expect(r.data).toBe(d); });
  test('only the room without one gets one', () => {
    const m = hall(); m.ent('env_cubemap', [500, 500, 64]); m.room([2048, 0, 0], [2560, 512, 256]); m.ent('info_target', [2300, 200, 8]);
    const { added } = placeCubemaps(m.data()).report; expect(added).toHaveLength(1); expect(added[0][0]).toBeGreaterThan(2048);
  });
  test('a wall across a room makes it two', () => { const m = hall(); m.box([504, 0, 0], [520, 1024, 256]); m.ent('info_target', [900, 900, 8]); expect(placeCubemaps(m.data()).report.added).toHaveLength(2); });
  test('a sealed space nobody can reach gets none', () => { const m = hall(); m.room([2048, 0, 0], [2560, 512, 256]); expect(placeCubemaps(m.data()).report.added).toHaveLength(1); });
  test('a long corridor gets several', () => { const m = make(); m.room([0, 0, 0], [6144, 256, 192]); m.ent('info_player_start', [100, 100, 8]); const n = placeCubemaps(m.data()).report.added.length; expect(n).toBeGreaterThan(2); expect(n).toBeLessThan(8); });
  test('a leaking map is left alone', () => { const m = hall(); m.objects.splice(0, 1); const r = placeCubemaps(m.data()).report; expect(r.added).toEqual([]); expect(r.message).toContain('leaks'); });
  test('detail does not close a map, and does not open one', () => {
    const plug = (m: ReturnType<typeof hall>, s: Solid) => { const e = m.ent('func_detail', [0, 0, 0]); s.parent = e.uid; };
    const m = hall(); plug(m, m.objects[0] as Solid); expect(placeCubemaps(m.data()).report.message).toContain('leaks');
    const n = hall(); plug(n, n.box([200, 200, 0], [232, 232, 256])); expect(placeCubemaps(n.data()).report.added).toHaveLength(1);
  });
  test('the limit counts the map\'s own', () => { const m = make(); m.room([0, 0, 0], [6144, 256, 192]); m.ent('info_player_start', [100, 100, 8]); expect(placeCubemaps(m.data(), { limit: 2 }).report.added).toHaveLength(2); });
});
describe('drawing cubemaps', () => {
  test('the middles of the faces look along the axes', () => expect([0, 1, 2, 3, 4, 5].map((f) => cubeWay(f, 0, 0).map((x) => Math.round(x) + 0))).toEqual([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]));
  test('faces meet at their edges', () => { const near = (a: Vec3, b: Vec3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i])); near(cubeWay(0, -1, 0), cubeWay(4, 1, 0)); near(cubeWay(0, 0, -1), cubeWay(2, 1, 0)); near(cubeWay(1, 0, 1), cubeWay(3, -1, 0)); });
  test('a file is filled smallest first and keeps its size', () => {
    const size = 4, body = (16 + 4 + 1) * 48, f = new Uint8Array(88 + body), v = new DataView(f.buffer);
    v.setUint32(0, 0x00465456, true); v.setUint32(8, 5, true); v.setUint16(16, size, true); v.setUint16(18, size, true); v.setUint32(20, 0x6000, true); v.setInt32(52, 24, true); v.setUint8(56, 3);
    const out = fillFile(f, (n) => Array.from({ length: 6 }, (_, k) => new Float32Array(n * n * 3).fill(k + 1)))!, w = new DataView(out.buffer);
    expect(out.length).toBe(f.length); expect(w.getUint32(20, true)).toBe(0x600c); expect(f[88]).toBe(0);
    expect(w.getUint16(88, true)).toBe(0x3c00); expect(w.getUint16(88 + 8, true)).toBe(0x4000); expect(w.getUint16(out.length - 8, true)).toBe(0x4600); expect(w.getUint16(out.length - 2, true)).toBe(0x3c00);
    expect(fillFile(new Uint8Array(200), () => [])).toBeNull();
  });
  test('older files have a seventh picture, and a copy in plain colours', () => {
    const make = (kind: number, step: number) => { const f = new Uint8Array(88 + (4 + 1) * 7 * step), v = new DataView(f.buffer); v.setUint32(0, 0x00465456, true); v.setUint32(8, 4, true); v.setUint16(16, 2, true); v.setUint16(18, 2, true); v.setUint32(20, 0x4000, true); v.setInt32(52, kind, true); v.setUint8(56, 2); return f; };
    const draw = (n: number) => Array.from({ length: 6 }, (_, k) => { const p = new Float32Array(n * n * 3); for (let i = 0; i < p.length; i += 3) p[i] = k + 1; return p; });
    const w = fillFile(make(24, 8), draw)!, d = new DataView(w.buffer); expect(w.length).toBe(88 + 5 * 7 * 8);
    // The smallest size first: six faces, then their mean of 3.5. Then the first face of the next size.
    expect([0, 5, 6, 7].map((i) => d.getUint16(88 + i * 8, true))).toEqual([0x3c00, 0x4600, 0x4300, 0x3c00]);
    const p = fillFile(make(3, 3), draw)!; expect(p.length).toBe(88 + 5 * 7 * 3); expect([...p.slice(88, 91)]).toEqual([0, 0, 255]); expect([...fillFile(make(2, 3), draw)!.slice(88, 91)]).toEqual([255, 0, 0]);
  });
  test('compressed colours are unpacked', () => {
    const d = new Uint8Array(8), v = new DataView(d.buffer); v.setUint16(0, 0xf800, true); v.setUint16(2, 0x001f, true); v.setUint32(4, 0b0100, true);
    expect([...unblock({ width: 2, height: 1, data: d }, FMT.DXT1)]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
  });
});
