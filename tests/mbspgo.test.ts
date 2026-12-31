import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { byProgram } from '../electron/ownbsp';
import { writeBSP } from '../src/core/bsp';
import { readCompiled } from '../src/core/flood';
import type { MbspMaterial, MbspOptions, MbspProp } from '../src/core/mbsp';
import { type Growth, growthModels, overGame } from '../src/core/mbspextra';
import { type MapData, writeVMF } from '../src/core/vmf';

// mbsp.exe has to give the same bytes as the TypeScript version. The maps are those of the other tests of mbsp, which run once more here while every map they build is kept.
const kept = vi.hoisted(() => ({ maps: [] as { text: string; o: unknown }[], lists: new Map<unknown, string>() }));
vi.mock('../src/core/mbsp', async (real) => { const m = await real<typeof import('../src/core/mbsp')>(); return { ...m, mbsp: (d: MapData, o: MbspOptions) => { kept.maps.push({ text: writeVMF(d), o }); return m.mbsp(d, o); } }; });
vi.mock('../src/core/mbspextra', async (real) => { const m = await real<typeof import('../src/core/mbspextra')>(); return { ...m, readGrowth: (s: string) => { const g = m.readGrowth(s); kept.lists.set(g, s); return g; } }; });
await import('./mbsp.test'); await import('./mbspattack.test'); await import('./mbspdisp.test'); await import('./mbspextra.test'); await import('./mbsptree.test');
const { mbsp } = await vi.importActual<typeof import('../src/core/mbsp')>('../src/core/mbsp');

const go = spawnSync('go', ['version']).status === 0, tmp = mkdtempSync(path.join(tmpdir(), 'mbsp-')), exe = path.join(tmp, 'mbsp.exe'), until = () => Date.now() + 20000, on = () => new AbortController().signal;
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const inside = path.join(tmp, 'game', 'maps'), work = (dir: string, name = 'test') => ({ map: path.join(dir, 'in.vmf'), base: path.join(dir, name), maps: [inside], fgd: '', fgds: [] });
const read = (f: string) => existsSync(f) ? readFileSync(f) : null;
/** What Mallet would answer, from what a test says about its materials and models. */
const look = (o: MbspOptions) => (names: string[], models: string[]): Promise<[Map<string, MbspMaterial>, Map<string, MbspProp>]> => {
  const mats = new Map<string, MbspMaterial>(), props = new Map<string, MbspProp>(), one = (n: string) => { const m = mats.has(n) ? undefined : o.material(n); if (m) { mats.set(n, m); if (m.bottom) one(m.bottom); } };
  names.forEach(one); if (o.growth && models.includes('detail.vbsp')) models = [...models, ...growthModels(o.growth as Map<string, Growth>)];
  for (const n of models) { const k = n.toLowerCase().replace(/\\/g, '/'), p = k === 'detail.vbsp' ? o.growth && { hulls: [], fixed: false, list: kept.lists.get(o.growth as Map<string, Growth>) } : o.prop?.(k); if (p) props.set(k, p); }
  return Promise.resolve([mats, props]);
};
describe.skipIf(!go)('mbsp.exe', () => {
  test('gives the same bytes as the TypeScript version', async () => {
    execFileSync('go', ['build', '-o', exe, '.'], { cwd: path.join(import.meta.dirname, '../compiler/bsp') }); expect(kept.maps.length).toBeGreaterThan(60);
    let i = 0; const wrong: string[] = [];
    for (const { text, o: q } of kept.maps) {
      const o = q as MbspOptions, dir = path.join(tmp, `${i++}`), w = work(dir, o.name); mkdirSync(dir); writeFileSync(w.map, text, 'latin1'); writeFileSync(w.base + '.lin', 'old');
      const ours = mbsp(readCompiled(text), { ...o, revision: Number(/"mapversion"\s+"(\d+)"/.exec(text)?.[1] ?? 0) }), made = await byProgram([exe], w, look(o), on(), until()), bsp = writeBSP(ours.bsp), over = overGame(bsp);
      if (over) { if (!('unfit' in made) || made.unfit !== over.why || !!made.big !== over.coarser || read(w.base + '.bsp')) wrong.push(`${i - 1}: limits`); continue; }
      const lin = ours.report.leak?.path.map((p) => p.map((x) => x.toFixed(6)).join(' ') + '\n').join('');
      if (!('report' in made) || JSON.stringify(made.report) !== JSON.stringify(ours.report)) wrong.push(`${i - 1}: report`);
      if (!read(w.base + '.bsp')?.equals(bsp)) wrong.push(`${i - 1}: bsp`);
      if (read(w.base + '.prt')?.toString('latin1') !== (lin === undefined ? ours.prt : undefined) || read(w.base + '.lin')?.toString('latin1') !== lin) wrong.push(`${i - 1}: openings`);
    }
    expect(wrong).toEqual([]);
  }, 60000);
  test('a name with letters outside latin1 comes out as the other version writes it', async () => {
    const { text, o: q } = kept.maps[0], o = q as MbspOptions, name = 'Łódź ŜJ', dir = path.join(tmp, 'name'), w = work(dir, name); mkdirSync(dir); writeFileSync(w.map, text, 'latin1');
    const version = Number(/"mapversion"\s+"(\d+)"/.exec(text)?.[1] ?? 0); await byProgram([exe], w, look(o), on(), until()); expect(read(w.base + '.bsp')!.equals(writeBSP(mbsp(readCompiled(text), { ...o, name, revision: version }).bsp))).toBe(true);
  });
});
describe('a program that does not do its work', () => {
  const say = (s: string) => { const f = path.join(tmp, `${Math.random()}.cjs`); writeFileSync(f, `const say = (m) => { const d = Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), n = Buffer.alloc(4); n.writeUInt32LE(d.length); process.stdout.write(Buffer.concat([n, d])); };\n${s}`); return [process.execPath, f]; };
  const run = (exe: string[], signal = on(), t = until()) => byProgram(exe, work(path.join(tmp, 'none')), () => Promise.resolve([new Map(), new Map()]), signal, t);
  const good = { brushes: 1, faces: 1, leaves: 1, clusters: 1, portals: 0, leak: null, warnings: [] };
  test('is told apart from one that does', async () => {
    await expect(run(say(`say(${JSON.stringify({ report: good })});`))).resolves.toEqual({ report: good });
    await expect(run([path.join(tmp, 'missing.exe')])).rejects.toThrow('ENOENT');
    await expect(run(say('process.exit(3);'))).rejects.toThrow('code 3'); await expect(run(say('process.exit(0);'))).rejects.toThrow('ended early');
    await expect(run(say('console.error("Error: no room\\nmore"); process.exit(1);'))).rejects.toThrow(/^no room$/);
    for (const m of ['"nonsense"', '"{}"', '{ report: {} }', JSON.stringify({ report: { ...good, warnings: [1] } }), JSON.stringify({ report: { ...good, leak: { from: 'x', path: [] } } }), '{ ask: [1], props: [] }']) await expect(run(say(`say(${m}); setInterval(() => {}, 1000);`))).rejects.toThrow('no sense');
    await expect(run(say('process.stdout.write("hello, this is not a message"); setInterval(() => {}, 1000);'))).rejects.toThrow('no sense');
  }, 20000);
  test('is ended when the user stops or time is up', async () => {
    const wait = say('setInterval(() => {}, 1000);'), c = new AbortController(); setTimeout(() => c.abort(), 300);
    await expect(run(wait, c.signal)).rejects.toThrow('Stopped'); await expect(run(wait, on(), Date.now() + 300)).rejects.toThrow('It took too long.');
  }, 20000);
});
