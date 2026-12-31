import { expect, test } from 'vitest';
import { limitsOf, limitsOfBsp } from '../src/core/limits';

test('newer engines allow more', () => { const old = limitsOf([], () => null), big = limitsOf([], () => null, true); for (const l of old) expect(big.find((x) => x.name === l.name)!.max, l.name).toBeGreaterThanOrEqual(l.max); expect(old.find((x) => x.name === 'Brushes')!.max).toBe(8192); expect(big.find((x) => x.name === 'Brushes')!.max).toBe(131072); });
test('a compiled map is counted by the size of its own records', () => {
  const file = (version: number, faces: number) => { const b = new Uint8Array(1036), v = new DataView(b.buffer); b.set([0x56, 0x42, 0x53, 0x50]); v.setInt32(4, version, true); v.setUint32(8 + 7 * 16 + 4, faces, true); return limitsOfBsp(b)!.find((x) => x.name === 'Faces')!; };
  expect(file(20, 560)).toMatchObject({ used: 10, max: 65536 }); expect(file(21, 560)).toMatchObject({ used: 10, max: 65536 }); expect(file(25, 720)).toMatchObject({ used: 10, max: 1048576 });
});
