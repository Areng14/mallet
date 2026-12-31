import type { Doc } from './doc';
import { add, dot, mul, parseVec, sub, cross, type Vec3 } from './math';
import { dispPoints, dispTris } from './disp';
import { classOf, type Entity, isTool, keyOf, type Solid } from './model';
import { type Overlay, type P2, under, upright } from './overlay';
import { geoOf } from './solid';

export const isDecal = (e: { kind: string } | null | undefined): boolean => e?.kind === 'entity' && classOf(e as Entity).toLowerCase() === 'infodecal';
/** The surface a decal sticks to: the nearest one it sits against. */
function surfaceAt(at: Vec3, d: Doc): Vec3 | null {
  let best = 8, n: Vec3 | null = null;
  for (const o of d.objects.values()) {
    if (o.kind !== 'solid') continue;
    const s = d.shown(o.uid) as Solid | undefined; if (!s) continue; const g = geoOf(s), pad = s.sides.some((x) => x.disp) ? 512 : 8;
    if (at.some((x, i) => x < g.box.min[i] - pad || x > g.box.max[i] + pad)) continue;
    g.faces.forEach((f, i) => {
      if (f.length < 3 || isTool(s.sides[i].material)) return;
      const p = g.planes[i], d2 = s.sides[i].disp;
      if (d2 && f.length === 4) {
        // Raised ground lies away from its flat face, so each of its triangles counts.
        const pts = dispPoints(d2, f, p.n), tr = dispTris(d2.power);
        for (let k = 0; k < tr.length; k += 3) { const t = [pts[tr[k]], pts[tr[k + 1]], pts[tr[k + 2]]], c = cross(sub(t[1], t[0]), sub(t[2], t[0])), l = Math.hypot(...c); if (l < 1e-6) continue; const m = mul(c, 1 / l), off = Math.abs(dot(m, sub(at, t[0]))); if (off < best && t.every((a, j) => { const e = sub(t[(j + 1) % 3], a); return dot(cross(m, e), sub(at, a)) / (Math.hypot(...e) || 1) > -1; })) { best = off; n = p.n; } }
        return;
      }
      const away = Math.abs(dot(p.n, at) - p.d); if (away >= best) return;
      // Inside every edge of the face, give or take a unit.
      if (f.every((a, k) => { const b = f[(k + 1) % f.length], m = cross(p.n, sub(b, a)), l = Math.hypot(...m) || 1; return dot(m, sub(at, a)) / l > -1; }) || f.every((a, k) => { const b = f[(k + 1) % f.length], m = cross(p.n, sub(b, a)), l = Math.hypot(...m) || 1; return dot(m, sub(at, a)) / l < 1; })) { best = away; n = p.n; }
    });
  }
  return n;
}
/** A decal as the picture the game will paint, turned the way the game turns it. */
export function decalPicture(at: Vec3, material: string, size: P2, d: Doc, normal?: Vec3): Overlay | null {
  const n = normal ?? surfaceAt(at, d); if (!n) return null;
  const [w, h] = [size[0] / 2, size[1] / 2], r: Overlay = { o: at, n, ...upright(n, [0, n[2] < 0 ? -1 : 1, 0]), pts: [[-w, -h], [-w, h], [w, h], [w, -h]], tu: [0, 1], tv: [1, 0], material, sides: [], order: 0 };
  // Bring it onto the surface when the marker floats a little off it.
  const faces = under({ ...r, o: at }, d, undefined, true); if (faces.length) return { ...r, sides: faces };
  for (const k of [-1, 1, -2, 2, -4, 4]) { const o = add(at, mul(n, k)), s = under({ ...r, o }, d, undefined, true); if (s.length) return { ...r, o, sides: s }; }
  return null;
}
export const readDecal = (e: Entity) => ({ at: parseVec(keyOf(e, 'origin') ?? '0 0 0'), material: keyOf(e, 'texture') ?? '' });
