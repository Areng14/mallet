import { describe, expect, test } from 'vitest';
import { faces, LUMP, planes, readBSP, texNames, writeBSP } from '../src/core/bsp';
import { newEntity } from '../src/core/doc';
import type { Vec3 } from '../src/core/math';
import { type MbspMaterial, mbsp, SURF } from '../src/core/mbsp';
import { clip, grow, join, roomAt, sheet, volume } from '../src/core/mbsptree';
import { type Entity, type Obj, type Solid, WORLD } from '../src/core/model';
import { buildShape } from '../src/core/shapes';
import type { Plane } from '../src/core/solid';
import { blankMeta, type MapData } from '../src/core/vmf';

const O = { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 };
const plain: MbspMaterial = { contents: 1, flags: 0, width: 512, height: 512, reflectivity: [0.5, 0.5, 0.5], surfaceprop: 'default' };
const MATS: Record<string, Partial<MbspMaterial>> = { WALL: {}, GLASS: { contents: 2 }, HINT: { contents: 0, flags: SURF.nodraw | SURF.hint | SURF.nolight }, SKIP: { contents: 0, flags: SURF.nodraw | SURF.skip | SURF.nolight } };
function make() {
  const objects: Obj[] = []; let n = 10;
  const box = (a: Vec3, b: Vec3, mat = 'WALL', parent = WORLD): Solid => { const s = { ...buildShape('box', { min: a, max: b }, O, 'WALL')[0], uid: n, id: n++, parent }; objects.push(s); for (const x of s.sides) { x.material = mat; x.id = n++; } return s; };
  const ent = (cls: string, at?: Vec3, more: [string, string][] = []): Entity => { const e = { ...newEntity([['classname', cls], ...(at ? [['origin', at.join(' ')] as [string, string]] : []), ...more]), uid: n, id: n++ }; objects.push(e); return e; };
  const room = (a: Vec3, b: Vec3, but = -1) => { for (let i = 0; i < 3; i++) for (const s of [0, 1]) { if (i * 2 + s === but) continue; const lo = a.map((x) => x - 16) as Vec3, hi = b.map((x) => x + 16) as Vec3; if (s) lo[i] = b[i]; else hi[i] = a[i]; box(lo, hi); } };
  return { box, ent, room, data: (): MapData => ({ objects, meta: blankMeta() }) };
}
const build = (m: ReturnType<typeof make>) => { const r = mbsp(m.data(), { material: (n) => MATS[n] ? { ...plain, ...MATS[n] } : undefined, name: 'test' }); return { ...r, bytes: writeBSP(r.bsp), b: readBSP(writeBSP(r.bsp)) }; };
const top = (s: Solid, z: number) => s.sides.find((x) => x.plane.every((p) => p[2] === z))!;
const up = (b: ReturnType<typeof readBSP>, z: number) => { const P = planes(b); return faces(b).map((f, i) => ({ ...f, i })).filter((f) => { const p = P[f.planenum]; return p.type === 2 && Math.abs(p.dist) === z && p.normal[2] > 0; }); };
const u16 = (d: Uint8Array) => [...new Uint16Array(d.slice().buffer)];

describe('the tree', () => {
  test('cutting loses no space, and its openings join up', () => {
    const at: Plane[] = [{ n: [1, 0, 0], d: 30 }, { n: [0.6, 0.8, 0], d: 50 }], quad = (x: number): Vec3[] => [[x, 0, 0], [x, 100, 0], [x, 100, 100], [x, 0, 100]], slope: Vec3[] = [[83.333333, 0, 0], [83.333333, 0, 100], [0, 62.5, 100], [0, 62.5, 0]];
    const g = grow([sheet(quad(30), 0), sheet(slope, 2)], { min: [0, 0, 0], max: [100, 100, 100] }, (p) => at[p >> 1], () => undefined); join(g, false);
    expect(g.rooms.length).toBe(4); expect(g.rooms.reduce((s, r) => s + volume(r), 0)).toBeCloseTo(1e6, 3);
    const seen = new Set([g.rooms[0]]), l = [g.rooms[0]]; for (let r = l.pop(); r; r = l.pop()) for (const q of r.gates) for (const o of [q.front, q.back]) if (!seen.has(o)) { seen.add(o); l.push(o); }
    expect(seen.size).toBe(4); expect(roomAt(g.root, [10, 10, 10])).not.toBe(roomAt(g.root, [90, 90, 10]));
  });
  test('an opening beside a thin wedge is not given to one side whole', () => {
    // The second cut runs from just under the first one to well over it, so close that a short opening looks flat against both.
    const l = Math.hypot(600, 0.21), over: Plane = { n: [-0.21 / l, 600 / l, 0], d: 99.99 * 600 / l }; let cut = false;
    const g = grow([], { min: [0, 0, 0], max: [600, 200, 100] }, () => over, (r) => {
      if (r.box.min[1] === 0 && r.box.max[1] === 200) return { n: [0, 1, 0], d: 100 };
      if (r.box.max[1] <= 100.001) return r.box.min[0] < 50 && r.box.max[0] > 50 ? { n: [1, 0, 0], d: 50 } : undefined;
      if (cut) return; cut = true; return over;
    }); join(g, false); expect(g.rooms).toHaveLength(4);
    for (let x = 2; x < 600; x += 4) { const a = roomAt(g.root, [x, 99.999, 50]), b = roomAt(g.root, [x, 100.0005, 50]); expect(a.gates.some((q) => q.front === b || q.back === b), `at ${x}`).toBe(true); }
  });
  test('a sheet along a wall cuts nothing', () => { expect(grow([sheet([[99.95, 0, 0], [99.95, 100, 0], [99.95, 100, 100]], 0)], { min: [0, 0, 0], max: [100, 100, 100] }, () => ({ n: [1, 0, 0], d: 99.95 }), () => undefined).rooms).toHaveLength(1); });
  test('a flat piece is only copied when it is cut', () => {
    const p: Vec3[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]; expect(clip(p, { n: [1, 0, 0], d: 10 })).toBe(p); expect(clip(p, { n: [1, 0, 0], d: -1 })).toHaveLength(0);
    expect(clip(p, { n: [1, 0, 0], d: 4 })).toEqual([[0, 0, 0], [4, 0, 0], [4, 10, 0], [0, 10, 0]]);
  });
});
describe('faces of mbsp', () => {
  test('a surface stays whole where only the tree is cut', () => {
    const m = make(); m.room([0, 0, 0], [512, 400, 256]); m.box([200, 0, 0], [216, 400, 128]); m.ent('info_player_start', [50, 50, 8]);
    const { report, b } = build(m); expect(report.clusters).toBeGreaterThan(1); expect(report.leak).toBeNull();
    // The ceiling runs over the wall that parts the floor.
    expect(faces(b).filter((f) => { const p = planes(b)[f.planenum]; return p.type === 2 && Math.abs(p.dist) === 256; })).toHaveLength(1); expect(up(b, 0)).toHaveLength(2);
  });
  test('neighbours that look the same become one face, which names its brushes', () => {
    const m = make(); m.room([0, 0, 0], [256, 128, 128], 4); m.box([0, 0, -16], [128, 128, 0]); m.box([128, 0, -16], [256, 128, 0]); m.ent('info_player_start', [50, 50, 8]);
    const { b, report } = build(m), f = up(b, 0); expect(report.leak).toBeNull(); expect(f).toHaveLength(1); expect(f[0].area).toBeCloseTo(256 * 128, 0);
    const list = u16(b.lumps[LUMP.FACEBRUSHLIST].data).slice(f[0].i * 2, f[0].i * 2 + 2), all = u16(b.lumps[LUMP.FACEBRUSHES].data); expect(list[0]).toBe(2); expect(all.slice(list[1], list[1] + 2).sort()).toEqual([5, 6]);
  });
  test('a side that something names is not joined to its neighbour', () => {
    const m = make(); m.room([0, 0, 0], [256, 128, 128], 4); const s = m.box([0, 0, -16], [128, 128, 0]); m.box([128, 0, -16], [256, 128, 0]); m.ent('info_player_start', [50, 50, 8]); m.ent('info_no_dynamic_shadow', [60, 60, 0], [['sides', String(top(s, 0).id)]]);
    expect(up(build(m).b, 0)).toHaveLength(2);
  });
  test('what is not drawn hides nothing on the same plane', () => {
    const m = make(); m.room([0, 0, 0], [256, 256, 256]); m.box([0, 0, 0], [256, 256, 64], 'SKIP').sides.forEach((x) => { if (x.plane.every((p) => p[2] === 64)) x.material = 'HINT'; });
    const e = m.ent('func_detail'); m.box([64, 64, 32], [128, 128, 64], 'GLASS', e.uid); m.ent('info_player_start', [20, 20, 8]);
    const { b } = build(m); expect(texNames(b)).toContain('GLASS'); expect(up(b, 64)).toHaveLength(1);
  });
  test('a slit thinner than a fifth of a unit does not leak, a wider one does', () => {
    const hall = (gap: number) => { const m = make(); m.box([-64, -64, -16], [320, 320, -gap]); m.box([-16, -16, 128], [272, 272, 144]); m.box([-16, -16, 0], [0, 272, 128]); m.box([256, -16, 0], [272, 272, 128]); m.box([0, -16, 0], [256, 0, 128]); m.box([0, 256, 0], [256, 272, 128]); m.ent('info_player_start', [50, 50, 8]); return build(m).report.leak; };
    expect(hall(0.1)).toBeNull(); expect(hall(0.15)).toBeNull(); expect(hall(1)?.from).toBe('info_player_start');
  });
  test('an entity that stands on the edge of a brush still finds the inside', () => {
    const m = make(); m.room([0, 0, 0], [256, 256, 128]); m.box([100, 100, 0], [140, 140, 32]); m.ent('info_player_start', [100, 100, 8]);
    const { report } = build(m); expect(report.leak).toBeNull(); expect(report.warnings).toEqual([]); expect(report.faces).toBe(14);
  });
  test('the same map gives the same file', () => {
    const m = () => { const m = make(); m.room([0, 0, 0], [2000, 1500, 400]); for (let i = 0; i < 30; i++) m.box([i * 60 + 20, (i * 370) % 1300, 0], [i * 60 + 60, (i * 370) % 1300 + 90, 50 + i * 7]); m.ent('info_player_start', [5, 5, 390]); return build(m).bytes; };
    expect(Buffer.from(m()).equals(Buffer.from(m()))).toBe(true);
  });
});
