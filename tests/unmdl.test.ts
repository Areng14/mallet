import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { Content } from '../electron/content';
import { makeModel, studio } from '../electron/propper';
import type { Game } from '../src/api';
import { clipOf, filesOf, spotIn, spotsOf } from '../src/core/anim';
import { get, parseKV } from '../src/core/kv';
import { cross, dot, sub, type Vec3 } from '../src/core/math';
import { mul34, poseOf, readMDL } from '../src/core/mdl';
import { solidsOf } from '../src/core/physics';
import { splitGLB, writeGLB } from '../src/core/glb';
import { readSMD, wrap } from '../src/core/smd';
import { islands, type Shape3, toSource } from '../src/core/tomdl';
import { type Joint, jointsOf, takeApart } from '../src/core/unmdl';

const root = 'C:/Program Files (x86)/Steam/steamapps/common/Portal 2', g = existsSync(root + '/bin/studiomdl.exe') ? { id: root + '/portal2/gameinfo.txt', name: 'Portal 2', root, dir: root + '/portal2', bin: root + '/bin' } as Game : null, c = g && await Content.open(g);
const load = async (n: string) => { const r = (e: string) => c!.read(`models/${n}${e}`), mdl = (await r('.mdl'))!, ani = filesOf(mdl).ani; return { main: { mdl, ani: ani ? await r('.ani') ?? await c!.read(ani) : null }, vvd: await r('.vvd'), vtx: await r('.dx90.vtx') ?? await r('.vtx'), phy: await r('.phy') }; };
type Loaded = Awaited<ReturnType<typeof load>>;
const again = async (n: string) => {
  const f = await load(n), s = takeApart(f, 'mallet_t/again'), src = new Map<string, string>(s.files); for (const t of s.takes) src.set(t.file, t.text());
  const o = await studio(g!, 'mallet_t/again', src, 'again.qc'), at = (e: string) => o.get(`models/mallet_t/again${e}`) ?? null; return { s, was: f, now: { main: { mdl: at('.mdl')!, ani: null }, vvd: at('.vvd'), vtx: at('.dx90.vtx'), phy: at('.phy') } as Loaded };
};
const shown = (f: Loaded) => readMDL(f.main.mdl, f.vvd, f.vtx), 
  /** Valve's tool leaves out triangles that are there twice or have no size, so those do not count. */
  tris = (m: ReturnType<typeof shown>) => { const s = new Set<string>(); for (const x of m.meshes) for (let i = 0; i < x.index.length; i += 3) { const t = [0, 1, 2].map((k) => [0, 1, 2].map((q) => x.pos[x.index[i + k] * 3 + q].toFixed(2)).join()); if (new Set(t).size === 3) s.add([x.material, ...t.sort()].join('|')); } return s.size; };
const near = (a: number[], b: number[], e: number, what = '') => a.forEach((x, i) => expect(Math.abs(x - b[i]), `${what} ${a.map((q) => q.toFixed(2))} and ${b.map((q) => q.toFixed(2))}`).toBeLessThan(e));
/** Every solid where it stands in the game, by the name of its bone. */
const collides = (f: Loaded) => { const { solids, text } = solidsOf(f.phy!), j = jointsOf(f.main.mdl), pose = poseOf(f.main.mdl); if (solids.length < 2) return new Map([['', solids[0]]]); const names = parseKV(text).filter((k) => k.key === 'solid').map((k) => get(k.kids, 'name')!.toLowerCase()); return new Map(solids.map((s, i) => { const b = j.findIndex((x) => x.name.toLowerCase() === names[i]), w = pose ? mul34(pose[b], j[b].world) : j[b].world; return [names[i], s.map((h) => h.map((p) => [0, 1, 2].map((c) => w[c * 4] * p[0] + w[c * 4 + 1] * p[1] + w[c * 4 + 2] * p[2] + w[c * 4 + 3]) as Vec3))] as const; })); };
const bounds = (l: number[][][]) => { const p = l.flat(); return [0, 1, 2].flatMap((k) => [Math.min(...p.map((x) => x[k])), Math.max(...p.map((x) => x[k]))]); };

/** Plain props, skins, body groups, doors that move, a ragdoll and something with a hundred animations. */
const NAMES = (process.env.MODELS ?? 'props/metal_box,props/switch001,props/portal_door_combined,npcs/turret/turret,props_backstage/item_dropper,a4_destruction/fallingparts_launcher,container_ride/lowres/lorezcontainerscombined_57_92,props_bts/fan01,humans/group01/male_04').split(',');
test.skipIf(!g).each(NAMES)('%s comes back the same', { timeout: 60000 }, async (n) => {
  expect(c!.has(`models/${n}.mdl`)).toBe(true);
  const { s, was, now } = await again(n), a = shown(was), b = shown(now); expect(Math.abs(tris(b) - tris(a))).toBeLessThanOrEqual(tris(a) * 0.01 + 2);
  expect(front(b)).toBeGreaterThan(0.9 * front(a)); near([...a.min, ...a.max], [...b.min, ...b.max], 0.05 + a.radius * 0.002, 'size'); expect(b.skins.length).toBe(a.skins.length); /* A part with too many corners is split, and the rest becomes a part of its own. */ expect(b.parts.filter((p) => !/^clamped/.test(p.name)).map((p) => p.forms.length)).toEqual(a.parts.filter((p) => !/^clamped/.test(p.name)).map((p) => p.forms.length));
  const pa = poseOf(was.main.mdl), pb = poseOf(now.main.mdl), sb = new Map(spotsOf(now.main.mdl).map((x) => [x.name, x])); for (const x of spotsOf(was.main.mdl)) near(spotIn(x, pa), spotIn(sb.get(x.name)!, pb), 0.1 + a.radius * 0.002, 'attachment ' + x.name);
  if (was.phy) { const x = collides(was), y = collides(now); expect([...y.keys()].sort()).toEqual([...x.keys()].sort()); for (const [k, p] of x) near(bounds(p), bounds(y.get(k)!), x.size > 1 ? 1 : 0.6, 'collision ' + k); }
  for (const t of [...s.files.values()].join('\n').matchAll(/\$sequence "([^"]+)"/g)) { const p = clipOf([was.main], t[1]), q = clipOf([now.main], t[1]); if (!p || !q) continue; expect(q.frames).toBe(p.frames); const k = Math.floor(p.frames / 2), m = readMDL(was.main.mdl, was.vvd, was.vtx, p.at(k)), w = readMDL(now.main.mdl, now.vvd, now.vtx, q.at(k)); near([...m.min, ...m.max], [...w.min, ...w.max], 0.3 + Math.max(...[...m.min, ...m.max].map(Math.abs)) * 0.001, 'animation ' + t[1]); }
});

const cube = (at: number[], r: number, mat: string): Shape3 => { const s: Shape3 = { mat, pos: [], nor: [], uv: [] }; for (let a = 0; a < 3; a++) for (const d of [-1, 1]) { const u = (a + 1) % 3, v = (a + 2) % 3, p = (x: number, y: number) => { const q = [0, 0, 0]; q[a] = d * r; q[u] = x * r; q[v] = y * r; return q.map((w, i) => w + at[i]); }, l = [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)], n = [0, 0, 0]; n[a] = d; for (const t of [[0, 1, 2], [0, 2, 3]]) for (const k of d > 0 ? t : [...t].reverse()) { s.pos.push(...l[k]); s.nor.push(...n); s.uv.push(k === 1 || k === 2 ? 1 : 0, k > 1 ? 1 : 0); } } return s; };
const front = (m: ReturnType<typeof shown>) => m.meshes.reduce((k, x) => k + faces(x), 0) / m.meshes.reduce((k, x) => k + x.index.length / 3, 0);
/** Every triangle has to face the way its corners point, or the model shows its inside. */
const faces = (m: { pos: ArrayLike<number>; nor: ArrayLike<number>; index: ArrayLike<number> }) => { let good = 0; for (let i = 0; i < m.index.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((q) => m.pos[m.index[i + k] * 3 + q]) as Vec3), n = cross(sub(b, a), sub(c, a)); if (dot(n, [0, 1, 2].map((q) => m.nor[m.index[i] * 3 + q]) as Vec3) > 0) good++; } return good; };
test('finds the parts of a shape and wraps them', () => {
  const two = [cube([0, 0, 0], 8, 'a'), cube([40, 0, 0], 8, 'b')]; expect(islands(two).map((x) => x.length)).toEqual([8, 8]); expect(wrap(islands(two)[0])).toHaveLength(12); expect(wrap([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]])).toBeNull();
  const s = toSource(two, 'parts', (m) => m), back = readSMD(s.ref); expect(s.pieces).toBe(2); expect(back.map((x) => x.mat)).toEqual(['a', 'b']); near(back[0].pos, two[0].pos, 1e-4); near(back[0].uv, two[0].uv, 1e-4); expect(toSource(two, 'none', (m) => m).phys).toBeNull(); expect(toSource(two, 'hull', (m) => m).pieces).toBe(1);
});
test('the Blender file holds the shape, bones and movement', async () => {
  const j: Joint[] = [{ name: 'root', parent: -1, local: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 10], world: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 10], back: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -10] }, { name: 'arm', parent: 0, local: [0, -1, 0, 5, 1, 0, 0, 0, 0, 0, 1, 0], world: [0, -1, 0, 5, 1, 0, 0, 0, 0, 0, 1, 10], back: [0, 1, 0, 0, -1, 0, 0, 5, 0, 0, 1, -10] }];
  const c = cube([20, 0, 30], 10, 'a'), n = c.pos.length / 3, glb = writeGLB('t', [{ name: 'm', material: 0, pos: new Float32Array(c.pos), nor: new Float32Array(c.nor), uv: new Float32Array(c.uv), index: Uint32Array.from({ length: n }, (_, i) => i), bone: new Uint8Array(n * 3).fill(1), weight: Float32Array.from({ length: n * 3 }, (_, i) => (i % 3 ? 0 : 1)) }], [{ name: 'a', png: null }], j, [{ name: 'up', fps: 10, frames: [0, 50].map((z) => ({ pos: [[0, 0, 10 + z], [5, 0, 0]], rot: [[0, 0, 0, 1], [0, 0, Math.SQRT1_2, Math.SQRT1_2]] })) }]);
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'), THREE = await import('three'); (globalThis as { self?: unknown }).self ??= globalThis; const g = await new GLTFLoader().parseAsync(glb.slice().buffer as ArrayBuffer, ''), mix = new THREE.AnimationMixer(g.scene);
  const box = () => { g.scene.updateMatrixWorld(true); const b = new THREE.Box3(), v = new THREE.Vector3(); g.scene.traverse((o) => { const m = o as import('three').SkinnedMesh; if (m.isSkinnedMesh) { m.skeleton.update(); for (let i = 0; i < n; i++) b.expandByPoint(m.applyBoneTransform(i, v.fromBufferAttribute(m.geometry.getAttribute('position'), i)).clone()); } }); return [...b.min.toArray(), ...b.max.toArray()].map((x) => x / 0.0254); };
  near(box(), [10, 20, -10, 30, 40, 10], 1e-2, 'still'); mix.clipAction(g.animations[0]).play(); mix.setTime(0.0999); near(box(), [10, 70, -10, 30, 90, 10], 0.2, 'moved'); expect(g.animations[0].name).toBe('up');
});
test('takes the pictures out of a Blender file', () => {
  const c = cube([0, 0, 0], 4, 'a'), n = c.pos.length / 3, png = new Uint8Array([137, 80, 78, 71, 5]), r = splitGLB(writeGLB('t', [{ name: 'm', material: 0, pos: new Float32Array(c.pos), nor: new Float32Array(c.nor), uv: new Float32Array(c.uv), index: Uint32Array.from({ length: n }, (_, i) => i) }], [{ name: 'skin', png, clear: 'cut' }])); expect(r.looks).toEqual([{ name: 'skin', picture: png, type: 'image/png', clear: true }]);
  expect(splitGLB(r.glb).looks[0].picture).toBeNull(); expect(() => splitGLB(new Uint8Array(40))).toThrow('not a glb');
});
test.skipIf(!g)('makes a model that stands, faces out and collides', { timeout: 60000 }, async () => {
  const to = mkdtempSync(path.join(tmpdir(), 'mallet-made-')); try {
    const two = [cube([0, 0, 8], 8, 'a'), cube([40, 0, 8], 8, 'b')], job = { name: 'mallet_t/two', surface: 'metal', files: { 'materials/models/mallet_t/two/a.vmt': '"VertexLitGeneric" { }' }, ...toSource(two, 'parts', (m) => m) }, f = await makeModel(g!, c!, to, job), at = (e: string) => new Uint8Array(readFileSync(path.join(to, 'models/mallet_t/two' + e))); expect(f).toContain('materials/models/mallet_t/two/a.vmt');
    const m = readMDL(at('.mdl'), at('.vvd'), at('.dx90.vtx')); near([...m.min, ...m.max], [-8, -8, 0, 48, 8, 16], 0.01); expect(m.meshes.reduce((n, x) => n + faces(x), 0)).toBe(24); expect(solidsOf(at('.phy')).solids[0]).toHaveLength(2); near(bounds(solidsOf(at('.phy')).solids[0]), [-8, 48, -8, 8, 0, 16], 0.2);
    await expect(makeModel(g!, c!, to, job)).rejects.toThrow('already a model'); await expect(makeModel(g!, c!, to, { ...job, name: 'mallet_t/x', files: { '../evil.vmt': '' } })).rejects.toThrow('cannot be used');
  } finally { rmSync(to, { recursive: true, force: true }); }
});
