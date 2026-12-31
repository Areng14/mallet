import { existsSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fitRect, readRects, rectsInVTF, writeRects } from '../src/core/hotspot';
import { dressed, readMDL } from '../src/core/mdl';
import type { Vec3 } from '../src/core/math';
import { newSide, uvAt } from '../src/core/solid';
import { Vpk } from '../electron/vpk';

const wall: Vec3[] = [[0, 0, 0], [256, 0, 0], [256, 0, 32], [0, 0, 32]], n: Vec3 = [0, -1, 0], side = newSide([wall[0], wall[1], wall[2]], 'x');
const box = (s: ReturnType<typeof newSide>, p: Vec3[]) => { const q = p.map((x) => uvAt(s, x)); return [Math.min(...q.map((x) => x[0])), Math.min(...q.map((x) => x[1])), Math.max(...q.map((x) => x[0])), Math.max(...q.map((x) => x[1]))].map((x) => Math.round(x * 100) / 100 + 0); };
test('rect files are read and written', () => { const t = 'Rectangles\n{\n rectangle\n {\n  min "0 0"\n  max "512 32"\n }\n rectangle\n {\n  min "512 0"\n  max "768 32"\n  properties { rotate 1 reflect 1 }\n alt 1 }\n}'; const l = readRects(t); expect(l).toEqual([{ x: 0, y: 0, w: 512, h: 32 }, { x: 512, y: 0, w: 256, h: 32, turn: true, flip: true, alt: true }]); expect(readRects(writeRects(l))).toEqual(l); });
test('a long wall takes the long piece and fills it', () => { const s = fitRect(side, wall, n, [{ x: 0, y: 0, w: 512, h: 512 }, { x: 0, y: 512, w: 1024, h: 128 }]); expect(box(s, wall)).toEqual([0, 512, 1024, 640]); });
test('a tall wall takes the same piece turned', () => { const tall: Vec3[] = [[0, 0, 0], [32, 0, 0], [32, 0, 256], [0, 0, 256]], s = fitRect(side, tall, n, [{ x: 0, y: 512, w: 1024, h: 128, turn: true }]); expect(box(s, tall)).toEqual([0, 512, 1024, 640]); expect(Math.abs(s.u.axis[2])).toBe(1); });
test('mirroring stays inside the piece, and pictures are not flipped by accident', () => { const r = { x: 64, y: 32, w: 256, h: 32, flip: true }; for (const v of [0, 0.4, 0.9]) expect(box(fitRect(side, wall, n, [r], { random: () => v }), wall)).toEqual([64, 32, 320, 64]); const s = fitRect(side, wall, n, [{ ...r, flip: false }]); expect(s.u.scale).toBeGreaterThan(0); expect(s.v.scale).toBeGreaterThan(0); });
test('a tilted face lines up with its own edges', () => { const c = Math.cos(0.4), q = Math.sin(0.4), t = wall.map(([x, , z]) => [x * c - z * q, 0, x * q + z * c] as Vec3); expect(box(fitRect(side, t, n, [{ x: 0, y: 0, w: 1024, h: 128 }]), t)).toEqual([0, 0, 1024, 128]); });
test('the second set is only used when asked for', () => { const l = [{ x: 0, y: 0, w: 1024, h: 128 }, { x: 0, y: 256, w: 1024, h: 128, alt: true }]; expect(box(fitRect(side, wall, n, l), wall)[1]).toBe(0); expect(box(fitRect(side, wall, n, l, { alt: true }), wall)[1]).toBe(256); });
test('boxes inside a texture file are read', () => { const b = new Uint8Array(120), v = new DataView(b.buffer); v.setUint32(0, 0x465456, true); v.setUint32(4, 7, true); v.setUint32(8, 3, true); v.setUint32(68, 1, true); b[80] = 0x2b; v.setUint32(84, 96, true); b[96] = 1; v.setUint16(98, 1, true); b[100] = 1; [8, 16, 72, 48].forEach((x, i) => v.setUint16(101 + i * 2, x, true)); expect(rectsInVTF(b)).toEqual([{ x: 8, y: 16, w: 64, h: 32, turn: true }]); });

const P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2/portal2/pak01_dir.vpk';
test.skipIf(!existsSync(P2))("Portal 2's models with swappable parts", async () => {
  const v = await Vpk.open(P2), all = ['models/weapons/w_portalgun.mdl', 'models/npcs/monsters/monster_a.mdl', 'models/npcs/monsters/monster_a_box.mdl', 'models/effects/cappoint_hologram.mdl', 'models/props/metal_box.mdl']; let some = 0, odd = 0;
  for (const f of all) { const r = (x: string) => (v.files.has(f.slice(0, -4) + x) ? v.read(v.files.get(f.slice(0, -4) + x)!) : Promise.resolve(null)); const [a, b, c] = await Promise.all([r('.mdl'), r('.vvd'), r('.dx90.vtx')]); if (!a || !b || !c) continue; const m = readMDL(a, b, c), p = m.parts.find((x) => x.forms.length > 1); if (!p) continue; some++; if (f.includes('w_portalgun')) expect([0, 1].map((b) => dressed(m, b).length)).toEqual([1, 2]); const tris = m.parts.flatMap((x) => x.forms.flatMap((y) => y.meshes)); if (tris.some((g) => g.pos.some((x) => !Number.isFinite(x) || Math.abs(x) > 20000))) odd++; expect(dressed(m, 0).length).toBe(m.meshes.length); }
  await v.close(); expect(some).toBeGreaterThan(3); expect(odd).toBe(0);
}, 40000);
