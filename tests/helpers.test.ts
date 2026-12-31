import { describe, expect, test } from 'vitest';
import { Doc, newEntity, transformObj } from '../src/core/doc';
import { parseFGD } from '../src/core/fgd';
import { anglesToMat, rotation, translation, type Vec3 } from '../src/core/math';
import { type Entity, keyOf } from '../src/core/model';
import { beamDir, pointAt, shapesOf } from '../src/view/helpers';
import { readProjected } from '../src/view/lights';

const fgd = parseFGD(`
@PointClass sphere(_fifty_percent_distance) sphere(_zero_percent_distance) = Fades [ _zero_percent_distance(string) : "0 percent" : "0" ]
@PointClass base(Fades) = light [ ]
@PointClass base(Fades) lightcone() = light_spot [ _cone(integer) : "Outer angle" : "45" _inner_cone(integer) : "Inner angle" : "30" pitch(integer) : "Pitch" : "-90" ]
@PointClass sphere(radius) line(255 255 255, targetname, parentname) = thing [ radius(integer) : "Radius (units)" : "128" ]
@PointClass = phys_hinge [ hingeaxis(vecline) : "Hinge Axis" ]
@PointClass frustum(lightfov, nearz, farz) = env_projectedtexture [ lightfov(float) : "FOV" : "90.0" ]
`, () => null), cls = (n: string) => fgd.classes.get(n);
const ent = (k: Record<string, string>): Entity => newEntity(Object.entries(k)), none = () => [], shapes = (e: Entity, find: (n: string) => Entity[] = none) => shapesOf(e, cls(keyOf(e, 'classname')!), find, none, () => 200);
const near = (a: Vec3, b: Vec3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 2));

describe('helpers', () => {
  test('a spotlight has two cones and a point to aim with', () => {
    const e = ent({ classname: 'light_spot', origin: '0 0 100', _light: '255 255 255 200', angles: '-90 0 0', pitch: '-90', _cone: '50', _inner_cone: '20' }), s = shapes(e), cones = s.filter((x) => x.kind === 'cone');
    expect(cones.map((c) => [c.key, c.half, c.long])).toEqual([['_cone', 50, 200], ['_inner_cone', 20, 200]]); near(cones[0].dir, [0, 0, -1]); near((s.find((x) => x.kind === 'aim') as { to: Vec3 }).to, [0, 0, -100]);
    expect(s.some((x) => x.kind === 'sphere')).toBe(false);
  });
  test('aiming changes angles and pitch so the light really points there', () => {
    const e = ent({ classname: 'light_spot', origin: '10 0 100', _light: '255 255 255 200', angles: '-90 0 0', pitch: '-90', _cone: '45' });
    for (const to of [[110, 0, 100], [10, 50, 50], [-60, -70, 130], [10, 0, 0]] as Vec3[]) { const n = pointAt(e, to, false), d = [to[0] - 10, to[1], to[2] - 100], l = Math.hypot(...d); near(beamDir(n, none), d.map((x) => x / l) as Vec3); }
  });
  test('ranges use the starting value and skip what is not set', () => {
    expect(shapes(ent({ classname: 'light', origin: '0 0 0' }))).toEqual([]); const s = shapes(ent({ classname: 'thing', origin: '1 2 3' })); expect(s).toEqual([{ kind: 'sphere', at: [1, 2, 3], r: 128, key: 'radius', name: 'Radius' }]);
  });
  test('the ends of a hinge can be moved and go along with the entity', () => {
    const e = ent({ classname: 'phys_hinge', origin: '0 0 0', hingeaxis: '0 0 0, 0 0 64' }); expect(shapes(e).map((x) => x.kind === 'point' && x.at)).toEqual([[0, 0, 0], [0, 0, 64]]);
    const o = { lock: true, scaleLock: false } as never; expect(keyOf(transformObj(e, translation([8, 0, 0]), o) as Entity, 'hingeaxis')).toBe('8 0 0, 8 0 64'); expect(keyOf(transformObj(e, rotation(0, 90), o) as Entity, 'hingeaxis')).toBe('0 0 0, 0 -64 0');
  });
  test('a projected texture reads its picture, spread and range', () => {
    const e = ent({ classname: 'env_projectedtexture', origin: '0 0 0', angles: '0 90 0', lightfov: '60', farz: '500', nearz: '8', lightcolor: '255 128 0 255', texturename: 'effects/flashlight001.vtf', spawnflags: '1' }), l = readProjected(e)!;
    near(l.dir, [0, 1, 0]); expect(l.radius).toBe(500); expect(l.cast!.map).toBe('effects/flashlight001'); expect(l.cast!.tan).toBeCloseTo(Math.tan(Math.PI / 6)); near(l.cast!.up, [0, 0, 1]); expect(l.color[0]).toBeCloseTo(1); expect(readProjected(ent({ classname: 'env_projectedtexture', spawnflags: '0' }))).toBeNull();
    const c = shapes(e).find((x) => x.kind === 'cone')!; expect(c.kind === 'cone' && [c.half, c.square]).toEqual([30, true]); expect(anglesToMat([0, 90, 0])[4]).toBeCloseTo(1);
  });
});
void Doc;
