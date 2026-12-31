/** What a material is made of and how it draws, read from its file. */
export interface MatType { /** The surface the game uses for steps and hits. */ made: string; clear: boolean; glows: boolean; moves: boolean }
const KINDS: [string, string, RegExp][] = [
  ['concrete', 'Concrete and stone', /concrete|brick|stone|rock|asphalt|cement/], ['metal', 'Metal', /metal|steel|grate/], ['tile', 'Tile', /tile/], ['glass', 'Glass', /glass|window/], ['plaster', 'Plaster and paint', /plaster|painted_surface|drywall/],
  ['wood', 'Wood', /wood|plywood/], ['plastic', 'Plastic', /plastic|rubber/], ['ground', 'Ground', /dirt|grass|snow|sand(?!wich)|mud|gravel|nature|ground(?!s)/], ['liquid', 'Water and goo', /water|slime|goo(?!d)|^wet$|liquid/],
];
const WAYS: [string, string, (t: MatType) => boolean][] = [['clear', 'See-through', (t) => t.clear], ['glows', 'Glowing', (t) => t.glows], ['moves', 'Animated', (t) => t.moves]];
export const MAT_KINDS: [string, string][] = [...KINDS.map(([k, n]) => [k, n] as [string, string]), ...WAYS.map(([k, n]) => [k, n] as [string, string]), ['tools', 'Tools']];
/** What it looks like it is made of. Its folder says that best, then its name, then what the game thinks it sounds like. */
export function madeOf(name: string, t?: MatType): string {
  const parts = name.toLowerCase().split('/'), dir = parts.slice(0, -1).reverse(), own = parts[parts.length - 1]; if (parts[0] === 'tools') return 'tools';
  for (const s of [...dir.filter((d) => !/underground/.test(d)), own.replace(/underground/g, ''), t?.made ?? '']) { const k = KINDS.find(([, , re]) => re.test(s)); if (k) return k[0]; }
  return '';
}
export const isKind = (kind: string, name: string, t?: MatType): boolean => { const w = WAYS.find(([k]) => k === kind); return w ? !!t && w[2](t) : madeOf(name, t) === kind; };
