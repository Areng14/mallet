import type { Content } from './content';
import type { MatType } from '../src/core/mattype';

const word = (t: string, k: string) => new RegExp(`^[ \\t]*"?\\$?${k}"?[ \\t]+"?([^"\\r\\n]+?)"?[ \\t]*(?://.*)?$`, 'im').exec(t)?.[1].trim();
export function readType(text: string): MatType & { include?: string } {
  const on = (...k: string[]) => k.some((x) => Number(word(text, '\\$' + x)) > 0), shader = /^\s*(?:\/\/[^\n]*\s*)*"?([^"\s{]+)/.exec(text)?.[1].toLowerCase() ?? '';
  return { made: (word(text, '\\$surfaceprop') ?? (shader === 'water' ? 'water' : '')).toLowerCase(), clear: on('translucent', 'alphatest', 'additive') || shader === 'refract', glows: on('selfillum'), moves: /AnimatedTexture|TextureScroll|WaterLOD/i.test(text), include: shader === 'patch' ? word(text, 'include') : undefined };
}
/** Reads every material once. A patch counts as what it changes. */
export async function materialTypes(c: Content, names: string[]): Promise<Record<string, MatType>> {
  const out: Record<string, MatType> = {}, open = async (n: string, deep = 0): Promise<MatType | null> => {
    const b = await c.read('materials/' + n + '.vmt'); if (!b) return null; const { include, ...t } = readType(b.toString('latin1')); if (!include || deep > 4) return t;
    const up = await open(include.toLowerCase().replace(/\\/g, '/').replace(/^materials\//, '').replace(/\.vmt$/, ''), deep + 1); return up ? { made: t.made || up.made, clear: t.clear || up.clear, glows: t.glows || up.glows, moves: t.moves || up.moves } : t;
  };
  for (let i = 0; i < names.length; i += 64) await Promise.all(names.slice(i, i + 64).map(async (n) => { const t = await open(n).catch(() => null); if (t) out[n] = t; }));
  return out;
}
