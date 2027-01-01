import { promises as fs } from 'node:fs';
import { expect, test } from 'vitest';
import { resizeProps } from '../electron/resize';
import { findProblems } from '../src/core/check';
import { Doc, newEntity } from '../src/core/doc';
import { readyPaint } from '../src/core/paintmap';
import { blankMeta, readVMF, writeVMF } from '../src/core/vmf';
import { mkdtempSync } from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const env = { fgd: null, hasMaterial: () => true, hasModel: () => true, missingInstance: () => false }, sprayer = () => newEntity([['classname', 'info_paint_sprayer'], ['origin', '0 0 0']]);
const key = (d: { meta: { world: [string, string][] } }, k: string) => d.meta.world.find(([n]) => n === k)?.[1], said = (d: Doc, more = {}) => findProblems(d, { ...env, ...more }).filter((p) => p.text.startsWith('Paint is off'));
const old = () => writeVMF({ objects: [{ ...sprayer(), uid: 1, id: 2 }], meta: blankMeta() });

test('the first sprayer turns paint on, and one undo takes both away', () => {
  const d = new Doc(); d.edit('Add light', (t) => { t.add(newEntity([['classname', 'light']])); }); expect(key(d, 'paintinmap')).toBeUndefined();
  d.edit('Add entity', (t) => { t.add(sprayer()); }); expect(key(d, 'paintinmap')).toBe('1'); expect(key(d, 'maxblobcount')).toBe('250'); expect(said(d)).toHaveLength(0);
  d.undo(); expect(key(d, 'paintinmap')).toBeUndefined();
});
test('a limit of your own stays', () => { expect(readyPaint([['maxblobcount', '100']])).toEqual([['maxblobcount', '100'], ['paintinmap', '1']]); expect(readyPaint([['PaintInMap', '0']])).toEqual([['paintinmap', '1'], ['maxblobcount', '250']]); });
test('an opened map without it gets a problem that fixes itself', () => {
  const d = Doc.load(old()), l = said(d); expect(l).toHaveLength(1); l[0].fix!.run(); expect(said(d)).toHaveLength(0); expect(key(d, 'maxblobcount')).toBe('250');
});
test('a sprayer inside an instance counts', () => {
  const d = new Doc(); d.edit('Add instance', (t) => { t.add(newEntity([['classname', 'func_instance'], ['file', 'drop.vmf']])); }); expect(said(d)).toHaveLength(0); expect(said(d, { paintsInside: () => true })).toHaveLength(1);
});
test('a compile turns it on in its own copy and leaves the map alone', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'paint-')), base = path.join(dir, 'm'); await fs.mkdir(path.join(dir, 'maps')); await fs.writeFile(base + '.vmf', old());
  const r = await resizeProps({ dir, root: dir, name: 'x' } as never, base); expect(r.map).not.toBe(base + '.vmf'); expect(key(readVMF(await fs.readFile(r.map, 'latin1')), 'maxblobcount')).toBe('250'); expect(await fs.readFile(base + '.vmf', 'latin1')).toBe(old()); await r.clean(); await fs.rm(dir, { recursive: true });
});
