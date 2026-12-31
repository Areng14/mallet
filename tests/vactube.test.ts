import { expect, test } from 'vitest';
import { newEntity } from '../src/core/doc';
import { add, anglesToMat, applyPoint, applyVec, compose, dist, dot, len, type Mat, matToAngles, mul, parseVec, rotation, sub, translation, type Vec3, vecStr } from '../src/core/math';
import { type Entity } from '../src/core/model';
import { type NewNode, vactubePath } from '../src/core/vactube';

let uid = 1; const put = (cls: string, m: Mat, model = ''): Entity => ({ ...newEntity([['classname', cls], ['origin', vecStr([m[3], m[7], m[11]])], ['angles', vecStr(matToAngles(m))], ['model', model]]), uid: uid++ });
const tube = (n: string, m: Mat) => put('prop_static', m, `models/props_bts/vactube_${n}.mdl`), at = (p: Vec3, ...r: [number, number][]) => r.reduce((m, [a, d]) => compose(m, rotation(a, d)), translation(p));
const of = (l: NewNode[], c: string) => l.filter((n) => n.cls === 'comp_vactube_' + c), key = (n: NewNode, k: string) => n.keys.find((x) => x[0] === k)?.[1] ?? '';

/** What HammerAddons itself does with the nodes: where each lets objects in and out, and which one comes next. */
interface Node { n: NewNode; in?: [Vec3, Vec3]; out: [Vec3, Vec3][] }
function link(l: NewNode[]) {
  const nodes = l.filter((n) => n.cls !== 'comp_vactube_object').map((n): Node => {
    const m = compose(translation(parseVec(key(n, 'origin'))), anglesToMat(parseVec(key(n, 'angles')))), p = (a: Vec3, b: Vec3): [Vec3, Vec3] => [applyPoint(m, a), applyVec(m, b)], model = /([^/]+)\.mdl$/.exec(key(n, 'model'))?.[1] ?? '';
    if (n.cls === 'comp_vactube_start') return { n, out: [p([0, 0, 0], [1, 0, 0])] }; if (n.cls === 'comp_vactube_end') return { n, in: p([0, 0, 0], [-1, 0, 0]), out: [] };
    let a: [Vec3, Vec3], b: [Vec3, Vec3]; const S = Math.SQRT1_2;
    if (model.startsWith('splitter')) { const s = p([64, 64, 0], [1, 0, 0]), f = p([0, 128, 0], [0, 1, 0]), o = p([-64, 64, 0], [-1, 0, 0]); return { n, in: p([0, 0, 0], [0, 1, 0]), out: model.endsWith('triple') ? [s, f, o] : model.endsWith('sides') ? [o, s] : [f, s] }; }
    if (model.startsWith('diag')) { const y = model.endsWith('mirror') ? -1 : 1; a = p([0, 128 * y, 0], [0, -y, 0]); b = p([64, -64 * y, 0], [S, -S * y, 0]); } else { const r = 64 * +model.slice(6); a = p([0, 0, 0], [0, 1, 0]); b = p([0, r, -r], [0, 0, -1]); }
    return key(n, 'skin') === '1' ? { n, in: [b[0], mul(b[1], -1)], out: [[a[0], mul(a[1], -1)]] } : { n, in: a, out: [b] };
  });
  const next = (o: Node, [p, d]: [Vec3, Vec3]) => { let best: Node | null = null, far = Infinity; for (const t of nodes) { if (t === o || !t.in || dot(d, t.in[1]) < Math.cos(Math.PI / 6)) continue; const off = sub(p, t.in[0]), k = -dot(off, d); if (k < -8 || k > far) continue; if (len(add(off, mul(t.in[1], k))) <= 64) { best = t; far = k; } } return best; };
  const seen = new Set<Node>(), walk = (o: Node) => { expect(seen.has(o)).toBe(false); seen.add(o); for (const x of o.out) { const t = next(o, x); expect(t).not.toBeNull(); walk(t!); } }; walk(nodes[0]); expect(seen.size).toBe(nodes.length); return seen.size;
}

// A straight tube, a wide curve down, one more tube, a bend of 45 degrees and a slanted tube, all turned some odd way.
const turned = (m: Mat) => { const w = (...r: Mat[]) => r.reduce(compose, m); return [tube('256_straight', w(at([0, -256, 0]))), tube('90deg_03', w(at([0, 0, 0]))), tube('128_straight', w(at([0, 192, -192], [0, -90]))), tube('128_straight_glass', w(at([0, 192, -192], [0, -90])))]; };
test('a bent line gets a start, its curve and an end, from either side and whichever way it is turned', () => {
  for (const m of [at([0, 0, 0]), at([500, -40, 96], [2, 30]), at([7, 8, 9], [2, 200], [1, 40], [0, 70])]) {
    const l = turned(m), a = vactubePath(l, l[0].uid) as NewNode[], b = vactubePath(l, l[2].uid) as NewNode[];
    for (const p of [a, b]) { expect([of(p, 'start').length, of(p, 'junction').length, of(p, 'end').length, of(p, 'object').length]).toEqual([1, 1, 1, 3]); expect(link(p)).toBe(3); }
    const top = applyPoint(m, [0, -256, 0]), low = applyPoint(m, [0, 192, -320]);
    expect(dist(parseVec(key(a[0], 'origin')), top)).toBeLessThan(0.01); expect(dist(parseVec(key(of(a, 'end')[0], 'origin')), low)).toBeLessThan(0.01); expect(dist(parseVec(key(b[0], 'origin')), low)).toBeLessThan(0.01);
    expect(key(of(a, 'junction')[0], 'skin')).toBe('0'); expect(key(of(b, 'junction')[0], 'skin')).toBe('1');
  }
});
test('junctions split the path from every side', () => {
  const tee = [tube('tjunction', at([0, 0, 0])), tube('128_straight', at([0, -128, 0])), tube('128_straight', at([0, 128, 0])), tube('128_straight', at([-192, 64, 0], [2, 90]))];
  for (const e of tee.slice(1)) { const p = vactubePath(tee, e.uid) as NewNode[]; expect(of(p, 'end').length).toBe(2); expect(link(p)).toBe(4); }
  const cross = [tube('crossroads', at([0, 0, 0])), tube('128_straight', at([0, -128, 0])), tube('128_straight', at([0, 128, 0])), tube('128_straight', at([-192, 64, 0], [2, 90])), tube('128_straight', at([192, 64, 0], [2, -90]))];
  for (const e of cross.slice(1)) { const p = vactubePath(cross, e.uid) as NewNode[]; expect(of(p, 'end').length).toBe(3); expect(link(p)).toBe(5); }
});
test('bends of 45 degrees work both ways', () => {
  for (const [n, y] of [['curve_45deg', 1], ['curve_45deg_mirror', -1]] as const) { const l = [tube(n, at([0, 0, 0])), tube('128_straight', at([0, y > 0 ? 128 : -256, 0])), tube('128_straight_45deg', at([128, -128 * y, 0], ...(y < 0 ? [[2, 90] as [number, number]] : [])))]; for (const e of l.slice(1)) expect(link(vactubePath(l, e.uid) as NewNode[])).toBe(3); }
});
test('only for a line of its own that nothing runs through', () => {
  const l = turned(at([0, 0, 0])), lone = tube('128_straight', at([2000, 0, 0]));
  expect(vactubePath([...l, lone], lone.uid)).toBeNull(); expect(vactubePath([...l, put('comp_vactube_start', at([0, -256, 0]))], l[0].uid)).toBeNull(); expect(vactubePath([...l, put('path_track', at([0, -100, 0]))], l[1].uid)).toBeNull();
  expect(vactubePath([...l, put('comp_vactube_start', at([3000, 0, 0]))], l[0].uid)).toBeInstanceOf(Array); expect(vactubePath([put('info_target', at([0, 0, 0]))], 1)).toBeNull();
  const mine = { ...put('comp_vactube_object', at([0, 0, 900])) }; mine.keys = [...mine.keys, ['group', 'props']]; const p = vactubePath([...l, mine], l[0].uid) as NewNode[]; expect(of(p, 'object').length).toBe(0); expect(key(p[0], 'group')).toBe('props');
  const ring = [tube('90deg_01', at([0, 0, 0])), tube('90deg_01', at([0, 64, -64], [0, -90])), tube('90deg_01', at([0, 0, -128], [0, 180])), tube('90deg_01', at([0, -64, -64], [0, 90]))];
  expect(typeof vactubePath(ring, ring[0].uid)).toBe('string');
});
