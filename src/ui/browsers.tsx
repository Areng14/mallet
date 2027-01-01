import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Pencil, Search } from 'lucide-react';
import type { Editor } from '../view/editor';
import { classOf, keyOf } from '../core/model';
import { isKind, MAT_KINDS, type MatType } from '../core/mattype';
import { Button, Dialog, match, Segment, Select, Star, Toggle, VList } from './kit';

export function Thumb({ ed, name, alpha }: { ed: Editor; name: string; /** Shows how solid the texture is instead of its colors. */ alpha?: boolean }) {
  const [src, set] = useState<string | null>(null);
  useEffect(() => { let on = true; set(null); void ed.lib.thumb(name, 128, alpha).then((s) => on && set(s)); return () => { on = false; }; }, [name, alpha, ed.game]);
  return <span className="thumb">{src && <img src={src} alt="" draggable={false} />}</span>;
}
import { PIC } from '../view/overlaytool';
interface Pick { value: string; onPick(v: string): void; /** Start with signs, decals and other pictures made for overlays. */ pictures?: boolean; /** Several can be chosen. They go to `onMany` instead. */ many?: string[]; onMany?(l: string[]): void }

export function Materials({ ed, arg, onClose }: { ed: Editor; arg: Pick; onClose(): void }) {
  const size = ed.prefs.tiles, high = { s: 124, m: 168, l: 268 }[size];
  const [q, setQ] = useState(''), [used, setUsed] = useState(false), [own, setOwn] = useState(false), [alpha, setAlpha] = useState(false), [pics, setPics] = useState(!!arg.pictures), [cols, setCols] = useState(6), [sel, setSel] = useState(arg.value.toLowerCase()), box = useRef<HTMLDivElement>(null);
  useEffect(() => { const o = new ResizeObserver(() => setCols(Math.max(2, Math.floor((box.current!.clientWidth - 14) / { s: 104, m: 148, l: 248 }[size])))); o.observe(box.current!); return () => o.disconnect(); }, [size]);
  const [kind, setKind] = useState(''), [types, setTypes] = useState<Record<string, MatType> | null>(null); useEffect(() => { let on = true; void ed.lib.matTypes().then((t) => on && setTypes(t)); return () => { on = false; }; }, [ed.lib.materials]);
  const [many, setMany] = useState(arg.many ?? []), held = useRef(new Set(arg.many)), low = (m: string) => m.toLowerCase().replace(/\\/g, '/');
  const inMap = useMemo(() => { const s = new Set<string>(); for (const o of ed.doc.objects.values()) if (o.kind === 'solid') for (const x of o.sides) s.add(low(x.material)); else { const c = classOf(o).toLowerCase(), m = c === 'infodecal' ? keyOf(o, 'texture') : c.startsWith('info_overlay') ? keyOf(o, 'material') : c.startsWith('env_sprite') ? keyOf(o, 'model')?.replace(/\.vmt$/i, '') : undefined; if (m && !/\.(spr|mdl)$/i.test(m)) s.add(low(m)); } return [...s].sort(); }, [ed.doc.version]);
  const list = useMemo(() => { const l = ed.starFirst('mats', match(own ? ed.lib.ownMaterials : used ? inMap.filter((m) => !pics || PIC.test(m)) : ed.lib.materials.filter((m) => !/^(models|vgui|particle|effects|console|engine|voice|sprites\/.*hud|panorama|backpack)\//.test(m) || q.length > 1).filter((m) => !pics || PIC.test(m)), q).filter((m) => !kind || isKind(kind, m, types?.[m.toLowerCase()]))); return held.current.size ? [...l.filter((m) => held.current.has(m)), ...l.filter((m) => !held.current.has(m))] : l; }, [q, used, own, pics, kind, types, ed.lib.materials]);
  const pick = (m: string) => { if (arg.many) { setMany((l) => (l.includes(m) ? l.filter((x) => x !== m) : [...l, m])); return; } arg.onPick(m); onClose(); };
  const foot = arg.many ? <><span className="grow path">{many.length === 1 ? '1 chosen' : `${many.length} chosen`}</span><Button disabled={!many.length} onClick={() => setMany([])}>Clear</Button><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => { arg.onMany!(many.map(low)); onClose(); }}>Use textures</Button></> : null;
  return <Dialog title={arg.many ? 'Textures to mix' : 'Texture browser'} wide="huge" onClose={onClose} foot={foot ?? <><span className="grow path" title={sel}>{sel}</span><Pixels ed={ed} name={sel} /><Button icon={Pencil} disabled={!sel} title="Opens the texture's material in a tab, where it can be looked at from all sides and changed." onClick={() => { onClose(); void ed.project.openAsset(`materials/${sel}.vmt`); }}>Edit</Button><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!sel} onClick={() => pick(sel)}>Use texture</Button></>}>
    <div className="line"><div className="find grow"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find a texture" placeholder={`Find in ${list.length.toLocaleString()} textures`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) pick(list.includes(sel) ? sel : list[0]); }} /></div><Select aria-label="Type" title="What the texture is made of, or how it draws." value={kind} options={[['', 'All types'], ...MAT_KINDS]} onChange={setKind} /><Segment label="Picture size" value={size} options={[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]} onChange={(v) => ed.set('tiles', v)} /><Toggle on={alpha} tip={'Shows how solid each part of a texture is, from black to white.\nMaterials use this for see-through parts, shine or glow.'} onClick={() => setAlpha(!alpha)}>Alpha</Toggle>{arg.pictures && <Toggle on={pics} onClick={() => setPics(!pics)}>Signs and overlays</Toggle>}{ed.project.info && <Toggle on={own} onClick={() => { setOwn(!own); setUsed(false); }}>In this project</Toggle>}<Toggle on={used} onClick={() => { setUsed(!used); setOwn(false); }}>In this map</Toggle></div>
    <div ref={box} className="fill">{list.length ? <VList count={Math.ceil(list.length / cols)} row={high} render={(r) => <div className="tiles" style={{ height: high - 8, '--pic': `${high - 52}px`, gridTemplateColumns: `repeat(${cols}, 1fr)` } as React.CSSProperties}>{list.slice(r * cols, r * cols + cols).map((m) => <div key={m} className="starred"><button type="button" className="tile" aria-pressed={arg.many ? many.includes(m) : m === sel} title={m} onClick={() => (arg.many ? pick(m) : setSel(m))} onDoubleClick={() => arg.many || pick(m)}><Thumb ed={ed} name={m} alpha={alpha} /><span>{m.split('/').pop()}</span></button><Star on={ed.prefs.fav.mats.includes(m)} name={m} onClick={() => ed.star('mats', m)} /></div>)}</div>} /> : <p className="none">None found.</p>}</div>
  </Dialog>;
}

/** How many pixels a texture has. */
function Pixels({ ed, name }: { ed: Editor; name: string }) {
  const [t, set] = useState(''); useEffect(() => { let on = true; set(''); if (!name) return; const m = ed.lib.material(name); void m.ready.then(() => { if (on && m.width) set(`${m.width} x ${m.height}`); }); return () => { on = false; }; }, [name]);
  return t ? <span title="Texture size in pixels.">{t}</span> : null;
}
export function Models({ ed, arg, onClose }: { ed: Editor; arg: Pick; onClose(): void }) {
  const [q, setQ] = useState(''), clean = arg.value.toLowerCase().replace(/^models\//, '').replace(/\.mdl$/, ''), [sel, setSel] = useState(clean);
  const [used, setUsed] = useState(false), [dir, setDir] = useState(''), inMap = useMemo(() => new Set(ed.doc.entities().map((e) => keyOf(e, 'model')).filter((m): m is string => !!m && /\.mdl$/i.test(m)).map((m) => m.toLowerCase().replace(/\\/g, '/').replace(/^models\//, '').replace(/\.mdl$/, ''))), [ed.doc.version]);
  const dirs = useMemo(() => { const n = new Map<string, number>(); for (const m of ed.lib.models) { const d = m.split('/').slice(0, -1).slice(0, 2).join('/'); if (d) n.set(d, (n.get(d) ?? 0) + 1); } return [...n].sort((a, b) => a[0].localeCompare(b[0])); }, [ed.lib.models]);
  const list = useMemo(() => ed.starFirst('models', match(ed.lib.models.filter((m) => (!used || inMap.has(m.toLowerCase())) && (!dir || m.startsWith(dir + '/'))), q)), [q, used, dir]);
  const pick = (m: string) => { arg.onPick(`models/${m}.mdl`); onClose(); };
  const step = (n: number) => { const i = Math.max(0, Math.min(list.length - 1, list.indexOf(sel) + n)); if (list[i]) setSel(list[i]); };
  return <Dialog title="Model browser" wide="huge" onClose={onClose} foot={<><span className="grow path" title={sel}>{sel}</span><Button disabled={!sel} title="Opens the model in a tab, where it can be decompiled." onClick={() => { onClose(); void ed.project.openAsset(`models/${sel}.mdl`); }}>Open</Button><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!sel} onClick={() => pick(sel)}>Use model</Button></>}>
    <div className="line"><div className="find grow"><Search size={14} aria-hidden /><input type="search" autoFocus aria-label="Find a model" placeholder={`Find in ${list.length.toLocaleString()} models`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); step(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); } else if (e.key === 'Enter' && sel) pick(sel); }} /></div><Select aria-label="Folder" value={dir} options={[['', 'All folders'], ...dirs.map(([d, n]) => [d, `${d} (${n})`] as [string, string])]} onChange={setDir} /><Toggle on={used} onClick={() => setUsed(!used)}>In this map</Toggle></div>
    <div className="fill two-pane">{list.length ? <VList count={list.length} row={32} focus={list.indexOf(sel)} render={(i) => <div className="starred"><button type="button" className="step" aria-current={list[i] === sel} title={list[i]} onClick={() => setSel(list[i])} onDoubleClick={() => pick(list[i])}>{list[i]}</button><Star on={ed.prefs.fav.models.includes(list[i])} name={list[i]} onClick={() => ed.star('models', list[i])} /></div>} /> : <p className="none">None found.</p>}<ModelView ed={ed} name={sel} /></div>
  </Dialog>;
}
function ModelView({ ed, name }: { ed: Editor; name: string }) {
  const c = useRef<HTMLCanvasElement>(null), [info, setInfo] = useState(''), [skin, setSkin] = useState(0), [skins, setSkins] = useState(1); useEffect(() => { setSkin(0); setSkins(1); }, [name]);
  useEffect(() => {
    let on = true, yaw = 0.7, pitch = 0.35, zoom = 1, drag = false, dirty = true;
    const gl = new THREE.WebGLRenderer({ canvas: c.current!, antialias: true, alpha: true }), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(45, 1, 1, 50000), mid = new THREE.Vector3();
    gl.outputColorSpace = THREE.LinearSRGBColorSpace; cam.up.set(0, 0, 1);
    let r = 64; setInfo(name ? 'Loading' : '');
    if (name) void ed.lib.loadModel(name).then((m) => {
      if (!on) return;
      if (!m || !m.geos.length) { setInfo('This model has nothing to show.'); return; }
      setSkins(m.mdl.skins.length); const names = m.matNames(skin);
      // Fresh copies, because the map view owns the originals.
      for (const g of m.geos) { const mt = ed.lib.material(names[g.material] ?? ''), x = new THREE.Mesh(g.geo.clone(), mt.model); scene.add(x); void mt.ready.then(() => { dirty = true; }); }
      const a = m.mdl.min, b = m.mdl.max;
      mid.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); r = Math.max(4, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2); setInfo(`${Math.round(b[0] - a[0])} x ${Math.round(b[1] - a[1])} x ${Math.round(b[2] - a[2])} units`); dirty = true;
    });
    const loop = () => {
      if (!on) return;
      const e = c.current!, w = e.clientWidth, h = e.clientHeight;
      if (e.width !== Math.round(w * devicePixelRatio) || e.height !== Math.round(h * devicePixelRatio)) { gl.setPixelRatio(devicePixelRatio); gl.setSize(w, h, false); dirty = true; }
      if (dirty) { dirty = false; const d = r * 2.9 * zoom; cam.aspect = w / Math.max(1, h); cam.near = d / 100; cam.position.set(mid.x + Math.cos(yaw) * Math.cos(pitch) * d, mid.y + Math.sin(yaw) * Math.cos(pitch) * d, mid.z + Math.sin(pitch) * d); cam.lookAt(mid); cam.updateProjectionMatrix(); gl.render(scene, cam); }
      requestAnimationFrame(loop);
    };
    loop();
    const e = c.current!, dn = (x: PointerEvent) => { drag = true; e.setPointerCapture(x.pointerId); }, mv = (x: PointerEvent) => { if (!drag) return; yaw -= x.movementX * 0.01; pitch = Math.max(-1.5, Math.min(1.5, pitch + x.movementY * 0.01)); dirty = true; }, up = () => { drag = false; }, wh = (x: WheelEvent) => { x.preventDefault(); zoom = Math.max(0.2, Math.min(4, zoom * (x.deltaY > 0 ? 1.15 : 0.87))); dirty = true; };
    e.addEventListener('pointerdown', dn); e.addEventListener('pointermove', mv); e.addEventListener('pointerup', up); e.addEventListener('wheel', wh, { passive: false });
    return () => { on = false; e.removeEventListener('pointerdown', dn); e.removeEventListener('pointermove', mv); e.removeEventListener('pointerup', up); e.removeEventListener('wheel', wh); scene.traverse((x) => { (x as THREE.Mesh).geometry?.dispose(); }); gl.dispose(); };
  }, [name, skin]);
  return <div className="modelview"><canvas ref={c} aria-label="Model preview" /><span>{info}</span>{skins > 1 && <Select aria-label="Skin" value={String(skin)} options={Array.from({ length: skins }, (_, i) => [String(i), `Skin ${i}`])} onChange={(v) => setSkin(+v)} />}</div>;
}
