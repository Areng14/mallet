import { build as vite } from 'vite';
import { build } from 'esbuild';
const node = (entry, out) => build({ entryPoints: [entry], outfile: out, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'warning' });
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
const out = resolve(process.env.MALLET_OUT ?? 'dist');
mkdirSync(out, { recursive: true }); copyFileSync('electron/icon.ico', out + '/icon.ico'); copyFileSync('src/light/light.html', out + '/light.html');
// Without Go, Mallet still works, with Valve's visibility step and a slower geometry step.
const run = (exe, args, cwd) => new Promise((done, fail) => execFile(exe, args, { cwd }, (e, _o, err) => (e ? fail(new Error(err || e.message)) : done()))), version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const go = (name, cwd, window) => run('go', ['build', '-trimpath', `-ldflags=-s -w${window ? ' -H=windowsgui' : ''}`, '-o', name, '.'], cwd);
/** Each program, its code, what Windows says it is, its own icon if it has one, and whether it has a window. */
const TOOLS = [['mbsp', 'bsp', 'Mallet geometry compiler', true], ['mvis', 'vis', 'Mallet visibility compiler', true], ['mray', 'rad', 'Mallet lighting compiler', true], ['mstamp', 'stamp', 'Mallet compile cache'], ['msteam', 'steam', 'Mallet Workshop publisher'], ['mnode', 'node', 'Mallet link for AI apps'], ['mupdate', 'update', 'Mallet updater'], ['msetup', 'setup', 'Mallet setup', false, true]];
async function tools() {
  const brand = resolve(tmpdir(), `mallet-brand-${process.pid}.exe`), branded = go(brand, 'compiler/brand').then(() => true, () => false);
  await Promise.all(TOOLS.map(async ([name, dir, about, icon, window]) => {
    const exe = `${out}/${name}.exe`;
    try { await go(exe, `compiler/${dir}`, window); } catch (e) { console.warn(`${name} was not built: ${e.message}`); return; }
    // A program without its icon works just as well.
    if (await branded) await run(brand, [exe, icon ? `compiler/${dir}/icon.ico` : 'electron/icon.ico', version, about, ...(window ? [`compiler/${dir}/app.manifest`] : [])]).catch((e) => console.warn(`${name} has no icon: ${e.message}`));
  }));
  rmSync(brand, { force: true });
}
await Promise.all([
  tools(),
  vite({ root: 'src/ui', base: './', logLevel: 'warn', build: { outDir: out + '/ui', emptyOutDir: true, chunkSizeWarningLimit: 3000, target: 'chrome140' } }),
  node('electron/main.ts', out + '/main.cjs'), node('electron/preload.ts', out + '/preload.cjs'), node('electron/mcp-stdio.ts', out + '/mcp.cjs'),
  node('electron/optimize.worker.ts', out + '/optimize.cjs'), node('electron/cubes.worker.ts', out + '/cubes.cjs'), node('electron/mbsp.worker.ts', out + '/mbsp.cjs'), node('src/light/native.ts', out + '/native.cjs'), node('src/light/preload.ts', out + '/light-preload.cjs'), node('electron/lsp.ts', out + '/lsp.cjs'),
  build({ entryPoints: ['src/light/page.ts'], outfile: out + '/light.js', bundle: true, platform: 'browser', format: 'iife', target: 'chrome140', logLevel: 'warning' }),
]);
