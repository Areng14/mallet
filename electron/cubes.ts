import { promises as fs } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Game } from '../src/api';
import { readBSP, readPak, texNames, withPak } from '../src/core/bsp';
import { readVMT, texPath } from '../src/core/vmt';
import { isBlock, readVTF, toRGBA, unblock } from '../src/core/vtf';
import { type CubeScene, cubeScene, cubeSpots, drawCube, fillFile, type Look, type SceneParts, type Shown, type Spot, standing } from '../src/light/cubes';
import type { Vec3 } from '../src/core/math';
import { gleam, withGloss } from '../src/light/gloss';
import { writeKV } from '../src/core/kv';
import { Content } from './content';
import { materialOf } from './mbspmats';
import { propModels, saveBSP } from './light';

const LIN = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
const plainName = (n: string) => n.replace(/\.hdr\.vtf$/, '.vtf');
type Drawn = { name: string; data: Uint8Array; /** The same in plain colours. */ plain?: { name: string; data: Uint8Array } };
/** What a thread needs to help: the scene, the empty files by spot, and which spot is next, for all threads together. */
export interface Help { scene: SceneParts; spots: Spot[]; files: (Uint8Array | null)[]; /** Their copies in plain colours, where the game has them. */ plain: (Uint8Array | null)[]; next: Int32Array; least: number }
/** Draws one spot after the other for as long as there are any that no thread has begun. */
export function drawSpots(s: CubeScene, { spots, files, plain, next, least }: Omit<Help, 'scene'>): Drawn[] {
  const done: Drawn[] = [];
  for (let i = Atomics.add(next, 0, 1); i < spots.length; i = Atomics.add(next, 0, 1)) {
    // Both files show the same, so it is drawn once.
    const f = files[i], p = plain[i], seen = new Map<number, Float32Array[]>(), draw = (size: number) => { const h = seen.get(size) ?? drawCube(s, spots[i].at, size); seen.set(size, h); return [...h]; }, r = f && fillFile(f, draw, least), q = r && p && fillFile(p, draw, least);
    if (r) done.push({ name: spots[i].file, data: r, ...(q ? { plain: { name: plainName(spots[i].file), data: q } } : {}) });
  }
  return done;
}
/** A thread that runs `entry` with a `Help`. Null when it fails. */
const helper = (entry: string, help: Help) => new Promise<Drawn[] | null>((yes) => { const w = new Worker(entry, { workerData: { help } }); w.once('message', yes); w.once('error', () => yes(null)); w.once('exit', () => yes(null)); });
/** The same scene with its long lists where every thread sees them, so that they are not copied for each. */
function shared(s: SceneParts): SceneParts {
  const put = <T extends Float32Array | Float64Array | Int32Array | Uint32Array>(a: T): T => { const o = new (a.constructor as new (b: SharedArrayBuffer) => T)(new SharedArrayBuffer(a.byteLength)); o.set(a); return o; };
  return { ...s, pos: put(s.pos), face: put(s.face), st: put(s.st), uv: put(s.uv), tint: put(s.tint), glow: put(s.glow), tree: { order: put(s.tree.order), box: put(s.tree.box), info: put(s.tree.info) } };
}
/** Threads that draw, this one with them, and for how many cubemaps each is worth starting. */
const HANDS = 6, EACH = 4;
/** Draws what every cubemap of a lit map sees and puts it in the map. Answers with how many were filled. */
export async function fillCubes(map: string, g: Game, out = map, /** Pixels across, where the map asks for fewer. */ least = 0, /** The file whose threads can help, see `Help`. */ entry?: string, /** Lets smooth surfaces reflect the room, as in Mallet's look, and how strongly, 1 being usual. */ gloss?: number): Promise<number> {
  const bsp = readBSP(await fs.readFile(map)), spots = [...new Map(cubeSpots(bsp).map((p) => [p.file, p])).values()];
  if (!spots.length || !bsp.lumps[53].data.length) return 0;
  const c = await Content.open(g);
  try {
    const pak = new Map(readPak(bsp).map((f) => [f.name, f])), read = async (p: string): Promise<Uint8Array | null> => { p = p.toLowerCase().replace(/[\\/]+/g, '/'); const f = pak.get(p); return f && f.method === 0 ? f.data : c.read(p); };
    const text = async (p: string) => { const f = await read(p); return f ? Buffer.from(f).toString('latin1') : null; };
    const picture = async (name: string) => { const f = await read(`materials/${texPath(name)}.vtf`); if (!f) return null; const v = await readVTF(f, 64), m = v.mips[0]; return { w: m.width, h: m.height, px: isBlock(v.format) ? unblock(m, v.format) : toRGBA(m, v.format) }; };
    const lookOf = async (name: string): Promise<Look | null> => {
      const grey: Look = { w: 1, h: 1, rgb: Float32Array.of(0.2, 0.2, 0.2) };
      try {
        const t = await text(`materials/${name}.vmt`); if (!t) return grey;
        const v = await readVMT(t, text); if (v.noDraw || v.tool || v.translucent || v.alphatest || v.additive || v.alpha < 1) return null;
        if (v.water) { const c = Float32Array.from(v.water.deep, (x) => x ** 2.2), none = new Float32Array(3); return { w: 1, h: 1, rgb: v.water.lit ? c : none, glow: v.water.lit ? none : c, water: true }; }
        const p = v.base ? await picture(v.base) : null; if (!p) return grey;
        const n = p.w * p.h, rgb = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) rgb[i * 3 + a] = LIN[p.px[i * 4 + a]] * (v.color?.[a] ?? 1);
        if (!v.glow) return { w: p.w, h: p.h, rgb };
        const mask = v.glowMask ? await picture(v.glowMask).catch(() => null) : null, glow = new Float32Array(n * 3);
        for (let y = 0, i = 0; y < p.h; y++) for (let x = 0; x < p.w; x++, i++) {
          const k = mask ? (Math.floor(y * mask.h / p.h) * mask.w + Math.floor(x * mask.w / p.w)) * 4 : i * 4 + 3;
          for (let a = 0; a < 3; a++) { const m = (mask ? mask.px[k + a] : p.px[k]) / 255; glow[i * 3 + a] = rgb[i * 3 + a] * m * (v.glowTint?.[a] ?? 1) * v.glowGain; rgb[i * 3 + a] *= 1 - m; }
        }
        return { w: p.w, h: p.h, rgb, glow };
      } catch { return grey; }
    };
    /** Overlays are cut out by their alpha, so they need one more number a pixel. */
    const overOf = async (name: string): Promise<Look | null> => {
      try {
        const t = await text(`materials/${name}.vmt`), v = t ? await readVMT(t, text) : null; if (!v || v.noDraw || v.tool || v.water || v.additive || !v.base || /refract/.test(v.shader)) return null;
        const p = await picture(v.base); if (!p) return null;
        const n = p.w * p.h, rgb = new Float32Array(n * 3), alpha = new Float32Array(n);
        for (let i = 0; i < n; i++) { for (let a = 0; a < 3; a++) rgb[i * 3 + a] = LIN[p.px[i * 4 + a]] * (v.color?.[a] ?? 1); const k = p.px[i * 4 + 3] / 255; alpha[i] = v.alphatest ? k >= 0.5 ? 1 : 0 : v.translucent || v.alpha < 1 ? k * v.alpha : 1; }
        // Signs that glow, or are drawn without light, look the same in the dark.
        return v.glow || v.shader.startsWith('unlit') ? { w: p.w, h: p.h, rgb: new Float32Array(n * 3), glow: rgb, alpha } : { w: p.w, h: p.h, rgb, alpha };
      } catch { return null; }
    };
    const overs = new Map<string, Look | null>(), looks = new Map<string, Look | null>(), names = [...new Set(texNames(bsp).map((n) => n.toLowerCase()))].filter((n) => !/^tools\//.test(n));
    await Promise.all(names.map(async (n) => { const l = await lookOf(n); if (gloss !== undefined && l?.glow && !l.water) l.glow = gleam(l.glow); looks.set(n, l); overs.set(n, await overOf(n)); }));
    const models = await propModels(bsp, c, standing(bsp).map((p) => p.model)), shown = new Map<string, Shown>(), lamps = new Map<string, Promise<Vec3 | null>>();
    // Props are drawn in one colour a part. Lamps among them have to shine.
    const lamp = (n: string) => { let r = lamps.get(n); if (!r) lamps.set(n, r = (async () => { if (!await read(`materials/${n}.vmt`)) return null; const l = await lookOf(n), o: Vec3 = [0, 0, 0]; if (l?.glow) l.glow.forEach((v, i) => { o[i % 3] += v * 3 / l.glow!.length; }); return o; })()); return r; };
    await Promise.all([...models].map(async ([n, m]) => {
      if (!m) return;
      const one = await Promise.all(m.textures.map(async (t) => { for (const d of m.dirs) { const l = await lamp(`${d}${t}`.toLowerCase().replace(/[\\/]+/g, '/')); if (l) return l; } return [0, 0, 0] as Vec3; })), skins = m.skins.length ? m.skins : [m.textures.map((_, i) => i)];
      shown.set(n, { meshes: m.meshes.map((g) => ({ ...g, glow: skins.map((s) => one[s[g.material]] ?? [0, 0, 0]) })) });
    }));
    const s = cubeScene(bsp, (n) => looks.get(n.toLowerCase()) ?? null, (n) => shown.get(n.toLowerCase().replace(/\\/g, '/')) ?? null, (n) => overs.get(n.toLowerCase()) ?? null);
    const files = spots.map(({ file }) => { const f = pak.get(file)!; return f.method === 0 ? f.data.slice() : null; }), plain = spots.map(({ file }) => { const f = pak.get(plainName(file)); return f && f.method === 0 ? f.data.slice() : null; }), help = { spots, files, plain, next: new Int32Array(new SharedArrayBuffer(4)), least };
    const hands = entry ? Math.min(HANDS, availableParallelism() - 1, Math.ceil(spots.length / EACH)) : 1, scene = hands > 1 ? shared(s.parts) : null, others = Array.from({ length: Math.max(0, hands - 1) }, () => helper(entry!, { ...help, scene: scene! }));
    let done = [...drawSpots(s, help), ...(await Promise.all(others)).flatMap((d) => d ?? [])];
    // A thread that failed took its cubemaps with it.
    if (done.length < files.filter(Boolean).length) { const have = new Set(done.map((d) => d.name)); done.push(...drawSpots(s, { ...help, files: files.map((f, i) => have.has(spots[i].file) ? null : f), next: new Int32Array(1) })); }
    const order = new Map(spots.map((p, i) => [p.file, i])); done = done.sort((a, b) => order.get(a.name)! - order.get(b.name)!);
    if (!done.length) return 0;
    let made = withPak(bsp, done.flatMap((d) => d.plain ? [d, d.plain] : [d]));
    if (gloss !== undefined) {
      const mats = new Map(await Promise.all(names.map(async (n) => [n, await materialOf(n, read).catch(() => null)] as const))), have = new Set(done.map((d) => d.name));
      made = withGloss(made, path.basename(map).replace(/\.bsp$/i, ''), spots.filter((s) => have.has(s.file)), (n) => mats.get(n) ?? null, (m) => writeKV([{ key: m.shader, kids: m.kids }]).join('\n') + '\n', gloss).bsp;
    }
    await saveBSP(out, made);
    return done.length;
  } finally { await c.close(); }
}
