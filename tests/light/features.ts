import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Game } from '../../src/api';
import type { Content } from '../../electron/content';
import { runLight } from '../../electron/light';
import { type Bsp, entities, LUMP, readBSP, withLumps, withPak, writeBSP } from '../../src/core/bsp';
import { aimBeams, pictureOf } from '../../src/light/beam';
import { Bvh } from '../../src/light/bvh';
import { readLight } from '../../src/light/lightmap';
import { luxelPos } from '../../src/light/luxels';
import { GREY } from '../../src/light/options';
import { closed, lightFace } from '../../src/light/ref';
import { readScene } from '../../src/light/scene';

// What typed options and extra keys do, on the card, against the plain versions in ref.ts. Started by gpu.mjs --features.

type Keys = Record<string, string>;
const setEnts = (b: Bsp, change: (e: Keys[]) => Keys[]) => { const t = change(entities(b).map((e) => Object.fromEntries(e.map((k) => [k.key, k.value ?? ''])))).map((e) => `{\n${Object.entries(e).map(([k, v]) => `"${k}" "${v}"\n`).join('')}}\n`).join('') + '\0'; return withLumps(b, { [LUMP.ENTITIES]: { data: new Uint8Array(Buffer.from(t, 'latin1')), version: b.lumps[LUMP.ENTITIES].version } }); };
/** A texture file with plain pixels. */
export function plainVTF(px: Uint8Array, w: number, h: number): Uint8Array { const o = Buffer.alloc(80 + px.length); o.write('VTF\0', 0, 'latin1'); o.writeUInt32LE(7, 4); o.writeUInt32LE(2, 8); o.writeUInt32LE(80, 12); o.writeUInt16LE(w, 16); o.writeUInt16LE(h, 18); o.writeUInt16LE(1, 24); o.writeInt32LE(0, 52); o.writeUInt8(1, 56); o.writeInt32LE(-1, 57); o.writeUInt16LE(1, 63); o.set(px, 80); return new Uint8Array(o); }

export async function features(maps: string, dir: string, g: Game, c: Content): Promise<number> {
  let bad = 0; const say = (name: string, ok: boolean, more: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${more}`); if (!ok) bad++; };
  const open = (n: string) => readBSP(readFileSync(path.join(maps, n + '.bsp'))), to = path.join(dir, 'features-out.bsp');
  const run = async (b: Bsp, o: Parameters<typeof runLight>[3]) => { const from = path.join(dir, 'features-in.bsp'); writeFileSync(from, writeBSP(b)); const r = await runLight(from, g, c, { quality: 'full', ranges: ['hdr'], ...o, out: to }), file = readFileSync(to); return { r, file, b: readBSP(file) }; };
  const apart = (a: Bsp, b: Bsp) => { const x = readLight(a, 'hdr'), y = readLight(b, 'hdr'); let e = 0, t = 0; x.forEach((f, i) => f.styles.forEach((s, k) => s.rgb.forEach((v, j) => { e += Math.abs(v - y[i].styles[k].rgb[j]); t += v; }))); return e / t; };
  const shadow = open('p2_shadow'), plain = await run(shadow, {});
  { const x = await run(shadow, { args: [] }); say('no options', x.file.equals(plain.file), 'the same bytes as without the box'); }
  { // Shading against rays on the processor, at every luxel that lies well inside its face.
    const x = await run(shadow, { args: ['-aodebug', '-aoradius', '48', '-aoscale', '1', '-aofacesamples', '1024'] }), s = readScene(shadow), bvh = new Bvh(s.occluders.pos, s.occluders.count); let e = 0, n = 0, dark = 0, worst = 0;
    for (const f of readLight(x.b, 'hdr')) { const fr = s.frames[f.face]!; if (fr.vnormals) continue; for (let k = 0; k < f.w * f.h; k += 3) { const i = k % f.w, j = (k - i) / f.w; if (i < 2 || j < 2 || i > f.w - 3 || j > f.h - 3) continue; const want = 1 - closed(s, bvh, luxelPos(fr, i, j), fr.normal, 48), got = f.styles[0].rgb[k * 3] / GREY; e += Math.abs(got - want); worst = Math.max(worst, Math.abs(got - want)); dark = Math.max(dark, 1 - want); n++; } }
    say('ambient occlusion', n > 50 && e / n < 0.01, `${n} places, off by ${(e / n * 100).toFixed(2)}% on average and ${(worst * 100).toFixed(1)}% at worst, darkest ${(dark * 100).toFixed(0)}%`);
    const y = await run(shadow, { args: ['-ao'] }); let more = 0; const a = readLight(plain.b, 'hdr'), b = readLight(y.b, 'hdr'); a.forEach((f, i) => f.styles[0].rgb.forEach((v, k) => { if (b[i].styles[0].rgb[k] > v * 1.01 + 0.01) more++; })); say('ambient occlusion only darkens', more === 0 && apart(plain.b, y.b) > 0.001, `${(apart(plain.b, y.b) * 100).toFixed(1)}% less light`);
  }
  { // A picture with no fine detail, so that blurring it changes nothing.
    const w = 32, h = 16, px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([60 + x * 6, 200 - x * 4, 80 + y * 10, 255 - y * 8], (y * w + x) * 4);
    const b = withPak(setEnts(open('p2_spot2'), (e) => e.map((k) => k.classname === 'light_spot' ? { ...k, classname: 'light_projected', texturename: 'mallet/pic.vtf', angles: `${(k.angles ?? '0 0 0').split(' ').slice(0, 2).join(' ')} 25` } : k)), [{ name: 'materials/mallet/pic.vtf', data: plainVTF(px, w, h) }]), p = pictureOf(px, w, h), x = await run(b, { bounces: 0, asVrad: true }), s = readScene(b); aimBeams(s.lights, () => p); s.picture = () => p;
    const bvh = new Bvh(s.occluders.pos, s.occluders.count); let e = 0, t = 0; for (const f of readLight(x.b, 'hdr')) { const r = lightFace(s, bvh, s.frames[f.face]!), n = f.w * f.h; for (let k = 0; k < n * f.sets; k++) for (let a = 0; a < 3; a++) { const v = r[(k % n * f.sets + Math.floor(k / n)) * 3 + a]; e += Math.abs(v - f.styles[0].rgb[k * 3 + a]); t += v; } }
    say('thrown picture', t > 0 && e / t < 0.02, `off by ${(e / t * 100).toFixed(2)}%, total light ${t.toFixed(0)}`);
    const names = entities(x.b).map((k) => k.find((q) => q.key === 'classname')?.value); say('light_projected becomes light_spot', !names.includes('light_projected') && names.includes('light_spot'), names.filter((n) => /^light/.test(n ?? '')).join());
  }
  { // Thousands of lights in one place are the same as one that is as bright as all of them.
    const N = 6000, many = setEnts(shadow, (e) => e.flatMap((k) => /^light$/.test(k.classname) ? Array.from({ length: N }, () => ({ ...k, _light: k._light.split(' ').map((v, i) => i === 3 ? String(+v / N) : v).join(' '), ...(k._lightHDR ? { _lightHDR: '-1 -1 -1 1' } : {}) })) : [k])), x = await run(many, {}); say(`${N} lights`, x.r.lights >= N && apart(plain.b, x.b) < 0.01, `${x.r.lights} lights, off by ${(apart(plain.b, x.b) * 100).toFixed(2)}% from one light, ${(x.r.ms / 1000).toFixed(1)} s`); }
  { const big = await run(setEnts(shadow, (e) => e.map((k) => /^light$/.test(k.classname) ? { ...k, _light_radius: '12' } : k)), {}), none = await run(setEnts(shadow, (e) => e.map((k) => /^light$/.test(k.classname) ? { ...k, _light_radius: '0' } : k)), {}); say('_light_radius at Full', apart(plain.b, big.b) > 0.0005 && apart(plain.b, none.b) === 0, `12 changes ${(apart(plain.b, big.b) * 100).toFixed(2)}%, 0 changes nothing`); }
  { const x = await run(shadow, { args: ['-indirectonly'] }), d = await run(shadow, { args: ['-bounce', '0'] }), A = readLight(plain.b, 'hdr'), B = readLight(x.b, 'hdr'), C = readLight(d.b, 'hdr'); let e = 0, t = 0; A.forEach((f, i) => f.styles[0].rgb.forEach((v, k) => { e += Math.abs(v - B[i].styles[0].rgb[k] - C[i].styles[0].rgb[k]); t += v; })); say('direct and bounced light add up', e / t < 0.02, `off by ${(e / t * 100).toFixed(2)}%`); }
  { const dim = await run(shadow, { args: ['-globalreflectivityscale', '0'] }), d = await run(shadow, { args: ['-bounce', '0'] }), up = await run(shadow, { args: ['-globalreflectivityscale', '1.5'] }), sum = (b: Bsp) => readLight(b, 'hdr').reduce((a, f) => a + f.styles[0].rgb.reduce((x, y) => x + y, 0), 0); say('reflectivity', apart(d.b, dim.b) < 0.001 && sum(up.b) > sum(plain.b), `0 is direct light only, 1.5 gives ${((sum(up.b) / sum(plain.b) - 1) * 100).toFixed(0)}% more light`); }
  { // A second sun, and a sun of a chosen width.
    const day = open('p2_bump'), sunny = (cls: string) => setEnts(day, (e) => [...e.filter((k) => !/^light/.test(k.classname)), { classname: cls, origin: '0 0 0', angles: '0 40 0', pitch: '-60', _light: '255 255 255 300', _ambient: '0 0 0 0' }]), a = await run(sunny('light_environment'), {}), b = await run(sunny('light_directional'), {}), sum = readLight(a.b, 'hdr').reduce((t, f) => t + f.styles[0].rgb.reduce((x, y) => x + y, 0), 0);
    say('light_directional', sum === 0 || apart(a.b, b.b) < 0.001, sum === 0 ? 'no sky in this map, so only that it runs' : `off by ${(apart(a.b, b.b) * 100).toFixed(2)}% from a light_environment without sky light`);
  }
  { const x = await run(shadow, { args: ['-extrasky', '16'] }), y = await run(shadow, { args: ['-noextra'] }), z = await run(shadow, { args: ['-textureshadows'] }); say('more rays, no refining, texture shadows', apart(plain.b, x.b) < 0.03 && apart(plain.b, y.b) < 0.05 && apart(plain.b, z.b) < 0.01, `change ${[x, y, z].map((q) => (apart(plain.b, q.b) * 100).toFixed(2) + '%').join(', ')} here`); }
  { const styled = setEnts(shadow, (e) => e.map((k) => /^light$/.test(k.classname) ? { ...k, style: '33' } : k)), a = await run(styled, {}), b = await run(styled, { args: ['-minstyledlightcullintensity', '255'] }), n = (q: Bsp) => readLight(q, 'hdr').reduce((t, f) => t + f.styles.filter((s) => s.style === 33).length, 0); say('leaving out weak switched lights', n(a.b) > n(b.b), `${n(a.b)} faces carry the switched light, ${n(b.b)} with the limit at 255`); }
  if (!existsSync(to)) bad++;
  return bad ? 1 : 0;
}
