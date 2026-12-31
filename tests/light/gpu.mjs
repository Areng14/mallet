// node tests/light/gpu.mjs                                  lights the little maps on the graphics card and scores them against vrad
// --native with any of these                                uses compiler/rad/mray.exe, for ray tracing hardware, in place of WebGPU
// node tests/light/gpu.mjs --features                       checks typed options and extra keys against the slow versions in ref.ts
// node tests/light/gpu.mjs <map> <out> [--fast|--best] [--bounces 0] [-- -ao -aoscale 0.4]   lights one map into another file, with typed options after --
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';

const root = path.resolve(import.meta.dirname, '../..'), a = process.argv.slice(2), split = a.indexOf('--'), args = split < 0 ? undefined : a.splice(split).slice(1), features = a.includes('--features'), fast = a.includes('--fast'), best = a.includes('--best'), native = a.includes('--native'), n = a.indexOf('--bounces'), bounces = n < 0 ? undefined : +a.splice(n, 2)[1], [map, out] = a.filter((x) => !x.startsWith('--'));
if (map && !out) { console.error('Give a file to write to as well.'); process.exit(1); }
const dir = mkdtempSync(path.join(tmpdir(), 'mallet-light-')), at = (p) => path.join(root, p), to = (p) => path.join(dir, p), maps = at('tests/light/maps');
let code = 1;
try {
  const all = { bundle: true, logLevel: 'error' }, node = { ...all, platform: 'node', format: 'cjs', external: ['electron'] };
  await build({ ...all, entryPoints: [at('src/light/page.ts')], outfile: to('light.js'), platform: 'browser', format: 'iife', target: 'chrome140' });
  await build({ ...node, entryPoints: [at('src/light/preload.ts')], outfile: to('light-preload.cjs') });
  await build({ ...node, entryPoints: [at('tests/light/gpu.ts')], outfile: to('main.cjs') });
  copyFileSync(at('src/light/light.html'), to('light.html'));
  if (native) { await build({ ...node, entryPoints: [at('src/light/native.ts')], outfile: to('native.cjs') }); copyFileSync(at('compiler/rad/mray.exe'), to('mray.exe')); }
  const env = { ...process.env, MALLET_LIGHT: JSON.stringify(map ? { args, maps: [path.resolve(map)], out: path.resolve(out), quality: fast ? 'fast' : best ? 'best' : 'full', bounces, score: false } : features ? { features: maps, maps: [], score: false } : { maps: readdirSync(maps).filter((f) => f.endsWith('.bsp')).map((f) => path.join(maps, f)), quality: 'full', bounces: 0, score: true }) };
  delete env.ELECTRON_RUN_AS_NODE;
  code = spawnSync(electron, [to('main.cjs')], { stdio: 'inherit', env }).status ?? 1;
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
process.exit(code);
