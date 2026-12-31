import type { MapData } from './vmf';

// A map file cannot hold a double quote inside a value: Hammer and vbsp both end the value there. Tools such as BEE2 write ` for it, and so does Mallet.
// While a map is open its values have real quotes. `writeKV` turns them back.
const real = (s: string) => (s.includes('`') ? s.replace(/`/g, '"') : s);
/** Gives a map that was just read its quotes back. */
export function withQuotes(d: MapData): MapData {
  for (const o of d.objects) if (o.kind === 'entity') {
    if (o.keys.some(([, v]) => v.includes('`'))) o.keys = o.keys.map(([k, v]) => [k, real(v)]);
    if (o.outputs.some((x) => x.param.includes('`'))) o.outputs = o.outputs.map((x) => ({ ...x, param: real(x.param) }));
  }
  return d;
}
/** Makes a compiled map's list of entities do what was written with quotes. The game cannot read a quote there either, so script code goes into files of its own, and other text gets two single quotes, which look the same. */
export function playQuotes(ents: string, map: string): { text: string; files: { name: string; code: string }[]; /** Code that asks who set it off, which a script file is not told. */ unsure: string[] } {
  const files: { name: string; code: string }[] = [], unsure: string[] = [], dir = map.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  const text = ents.replace(/^(\s*"[^"\n]*"\s+")([^"\n]*`[^"\n]*)"/gm, (_all, head: string, v: string) => {
    const sep = v.includes('\x1b') ? '\x1b' : ',', p = v.split(sep);
    if (p.length >= 5 && p[1].toLowerCase() === 'runscriptcode') {
      const code = p.slice(2, -2).join(sep).replace(/`/g, '"'); let f = files.find((x) => x.code === code);
      if (!f) { files.push(f = { name: `mallet/${dir}_${files.length + 1}`, code }); if (/\b(activator|caller)\b/.test(code)) unsure.push(code); }
      return `${head}${[p[0], 'RunScriptFile', f.name, ...p.slice(-2)].join(sep)}"`;
    }
    return `${head}${v.replace(/`/g, "''")}"`;
  });
  return { text, files, unsure };
}
