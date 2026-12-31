import { type Bsp, entities, staticProps } from '../core/bsp';
import { get } from '../core/kv';
import { add, dot, len, mul, sub, type Vec3 } from '../core/math';
import { LAMP } from './halo';
import { EMIT, type Light } from './lights';
import type { Places } from './rest';
import type { LightScene } from './scene';

// Mallet's look lets a room be lit by the lamps one can see. Most maps are lit by lights that hang unseen in the middle of a room, with a glowing panel on the wall that gives next to nothing, and that makes everything look flat.

/** How much more a glowing panel gives, how much of its light lands on the wall around it, what is left of an unseen light near such a panel, and how much more colour all lamps have. */
export const SHINE = 2.4, SPILL = 300, FILL = 0.55, HUE = 1.6;
/** How far off the panel the light that lands around it starts, how near an unseen light must be to give way, the most panels that get one, and the glow past which it gets no stronger. */
const OFF = 24, REACH = 640, MOST = 96, STRONG = 130;
const luma = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** The same brightness with more colour. Pale lights stay as they are: the white lamps of most test chambers lean to blue-green, and more of that shows on every white wall. Warm ones may be paler, since they look like bulbs. Lamps that are strong in colour already get less more, or orange turns to paint. */
export function richerColor(c: Vec3): Vec3 {
  const m = luma(c); if (m <= 0) return c;
  const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); }, top = Math.max(...c), s = (top - Math.min(...c)) / top;
  const k = 1 + (HUE - 1) * ease((s - (c[0] >= c[2] ? 0.15 : 0.5)) / 0.3) * (1 - 0.6 * ease((s - 0.6) / 0.4)); if (k === 1) return c;
  const v = c.map((x) => Math.max(0, m + (x - m) * k)) as Vec3;
  return mul(v, m / luma(v));
}
/** Changes the lights of a scene in place. Lights with a name or a pattern keep their strength, since the map does something with them. */
export function stage(b: Bsp, s: LightScene, at: Pick<Places, 'leaf' | 'leafs' | 'cluster' | 'open'>): number {
  const E = entities(b), hung = staticProps(b).filter((p) => LAMP.test(p.model.split(/[\\/]/).pop() ?? '')).map((p) => p.origin), near = (a: Vec3, l: Vec3[], r: number) => l.some((p) => len(sub(p, a)) < r);
  const free = (l: Light) => l.type === EMIT.point && !l.style && l.direct && !get(E[l.entity] ?? [], 'targetname');
  const panels = s.glow.filter((g) => Math.max(...g.emit) > 0).sort((x, y) => y.area - x.area), mids = panels.map((g) => g.mid), front = panels.map((g) => add(g.mid, mul(s.frames[g.face]!.normal, OFF)));
  // A panel in the next room does not take over from a light in this one.
  const wheres = front.map((p) => at.cluster(p)), same = (l: Light, i: number) => len(sub(l.origin, mids[i])) < REACH && at.open(at.cluster(l.origin), new Set([wheres[i]]));
  // What is taken from unseen lights goes to the panels around them, with its colour, so a room stays as bright as it was made. A map lit by its panels alone keeps them as they are.
  const power = panels.map((g) => luma(g.emit) * g.area), got = panels.map(() => 0), tint = panels.map((): Vec3 => [0, 0, 0]);
  for (const l of s.lights) {
    const m = luma(l.color), full = l.color; l.color = richerColor(l.color);
    if (m <= 0 || !free(l) || near(l.origin, hung, 48)) continue;
    const to = panels.map((_, i) => i).filter((i) => same(l, i)); if (!to.length) continue;
    l.color = mul(l.color, FILL);
    // A light shines all around, a panel to one side and less at a slant. Strength is counted 100 units away.
    const lost = 4 * (1 - FILL) * m * 1e4 / Math.max(1e-6, l.constant + 100 * l.linear + 1e4 * l.quadratic), shares = to.map((i) => power[i] * (1 - len(sub(l.origin, mids[i])) / REACH)), all = shares.reduce((a, v) => a + v, 0) || 1;
    to.forEach((i, k) => { const v = lost * shares[k] / all; got[i] += v; for (let a = 0; a < 3; a++) tint[i][a] += full[a] / m * v; });
  }
  panels.forEach((g, i) => {
    const own = g.emit.map((v) => v / luma(g.emit)) as Vec3, more = Math.min(SHINE - 1, got[i] / Math.max(1e-6, power[i])), part = 0.7 * more / (SHINE - 1), c = got[i] ? own.map((v, a) => v * (1 - part) + part * tint[i][a] / got[i]) as Vec3 : own;
    g.emit = mul(richerColor(c), luma(g.emit) * (1 + more));
  });
  const spill: Light[] = [];
  for (const g of panels) {
    if (spill.length >= MOST) break;
    // Whole glowing walls and specks have no wall around them worth lighting.
    const f = s.frames[g.face]!, wide = Math.max(...[0, 1, 2].map((a) => Math.max(...f.poly.map((p) => p[a])) - Math.min(...f.poly.map((p) => p[a])))); if (g.area < 200 || wide > 512 || g.area > 128 * 256) continue;
    const origin = front[panels.indexOf(g)], leaf = at.leafs[at.leaf(...origin)]; if (!leaf || leaf.contents & 1) continue;
    const share = mids.reduce((n, p) => n + Math.max(0, 1 - len(sub(p, g.mid)) / 128), 0);
    // Light on white tiles, or on a wall right beside it, would burn out long before it shows on dark ones.
    let most = 1.6; for (const x of s.faces) { const o = s.frames[x.face]!, d = dot(o.normal, origin) - o.dist; if (d < 0.5 || d > 128) continue; const foot = sub(origin, mul(o.normal, d)); if (![0, 1, 2].every((a) => foot[a] > Math.min(...o.poly.map((p) => p[a])) - 48 && foot[a] < Math.max(...o.poly.map((p) => p[a])) + 48)) continue; most = Math.min(most, 0.04 / Math.max(0.01, luma(x.reflectivity)) ** 2 * d / OFF); }
    spill.push({ type: EMIT.point, origin, color: mul(g.emit, SPILL / 2.4 * Math.min(1, STRONG / luma(g.emit)) * most * Math.min(1, Math.sqrt(g.area / 1000)) / Math.max(1, share)), dir: [0, 0, 0], style: 0, stopdot: 0, stopdot2: 0, exponent: 0, constant: 0, linear: 1, quadratic: 0, radius: 0, fadeStart: 64, fadeEnd: 352, cap: 1e22, spread: 0, entity: -1, size: 8, direct: true, indirect: true, keep: false });
  }
  s.lights.push(...spill);
  return spill.length;
}
