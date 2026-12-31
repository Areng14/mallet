// node tests/light/tool.mjs compare <map to score> <Valve's map> [--range hdr|ldr] [--floor 1] [--worst 20] [--json]
// node tests/light/tool.mjs info <map>
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import electron from 'electron';

const root = path.resolve(import.meta.dirname, '../..');
// Older Node cannot unpack newer games' files, so this runs in Electron's.
if (!process.versions.electron) process.exit(spawnSync(electron, [import.meta.filename, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).status ?? 1);
const dir = mkdtempSync(path.join(tmpdir(), 'mallet-light-'));
let code = 0;
try {
  const out = path.join(dir, 'tool.mjs');
  await build({ entryPoints: [path.join(root, 'tests/light/cli.ts')], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['electron'], logLevel: 'error' });
  code = await (await import(pathToFileURL(out).href)).run(process.argv.slice(2));
} catch (e) { console.error(e instanceof Error ? e.message : e); code = 1; } finally { rmSync(dir, { recursive: true, force: true }); }
process.exit(code);
