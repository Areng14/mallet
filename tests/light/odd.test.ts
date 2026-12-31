import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { dispInfos, LUMP, readBSP } from '../../src/core/bsp';
import { Bvh } from '../../src/light/bvh';
import { readLight } from '../../src/light/lightmap';
import { readLights } from '../../src/light/lights';
import { normalAt } from '../../src/light/luxels';
import { readArgs } from '../../src/light/options';
import { lightFace } from '../../src/light/ref';
import { KIND, readScene } from '../../src/light/scene';

// Things found by trying to break the lighting step. A ray that is not made of numbers meets every box in the map and can hang the graphics card.
const load = (n: string) => readBSP(readFileSync(path.join(import.meta.dirname, 'maps', n + '.bsp')));
const lamp = (o: Record<string, string>) => Object.entries({ classname: 'light', origin: '1 2 3', _light: '255 255 255 200', ...o }).map(([key, value]) => ({ key, value }));
const lit = (o: Record<string, string>) => readLights([lamp(o)], false);

test('the 50% and 0% distance in one place fade in a straight line, as vrad does', () => {
  const r = lit({ _fifty_percent_distance: '100', _zero_percent_distance: '100' }), l = r.lights[0];
  expect(l.constant).toBe(0); expect(l.quadratic).toBe(0); expect(l.linear).toBeGreaterThan(0); expect(Number.isFinite(l.linear) && l.color.every(Number.isFinite)).toBe(true);
  expect(r.warnings.join()).toContain('straight line');
});
test('a light with a number that is far too big is left out and said', () => {
  for (const o of [{ _light: '1e300 1 1 1e300' }, { _constant_attn: '1e400' }, { origin: '1e400 0 0' }] as Record<string, string>[]) { const r = lit(o); expect(r.lights).toEqual([]); expect(r.warnings.join()).toContain('far too big'); }
});
test('styles no map can hold are always on, and the last good one is kept', () => {
  // Below zero they would be taken for the sun and for lamps that light nothing. 255 marks an empty place.
  for (const s of ['-1', '-2', '-3', '255', '256', '1000']) { const r = lit({ style: s }); expect(r.lights[0].style).toBe(0); expect(r.warnings.join()).toContain(`style ${s}.`); }
  for (const s of [0, 33, 254]) { const r = lit({ style: String(s) }); expect(r.lights[0].style).toBe(s); expect(r.warnings).toEqual([]); }
});
test('ground crushed to a point or holding broken numbers still gives rays a place and a normal', () => {
  const b = load('p2_disp'), d = dispInfos(b)[0], w = 2 ** d.power + 1, s0 = readScene(b).disps[0], broken = (f: (v: Float32Array) => void) => { const data = b.lumps[LUMP.DISP_VERTS].data.slice(); f(new Float32Array(data.buffer)); return { ...b, lumps: b.lumps.map((l, i) => i === LUMP.DISP_VERTS ? { ...l, data } : l) }; };
  const at = (v: Float32Array, i: number) => (d.firstVert + i) * 5;
  const maps = [
    broken((v) => { for (let i = 0; i < w * w; i++) { const o = at(v, i), was = [0, 1, 2].map((a) => s0.pts[i][a] - v[o + a] * v[o + 3]); for (let a = 0; a < 3; a++) v[o + a] = s0.pts[0][a] - was[a]; v[o + 3] = 1; } }),
    broken((v) => { for (const i of [0, 7, w * w - 1]) v[at(v, i) + 3] = NaN; v[at(v, 9)] = Infinity; }),
  ];
  for (const m of maps) { const s = readScene(m); expect([...s.pos].every(Number.isFinite)).toBe(true); expect([...s.occluders.pos].every(Number.isFinite)).toBe(true); for (let i = 0; i < s.normal.length; i += 3) expect(Math.hypot(s.normal[i], s.normal[i + 1], s.normal[i + 2])).toBeCloseTo(1, 3); }
});
test('a corner whose normals cancel out falls back to the face', () => {
  const f = readScene(load('p2_shadow')).frames.find((x) => x)!, g = { ...f, vnormals: f.poly.map(() => [0, 0, 0] as typeof f.normal) };
  for (const p of f.poly) expect(normalAt(g, p)).toEqual(f.normal);
});
test('ground made of glass holds back no light, as in vrad', () => {
  const b = load('p2_disp'), s = readScene(b), D = dispInfos(b), glass = D.filter((d) => !(d.contents & 0x4081)), bvh = new Bvh(s.occluders.pos, s.occluders.count);
  expect(glass.length).toBe(1);
  const owners = new Set([...s.occluders.owner].filter((_, i) => s.occluders.kind[i] === KIND.disp)); expect(owners.size).toBe(D.length - 1); expect(owners.has(glass[0].face)).toBe(false);
  // The floor below it, against Valve's vrad with no bounces.
  let e = 0, a = 0;
  for (const l of readLight(b, 'hdr')) { const f = s.frames[l.face]!; if (f.normal[2] < 0.99 || f.face.dispinfo >= 0) continue; const r = lightFace(s, bvh, f), n = l.w * l.h; for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) { e += Math.abs(r[k * l.sets * 3 + c] - l.styles[0].rgb[k * 3 + c]); a += l.styles[0].rgb[k * 3 + c]; } }
  expect(a).toBeGreaterThan(0); expect(e / a).toBeLessThan(0.006);
}, 60000);
test('an option typed without its value never eats the next option', () => {
  for (const o of ['-lights', '-threads', '-game']) expect(readArgs([o, '-ao']).set.shade).toBeDefined();
  const r = readArgs(['-lights', '-ao']); expect(r.set.rad).toBeUndefined(); expect(r.valve).toEqual([]); expect(r.notes[0]).toContain('needs a file name');
  expect(readArgs(['-threads', '4', '-game', 'C:/a b', '-lights', 'x.rad'])).toEqual({ set: { rad: ['x.rad'] }, valve: ['-threads', '4', '-game', 'C:/a b', '-lights', 'x.rad'], notes: [] });
});
test('loose words are not handed to vrad, which would print its help and stop', () => {
  const r = readArgs(['-ao', '0.5', '', '--ao']); expect(r.valve).toEqual([]); expect(r.notes.length).toBe(2);
  expect(readArgs(['-zzz', '3']).valve).toEqual(['-zzz', '3']);
});
