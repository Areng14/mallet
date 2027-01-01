/** The compile window's choices: its steps, the programs they use, and presets of all that. */

/** Steps Mallet knows, in the order they run. The game always starts last. */
export const STEPS = ['geo', 'addons', 'vis', 'light', 'pack'] as const;
export type Slot = 'start' | typeof STEPS[number];
/** Which tool of a compile each step runs. */
export type Tool = 'vbsp' | 'addons' | 'vvis' | 'vrad' | 'game';
/** A program of the user's own that runs as a step. */
export interface OwnStep { id: string; name: string; exe: string; args: string; /** The step it runs after. */ at: Slot; on: boolean; /** Go on when it fails. */ skip?: boolean }
export type Look = 'valve' | 'mallet';
/** The look a quality has where none was chosen. */
export const lookFor = (light: string): Look => (light === 'full' || light === 'best' ? 'mallet' : 'valve');
/** The qualities of light as one list: the look goes with the thorough ones. */
export const LIGHTS: [string, string][] = [['fast', 'Fast'], ['full valve', 'Full Valve'], ['full mallet', 'Full Mallet'], ['best valve', 'Ultra Valve'], ['best mallet', 'Ultra Mallet']];
export const lightOf = (light: string, look?: Look) => (light === 'full' || light === 'best' ? `${light} ${look ?? lookFor(light)}` : light);
export const pickLight = (v: string): { light: string; look?: Look } => { const [light, look] = v.split(' '); return look ? { light, look: look as Look } : { light }; };
/** How strong each part of Mallet's look is, in percent of how it comes. */
export interface Style { /** Walls and glass that reflect the room. */ shine: number; /** The glow on lamps, and the shafts under spotlights. */ glow: number; contrast: number; /** Stronger colours, with cool shadows and warm light. */ color: number }
export const STYLE: Style = { shine: 100, glow: 100, contrast: 100, color: 100 };
/** The most each can be. */
export const STYLE_MAX = 200;
/** A whole style, whatever was saved of it. */
export const styleOf = (s?: Partial<Style>): Style => Object.fromEntries(Object.entries(STYLE).map(([k, usual]) => { const v = s?.[k as keyof Style]; return [k, typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(STYLE_MAX, Math.round(v))) : usual]; })) as unknown as Style;
/** A style to hand on, or nothing when it is the usual one. */
export const ownStyle = (s?: Partial<Style>): Style | undefined => { const o = styleOf(s); return Object.values(o).every((v) => v === 100) ? undefined : o; };
export interface CompilePrefs {
  vis: string; light: string; /** Light like Valve's or Mallet's better one, for Full and Ultra. Mallet's by default. */ look?: Look; /** What the user changed about Mallet's look. */ style?: Partial<Style>; hdr: boolean; run: boolean; here?: boolean; /** Play it as a playtest. */ notes?: boolean; /** Only the area chosen in the map. */ part?: boolean; onlyEnts: boolean;
  addons?: boolean; mvis?: boolean; mopt?: boolean; mrad?: boolean; mseal?: boolean; mbsp?: boolean; pack?: boolean;
  /** Show every step's own settings, and use them. */ advanced?: boolean;
  /** Extra options typed for each step. */ more?: Partial<Record<Tool, string>>;
  /** Programs used instead of the usual ones. */ tools?: Partial<Record<Tool, string>>;
  own?: OwnStep[]; /** Steps taken off the list. */ gone?: string[]; /** The preset chosen last. */ preset?: string;
}
export type Setup = Omit<CompilePrefs, 'here' | 'part' | 'advanced' | 'preset'>;
export interface Preset { name: string; set: Setup }

/** The steps on the list, in the order they run. */
export function orderOf(c: Pick<CompilePrefs, 'own' | 'gone'>): (string | OwnStep)[] {
  const own = c.own ?? [], at = (s: Slot) => own.filter((x) => x.at === s);
  return [...at('start'), ...STEPS.flatMap((s) => [...(c.gone?.includes(s) ? [] : [s]), ...at(s)]), ...(c.gone?.includes('game') ? [] : ['game'])];
}
/** Moves one of the user's steps past the one before or after it. Null when it cannot go further. */
export function moveStep(c: Pick<CompilePrefs, 'own' | 'gone'>, id: string, by: -1 | 1): OwnStep[] | null {
  const own = c.own ?? [], l: (Slot | OwnStep)[] = [...own.filter((x) => x.at === 'start'), ...STEPS.flatMap((s) => [s, ...own.filter((x) => x.at === s)])];
  let i = l.findIndex((x) => typeof x !== 'string' && x.id === id); if (i < 0) return null;
  // Steps taken off the list are passed as well, so that every move shows.
  for (;;) { const o = l[i + by]; if (o === undefined) return null; l[i + by] = l[i]; l[i] = o; i += by; if (typeof o !== 'string' || !c.gone?.includes(o)) break; }
  let at: Slot = 'start'; const out: OwnStep[] = [];
  for (const x of l) if (typeof x === 'string') at = x; else out.push(x.at === at ? x : { ...x, at });
  return out;
}

const filled = (o: Partial<Record<Tool, string>> | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => v || (k === 'game' && v !== undefined)).sort());
/** Everything a preset keeps. Where to start and which area belong to the map instead. */
export const setupOf = (c: CompilePrefs): Setup => ({ vis: c.vis, light: c.light, look: c.look ?? 'mallet', style: styleOf(c.style), hdr: c.hdr, run: c.run, onlyEnts: c.onlyEnts, addons: c.addons !== false, mbsp: c.mbsp !== false, mvis: c.mvis !== false, mopt: c.mopt !== false, mrad: c.mrad !== false, mseal: c.mseal !== false, pack: c.pack, more: filled(c.more), tools: filled(c.tools), own: c.own ?? [], gone: [...(c.gone ?? [])].sort() });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const isPreset = (c: CompilePrefs, p: Preset) => same(setupOf(c), setupOf(p.set as CompilePrefs));

/** Presets everyone has. They only change how thorough the compile is, so the user's programs and steps stay. */
export const BASIC: { name: string; set: Pick<Setup, 'vis' | 'light' | 'onlyEnts'> }[] = [
  { name: 'Fast', set: { vis: 'fast', light: 'fast', onlyEnts: false } }, { name: 'Full', set: { vis: 'full', light: 'full', onlyEnts: false } },
  { name: 'Ultra', set: { vis: 'full', light: 'best', onlyEnts: false } }, { name: 'Entities only', set: { vis: 'fast', light: 'fast', onlyEnts: true } }];
/** Which preset is in use, and whether it was changed since. */
export function presetOf(c: CompilePrefs, saved: Preset[]): { name: string; saved?: Preset; changed: boolean } | null {
  const last = saved.find((p) => p.name === c.preset), hit = last && isPreset(c, last) ? last : saved.find((p) => isPreset(c, p));
  if (hit) return { name: hit.name, saved: hit, changed: false };
  if (last) return { name: last.name, saved: last, changed: true };
  const b = BASIC.find((p) => p.set.onlyEnts === c.onlyEnts && (c.onlyEnts || (p.set.vis === c.vis && p.set.light === c.light)));
  return b ? { name: b.name, changed: false } : null;
}
/** Uses a preset. Steps it turns on come back to the list. */
export function usePreset(c: CompilePrefs, name: string, saved: Preset[]): CompilePrefs {
  const p = saved.find((x) => x.name === name), b = BASIC.find((x) => x.name === name);
  return p ? { ...c, ...setupOf(p.set as CompilePrefs), preset: name } : b ? { ...c, ...b.set, gone: b.set.onlyEnts ? c.gone : c.gone?.filter((x) => x !== 'vis' && x !== 'light'), preset: name } : c;
}
/** Whether using this preset would lose something that is not saved anywhere. */
export const losesWork = (c: CompilePrefs, name: string, saved: Preset[]) => saved.some((p) => p.name === name) && !saved.some((p) => isPreset(c, p));

export interface Places { /** The map, without its extension. */ base: string; name: string; maps: string; game: string; root: string }
/** Fills in $file and the other names Hammer uses. */
export const fillIn = (s: string, p: Places) => s.replace(/\$(file|path|bspdir|gamedir|exedir|ext)/gi, (_, k: string) => ({ file: p.name, path: p.base.replace(/[\\/][^\\/]*$/, ''), bspdir: p.maps, gamedir: p.game, exedir: p.root, ext: 'vmf' })[k.toLowerCase()]!);
