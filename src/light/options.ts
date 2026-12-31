// Options typed for the lighting step. Names follow Valve's vrad and vrad++, so what people already know works here.

/** Darkens creases and corners on top of the light itself. `scale` is how much light a place loses when everything around it is close, `radius` how far it looks, in units. */
export interface Shade { radius: number; scale: number; /** Rays from each place on a face and from each vertex of a prop. */ faceRays?: number; propRays?: number; /** Writes only the shading, as a grey map, to look at. */ show?: boolean }
export interface Extras {
  shade?: Shade;
  /** Times the colour of every surface that gives light back. */ reflect?: number;
  /** Light and shadow through textures, which Ultra always has. */ veils?: boolean;
  /** Leaves out the light that comes straight from lights. */ bouncedOnly?: boolean;
  /** Lights that would add less than this to a face are not looked at, out of 255. The second is for lights that can be switched, each of which costs a lightmap of its own. */ cull?: number; cullStyled?: number;
  bounces?: number; /** Without measuring shadow edges again on a finer grid. */ rough?: boolean;
  /** At least this many times vrad's 162 rays for the sky and for bounced light. */ sky?: number;
  /** Times the rays for bounced light on vertices of props. */ prop?: number;
  /** How wide the sun is, in degrees, for every sun in the map. */ sun?: number;
  /** More .rad files, by name. */ rad?: string[];
}
type Kind = 'flag' | 'number' | 'text';
/** Every option with a meaning here. `vrad` says that Valve's knows it too, so it can be handed on when Valve's has to do the map. */
const KNOWN: Record<string, { kind: Kind; vrad?: boolean; min?: number; max?: number; set(x: Extras, v: number, s: string): void }> = {
  ao: { kind: 'flag', set: (x) => { shadeOf(x); } },
  aoradius: { kind: 'number', min: 1, max: 1024, set: (x, v) => { shadeOf(x).radius = v; } },
  aoscale: { kind: 'number', min: 0, max: 1, set: (x, v) => { shadeOf(x).scale = v; } },
  aofacesamples: { kind: 'number', min: 16, max: 4096, set: (x, v) => { shadeOf(x).faceRays = v; } },
  aopropsamples: { kind: 'number', min: 16, max: 4096, set: (x, v) => { shadeOf(x).propRays = v; } },
  aodebug: { kind: 'flag', set: (x) => { shadeOf(x).show = true; } },
  globalreflectivityscale: { kind: 'number', min: 0, max: 10, set: (x, v) => { x.reflect = v; } },
  textureshadows: { kind: 'flag', vrad: true, set: (x) => { x.veils = true; } },
  indirectonly: { kind: 'flag', set: (x) => { x.bouncedOnly = true; } },
  minlightcullintensity: { kind: 'number', min: 0, max: 255, set: (x, v) => { x.cull = v; } },
  minstyledlightcullintensity: { kind: 'number', min: 0, max: 255, set: (x, v) => { x.cullStyled = v; } },
  bounce: { kind: 'number', vrad: true, min: 0, max: 1000, set: (x, v) => { x.bounces = Math.floor(v); } },
  noextra: { kind: 'flag', vrad: true, set: (x) => { x.rough = true; } },
  extrasky: { kind: 'number', vrad: true, min: 1, max: 64, set: (x, v) => { x.sky = v; } },
  staticpropsamplescale: { kind: 'number', min: 1, max: 32, set: (x, v) => { x.prop = v; } },
  softsun: { kind: 'number', vrad: true, min: 0, max: 90, set: (x, v) => { x.sun = v; } },
  lights: { kind: 'text', vrad: true, set: (x, _v, s) => { (x.rad ??= []).push(s); } },
};
/** Other spellings of the same thing. */
const ALSO: Record<string, string> = { ambientocclusion: 'ao', reflectivityscale: 'globalreflectivityscale', worldtextureshadows: 'textureshadows', translucentshadows: 'textureshadows', forcetextureshadows: 'textureshadows' };
/** What Mallet's window or the tool itself already settles. The number says how many words follow. */
const SETTLED: Record<string, number> = { fast: 0, final: 0, both: 0, ldr: 0, hdr: 0, staticproplighting: 0, staticproppolys: 0, threads: 1, low: 0, v: 0, verbose: 0, novconfig: 0, stoponexit: 0, fullminidumps: 0, game: 1, vproject: 1 };
const PLUS = new Set(['cpu', 'gpusoftwarert', 'nolightcull']);

/** What the lighting step is told besides what was typed. Fast looks like vrad, but light goes through grates and glass as in Mallet's look, which costs next to nothing. */
export const argsFor = (light: string, typed: string[]): string[] => (light === 'fast' ? [...typed, '-textureshadows'] : typed);

/** AO as vrad++ has it when nothing else is said. */
export const SHADE: Shade = { radius: 32, scale: 0.5 };
/** What the shading alone is shown on, out of 255. */
export const GREY = 128;
/** Any option about it turns it on. */
const shadeOf = (x: Extras): Shade => x.shade ??= { ...SHADE };

/** Splits what was typed: what applies here, what Valve's vrad can be given in its place, and what to tell the user. */
export function readArgs(args: string[]): { set: Extras; valve: string[]; notes: string[] } {
  const set: Extras = {}, valve: string[] = [], notes: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const raw = args[i], word = (n: number) => args[n] !== undefined && args[n].trim() !== '' && !/^[-+][a-z]/i.test(args[n]), given = /^[-+](?=[a-z])/i.test(raw) ? raw.slice(1).toLowerCase() : '', name = ALSO[given] ?? given, k = Object.hasOwn(KNOWN, name) ? KNOWN[name] : null;
    if (!k) {
      if (given && Object.hasOwn(SETTLED, given)) { const n = SETTLED[given] && word(i + 1) ? 1 : 0; if (/^(fast|final|both|ldr|hdr)$/.test(given)) notes.push(`${raw} was ignored: the lighting settings in Mallet decide this.`); valve.push(...args.slice(i, i + 1 + n)); i += n; continue; }
      if (PLUS.has(given)) continue;
      // Options of Valve's own that mean nothing here still go to it, along with their values.
      const from = i; while (given && i + 1 < args.length && !/^[-+][a-z]/i.test(args[i + 1])) i++;
      if (raw.trim()) notes.push(`${raw} is not an option of Mallet's lighting step and was ignored.`);
      // A loose word would make Valve's print its help and stop.
      if (given) valve.push(...args.slice(from, i + 1)); continue;
    }
    if (k.kind === 'flag') { k.set(set, 1, ''); if (k.vrad && given === name) valve.push(raw); continue; }
    const next = args[i + 1], v = Number(next);
    if (k.kind === 'number' ? !next?.trim() || !Number.isFinite(v) : !word(i + 1)) { notes.push(`${raw} needs ${k.kind === 'number' ? 'a number' : 'a file name'} after it and was ignored.`); if (next !== undefined && !/^[-+][a-z]/i.test(next)) i++; continue; }
    i++;
    const c = k.kind === 'number' ? Math.min(k.max!, Math.max(k.min!, v)) : 0;
    if (k.kind === 'number' && c !== v) notes.push(`${raw} goes from ${k.min} to ${k.max}, so ${c} was used.`);
    k.set(set, c, next); if (k.vrad && given === name) valve.push(raw, k.kind === 'number' ? String(c) : next);
  }
  return { set, valve, notes };
}
