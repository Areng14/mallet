import { build as vite } from 'vite';
import { build } from 'esbuild';
const node = (entry, out) => build({ entryPoints: [entry], outfile: out, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'warning' });
import { copyFileSync, mkdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
const out = resolve(process.env.MALLET_OUT ?? 'dist');
mkdirSync(out, { recursive: true }); copyFileSync('electron/icon.ico', out + '/icon.ico'); copyFileSync('src/light/light.html', out + '/light.html');
// Without Go, Mallet still works, with Valve's visibility step and a slower geometry step.
const tool = (name, cwd) => new Promise((done) => execFile('go', ['build', '-o', out + '/' + name + '.exe', '.'], { cwd }, (e, _o, err) => { if (e) console.warn(name + ' was not built: ' + (err || e.message)); done(); })), vis = () => Promise.all([tool('mvis', 'compiler/vis'), tool('mstamp', 'compiler/stamp'), tool('mray', 'compiler/rad'), tool('mbsp', 'compiler/bsp'), tool('msteam', 'compiler/steam')]);
await Promise.all([
  vis(),
  vite({ root: 'src/ui', base: './', logLevel: 'warn', build: { outDir: out + '/ui', emptyOutDir: true, chunkSizeWarningLimit: 3000, target: 'chrome140' } }),
  node('electron/main.ts', out + '/main.cjs'), node('electron/preload.ts', out + '/preload.cjs'), node('electron/mcp-stdio.ts', out + '/mcp.cjs'),
  node('electron/optimize.worker.ts', out + '/optimize.cjs'), node('electron/cubes.worker.ts', out + '/cubes.cjs'), node('electron/mbsp.worker.ts', out + '/mbsp.cjs'), node('src/light/native.ts', out + '/native.cjs'), node('src/light/preload.ts', out + '/light-preload.cjs'), node('electron/lsp.ts', out + '/lsp.cjs'),
  build({ entryPoints: ['src/light/page.ts'], outfile: out + '/light.js', bundle: true, platform: 'browser', format: 'iife', target: 'chrome140', logLevel: 'warning' }),
]);
