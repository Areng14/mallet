import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Game } from '../src/api';
import type { ModelJob } from '../src/core/tomdl';
import { cleanName, IDLE, modelVMT, type PropJob, propQC } from '../src/core/propper';
import { block, get, parseKV } from '../src/core/kv';
import type { Content } from './content';

const KEEP = ['.mdl', '.vvd', '.dx90.vtx', '.phy'];
/** Runs Valve's model tool in a folder of its own. `src` holds its source files, and `name` is the model's place in the models folder. Gives back the finished files. */
export async function studio(g: Game, name: string, src: Map<string, string | Uint8Array>, qc: string): Promise<Map<string, Uint8Array>> {
  const exe = path.join(g.bin, 'studiomdl.exe'); if (!existsSync(exe)) throw new Error('This game comes without studiomdl.exe, the tool that makes models.');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mallet-prop-')), mod = path.join(tmp, 'mod'), from = path.join(tmp, 'src'), out = new Map<string, Uint8Array>();
  try {
    const info = parseKV(await fs.readFile(g.id, 'latin1').catch(() => '')).find((k) => k.key.toLowerCase() === 'gameinfo')?.kids, app = Number(get(block(info, 'FileSystem'), 'SteamAppId')) || 620;
    await fs.mkdir(mod); await fs.mkdir(from); const slash = (p: string) => p.replace(/\\/g, '/');
    await fs.writeFile(path.join(mod, 'gameinfo.txt'), `"GameInfo"\n{\n\tgame "Mallet"\n\tFileSystem\n\t{\n\t\tSteamAppId ${app}\n\t\tSearchPaths\n\t\t{\n\t\t\tGame "|gameinfo_path|."\n\t\t\tGame "${slash(g.dir)}"\n\t\t}\n\t}\n}\n`);
    for (const [f, d] of src) { const at = path.resolve(from, f); if (!at.startsWith(from + path.sep)) throw new Error('A source file has a name that cannot be used.'); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, d); }
    const said = await new Promise<string>((done, fail) => { let t = ''; const p = spawn(exe, ['-nop4', '-game', mod, path.join(from, qc)], { cwd: path.dirname(exe), windowsHide: true }), stop = setTimeout(() => { p.kill(); fail(new Error('Making the model took too long.')); }, 60000); const hear = (b: Buffer) => { t += b.toString('latin1'); }; p.stdout.on('data', hear); p.stderr.on('data', hear); p.on('error', (e) => { clearTimeout(stop); fail(e); }); p.on('close', () => { clearTimeout(stop); done(t); }); });
    for (const x of KEEP) { const b = await fs.readFile(path.join(mod, 'models', name + x)).catch(() => null); if (b) out.set(`models/${name}${x}`, b); }
    if (!out.has(`models/${name}.mdl`) || !out.has(`models/${name}.vvd`)) throw new Error(/^.*ERROR:?\s*(.+)$/im.exec(said)?.[1]?.trim() ?? 'The model could not be made.');
    return out;
  } finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}
/** Runs the model tool on a model script of the user's, with the files beside it. The finished files go to `to`, and nothing is written when it fails. */
export async function buildModel(g: Game, file: string, to: string, ships: (f: string) => boolean): Promise<{ files: string[]; said: string }> {
  const exe = path.join(g.bin, 'studiomdl.exe'); if (!existsSync(exe)) throw new Error('This game comes without studiomdl.exe, the tool that makes models.');
  const mod = await fs.mkdtemp(path.join(os.tmpdir(), 'mallet-model-')), out: string[] = [];
  try {
    const info = parseKV(await fs.readFile(g.id, 'latin1').catch(() => '')).find((k) => k.key.toLowerCase() === 'gameinfo')?.kids, app = Number(get(block(info, 'FileSystem'), 'SteamAppId')) || 620, slash = (p: string) => p.replace(/\\/g, '/');
    await fs.writeFile(path.join(mod, 'gameinfo.txt'), `"GameInfo"\n{\n\tgame "Mallet"\n\tFileSystem\n\t{\n\t\tSteamAppId ${app}\n\t\tSearchPaths\n\t\t{\n\t\t\tGame "|gameinfo_path|."\n\t\t\tGame "${slash(to)}"\n\t\t\tGame "${slash(g.dir)}"\n\t\t}\n\t}\n}\n`);
    const said = await new Promise<string>((done, fail) => { let t = ''; const p = spawn(exe, ['-nop4', '-game', mod, file], { cwd: path.dirname(exe), windowsHide: true }), stop = setTimeout(() => { p.kill(); fail(new Error('Making the model took longer than five minutes.')); }, 300000); const hear = (b: Buffer) => { t += b.toString('latin1'); }; p.stdout.on('data', hear); p.stderr.on('data', hear); p.on('error', (e) => { clearTimeout(stop); fail(e); }); p.on('close', () => { clearTimeout(stop); done(t.replace(/\r\n/g, '\n')); }); });
    const all = (await fs.readdir(path.join(mod, 'models'), { recursive: true, withFileTypes: true }).catch(() => [])).filter((f) => f.isFile()).map((f) => path.relative(mod, path.join(f.parentPath, f.name)).replace(/\\/g, '/').toLowerCase());
    if (/^.*ERROR:/im.test(said) || !all.some((f) => f.endsWith('.mdl'))) return { files: [], said };
    for (const f of all) if (ships(path.join(to, f))) throw new Error(`${f} came with the game, so it stays as it is. Change $modelname in the script.`);
    for (const f of all) { const at = path.join(to, f); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.copyFile(path.join(mod, f), at); out.push(f); } return { files: out, said };
  } finally { await fs.rm(mod, { recursive: true, force: true }).catch(() => {}); }
}
/** Turns brushes into a model. Only the finished files go to `to`. Gives back what it wrote. */
export async function makeProp(g: Game, content: Pick<Content, 'read' | 'has'>, to: string, j: PropJob): Promise<string[]> {
  const name = cleanName(j.name), source = path.join(to, 'modelsrc', name + '.vmf'), files = new Map<string, string | Uint8Array>(); if (!name) throw new Error('The prop needs a name.'); if (content.has(`models/${name}.mdl`) && !existsSync(source)) throw new Error('The game already has a model with this name.');
  let surface = ''; const read = async (f: string) => { const b = await content.read(f); return b && Buffer.from(b).toString('latin1'); };
  for (const [n, m] of Object.entries(j.mats)) { const t = await read(`materials/${m}.vmt`), v = t ? await modelVMT(t, read) : { text: `VertexLitGeneric\n{\n\t"$basetexture" "${m.replace(/"/g, '')}"\n}\n`, surface: '' }; surface ||= v.surface; files.set(`materials/models/${name}/${n}.vmt`, v.text); }
  const src = new Map<string, string>([['ref.smd', j.ref], ['idle.smd', IDLE], ['prop.qc', propQC({ ...j, name }, surface)]]); if (j.phys) src.set('phys.smd', j.phys);
  for (const [f, d] of await studio(g, name, src, 'prop.qc')) files.set(f, d); files.set(`modelsrc/${name}.vmf`, j.source);
  for (const [f, d] of files) { const at = path.join(to, f); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, d); } return [...files.keys()];
}
/** Makes a model out of a shape from another program, with its materials. Gives back what it wrote. */
export async function makeModel(g: Game, content: Pick<Content, 'has'>, to: string, j: ModelJob): Promise<string[]> {
  const name = cleanName(j.name); if (!name) throw new Error('The model needs a name.'); if (content.has(`models/${name}.mdl`) || existsSync(path.join(to, 'models', name + '.mdl'))) throw new Error('There is already a model with this name.');
  const files = new Map<string, string | Uint8Array>(), src = new Map<string, string>([['ref.smd', j.ref], ['idle.smd', IDLE], ['prop.qc', propQC({ ...j, name }, j.surface)]]); if (j.phys) src.set('phys.smd', j.phys);
  for (const [f, d] of Object.entries(j.files)) { if (!f.startsWith(`materials/models/${name}/`) || !/^[a-z0-9_/]+\.(vmt|vtf)$/.test(f)) throw new Error('A material has a name that cannot be used.'); files.set(f, d); }
  for (const [f, d] of await studio(g, name, src, 'prop.qc')) files.set(f, d);
  for (const [f, d] of files) { const at = path.join(to, f); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, d); } return [...files.keys()];
}
