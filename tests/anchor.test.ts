import { describe, expect, it } from 'vitest';
import { Doc, transformObj } from '../src/core/doc';
import { about, anglesToMat, applyPoint, compose, dist, rotation, scaling, translation, type Vec3 } from '../src/core/math';
import { isKind, madeOf } from '../src/core/mattype';
import { withKey } from '../src/core/model';
import { readType } from '../electron/mattypes';
import { buildShape } from '../src/core/shapes';
import { toward } from '../src/ui/aim';
import { tie, untie } from '../src/view/anchor';

const map = (body: string) => Doc.load(`world\n{\n"id" "1"\n"classname" "worldspawn"\n}\n${body}`);
const prop = (ang: string, more = '') => `entity\n{\n"id" "5"\n"classname" "prop_dynamic"\n"model" "models/a.mdl"\n"angles" "${ang}"\n"origin" "10 20 30"\n${more}}\n`;
const lock = { lock: true, scaleLock: true };
const moves = [translation([64, -32, 8]), about(rotation(2, 37), [100, 0, 0] as Vec3), compose(translation([5, 6, 7]), rotation(0, 80))];

describe('turning point', () => {
  it('stays on a prop through moves, turns and undo', () => {
    const d = map(prop('10 40 5')), e = d.entities()[0], at: Vec3 = [-30, 90, 12], t = tie(d, [e.uid], at)!; expect(dist(untie(d, t)!, at)).toBeLessThan(1e-3);
    for (const m of moves) { d.edit('m', (x) => x.set(transformObj(d.objects.get(e.uid)!, m, lock))); expect(dist(untie(d, t)!, applyPoint(m, at))).toBeLessThan(0.02); d.undo(); expect(dist(untie(d, t)!, at)).toBeLessThan(1e-3); }
  });
  it('grows with a resized prop', () => {
    const d = map(prop('0 0 0')), e = d.entities()[0], t = tie(d, [e.uid], [20, 20, 30])!; d.edit('s', (x) => x.set(withKey(e, 'modelscale', '2'))); expect(dist(untie(d, t)!, [30, 20, 30])).toBeLessThan(1e-3);
  });
  it('stays on a brush, also when it is stretched', () => {
    const d = map(''), [s] = buildShape('box', { min: [0, 0, 0], max: [64, 32, 16] }, { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0, from: 0, rise: 0 }, 'a'); let u = 0; d.edit('a', (t) => { u = t.add(s).uid; });
    const at: Vec3 = [64, 32, 16], t = tie(d, [u], at)!; expect(dist(untie(d, t)!, at)).toBeLessThan(1e-3);
    for (const m of [...moves, about(scaling([2, 1, 3]), [0, 0, 0] as Vec3)]) { d.edit('m', (x) => x.set(transformObj(d.objects.get(u)!, m, lock))); expect(dist(untie(d, t)!, applyPoint(m, at))).toBeLessThan(1e-3); d.undo(); }
  });
  it('is gone with its object', () => { const d = map(prop('0 0 0')), e = d.entities()[0], t = tie(d, [e.uid], [0, 0, 0])!; d.edit('x', (x) => x.remove(e.uid)); expect(untie(d, t)).toBeNull(); });
});
describe('pointing', () => {
  it('gives angles that face the arrow and keeps the roll', () => {
    for (const d of [[1, 0, 0], [0, 1, 0], [-0.6, 0, 0.8], [0.48, -0.6, -0.64]] as Vec3[]) { const a = toward(d, [0, 0, 25]), m = anglesToMat(a); expect(dist([m[0], m[4], m[8]], d)).toBeLessThan(1e-6); expect(a[2]).toBe(25); }
    expect(toward([0, 0, 1], [0, 70, 0])).toEqual([-90, 70, 0]); expect(toward([0, 0, -1], [0, 70, 0])).toEqual([90, 70, 0]);
  });
});
describe('material types', () => {
  it('reads them from a material file', () => {
    expect(readType('"LightmappedGeneric"\n{\n\t"$basetexture" "a/b"\n\t"$surfaceprop" "Metal" // steps\n\t$translucent 1\n}')).toMatchObject({ made: 'metal', clear: true, glows: false });
    expect(readType('patch\r\n{\r\ninclude "materials/glass/a.vmt"\r\nreplace { "$selfillum" "1" }\r\n}').include).toBe('materials/glass/a.vmt');
    expect(readType('Water\n{\n"$abovewater" 1\n}').made).toBe('water'); expect(readType('"x" { "$surfaceprop2" "wood" }').made).toBe('');
  });
  it('goes by folder, then name, then surface', () => {
    const t = { made: 'glass', clear: false, glows: true, moves: false };
    expect(madeOf('metal/black_wall_001', t)).toBe('metal'); expect(madeOf('dev/white_tile02', t)).toBe('tile'); expect(madeOf('dev/plain', t)).toBe('glass'); expect(madeOf('tools/toolsnodraw')).toBe('tools'); expect(madeOf('signage/underground_a')).toBe(''); expect(isKind('glows', 'x', t)).toBe(true); expect(isKind('clear', 'x')).toBe(false);
  });
});
