import { expect, test } from 'vitest';
import { Doc } from '../src/core/doc';
import { anglesToMat, applyPoint, compose, translation } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { freshNames, undone } from '../src/core/prefab';
import { readVMF } from '../src/core/vmf';

const ent = (name: string, more = '') => `entity\n{\n"id" "1"\n"classname" "logic_relay"\n"targetname" "${name}"\n${more}}\n`;
test('a move and turn is undone', () => { const m = compose(translation([100, -40, 8]), anglesToMat([20, 130, 45])), p: Vec3 = [3, 200, -7]; applyPoint(undone(m), applyPoint(m, p)).forEach((v, i) => expect(v).toBeCloseTo(p[i], 6)); });
test('names already in the map get a new ending everywhere in the piece', () => {
  const piece = readVMF(ent('door', '"parentname" "Frame"\n"model" "door"\nconnections\n{\n"OnTrigger" "door\u001bOpen\u001b\u001b0\u001b-1"\n"OnTrigger" "elsewhere\u001bFire\u001b\u001b0\u001b-1"\n}\n') + ent('frame')), r = freshNames(piece, Doc.load(ent('door') + ent('Door_2'))), [a, b] = r.objects as { keys: [string, string][]; outputs: { target: string }[] }[];
  expect(Object.fromEntries(a.keys)).toMatchObject({ targetname: 'door_3', parentname: 'Frame_3', model: 'door' }); expect(a.outputs.map((x) => x.target)).toEqual(['door_3', 'elsewhere']); expect(Object.fromEntries(b.keys).targetname).toBe('frame_3');
});
test('nothing changes when no name is taken', () => { const p = readVMF(ent('door')); expect(freshNames(p, Doc.load(ent('window')))).toBe(p); });
