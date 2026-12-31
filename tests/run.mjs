// Textures in newer games need zstd, which Electron's Node has and older installs of Node do not.
import { spawnSync } from 'node:child_process';
import electron from 'electron';
process.exit(spawnSync(electron, ['node_modules/vitest/vitest.mjs', 'run', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).status ?? 1);
