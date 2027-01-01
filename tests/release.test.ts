import { expect, test } from 'vitest';
import { newer, pick } from '../src/core/release';

const HOME = 'https://github.com/a/b/releases/download/', sum = 'ab'.repeat(32);
const release = (x: object = {}, a: object = {}) => ({ tag_name: 'v0.2.0', assets: [{ name: 'notes.txt' }, { name: 'Mallet-0.2.0-windows.zip', size: 5, digest: `sha256:${sum}`, browser_download_url: HOME + 'v0.2.0/Mallet-0.2.0-windows.zip', ...a }], ...x });

test('versions are compared by their numbers', () => {
  expect(newer('0.2.0', '0.1.9')).toBe(true); expect(newer('0.10.0', '0.9.0')).toBe(true); expect(newer('v1.0.0', '0.9.9')).toBe(true);
  for (const [a, b] of [['0.1.0', '0.1.0'], ['0.1.9', '0.2.0'], ['', '0.1.0'], ['0.2', '0.1.0'], ['0.2.0-beta', '0.1.0']]) expect(newer(a, b), `${a} ${b}`).toBe(false);
});
test('a release gives its download', () => { expect(pick(release(), HOME)).toEqual({ version: '0.2.0', url: HOME + 'v0.2.0/Mallet-0.2.0-windows.zip', size: 5, sha256: sum }); });
test('a release that cannot be trusted gives nothing', () => {
  for (const r of [null, {}, release({ draft: true }), release({ prerelease: true }), release({ tag_name: 'nightly' }), release({ tag_name: 'v0.3.0' }), release({}, { digest: null }), release({}, { digest: 'sha256:12' }), release({}, { size: 0 }), release({}, { browser_download_url: 'https://elsewhere.com/x.zip' })]) expect(pick(r, HOME)).toBeNull();
});
