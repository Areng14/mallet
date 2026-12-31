import { existsSync } from 'node:fs';
import { expect, test } from 'vitest';
import { applyPoint, applyVec, compose, type Mat, rotation, translation, type Vec3 } from '../src/core/math';
import { Drop, type Hull, hullOf, readPHY, slab, touch } from '../src/core/physics';
import { Vpk } from '../electron/vpk';

const box = (a: Vec3, b: Vec3): Hull => hullOf([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? a[0] : b[0], i & 2 ? a[1] : b[1], i & 4 ? a[2] : b[2]]))!;
const floor = box([-512, -512, -16], [512, 512, 0]), crate = box([-16, -16, -16], [16, 16, 16]);
const run = (items: { id: number; hulls: Hull[]; at: Mat }[], world = [floor]) => { const d = new Drop(items, world).begin(); while (!d.done) d.step(); const m = d.moves(-1000); return { at: (id: number, p: Vec3) => applyPoint(m.get(id)!, applyPoint(items.find((x) => x.id === id)!.at, p)), up: (id: number) => applyVec(compose(m.get(id)!, items.find((x) => x.id === id)!.at), [0, 0, 1])[2], time: d.time, m }; };

test('boxes touch where they should', () => { const t = touch(box([-1, -1, -0.1], [1, 1, 2]), box([-8, -8, -4], [8, 8, 0]))!; expect(t.n.map((x) => Math.round(x) + 0)).toEqual([0, 0, 1]); expect(t.pts).toHaveLength(4); expect(t.pts.every((p) => Math.abs(p.deep - 0.1) < 1e-6)).toBe(true); expect(touch(box([0, 0, 2], [1, 1, 3]), floor)).toBeNull(); });
test('a crate falls flat and stays put', () => { const r = run([{ id: 1, hulls: [crate], at: translation([0, 0, 120]) }]), c = r.at(1, [0, 0, 0]); expect(c[2]).toBeCloseTo(16, 0); expect(Math.hypot(c[0], c[1])).toBeLessThan(1); expect(r.up(1)).toBeGreaterThan(0.999); expect(r.time).toBeLessThan(4); });
test('a tipped crate lands on a face', () => { const r = run([{ id: 1, hulls: [crate], at: compose(translation([0, 0, 90]), compose(rotation(0, 33), rotation(1, 21))) }]); expect(r.at(1, [0, 0, 0])[2]).toBeCloseTo(16, 0); });
test('crates stack', () => { const r = run([1, 2, 3].map((i) => ({ id: i, hulls: [crate], at: translation([i * 2, 0, i * 48]) }))); expect([1, 2, 3].map((i) => Math.round(r.at(i, [0, 0, 0])[2] / 4) * 4)).toEqual([16, 48, 80]); });
test('a slope lets a box rest but not a barrel', () => {
  const ramp = hullOf([[-256, -128, 0], [-256, 128, 0], [256, -128, 0], [256, 128, 0], [-256, -128, 256], [-256, 128, 256]])!, barrel = hullOf(Array.from({ length: 24 }, (_, i) => [Math.cos((i >> 1) * Math.PI / 6) * 16, i & 1 ? 24 : -24, Math.sin((i >> 1) * Math.PI / 6) * 16] as Vec3))!;
  const r = run([{ id: 1, hulls: [crate], at: translation([-128, -64, 220]) }, { id: 2, hulls: [barrel], at: translation([-128, 64, 220]) }], [box([-2048, -2048, -16], [2048, 2048, 0]), ramp]); expect(r.at(1, [0, 0, 0])[0]).toBeLessThan(-60); expect(r.at(2, [0, 0, 0])[0]).toBeGreaterThan(120);
});
test('a hollow thing keeps its hollow, and terrain holds it', () => {
  const tray = [box([-32, -32, 0], [32, 32, 4]), box([-32, -32, 0], [-28, 32, 24]), box([28, -32, 0], [32, 32, 24]), box([-32, -32, 0], [32, -28, 24]), box([-32, 28, 0], [32, 32, 24])], ball = box([-6, -6, -6], [6, 6, 6]);
  const land = [slab([-200, -200, 0], [200, -200, 0], [200, 200, 0], [0, 0, 1])!, slab([-200, -200, 0], [200, 200, 0], [-200, 200, 0], [0, 0, 1])!], r = run([{ id: 1, hulls: tray, at: translation([0, 0, 2]) }, { id: 2, hulls: [ball], at: translation([0, 0, 60]) }], land); expect(r.at(1, [0, 0, 0])[2]).toBeCloseTo(0, 0); expect(r.at(2, [0, 0, 0])[2]).toBeCloseTo(10, 0);
});
test('something already in the floor is lifted out, not thrown', () => { const c = run([{ id: 1, hulls: [crate], at: translation([0, 0, 10]) }]).at(1, [0, 0, 0]); expect(c[2]).toBeCloseTo(16, 0); });
test('things that fall out of the map are left where they were', () => { expect(run([{ id: 1, hulls: [crate], at: translation([4000, 0, 0]) }]).m.size).toBe(0); });

const P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2/portal2/pak01_dir.vpk';
test.skipIf(!existsSync(P2))("Portal 2's collision files match its models", async () => {
  const v = await Vpk.open(P2); let n = 0, bad = 0, off = 0; const all = [...v.files.keys()].filter((f) => f.endsWith('.phy') && f.startsWith('models/props')), few = all.filter((_, i) => i % Math.ceil(all.length / 250) === 0);
  for (const f of few) { const p = readPHY(await v.read(v.files.get(f)!)); n++; if (!p.length) { bad++; continue; } const m = await v.read(v.files.get(f.replace(/\.phy$/, '.mdl'))!), d = new DataView(m.buffer, m.byteOffset), lo = [0, 1, 2].map((a) => d.getFloat32(104 + a * 4, true)), hi = [0, 1, 2].map((a) => d.getFloat32(116 + a * 4, true)); const q = p.flat(); if ([0, 1, 2].some((a) => Math.min(...q.map((x) => x[a])) < lo[a] - 6 || Math.max(...q.map((x) => x[a])) > hi[a] + 6)) off++; }
  await v.close(); console.log(`${n} files, ${bad} empty, ${off} outside the model`); expect(n).toBeGreaterThan(100); expect(bad / n).toBeLessThan(0.05); expect(off / n).toBeLessThan(0.1);
}, 40000);
