import type { KV } from './kv';

/** A step the game takes every frame to change a material's values: its name, and what it was told. */
export interface Step { name: string; with: Record<string, string> }
/** The steps of a material that moves, and the values that they start from. */
export interface Program { steps: Step[]; start: Record<string, string> }
/** The values that steps can change and that are drawn here. */
export const SHOWN = ['$alpha', '$color', '$color2', '$selfillumtint', '$selfillummaskscale', '$basetexturetransform'] as const;
export type Shown = Partial<Record<typeof SHOWN[number], number[]>>;

const MATHS = new Set(['sine', 'add', 'subtract', 'multiply', 'divide', 'equals', 'abs', 'clamp', 'linearramp', 'currenttime', 'uniformnoise', 'gaussiannoise', 'lessorequal', 'exponential', 'wrapminmax', 'entityrandom', 'texturetransform', 'texturescroll']);
const bare = (v: string) => v.trim().toLowerCase().replace(/\[\d\]$/, '');
const goes = (s: Step) => bare(s.name === 'texturescroll' ? s.with.texturescrollvar ?? '' : s.with.resultvar ?? '');
/** What a step reads: every other value that names one. */
const reads = (s: Step) => Object.entries(s.with).filter(([k, v]) => v.trim().startsWith('$') && k !== 'resultvar' && k !== 'texturescrollvar').map(([, v]) => bare(v));

/** The part of a material's proxies that changes something we draw. What only the game knows, such as how near a player is, is left out along with all that depends on it. */
export function programOf(px: KV[], vals: ReadonlyMap<string, string>): Program | undefined {
  const all = px.filter((q) => q.kids).map((q): Step => ({ name: q.key.toLowerCase(), with: Object.fromEntries(q.kids!.filter((k) => k.value !== undefined).map((k) => [k.key.toLowerCase(), k.value!])) })), lost = new Set<string>();
  for (const s of all) if (!MATHS.has(s.name)) for (const v of Object.values(s.with)) if (v.trim().startsWith('$')) lost.add(bare(v));
  for (let more = true; more;) { more = false; for (const s of all) if (MATHS.has(s.name) && !lost.has(goes(s)) && reads(s).some((v) => lost.has(v))) { lost.add(goes(s)); more = true; } }
  // Going backwards from what is drawn leaves only the steps that matter.
  const want = new Set<string>(SHOWN.filter((v) => !lost.has(v))), steps: Step[] = []; let moves = false;
  for (const s of [...all].reverse()) if (MATHS.has(s.name) && want.has(goes(s))) { steps.unshift(s); for (const v of reads(s)) want.add(v); if (!/^(add|subtract|multiply|divide|equals|abs|clamp|lessorequal|entityrandom|texturetransform)$/.test(s.name)) moves = true; }
  if (!moves) return undefined;
  const start: Record<string, string> = {}; for (const v of want) { const at = vals.get(v); if (at !== undefined) start[v] = at; }
  return { steps, start };
}
const list = (s: string | undefined): number[] => { const n = (s?.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number); return s?.includes('{') ? n.map((x) => x / 255) : n; };
/** The rows of a 2x3 matrix that turns and moves a texture. */
function matrix(mid: number[], size: number[], turn: number, by: number[]): number[] {
  const r = turn * Math.PI / 180, c = Math.cos(r), n = Math.sin(r), [cx, cy] = [mid[0] ?? 0.5, mid[1] ?? mid[0] ?? 0.5], [sx, sy] = [size[0] ?? 1, size[1] ?? size[0] ?? 1], m = [c * sx, -n * sy, 0, n * sx, c * sy, 0];
  m[2] = cx + (by[0] ?? 0) - (m[0] * cx + m[1] * cy); m[5] = cy + (by[1] ?? 0) - (m[3] * cx + m[4] * cy); return m;
}
/** Gives the values at a moment. Values that build on themselves carry on from the call before. */
export function runner(p: Program, chance: () => number = Math.random): (seconds: number) => Shown {
  const mem = new Map<string, number[]>(), own = chance(), shown = SHOWN.filter((v) => p.steps.some((s) => goes(s) === v));
  const from = () => { mem.clear(); for (const [k, v] of Object.entries(p.start)) if (!/transform$/.test(k)) mem.set(k, list(v)); };
  const get = (v: string | undefined, d: number): number[] => {
    if (v === undefined || !v.trim()) return [d]; const q = v.trim().toLowerCase(); if (!q.startsWith('$')) { const n = list(q); return n.length ? n : [d]; }
    const at = /\[(\d)\]$/.exec(q), l = mem.get(bare(q)) ?? (/^\$(alpha|color2?|selfillumtint|selfillummaskscale)$/.test(bare(q)) ? [1] : [0]); return at ? [l[+at[1]] ?? (l.length === 1 ? l[0] : 0)] : l;
  };
  const put = (v: string | undefined, x: number[]) => {
    const q = (v ?? '').trim().toLowerCase(), at = /\[(\d)\]$/.exec(q), k = bare(q); if (!at) { mem.set(k, x); return; }
    const l = [...mem.get(k) ?? [0, 0, 0]]; while (l.length <= +at[1]) l.push(0); l[+at[1]] = x[0]; mem.set(k, l);
  };
  const both = (a: number[], b: number[], f: (x: number, y: number) => number) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => f(a[i] ?? a[0], b[i] ?? b[0]));
  return (t) => {
    from();
    for (const s of p.steps) {
      const w = s.with, num = (k: string, d: number) => get(w[k], d)[0], a = () => get(w.srcvar1, 0), b = () => get(w.srcvar2, 0), out = (x: number[]) => put(w.resultvar, x);
      switch (s.name) {
        case 'sine': { const lo = num('sinemin', -1), hi = num('sinemax', 1); out([lo + (hi - lo) * (Math.sin(2 * Math.PI * (t - num('timeoffset', 0)) / (num('sineperiod', 1) || 1)) * 0.5 + 0.5)]); break; }
        case 'add': out(both(a(), b(), (x, y) => x + y)); break;
        case 'subtract': out(both(a(), b(), (x, y) => x - y)); break;
        case 'multiply': out(both(a(), b(), (x, y) => x * y)); break;
        case 'divide': out(both(a(), b(), (x, y) => (y ? x / y : x))); break;
        case 'equals': out(a()); break;
        case 'abs': out(a().map(Math.abs)); break;
        case 'clamp': { const lo = num('min', 0), hi = num('max', 1); out(a().map((x) => Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), x)))); break; }
        case 'linearramp': out([num('initialvalue', 0) + num('rate', 1) * t]); break;
        case 'currenttime': out([t]); break;
        case 'uniformnoise': { const lo = num('minval', 0), hi = num('maxval', 1); out([lo + (hi - lo) * chance()]); break; }
        case 'gaussiannoise': { const g = Math.sqrt(-2 * Math.log(Math.max(1e-9, chance()))) * Math.cos(2 * Math.PI * chance()); out([Math.max(num('minval', -Infinity), Math.min(num('maxval', Infinity), num('mean', 0) + g * num('halfwidth', 0)))]); break; }
        case 'lessorequal': out(get(a()[0] <= b()[0] ? w.lessequalvar : w.greatervar, 0)); break;
        case 'exponential': out([Math.max(num('minval', -Infinity), Math.min(num('maxval', Infinity), num('scale', 1) * Math.exp(a()[0] + num('offset', 0))))]); break;
        case 'wrapminmax': { const lo = num('minval', 0), hi = num('maxval', 1), z = hi - lo, x = a()[0]; out([z > 0 ? lo + ((x - lo) % z + z) % z : lo]); break; }
        case 'entityrandom': out([own * num('scale', 1)]); break;
        case 'texturetransform': out(matrix(get(w.centervar, 0.5), get(w.scalevar, 1), num('rotatevar', 0), get(w.translatevar, 0))); break;
        case 'texturescroll': { const r = num('texturescrollrate', 0) * t, g = num('texturescrollangle', 0) * Math.PI / 180, z = num('texturescale', 1) || 1; put(w.texturescrollvar, [z, 0, (r * Math.cos(g)) % 1, 0, z, (r * Math.sin(g)) % 1]); break; }
      }
    }
    const r: Shown = {}; for (const v of shown) { const x = mem.get(v); if (x?.every(Number.isFinite)) r[v] = x; } return r;
  };
}
