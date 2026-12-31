import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Game } from '../src/api';
import { cleanName, IDLE, modelVMT, type PropJob, propQC } from '../src/core/propper';
import { block, get, parseKV } from '../src/core/kv';
import type { Content } from './content';

const KEEP = ['.mdl', '.vvd', '.dx90.vtx', '.phy'];
/** Turns brushes into a model with Valve's own tool. It works in a folder of its own, and only the finished files go to `to`. Gives back what it wrote. */
export async function makeProp(g: Game, content: Pick<Content, 'read' | 'has'>, to: string, j: PropJob): Promise<string[]> {
  const exe = path.join(g.bin, 'studiomdl.exe'); if (!existsSync(exe)) throw new Error('This game comes without studiomdl.exe, the tool that makes models.');
  const name = cleanName(j.name), source = path.join(to, 'modelsrc', name + '.vmf'); if (!name) throw new Error('The prop needs a name.'); if (content.has(`models/${name}.mdl`) && !existsSync(source)) throw new Error('The game already has a model with this name.');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mallet-prop-')), mod = path.join(tmp, 'mod'), src = path.join(tmp, 'src'), files = new Map<string, string | Uint8Array>();
  try {
    let surface = ''; const read = async (f: string) => { const b = await content.read(f); return b && Buffer.from(b).toString('latin1'); };
    for (const [n, m] of Object.entries(j.mats)) { const t = await read(`materials/${m}.vmt`), v = t ? await modelVMT(t, read) : { text: `VertexLitGeneric\n{\n\t"$basetexture" "${m.replace(/"/g, '')}"\n}\n`, surface: '' }; surface ||= v.surface; files.set(`materials/models/${name}/${n}.vmt`, v.text); }
    const info = parseKV(await fs.readFile(g.id, 'latin1').catch(() => '')).find((k) => k.key.toLowerCase() === 'gameinfo')?.kids, app = Number(get(block(info, 'FileSystem'), 'SteamAppId')) || 620;
    await fs.mkdir(mod); await fs.mkdir(src); const slash = (p: string) => p.replace(/\\/g, '/');
    await fs.writeFile(path.join(mod, 'gameinfo.txt'), `"GameInfo"\n{\n\tgame "Mallet"\n\tFileSystem\n\t{\n\t\tSteamAppId ${app}\n\t\tSearchPaths\n\t\t{\n\t\t\tGame "|gameinfo_path|."\n\t\t\tGame "${slash(g.dir)}"\n\t\t}\n\t}\n}\n`);
    await fs.writeFile(path.join(src, 'ref.smd'), j.ref); await fs.writeFile(path.join(src, 'idle.smd'), IDLE); if (j.phys) await fs.writeFile(path.join(src, 'phys.smd'), j.phys); await fs.writeFile(path.join(src, 'prop.qc'), propQC({ ...j, name }, surface));
    const said = await new Promise<string>((done, fail) => { let t = ''; const p = spawn(exe, ['-nop4', '-game', mod, path.join(src, 'prop.qc')], { cwd: path.dirname(exe), windowsHide: true }), stop = setTimeout(() => { p.kill(); fail(new Error('Making the model took too long.')); }, 60000); const hear = (b: Buffer) => { t += b.toString('latin1'); }; p.stdout.on('data', hear); p.stderr.on('data', hear); p.on('error', (e) => { clearTimeout(stop); fail(e); }); p.on('close', () => { clearTimeout(stop); done(t); }); });
    for (const x of KEEP) { const b = await fs.readFile(path.join(mod, 'models', name + x)).catch(() => null); if (b) files.set(`models/${name}${x}`, b); }
    if (!files.has(`models/${name}.mdl`) || !files.has(`models/${name}.vvd`)) throw new Error(/^.*ERROR:?\s*(.+)$/im.exec(said)?.[1]?.trim() ?? 'The model could not be made.');
    files.set(`modelsrc/${name}.vmf`, j.source); for (const [f, d] of files) { const at = path.join(to, f); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, d); }
    return [...files.keys()];
  } finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}
