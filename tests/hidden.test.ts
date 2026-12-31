import { expect, test } from 'vitest';
import { Doc } from '../src/core/doc';
import { readCompiled } from '../src/core/flood';
import { readVMF, writeVMF } from '../src/core/vmf';

const side = (p: string) => `side\n{\n"id" "1"\n"plane" "${p}"\n"material" "DEV/DEV"\n"uaxis" "[1 0 0 0] 0.25"\n"vaxis" "[0 -1 0 0] 0.25"\n}\n`;
const box = (id: number, shown = 1) => `solid\n{\n"id" "${id}"\n${['(0 64 64) (64 64 64) (64 0 64)', '(0 0 0) (64 0 0) (64 64 0)', '(0 64 64) (0 0 64) (0 0 0)', '(64 64 0) (64 0 0) (64 0 64)', '(64 64 64) (0 64 64) (0 64 0)', '(64 0 0) (0 0 0) (0 0 64)'].map(side).join('')}editor\n{\n"visgroupshown" "${shown}"\n"visgroupautoshown" "1"\n}\n}\n`;
const hide = (s: string) => `hidden\n{\n${s}}\n`;
const ent = (id: number, inner = '') => `entity\n{\n"id" "${id}"\n"classname" "func_brush"\n${inner}editor\n{\n"visgroupshown" "1"\n"visgroupautoshown" "1"\n}\n}\n`;
const text = `world\n{\n"id" "1"\n"classname" "worldspawn"\n${box(2)}${hide(box(3))}${hide(box(4, 0))}}\n${ent(5, box(6) + hide(box(7)))}${hide(ent(8, box(9)))}`;
const ids = (t: string) => readCompiled(t).objects.map((o) => o.id).sort();

test('what a map hides stays hidden after a save', () => {
  const m = readVMF(text), out = writeVMF(m);
  expect(m.objects.filter((o) => !o.ed.shown).map((o) => o.id).sort()).toEqual([3, 4, 7, 8]);
  expect(ids(text)).toEqual([2, 5, 6]); expect(ids(out)).toEqual([2, 5, 6]);
  // Its own setting is kept as it was.
  expect(out.match(/"visgroupshown" "0"/g)).toHaveLength(1);
  expect(writeVMF(readVMF(out))).toBe(out);
});
test('it compiles again once it is shown', () => {
  const d = Doc.load(text);
  d.edit('Show', (t) => { for (const o of [...d.objects.values()]) t.set({ ...o, hidden: false, ed: { ...o.ed, shown: true } }); });
  expect(ids(writeVMF({ objects: d.objects.values(), meta: d.meta }))).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
});
