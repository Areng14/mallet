import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { Content } from '../electron/content';
import { findGames } from '../electron/games';
import { Doc } from '../src/core/doc';
import { translation, type Vec3 } from '../src/core/math';
import { indexEffects, type PSystem, readManifest, readPCF, readSheet } from '../src/core/pcf';
import { KNOWN, LIMITS, Particles, planOf, Root, seeded } from '../src/view/particles';

// ---- A small writer of particle files, so the reader is tested on files whose contents are known.
type Val = number | boolean | string | number[]; type Op = [fn: string, at?: Record<string, Val>];
interface Def { name: string; at?: Record<string, Val>; renderers?: Op[]; operators?: Op[]; initializers?: Op[]; emitters?: Op[]; forces?: Op[]; constraints?: Op[]; kids?: [string, number][] }
class F { constructor(readonly v: number) {} }
function write(ver: number, defs: Def[]): Uint8Array {
  const els: { type: string; name: string; at: [string, Val | F | { ref: number[] } | { one: number }][] }[] = [{ type: 'DmElement', name: 'untitled', at: [] }], ids = new Map(defs.map((d, i) => [d.name, i + 1]));
  for (const d of defs) els.push({ type: 'DmeParticleSystemDefinition', name: d.name, at: Object.entries(d.at ?? {}) });
  const add = (type: string, name: string, at: [string, any][]) => { els.push({ type, name, at }); return els.length - 1; };
  for (const [i, d] of defs.entries()) {
    for (const k of ['renderers', 'operators', 'initializers', 'emitters', 'forces', 'constraints'] as const) els[i + 1].at.push([k, { ref: (d[k] ?? []).map(([fn, at]) => add('DmeParticleOperator', fn, [['functionName', fn], ...Object.entries(at ?? {})])) }]);
    els[i + 1].at.push(['children', { ref: (d.kids ?? []).map(([n, delay]) => add('DmeParticleChild', n, [['child', { one: ids.get(n)! }], ['delay', new F(delay)]])) }]);
  }
  els[0].at.push(['particleSystemDefinitions', { ref: defs.map((_, i) => i + 1) }]);
  const b: number[] = [], dict: string[] = [], i32 = (n: number) => b.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255), f32 = (n: number) => b.push(...new Uint8Array(new Float32Array([n]).buffer)), str = (s: string) => b.push(...Buffer.from(s, 'latin1'), 0);
  const idx = (s: string) => { let i = dict.indexOf(s); if (i < 0) i = dict.push(s) - 1; return i; }, word = (s: string) => { const i = idx(s); if (ver > 4) i32(i); else b.push(i & 255, i >> 8); };
  for (const e of els) { idx(e.type); if (ver > 3) idx(e.name); for (const [k, v] of e.at) { idx(k); if (ver > 3 && typeof v === 'string') idx(v); } }
  str(`<!-- dmx encoding binary ${ver} format pcf ${ver > 2 ? 2 : 1} -->\n`); if (ver > 3) i32(dict.length); else b.push(dict.length & 255, dict.length >> 8); dict.forEach(str);
  i32(els.length); for (const e of els) { word(e.type); if (ver > 3) word(e.name); else str(e.name); for (let i = 0; i < 16; i++) b.push(i); }
  for (const e of els) { i32(e.at.length); for (const [k, v] of e.at) {
    word(k);
    if (typeof v === 'boolean') b.push(4, v ? 1 : 0); else if (typeof v === 'string') { b.push(5); if (ver > 3) word(v); else str(v); }
    else if (v instanceof F) { b.push(3); f32(v.v); } else if (typeof v === 'number') { if (Number.isInteger(v)) { b.push(2); i32(v); } else { b.push(3); f32(v); } }
    else if (Array.isArray(v)) { if (v.length === 4) b.push(8, ...v); else { b.push(10); v.forEach(f32); } }
    else if ('ref' in v) { b.push(15); i32(v.ref.length); v.ref.forEach(i32); } else { b.push(1); i32((v as { one: number }).one); }
  } }
  return new Uint8Array(b);
}
const sprite: Op[] = [['render_animated_sprites']], still = { name: 'Still', at: { max_particles: 50, material: 'fx\\dot.vmt' }, renderers: sprite, emitters: [['emit_instantaneously', { num_to_emit: 5 }]] as Op[], initializers: [['Lifetime Random', { lifetime_min: 0.5, lifetime_max: 0.5 }]] as Op[], operators: [['Lifespan Decay']] as Op[] };
const map = (defs: Def[]) => new Map(readPCF(write(5, defs)).map((s) => [s.name.toLowerCase(), s] as [string, PSystem]));
const play = (defs: Def[], demo = true) => { const r = new Root(defs[0].name, demo); r.cps.own.set(0, translation([10, 20, 30])); r.restart(planOf(defs[0].name, map(defs))!); return r; };
const run = (r: Root, seconds: number, left = 8000) => { for (let i = Math.round(seconds * 50); i > 0; i--) r.step(0.02, { left }); return r; };

describe('particle files', () => {
  const defs: Def[] = [{ ...still, at: { ...still.at, radius: 2.5, color: [255, 128, 0, 200], 'Sort particles': false }, kids: [['Kid', 0.25]] }, { ...still, name: 'Kid', forces: [['random force', { 'min force': [1, 2, 3] }]] }];
  it.each([2, 3, 4, 5])('reads version %i', (ver) => {
    const l = readPCF(write(ver, defs)); expect(l.map((s) => s.name)).toEqual(['Still', 'Kid']);
    expect(l[0].material).toBe('fx\\dot.vmt'); expect(l[0].at.get('radius')).toBe(2.5); expect(l[0].at.get('color')).toEqual([255, 128, 0, 200]); expect(l[0].at.get('sort particles')).toBe(false);
    expect(l[0].kids).toEqual([{ name: 'Kid', delay: 0.25 }]); expect(l[0].emitters[0].fn).toBe('emit_instantaneously'); expect(l[0].emitters[0].at.get('num_to_emit')).toBe(5); expect(l[1].forces[0].at.get('min force')).toEqual([1, 2, 3]);
  });
  it('gives an error for a file cut anywhere, and never hangs', () => { for (const ver of [2, 5]) { const b = write(ver, defs); for (let n = 0; n < b.length; n++) expect(() => readPCF(b.slice(0, n)), `${ver} cut at ${n}`).toThrow(); } });
  it('survives spoiled files', () => {
    const b = write(5, defs), r = seeded(3), t = Date.now();
    for (let k = 0; k < 4000; k++) { const c = b.slice(); for (let j = 0; j < 4; j++) c[60 + Math.floor(r() * (c.length - 60))] = r() < 0.3 ? 255 : Math.floor(r() * 256); try { for (const s of readPCF(c)) planOf(s.name, new Map([[s.name.toLowerCase(), s]])); } catch (e) { expect(e).toBeInstanceOf(Error); } }
    expect(Date.now() - t).toBeLessThan(20000);
  });
  it('refuses other files', () => { expect(() => readPCF(new Uint8Array())).toThrow(/format/); expect(() => readPCF(new TextEncoder().encode('<!-- dmx encoding keyvalues2 1 format pcf 1 -->\n\0'))).toThrow(/format/); });
  it('reads the list of files', () => expect(readManifest('particles_manifest\n{\n "file" "!particles\\\\A.pcf"\n "file" "particles/b.pcf"\n "file" "particles/a.pcf"\n "file" "../../x.pcf"\n "other" "particles/c.pcf"\n}')).toEqual(['particles/a.pcf', 'particles/b.pcf']));
  it('keeps the first file that names an effect, and says which files are bad', async () => {
    const files: Record<string, Uint8Array> = { a: write(5, [still]), b: write(2, [{ ...still, name: 'STILL' }, { ...still, name: 'Other' }]), c: new Uint8Array(9) }, e = await indexEffects(['a', 'b', 'c', 'd'], async (p) => files[p] ?? null);
    expect([...e.files]).toEqual([['still', 'a'], ['other', 'b']]); expect(e.bad.map((x) => x.file)).toEqual(['c', 'd']);
  });
  it('reads sprite sheets, and nothing from a broken one', () => {
    const b = Buffer.alloc(80 + 8 + 12 + 16 + 2 * 68); b.write('VTF\0', 0, 'latin1'); b.writeUInt32LE(7, 4); b.writeUInt32LE(4, 8); b.writeUInt32LE(1, 68); b.writeUInt32LE(0x10, 80); b.writeUInt32LE(88, 84);
    b.writeUInt32LE(1, 92); b.writeUInt32LE(1, 96); b.writeUInt32LE(4, 100); b.writeUInt32LE(1, 104); b.writeUInt32LE(2, 108); [0, 1].forEach((f) => { b.writeFloatLE(f + 1, 116 + f * 68); [f / 2, 0, f / 2 + 0.5, 1].forEach((x, k) => b.writeFloatLE(x, 120 + f * 68 + k * 4)); });
    const q = readSheet(new Uint8Array(b))!.seqs.get(4)!; expect(q.clamp).toBe(true); expect(q.total).toBe(3); expect([...q.rects]).toEqual([0, 0, 0.5, 1, 0.5, 0, 1, 1]);
    b.writeUInt32LE(0xffffffff, 108); expect(readSheet(new Uint8Array(b))).toBeNull(); b.writeUInt32LE(1e9, 84); expect(readSheet(new Uint8Array(b))).toBeNull();
  });
});

describe('playing', () => {
  it('starts at its place, dies and plays again after a pause', () => {
    const r = run(play([still]), 0.1), s = r.sys!; expect(s.n).toBe(5); expect([s.a[0], s.a[s.plan.cap], s.a[2 * s.plan.cap]]).toEqual([10, 20, 30]);
    run(r, 0.6); expect(s.n).toBe(0); run(r, LIMITS.rest / 2); expect(s.n).toBe(0); run(r, LIMITS.rest / 2 + 0.05); expect(s.n).toBe(5);
  });
  it('falls as fast as the game says', () => { const r = run(play([{ ...still, initializers: [['Lifetime Random', { lifetime_min: 9, lifetime_max: 9 }]], operators: [['Movement Basic', { gravity: [0, 0, -100] }]] }]), 1), s = r.sys!; expect(s.a[2 * s.plan.cap]).toBeGreaterThan(30 - 53); expect(s.a[2 * s.plan.cap]).toBeLessThan(30 - 47); });
  it('emits at the asked rate and keeps to its own and the shared limit', () => {
    const many = (rate: number): Def => ({ ...still, emitters: [['emit_continuously', { emission_rate: rate }]], operators: [], at: { max_particles: 40, material: 'x' } });
    expect(run(play([many(20)]), 1).sys!.n).toBeGreaterThanOrEqual(19); expect(run(play([many(20)]), 1).sys!.n).toBeLessThanOrEqual(21); expect(run(play([many(9000)]), 1).sys!.n).toBe(40); expect(run(play([many(9000)]), 0.02, 7).sys!.n).toBe(7);
  });
  it('holds children back for their delay, and stops a circle of children', () => {
    const r = run(play([{ ...still, kids: [['Late', 0.3]] }, { ...still, name: 'Late', kids: [['Still', 0]] }]), 0.2); expect(r.sys!.kids[0].n).toBe(0); run(r, 0.2); expect(r.sys!.kids[0].n).toBe(5); expect(r.sys!.kids[0].kids.length).toBe(0);
  });
  it('is the same every time', () => {
    const d: Def[] = [{ ...still, initializers: [['Lifetime Random', { lifetime_min: 1, lifetime_max: 3 }], ['Position Within Sphere Random', { distance_max: 50, speed_max: 90 }]], operators: [['Movement Basic']], forces: [['random force', { 'min force': [-50, -50, -50], 'max force': [50, 50, 50] }]] }], a = run(play(d), 0.5).sys!, b = run(play(d), 0.5).sys!;
    expect([...a.a]).toEqual([...b.a]); expect(new Set(a.a.subarray(0, 5)).size).toBe(5);
  });
  it('skips what it does not know', () => { const r = run(play([{ ...still, operators: [['Made Up Thing', { x: 1 }], ['Lifespan Decay']], initializers: [['Nonsense']] }]), 0.1); expect(r.sys!.n).toBe(5); });
});

describe('effects in a map', () => {
  const files: Record<string, Uint8Array> = {}, api = { read: async (p: string) => files[p] ?? null };
  const vmf = (list: string) => `world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n${list}`, ent = (id: number, at: string, keys: Record<string, string>) => `entity\n{\n"id" "${id}"\n"origin" "${at}"\n${Object.entries(keys).map(([k, v]) => `"${k}" "${v}"`).join('\n')}\n}\n`;
  const lib = (game = {}) => ({ game, particles: ['more'], instance: () => null, material: () => ({ ready: Promise.resolve(), state: 'ok', height: 64, vmt: { shader: 'spritecard', base: '', additive: true, alphatest: false }, normal: { uniforms: { map: { value: null } } } }) }) as unknown as ConstructorParameters<typeof Particles>[0];
  const load = async (p: Particles) => { p.list(); for (let i = 0; i < 100 && !p.list().length; i++) await new Promise((r) => setTimeout(r, 2)); }, go = async (p: Particles, s: number, from = 1) => { p.tick(from, [0, 0, 0]); p.tick(from + 0.01, [0, 0, 0]); await new Promise((r) => setTimeout(r, 10)); let on = false; for (let t = 0; t <= s; t += 0.02) on = p.tick(from + 0.02 + t, [0, 0, 0]); return on; };
  beforeEach(() => {
    (globalThis as any).window = { api }; const line: Def = { ...still, name: 'Line', initializers: [['Lifetime Random', { lifetime_min: 9, lifetime_max: 9 }], ['Position Along Path Sequential', { 'end control point number': 1, 'particles to map from start to end': 5 }]] };
    files['particles/particles_manifest.txt'] = new TextEncoder().encode('x\n{\n"file" "particles/main.pcf"\n}'); files['particles/main.pcf'] = write(5, [still, line]); files['particles/more.pcf'] = write(5, [{ ...still, name: 'Extra' }, { ...still, name: 'Hidden', at: { ...still.at, preventNameBasedLookup: true } }]); files['materials/fx/dot.vmt'] = new TextEncoder().encode('SpriteCard\n{\n$additive 1\n}');
  });
  const all = () => true, cards = (p: Particles) => (p.root.children as any[]).filter((c) => c.geometry.instanceCount > 0);
  it('lists effects from the manifest and from every other file', async () => { const p = new Particles(lib()); await load(p); expect(p.list()).toEqual(['Extra', 'Line', 'Still']); });
  it('plays what starts by itself, and the rest only while selected', async () => {
    const p = new Particles(lib()); await load(p); const d = Doc.load(vmf(ent(2, '5 6 7', { classname: 'info_particle_system', effect_name: 'still', start_active: '1' }) + ent(3, '50 0 0', { classname: 'info_particle_system', effect_name: 'extra', start_active: '0' })));
    p.sync(d, all); expect(await go(p, 0.2)).toBe(true); expect(p.stats.playing).toBe(1); expect(p.stats.cards).toBe(5); expect(cards(p).length).toBe(1);
    const off = [...d.objects.values()].find((o) => o.id === 3)!; d.selection = new Set([off.uid]); p.sync(d, all); await go(p, 0.2, 2); expect(p.stats.playing).toBe(2);
    p.sync(d, () => false); p.tick(9, [0, 0, 0]); expect(p.stats.cards).toBe(0); expect(p.tick(9.1, [0, 0, 0])).toBe(false);
  });
  it('strings an effect between named control points, also while one is dragged', async () => {
    const p = new Particles(lib()); await load(p); const d = Doc.load(vmf(ent(2, '0 0 0', { classname: 'info_particle_system', effect_name: 'Line', start_active: '1', cpoint1: 'end' }) + ent(3, '100 0 0', { classname: 'info_target', targetname: 'end' })));
    p.sync(d, all); await go(p, 0.1); const m = cards(p)[0], x = () => { const a = m.geometry.getAttribute('a0'); return Array.from({ length: 5 }, (_, i) => a.getX(i)).sort((q, w) => q - w); }; expect(x()).toEqual([0, 25, 50, 75, 100]);
    d.selection = new Set([[...d.objects.values()].find((o) => o.id === 3)!.uid]); p.sync(d, all, { drag: translation([100, 0, 0]) }); const r = [...(p as any).roots.values()][0] as Root; expect(r.cps.get(1)[3]).toBe(200);
  });
  it('clears for another game and shows one effect by itself', async () => {
    const p = new Particles(lib()); await load(p); p.show('Still', [1, 2, 3]); await go(p, 0.2); expect(p.stats.cards).toBe(5); p.show(null); p.tick(8, [0, 0, 0] as Vec3); expect(p.stats.cards).toBe(0);
    p.forget(); expect(p.root.children.length).toBe(1); files['particles/main.pcf'] = write(5, [{ ...still, name: 'New' }]); await load(p); expect(p.list()).toEqual(['Extra', 'New']);
  });
});

describe('Portal 2', () => {
  let c: Content | null = null; beforeAll(async () => { const g = (await findGames()).find((x) => /[\\/]portal 2[\\/]portal2$/i.test(x.dir)); if (g && existsSync(g.dir)) c = await Content.open(g); }, 60000);
  it('has only particle files that can be read, and effects that all run', async (t) => {
    if (!c) return t.skip(); const man = readManifest((await c.read('particles/particles_manifest.txt'))!.toString('latin1')); expect(man.length).toBeGreaterThan(30);
    const e = await indexEffects([...new Set([...man, ...c.list('particles/', '.pcf').map((f) => `particles/${f}.pcf`)])], async (p) => { const b = await c!.read(p); return b && new Uint8Array(b); }); expect(e.bad).toEqual([]); expect(e.systems.size).toBeGreaterThan(800);
    for (const [n] of e.systems) { const p = planOf(n, e.systems)!, r = new Root(n, true); r.cps.own.set(0, translation([0, 0, 0])); r.restart(p); for (let i = 0; i < 15; i++) r.step(1 / 15, { left: 4000 }); const go = (s: any) => { for (let q = 0; q < 3; q++) for (let i = 0; i < s.n; i++) if (!Number.isFinite(s.a[q * s.plan.cap + i])) throw new Error(`${s.plan.def.name} lost a particle`); s.kids.forEach(go); }; go(r.sys); r.stop(); }
    let known = 0, all = 0; for (const s of e.systems.values()) for (const k of Object.keys(KNOWN) as (keyof PSystem)[]) for (const o of s[k] as { fn: string }[]) { all++; if (KNOWN[k][o.fn]) known++; } expect(known / all).toBeGreaterThan(0.95);
  }, 60000);
});
