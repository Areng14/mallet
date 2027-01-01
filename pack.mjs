// node pack.mjs   makes release/Mallet, which runs on any Windows PC without Node or Go, a .zip of it, and a setup app
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = import.meta.dirname, at = (...p) => path.join(root, ...p), read = (p) => JSON.parse(readFileSync(p, 'utf8')), { name, productName, version, updates } = read(at('package.json'));
const run = (exe, args, more) => execFileSync(exe, args, { stdio: 'inherit', cwd: root, ...more });
const release = at('release'), home = path.join(release, 'Mallet'), zip = path.join(release, `Mallet-${version}-windows.zip`), setup = path.join(release, `Mallet-${version}-setup.exe`), tmp = mkdtempSync(path.join(tmpdir(), 'mallet-pack-')), made = path.join(tmp, 'Mallet'), dist = path.join(made, 'resources', 'app', 'dist');
try {
  const electron = at('node_modules', 'electron', 'dist');
  cpSync(electron, made, { recursive: true, filter: (f) => !/default_app\.asar$/i.test(f) && (!/\.pak$/i.test(f) || path.basename(path.dirname(f)) !== 'locales' || path.basename(f) === 'en-US.pak') });
  renameSync(path.join(made, 'electron.exe'), path.join(made, 'Mallet.exe')); renameSync(path.join(made, 'LICENSE'), path.join(made, 'LICENSE.electron.txt'));
  mkdirSync(dist, { recursive: true }); writeFileSync(path.join(made, 'resources', 'app', 'package.json'), JSON.stringify({ name, productName, version, main: 'dist/main.cjs', updates }, null, 2));
  run(process.execPath, ['build.mjs'], { env: { ...process.env, MALLET_OUT: dist } });
  // build.mjs goes on without Go, but here every tool has to be there.
  const missing = ['mvis', 'mstamp', 'mray', 'mbsp', 'msteam', 'mnode', 'mupdate', 'msetup'].filter((t) => !existsSync(path.join(dist, t + '.exe'))); if (missing.length) throw new Error(`These tools were not built: ${missing.join(', ')}. Packing needs Go.`);
  run('go', ['build', '-o', path.join(tmp, 'brand.exe'), '.'], { cwd: at('compiler', 'brand') });
  run(path.join(tmp, 'brand.exe'), [path.join(made, 'Mallet.exe'), at('electron', 'icon.ico'), version, 'Mallet']);
  // The licences of the code that is built into Mallet.
  const seen = new Map(), walk = (dep, from) => {
    let d = from; for (;;) { const f = path.join(d, 'node_modules', dep); if (existsSync(path.join(f, 'package.json'))) { d = f; break; } const up = path.dirname(d); if (up === d) return; d = up; }
    if (seen.has(d)) return; const p = read(path.join(d, 'package.json')), l = readdirSync(d).find((f) => /^(licen[cs]e|copying)/i.test(f)); seen.set(d, `${p.name} ${p.version} (${p.license ?? 'see below'})\n\n${l ? readFileSync(path.join(d, l), 'utf8').trim() : ''}\n`);
    for (const x of Object.keys(p.dependencies ?? {})) walk(x, d);
  };
  for (const x of Object.keys(read(at('package.json')).dependencies)) walk(x, root);
  writeFileSync(path.join(made, 'LICENSES.packages.txt'), [...seen.values()].sort().join('\n' + '-'.repeat(70) + '\n\n'));
  // What the uninstaller may delete. Anything else in the folder is the user's.
  writeFileSync(path.join(made, 'resources', 'app', 'files.txt'), readdirSync(made).join('\n') + '\n');
  // Only a finished app replaces the last one.
  mkdirSync(release, { recursive: true }); rmSync(home, { recursive: true, force: true }); cpSync(made, home, { recursive: true });
  rmSync(zip, { force: true }); run(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', release, 'Mallet']);
  // The setup app is msetup with the .zip behind it.
  copyFileSync(path.join(home, 'resources', 'app', 'dist', 'msetup.exe'), setup); appendFileSync(setup, readFileSync(zip));
  console.log(`Made ${[home, zip, setup].map((f) => path.relative(root, f)).join(', ')}`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
