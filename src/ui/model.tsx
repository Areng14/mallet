import { useEffect, useMemo, useState } from 'react';
import { MapPin, PackageOpen } from 'lucide-react';
import { type AnimFile, filesOf, sequencesOf, takesOf } from '../core/anim';
import { type GlbClip, type GlbLook, splitGLB, writeGLB } from '../core/glb';
import { cleanName } from '../core/propper';
import { type Hit, islands, type ModelJob, MOST_PARTS, type Shape3, sizeOf, toSource } from '../core/tomdl';
import { readMDL } from '../core/mdl';
import { solidsOf } from '../core/physics';
import { jointsOf, takeApart } from '../core/unmdl';
import { valueOf } from '../core/vmtedit';
import { texPath } from '../core/vmt';
import { getTexture, writeVTF } from '../core/vtfwrite';
import type { Editor } from '../view/editor';
import type { ModelRes } from '../view/library';
import { placeModel, type Ui } from './commands';
import { useTools } from './filetools';
import { Button, Combo, Dialog, Num, Row, Select } from './kit';
import { homeOf, pixelsOf, plain, surfaces, surfacesOf, useAge, wholeOf } from './material';
import { Preview } from './preview';

const last = (s: string) => s.split('/').pop()!;
async function filesFor(name: string) {
  const rd = (e: string) => window.api.read(`models/${name}${e}`), mdl = await rd('.mdl'); if (!mdl) throw new Error('The model is missing.');
  const { ani } = filesOf(mdl), [vvd, a, b, phy, an] = await Promise.all([rd('.vvd'), rd('.dx90.vtx'), rd('.vtx'), rd('.phy'), ani ? rd('.ani').then((x) => x ?? window.api.read(ani.toLowerCase().replace(/\\/g, '/'))) : null]); return { main: { mdl, ani: an } as AnimFile, vvd, vtx: a ?? b, phy };
}
const pngOf = async (rgba: Uint8Array, w: number, h: number, solid: boolean) => { const d = new ImageData(w, h); d.data.set(rgba.subarray(0, w * h * 4)); if (solid) for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255; const c = new OffscreenCanvas(w, h); c.getContext('2d')!.putImageData(d, 0, 0); return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()); };

/** Writes a model as the files it can be made from again, and as one file for Blender. */
export async function decompile(ed: Editor, name: string, step: (s: string) => void): Promise<boolean> {
  step('Reading…'); const f = await filesFor(name), src = takeApart(f, name), res = await ed.lib.loadModel(name), to = await window.api.exportTo(last(name)); if (!to) return false; const put = window.api.exportFile;
  for (const [n, t] of src.files) await put(n, t);
  for (const [i, t] of src.takes.entries()) { step(`Animation ${i + 1} of ${src.takes.length}…`); await put(t.file, t.text()); }
  // Each texture once, under its own name.
  const mdl = readMDL(f.main.mdl, f.vvd, f.vtx, jointsOf(f.main.mdl).map(() => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])), names = res?.matNames(0) ?? [], looks: GlbLook[] = [], done = new Map<string, Uint8Array>(); let missing = 0;
  const paths = [...new Set((res?.mdl.skins ?? [[]]).flatMap((_, i) => res?.matNames(i) ?? []))], look = new Map<string, GlbLook>();
  for (const [i, m] of paths.entries()) {
    step(`Texture ${i + 1} of ${paths.length}…`); const b = await window.api.read(`materials/${m}.vmt`), t = b ? new TextDecoder('latin1').decode(b) : '', l: GlbLook = { name: last(m), png: null, clear: +(valueOf(t, '$alphatest') ?? 0) ? 'cut' : +(valueOf(t, '$translucent') ?? 0) ? 'glass' : null }; look.set(m, l); if (!b) { missing++; continue; }
    await put(`materials/${m}.vmt`, t);
    for (const k of ['$basetexture', '$bumpmap', '$normalmap', '$envmapmask', '$selfillummask', '$phongexponenttexture']) {
      const v = valueOf(t, k); if (!v || /^(env_cubemap|_rt_)/i.test(v)) continue; const at = texPath(v), key = k === '$basetexture' && !l.clear ? at + '|' : at; let png = done.get(key);
      if (!png) { try { const d = await window.api.read(`materials/${at}.vtf`); if (!d) throw new Error(); const { v: q, rgba } = await wholeOf(d), g = q.mips[0]; if (!done.has(at)) { const whole = await pngOf(rgba, g.width, g.height, false); done.set(at, whole); await put(`textures/${at}.png`, whole); } png = key === at ? done.get(at)! : await pngOf(rgba, g.width, g.height, true); done.set(key, png); } catch { missing++; continue; } }
      if (k === '$basetexture') l.png = png; else if (k === '$bumpmap') l.relief = png;
    }
  }
  step('Writing the Blender file…'); for (const n of names) looks.push(look.get(n) ?? { name: last(n), png: null });
  const bones = jointsOf(f.main.mdl), list = takesOf(f.main), still = new DataView(f.main.mdl.buffer, f.main.mdl.byteOffset).getInt32(152, true) & 0x10, clips: GlbClip[] = [];
  if (!still) for (const s of sequencesOf(f.main.mdl)) { const t = list[s.take]; if (!t || s.adds || t.adds || t.frames * bones.length > 200000) continue; const frames = Array.from({ length: t.frames }, (_, k) => t.frame(k)).filter((x) => x !== null); if (frames.length) clips.push({ name: s.name, fps: t.fps, frames }); }
  const ref = mdl.skins[0] ?? []; await put(`${last(name)}.glb`, writeGLB(last(name), mdl.meshes.map((m, i) => ({ name: `${last(name)}_${i + 1}`, material: Math.max(0, m.material), pos: m.skin!.pos, nor: m.skin!.nor, uv: m.uv, index: m.index, bone: m.skin!.bone, weight: m.skin!.weight })), ref.length || looks.length ? looks : [], still ? null : bones, clips));
  const lost = [...src.lost, ...(missing ? [missing === 1 ? 'One texture or material is missing from the game.' : `${missing} textures or materials are missing from the game.`] : [])];
  ed.say(`Saved the files of ${last(name)}. ${lost.join(' ')}`.trim(), false, { name: 'Show in folder', run: () => void window.api.reveal(`${to}\\${last(name)}.glb`) }); return true;
}

export function ModelPage({ ed, path, front, ui }: { ed: Editor; ui: Ui; path: string; front: boolean }) {
  const name = path.slice(7, -4).toLowerCase(), age = useAge(), [res, setRes] = useState<ModelRes | null | undefined>(), [more, setMore] = useState<{ pieces: number; bones: number; surface: string } | null>(null), [anim, setAnim] = useState(''), [skin, setSkin] = useState(0), [busy, setBusy] = useState(''), [anims, setAnims] = useState<string[]>([]);
  useEffect(() => { let on = true; void ed.lib.animationsOf(name).then((l) => on && setAnims(l)); void ed.lib.loadModel(name).then((r) => on && setRes(r)); void filesFor(name).then((f) => { if (!on) return; const v = new DataView(f.main.mdl.buffer, f.main.mdl.byteOffset); let s = '', o = v.getInt32(308, true); while (o && f.main.mdl[o]) s += String.fromCharCode(f.main.mdl[o++]); setMore({ pieces: f.phy ? solidsOf(f.phy).solids.reduce((n, l) => n + l.length, 0) : 0, bones: v.getInt32(156, true), surface: s }); }, () => on && setMore(null)); return () => { on = false; }; }, [name, age]);
  const place = () => { ed.project.leave(); placeModel(ed, `models/${name}.mdl`); }, take = () => { setBusy('Reading…'); void decompile(ed, name, setBusy).catch((e) => ed.say('The model was not decompiled: ' + plain(e), true)).finally(() => setBusy('')); };
  useTools(ed, path, [{ id: 'place', name: 'Place', icon: MapPin, tip: 'Goes back to the map. The next click there puts this model down.', off: !res, run: place }, { id: 'decompile', name: 'Decompile', icon: PackageOpen, tip: 'Saves the model as files it can be changed in and made from again: one for Blender, the ones Valve’s model tool uses, and its textures as pictures.', off: !res?.mdl.meshes.length || !!busy, run: take }]);
  const m = res?.mdl, mats = res ? [...new Set(res.matNames(skin))] : [], tris = m ? m.meshes.reduce((n, g) => n + g.index.length / 3, 0) : 0;
  return <div className="matpage"><div className="line pad"><span className="grow path" title={name}>{name}</span><span role="status">{busy}</span></div>
    <div className="matbody"><Preview ed={ed} shape="model" model={anim ? `models/${name}.mdl|${anim}` : name} skin={skin} front={front} /><div className="matside"><div className="matform">
      <section><h3>Show</h3><div className="rows">
        <Row label="Animation" htmlFor="mdlanim"><Select id="mdlanim" disabled={!anims.length} value={anim} options={[['', 'Standing still'], ...anims.map((a) => [a, a] as [string, string])]} onChange={setAnim} /></Row>
        <Row label="Skin" htmlFor="mdlskin" tip="Some models come in several looks."><Select id="mdlskin" disabled={!m || m.skins.length < 2} value={String(skin)} options={Array.from({ length: Math.max(1, m?.skins.length ?? 1) }, (_, i) => [String(i), `Skin ${i}`])} onChange={(s) => setSkin(+s)} /></Row></div></section>
      <section><h3>Model</h3><div className="rows">
        <Row label="Size"><span>{m ? [0, 1, 2].map((i) => Math.round(m.max[i] - m.min[i])).join(' x ') + ' units' : res === null ? 'This model cannot be read.' : ''}</span></Row>
        <Row label="Triangles"><span>{m ? tris.toLocaleString() : ''}</span></Row>
        <Row label="Collision" tip="The solid pieces that things bump into. A model without any can be walked through."><span>{more ? (more.pieces ? (more.pieces === 1 ? 'One piece' : `${more.pieces} pieces`) : 'None') : ''}</span></Row>
        <Row label="Bones"><span>{more?.bones ?? ''}</span></Row><Row label="Made of" tip="Decides its weight, footsteps and bullet marks."><span>{more?.surface ?? ''}</span></Row></div></section>
      <section><h3>Materials</h3><div className="stack">{mats.length ? mats.map((t) => <button key={t} type="button" className="file" title={t} onClick={() => void ed.project.openAsset(`materials/${t}.vmt`)}><span>{last(t)}</span></button>) : <p className="none">None found.</p>}</div></section>
    </div></div></div></div>;
}

interface Read3 { shapes: Shape3[]; /** Pictures that came inside the file, by material. */ pics: Map<string, { rgba: Uint8Array; w: number; h: number }>; clear: Set<string> }
/** Reads a shape another program saved. What comes back is as large as the file says, with z up. */
async function readShape(file: string): Promise<Read3> {
  const b = await window.api.readShape(file), ext = /\.(\w+)$/.exec(file)?.[1].toLowerCase(); if (!b) throw new Error('This file cannot be read.'); const pics: Read3['pics'] = new Map(), clear = new Set<string>();
  if (ext === 'smd') { const { readSMD } = await import('../core/smd'); return { shapes: readSMD(new TextDecoder().decode(b)), pics, clear }; }
  const THREE = await import('three'), inside = ext === 'glb' ? splitGLB(b) : null, buf = (inside?.glb ?? b.slice()).buffer as ArrayBuffer; let root: import('three').Object3D;
  if (ext === 'obj') root = new (await import('three/examples/jsm/loaders/OBJLoader.js')).OBJLoader().parse(new TextDecoder().decode(b)); else if (ext === 'fbx') root = new (await import('three/examples/jsm/loaders/FBXLoader.js')).FBXLoader().parse(buf, ''); else root = (await new (await import('three/examples/jsm/loaders/GLTFLoader.js')).GLTFLoader().parseAsync(buf, '')).scene;
  root.updateMatrixWorld(true); const by = new Map<string, Shape3>(), v = new THREE.Vector3(), q = new THREE.Vector3(), flat = new THREE.Matrix3(), todo = new Map<string, import('three').Material>();
  root.traverse((o) => {
    const m = o as import('three').SkinnedMesh; if (!m.isMesh) return; let g = m.geometry; if (!g.getAttribute('position')) return; if (!g.getAttribute('normal')) { g = g.clone(); g.computeVertexNormals(); }
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), t = g.getAttribute('uv'), ix = g.index, count = ix ? ix.count : p.count, mats = Array.isArray(m.material) ? m.material : [m.material], groups = Array.isArray(m.material) && g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }], back = m.matrixWorld.determinant() < 0; flat.getNormalMatrix(m.matrixWorld);
    for (const k of groups) {
      const mt = mats[k.materialIndex ?? 0] ?? mats[0], id = mt?.name || 'material', s = by.get(id) ?? { mat: id, pos: [], nor: [], uv: [] }; by.set(id, s); if (mt) todo.set(id, mt);
      for (let i = k.start; i + 2 < Math.min(count, k.start + k.count); i += 3) for (const c of back ? [0, 2, 1] : [0, 1, 2]) { const a = ix ? ix.getX(i + c) : i + c; v.fromBufferAttribute(p, a); if (m.isSkinnedMesh) m.applyBoneTransform(a, v); v.applyMatrix4(m.matrixWorld); q.fromBufferAttribute(n, a).applyMatrix3(flat).normalize(); s.pos.push(v.x, v.y, v.z); s.nor.push(q.x, q.y, q.z); s.uv.push(t ? t.getX(a) : 0, t ? (ext === 'glb' ? t.getY(a) : 1 - t.getY(a)) : 0); }
    }
  });
  if (inside) for (const l of inside.looks) { if (l.clear) clear.add(l.name); if (!l.picture || !by.has(l.name)) continue; const img = await createImageBitmap(new Blob([l.picture as BlobPart], { type: l.type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(() => null); if (!img) continue; const [w, h] = [img.width, img.height].map((n) => Math.min(2048, 2 ** Math.max(2, Math.round(Math.log2(n))))), c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h); pics.set(l.name, { rgba: new Uint8Array(x.getImageData(0, 0, w, h).data.buffer), w, h }); }
  else for (const [id, mt] of todo) if (mt.transparent || mt.alphaTest) clear.add(id);
  return { shapes: [...by.values()].filter((s) => s.pos.length), pics, clear };
}
/** These formats say how long a unit is, so the shape comes out at its real size. */
const SCALE: Record<string, number> = { glb: 39.3701, fbx: 0.393701, obj: 1, smd: 1 };

export function MakeModel({ ed, ui, file: first, onClose }: { ed: Editor; ui: Ui; file?: string; onClose(): void }) {
  const [file, setFile] = useState(''), [read, setRead] = useState<Read3 | null>(null), [name, setName] = useState(`${homeOf(ed)}/`), [scale, setScale] = useState(1), [up, setUp] = useState<'y' | 'z'>('y'), [hit, setHit] = useState<Hit>('hull'), [surface, setSurface] = useState('metal'), [pics, setPics] = useState<Record<string, string>>({}), [bad, setBad] = useState(''), [busy, setBusy] = useState(false);
  const load = async (f: string) => { setBusy(true); setBad(''); try { const r = await readShape(f), ext = /\.(\w+)$/.exec(f)![1].toLowerCase(); if (!r.shapes.length) throw new Error('This file has no shape in it.'); setRead(r); setFile(f); setPics({}); setScale(SCALE[ext] ?? 1); setUp(ext === 'smd' ? 'z' : 'y'); if (/\/$/.test(name) || !name) setName(name + cleanName(last(f.replace(/\\/g, '/')).replace(/\.\w+$/, ''))); } catch (e) { setBad(plain(e)); } finally { setBusy(false); } };
  useEffect(() => { void surfacesOf(); if (first) void load(first); }, []);
  const shapes = useMemo(() => read?.shapes.map((s) => { const go = (l: number[], k: number) => { const o = new Array<number>(l.length); for (let i = 0; i < l.length; i += 3) { o[i] = l[i] * k; o[i + 1] = (up === 'y' ? -l[i + 2] : l[i + 1]) * k; o[i + 2] = (up === 'y' ? l[i + 1] : l[i + 2]) * k; } return o; }; return { ...s, pos: go(s.pos, scale), nor: go(s.nor, 1) }; }) ?? [], [read, scale, up]);
  const size = shapes.length ? sizeOf(shapes).size : null, parts = useMemo(() => (shapes.length && hit === 'parts' ? islands(shapes).length : 0), [shapes, hit]), to = cleanName(name), good = !!read && !!to && !/\/$/.test(name.trim()) && scale > 0;
  const go = async () => {
    setBusy(true); setBad('');
    try {
      const names = new Map<string, string>(), files: ModelJob['files'] = {}; for (const s of shapes) { const b = cleanName(last(s.mat.replace(/\\/g, '/'))).replace(/\//g, '_') || 'material'; let n = b; for (let i = 2; [...names.values()].includes(n); i++) n = `${b}_${i}`; names.set(s.mat, n); }
      for (const [mat, n] of names) {
        const at = `models/${to}/${n}`, own = pics[mat], q = own ? await pixelsOf(own) : read!.pics.get(mat); let extra = '', tex = 'dev/dev_measuregeneric01b';
        if (q) { const t = getTexture(q.rgba, q.w, q.h); tex = at; if (read!.clear.has(mat) && t.clear) extra = '\t"$translucent" "1"\r\n'; files[`materials/${at}.vtf`] = writeVTF(t); }
        files[`materials/${at}.vmt`] = `"VertexLitGeneric"\r\n{\r\n\t"$basetexture" "${tex}"\r\n\t"$surfaceprop" "${surface.replace(/[^\w.-]/g, '') || 'default'}"\r\n${extra}}\r\n`;
      }
      await window.api.makeModel({ name: to, ...toSource(shapes, hit, (m) => names.get(m)!), surface, files }); onClose(); await ed.project.openAsset(`models/${to}.mdl`);
    } catch (e) { setBad(plain(e)); setBusy(false); }
  };
  return <Dialog title="New model" onClose={onClose} foot={<><span className="grow bad" role="alert">{bad}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good || busy} onClick={() => void go()}>{busy && read ? 'Making model…' : 'Make model'}</Button></>}><div className="rows">
    <Row label="File" tip="A 3D file saved by Blender or another program. Mallet reads glb, fbx, obj and smd files."><span className="grow path" title={file}>{file ? last(file.replace(/\\/g, '/')) : 'None'}</span><Button disabled={busy} onClick={() => void window.api.pickShape().then((f) => { if (f) void load(f); })}>Choose…</Button></Row>
    <Row label="Name" htmlFor="mdlname" tip="The folder and name inside the models folder."><input id="mdlname" value={name} onChange={(e) => setName(e.target.value)} /></Row>
    <Row label="Scale" htmlFor="mdlscale" tip="How many units one step in the file becomes. A player is 72 units tall."><Num id="mdlscale" disabled={!read} value={Math.round(scale * 10000) / 10000} min={0.0001} step={0.1} onCommit={setScale} /><span className="none nowrap">{size ? size.map((x) => Math.round(x * 10) / 10).join(' x ') + ' units' : ''}</span></Row>
    <Row label="Up" htmlFor="mdlup" tip="Which way is up in the file. Change this if the model lies on its side."><Select id="mdlup" disabled={!read} value={up} options={[['y', 'Y'], ['z', 'Z']]} onChange={(s) => setUp(s as 'y' | 'z')} /></Row>
    <Row label="Collision" htmlFor="mdlhit" tip="What things bump into. One shape wraps the whole model and fills its dents. One for each part keeps the gaps between parts that do not touch."><Select id="mdlhit" value={hit} options={[['none', 'None'], ['box', 'Box'], ['hull', 'One shape'], ['parts', 'One for each part']]} onChange={(s) => setHit(s as Hit)} /></Row>
    <Row label="Made of" htmlFor="mdlsurf" tip="Decides its weight, footsteps and bullet marks."><Combo id="mdlsurf" value={surface} options={() => surfaces.names} onCommit={(s) => setSurface(s.trim() || 'default')} /></Row>
    {shapes.map((s) => <Row key={s.mat} label={s.mat} tip="The picture on this part of the model."><span className="grow path">{pics[s.mat] ? last(pics[s.mat].replace(/\\/g, '/')) : read!.pics.has(s.mat) ? 'From the file' : 'None'}</span><Button onClick={() => void window.api.pickPicture().then((f) => { if (f) setPics((p) => ({ ...p, [s.mat]: f })); })}>Choose…</Button></Row>)}
  </div>{parts > MOST_PARTS && <p className="warn">{`This model has ${parts} separate parts, which is more than the game can handle. It will get one shape.`}</p>}</Dialog>;
}
