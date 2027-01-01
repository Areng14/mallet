import fs from 'node:fs';
import { expect, it } from 'vitest';

const src = fs.readFileSync('src/ui/commands.ts', 'utf8');
it('gives no two commands the same key', () => {
  const at = new Map<string, string[]>(), add = (k: string, id: string) => at.set(k, [...(at.get(k) ?? []), id]);
  for (const line of src.split('\n')) {
    const id = /\bc\('([\w-]+)'/.exec(line)?.[1]; if (!id) continue;
    for (const m of line.matchAll(/keys: ([^}]*?)(?:, (?:off|on|quiet|tip|find|also|danger):|\}\))/g)) for (const k of m[1].matchAll(/'((?:Ctrl\+|Shift\+|Alt\+)*(?:F\d+|[A-Z][a-z]+|[^a-z']))'/g)) add(k[1], id);
    for (const m of line.matchAll(/also: \[([^\]]*)\]/g)) for (const k of m[1].matchAll(/'([^']+)'/g)) add(k[1], id);
  }
  for (const m of /TOOL_KEYS = \{([^}]*)\}/.exec(src)![1].matchAll(/(\w+): '([^']+)'/g)) add(m[2], 'tool ' + m[1]);
  expect(at.size).toBeGreaterThan(70); expect([...at].filter(([, l]) => l.length > 1)).toEqual([]);
});
it('keeps every menu short enough to see whole', () => {
  const all = src.slice(src.indexOf('const all: Record'), src.indexOf('const own = ed.prefs.keys')), menus = [...all.matchAll(/^    (\w+): \[\r?\n([\s\S]*?)^    \],/gm)];
  expect(menus.map((m) => m[1])).toEqual(['File', 'Edit', 'Select', 'Shape', 'Arrange', 'Tools', 'View', 'Map']);
  for (const [, name, body] of menus) expect([name, body.split('\n').filter((l) => /^      c\(/.test(l) && !/quiet: (true|!ed\.parent)/.test(l)).length <= 20]).toEqual([name, true]);
});
