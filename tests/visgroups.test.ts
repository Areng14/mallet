import { expect, it } from 'vitest';
import { autoGroups } from '../src/core/autovis';
import { collapse, place } from '../src/core/collapse';
import { Doc, newEntity } from '../src/core/doc';
import { parseFGD } from '../src/core/fgd';
import { parmsOf } from '../src/core/fill';
import { classOf, type Entity, keyOf, type Visgroup } from '../src/core/model';
import { drop, flat, purge, under } from '../src/core/visgroups';
import { readVMF } from '../src/core/vmf';

const g = (id: number, ...kids: Visgroup[]): Visgroup => ({ id, name: 'v' + id, color: '', kids }), ids = (l: Visgroup[]) => flat(l).map(([x, n]) => `${n}:${x.id}`).join(' ');
it('moves, deletes and clears out visgroups', () => {
  const l = [g(1, g(2, g(3))), g(4)];
  expect(ids(under(l, 4, 2))).toBe('0:1 1:2 2:3 2:4'); expect(ids(under(l, 2, null))).toBe('0:1 0:4 0:2 1:3'); expect(under(l, 1, 3)).toBe(l);
  expect(ids(drop(l, 2))).toBe('0:1 1:3 0:4'); expect(ids(purge(l, new Set([2])))).toBe('0:1 1:2');
});
it('reads automatic groups from the entity list', () => {
  const f = parseFGD('@AutoVisgroup = "Lights"\n[\n"Spots" [ "light_spot" ]\n"Points" [ "light" ]\n]\n@PointClass = light : "x" []\n@AutoVisgroup = "Lights" [ "Spots" [ "light_x" ] ]', () => null);
  expect(f.classes.has('light')).toBe(true); expect(f.auto!.map((a) => a.name + [...a.classes].join())).toEqual(['Spotslight_spot,light_x', 'Pointslight']);
  const d = new Doc(); d.edit('a', (t) => { for (const c of ['light', 'light_spot', 'trigger_once', 'odd']) t.add(newEntity([['classname', c]])); });
  expect(autoGroups(d, f).map((x) => `${x.parent}/${x.name}`)).toEqual(['Lights/Points', 'Lights/Spots', 'Other/Everything else', 'Triggers/Other triggers']);
});
const INNER = `entity { "id" "1" "classname" "func_instance_parms" "parm1" "$skin integer 2" "parm2" "$who target_destination" }
entity { "id" "2" "classname" "prop_dynamic" "targetname" "box" "skin" "$skin" "origin" "10 0 0" }
entity { "id" "3" "classname" "func_instance" "file" "deep.vmf" "origin" "0 0 5" }`;
it('takes an instance apart', () => {
  const inner = readVMF(INNER); expect(parmsOf(inner)).toEqual([{ name: '$skin', type: 'integer', def: '2' }, { name: '$who', type: 'target_destination', def: '' }]);
  const d = new Doc(); let u = 0, other = 0, keep = 0;
  d.edit('a', (t) => {
    u = t.add({ ...newEntity([['classname', 'func_instance'], ['targetname', 'a'], ['file', 'x.vmf'], ['origin', '100 0 0'], ['angles', '0 90 0'], ['replace01', '$skin 3']]), ed: { visgroups: [], shown: true, extra: [] } }).uid;
    keep = t.add(newEntity([['classname', 'func_instance'], ['file', 'y.vmf']])).uid;
    other = t.add({ ...newEntity([['classname', 'logic_auto']]), outputs: [{ name: 'OnMapSpawn', target: 'a', input: 'instance:box;Kill', param: '', delay: '0', times: '-1' } as any] }).uid;
  });
  expect(collapse(d, [u], () => null, null)).toBe('x.vmf');
  const c = collapse(d, [u], () => readVMF(INNER), null); if (typeof c === 'string') throw new Error(c); d.edit('b', (t) => { place(t, c); });
  const es = d.entities(), box = es.find((e) => classOf(e) === 'prop_dynamic')!, deep = es.find((e) => keyOf(e, 'file') === 'deep.vmf')!;
  expect(keyOf(box, 'targetname')).toBe('a-box'); expect(keyOf(box, 'skin')).toBe('3'); expect(keyOf(box, 'origin')).toBe('100 10 0'); expect(keyOf(box, 'angles')).toBe('0 90 0');
  expect(classOf(deep)).toBe('func_instance'); expect(keyOf(deep, 'origin')).toBe('100 0 5'); expect(d.objects.has(u)).toBe(false); expect(classOf(d.objects.get(keep) as Entity)).toBe('func_instance');
  expect((d.objects.get(other) as Entity).outputs[0]).toMatchObject({ target: 'a-box', input: 'Kill' }); d.undo(); expect(d.objects.has(u)).toBe(true); expect(d.entities().length).toBe(3);
});
