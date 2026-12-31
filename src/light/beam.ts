import { type Bsp, LUMP, withLumps } from '../core/bsp';
import { cross, dot, len, sub, type Vec3 } from '../core/math';
import type { Light } from './lights';

// Lamps that throw a picture: vrad++'s light_projected, or a light_spot with a `texturename`.

/** A picture for a lamp: red, green, blue and nothing, eight bits each on the usual curve, already times the texture's alpha. `mean` is its average in linear light. */
export interface Picture { w: number; h: number; data: Uint8Array; mean: Vec3 }
/** `right` and `up` point along the picture's sides. Their length turns a direction into places on the picture, where -1 and 1 are its edges. `edge` is the cosine the lamp's own cone had. */
export interface Beam { tex: string; right: Vec3; up: Vec3; edge: number }

const CURVE = 2.2;
/** Turns a texture's pixels into a picture. */
export function pictureOf(px: Uint8Array, w: number, h: number): Picture {
  const data = new Uint8Array(w * h * 4), mean: Vec3 = [0, 0, 0];
  for (let i = 0; i < w * h; i++) { const a = px[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) { const v = (px[i * 4 + c] / 255) ** CURVE * a; mean[c] += v / (w * h); data[i * 4 + c] = Math.round(v ** (1 / CURVE) * 255); } }
  return { w, h, data, mean };
}
/** A name from a map as it is on disk, without its folder and ending. */
export const pictureName = (s: string) => s.trim().toLowerCase().replace(/[\\/]+/g, '/').replace(/^\//, '').replace(/^materials\//, '').replace(/\.(vtf|vmt)$/, '');

/** The picture's sides for a lamp that points along `dir` with its top towards `up`. The longer side is as wide as the outer cone. */
export function sidesOf(dir: Vec3, up: Vec3, outer: number, w: number, h: number): { right: Vec3; up: Vec3 } {
  const t = Math.tan(Math.min(85, Math.max(0.1, outer)) * Math.PI / 180), k = Math.max(w, h), r = cross(dir, up), a = k / (w * t * (len(r) || 1)), b = k / (h * t);
  const v = cross(r, dir), l = len(v) || 1; return { right: [r[0] * a, r[1] * a, r[2] * a], up: [v[0] / l * b, v[1] / l * b, v[2] / l * b] };
}
/** Gives lamps their pictures. One whose picture is missing stays a plain spotlight. */
export function aimBeams(L: Light[], ask: (name: string) => Picture | null): string[] {
  const missing = new Set<string>();
  for (const l of L) {
    const b = l.beam; if (!b) continue;
    const p = ask(b.tex); if (!p) { missing.add(b.tex); delete l.beam; continue; }
    const s = sidesOf(l.dir, b.up, Math.acos(Math.min(1, l.stopdot2)) * 180 / Math.PI, p.w, p.h), e = 1 / dot(s.right, s.right) + 1 / dot(s.up, s.up);
    // The corners reach further out than the cone, and tests that skip a lamp go by the cone.
    l.beam = { ...b, right: s.right, up: s.up, edge: l.stopdot2 }; l.stopdot2 = 1 / Math.sqrt(1 + e);
  }
  return missing.size ? [`These textures for projected lights were not found, so the lights shine as plain spotlights: ${[...missing].join(', ')}`] : [];
}

/** Every size of a picture after another, four pixels to a record of four numbers. Each starts a new record. */
export function chain(p: Picture): Uint32Array {
  const list: Uint32Array[] = []; let { w, h } = p, a = Float32Array.from(p.data, (v, i) => i % 4 === 3 ? 0 : (v / 255) ** CURVE), size = 0;
  for (;;) {
    const o = new Uint32Array(Math.ceil(w * h / 4) * 4);
    for (let i = 0; i < w * h; i++) o[i] = [0, 1, 2].reduce((s, c) => s | Math.round(a[i * 4 + c] ** (1 / CURVE) * 255) << c * 8, 0);
    list.push(o); size += o.length; if (w === 1 && h === 1) break;
    const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), n = new Float32Array(W * H * 4), fx = w / W, fy = h / H;
    // Halves of odd sizes take their share of the pixel in the middle.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const x0 = x * fx, x1 = x0 + fx, y0 = y * fy, y1 = y0 + fy; for (let v = Math.floor(y0); v < Math.min(h, Math.ceil(y1 - 1e-9)); v++) for (let u = Math.floor(x0); u < Math.min(w, Math.ceil(x1 - 1e-9)); u++) { const k = (Math.min(u + 1, x1) - Math.max(u, x0)) * (Math.min(v + 1, y1) - Math.max(v, y0)) / (fx * fy); for (let c = 0; c < 3; c++) n[(y * W + x) * 4 + c] += a[(v * w + u) * 4 + c] * k; } }
    w = W; h = H; a = n;
  }
  const out = new Uint32Array(size); let at = 0; for (const o of list) { out.set(o, at); at += o.length; } return out;
}
/** Lamps with pictures as records for the card, four numbers each. `start` is where the first one goes. `at` says where each lamp's own two records are. */
export function packBeams(L: Light[], ask: (name: string) => Picture | null, start: number): { data: Uint32Array; at: Map<Light, number> } {
  const lamps = L.filter((l) => l.beam), at = new Map<Light, number>(), parts: Uint32Array[] = [], where = new Map<Picture, number>(); let room = lamps.length * 2;
  for (const l of lamps) { const p = ask(l.beam!.tex)!; if (!where.has(p)) { const c = chain(p); where.set(p, start + room); parts.push(c); room += c.length / 4; } }
  const data = new Uint32Array(room * 4), f = new Float32Array(data.buffer); let n = lamps.length * 8;
  for (const c of parts) { data.set(c, n); n += c.length; }
  lamps.forEach((l, i) => { const p = ask(l.beam!.tex)!; f.set(l.beam!.right, i * 8); data[i * 8 + 3] = where.get(p)!; f.set(l.beam!.up, i * 8 + 4); data[i * 8 + 7] = p.w | p.h << 16; at.set(l, start + i * 2); });
  return { data, at };
}
/** What a lamp's picture lets through towards a place, looked up without any smoothing between sizes. The shader's `beam` does the same and blurs it to the size of what is lit. */
export function through(l: Light, p: Picture, at: Vec3): Vec3 {
  const d = sub(at, l.origin), z = dot(d, l.dir); if (z <= 1e-3) return [0, 0, 0];
  const x = (0.5 + 0.5 * dot(d, l.beam!.right) / z) * p.w - 0.5, y = (0.5 - 0.5 * dot(d, l.beam!.up) / z) * p.h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), out: Vec3 = [0, 0, 0];
  for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const a = x0 + u, b = y0 + v, k = (u ? x - x0 : 1 - x + x0) * (v ? y - y0 : 1 - y + y0); if (a >= 0 && b >= 0 && a < p.w && b < p.h) for (let c = 0; c < 3; c++) out[c] += k * (p.data[(b * p.w + a) * 4 + c] / 255) ** CURVE; }
  return out;
}

/** Only Community Edition's engine knows these classes. Once their light is in the map they go on as light_spot, which can still be switched. */
export function renameLights(b: Bsp): Bsp {
  const e = b.lumps[LUMP.ENTITIES]; if (b.version === 25) return b;
  const was = letters(e.data), now = was.replace(/("classname"\s+")light_(?:projected|directional)"/gi, '$1light_spot"');
  return now === was ? b : withLumps(b, { [LUMP.ENTITIES]: { data: Uint8Array.from(now, (c) => c.charCodeAt(0)), version: e.version } });
}
/** Bytes as text, one letter each, a piece at a time because a call takes only so many arguments. */
function letters(d: Uint8Array): string { let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return s; }
