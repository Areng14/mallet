import { expect, it } from 'vitest';
import { copyText, Doc, pasteInto } from '../src/core/doc';
import { buildShape } from '../src/core/shapes';
import { readVMF } from '../src/core/vmf';
import { group, ungroup } from '../src/ui/commands';

it('keeps groups inside groups, also when copied', () => {
  const d = new Doc(), ed = { doc: d, say() {} } as unknown as Parameters<typeof group>[0]; let u: number[] = [];
  d.edit('x', (t) => { u = [0, 1, 2].map((i) => t.add(buildShape('box', { min: [i * 64, 0, 0], max: [i * 64 + 32, 32, 32] }, { sides: 8, wall: 8, arc: 180, steps: 4, facing: 0 }, 'A')[0]).uid); });
  const s = (x: number) => d.whole(x).sort((a, b) => a - b);
  d.select([u[0], u[1]]); group(ed); d.select(u); group(ed); expect(s(u[2])).toEqual(u);
  d.edit('copy', (t) => { t.sel = new Set(pasteInto(t, readVMF(copyText(d, new Set(u))))); }); const n = [...d.selection]; expect(n.length).toBe(3); expect(s(n[0]).length).toBe(3);
  d.select(u); ungroup(ed); expect(s(u[0])).toEqual([u[0], u[1]]); expect(s(u[2])).toEqual([u[2]]); expect(s(n[0]).length).toBe(3);
  d.select([u[0], u[1]]); ungroup(ed); expect(s(u[0])).toEqual([u[0]]);
});
