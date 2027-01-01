import { lazy, memo, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Brush, Copy, FolderOpen, Image as Picture, ImageDown, ImageUp, Redo2, Undo2, X } from 'lucide-react';
import type { Asset } from '../api';
import { colorIn, colorOut, openVMT, setShader, setValues, valueOf } from '../core/vmtedit';
import { texPath } from '../core/vmt';
import { FMT, isBlock, readVTF, toRGBA, unblock, type Vtf } from '../core/vtf';
import { FLAG, getTexture, withFlags, writeVTF } from '../core/vtfwrite';
import { NO_MAP } from '../script/check';
import type { Editor } from '../view/editor';
import type { Mat } from '../view/library';
import type { Ui } from './commands';
import { ColorPick } from './color';
import { Button, Combo, Dialog, Field, IconButton, Num, Row, Segment, Select, Toggle } from './kit';
import { type FileTool, useTools } from './filetools';
import { ModelPage } from './model';
import { Preview, type Shape } from './preview';

const Code = lazy(() => import('./code'));
export const plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
const on = (v: string | undefined) => v !== undefined && parseFloat(v) !== 0;
const SHADERS: [string, string][] = [['lightmappedgeneric', 'Brushes'], ['vertexlitgeneric', 'Models'], ['unlitgeneric', 'Without light'], ['worldvertextransition', 'Blend of two textures'], ['decalmodulate', 'Decal'], ['refract', 'Glass that bends light'], ['water', 'Water']];
const CASE: Record<string, string> = { lightmappedgeneric: 'LightmappedGeneric', vertexlitgeneric: 'VertexLitGeneric', unlitgeneric: 'UnlitGeneric', worldvertextransition: 'WorldVertexTransition', decalmodulate: 'DecalModulate', refract: 'Refract', water: 'Water' };
/** A picture file as pixels, in sizes the game can use. */
export async function pixelsOf(file: string) {
  const b = await window.api.readPicture(file); if (!b) throw new Error('This picture cannot be read.');
  const m = await createImageBitmap(new Blob([b as BlobPart]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), [w, h] = [m.width, m.height].map((n) => Math.min(4096, 2 ** Math.max(2, Math.round(Math.log2(n))))), c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true })!;
  x.imageSmoothingQuality = 'high'; x.drawImage(m, 0, 0, w, h); m.close(); return { rgba: new Uint8Array(x.getImageData(0, 0, w, h).data.buffer), w, h };
}
const cleaned = (s: string) => s.toLowerCase().replace(/\\/g, '/').replace(/\.(vmt|vtf)$/, '').replace(/^materials\//, '').replace(/[^a-z0-9_\-/.]+/g, '_').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
export const homeOf = (ed: Editor) => (ed.project.info ? cleaned(ed.project.info.name) || 'custom' : 'custom');

/** Asks for a name, then writes a material or texture under it: a copy, or a new one made from a picture. */
export function MakeMaterial({ ed, from, onClose }: { ed: Editor; from?: { path: string; body: string | Uint8Array } | null; onClose(): void }) {
  const ext = from ? /\.\w+$/.exec(from.path)![0].toLowerCase() : '.vmt', [name, setName] = useState(from ? `${homeOf(ed)}/${cleaned(from.path).split('/').pop()}` : `${homeOf(ed)}/`), [pic, setPic] = useState<string | null>(null), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), box = useRef<HTMLInputElement>(null), to = cleaned(name), good = !!to && !/\/$/.test(name.trim());
  useEffect(() => { const b = box.current!; b.focus(); b.setSelectionRange(name.lastIndexOf('/') + 1, name.length); }, []);
  const go = async () => {
    setBusy(true); setBad('');
    try {
      if (from) await window.api.writeAsset(`materials/${to}${ext}`, from.body, true); else {
        let clear = false; if (pic) { const p = await pixelsOf(pic), t = getTexture(p.rgba, p.w, p.h); clear = t.clear; await window.api.writeAsset(`materials/${to}.vtf`, writeVTF(t), true); }
        await window.api.writeAsset(`materials/${to}.vmt`, `"LightmappedGeneric"\r\n{\r\n\t"$basetexture" "${pic ? to : 'dev/dev_measuregeneric01b'}"\r\n${clear ? '\t"$translucent" "1"\r\n' : ''}}\r\n`, true);
      }
      onClose(); await ed.project.openAsset(`materials/${to}${ext}`);
    } catch (e) { setBad(plain(e)); setBusy(false); }
  };
  return <Dialog title={from ? 'Make a copy' : 'New material'} onClose={onClose} foot={<><span className="grow bad" role="alert">{bad}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good || busy} onClick={() => void go()}>{from ? 'Make copy' : 'Make material'}</Button></>}><div className="rows">
    <Row label="Name" htmlFor="matname" tip="The folder and name inside the materials folder."><input id="matname" ref={box} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && good && !busy) { e.preventDefault(); void go(); } }} /></Row>
    {!from && <Row label="Picture" tip="Becomes the material's texture. You can also choose one later."><span className="grow path" title={pic ?? undefined}>{pic?.split(/[\\/]/).pop() ?? 'None'}</span><Button onClick={() => void window.api.pickPicture().then((f) => { if (!f) return; setPic(f); if (/\/$/.test(name) || !name) setName(name + cleaned(f.split(/[\\/]/).pop()!.replace(/\.\w+$/, ''))); })}>Choose…</Button></Row>}
  </div></Dialog>;
}

const SHAPES: [Shape, string][] = [['sphere', 'Sphere'], ['cube', 'Cube'], ['flat', 'Flat'], ['model', 'Model']];
const lastModel = { name: '' };
/** Goes up each time a file of the game or the project changes, once the textures were let go. */
export function useAge() { const [n, set] = useState(0); useEffect(() => { let t = 0; const f = () => { clearTimeout(t); t = window.setTimeout(() => set((x) => x + 1), 120); }, a = window.api.onGameFiles(f), b = window.api.onProject(f); return () => { clearTimeout(t); a(); b(); }; }, []); return n; }

interface PageProps { ed: Editor; ui: Ui; path: string; text: string | null; locked?: boolean; front: boolean; turn: number }
export const AssetPage = memo(function AssetPage(p: PageProps) { return /\.mdl$/i.test(p.path) ? <ModelPage ed={p.ed} ui={p.ui} path={p.path} front={p.front} /> : /\.vtf$/i.test(p.path) ? <TexturePage {...p} /> : <MaterialPage {...p} />; }, (a, b) => a.path === b.path && a.text === b.text && a.locked === b.locked && a.front === b.front && a.turn === b.turn);

/** What a material is shown on. It sits in the corner of the preview, where the map's views have theirs. */
function ShapePick({ ui, shape, setShape, model, setModel, picture }: { ui: Ui; shape: string; setShape(s: string): void; model: string; setModel(m: string): void; /** The plain picture can be shown too. */ picture?: boolean }) {
  const pick = () => ui.open({ id: 'models', arg: { value: model, onPick: (m: string) => { lastModel.name = m; setModel(m); setShape('model'); } } });
  return <div className="viewpick shapepick"><Select aria-label="Show on" title="What the preview shows it on." value={shape} options={picture ? [['picture', 'Picture'], ...SHAPES] : SHAPES} onChange={(s) => { if (s === 'model' && !model) pick(); else setShape(s); }} />{shape === 'model' && <Button title={model} onClick={pick}>Change model…</Button>}</div>;
}
/** The tool that every material and texture has. */
const copyTool = (off: boolean, run: () => void): FileTool => ({ id: 'copy', name: 'Copy', icon: Copy, tip: 'Saves a copy under a name of your own and opens it.', off, run });

function MaterialPage({ ed, ui, path, text, locked, front, turn }: PageProps) {
  const p = ed.project, name = path.slice(10, -4).toLowerCase(), age = useAge(), [side, setSide] = useState<'form' | 'text'>('form'), [model, setModel] = useState(lastModel.name), [mat, setMat] = useState<Mat | null>(null), [copy, setCopy] = useState(false), past = useRef<{ back: string[]; fwd: string[]; at: number }>({ back: [], fwd: [], at: 0 });
  const [shape, setShape] = useState<Shape>(/^(decals|signage|overlays|vgui)\//.test(name) ? 'flat' : 'sphere');
  const file = text === null ? null : openVMT(text), ref = useRef(text); ref.current = text;
  // Waits for a short pause in the typing, and keeps the last good look while the text is half written.
  useEffect(() => { if (text === null || !openVMT(text)) return; const t = window.setTimeout(() => setMat(ed.lib.trial(name, text)), mat ? 90 : 0); return () => clearTimeout(t); }, [text, age]);
  useEffect(() => () => ed.lib.dropTrial(name), []);
  const put = (t: string) => { const s = ref.current; if (s === null || t === s) return; const h = past.current, now = performance.now(); if (now - h.at > 600) { h.back.push(s); if (h.back.length > 200) h.back.shift(); } h.at = now; h.fwd = []; p.type(path, t); };
  const step = (redo: boolean) => { const h = past.current, x = (redo ? h.fwd : h.back).pop(); if (x === undefined || ref.current === null) return; (redo ? h.back : h.fwd).push(ref.current); h.at = 0; p.type(path, x); };
  const set = (...l: [string, string | null][]) => { if (ref.current !== null) put(setValues(ref.current, l)); };
  useEffect(() => {
    if (!front || locked) return;
    const f = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (!e.ctrlKey || e.altKey || !/^Key[ZY]$/.test(e.code) || t.closest?.('input:not([type=checkbox]), textarea, .code, dialog')) return; e.preventDefault(); e.stopImmediatePropagation(); step(e.code === 'KeyY' || e.shiftKey); };
    window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true);
  }, [front, locked]);
  useTools(ed, path, [{ id: 'use', name: 'Use', icon: Brush, tip: 'Goes back to the map with this material in hand. Click faces to put it on them.', run: () => { p.leave(); ed.useMaterial(name); ed.setTool('face'); } },
    { id: 'undo', name: 'Undo', icon: Undo2, tip: 'Takes back the last change to this material.', keys: 'Ctrl+Z', off: !!locked || !past.current.back.length, run: () => step(false) }, { id: 'redo', name: 'Redo', icon: Redo2, tip: 'Brings back what was undone.', keys: 'Ctrl+Y', off: !!locked || !past.current.fwd.length, run: () => step(true) }, copyTool(text === null, () => setCopy(true))]);
  if (text === null) return <p className="none pad">Loading…</p>;
  return <div className="matpage"><div className="line pad"><span className="grow path" title={name}>{name}</span>
    {locked && <Button icon={Copy} kind="primary" title="This material comes with the game or a compiled map, so it can only be read. A copy can be changed." onClick={() => setCopy(true)}>Make a copy to edit…</Button>}</div>
    <div className="matbody"><div className="matview"><Preview ed={ed} mat={mat} name={name} shape={shape} model={model} front={front} /><ShapePick ui={ui} shape={shape} setShape={(s) => setShape(s as Shape)} model={model} setModel={setModel} /></div>
      <div className="matside"><div className="line pad"><Segment<'form' | 'text'> label="Show" value={side} options={[['form', 'Settings'], ['text', 'Text']]} onChange={setSide} /></div>
        {side === 'text' ? <Suspense fallback={<p className="none pad">Loading…</p>}><Code value={text} onChange={put} info={NO_MAP} path={name.split('/').pop() + '.vmt'} plain locked={locked ? 'This material can only be read. Make a copy to edit it.' : undefined} turn={turn} front={front} onEntity={() => {}} onOpen={() => {}} /></Suspense>
          : !file ? <p className="bad pad">The text has a mistake, such as a missing bracket or quote.</p> : file.shader.toLowerCase() === 'patch' ? <Patch ed={ed} text={text} /> : <Form ed={ed} ui={ui} text={text} name={name} off={!!locked} set={set} shader={(s) => put(setShader(text, s))} />}
      </div></div>{copy && <MakeMaterial ed={ed} from={{ path, body: text }} onClose={() => setCopy(false)} />}</div>;
}
/** A patch only changes a few things in another material, so its settings are in that one and in the text. */
function Patch({ ed, text }: { ed: Editor; text: string }) {
  const inc = valueOf(text, 'include')?.replace(/\\/g, '/').toLowerCase();
  return <div className="rows pad"><Row label="Changes" tip="This material is a patch. It takes everything from this other material, and its text says what is different."><span className="grow path" title={inc}>{inc ?? 'None'}</span><Button icon={FolderOpen} disabled={!inc} onClick={() => void ed.project.openAsset(inc!)}>Open</Button></Row></div>;
}

export const surfaces = { list: null as Promise<string[]> | null, names: [] as string[] };
/** What the game knows things to be made of, for their footsteps, bullet marks and weight. */
export function surfacesOf() {
  return surfaces.list ??= (async () => { const rd = async (f: string) => { const b = await window.api.read(f).catch(() => null); return b ? new TextDecoder('latin1').decode(b) : ''; }, all = await Promise.all(['surfaceproperties', 'surfaceproperties_hl2', 'surfaceproperties_portal', 'surfaceproperties_portal2', 'surfaceproperties_paint'].map((f) => rd(`scripts/${f}.txt`))), s = new Set<string>(); for (const t of all) { let deep = 0; for (const m of t.replace(/\/\/.*/g, '').matchAll(/"([^"]*)"|([{}])/g)) { if (m[2] === '{') deep++; else if (m[2] === '}') deep--; else if (!deep && m[1]) s.add(m[1].toLowerCase()); } } return surfaces.names = [...s].sort(); })();
}

function Form({ ed, ui, text, name, off, set, shader }: { ed: Editor; ui: Ui; text: string; name: string; off: boolean; set(...l: [string, string | null][]): void; shader(s: string): void }) {
  useEffect(() => { void surfacesOf(); }, []);
  const file = openVMT(text)!, v = useMemo(() => { const m = new Map<string, string>(); for (const x of [...file.ours, ...file.values]) if (!m.has(x.key.toLowerCase())) m.set(x.key.toLowerCase(), x.value); return m; }, [text]), g = (k: string) => v.get(k), sh = file.shader.toLowerCase(), model = sh === 'vertexlitgeneric', ids = 'vmt-';
  const num = (k: string, def: number, o: { min?: number; max?: number; step?: number; off?: boolean; label: string }) => <Num id={ids + k} aria-label={o.label} disabled={off || o.off} value={(() => { const n = parseFloat(g(k) ?? ''); return Number.isFinite(n) ? n : def; })()} min={o.min} max={o.max} step={o.step ?? 0.1} onCommit={(n) => set([k, n === def && g(k) === undefined ? null : String(Math.round(n * 10000) / 10000)])} />;
  const color = (k: string, label: string, gone = false) => { const c = colorIn(g(k)) ?? [1, 1, 1]; return <fieldset className="bare" disabled={off || gone}><ColorPick ed={ed} name={k} label={label} value={c.join(' ')} unit={1} onCommit={(s) => { const q = s.split(' ').map(Number); set([k, q.every((x) => x === 1) && g(k) === undefined ? null : colorOut(q)]); }} /></fieldset>; };
  const tick = (k: string, label: string, tip: string, gone = false) => <Toggle on={on(g(k))} tip={tip} disabled={off || gone} onClick={() => set([k, on(g(k)) ? null : '1'])}>{label}</Toggle>;
  /** A box for the name of a picture, which can also be made from a file. */
  const tex = (k: string, label: string, tip: string, relief = false, gone = false): ReactNode => <Row label={label} tip={tip} htmlFor={ids + k}>
    <Field id={ids + k} value={g(k) ?? ''} disabled={off || gone} onCommit={(s) => set([k, s.trim() ? texPath(s.trim()) : null])} />
    <IconButton icon={Picture} label={`Take the ${label.toLowerCase()} of another material`} disabled={off || gone} onClick={() => ui.open({ id: 'materials', arg: { value: name, onPick: (m: string) => void window.api.asset(`materials/${m}.vmt`).then((a) => { const t = a && valueOf(new TextDecoder('latin1').decode(a.data), k); if (t) set([k, texPath(t)]); else ed.say('That material does not have one.', true); }) } })} />
    <IconButton icon={ImageUp} label="Use a picture from this computer" disabled={off || gone} onClick={() => void addPicture(k, relief)} />
    <IconButton icon={FolderOpen} label="Open the texture" disabled={!g(k) || /^(env_cubemap|_rt_)/i.test(g(k)!)} onClick={() => void ed.project.openAsset(`materials/${texPath(g(k)!)}.vtf`)} /></Row>;
  const addPicture = async (k: string, relief: boolean) => {
    const f = await window.api.pickPicture(); if (!f) return;
    try { const q = await pixelsOf(f), dir = name.split('/').slice(0, -1).join('/'), base = cleaned(f.split(/[\\/]/).pop()!.replace(/\.\w+$/, '')) || 'texture', t = getTexture(q.rgba, q.w, q.h), body = writeVTF(t, { flags: relief ? FLAG.normal : 0 }); let to = dir ? `${dir}/${base}` : base; for (let i = 2; await window.api.asset(`materials/${to}.vtf`).catch(() => null); i++) to = `${dir ? dir + '/' : ''}${base}_${i}`; await window.api.writeAsset(`materials/${to}.vtf`, body, true); set([k, to]); } catch (e) { ed.say('The picture was not added: ' + plain(e), true); }
  };
  const clear = on(g('$additive')) ? 'add' : on(g('$translucent')) ? 'glass' : on(g('$alphatest')) ? 'cut' : 'solid', mask = g('$envmapmask') ? 'own' : on(g('$normalmapalphaenvmapmask')) ? 'bump' : on(g('$basealphaenvmapmask')) ? 'base' : 'all', shiny = !!g('$envmap'), tint = model || g('$color2') ? '$color2' : '$color';
  return <div className="matform">
    <section><h3>Surface</h3><div className="rows">
      <Row label="Used on" tip="The shader. Brushes and models need different ones, and a material with the wrong one looks broken in the game." htmlFor={ids + 'shader'}><Select id={ids + 'shader'} disabled={off} value={sh} options={SHADERS.some(([k]) => k === sh) ? SHADERS : [[sh, file.shader], ...SHADERS]} onChange={(s) => shader(CASE[s] ?? s)} /></Row>
      {tex('$basetexture', 'Texture', 'The picture on the surface.')}
      {sh === 'worldvertextransition' && tex('$basetexture2', 'Second texture', 'The picture that terrain blends into.')}
      <Row label="Tint" tip="Colors the whole texture.">{color(tint, 'Tint')}<IconButton icon={X} label="Remove the tint" disabled={off || g(tint) === undefined} onClick={() => set([tint, null])} /></Row>
      <Row label="Made of" tip="Decides footsteps, bullet marks and how things slide on it." htmlFor={ids + '$surfaceprop'}><Combo id={ids + '$surfaceprop'} disabled={off} value={g('$surfaceprop') ?? ''} options={() => surfaces.names} onCommit={(s) => set(['$surfaceprop', s.trim() || null])} /></Row>
    </div></section>
    <section><h3>See-through</h3><div className="rows">
      <Row label="Kind" tip="Cut out drops every point that is not solid enough, as for a grate. See-through fades smoothly, as for glass. Light only adds to what is behind it." htmlFor={ids + 'clear'}><Select id={ids + 'clear'} disabled={off} value={clear} options={[['solid', 'Solid'], ['cut', 'Cut out'], ['glass', 'See-through'], ['add', 'Light']]} onChange={(k) => set(['$alphatest', k === 'cut' ? '1' : null], ['$translucent', k === 'glass' ? '1' : null], ['$additive', k === 'add' ? '1' : null])} /></Row>
      <Row label="Cut off below" tip="How solid a point has to be to show." htmlFor={ids + '$alphatestreference'}>{num('$alphatestreference', 0.5, { min: 0, max: 1, step: 0.05, off: clear !== 'cut', label: 'Cut off below' })}</Row>
      <Row label="Opacity" tip="Fades the whole surface. 1 is solid." htmlFor={ids + '$alpha'}>{num('$alpha', 1, { min: 0, max: 1, step: 0.05, label: 'Opacity' })}</Row>
      <Row label="Sides">{tick('$nocull', 'Show the back too', 'Draws the surface from behind as well. Without this it can only be seen from the front.')}</Row>
    </div></section>
    <section><h3>Relief and shine</h3><div className="rows">
      {tex('$bumpmap', 'Normal map', 'A picture that makes light fall on the surface as if it had bumps.', true)}
      <Row label="Reflections">{<Toggle on={shiny} tip="Reflects the room, as the nearest env_cubemap in the map sees it." disabled={off} onClick={() => set(...(shiny ? [['$envmap', null], ['$envmaptint', null]] : [['$envmap', 'env_cubemap'], ['$envmaptint', '[0.3 0.3 0.3]']]) as [string, string | null][])}>Reflect the room</Toggle>}</Row>
      <Row label="Strength" tip="How strong the reflection is, and its color.">{color('$envmaptint', 'Reflection', !shiny)}</Row>
      <Row label="Where" tip="Which parts reflect." htmlFor={ids + 'mask'}><Select id={ids + 'mask'} disabled={off || !shiny} value={mask} options={[['all', 'Everywhere'], ['bump', "Normal map's alpha"], ['base', "Texture's alpha, turned round"], ['own', 'A mask picture']]} onChange={(k) => set(['$normalmapalphaenvmapmask', k === 'bump' ? '1' : null], ['$basealphaenvmapmask', k === 'base' ? '1' : null], ['$envmapmask', k === 'own' ? g('$envmapmask') ?? g('$basetexture') ?? name : null])} /></Row>
      {mask === 'own' && tex('$envmapmask', 'Mask picture', 'Bright parts of this picture reflect and dark parts do not.')}
      {model && <><Row label="Highlights">{tick('$phong', 'Shine under lights', 'Adds bright spots where a light is mirrored. The normal map’s alpha says where.')}</Row>
        <Row label="Highlight gain" tip="How bright the spots are." htmlFor={ids + '$phongboost'}>{num('$phongboost', 1, { min: 0, step: 0.5, off: !on(g('$phong')), label: 'Highlight gain' })}</Row>
        <Row label="Sharpness" tip="Higher numbers make the spots smaller and sharper." htmlFor={ids + '$phongexponent'}>{num('$phongexponent', 5, { min: 1, max: 255, step: 5, off: !on(g('$phong')), label: 'Highlight sharpness' })}</Row></>}
    </div></section>
    <section><h3>Glow</h3><div className="rows">
      <Row label="Glow">{tick('$selfillum', 'Glow in the dark', "Parts of the texture ignore the light in the room. The texture's alpha says which, unless there is a mask.")}</Row>
      {tex('$selfillummask', 'Glow mask', 'Bright parts of this picture glow.', false, !on(g('$selfillum')))}
      <Row label="Glow color">{color('$selfillumtint', 'Glow', !on(g('$selfillum')))}</Row>
    </div></section>
    <section><h3>Detail</h3><div className="rows">
      {tex('$detail', 'Detail texture', 'A fine pattern over the texture, so that it stays sharp from up close.')}
      <Row label="Repeats" tip="How many times the pattern fits in the texture." htmlFor={ids + '$detailscale'}>{num('$detailscale', 4, { min: 0, step: 1, off: !g('$detail'), label: 'Detail repeats' })}</Row>
      <Row label="Strength" tip="How much of the pattern shows." htmlFor={ids + '$detailblendfactor'}>{num('$detailblendfactor', 1, { min: 0, max: 1, step: 0.1, off: !g('$detail'), label: 'Detail strength' })}</Row>
    </div></section>
  </div>;
}

const FORMATS = Object.fromEntries(Object.entries(FMT).map(([k, v]) => [v, k])) as Record<number, string>;
const TICKS: [number, string, string][] = [[FLAG.clampS, 'Do not repeat sideways', 'Stretches the last pixels out to the sides instead of starting over.'], [FLAG.clampT, 'Do not repeat up and down', 'Stretches the last pixels up and down instead of starting over.'], [FLAG.point, 'Hard pixels', 'Shows every pixel as a sharp square instead of smoothing between them.'], [FLAG.normal, 'Normal map', 'Says that the picture holds directions instead of colors.'], [FLAG.noLod, 'Always full size', 'Keeps the full picture on computers with low texture settings. Use it for signs with text.']];
/** One frame of a texture as plain pixels, at its full size. */
export async function wholeOf(data: Uint8Array, frame = 0): Promise<{ v: Vtf; rgba: Uint8Array }> { const v = await readVTF(data, 16384, (d, m) => window.api.inflate(d, m), frame), m = v.mips[0]; return { v, rgba: isBlock(v.format) ? unblock(m, v.format) : toRGBA(m, v.format) }; }
function TexturePage({ ed, ui, path, locked, front }: PageProps) {
  const name = path.slice(10, -4).toLowerCase(), age = useAge(), [file, setFile] = useState<Asset | null>(null), [img, setImg] = useState<{ v: Vtf; rgba: Uint8Array } | null>(null), [bad, setBad] = useState(''), [shape, setShape] = useState<string>('picture'), [model, setModel] = useState(lastModel.name), [mat, setMat] = useState<Mat | null>(null), [frame, setFrame] = useState(0), [chan, setChan] = useState<'all' | 'rgb' | 'a'>('all'), [copy, setCopy] = useState(false), [busy, setBusy] = useState(false), c = useRef<HTMLCanvasElement>(null);
  useEffect(() => { let live = true; void window.api.asset(path).then((a) => { if (!live) return; if (!a) { setBad('This texture is missing.'); return; } setBad(''); setFile(a); }, (e) => live && setBad(plain(e))); return () => { live = false; }; }, [path, age]);
  useEffect(() => { if (!file) return; let live = true; void wholeOf(file.data, frame).then((r) => live && setImg(r), (e) => live && setBad('This texture cannot be read: ' + plain(e))); return () => { live = false; }; }, [file, frame]);
  useEffect(() => { if (!img || shape === 'picture') return; setMat(ed.lib.trial('vtf:' + name, `"VertexLitGeneric" { "$basetexture" "${name}"${img.v.flags & (FLAG.alpha | FLAG.oneBit) ? ' "$translucent" "1"' : ''} }`)); }, [img, shape === 'picture']);
  useEffect(() => () => ed.lib.dropTrial('vtf:' + name), []);
  useEffect(() => { const x = c.current?.getContext('2d'), m = img?.v.mips[0]; if (!x || !m) return; const d = new ImageData(m.width, m.height), s = img!.rgba; d.data.set(s); if (chan !== 'all') for (let i = 0; i < d.data.length; i += 4) { if (chan === 'a') d.data[i] = d.data[i + 1] = d.data[i + 2] = s[i + 3]; d.data[i + 3] = 255; } c.current!.width = m.width; c.current!.height = m.height; x.putImageData(d, 0, 0); }, [img, chan, shape]);
  const v = img?.v, cube = !!v && !!(v.flags & FLAG.cube), several = !!v && (v.frames > 1 || cube), off = !!locked || busy || !v;
  const write = async (b: Uint8Array) => { setBusy(true); try { await window.api.writeAsset(path, b); setFrame(0); } catch (e) { ed.say('The texture was not saved: ' + plain(e), true); } finally { setBusy(false); } };
  const full = !!v && !isBlock(v.format), why = several ? 'This texture has several pictures in it, and Mallet can only write one.' : undefined;
  const replace = async () => { const f = await window.api.pickPicture(); if (!f) return; try { const q = await pixelsOf(f); await write(writeVTF(getTexture(q.rgba, q.w, q.h), { full, flags: v!.flags })); } catch (e) { ed.say('The picture was not used: ' + plain(e), true); } };
  const save = async () => { try { const m = img!.v.mips[0], o = new OffscreenCanvas(m.width, m.height), d = new ImageData(m.width, m.height); d.data.set(img!.rgba); o.getContext('2d')!.putImageData(d, 0, 0); const f = await window.api.savePng(name.split('/').pop() + '.png', new Uint8Array(await (await o.convertToBlob({ type: 'image/png' })).arrayBuffer())); if (f) ed.say(`Saved ${f.split(/[\\/]/).pop()}.`); } catch (e) { ed.say('The picture was not saved: ' + plain(e), true); } };
  useTools(ed, path, [{ id: 'replace', name: 'Replace', icon: ImageUp, tip: why ?? (locked ? 'This texture can only be read. Make a copy to change it.' : 'Puts a picture from this computer in its place. The texture keeps its name and settings.'), off: off || several, run: () => void replace() }, { id: 'png', name: 'Save PNG', icon: ImageDown, tip: 'Saves the picture as a PNG file, for a program such as Photoshop or Paint.', off: !img, run: () => void save() }, copyTool(!file, () => setCopy(true))]);
  return <div className="matpage"><div className="line pad"><span className="grow path" title={name}>{name}</span>
    {locked && <Button icon={Copy} kind="primary" disabled={!file} title="This texture comes with the game or a compiled map, so it can only be read. A copy can be changed." onClick={() => setCopy(true)}>Make a copy to edit…</Button>}</div>
    <div className="matbody"><div className="matview">{shape === 'picture' ? <div className="texview">{bad ? <p className="bad">{bad}</p> : <canvas ref={c} aria-label={name} />}</div> : <Preview ed={ed} mat={mat} name={name} shape={shape as Shape} model={model} front={front} />}<ShapePick ui={ui} shape={shape} setShape={setShape} model={model} setModel={setModel} picture /></div>
      <div className="matside"><div className="matform">
        <section><h3>Picture</h3><div className="rows">
          <Row label="Size"><span>{v ? `${v.width} x ${v.height} pixels` : ''}</span></Row><Row label="File"><span>{file ? `${Math.max(1, Math.round(file.data.length / 1024)).toLocaleString()} KB` : ''}</span></Row>
          <Row label="Show"><Segment<'all' | 'rgb' | 'a'> label="Channels" value={chan} options={[['all', 'Picture'], ['rgb', 'Solid'], ['a', 'Alpha']]} tips={{ all: 'The picture with its see-through parts.', rgb: 'The colors alone, as if nothing was see-through.', a: 'How solid each point is, from black to white. Materials also use this for shine or glow.' }} onChange={setChan} /></Row>
          <Row label="Frame" htmlFor="vtfframe" tip="An animated texture has several pictures that play one after another."><Num id="vtfframe" disabled={!v || v.frames < 2} value={frame + 1} min={1} max={v?.frames ?? 1} onCommit={(n) => setFrame(Math.max(0, Math.round(n) - 1))} /><span className="none nowrap">{`of ${v?.frames ?? 1}`}</span></Row>
          <Row label="Quality" htmlFor="vtfq" tip={v ? `Compressed files are four to eight times smaller, and full ones keep every pixel. This one is stored as ${FORMATS[v.format] ?? v.format}.` : undefined}><Select id="vtfq" disabled={off || several} title={why} value={full ? 'full' : 'small'} options={[['small', 'Compressed'], ['full', 'Full']]} onChange={(k) => void write(writeVTF(getTexture(img!.rgba, v!.width, v!.height), { full: k === 'full', flags: v!.flags }))} /></Row>
        </div></section>
        <section><h3>Drawing</h3><div className="ticks">{TICKS.map(([bit, label, tip]) => <label key={bit} className="check" title={tip}><input type="checkbox" disabled={off} checked={!!v && (v.flags & bit) !== 0} onChange={() => void write(withFlags(file!.data, v!.flags ^ bit))} />{label}</label>)}</div></section>
      </div></div></div>{copy && file && <MakeMaterial ed={ed} from={{ path, body: file.data }} onClose={() => setCopy(false)} />}</div>;
}
