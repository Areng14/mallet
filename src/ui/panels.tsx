import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Compass, Crosshair, Eraser, Eye, FileCode2, SquareDashedMousePointer, Folder, LocateFixed, Pencil, Play, Plus, Search, Square, Trash2 } from 'lucide-react';
import type { Prop } from '../core/fgd';
import { isBrushClass } from '../core/fgd';
import { add, boxSize, mul, type Vec3, COMPASS, compass, parseVec } from '../core/math';
import { lets } from '../core/launch';
import { classOf, type Disp, type Entity, keyOf, type Side, type Solid, type Visgroup, withKey, WORLD } from '../core/model';
import { dispFlat, dispPoints } from '../core/disp';
import { hills, makeTerrain, repower, withPoints } from '../core/terrain';
import { type Just, justify, spanOf } from '../core/justify';
import { geoOf } from '../core/solid';
import { flipAt, middle, scaleAt, turnAt } from '../core/texture';
import { fitRect } from '../core/hotspot';
import type { Mdl } from '../core/mdl';
import type { Editor } from '../view/editor';
import { ColorPick } from './color';
import { alignSide, changeClass, defaultKeys, type FaceTool, wrapFrom } from '../view/tools';
import { type Ui, instancePath, nameOf, tieToEntity, toWorld } from './commands';
import { Button, Combo, ContextMenu, Field, IconButton, Num, Row, Select, Star, Toggle, VList } from './kit';
import { Thumb } from './browsers';
import { newEntity } from '../core/doc';
import { cleanName, groupOf, nameOfGroup, planNames, renameGroup } from '../core/groupname';
import { renameTarget } from '../core/io';
import { isTube, vactubePath } from '../core/vactube';
import { Graph } from './graph';
import { editScape } from './scapepage';
import { scriptKey } from '../script/check';
import { gatesOf, hiddenIn, type Kind, kindsFor, setKind } from '../core/gates';
import { into, PickButton } from './links';
import { splitParent } from '../view/attach';
import { facesOf } from '../view/facepick';
import { assign, newVisgroup, Visgroups } from './visgroups';
import { parmsOf } from '../core/fill';
import { editsOf, reshape, shapeOf, stretchOf } from '../core/reshape';
import { SHAPES } from '../core/shapes';
import { isNote, noteOf, withNote } from '../view/notes';
import { shotOf, viewOf } from '../view/playtest';

const same = <T,>(l: T[]): T | undefined => (l.every((x) => x === l[0]) ? l[0] : undefined);
export const MIX = (v: string | undefined) => v === undefined;

export function Properties({ ed, ui }: { ed: Editor; ui: Ui }) {
  if (ed.tool.id === 'face') return <Faces ed={ed} ui={ui} />;
  const d = ed.doc, es = d.selectedEntities(), solids = d.selectedSolids();
  if (ed.tool.id === 'sculpt' && !es.length) return <Terrain ed={ed} />;
  if (!d.selection.size) return <MapProps ed={ed} ui={ui} />;
  if (es.length === 1 && !solids.length && isNote(es[0])) return <NoteText key={es[0].uid} ed={ed} e={es[0]} />;
  if (es.length) return <Ents key={es.map((e) => e.uid).join()} ed={ed} ui={ui} es={es} />;
  return <Brushes ed={ed} solids={solids} />;
}

function Brushes({ ed, solids }: { ed: Editor; solids: Solid[] }) {
  const mats = useMemo(() => { const m = new Map<string, number>(); for (const s of solids) for (const x of s.sides) m.set(x.material.toLowerCase(), (m.get(x.material.toLowerCase()) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); }, [solids]);
  const classes = () => [...(ed.lib.fgd?.classes.values() ?? [])].filter(isBrushClass).map((c) => c.name).sort();
  const vis = ed.propTab === 'vis', tab = (v: boolean) => { ed.propTab = v ? 'vis' : 'keys'; ed.notify(); };
  const tabs = <div className="pad head"><GroupName ed={ed} /><div className="tabs" role="tablist"><button role="tab" aria-selected={!vis} onClick={() => tab(false)}>Properties</button><button role="tab" aria-selected={vis} title={VISTIP} onClick={() => tab(true)}>Visgroups</button></div></div>;
  return vis ? <>{tabs}<Vis ed={ed} /></> : <>{tabs}<div className="scroll pad">
    <section><h3>Size</h3><Size ed={ed} /></section>
    <ShapeRows ed={ed} solids={solids} />
    <section><h3>Entity</h3><div className="line"><Combo aria-label="Entity class" value={ed.prefs.brushClass} options={classes} starred={ed.prefs.fav.classes} onCommit={(v) => ed.set('brushClass', v)} /><Star className="solo" on={ed.prefs.fav.classes.includes(ed.prefs.brushClass)} name={ed.prefs.brushClass} onClick={() => ed.star('classes', ed.prefs.brushClass)} /><Button onClick={() => tieToEntity(ed)}>Turn into</Button></div></section>
    <section><h3>Materials</h3>
      {mats.slice(0, 12).map(([m]) => <button key={m} type="button" className="matrow" title={m} onClick={() => { ed.useMaterial(m); ed.setTool('face'); }}><Thumb ed={ed} name={m} /><span>{m}</span></button>)}
      <Button onClick={() => ed.doc.edit('Apply texture', (t) => { for (const s of solids) t.set({ ...s, sides: s.sides.map((x) => ({ ...x, material: ed.prefs.material })) }); })} title={ed.prefs.material}>Apply current texture</Button></section>
  </div></>;
}
/** The settings a brush shape was made with. They go away once its brushes were cut or bent by hand. */
function ShapeRows({ ed, solids }: { ed: Editor; solids: Solid[] }) {
  const l = useMemo(() => shapeOf(solids), [solids.length, ed.doc.version, solids[0]]); if (!l) return null;
  const { kind, o } = l.made, can = editsOf(kind), k = stretchOf(l), name = kind === 'room' ? 'Room' : SHAPES.find((s) => s.id === kind)!.name, shown = (v: number) => Math.round(v * 100) / 100;
  const set = (x: Partial<typeof o>) => { const r = reshape(l, x); if (!r) { ed.say('That does not fit this shape.', true); ed.notify(); return; } ed.doc.edit(`Change ${name.toLowerCase()}`, (t) => { for (const s of r.drop) t.remove(s.uid); for (const s of r.set) t.set(t.fill(s)); t.sel = new Set([...r.set.map((s) => s.uid), ...r.add.map((s) => t.add(s).uid)]); }); };
  const num = (key: string & keyof typeof o, label: string, min: number | undefined, max: number | undefined, step = 1, by = 1, tip?: string) => can.includes(key) && <Row label={label} tip={tip} htmlFor={`sh-${key}`}><Num id={`sh-${key}`} value={shown((o[key] as number) * by)} min={min} max={max} step={step} onCommit={(v) => set({ [key]: key === 'sides' || key === 'steps' ? Math.round(v) : v / by })} /></Row>;
  return <section><h3>{name}</h3><div className="rows">{num('sides', 'Sides', 3, kind === 'sphere' ? 16 : 128)}{num('steps', 'Steps', 2, 128)}{num('wall', kind === 'torus' ? 'Thickness' : 'Wall', 1, undefined, 1, kind === 'room' ? 1 : k.round)}{num('arc', 'Degrees', 10, 360, 15)}{num('from', 'Start', undefined, undefined, 15, 1, 'Where around the circle it begins, in degrees.')}{num('rise', 'Climb', undefined, undefined, 8, k.along, 'How much higher each piece is than the one before. Makes a spiral.')}
    {can.includes('facing') && <Row label="Rises toward" htmlFor="sh-facing"><Select id="sh-facing" value={String(o.facing % 4)} options={[['0', '+X'], ['1', '+Y'], ['2', '-X'], ['3', '-Y']]} onChange={(v) => set({ facing: +v })} /></Row>}</div></section>;
}
/** A pinned note, which is only text. */
/** The picture of a note from the game, and the way back to where it was taken. */
function NoteShot({ ed, e }: { ed: Editor; e: Entity }) {
  const id = shotOf(e), [url, setUrl] = useState('');
  useEffect(() => { let on = true, u = ''; if (id) void window.api.notePicture(id).then((b) => { if (on && b) setUrl(u = URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/jpeg' }))); }); return () => { on = false; if (u) URL.revokeObjectURL(u); setUrl(''); }; }, [id]);
  if (!viewOf(e)) return null; return <div className="noteshot">{url && <div className="shotbox"><img src={url} alt="What the player saw" /></div>}<Button icon={Eye} title="Puts the camera where you stood in the game when you left this note." onClick={() => ed.playtest.look(e)}>Look from here</Button></div>;
}
function NoteText({ ed, e }: { ed: Editor; e: Entity }) {
  const [v, setV] = useState(noteOf(e)), box = useRef<HTMLTextAreaElement>(null), cur = useRef(v); cur.current = v;
  const save = () => { const o = ed.doc.objects.get(e.uid); if (o?.kind === 'entity') { const n = withNote(o, cur.current); if (noteOf(n) !== noteOf(o)) ed.doc.edit('Change note', (t) => t.set(n)); } };
  useEffect(() => { const b = box.current!; b.focus(); b.setSelectionRange(b.value.length, b.value.length); return save; }, []);
  return <div className="scroll pad"><textarea ref={box} className="notetext" aria-label="Note" placeholder="Write a note" rows={6} value={v} onChange={(x) => setV(x.target.value)} onBlur={save} /><NoteShot ed={ed} e={e} /></div>;
}
function Size({ ed }: { ed: Editor }) { const s = boxSize(ed.bounds(ed.doc.selection)).map((v) => Math.round(v * 100) / 100); return <div className="facts"><span>Width<b>{s[0]}</b></span><span>Depth<b>{s[1]}</b></span><span>Height<b>{s[2]}</b></span></div>; }

/** Plays a sound from the game's files, and stops it when the entity is left. */
function PlayButton({ ed, name, scape }: { ed: Editor; name: string; /** It names a soundscape. */ scape?: boolean }) {
  const a = ed.lib.audio, on = !!name && a.playing === name;
  useEffect(() => () => { if (a.playing === name) a.stop(); }, [name]);
  return <IconButton icon={on ? Square : Play} label={on ? 'Stop' : 'Play'} disabled={!name} onClick={() => { if (on) a.stop(); else void (scape ? a.playScape(name, name) : a.play(name)).then((m) => { if (m) ed.say(m, true); }); }} />;
}
const VISTIP = 'Visgroups are named sets of objects you can hide together from the Outline.';
/** Which visgroups the selection belongs to. */
function Vis({ ed }: { ed: Editor }) {
  const flat: Visgroup[] = [], w = (l: Visgroup[]) => l.forEach((g) => { flat.push(g); w(g.kids); });
  w(ed.doc.meta.visgroups);
  const objs = [...ed.doc.leaves()].map((u) => ed.doc.objects.get(u)!).filter(Boolean);
  const set = (g: Visgroup, on: boolean) => assign(ed, objs.map((o) => o.uid), { ...g, kids: [] }, on);
  const add = () => newVisgroup(ed, objs.map((o) => o.uid));
  return <div className="scroll pad"><section>
    {!flat.length && <p className="none">This map has no visgroups.</p>}
    {flat.map((g) => { const n = objs.filter((o) => o.ed.visgroups.includes(g.id)).length; return <label key={g.id} className="check"><input type="checkbox" checked={n === objs.length} ref={(e) => { if (e) e.indeterminate = n > 0 && n < objs.length; }} onChange={(e) => set(g, e.target.checked)} />{g.name}</label>; })}
    <Button small icon={Plus} onClick={add}>New visgroup</Button></section></div>;
}

function MapProps({ ed, ui }: { ed: Editor; ui: Ui }) {
  const m = ed.doc.meta, fake = { kind: 'entity', uid: -1, id: 1, keys: m.world, outputs: m.worldOutputs, ed: { visgroups: [], shown: true, extra: [] }, extra: [], hidden: false } as Entity;
  return <div className="scroll pad"><Keys ed={ed} ui={ui} es={[fake]} save={(name, f) => ed.doc.edit(name, (t) => { t.meta = { ...t.meta, world: f(fake).keys }; }, name)} /></div>;
}
/** The name of the group that is selected, which the names of the entities in it end with. */
function GroupName({ ed }: { ed: Editor }) {
  const d = ed.doc, g = useMemo(() => groupOf(d), [d, d.version, d.selection]), [bad, setBad] = useState(''); useEffect(() => setBad(''), [g?.id]); if (!g) return null;
  const was = nameOfGroup(g), put = (v: string) => {
    const now = cleanName(v); if (v.trim() && !now) { setBad('Use letters, numbers, _ or -.'); return; } if (now === was) { setBad(''); return; }
    const { taken } = planNames(d, g.id, now); if (taken) { setBad(`${taken} is already in this map.`); return; } setBad('');
    let r = { places: 0, pairs: [] as [string, string][] }; d.edit('Rename group', (t) => { r = renameGroup(t, d, ed.lib.fgd, g.id, now); });
    const n = r.pairs.length, note = n ? `Renamed ${n} ${n === 1 ? 'name' : 'names'} and updated ${r.places} ${r.places === 1 ? 'place' : 'places'} that used ${n === 1 ? 'it' : 'them'}.` : ''; if (!ed.project.renamed(r.pairs, note) && note) ed.say(note);
  };
  return <><Row label="Group" tip="The name of this group. Named entities in it end with it, so relay becomes relay_door in a group named door. Connections follow."><Field key={g.id + was} aria-label="Group name" aria-invalid={!!bad || undefined} placeholder="No name" value={was} onCommit={put} /></Row>{bad && <p className="bad" role="alert">{bad}</p>}</>;
}
type Save = (name: string, f: (e: Entity) => Entity) => void;

function Ents({ ed, ui, es }: { ed: Editor; ui: Ui; es: Entity[] }) {
  const cls = same(es.map(classOf)), c = cls !== undefined ? ed.lib.cls(cls) : undefined, brush = es.some((e) => ed.doc.kids.has(e.uid));
  const tab = ed.propTab, setTab = (k: typeof tab) => { ed.propTab = k; ed.notify(); };
  const save: Save = (name, f) => ed.doc.edit(name, (t) => { for (const e of es) { const o = t.get(e.uid); if (o?.kind === 'entity') t.set(f(o)); } }, name + es[0].uid);
  const options = () => [...(ed.lib.fgd?.classes.values() ?? [])].filter((x) => x.kind !== 'baseclass' && isBrushClass(x) === brush).map((x) => x.name).sort();
  const gate = es.length === 1 ? gatesOf(ed.doc).main.get(es[0].uid) : undefined, kinds = gate ? kindsFor(ed.doc, gate) : [];
  const incoming = useMemo(() => (es.length === 1 ? into(ed.doc, es[0]).length : 0), [ed.doc.version, es]);
  const outs = same(es.map((e) => e.outputs.length)) ?? 0;
  return <><div className="pad head"><GroupName ed={ed} />
    {gate && kinds.length > 0 ? <Row label="Gate" tip="What the inputs must be for the gate to be true."><Select aria-label="Gate" value={gate.kind ?? ''} options={[...(gate.kind ? [] : [['', 'Not chosen'] as [string, string]]), ...kinds.map((k): [string, string] => [k, k])]} onChange={(v) => v && ed.doc.edit(`Change to ${v} gate`, (t) => setKind(ed.doc, t, gate, v as Kind, (x) => newEntity(defaultKeys(ed, x, [0, 0, 0]))))} /></Row>
    : <Row label="Class" tip={c?.help}><Combo aria-label="Class" value={cls ?? ''} mixed={MIX(cls)} options={options} starred={ed.prefs.fav.classes} onCommit={(v) => v && save('Change class', (e) => changeClass(ed, e, v))} /></Row>}
    <div className="tabs" role="tablist">{([['keys', 'Properties'], ['io', outs + incoming ? `Connections (${outs + incoming})` : 'Connections'], ['vis', 'Visgroups'], ['raw', 'Raw']] as const).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} title={{ keys: undefined, io: 'What this entity makes others do, and what makes it do things.', vis: VISTIP, raw: 'Every key exactly as the map file has it.' }[k]}>{n}</button>)}</div></div>
    {tab === 'keys' ? <div className="scroll pad"><TubePath ed={ed} es={es} /><Keys ed={ed} ui={ui} es={es} save={save} />{brush && <Button onClick={() => toWorld(ed)}>Move to world</Button>}</div>
      : tab === 'vis' ? <Vis ed={ed} /> : tab === 'raw' ? <Raw key={es[0].uid} e={es.length === 1 ? es[0] : undefined} save={save} />
      : <Graph ed={ed} of={es.map((e) => e.uid)} />}</>;
}

const LOOKS = /^(render|_?fade(min|max|scale)|skin$|body|setbodygroup|disable(shadow|receive|selfshadow|vertexlight|flashlight)|shadow|lightingorigin|modelscale$|texframe|effects$|drawin|hdrcolor|_minlight|glow|screenspacefade|(min|max)(cpu|gpu|dx)level|lightmapres|vrad_|allowstaticlight|defaultanim|holdanimation|randomanimation|animateevery)/i;
const DEEP = /^(vscripts|thinkfunction|responsecontext|resp|master|initcode|parentattachment|hammerid|linedivider|_frustum|disablex360|comments?$)/i;
/** Which heading a property goes under: general, settings, appearance or advanced. */
const sectionOf = (p: Prop) => /^(targetname|globalname|parentname|origin|angles|model|file|startdisabled|skyname|defaultanim|holdanimation)$/i.test(p.name) ? 0 : DEEP.test(p.name) || (/^\[HA\]/i.test(p.label) && !p.help.includes('model')) ? 3 : LOOKS.test(p.name) ? 2 : 1;
/** For a line of vactube models that nothing runs through yet. HammerAddons turns the entities this adds into moving objects. */
function TubePath({ ed, es }: { ed: Editor; es: Entity[] }) {
  const tube = ed.lib.addons && ed.lib.cls('comp_vactube_start') ? es.find((e) => e.uid > 0 && isTube(e)) : undefined, path = useMemo(() => (tube ? vactubePath(ed.doc.entities(), tube.uid) : null), [ed.doc.version, tube?.uid]);
  if (path === null) return null;
  const run = () => {
    if (typeof path === 'string') return;
    ed.doc.edit('Generate vactube path', (t) => { const made = path.map((n) => { let e = newEntity(defaultKeys(ed, n.cls, [0, 0, 0])); for (const [k, v] of n.keys) e = withKey(e, k, v); return t.add(e).uid; }); t.sel = new Set([made[0]]); });
    ed.say('Added a vactube path.');
  };
  return <Button disabled={typeof path === 'string'} title={typeof path === 'string' ? path : 'Adds the HammerAddons entities that send objects through this line of tubes. They enter at the open end nearest to the selected tube.'} onClick={run}>Generate vactube path</Button>;
}
/** What a catapult really does with speeds, and what it lets in. The map keeps the limits as parts of the speed of the throw. */
function Throws({ ed, e, save }: { ed: Editor; e: Entity; save: Save }) {
  const l = useMemo(() => ed.launch.limits(e), [ed, ed.doc.version, e]), checks = Number(keyOf(e, 'usethresholdcheck')) === 1, exact = Number(keyOf(e, 'useexactvelocity')) === 1; if (!l.length) return null;
  const put = (k: string, v: number) => save('Change ' + k, (x) => withKey(x, k, String(Math.round(Math.max(0, Math.min(1, v)) * 1e6) / 1e6))), one = (v: number) => Math.round(v * 10) / 10, both = l.length > 1 ? ' Players and props share the thresholds, so this changes both.' : '';
  return <>{l.map((x) => { const n = x.who === 'player' ? 'Player' : 'Prop', typed = Number(keyOf(e, x.who === 'player' ? 'playerspeed' : 'physicsspeed') ?? 450); return <section key={n}><h3>{`${n} speeds`}</h3><div className="rows">
    <Row label="Thrown at" tip="The speed right after the throw, in units a second. With a target and without Use Exact Velocity, the game adds upward speed to what you typed."><output>{one(x.out)}</output></Row>
    {x.lands !== null && <Row label="Lands at" tip="The speed just before it touches the ground, in units a second."><output>{one(x.lands)}</output></Row>}
    {checks && <Row label="Min speed needed" tip={`Anything that comes in slower is not thrown. Changing this sets the lower threshold.${both}`} htmlFor={`l-${n}-min`}><Num id={`l-${n}-min`} min={0} max={Math.floor(x.base * 10) / 10} step={10} value={one(x.min)} onCommit={(v) => put('lowerthreshold', 1 - v / x.base)} /></Row>}
    {checks && <Row label="Max speed allowed" tip={`Anything that comes in faster is not thrown. The game allows up to twice the speed of the throw. Changing this sets the upper threshold.${both}`} htmlFor={`l-${n}-max`}><Num id={`l-${n}-max`} min={Math.ceil(x.base * 10) / 10} max={Math.floor(x.base * 20) / 10} step={10} value={one(x.max)} onCommit={(v) => put('upperthreshold', v / x.base - 1)} /></Row>}
    {exact && x.least !== null && <Row label="To reach target" tip="The least speed that can reach the target. When the speed is lower, the game ignores Use Exact Velocity."><output className={typed < x.least ? 'bad' : ''}>{Math.ceil(x.least)}</output></Row>}
  </div></section>; })}</>;
}
/** Starts and stops the preview of a catapult or a paint sprayer in the 3D view. */
function PreviewButton({ ed }: { ed: Editor }) {
  const l = ed.plays; if (!l) return null; const who = new Set(l.throws.flatMap(lets)), none = !who.size && !l.sprays.length, what = [...(who.size ? [who.size > 1 ? 'a player and a prop fly along their paths' : `a ${[...who][0]} flies along its path`] : []), ...(l.sprays.length ? ['paint sprays out'] : [])].join(' and ');
  return <Button icon={l.on ? Square : Play} disabled={!l.on && (!l.seen || none)} title={l.on ? 'Stops the preview.' : none ? 'The flags of this trigger let in no players and no physics objects.' : l.seen ? `Shows how ${what} in the 3D view.` : 'This needs a 3D view that is not set to Wireframe.'} onClick={() => ed.play(!l.on)}>{l.on ? 'Stop' : 'Play'}</Button>;
}
/** Opens the scripts of what is selected, or starts one for it. */
function ScriptButton({ ed, ui, es, value }: { ed: Editor; ui: Ui; es: Entity[]; value: string | undefined }) {
  const names = (value ?? '').trim().split(/\s+/).filter(Boolean), p = ed.project;
  const edit = async () => { window.focus(); for (const n of names.reverse()) await p.openScript(n); };
  const make = () => { window.focus(); if (!p.info) ed.say('Turn this map into a project first, so the script has a place to go.', true, { name: 'Make project', run: () => ui.open({ id: 'project' }) }); else ui.open({ id: 'newfile', arg: { name: nameOf(es[0]).replace(/[^\w-]+/g, '_'), uids: es.map((e) => e.uid) } }); };
  return names.length ? <Button icon={FileCode2} title={names.join('\n')} onClick={() => void edit()}>Edit code</Button> : <Button icon={FileCode2} onClick={make}>New script</Button>;
}
function Keys({ ed, ui, es, save }: { ed: Editor; ui: Ui; es: Entity[]; save: Save }) {
  const cls = same(es.map(classOf)), c = cls !== undefined ? ed.lib.cls(cls) : undefined, [q, setQ] = useState(''), [back, setBack] = useState<{ x: number; y: number; p: Prop; home: Element } | null>(null);
  // Position is a key like any other, but most entity lists leave it out.
  const placed = es.every((e) => keyOf(e, 'origin') !== undefined) && !c?.props.some((p) => p.name.toLowerCase() === 'origin');
  // Entities of different classes show what all of them have.
  const all: Prop[] = [...(c?.props ?? (cls === undefined ? shared([...new Set(es.map(classOf))].map((x) => ed.lib.cls(x)?.props ?? [])) : []))];
  if (placed) all.splice(Math.max(0, all.findIndex((p) => p.name.toLowerCase() === 'angles')), 0, { name: 'origin', label: 'Position', type: 'origin', def: '', help: 'Where the entity is, as X Y Z in map units.' } as Prop);
  const known = new Set(all.map((p) => p.name.toLowerCase()));
  const other = [...new Set(es.flatMap((e) => e.keys.map(([k]) => k)))].filter((k) => !known.has(k.toLowerCase()) && !/^(classname|mapversion)$/i.test(k));
  const val = (k: string) => same(es.map((e) => keyOf(e, k)));
  const put = (k: string, v: string | undefined) => {
    const e = es[0], was = nameOf(e), d = ed.doc;
    // Renaming the only entity with a name keeps everything that points at it working.
    if (k.toLowerCase() === 'targetname' && es.length === 1 && was && v && v !== was && e.uid > 0 && !d.entities().some((x) => x !== e && nameOf(x).toLowerCase() === was.toLowerCase())) {
      let n = 0;
      d.edit('Rename entity', (t) => { t.set(withKey(t.get(e.uid) as Entity, k, v)); n = renameTarget(t, d, ed.lib.fgd, was, v); });
      const note = n ? (n === 1 ? 'Updated 1 place that used the old name.' : `Updated ${n} places that used the old name.`) : ''; if (!ed.project.renamed([[was, v]], note) && note) ed.say(note);
    } else save('Change ' + k, (x) => withKey(x, k, v));
  };
  // The branches a gate watches are its own business.
  const gated = es.every((e) => gatesOf(ed.doc).main.get(e.uid)?.made);
  const show = (p: Prop) => !/divider/i.test(p.name) && !(gated && /^branch\d+$/i.test(p.name)) && !(p.name.toLowerCase() === 'setbodygroup' && known.has('body') && !Number(val(p.name))) && p.name.toLowerCase() !== 'classname' && (p.type === 'flags' || !q || (p.label + p.name).toLowerCase().includes(q.toLowerCase()));
  const props = all.filter(show), flags = props.filter((p) => p.type === 'flags'), rest = props.filter((p) => p.type !== 'flags');
  const modelOf = (e: Entity) => { const k = keyOf(e, 'model'), p = k && /\.mdl$/i.test(k) ? k : ed.lib.cls(classOf(e))?.model; return p && /\.mdl$/i.test(p) ? p.toLowerCase() : ''; }, model = same(es.map(modelOf)), res = model ? ed.lib.model(model) : null;
  // Everything is on show, grouped by what it is about.
  const order = ['targetname', 'model', 'defaultanim', 'holdanimation', 'file', 'parentname', 'origin', 'angles'], rank = (p: Prop) => { const i = order.indexOf(p.name.toLowerCase()); return i < 0 ? 9 : i; };
  const groups: [string, Prop[]][] = [['General', []], ['Settings', []], ['Appearance', []], ['Advanced', []]];
  let blank = false; const own = parms(ed, es, save);
  for (const p of rest) {
    // Instances have dozens of identical replacement slots: show the used ones and the next free one.
    const slot = p.name.match(/^replace(\d+)$/i); if (slot && own.l.length && (own.taken(p.name) || !es.some((e) => keyOf(e, p.name)))) continue;
    if (slot && !es.some((e) => keyOf(e, p.name))) { if (blank) continue; blank = true; }
    groups[sectionOf(p)][1].push(slot ? { ...p, label: `${p.label} ${+slot[1]}` } : p);
  }
  groups[0][1].sort((a, b) => rank(a) - rank(b));
  const real = es.every((e) => e.uid > 0 && ed.doc.objects.has(e.uid));
  const one = (p: Prop) => real && p.type === 'sidelist' ? <FaceRow key={p.name} ed={ed} p={p} es={es} /> : real && p.name.toLowerCase() === 'parentname' ? <ParentRows key={p.name} ed={ed} p={p} es={es} value={val(p.name)} onCommit={(v) => put(p.name, v)} /> : model && p.name.toLowerCase() === 'defaultanim' ? <AnimRow key={p.name} ed={ed} p={p} model={model} name={same(es.map((e) => ed.lib.wear(e).name ?? '')) ?? ''} value={val(p.name)} mixed={es.length > 1 && val(p.name) === undefined && es.some((e) => keyOf(e, p.name) !== undefined)} onCommit={(v) => put(p.name, v)} /> : res && /^(skin|body|setbodygroup)$/i.test(p.name) && (p.name.toLowerCase() === 'skin' ? res.mdl.skins.length > 1 : res.mdl.parts.some((x) => x.forms.length > 1)) ? <ModelRows key={p.name} mdl={res.mdl} names={res.matNames} p={p} value={val(p.name)} onCommit={(v) => put(p.name, v)} /> : <PropRow key={p.name} ed={ed} ui={ui} p={p} value={val(p.name)} mixed={es.length > 1 && val(p.name) === undefined && es.some((e) => keyOf(e, p.name) !== undefined)} onCommit={(v) => put(p.name, v)} />;
  // The names of the two exact solutions say nothing, so they get the color of their line in the views.
  const ways = (p: Prop): Prop => p.name.toLowerCase() === 'exactvelocitychoicetype' && p.choices ? { ...p, choices: p.choices.map((x) => ({ ...x, name: x.value === '1' ? 'Solution One (high, purple)' : x.value === '2' ? 'Solution Two (low, green)' : x.name })) } : p;
  // Each flag is one bit of a single key, but reads like any other property.
  const flagRows = flags.flatMap((f) => (f.choices ?? []).map((x) => ({ f, bit: Number(x.value), name: x.name.replace(/^\[\d+\]\s*/, '') }))).filter((x) => x.bit > 0 && (!q || (x.name + ' flag').toLowerCase().includes(q.toLowerCase()))).map(({ f, bit, name }) => {
    const on = same(es.map((e) => ((Number(keyOf(e, f.name) ?? f.def) & bit) !== 0 ? '1' : '0'))), id = `p-${f.name}-${bit}`;
    return <Row key={id} label={name} tip={`${name}\nKey: ${f.name}, flag ${bit}`} htmlFor={id}><Select id={id} value={on ?? ''} options={[...(on === undefined ? [['', 'Different values'] as [string, string]] : []), ['0', 'No'], ['1', 'Yes']]} onChange={(v) => v && save('Change ' + name, (o) => { const n = Number(keyOf(o, f.name) ?? f.def) || 0; return withKey(o, f.name, String((v === '1' ? n | bit : n & ~bit) >>> 0)); })} /></Row>;
  });
  // A right click on a property offers to put it back to what the game starts with.
  const reset = (e: React.MouseEvent) => { const id = (e.target as Element).closest('.row')?.querySelector('label')?.htmlFor, p = real && id?.startsWith('p-') ? all.find((x) => 'p-' + x.name === id && x.type !== 'flags' && !/^(targetname|origin)$/i.test(x.name)) : undefined; if (!p) return; e.preventDefault(); setBack({ x: e.clientX, y: e.clientY, p, home: e.currentTarget }); };
  return <div className="whole" onContextMenu={reset}>{back && <ContextMenu x={back.x} y={back.y} home={back.home} close={() => setBack(null)} items={[{ name: 'Copy value', off: val(back.p.name) === undefined && back.p.def === '', run: () => void navigator.clipboard.writeText(val(back.p.name) ?? back.p.def) },
    { name: 'Select all with this value', off: es.some((e) => keyOf(e, back.p.name) === undefined) || val(back.p.name) === undefined, run: () => { const v = val(back.p.name)!.toLowerCase(), l = ed.doc.entities().filter((e) => keyOf(e, back.p.name)?.toLowerCase() === v && ed.isVisible(e.uid) && !ed.isLocked(e.uid)).map((e) => e.uid); ed.doc.select(l); ed.say(l.length === 1 ? 'Nothing else has this value.' : `Selected ${l.length} entities.`); } }, null, { name: `Reset ${back.p.label}`, off: es.every((e) => (keyOf(e, back.p.name) ?? back.p.def) === back.p.def), run: () => put(back.p.name, back.p.def === '' ? undefined : back.p.def) }]} />}
    {(c?.props.length ?? 0) > 12 && <div className="find"><Search size={14} aria-hidden /><input type="search" aria-label="Find a property" placeholder="Find a property" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
    {!q && real && (es.some((e) => keyOf(e, 'vscripts')?.trim()) ? val('vscripts') !== undefined : /^logic_script$/i.test(cls ?? '')) && <ScriptButton ed={ed} ui={ui} es={es} value={val('vscripts')} />}
    {!q && real && <PreviewButton ed={ed} />}
    {!q && own.l.length > 0 && <section><h3>Instance settings</h3><div className="rows">{own.l.map((x) => { const v = same(es.map((e) => own.read(e, x.name))), mixed = es.length > 1 && v === undefined && es.some((e) => own.read(e, x.name) !== undefined); return <PropRow key={x.name} ed={ed} ui={ui} p={{ name: x.name, label: x.name.replace(/^\$/, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), type: x.type, def: x.def, help: 'The instance fills this in wherever it says ' + x.name + '.' }} value={v === '???' ? undefined : v} mixed={mixed} onCommit={(n) => own.write(x.name, n)} />; })}</div></section>}
    {groups.map(([n, l], i) => <Fragment key={n}>{l.length > 0 && <section><h3>{n}</h3><div className="rows">{l.map((p) => one(ways(p)))}</div></section>}{i === 1 && !q && real && es.length === 1 && /^trigger_catapult$/i.test(cls ?? '') && <Throws ed={ed} e={es[0]} save={save} />}{i === 1 && flagRows.length > 0 && <section><h3>Flags</h3><div className="rows">{flagRows}</div></section>}</Fragment>)}
    {other.length > 0 && !q && <section><h3 title="Keys this game's entity list does not describe.">Other keys</h3><div className="rows">{other.map((k) => <div key={k} className="row"><label title={k}>{k}</label><div className="ctl"><Field aria-label={k} value={val(k) ?? ''} onCommit={(v) => put(k, v)} /><IconButton icon={Trash2} label={`Remove ${k}`} onClick={() => put(k, undefined)} /></div></div>)}</div></section>}
    {!q && <AddKey onAdd={(k) => put(k, '')} />}
    {!q && real && <section><h3 title="A note for whoever works on the map. The game ignores it.">Comment</h3><Field aria-label="Comment" value={same(es.map(noteOf)) ?? ''} mixed={same(es.map(noteOf)) === undefined} onCommit={(v) => save('Change comment', (x) => ({ ...x, ed: { ...x.ed, extra: [...x.ed.extra.filter((k) => k.key !== 'comments'), ...(v.trim() ? [{ key: 'comments', value: v.trim().replace(/"/g, "'") }] : [])] } }))} /></section>}
    {q && !rest.length && !flagRows.length && <p className="none">None found.</p>}
  </div>;
}
/** The properties every one of these lists has, with only the flags they agree on. */
function shared(l: Prop[][]): Prop[] {
  return (l[0] ?? []).flatMap((p) => { const same = l.slice(1).map((x) => x.find((q) => q.name.toLowerCase() === p.name.toLowerCase() && q.type === p.type)); if (same.some((q) => !q)) return []; if (p.type !== 'flags') return [p]; const choices = (p.choices ?? []).filter((x) => same.every((q) => q!.choices?.some((y) => y.value === x.value && y.name === x.name))); return choices.length ? [{ ...p, choices }] : []; });
}
/** Every key as the file has it, known or not. */
function Raw({ e, save }: { e: Entity | undefined; save: Save }) {
  if (!e) return <p className="none pad">Select one entity to see its keys.</p>;
  const put = (i: number, kv: [string, string] | null) => save('Change key', (x) => ({ ...x, keys: x.keys.flatMap((y, k) => (k !== i ? [y] : kv ? [kv] : [])) }));
  return <div className="scroll pad"><div className="rows raw">{e.keys.map(([k, v], i) => /^classname$/i.test(k) ? null : <div key={i} className="row"><Field aria-label="Key" value={k} onCommit={(n) => n.trim() && put(i, [n.trim(), v])} /><div className="ctl"><Field aria-label={`Value of ${k}`} value={v} onCommit={(n) => put(i, [k, n])} /><IconButton icon={Trash2} label={`Remove ${k}`} onClick={() => put(i, null)} /></div></div>)}</div><AddKey onAdd={(k) => save('Add key', (x) => ({ ...x, keys: [...x.keys, [k, '']] }))} /></div>;
}
/** A list to choose from that also takes something typed. */
function Choice({ id, p, value, mixed, onCommit }: { id: string; p: Prop; value: string; mixed: boolean; onCommit(v: string): void }) {
  const [typing, set] = useState(false), l = p.choices!.map((x) => [x.value, x.name] as [string, string]), known = !value || l.some(([v]) => v === value), free = !(p.type === 'boolean' || (l.length === 2 && l.every(([v]) => v === '0' || v === '1')));
  if (typing) return <Field id={id} autoFocus value={value} onCommit={(v) => { onCommit(v); set(false); }} onKeyUp={(e) => e.key === 'Escape' && set(false)} onBlurCapture={() => window.setTimeout(() => set(false))} />;
  return <Select id={id} value={mixed ? '' : value} options={[...(mixed ? [['', 'Different values'] as [string, string]] : []), ...(known ? [] : [[value, value] as [string, string]]), ...l, ...(free ? [['\0type', 'Type a value…'] as [string, string]] : [])]} onChange={(v) => (v === '\0type' ? set(true) : onCommit(v))} />;
}
const formName = (f: Mdl['parts'][number]['forms'][number], i: number) => !f.meshes.length ? 'Nothing' : f.name.split(/[\\/]/).pop()!.replace(/\.(smd|dmx)$/i, '') || `Form ${i + 1}`;
/** The looks a model comes with, by name instead of by number. */
function ModelRows({ mdl, names, p, value, onCommit }: { mdl: Mdl; names(skin: number): string[]; p: Prop; value: string | undefined; onCommit(v: string): void }) {
  const n = Math.max(0, Math.floor(Number(value ?? p.def) || 0)), tip = [p.help, `Key: ${p.name}`].filter(Boolean).join('\n');
  if (p.name.toLowerCase() === 'skin') { const base = names(0), label = (i: number) => { const l = names(i), d = l.find((x, k) => x !== base[k]) ?? l[0]; return d ? `${i} (${d.split('/').pop()})` : String(i); }; return <Row label="Skin" tip={tip} htmlFor="p-skin"><Select id="p-skin" value={String(n)} options={mdl.skins.map((_, i) => [String(i), label(i)])} onChange={onCommit} /></Row>; }
  return <>{mdl.parts.map((q, i) => { if (q.forms.length < 2) return null; const at = Math.floor(n / q.base) % q.forms.length; return <Row key={i} label={q.name.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()) || 'Body'} tip={tip} htmlFor={`p-body-${i}`}><Select id={`p-body-${i}`} value={String(at)} options={q.forms.map((f, k) => [String(k), formName(f, k)])} onChange={(v) => onCommit(String(n + (Number(v) - at) * q.base))} /></Row>; })}</>;
}
function AddKey({ onAdd }: { onAdd(k: string): void }) { const [k, set] = useState<string | null>(null); return k === null ? <Button small icon={Plus} onClick={() => set('')}>Add key</Button> : <form className="line" onSubmit={(e) => { e.preventDefault(); if (k.trim()) onAdd(k.trim()); set(null); }}><input autoFocus aria-label="Key name" placeholder="Key name" value={k} onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && set(null)} /><Button type="submit">Add</Button></form>; }

/** What the entity is attached to, and which point of that model. */
function ParentRows({ ed, p, es, value, onCommit }: { ed: Editor; p: Prop; es: Entity[]; value: string | undefined; onCommit(v: string): void }) {
  const mixed = value === undefined && es.some((e) => keyOf(e, p.name) !== undefined), { name, point } = splitParent(value), to = name ? ed.doc.named(name)[0] : undefined, spots = to ? ed.scene.points(to, true).map((x) => x.name) : [], on = ed.ties.active, uids = es.map((e) => e.uid);
  const known = spots.find((s) => s.toLowerCase() === point.toLowerCase());
  return <>
    <Row label={p.label} tip={[p.help, `Key: ${p.name}`].filter(Boolean).join('\n')} htmlFor="p-parentname"><Combo id="p-parentname" value={name} mixed={mixed} options={() => [...new Set(ed.doc.entities().filter((e) => !uids.includes(e.uid)).map(nameOf).filter(Boolean))].sort()} onCommit={(v) => { if (v !== name) onCommit(v); }} /><IconButton icon={Crosshair} label="Click it in the map" aria-pressed={on} onClick={() => ed.ties.start(es)} /><IconButton icon={ArrowRight} label={`Go to ${name || 'parent'}`} disabled={!to} onClick={() => ed.goTo([to!.uid])} /></Row>
    {(spots.length > 0 || point) && <Row label="Attachment point" tip={'A named spot on the parent\'s model. This entity keeps its distance to it and follows the model\'s animation.\nKey: parentname, after the comma'} htmlFor="p-point"><Select id="p-point" value={known ?? point} options={[['', 'None'], ...(point && !known ? [[point, `${point} (not on this model)`] as [string, string]] : []), ...spots.map((s) => [s, s] as [string, string])]} onChange={(v) => to && ed.ties.set(uids, to, v || undefined)} /><IconButton icon={LocateFixed} label="Move to the point" disabled={!known || !es.some((e) => ed.ties.off(e) > 0.01)} onClick={() => ed.ties.moveTo(uids)} /></Row>}
  </>;
}
/** The animation a prop shows, with a way to watch it. */
function AnimRow({ ed, p, model, name, value, mixed, onCommit }: { ed: Editor; p: Prop; model: string; name: string; value: string | undefined; mixed: boolean; onCommit(v: string): void }) {
  const v = value ?? '', on = ed.lib.isPlaying(name); useEffect(() => { ed.lib.animations(model); }, [model]);
  return <Row label={p.label} tip={[p.help, `Key: ${p.name}`].filter(Boolean).join('\n')} htmlFor="p-DefaultAnim"><Combo id="p-DefaultAnim" value={v} mixed={mixed} options={() => ed.lib.animations(model)} onCommit={onCommit} /><IconButton icon={on ? Square : Play} label={on ? 'Stop' : 'Play'} disabled={!v || !name} onClick={() => { ed.lib.play(name, !on); ed.redraw(); ed.notify(); }} /></Row>;
}
/** The faces a key lists. They are outlined in the map. */
function FaceRow({ ed, p, es }: { ed: Editor; p: Prop; es: Entity[] }) {
  const l = facesOf(es[0], p.name), alike = es.every((e) => facesOf(e, p.name).join() === l.join()), on = ed.faces.on?.key === p.name, uids = es.map((e) => e.uid); useEffect(() => () => { if (ed.faces.on?.key === p.name) ed.faces.stop(); }, [uids.join()]);
  return <Row label={p.label} tip={[p.help, `Key: ${p.name}`].filter(Boolean).join('\n')}><span className="value">{!alike ? 'Different values' : l.length === 1 ? '1 face' : l.length ? `${l.length} faces` : 'None'}</span><Button icon={SquareDashedMousePointer} aria-pressed={on} onClick={() => (on ? ed.faces.stop() : ed.faces.start(uids, p.name))}>{on ? 'Done' : 'Pick'}</Button><IconButton icon={Eraser} label="Clear" disabled={alike && !l.length} onClick={() => ed.doc.edit('Clear faces', (t) => { for (const e of es) t.set(withKey(t.get(e.uid) as Entity, p.name, '')); })} /></Row>;
}
function FileRow({ ed, id, v, mixed, onCommit }: { ed: Editor; id: string; v: string; mixed: boolean; onCommit(v: string): void }) {
  const browse = async () => { const f = await window.api.pickOpen(true, ed.path?.replace(/[\\/][^\\/]*$/, '')); if (!f) return; const r = instancePath(ed, f); if (r) onCommit(r); else ed.say("Instances must be in the map's folder or the game's maps folder.", true); };
  return <><Field id={id} value={v} mixed={mixed} onCommit={onCommit} /><IconButton icon={Folder} label="Browse maps" onClick={() => void browse()} /></>;
}
function EffectField({ ed, ui, id, v, mixed, onCommit }: { ed: Editor; ui: Ui; id: string; v: string; mixed: boolean; onCommit(v: string): void }) { useEffect(() => { ed.particles.list(); }, []); return <><Combo id={id} value={v} mixed={mixed} options={() => ed.particles.list()} onCommit={onCommit} /><IconButton icon={Folder} label="Browse effects" onClick={() => ui.open({ id: 'effects', arg: { value: v, onPick: onCommit } })} /></>; }
function ScapeField({ ed, id, p, v, mixed, onCommit }: { ed: Editor; id: string; p: Prop; v: string; mixed: boolean; onCommit(v: string): void }) {
  const a = ed.lib.audio, none = mixed || !v || /^nothing$/i.test(v); useEffect(() => { void a.loadScapes(); }, []);
  return <><Combo id={id} value={v} mixed={mixed} options={() => (a.scapes.size ? [...a.scapes.values()].map((s) => s.name).sort() : p.choices!.map((x) => x.value))} onCommit={onCommit} /><IconButton icon={Pencil} label="Edit the soundscape" disabled={none} onClick={() => void editScape(ed, v)} /><PlayButton ed={ed} name={none ? '' : v} scape /></>;
}
/** What an instance asks for, by its own names, instead of numbered slots. */
function parms(ed: Editor, es: Entity[], save: Save) {
  const file = same(es.map((e) => (classOf(e) === 'func_instance' ? keyOf(e, 'file') ?? '' : ''))), data = file ? ed.lib.instance(ed.path, file) : null, l = data ? parmsOf(data) : [];
  const slot = (e: Entity, name: string) => e.keys.filter(([k, v]) => /^replace\d+$/i.test(k) && v.trim().split(/\s+/)[0].toLowerCase() === name.toLowerCase()).pop();
  const read = (e: Entity, name: string) => { const s = slot(e, name)?.[1].trim(); return s === undefined ? undefined : /^\S+\s+(.*)$/.exec(s)?.[1] ?? ''; };
  const write = (name: string, v: string) => save('Change ' + name, (e) => { let k = slot(e, name)?.[0]; if (!k) { let n = 1; while (keyOf(e, `replace${String(n).padStart(2, '0')}`)) n++; k = `replace${String(n).padStart(2, '0')}`; } return withKey(e, k, `${name} ${v}`); });
  return { l, read, write, taken: (k: string) => es.every((e) => { const v = keyOf(e, k); return !!v && l.some((p) => p.name.toLowerCase() === v.trim().split(/\s+/)[0].toLowerCase()); }) };
}
function PropRow({ ed, ui, p, value, mixed, onCommit }: { ed: Editor; ui: Ui; p: Prop; value: string | undefined; mixed: boolean; onCommit(v: string): void }) {
  const v = value ?? (mixed ? '' : p.def), id = 'p-' + p.name, tip = [p.help, `Key: ${p.name}`].filter(Boolean).join('\n');
  const names = () => {
    const ents = ed.doc.entities().filter((e) => !hiddenIn(ed.doc, e.uid)), kinds = (f: (k: string) => boolean) => [...(ed.lib.fgd?.classes.values() ?? [])].filter((k) => f(k.kind)).map((k) => k.name);
    const l = p.type === 'filterclass' ? ents.filter((e) => /^filter_/i.test(classOf(e))).map(nameOf) : p.type === 'npcclass' ? kinds((k) => k === 'npcclass') : p.type === 'pointentityclass' ? kinds((k) => !/^(base|solid)class$/.test(k)) : [...ents.map(nameOf), ...(p.type === 'target_name_or_class' ? ents.map(classOf) : [])];
    return [...new Set(l.filter(Boolean))].sort();
  };
  // Sprites are named with their file type, materials are not.
  const ext = p.type === 'sprite' && (/\.vmt$/i.test(p.def) || /\.vmt$/i.test(v) || p.name.toLowerCase() === 'model');
  const pick = (dialog: 'models' | 'materials') => ui.open({ id: dialog, arg: { value: dialog === 'materials' ? v.replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.vmt$/i, '') : v, onPick: (m: string) => onCommit(ext && dialog === 'materials' ? m + '.vmt' : m) } });
  let c;
  if (p.choices && p.name.toLowerCase() === 'soundscape') c = <ScapeField ed={ed} id={id} p={p} v={v} mixed={mixed} onCommit={onCommit} />;
  else if (p.choices && p.type !== 'flags') {
    // Yes/No style lists are fixed; longer ones may still take a typed value.
    c = <Choice id={id} p={p} value={v} mixed={mixed} onCommit={onCommit} />;
  } else if (p.type === 'boolean') c = <Select id={id} value={mixed ? '' : v || '0'} options={[['0', 'No'], ['1', 'Yes']]} onChange={onCommit} />;
  else if (/^color(255|1)$/.test(p.type)) {
    c = <><ColorPick ed={ed} name={p.name} label={p.label} value={v} unit={p.type === 'color1' ? 1 : 255} onCommit={onCommit} /><Field id={id} value={v} mixed={mixed} onCommit={onCommit} /></>;
  } else if (/^(studio|sprite_model|model)/.test(p.type) || (p.name === 'model' && p.type === 'studio')) c = <><Field id={id} value={v} mixed={mixed} onCommit={onCommit} /><IconButton icon={Folder} label="Browse models" onClick={() => pick('models')} /></>;
  else if (p.type === 'instance_file' || (p.name.toLowerCase() === 'file' && /instance/.test(p.type))) c = <FileRow ed={ed} id={id} v={v} mixed={mixed} onCommit={onCommit} />;
  else if (p.type === 'particlesystem') c = <EffectField ed={ed} ui={ui} id={id} v={v} mixed={mixed} onCommit={onCommit} />;
  else if (/^(material|sprite|decal)$/.test(p.type)) c = <><Field id={id} value={v} mixed={mixed} onCommit={onCommit} /><IconButton icon={Folder} label="Browse textures" onClick={() => pick('materials')} /></>;
  else if (/^(target_|filterclass|npcclass|pointentityclass)/.test(p.type)) {
    const t = p.type !== 'target_source' && v ? ed.doc.named(v) : [];
    c = p.type === 'target_source' ? <Field id={id} value={v} mixed={mixed} onCommit={onCommit} /> : <><Combo id={id} value={v} mixed={mixed} options={names} onCommit={onCommit} />{!/^(npc|pointentity)class/.test(p.type) && <PickButton ed={ed} onPick={onCommit} />}<IconButton icon={ArrowRight} label={`Go to ${v || 'target'}`} disabled={!t.length} onClick={() => ed.goTo(t.map((e) => e.uid))} /></>;
  } else if (p.type === 'angle') {
    const at = compass(v || '0 0 0'), roll = (parseVec(v)[2] % 360) !== 0, word = mixed || !at || roll ? 'custom' : at, aim = (on: boolean) => { ed.turning = on ? p.name.toLowerCase() : null; ed.redraw(); };
    c = <><span className="aimfield" onFocus={() => aim(true)} onBlur={() => aim(false)}><Field id={id} value={v} mixed={mixed} onCommit={onCommit} /></span>
      <Select aria-label={`${p.label} by name`} title={'North is up in the top view.\nCamera uses the way the 3D view is looking.'} value={word} options={[...(word === 'custom' ? [['custom', 'Custom'] as [string, string]] : []), ...COMPASS.map(([n]) => [n, n] as [string, string]), ['camera', 'Camera']]} onChange={(x) => { const cam = ed.views.find((q) => !q.flat)!, to = x === 'camera' ? `${Math.round(cam.pitch)} ${Math.round(((cam.yaw % 360) + 360) % 360)} 0` : COMPASS.find(([n]) => n === x)?.[1]; if (to) onCommit(to); }} /><IconButton icon={Compass} label="Point it with an arrow" onClick={() => ui.open({ id: 'aim', arg: { uids: ed.doc.selectedEntities().map((e) => e.uid), key: p.name } })} /></>;
  } else if (p.type === 'sound') c = <><Combo id={id} value={v} mixed={mixed} options={() => { void ed.lib.audio.load(); return [...ed.lib.audio.cues.keys(), ...ed.lib.sounds]; }} onCommit={onCommit} /><IconButton icon={Folder} label="Browse sounds" onClick={() => ui.open({ id: 'sounds', arg: { value: v, onPick: onCommit } })} /><PlayButton ed={ed} name={v} /></>;
  else if (p.type === 'scene') c = <><Combo id={id} value={v} mixed={mixed} options={() => ed.lib.scenes} onCommit={onCommit} /><IconButton icon={Folder} label="Browse voice lines" onClick={() => ui.open({ id: 'sounds', arg: { value: v, scenes: true, onPick: onCommit } })} /><PlayButton ed={ed} name={v && !/\.vcd$/i.test(v) ? v + '.vcd' : v} /></>;
  else if (p.type === 'scriptlist') c = <><Combo id={id} value={v} mixed={mixed} options={() => [...new Set([...ed.project.scripts.keys(), ...ed.lib.scripts].map((x) => scriptKey(x) + '.nut'))].sort()} onCommit={onCommit} /><IconButton icon={FileCode2} label="Open in a tab" disabled={mixed || !v.trim()} onClick={() => void (async () => { for (const n of v.trim().split(/\s+/).reverse()) await ed.project.openScript(n); })()} /></>;
  else if (p.name.toLowerCase() === 'skyname') c = <Combo id={id} value={v} mixed={mixed} options={() => ed.lib.materials.filter((m) => /^skybox\/.*up$/.test(m)).map((m) => m.slice(7, -2))} onCommit={onCommit} />;
  else c = <Field id={id} value={v} mixed={mixed} readOnly={p.readonly} onCommit={onCommit} />;
  return <Row label={p.label} tip={tip} htmlFor={id}>{c}</Row>;
}

function Faces({ ed, ui }: { ed: Editor; ui: Ui }) {
  const tool = ed.tool as FaceTool, l = tool.sides(), n = l.length;
  const num = (f: (s: Side) => number) => { if (!n) return null; const a = f(l[0].side); return l.every((x) => Math.abs(f(x.side) - a) < 1e-4) ? a : null; };
  const edit = (name: string, f: Parameters<FaceTool['edit']>[1]) => tool.edit(name, f, name);
  const mats = [...new Set(l.map((x) => x.side.material.toLowerCase()))];
  const tex = (s: Side) => { const m = ed.lib.material(s.material); return [m.width, m.height] as [number, number]; };
  const one = tool.asOne && n > 1, faceOf = (x: { solid: Solid; i: number }) => geoOf(x.solid).faces[x.i];
  /** Lines textures up with the edges of their face, or of all picked faces together. */
  const just = (h: Just, times: [number, number] = [1, 1]) => {
        edit(h === 'fit' ? 'Fit texture' : 'Line up texture', (s0, solid, i) => {
      // Only faces that point the same way can share one texture; the others go by their own direction.
      const flat = (x: Side) => cross3(x.plane[1].map((v, k) => v - x.plane[0][k]) as Vec3, x.plane[2].map((v, k) => v - x.plane[0][k]) as Vec3), n0 = flat(s0), mates = one ? l.filter((x) => Math.abs(flat(x.side).reduce((t, v, k) => t + v * n0[k], 0)) > 0.99) : [], lead = one ? mates[0].side : s0;
      const s = one ? { ...s0, u: { ...lead.u }, v: { ...lead.v }, rotation: lead.rotation } : s0;
      return justify(s, one ? mates.flatMap(faceOf) : faceOf({ solid, i }), tex(s), h, times);
    });
  };
  const reps = (k: 'u' | 'v') => { if (!n) return null; const x = l[0], q = spanOf(x.side, one ? l.flatMap(faceOf) : faceOf(x)), b = k === 'u' ? q.u1 - q.u0 : q.v1 - q.v0; return Math.round(b / tex(x.side)[k === 'u' ? 0 : 1] * 100) / 100; };
  const about = (name: string, f: (s: Side, p: Vec3) => Side) => { const c = middle(l.flatMap(faceOf)); edit(name, (s, solid, i) => f(s, one ? c : middle(geoOf(solid).faces[i]))); };
  const grow = (refs: { uid: number; side: number }[]) => { tool.faces = refs; ed.redraw(); ed.notify(); };
  const turn = (deg: number) => edit('Rotate texture', (s) => {
    const { n: nn } = { n: cross3(s.u.axis, s.v.axis) }, a = (deg - s.rotation) * Math.PI / 180, r = (v: Vec3): Vec3 => { const c = cross3(nn, v), k = Math.cos(a), q = Math.sin(a); return v.map((x, i) => Math.round((x * k + c[i] * q) * 1e6) / 1e6 + 0) as Vec3; };
    return { ...s, u: { ...s.u, axis: r(s.u.axis) }, v: { ...s.v, axis: r(s.v.axis) }, rotation: deg };
  });
  return <div className="scroll pad">
    <section><h3>Texture</h3><button type="button" className="matbig" title={ed.prefs.material} onClick={() => ui.open({ id: 'materials', arg: { value: ed.prefs.material, onPick: (m: string) => { ed.useMaterial(m); if (n) edit('Apply texture', (s) => ({ ...s, material: m })); } } })}><Thumb ed={ed} name={ed.prefs.material} /><span>{ed.prefs.material}</span></button>
      {ed.prefs.recentMats.length > 1 && <div className="recent">{ed.prefs.recentMats.slice(1, 9).map((m) => <button key={m} type="button" title={m} aria-label={m} onClick={() => ed.useMaterial(m)}><Thumb ed={ed} name={m} /></button>)}</div>}
      <div className="line"><Button kind="primary" disabled={!n} onClick={() => { edit('Apply texture', (s) => ({ ...s, material: ed.prefs.material })); }}>Apply to {n === 1 ? 'face' : `${n} faces`}</Button>{mats.length === 1 && mats[0] !== ed.prefs.material.toLowerCase() && <Button onClick={() => ed.useMaterial(mats[0])} title={mats[0]}>Pick up</Button>}
        <Button disabled={n !== 1} title={'Remembers the scale, shift and rotation of this face.\nAlt click on a face does the same.'} onClick={() => { tool.sample = l[0].side; ed.say('Copied how the texture lies.'); }}>Copy fit</Button><Button disabled={!n || !tool.sample} title="Gives these faces the scale, shift and rotation that were copied. Their texture stays." onClick={() => edit('Paste fit', (s) => { const a = tool.sample!, w = wrapFrom(a, s); return { ...s, u: { ...w.u, scale: a.u.scale, shift: a.u.shift }, v: { ...w.v, scale: a.v.scale, shift: a.v.shift }, rotation: a.rotation }; })}>Paste fit</Button></div></section>
    {n > 0 && <><section><h3>{n === 1 ? 'Face' : `${n} faces`}</h3><div className="grid2">
      <span /><span className="colh">X</span><span className="colh">Y</span>
      <label title="Map units per texture pixel. Larger numbers make the texture bigger.">Scale</label><Num aria-label="Scale X" step={0.05} value={num((s) => s.u.scale)} onCommit={(v) => v && edit('Scale texture', (s) => ({ ...s, u: { ...s.u, scale: v } }))} /><Num aria-label="Scale Y" step={0.05} value={num((s) => s.v.scale)} onCommit={(v) => v && edit('Scale texture', (s) => ({ ...s, v: { ...s.v, scale: v } }))} />
      <label>Shift</label><Num aria-label="Shift X" value={num((s) => s.u.shift)} onCommit={(v) => edit('Shift texture', (s) => ({ ...s, u: { ...s.u, shift: v } }))} /><Num aria-label="Shift Y" value={num((s) => s.v.shift)} onCommit={(v) => edit('Shift texture', (s) => ({ ...s, v: { ...s.v, shift: v } }))} />
      <label title="How many times the texture fits across the face.">Repeats</label><Num aria-label="Repeats X" min={0.01} value={reps('u')} onCommit={(v) => just('fit', [v, reps('v') || 1])} /><Num aria-label="Repeats Y" min={0.01} value={reps('v')} onCommit={(v) => just('fit', [reps('u') || 1, v])} /></div>
      <div className="rows"><Row label="Rotation" htmlFor="f-r"><Num id="f-r" step={15} value={num((s) => s.rotation)} onCommit={turn} /></Row>
        <Row label="Lightmap" tip="Size of each lighting sample in map units. Smaller numbers give sharper shadows and take longer to compile." htmlFor="f-l"><Num id="f-l" min={1} value={num((s) => s.lightmap)} onCommit={(v) => edit('Lightmap scale', (s) => ({ ...s, lightmap: v }))} /></Row>
        <Row label="Edges" tip="Smooth makes light blend across the edges between these faces, so curves look round in the game."><Select aria-label="Edges" value={num((s) => s.smoothing) === null ? 'mixed' : num((s) => s.smoothing) ? 'smooth' : 'hard'} options={[...(num((s) => s.smoothing) === null ? [['mixed', 'Mixed']] as [string, string][] : []), ['hard', 'Hard'], ['smooth', 'Smooth']]} onChange={(v) => v !== 'mixed' && edit('Edge smoothing', (s) => ({ ...s, smoothing: v === 'smooth' ? s.smoothing || 1 : 0 }))} /></Row>
        {num((s) => s.smoothing) !== 0 && <Row label="Smooth group" tip="Light only blends between faces that share a group. A face can be in several, which other editors can set."><Select aria-label="Smooth group" value={(() => { const v = num((s) => s.smoothing); return v === null ? '' : v & (v - 1) ? 'many' : String(32 - Math.clz32(v)); })()} options={[...(num((s) => s.smoothing) === null ? [['', 'Mixed']] : []), ...((num((s) => s.smoothing) ?? 0) & ((num((s) => s.smoothing) ?? 0) - 1) ? [['many', 'Several']] : []), ...Array.from({ length: 32 }, (_, i) => [String(i + 1), String(i + 1)])] as [string, string][]} onChange={(v) => Number(v) && edit('Smooth group', (s) => ({ ...s, smoothing: (1 << (Number(v) - 1)) >>> 0 }))} /></Row>}</div></section>
      <section><h3>Change</h3><div className="btns three"><Button onClick={() => about('Flip texture', (s, p) => flipAt(s, p, true))}>Flip X</Button><Button onClick={() => about('Flip texture', (s, p) => flipAt(s, p, false))}>Flip Y</Button><Button onClick={() => about('Rotate texture', (s, p) => turnAt(s, p, 90))}>Turn 90</Button>
        <Button title="Sets the scale back to the usual 0.25." onClick={() => about('Reset texture scale', (s, p) => scaleAt(s, p, 0.25 / s.u.scale, 0.25 / s.v.scale))}>Reset scale</Button><Button title="Shifts each face by a random amount, so repeats stand out less." onClick={() => edit('Random shift', (s) => { const [w, h] = tex(s); return { ...s, u: { ...s.u, shift: Math.floor(Math.random() * w / 16) * 16 }, v: { ...s.v, shift: Math.floor(Math.random() * h / 16) * 16 } }; })}>Random</Button><Button title="Sets shift and rotation back to zero, lined up with the map." onClick={() => edit('Reset texture', (s) => { const a = alignSide(s, 'world'); return { ...a, u: { ...a.u, scale: 0.25, shift: 0 }, v: { ...a.v, scale: 0.25, shift: 0 } }; })}>Reset all</Button></div></section>
      <section><h3>Pick more</h3><div className="btns two"><Button title={'Every touching face on the same flat surface with this texture.\nDouble click a face'} onClick={() => { tool.spread(); ed.redraw(); ed.notify(); }}>Same surface</Button><Button title="Every face of the brush." onClick={() => grow([...new Map(l.map((x) => [x.solid.uid, x.solid])).values()].flatMap((s) => s.sides.map((_, side) => ({ uid: s.uid, side }))))}>Whole brush</Button>
        <Button title="Every visible face in the map with this texture." onClick={() => grow([...ed.doc.objects.values()].flatMap((o) => (o.kind === 'solid' && ed.isVisible(o.uid) && !ed.isLocked(o.uid) ? o.sides.flatMap((s, side) => (mats.includes(s.material.toLowerCase()) ? [{ uid: o.uid, side }] : [])) : [])))}>Same texture</Button><Button title="Other faces of these brushes pointing the same way." onClick={() => { const ns = l.map((x) => geoOf(x.solid).planes[x.i].n); grow([...ed.doc.objects.values()].flatMap((o) => (o.kind === 'solid' && l.some((x) => x.solid.parent === o.parent && ed.doc.whole(x.solid.uid).includes(o.uid)) ? o.sides.flatMap((_, side) => { const m = geoOf(o).planes[side].n; return ns.some((q) => q[0] * m[0] + q[1] * m[1] + q[2] * m[2] > 0.99) ? [{ uid: o.uid, side }] : []; }) : []))); }}>Same direction</Button></div></section>
      <section><h3>Line up</h3>{n > 1 && <Toggle on={tool.asOne} tip="Lines the texture up across all picked faces as if they were one." onClick={() => { tool.asOne = !tool.asOne; ed.notify(); }}>Treat as one</Toggle>}<div className="btns"><Button onClick={() => just('fit')}>Fit</Button><Button onClick={() => just('c')}>Center</Button><Button onClick={() => just('l')}>Left</Button><Button onClick={() => just('r')}>Right</Button><Button onClick={() => just('t')}>Top</Button><Button onClick={() => just('b')}>Bottom</Button>
        <Button title="Lines the texture up with the map's axes, so it continues across neighboring brushes." onClick={() => edit('Align to world', (s) => alignSide(s, 'world'))}>To world</Button><Button title="Lays the texture flat on the face, so slopes are not stretched." onClick={() => edit('Align to face', (s) => alignSide(s, 'face'))}>To face</Button><Button title="Lays the texture flat to the 3D camera, as if it were projected from here." onClick={() => edit('Align to view', (s) => { const v = ed.eyes, n = cross3(s.plane[1].map((x, k) => x - s.plane[0][k]) as Vec3, s.plane[2].map((x, k) => x - s.plane[0][k]) as Vec3), f = v.forward, h = Math.hypot(f[0], f[1]) || 1, right: Vec3 = [f[1] / h, -f[0] / h, 0], down = cross3(f, right); if (Math.abs(f.reduce((t, x, k) => t + x * n[k], 0)) < 0.05) return s; const at = (a: Vec3, z: number, half: number) => Math.round(half - a.reduce((t, x, k) => t + x * v.eye[k], 0) / z), [w, t] = tex(s); return { ...s, u: { ...s.u, axis: right, shift: at(right, s.u.scale, w / 2) }, v: { ...s.v, axis: down, shift: at(down, s.v.scale, t / 2) }, rotation: 0 }; })}>To view</Button></div></section>
      <section><h3 title="Boxes drawn on a texture, such as trims and panels. Mallet picks the one that suits each face and stretches it to fit.">Hotspots</h3><div className="btns two"><Button disabled={!mats.filter((m) => ed.hotspots.get(m)?.length).length} title={'Fills each face with the hotspot that suits it best. Click again for another.\nHold Alt to use the second set.'} onClick={(e) => { const all = one ? l.flatMap(faceOf) : null; edit('Fit to hotspot', (s, solid, i) => { const g = geoOf(solid); return fitRect(s, all ?? g.faces[i], g.planes[i].n, ed.hotspots.get(s.material) ?? [], { alt: e.altKey }); }); }}>Fit to hotspot</Button><Button disabled={mats.length !== 1} onClick={() => ui.open({ id: 'hotspots', arg: mats[0] })}>Edit…</Button></div></section></>}
    {!n && <p className="none">Click a face in the 3D view.</p>}
  </div>;
}
/** Terrain made and changed as a whole. The brushes for it are in the view. */
function Terrain({ ed }: { ed: Editor }) {
  const tool = ed.tools.sculpt, l = tool.picks().map((f) => { const solid = ed.doc.objects.get(f.uid) as Solid; return { solid, i: f.side, side: solid.sides[f.side] }; }), land = l.filter((x) => x.side.disp), can = l.filter((x) => !x.side.disp && x.solid.parent === WORLD && geoOf(x.solid).faces[x.i].length === 4);
  const edit: FaceEdit = (name, f) => ed.tools.face.edit(name, f, name, l.map((x) => ({ uid: x.solid.uid, side: x.i })));
  if (!l.length) return <div className="scroll pad"><p className="none">Select a brush, or shape some ground.</p></div>;
  return <div className="scroll pad">{land.length > 0 && <section><h3>{land.length === 1 ? 'Piece' : `${land.length} pieces`}</h3><TerrainRows faces={land} edit={edit} /><div className="btns two"><Button kind="danger" onClick={() => edit('Remove terrain', (s) => (s.disp ? { ...s, disp: undefined } : s))}>Remove terrain</Button></div></section>}
    {can.length > 0 && <section><h3 title="Terrain, also called a displacement, is a face split into a grid you can shape.">Make terrain</h3><div className="btns three" aria-label="Make terrain">{([[2, 'Coarse'], [3, 'Medium'], [4, 'Fine']] as const).map(([p, name]) => <Button key={p} title={`Splits the face into ${2 ** p} by ${2 ** p} squares.\nOf a selected brush this is its top. Pick other faces with the Texture tool first.`} onClick={() => edit('Make terrain', (s, solid, i) => (solid.parent !== WORLD || s.disp ? s : makeTerrain(solid, i, p).sides[i]))}>{name}</Button>)}</div></section>}</div>;
}
type FaceEdit = (name: string, f: (s: Side, solid: Solid, i: number) => Side) => void;
/** Detail, collision and whole-face changes for the picked terrain. */
function TerrainRows({ faces, edit }: { faces: { side: Side; solid: Solid; i: number }[]; edit: FaceEdit }) {
  const all = <T,>(f: (d: Disp) => T) => { const v = f(faces[0].side.disp!); return faces.every((x) => f(x.side.disp!) === v) ? v : null; }, power = all((d) => d.power), flags = (d: Disp) => Number(String(d.flags).split(' ')[0]) || 0;
  const on = (name: string, f: (d: Disp, poly: Vec3[], n: Vec3) => Disp) => edit(name, (s, solid, i) => { const g = geoOf(solid); return s.disp && g.faces[i].length === 4 ? { ...s, disp: f(s.disp, g.faces[i], g.planes[i].n) } : s; });
  const [bumps, setBumps] = useState({ high: 32, wide: 256 });
  const move = (by: number) => on('Raise terrain', (d, p, n) => withPoints(d, p, n, dispPoints(d, p, n).map((q) => [q[0] + n[0] * by, q[1] + n[1] * by, q[2] + n[2] * by] as Vec3)));
  return <><div className="rows"><Row label="Detail" tip="How many squares the face is split into. Changing it keeps the shape."><Select aria-label="Detail" value={power === null ? '' : String(power)} options={[...(power === null ? [['', 'Mixed']] as [string, string][] : []), ['2', 'Coarse'], ['3', 'Medium'], ['4', 'Fine']]} onChange={(v) => v && on('Terrain detail', (d, p, n) => repower(d, p, n, +v))} /></Row></div>
    {([[2, 'Blocks physics objects'], [4, 'Blocks players and characters'], [8, 'Blocks shots']] as const).map(([bit, name]) => { const v = all((d) => !(flags(d) & bit)); return <label key={bit} className="check"><input type="checkbox" checked={!!v} ref={(e) => { if (e) e.indeterminate = v === null; }} onChange={(e) => { const x = e.target.checked; on('Terrain collision', (d) => ({ ...d, flags: String(x ? flags(d) & ~bit : flags(d) | bit) })); }} />{name}</label>; })}
    <div className="btns three"><Button title="Moves the whole surface out by one grid step of 8." onClick={() => move(8)}>Raise 8</Button><Button title="Moves the whole surface in by 8." onClick={() => move(-8)}>Lower 8</Button><Button title="Puts the surface back flat." onClick={() => on('Flatten terrain', (d, p, n) => withPoints(d, p, n, dispFlat(d, p)))}>Flatten</Button>
      <Button title="Makes the whole surface twice as high." onClick={() => on('Scale terrain', (d) => ({ ...d, distances: d.distances.map((x) => x * 2) }))}>Double</Button><Button title="Makes the whole surface half as high." onClick={() => on('Scale terrain', (d) => ({ ...d, distances: d.distances.map((x) => x / 2) }))}>Halve</Button><Button title="Turns bumps into dips and dips into bumps." onClick={() => on('Invert terrain', (d) => ({ ...d, distances: d.distances.map((x) => -x) }))}>Invert</Button></div>
    <div className="rows"><Row label="Bump height" tip="How far random bumps go up and down, in units."><Num aria-label="Bump height" value={bumps.high} min={1} max={2048} step={8} onCommit={(high) => setBumps({ ...bumps, high })} /></Row><Row label="Bump width" tip="How far apart the bumps are, in units."><Num aria-label="Bump width" value={bumps.wide} min={16} max={8192} step={32} onCommit={(wide) => setBumps({ ...bumps, wide })} /><Button title={'Adds random hills and dips on top of the shape. Each press adds different ones.\nPieces that lie side by side stay joined.'} onClick={() => { const seed = Math.floor(Math.random() * 1e6); on('Add bumps', (d, p, n) => withPoints(d, p, n, dispPoints(d, p, n).map((q) => add(q, mul(n, hills(q, bumps.wide, seed) * bumps.high))))); }}>Add bumps</Button></Row></div></>;
}
const cross3 = (a: Vec3, b: Vec3): Vec3 => { const c: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...c) || 1; return [c[0] / l, c[1] / l, c[2] / l]; };
export { dispFlat };

export function Outline({ ed }: { ed: Editor }) {
  const [q, setQ] = useState(''), d = ed.doc, from = useRef(0);
  const list = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    const gates = gatesOf(d).main;
    return d.entities().filter((e) => !hiddenIn(d, e.uid)).map((e) => ({ e, n: nameOf(e), c: gates.get(e.uid)?.kind ? `${gates.get(e.uid)!.kind} gate` : isNote(e) ? 'Note' : classOf(e) })).filter((x) => { if (!w.length) return true; const t = (x.n + ' ' + noteOf(x.e) + ' ' + x.e.keys.map(([, v]) => v).join(' ')).toLowerCase(); return w.every((y) => t.includes(y)); }).sort((a, b) => +!a.n - +!b.n || a.n.localeCompare(b.n) || a.c.localeCompare(b.c));
  }, [d, d.version, q]);
  const at = d.selection.size === 1 ? list.findIndex((x) => d.selection.has(x.e.uid)) : -1;
  return <div className="column">
    <Visgroups ed={ed} />
    <div className="find pad"><Search size={14} aria-hidden /><input type="search" aria-label="Find an entity" placeholder={`Find in ${list.length} ${list.length === 1 ? 'entity' : 'entities'}`} value={q} onChange={(e) => setQ(e.target.value)} />{q.trim() && <Button small disabled={!list.length} title="Selects everything found." onClick={() => d.select(list.map((x) => x.e.uid))}>Select all</Button>}</div>
    {list.length ? <VList count={list.length} row={44} focus={at} render={(i) => { const x = list[i]; return <button type="button" className="ent" aria-pressed={d.selection.has(x.e.uid)} onClick={(ev) => { if (ev.shiftKey) { const a = Math.min(from.current, i), b = Math.max(from.current, i); d.select(list.slice(a, b + 1).map((y) => y.e.uid)); return; } from.current = i; if (ev.ctrlKey) { const s = new Set(d.selection); if (s.has(x.e.uid)) s.delete(x.e.uid); else s.add(x.e.uid); d.select(s); } else ed.goTo([x.e.uid]); }}><b>{x.n || x.c}</b>{x.n ? <span>{x.c}</span> : isNote(x.e) ? <span>{noteOf(x.e)}</span> : /\.mdl$/i.test(keyOf(x.e, 'model') ?? '') && <span>{keyOf(x.e, 'model')!.split(/[\\/]/).pop()!.slice(0, -4)}</span>}</button>; }} /> : <p className="none pad">None found.</p>}
  </div>;
}
export function Problems({ ed }: { ed: Editor }) {
  const l = ed.problems, fixes = l.filter((p) => p.fix);
  return <div className="column">{fixes.length > 1 && <div className="pad"><Button onClick={() => { for (const p of fixes) p.fix!.run(); ed.check(); }}>Fix {fixes.length} of them</Button></div>}
    {l.length ? <VList count={l.length} row={60} render={(i) => { const p = l[i]; return <div className="prob"><button type="button" disabled={!p.uids.length && !p.open} onClick={() => { if (p.open) void ed.project.show(p.open.path, p.open.at); else ed.goTo(p.uids); }} title={p.text}><b className={p.level === 'error' ? 'bad' : 'warn'}>{p.level === 'error' ? 'Error' : 'Warning'}</b><span>{p.text}</span></button>{p.fix && <Button small onClick={() => { p.fix!.run(); ed.check(); }}>{p.fix.name}</Button>}</div>; }} /> : <p className="none pad">None found.</p>}</div>;
}
export function History({ ed }: { ed: Editor }) {
  const d = ed.doc, l = [...d.undoSteps, ...[...d.redoSteps].reverse()], now = d.undoSteps.length;
  const go = (n: number) => { while (d.undoSteps.length > n) d.undo(); while (d.undoSteps.length < n && d.redoSteps.length) d.redo(); };
  return <VList count={l.length + 1} row={32} focus={now} render={(i) => <button type="button" className="step" aria-current={i === now} data-later={i > now || undefined} onClick={() => go(i)}>{i ? l[i - 1].name : 'Opened'}</button>} />;
}
export { Toggle };
