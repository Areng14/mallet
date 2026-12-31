import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
const css = readFileSync('src/ui/style.css', 'utf8') + readFileSync('src/ui/code.css', 'utf8'), all = (re: RegExp) => [...new Set([...css.matchAll(re)].map((m) => m[1]))].sort();
// Every part of the app draws from the same few sizes. Add to a set only when a new kind of thing needs it.
it('uses one set of corners and text sizes', () => {
  expect(all(/border-radius: ([^;}]*)/g).filter((x) => !['0', '2px', '4px', '6px', '8px', '50%'].includes(x))).toEqual([]);
  expect(all(/font-size: ([^;}]*)/g).filter((x) => !['12px', '13px', '16px'].includes(x))).toEqual([]);
});
it('uses one spacing scale', () => { expect(all(/[ {;]gap: ([^;}]*)/g).flatMap((x) => x.split(' ')).filter((x) => !['0', '4px', '8px', '12px', '16px', '24px', '32px', '48px'].includes(x))).toEqual([]); });
