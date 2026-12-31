import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { blackMesa, brushes, brushSides, crc32, dispInfos, edges, entities, faces, fromRGBE, leafBrushes, leafFaces, leafs, LUMP, lumpVersion, models, nodes, packLights, packPak, planes, readBSP, readGame, readPak, staticProps, surfedges, texdatas, texinfos, texNames, toRGBE, vertexes, withGame, withLumps, withPak, worldLights, writeBSP } from '../src/core/bsp';
import { P2CE } from './util';

const own = path.join(import.meta.dirname, 'light/maps'), P2 = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2/portal2/maps';
const few = (d: string, n: number) => { if (!existsSync(d)) return []; const l = readdirSync(d).filter((f) => /\.bsp$/i.test(f)); return l.filter((_, i) => i % Math.max(1, Math.floor(l.length / n)) === 0).map((f) => path.join(d, f)); };
/** Games that write BSP 20. Some of their maps are older still, and one is a demo's with its end cut off. */
const OLD = ['A:/SteamLibrary/steamapps/common/Half-Life 2/hl2/maps', 'A:/SteamLibrary/steamapps/common/Half-Life 2/ep2/maps', 'C:/Program Files (x86)/Steam/steamapps/common/Portal/portal/maps'], is20 = (f: string) => readFileSync(f)[4] === 20;
const files = [...few(own, 99), ...few(P2, 8), ...few(P2CE + '/p2ce/maps', 8), ...OLD.flatMap((d) => few(d, 4).filter(is20))];
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

describe('bsp', () => {
  test('maps survive a round trip byte for byte', () => {
    for (const f of files) { const d = readFileSync(f); expect(same(writeBSP(readBSP(d)), d), f).toBe(true); }
  }, 60000);
  test('every index points at something', () => {
    for (const f of files) {
      const b = readBSP(readFileSync(f)), F = faces(b), T = texinfos(b), P = planes(b), S = surfedges(b), E = edges(b), V = vertexes(b).length / 3, L = leafs(b), N = nodes(b), LF = leafFaces(b), LB = leafBrushes(b), B = brushes(b), BS = brushSides(b), D = dispInfos(b), TD = texdatas(b), names = texNames(b), strings = b.lumps[LUMP.TEXDATA_STRING_TABLE].data.length / 4;
      const ok = F.every((x) => x.planenum < P.length && x.texinfo < T.length && x.firstedge + x.numedges <= S.length && x.dispinfo < D.length) && S.every((s) => Math.abs(s) * 2 + 1 < E.length) && E.every((e) => e < V) && T.every((t) => t.texdata < TD.length) && TD.every((t) => t.name < strings)
        && L.every((l) => l.firstface + l.numfaces <= LF.length && l.firstbrush + l.numbrushes <= LB.length) && LF.every((x) => x < F.length) && LB.every((x) => x < B.length) && B.every((x) => x.firstside + x.numsides <= BS.length) && BS.every((x) => x.planenum < P.length)
        && N.every((n) => n.children.every((c) => c >= 0 ? c < N.length : -c - 1 < L.length)) && models(b).every((m) => m.firstface + m.numfaces <= F.length);
      expect(ok, f).toBe(true); expect(names.every((x) => x.length > 0)).toBe(true); expect(entities(b).length).toBeGreaterThan(0); staticProps(b); readPak(b);
    }
  }, 60000);
  test('changing one lump leaves the rest alone', () => {
    const b = readBSP(readFileSync(path.join(own, 'ce_sun.bsp'))), o = readBSP(writeBSP(withLumps(b, { [LUMP.LIGHTING_HDR]: { data: new Uint8Array(12345) } })));
    expect(o.lumps[LUMP.LIGHTING_HDR].data.length).toBe(12345);
    b.lumps.forEach((l, i) => { if (i !== LUMP.LIGHTING_HDR && i !== LUMP.GAME) { expect(same(l.data, o.lumps[i].data), `lump ${i}`).toBe(true); expect(o.lumps[i].version).toBe(l.version); } });
    expect(readGame(o).map((g) => [g.id, g.version, g.data.length])).toEqual(readGame(b).map((g) => [g.id, g.version, g.data.length]));
    readGame(o).forEach((g, i) => expect(same(g.data, readGame(b)[i].data)).toBe(true));
    expect(same(writeBSP(readBSP(writeBSP(withGame(b, readGame(b))))), writeBSP(withGame(b, readGame(b))))).toBe(true);
  });
  test('lights of BSP 20 have no shadow offset, and come back the same', () => {
    const b = { ...readBSP(readFileSync(path.join(own, 'p2_shadow.bsp'))), version: 20 }, l = worldLights(b), d = packLights(b, l); expect(l.length).toBeGreaterThan(0); expect(d.length).toBe(l.length * 88); expect(lumpVersion(b, 'light')).toBe(0);
    const r = worldLights(withLumps(b, { [LUMP.WORLDLIGHTS]: { data: d, version: 0 } })); expect(r).toEqual(l.map((x) => ({ ...x, shadowOffset: [0, 0, 0] })));
  });
  test('static props of BSP 20 are read in each of their sizes', () => {
    const at = (version: number, size: number, flags: number) => {
      const d = new Uint8Array(4 + 128 + 4 + 2 + 4 + size * 2), v = new DataView(d.buffer); v.setInt32(0, 1, true); d.set(new TextEncoder().encode('models/A.mdl'), 4); v.setInt32(132, 1, true); v.setUint16(136, 3, true); v.setInt32(138, 2, true);
      for (const o of [142, 142 + size]) { v.setFloat32(o, o, true); v.setUint16(o + 28, 1, true); d[o + 31] = 77; if (flags === 31) d[o + 31] = 64; else v.setUint32(o + flags, 64, true); v.setInt32(o + 32, 5, true); }
      const b = withGame({ ...readBSP(readFileSync(path.join(own, 'p2_shadow.bsp'))), version: 20 }, [{ id: 'sprp', flags: 0, version, data: d }]); expect(blackMesa(b)).toBe(version === 11);
      expect(staticProps(b).map((p) => [p.model, p.origin[0], p.flags, p.skin, p.leafs])).toEqual([142, 142 + size].map((o) => ['models/a.mdl', o, 64, 5, [3]]));
    };
    at(4, 56, 31); at(5, 60, 31); at(6, 64, 31); at(10, 72, 64); at(11, 80, 64);
  });
  test('files can be added to the pack', () => {
    const b = readBSP(readFileSync(path.join(own, 'ce_sun.bsp'))), data = new TextEncoder().encode('hello'), o = readBSP(writeBSP(withPak(b, [{ name: 'a/b.txt', data }])));
    expect(readPak(o).length).toBe(readPak(b).length + 1);
    expect([...readPak(o).find((f) => f.name === 'a/b.txt')!.data]).toEqual([...data]);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926); expect(packPak([]).length).toBeGreaterThanOrEqual(22);
  });
  test('light colours lose under one part in 128', () => {
    const o = new Uint8Array(4);
    for (const v of [1e-6, 0.3, 1, 127, 128, 255, 256, 1e5]) { toRGBE(v, v / 2, 0, o, 0); const r = fromRGBE(o, 0); expect(Math.abs(r[0] - v) / v).toBeLessThan(1 / 128); }
    toRGBE(0, 0, 0, o, 0); expect([...o]).toEqual([0, 0, 0, 0]);
  });
  test('unknown and damaged files are refused', () => {
    const d = new Uint8Array(readFileSync(path.join(own, 'ce_sun.bsp')));
    const v = d.slice(); v[4] = 19; expect(() => readBSP(v)).toThrow();
    expect(() => readBSP(d.slice(0, 500))).toThrow(); expect(() => readBSP(d.slice(0, d.length >> 1))).toThrow();
    expect(worldLights(readBSP(d), LUMP.WORLDLIGHTS_HDR).length).toBe(2);
  });
});
