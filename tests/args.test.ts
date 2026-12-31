import { expect, test } from 'vitest';
import { splitArgs } from '../src/core/args';

test('typed options are split at spaces, but not inside quotes', () => {
  expect(splitArgs('  -bounce 8   -game "C:\\Program Files\\x" -a="b c" ')).toEqual(['-bounce', '8', '-game', 'C:\\Program Files\\x', '-a=b c']);
  expect(splitArgs(undefined)).toEqual([]); expect(splitArgs('""')).toEqual([]); expect(splitArgs('"open end')).toEqual(['open end']);
});
