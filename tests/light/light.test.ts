import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { LUMP, packTexinfos, readBSP, texinfos, vertNormalIndices, vertNormals, withLumps, worldLights } from '../../src/core/bsp';
import { Bvh } from '../../src/light/bvh';
import { compareLight } from '../../src/light/compare';
import { averageOf, readLight, writeLight } from '../../src/light/lightmap';
import { EMIT, readRad } from '../../src/light/lights';
import { packBake } from '../../src/light/props';
import { lightFace } from '../../src/light/ref';
import { placesOf, skyRooms } from '../../src/light/rest';
import { sampleScene, spreadOf } from '../../src/light/samples';
import { glowLights, KIND, readScene } from '../../src/light/scene';

// Little maps lit by the real vrad with no bounces: ce_ by Community Edition's, p2_ by Portal 2's.
const load = (n: string) => readBSP(readFileSync(path.join(import.meta.dirname, 'maps', n + '.bsp')));

describe('light', () => {
  test.each(['ce_shadow', 'ce_bump', 'ce_sun', 'ce_smoothb', 'ce_styles', 'p2_shadow', 'p2_bump', 'p2_spot2', 'p2_tex0010'])('%s: direct light matches vrad', (n) => {
    const b = load(n), s = readScene(b, { rad: readRad(['lights/white001 250 240 205 100 250 240 205 100']) }), bvh = new Bvh(s.occluders.pos, s.occluders.count);
    s.lights.push(...glowLights(s));
    let e = 0, a = 0;
    for (const w of readLight(b, 'hdr')) for (const st of w.styles) {
      const r = lightFace(s, bvh, s.frames[w.face]!, st.style), px = w.w * w.h;
      for (let k = 0; k < px * w.sets; k++) for (let c = 0; c < 3; c++) { e += Math.abs(r[((k % px) * w.sets + Math.floor(k / px)) * 3 + c] - st.rgb[k * 3 + c]); a += st.rgb[k * 3 + c]; }
    }
    expect(a).toBeGreaterThan(0);
    // vrad rounds down to seven bits, which alone is worth about a quarter of a percent.
    expect(e / a).toBeLessThan(0.006);
  }, 60000);
  test('world lights match the lump', () => {
    const b = load('ce_lights'), mine = readScene(b).lights, lump = worldLights(b, LUMP.WORLDLIGHTS_HDR);
    // One of ours is marked to be left out of the lump: it still lights the map.
    expect(mine.length).toBe(lump.length + 1);
    for (const w of lump) {
      const hit = mine.some((l) => l.type === w.type && l.style === w.style && l.color.every((c, i) => Math.abs(c / 255 - w.intensity[i]) <= 1e-4 * Math.max(1e-3, w.intensity[i])) && (l.type === EMIT.sun || l.type === EMIT.sky || l.origin.every((c, i) => Math.abs(c - w.origin[i]) < 0.1)));
      expect(hit, `${w.type} at ${w.origin}`).toBe(true);
    }
  });
  test('light survives being taken out and put back', () => {
    for (const n of ['ce_bump', 'ce_styles', 'p2_shadow', 'p2_bump']) for (const r of n[0] === 'p' ? ['hdr', 'ldr'] as const : ['hdr'] as const) {
      const b = load(n), o = writeLight(b, r, readLight(b, r)), k = r === 'hdr' ? [LUMP.LIGHTING_HDR, LUMP.FACES_HDR] : [LUMP.LIGHTING, LUMP.FACES];
      for (const i of k) expect(Buffer.compare(o.lumps[i].data, b.lumps[i].data), `${n} ${r} lump ${i}`).toBe(0);
    }
  });
  test('smoothed corners match the normals vrad stores', () => {
    const b = load('ce_smoothb'), s = readScene(b), N = vertNormals(b), I = vertNormalIndices(b); let at = 0, bent = 0;
    for (const f of s.frames) { f!.poly.forEach((_, k) => { const n = f!.vnormals?.[k] ?? f!.normal; if (f!.vnormals) bent++; for (let c = 0; c < 3; c++) expect(N[I[at + k] * 3 + c]).toBeCloseTo(n[c], 4); }); at += f!.face.numedges; }
    expect(bent).toBeGreaterThan(0);
  });
  test('scores are zero for a map against itself and right for a known change', () => {
    const b = load('p2_bump'), l = readLight(b, 'hdr');
    expect(compareLight(b, b)).toMatchObject({ median: 0, p95: 0, bias: 0, weighted: 0, skipped: [] });
    for (const f of l) for (const s of f.styles) s.rgb = s.rgb.map((v) => v * 1.5);
    const c = compareLight(writeLight(b, 'hdr', l), b);
    expect(c.bias).toBeCloseTo(0.5, 2); expect(c.weighted).toBeCloseTo(0.5, 2); expect(c.p95).toBeLessThan(0.51);
    expect(() => compareLight(b, load('p2_shadow'))).toThrow(/different faces/);
    expect(averageOf(new Float32Array([1, 1, 1, 9, 9, 9, 2, 2, 2]), 3)).toEqual([2, 2, 2]);
  });
  test('sky whose texture is seen from its edge still lets the sun in', () => {
    const b = load('ce_sun'), T = texinfos(b), sky = (x: typeof b) => readScene(x).occluders.kind.filter((k) => k === KIND.sky).length, n = sky(b);
    expect(n).toBeGreaterThan(0);
    for (const t of T) if (t.flags & 4) { t.light[4] = t.light[0]; t.light[5] = t.light[1]; t.light[6] = t.light[2]; }
    expect(sky(withLumps(b, { [LUMP.TEXINFO]: { data: packTexinfos(T) } }))).toBe(n);
  });
  test('rays that meet the sky go on in the 3D skybox', () => {
    const b = load('ce_sun'), text = Buffer.from(b.lumps[LUMP.ENTITIES].data).toString('latin1').replace(/\0+$/, ''), f = readScene(b).frames.find((x) => x)!, p = f.center.map((v, i) => v + f.normal[i] * 8) as [number, number, number];
    const none = skyRooms(b, placesOf(b)); expect(none.cams).toEqual([]); expect(none.inside(p)).toBe(false);
    const c = withLumps(b, { [LUMP.ENTITIES]: { data: Buffer.from(`${text}{\n"classname" "sky_camera"\n"origin" "${p.join(' ')}"\n"scale" "16"\n}\n\0`, 'latin1') } }), r = skyRooms(c, placesOf(c)), o = new Float32Array(60), u = new Uint32Array(o.buffer);
    expect(r.cams.length).toBe(1); expect(r.cams[0].scale).toBe(1 / 16); expect(r.inside(p)).toBe(true);
    u[3] = EMIT.sun; u[23] = EMIT.spot; r.fill(o, u);
    expect([o[14], o[15], o[34], o[35], o[47]]).toEqual([2, 1, 0, 0, 1 / 16]);
    expect(r.mark([3], true)).toEqual([0x80000003]); expect(r.mark([3], false)).toEqual([3]);
  });
  test('a smoothed neighbour whose lightmap runs the other way adds no light', () => {
    const s = readScene(load('ce_smoothb')), S = sampleScene(s), bad = new Uint8Array(S.count), of = (j: number) => { let i = 0; while (S.first[i + 1] <= j) i++; return i; };
    const from = (i: number, k: number) => { const x = spreadOf(s, S, bad), l = s.faces[i]; for (let e = x.row[l.first]; e < x.row[l.first + l.w * l.h]; e++) if (of(x.sample[e]) === k) return true; return false; };
    const pair = s.faces.flatMap((l, i) => s.frames[l.face]!.near.map((o) => [i, s.faces.findIndex((x) => x.face === o)])).find(([i, k]) => k >= 0 && from(i, k))!;
    expect(pair).toBeDefined();
    const f = s.frames[s.faces[pair[0]].face]!; f.org = f.org.map((v, a) => v + f.du[a] * (f.w - 1)) as typeof f.org; f.du = f.du.map((v) => -v) as typeof f.du; f.toS = f.toS.map((v, a) => (a === 3 ? f.w - 1 : 0) - v) as typeof f.toS;
    expect(from(pair[0], pair[1])).toBe(false);
  });
  test('baked prop files leave out meshes with no vertices', () => {
    const mesh = (n: number) => ({ lod: 0, material: 0, pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), tan: new Float32Array(n * 4) }), v = new DataView(packBake({ stamp: 7, meshes: [mesh(2), mesh(0), mesh(1)], bumped: [] }, new Uint8Array(12), 4).buffer);
    expect([v.getInt32(16, true), v.getInt32(20, true), v.getInt32(44, true), v.getInt32(72, true), v.getInt32(76, true)]).toEqual([3, 2, 2, 1, 520]);
  });
});
