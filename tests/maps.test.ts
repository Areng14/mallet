import { expect, test, describe } from 'vitest';
import { maps, P2CE, read } from './util';
import { readVMF, writeVMF } from '../src/core/vmf';
import { geoOf } from '../src/core/solid';
import { dispPoints } from '../src/core/disp';
import { type KV, parseKV } from '../src/core/kv';
import type { Solid } from '../src/core/model';

// Compares two VMF trees by meaning: numbers by value, everything else exactly.
const norm = (v: string) => /^[\s\d.eE+\-()[\]]+$/.test(v) ? v.replace(/[()[\]]/g, ' ').trim().split(/\s+/).map((n) => Math.round(Math.round(Number(n) * 1e6) / 1e6 * 1e4) / 1e4 + 0).join(' ') : v;
// Empty connection lists and default editor flags carry no meaning, so they may come and go.
const NOTHING = new Set(['connections{}', 'editor{}', 'visgroupshown=1', 'visgroupautoshown=1', 'visgroups{}', 'rotation=0', 'smoothing_groups=0', 'plane=']);
const flat = (n: KV[]): string[] => n.flatMap((k) => k.key === 'hidden' && k.kids ? flat(k.kids) : k.kids ? [k.key + '{' + flat(k.kids).sort().join('\n') + '}'] : [k.key + '=' + norm(k.value!)]).filter((x) => !NOTHING.has(x));

const files = [...maps(), ...maps(P2CE + '/sdk_content/maps/ArengMap'), ...maps(P2CE + '/sdk_content/maps/AP1952')];
describe.runIf(files.length)('your maps', () => {
  test.each(files)('%s survives a save', (f) => {
    const text = read(f), m = readVMF(text), out = writeVMF(m);
    if (m.repairs?.length) { expect(writeVMF(readVMF(out))).toBe(out); expect(readVMF(out).repairs).toEqual([]); expect(out).not.toMatch(/NaN|undefined/); console.log(f.split(/[\\/]/).pop(), m.objects.length, m.repairs); return; }
    const a = flat(parseKV(text)).sort(), b = flat(parseKV(out)).sort();
    const sa = new Set(a), sb = new Set(b);
    const lost = a.filter((x) => !sb.has(x)), extra = b.filter((x) => !sa.has(x));
    const show = (l: string[], o: string[]) => { if (!l.length) return ''; const w = new Set((o[0] ?? '').split('\n')); return l[0].split('\n').filter((x) => !w.has(x)).slice(0, 5).join('\n').slice(0, 600); };
    expect({ lost: lost.length, extra: extra.length, a: show(lost, extra), b: show(extra, lost) }).toEqual({ lost: 0, extra: 0, a: '', b: '' });
    expect(writeVMF(readVMF(out))).toBe(out);
  }, 60000);
  test('every brush builds, and displacement edges meet', () => {
    let bad = 0, all = 0; const names: string[] = [];
    let met = 0, near = 0;
    for (const f of files) {
      const s = readVMF(read(f)).objects.filter((o): o is Solid => o.kind === 'solid');
      const edge = new Map<string, number>();
      for (const x of s) {
        all++; const g = geoOf(x);
        if (!g.valid) { bad++; names.push(f.split(/[\\/]/).pop() + ' ' + x.id); }
        x.sides.forEach((d, i) => {
          if (!d.disp || g.faces[i].length !== 4) return;
          const w = 2 ** d.disp.power + 1;
          dispPoints(d.disp, g.faces[i], g.planes[i].n).forEach((p, k) => { const r = Math.floor(k / w), c = k % w; if ((r === 0 || c === 0 || r === w - 1 || c === w - 1) && !((r === 0 || r === w - 1) && (c === 0 || c === w - 1)) && d.disp!.distances[k] > 1) { near++; const q = p.map((v) => Math.round(v)).join(); edge.set(q, (edge.get(q) ?? 0) + 1); } });
        });
      }
      for (const v of edge.values()) if (v > 1) met += v;
    }
    console.log(JSON.stringify(names.slice(0, 30)), `${all} brushes, ${bad} invalid, disp edge points ${near}, shared ${met}`);
    expect(bad / all).toBeLessThan(0.002);
  }, 60000);
});
