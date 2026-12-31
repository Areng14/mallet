import { promises as fs } from 'node:fs';
import { LUMP, readBSP, withLumps, writeBSP } from '../src/core/bsp';
import { playQuotes } from '../src/core/quotes';
import { addToPak } from './pack';

/** Puts script code that was written with quotes into files inside the compiled map. Answers what to say about it. */
export async function fixQuotes(bsp: string, map: string): Promise<string[]> {
  const b = readBSP(await fs.readFile(bsp)), ents = Buffer.from(b.lumps[LUMP.ENTITIES].data).toString('latin1'); if (!ents.includes('`')) return [];
  const r = playQuotes(ents, map); if (r.text === ents) return [];
  const put: Record<number, { data: Uint8Array }> = { [LUMP.ENTITIES]: { data: new Uint8Array(Buffer.from(r.text, 'latin1')) } };
  if (r.files.length) put[LUMP.PAKFILE] = { data: addToPak(b.lumps[LUMP.PAKFILE].data, r.files.map((f) => ({ name: `scripts/vscripts/${f.name}.nut`, data: new Uint8Array(Buffer.from(f.code + '\n', 'latin1')) }))) };
  const out = withLumps(b, put);
  await fs.writeFile(bsp + '.tmp', writeBSP(out)); await fs.rename(bsp + '.tmp', bsp);
  return [...(r.files.length ? [`Script code with quotes was put in ${r.files.length === 1 ? 'a script file' : `${r.files.length} script files`} inside the map.`] : []), ...r.unsure.map((c) => `Warning: "${c.slice(0, 60)}" uses activator or caller, which may not work in code that has quotes.`)];
}
