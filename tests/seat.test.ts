import { expect, test } from 'vitest';
import { buildMade } from '../src/core/reshape';
import { Doc } from '../src/core/doc';
import { applyPoint, applyVec, type Vec3 } from '../src/core/math';
import { cutSeat, seatAt, seatOf } from '../src/core/seat';
import { raySolid } from '../src/core/solid';
import { STOCK } from '../src/core/stock';

const snap = (v: number) => Math.round(v / 16) * 16, seat = (n: string) => seatOf(STOCK.find((s) => s.name.endsWith('/' + n))!.name)!;
const room = () => { const d = new Doc(); d.edit('room', (t) => { for (const s of buildMade({ kind: 'room', box: { min: [-400, -336, 0], max: [400, 336, 416] }, o: { sides: 8, wall: 16, arc: 180, steps: 8, facing: 0 }, ax: 2, dir: 1 }, 'tile/a')) t.add(s); }); return d; };
/** How far a ray goes before it meets a brush. */
const far = (d: Doc, o: Vec3, dir: Vec3) => Math.min(Infinity, ...[...d.objects.values()].flatMap((s) => (s.kind === 'solid' ? [raySolid(o, dir, s)?.t ?? Infinity] : [])));

test('a door looks into the room from any wall, stands on the floor and gets its hole', () => {
  for (const n of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]] as Vec3[]) {
    const d = room(), at: Vec3 = [n[0] * -384, n[1] * -320, 150], s = seat('Exit door, white'), m = seatAt(s, at, n, 0, snap, 16)!;
    expect(applyVec(m, [0, -1, 0]).map((v) => v + 0)).toEqual(n); expect(applyPoint(m, [0, 0, 0]).map((v) => v + 0)).toEqual([at[0] + 0, at[1] + 0, 16]);
    d.edit('cut', (t) => { cutSeat(t, s, m, () => true); });
    expect(far(d, [0, 0, 80], n.map((v) => -v) as Vec3)).toBe(Infinity); expect(far(d, [n[1] * 200, n[0] * 200, 80], n.map((v) => -v) as Vec3)).toBeLessThan(400);
    // Its rim stays behind the wall, and the sides of the hole are never seen.
    const side: Vec3 = [Math.abs(n[1]) * 104, Math.abs(n[0]) * 104, 80]; expect(far(d, side, n.map((v) => -v) as Vec3)).toBeLessThan(400);
    expect([...d.objects.values()].some((o) => o.kind === 'solid' && o.sides.some((x) => x.material === 'TOOLS/TOOLSNODRAW'))).toBe(true);
    d.undo(); expect(far(d, [0, 0, 80], n.map((v) => -v) as Vec3)).toBeLessThan(400);
  }
});
test('lights fit walls, floors and ceilings, and droppers only ceilings', () => {
  const l = seat('Light panel, cool');
  for (const n of [[0, 0, 1], [0, 0, -1], [0, 1, 0]] as Vec3[]) expect(applyVec(seatAt(l, [3, 5, 7], n, 90, snap, null)!, [1, 0, 0]).map((v) => Math.round(v) + 0)).toEqual(n);
  const c = seat('Cube dropper'); expect(seatAt(c, [0, 0, 16], [0, 0, 1], 0, snap, null)).toBeNull();
  const d = room(), m = seatAt(c, [3, 5, 400], [0, 0, -1], 0, snap, null)!; expect(applyPoint(m, [0, 0, -440])).toEqual([0, 0, 400]);
  d.edit('cut', (t) => { cutSeat(t, c, m, () => true); }); expect(far(d, [0, 0, 100], [0, 0, 1])).toBe(Infinity);
});
