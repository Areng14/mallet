import { type AnimFile, filesOf, type Sequence, sequencesOf, type Take, takesOf } from './anim';
import { block, get, parseKV, writeKV } from './kv';
import { fromQuat, type M34, mul34, poseOf, readMDL } from './mdl';
import { solidsOf } from './physics';
import { corner, num, ONE_BONE, solidRows, turned } from './smd';

// Takes a compiled model apart into the files Valve's model tool makes it from.

export interface Joint { name: string; parent: number; /** Against its parent, while the shape is as stored. */ local: M34; world: M34; /** From the stored shape into the bone. */ back: M34 }
export const flipped = (m: M34): M34 => { const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0]; for (let j = 0; j < 3; j++) r[j * 4 + 3] = -(r[j * 4] * m[3] + r[j * 4 + 1] * m[7] + r[j * 4 + 2] * m[11]); return r; };
/** The turns of a matrix, in the order the game's files have them. */
export const anglesOf = (m: M34): [number, number, number] => { const flat = Math.hypot(m[0], m[4]); return flat > 1e-6 ? [Math.atan2(m[9], m[10]), Math.atan2(-m[8], flat), Math.atan2(m[4], m[0])] : [Math.atan2(-m[6], m[5]), Math.atan2(-m[8], flat), 0]; };
const RIGHT: M34 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0], DEG = 180 / Math.PI;
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const textAt = (b: Uint8Array, o: number) => { let s = ''; while (o > 0 && o < b.length && b[o]) s += String.fromCharCode(b[o++]); return s; };
export function jointsOf(b: Uint8Array): Joint[] {
  const v = view(b), I = (o: number) => v.getInt32(o, true), out: Joint[] = [];
  for (let i = 0; i < I(156); i++) { const o = I(160) + i * 216, back = Array.from({ length: 12 }, (_, k) => v.getFloat32(o + 96 + k * 4, true)), world = flipped(back), parent = I(o + 4); out.push({ name: textAt(b, o + I(o)), parent, world, back, local: parent >= 0 && out[parent] ? mul34(out[parent].back, world) : world }); }
  return out;
}
/** A name that can be part of a file's name. */
const fileName = (s: string) => s.toLowerCase().replace(/\.(smd|dmx|qc|vta)$/, '').split(/[\\/]/).pop()!.replace(/[^a-z0-9_.-]+/g, '_') || 'part';
const pose = (joints: Joint[], local: (i: number) => M34) => joints.map((j, i) => { const m = j.parent < 0 ? mul34(RIGHT, local(i)) : local(i); return `${i} ${[m[3], m[7], m[11], ...anglesOf(m)].map(num).join(' ')}`; }).join('\n');
const nodes = (joints: Joint[]) => `version 1\nnodes\n${joints.map((j, i) => `${i} "${j.name}" ${j.parent}`).join('\n')}\nend\n`;

export interface ModelFiles { /** The model, and the file with its longer animations. */ main: AnimFile; vvd: Uint8Array | null; vtx: Uint8Array | null; phy: Uint8Array | null }
export interface Source { name: string; files: Map<string, string>; /** What the files could not keep. */ lost: string[]; /** Animations not written yet, since they can be many. */ takes: { file: string; text(): string }[] }
/** `name` is the model's place in the models folder, without a file type. */
export function takeApart(f: ModelFiles, name: string): Source {
  const b = f.main.mdl, v = view(b), I = (o: number) => v.getInt32(o, true), joints = jointsOf(b), still = (I(152) & 0x10) !== 0, same = joints.map(() => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]), m = readMDL(b, f.vvd, f.vtx, same), files = new Map<string, string>(), lost: string[] = [], qc: string[] = [], takes: Source['takes'] = [];
  if (!m.meshes.length) throw new Error(f.vvd && f.vtx ? 'This model has no shape in it.' : 'The files with the shape of this model are missing from the game.');
  const free = (want: string, ext: string) => { let n = want; for (let i = 2; files.has(n + ext); i++) n = `${want}_${i}`; return n + ext; };
  qc.push(`$modelname "${name}.mdl"`, ...(still ? ['$staticprop'] : []));
  const surface = textAt(b, I(308) ? I(308) : 0); if (surface) qc.push(`$surfaceprop "${surface}"`); if (I(152) & 0x8) qc.push('$mostlyopaque'); if (I(152) & 0x4) qc.push('$opaque');
  // A material can have folders in its own name. The tool drops those, so they move into the list of folders.
  const base = m.textures.map((t) => t.split('/').pop()!), extra = new Set(m.textures.map((t) => t.split('/').slice(0, -1).join('/')).filter(Boolean)), dirs = [...new Set([...m.dirs, ...[...extra].flatMap((e) => m.dirs.map((d) => `${d.replace(/\/$/, '')}/${e}/`.replace(/^\//, '')))])]; for (const d of dirs) qc.push(`$cdmaterials "${d}"`);
  const bind = still ? ONE_BONE : `${nodes(joints)}skeleton\ntime 0\n${pose(joints, (i) => joints[i].local)}\nend\n`;
  for (const p of m.parts) {
    const shapes = p.forms.map((form) => {
      if (!form.meshes.length) return null; const rows: string[] = [], file = free(fileName(form.name || p.name), '.smd');
      for (const g of form.meshes) { const s = g.skin!, row = (i: number) => { const l: [number, number][] = []; for (let k = 0; k < 3; k++) if (s.weight[i * 3 + k] > 0) l.push([s.bone[i * 3 + k], s.weight[i * 3 + k]]); l.sort((x, y) => y[1] - x[1]); return corner(turned([s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]]), turned([s.nor[i * 3], s.nor[i * 3 + 1], s.nor[i * 3 + 2]]), g.uv[i * 2], g.uv[i * 2 + 1], still ? 0 : l[0]?.[0] ?? 0, still ? [] : l); }; for (let i = 0; i + 2 < g.index.length; i += 3) rows.push(base[g.material] ?? 'none', row(g.index[i]), row(g.index[i + 1]), row(g.index[i + 2])); }
      files.set(file, `${bind}triangles\n${rows.join('\n')}\nend\n`); return file;
    });
    if (shapes.length === 1 && shapes[0]) qc.push(`$body "${p.name}" "${shapes[0]}"`); else if (shapes.some(Boolean)) qc.push(`$bodygroup "${p.name}"\n{\n${shapes.map((s) => (s ? `\tstudio "${s}"` : '\tblank')).join('\n')}\n}`);
  }
  // Skins only list what differs from one to the next.
  const differ = (m.skins[0] ?? []).map((_, c) => c).filter((c) => m.skins.some((r) => r[c] !== m.skins[0][c])); if (m.skins.length > 1 && differ.length) qc.push(`$texturegroup "skins"\n{\n${m.skins.map((r) => `\t{ ${differ.map((c) => `"${base[r[c]] ?? 'none'}"`).join(' ')} }`).join('\n')}\n}`);
  for (let i = 0; i < I(240); i++) { const o = I(244) + i * 92, n = textAt(b, o + I(o)), j = joints[I(o + 8)]; if (!n || !j || n.startsWith('__')) continue; let k: M34 = Array.from({ length: 12 }, (_, c) => v.getFloat32(o + 12 + c * 4, true)); if (still) k = mul34(RIGHT, mul34(j.world, k)); const a = anglesOf(k); qc.push(`$attachment "${n}" "${still ? 'static_prop' : j.name}" ${[k[3], k[7], k[11]].map(num).join(' ')} rotate ${[a[1], a[2], a[0]].map((x) => num(x * DEG)).join(' ')}`); }
  for (const n of filesOf(b).includes) qc.push(`$includemodel "${n.replace(/\\/g, '/').replace(/^models\//i, '')}"`);
  // Animations.
  const list = takesOf(f.main), names = new Map<number, string>(), seqs = sequencesOf(b); let blends = 0, adds = 0, gone = 0;
  const fileOf = (k: number, t: Take): string | null => {
    const was = names.get(k); if (was !== undefined) return was || null; if (!t.frame(0)) { names.set(k, ''); gone++; return null; }
    let n = `anims/${fileName(t.name)}.smd`; for (let i = 2; takes.some((x) => x.file === n); i++) n = `anims/${fileName(t.name)}_${i}.smd`; names.set(k, n);
    takes.push({ file: n, text: () => { const o = [nodes(joints), 'skeleton\n']; for (let q = 0; q < t.frames; q++) { const p = t.frame(q); if (p) o.push(`time ${q}\n${pose(joints, (i) => fromQuat(p.rot[i], p.pos[i]))}\n`); } o.push('end\n'); return o.join(''); } }); return n;
  };
  const wrote: string[] = [];
  if (!still) for (const s of seqs as Sequence[]) { if (s.adds || list[s.take]?.adds) { adds++; continue; } const t = list[s.take], file = t && fileOf(s.take, t); if (!file) continue; if (s.mixes > 1) blends++; wrote.push(`$sequence "${s.name}" {\n\t"${file}"\n\tfps ${num(t.fps)}\n${s.loop ? '\tloop\n' : ''}${s.activity ? `\tactivity "${s.activity}" ${Math.max(1, s.weight)}\n` : ''}}`); }
  if (!wrote.length) { files.set('idle.smd', bind); wrote.push(`$sequence "${seqs[0]?.name && !seqs[0].adds ? seqs[0].name : 'idle'}" "idle.smd"`); } qc.push(...wrote);
  if (blends) lost.push(blends === 1 ? 'One animation blends several. Only the first was kept.' : `${blends} animations blend several. Only the first of each was kept.`); if (adds) lost.push(adds === 1 ? 'One animation only adds to others, so it was left out.' : `${adds} animations only add to others, so they were left out.`); if (gone) lost.push(gone === 1 ? 'One animation is missing from the files.' : `${gone} animations are missing from the files.`);
  if (I(260)) lost.push('Face shapes were left out.');
  // The tool drops bones that carry nothing, so the ones other things need are named.
  const needed = new Set(still ? [] : joints.filter((_, i) => I(I(160) + i * 216 + 160) & 0x40000).map((j) => j.name));
  // Collision: one solid in the model's own space as it stands, or one for each bone that has any.
  if (f.phy) {
    const { solids, text } = solidsOf(f.phy), said = parseKV(text), info = said.filter((k) => k.key.toLowerCase() === 'solid').map((k) => k.kids ?? []), jointed = solids.length > 1, stand = poseOf(b)?.[0], stored = stand && flipped(stand), rows: string[] = []; let pieces = 0;
    solids.forEach((s, i) => { const at = info.find((k) => Number(get(k, 'index')) === i), j = jointed ? joints.findIndex((x) => x.name.toLowerCase() === (get(at, 'name') ?? '').toLowerCase()) : 0; if (jointed && j < 0) return; if (jointed) needed.add(joints[j].name); const w = joints[j]?.world, r = solidRows(s, (p) => turned(jointed && w ? [0, 1, 2].map((c) => w[c * 4] * p[0] + w[c * 4 + 1] * p[1] + w[c * 4 + 2] * p[2] + w[c * 4 + 3]) : stored && !still ? [0, 1, 2].map((c) => stored[c * 4] * p[0] + stored[c * 4 + 1] * p[1] + stored[c * 4 + 2] * p[2] + stored[c * 4 + 3]) : p), still ? 0 : j); rows.push(...r.rows); pieces += r.pieces; });
    if (rows.length) {
      files.set('phys.smd', `${bind}triangles\n${rows.join('\n')}\nend\n`); const mass = info.reduce((n, k) => n + (Number(get(k, 'mass')) || 0), 0), o: string[] = []; if (mass) o.push(`\t$mass ${num(mass)}`); for (const [key, word] of [['inertia', '$inertia'], ['damping', '$damping'], ['rotdamping', '$rotdamping']]) { const x = get(info[0], key); if (x) o.push(`\t${word} ${x}`); }
      if (pieces > solids.length) o.push(jointed ? '\t$concaveperjoint' : '\t$concave', `\t$maxconvexpieces ${pieces + 8}`);
      if (jointed) { const root = get(block(said, 'editparams'), 'rootname'), top = joints.find((x) => x.name.toLowerCase() === root?.toLowerCase());
        // Naming a bone that hangs on another gives its collision to that other one.
        if (root && (top?.parent ?? -1) < 0) o.push(`\t$rootbone "${root}"`); for (const k of said.filter((x) => x.key.toLowerCase() === 'ragdollconstraint').map((x) => x.kids ?? [])) { const c = get(info.find((x) => get(x, 'index') === get(k, 'child')), 'name'); if (c && (joints.find((x) => x.name.toLowerCase() === c.toLowerCase())?.parent ?? -1) >= 0) for (const a of 'xyz') o.push(`\t$jointconstrain "${c}" ${a} limit ${get(k, a + 'min') ?? 0} ${get(k, a + 'max') ?? 0} ${get(k, a + 'friction') ?? 0}`); } }
      qc.push(`${jointed ? '$collisionjoints' : '$collisionmodel'} "phys.smd"\n{\n${o.join('\n')}\n}`);
    }
  }
  const first = qc.findIndex((l) => l.startsWith('$cdmaterials')); qc.splice(Math.max(1, first), 0, ...[...needed].map((n) => `$bonemerge "${n}"`));
  if (I(316) > 1) { const kv = parseKV(textAt(b, I(312))).find((k) => k.kids)?.kids; if (kv?.length) qc.push(`$keyvalues\n{\n${writeKV(kv).map((l) => '\t' + l).join('\n')}\n}`); }
  files.set(`${fileName(name)}.qc`, qc.join('\n') + '\n'); return { name, files, lost, takes };
}
