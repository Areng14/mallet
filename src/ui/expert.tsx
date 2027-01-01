import { useState } from 'react';
import { ArrowDown, ArrowUp, Ellipsis, Plus, Settings2, SlidersHorizontal } from 'lucide-react';
import { PLAY } from '../core/args';
import { BASIC, type CompilePrefs, lightOf, LIGHTS, losesWork, moveStep, orderOf, ownStyle, type OwnStep, pickLight, presetOf, setupOf, type Style, STYLE, STYLE_MAX, styleOf, type Tool, usePreset } from '../core/expert';
import type { Editor } from '../view/editor';
import { Button, Field, IconButton, type Item, MenuButton, Row, Select } from './kit';

const QUALITY: Record<string, string> = { fast: 'Fast', full: 'Full' }, fileOf = (p: string) => p.split(/[\\/]/).pop()!;
/** Only Mallet's own lighting tool knows Ultra. */
export const ultraOk = (c: CompilePrefs) => !(c.advanced ?? [c.addons, c.mvis, c.mseal, c.mopt, c.mrad].includes(false)) || (c.mrad !== false && !c.tools?.vrad);
/** The choices of light, and the one in use. Valve's tool has one look of its own. */
export const lights = (c: CompilePrefs): [string, string][] => (ultraOk(c) ? LIGHTS : [['fast', 'Fast'], ['full', 'Full']]);
export const lightNow = (c: CompilePrefs, light = c.light) => (ultraOk(c) ? lightOf(light, c.look) : light === 'best' ? 'full' : light);
type Set = (p: Partial<CompilePrefs>) => void;
const PARTS: [keyof Style, string, string][] = [
  ['shine', 'Reflections', 'How strongly walls and glass reflect the room. At 0 they reflect nothing. Reflections need HDR lighting.'],
  ['glow', 'Lamp glow', 'How bright the glow around lamps and the light shafts under spotlights are.'],
  ['contrast', 'Contrast', 'How far dark and bright places are apart.'],
  ['color', 'Color', 'How strong colors are, and how much shadows turn cool and lit places warm.']];
/** The choice of light with a button for the strengths of Mallet's look, which open under it. `id` is for the label. */
export function LightRow({ c, set, id, label, tip, options, value, off }: { c: CompilePrefs; set: Set; id: string; label: string; tip: string; options: [string, string][]; value: string; off: boolean }) {
  const [open, setOpen] = useState(false), can = /mallet$/.test(value) && !off, s = styleOf(c.style), own = !!ownStyle(c.style);
  return <><Row label={label} tip={tip} htmlFor={id}><span className="line grow pick"><Select id={id} value={value} disabled={off} options={options} onChange={(v) => set(pickLight(v))} />
    <IconButton icon={SlidersHorizontal} label={can ? "Mallet's style" : "Mallet's style, for Full Mallet and Ultra Mallet"} disabled={!can} aria-expanded={open && can} aria-pressed={open && can} onClick={() => setOpen(!open)} /></span></Row>
    {open && can && <div className="rows style" role="group" aria-label="Mallet's style">
      {PARTS.map(([k, name, about]) => <Row key={k} label={name} tip={about} htmlFor={'c-s-' + k}><span className="line grow"><input id={'c-s-' + k} type="range" className="grow" min={0} max={STYLE_MAX} step={5} value={s[k]} aria-valuetext={`${s[k]}%`} onChange={(e) => set({ style: { ...s, [k]: Number(e.target.value) } })} /><output htmlFor={'c-s-' + k}>{s[k]}%</output></span></Row>)}
      <div className="line"><span className="grow" /><Button disabled={!own} onClick={() => set({ style: STYLE })}>Reset style</Button></div></div>}</>;
}
/** Puts the window back to how it was. */
interface Undo { text: string; was: CompilePrefs; step: string }

/** Picks a preset, and saves the choices as one. */
export function Presets({ ed, c, off }: { ed: Editor; c: CompilePrefs; off: boolean }) {
  const saved = ed.prefs.presets, now = presetOf(c, saved), [open, setOpen] = useState(false), [name, setName] = useState<string | null>(null), [undo, setUndo] = useState<(() => void) | null>(null);
  const shown = now ? now.name + (now.changed ? ' (changed)' : '') : 'Not saved', word = name?.trim() ?? '', taken = [...BASIC, ...saved].some((p) => p.name.toLowerCase() === word.toLowerCase());
  const save = (as: string) => { ed.set('presets', [...saved.filter((p) => p.name !== as), { name: as, set: structuredClone(setupOf(c)) }].sort((a, b) => a.name.localeCompare(b.name))); ed.set('compile', { ...c, preset: as }); setUndo(null); setName(null); };
  const back = () => { const was = c, l = saved; setUndo(() => () => { ed.set('presets', l); ed.set('compile', was); setUndo(null); }); };
  if (name !== null) return <form className="presets" onSubmit={(e) => { e.preventDefault(); if (word && !taken) save(word); }}>
    {taken && <span className="bad">That name is taken.</span>}<input autoFocus aria-label="Preset name" placeholder="Preset name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setName(null); } }} />
    <Button type="submit" disabled={!word || taken}>Save</Button><Button onClick={() => setName(null)}>Cancel</Button></form>;
  const items: (Item | null)[] = [{ name: 'Save changes', off: !now?.saved || !now.changed, run: () => save(now!.name) }, { name: 'Save as new preset', run: () => setName('') }, null,
    { name: 'Delete preset', danger: true, off: !now?.saved, run: () => { back(); ed.set('presets', saved.filter((p) => p !== now!.saved)); ed.set('compile', { ...c, preset: undefined }); } }];
  return <div className="presets">{undo && <Button onClick={undo}>Undo</Button>}<label htmlFor="c-p" title="A preset keeps every step with its settings.">Preset</label>
    <Select id="c-p" value={shown} disabled={off} options={[...(now && !now.changed ? [] : [[shown, shown] as [string, string]]), ...[...BASIC, ...saved].map((p): [string, string] => [p.name, p.name])]} onChange={(v) => { if (v === shown) return; if (losesWork(c, v, saved)) back(); else setUndo(null); ed.set('compile', usePreset(c, v, saved)); }} />
    <MenuButton className="btn square" aria-label="Preset actions" title="Preset actions" align="right" disabled={off} open={open} setOpen={setOpen} items={items}><Ellipsis size={16} aria-hidden /></MenuButton></div>;
}

/** Every step of a compile with its own settings. */
export const NOTES = 'Press F8 in the game to leave a note where you look, with a picture. The path you walk shows in the map.';
export function Steps({ c, set, ents, off, p2 }: { p2: boolean; c: CompilePrefs; set: Set; /** Only entities are updated. */ ents: boolean; off: boolean }) {
  const [step, setStep] = useState('geo'), [adding, setAdding] = useState(false), [undo, setUndo] = useState<Undo | null>(null), [kept] = useState({ vis: 'fast', light: 'fast' });
  if (c.vis !== 'off') kept.vis = c.vis; if (c.light !== 'off') kept.light = c.light;
  const own = c.own ?? [], gone = c.gone ?? [], more = c.more ?? {}, tools = c.tools ?? {};
  interface Known { name: string; tip: string; on: boolean; /** Cannot be changed now. */ off?: boolean; /** Its quality. */ how?: string; flip?(on: boolean): Partial<CompilePrefs> }
  const known: Record<string, Known> = {
    geo: { name: 'Geometry', tip: 'Builds the walls and floors. Every compile needs it.', on: true },
    addons: { name: 'HammerAddons', tip: 'Runs HammerAddons after the geometry step when the game has it. The comp_ entities need it.', on: c.addons !== false, flip: (on) => ({ addons: on }) },
    vis: { name: 'Visibility', tip: 'Works out which areas can be seen from each other, so the game draws less.', on: c.vis !== 'off' && !ents, off: ents, how: QUALITY[c.vis], flip: (on) => ({ vis: on ? kept.vis : 'off' }) },
    light: { name: 'Lighting', tip: 'Lights the map. Without it the map is evenly lit.', on: c.light !== 'off' && !ents, off: ents, how: lights(c).find(([v]) => v === lightNow(c))?.[1], flip: (on) => ({ light: on ? kept.light : 'off' }) },
    pack: { name: 'Pack custom files', tip: 'Puts the custom materials, models, sounds and scripts the map uses into the map, so it works for other players. On by default with Full and Ultra lighting.', on: c.pack ?? (c.light === 'full' || c.light === 'best'), flip: (on) => ({ pack: on }) },
    game: { name: 'Play the map', tip: 'Starts the game on this map when the compile is done.', on: c.run, flip: (on) => ({ run: on }) } };
  const list = orderOf(c), at = list.find((x) => (typeof x === 'string' ? x : x.id) === step), mine = typeof at === 'object' ? at : null, k = typeof at === 'string' ? known[at] : null, idle = !!k && (!k.on || ents && !!k.off);
  const show = (id: string) => { setUndo(null); setStep(id); };
  const change = (id: string, p: Partial<OwnStep>) => set({ own: own.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  const add = async () => { const exe = await window.api.pickProgram(); if (!exe) return; const id = crypto.randomUUID(); set({ own: [...own, { id, name: fileOf(exe).replace(/\.exe$/i, ''), exe, args: '"$path\\$file.bsp"', at: 'light', on: true }] }); show(id); };
  const remove = () => { const name = mine?.name ?? k!.name; setUndo({ text: `Removed ${name}.`, was: c, step }); setStep(''); set(mine ? { own: own.filter((x) => x !== mine) } : { ...known[step].flip!(false), gone: [...gone, step] }); };
  const move = (by: -1 | 1) => { const o = moveStep(c, mine!.id, by); if (o) set({ own: o }); };

  /** A row for the program a step runs. */
  const program = (exe: string, pick: (exe: string) => void, dead = false) => <Row label="Program"><span className="line"><span className="grow path" title={exe}>{fileOf(exe)}</span><Button disabled={dead} onClick={() => void window.api.pickProgram(exe).then((x) => { if (x) pick(x); })}>Change…</Button></span></Row>;
  const tool = (t: Tool, usual: [string, string, Partial<CompilePrefs>][], now: string) => <>
    <Row label="Tool" tip={t === 'vvis' ? "Mallet's own tool is faster. Only the others take extra options." : t === 'vrad' ? "Mallet's own tool runs on the graphics card. It takes most of the options of Valve's, and others such as -ao for darker corners." : t === 'vbsp' ? "Mallet's own tool is faster. It cannot build every map yet, and then Valve's is used. Only the others take extra options." : 'The program this step runs. Another one gets the same options as the usual one.'} htmlFor={'c-t-' + t}><Select id={'c-t-' + t} value={tools[t] ? 'other' : now} disabled={idle} options={[...usual.map(([v, n]): [string, string] => [v, n]), ['other', 'Another program']]} onChange={(v) => {
      const u = usual.find((x) => x[0] === v); if (u) set({ ...u[2], tools: { ...tools, [t]: undefined } }); else void window.api.pickProgram().then((x) => { if (x) set({ tools: { ...tools, [t]: x } }); });
    }} /></Row>
    {tools[t] && program(tools[t]!, (x) => set({ tools: { ...tools, [t]: x } }), idle)}</>;
  const NAMES = '$file is the name of the map, $path its folder, $gamedir the folder of the game and $bspdir the folder the game loads maps from.';
  const typed = (t: Tool, dead = false, def = '') => <Row label={t === 'game' ? 'Start options' : 'Extra options'} tip={`${t === 'game' ? 'What the game is started with.' : 'Command line options added to this step.'} ${NAMES}`} htmlFor={'c-x-' + t}><Field key={t} id={'c-x-' + t} aria-label={`${k?.name} options`} disabled={idle || dead} value={more[t] ?? def} onCommit={(v) => set({ more: { ...more, [t]: v === def && t === 'game' ? undefined : v } })} /></Row>;
  const quality = (key: 'vis' | 'light', tip: string, options: [string, string][]) => { const q = c[key] === 'off' ? kept[key] : c[key]; return key === 'light' ? <LightRow c={c} set={set} id="c-q" label="Quality" tip={tip} options={options} value={lightNow(c, q)} off={idle} /> : <Row label="Quality" tip={tip} htmlFor="c-q"><Select id="c-q" value={q} disabled={idle} options={options} onChange={(v) => set({ vis: v })} /></Row>; };
  const check = (name: string, tip: string, on: boolean, flip: (on: boolean) => void, dead = false) => <label className="check" title={tip}><input type="checkbox" checked={on} disabled={dead} onChange={(e) => flip(e.target.checked)} />{name}</label>;
  const back = gone.filter((x) => known[x]);

  return <fieldset disabled={off} className="steps">
    <div className="steplist">{list.map((x) => { const id = typeof x === 'string' ? x : x.id, s: Known = typeof x === 'string' ? known[x] : { name: x.name, tip: x.exe, on: x.on, flip: (on) => ({ own: own.map((o) => (o === x ? { ...o, on } : o)) }) }; return <div key={id} className="step1" data-open={step === id || undefined}>
      <label className="check grow" title={s.tip}><input type="checkbox" checked={s.on} disabled={!s.flip || s.off} onChange={(e) => set(s.flip!(e.target.checked))} /><span>{s.name}</span></label>
      {s.on && s.how && <span>{s.how}</span>}<IconButton icon={Settings2} label={`${s.name} settings`} aria-pressed={step === id} onClick={() => show(id)} /></div>; })}
      {back.length ? <MenuButton className="btn addstep" open={adding} setOpen={setAdding} items={[...back.map((x) => ({ name: known[x].name, run: () => { set({ ...known[x].flip!(true), gone: gone.filter((g) => g !== x) }); show(x); } })), null, { name: 'Your own program', run: () => void add() }]}><Plus size={16} aria-hidden />Add step</MenuButton>
        : <Button icon={Plus} className="addstep" title="Runs a program of your own as part of the compile." onClick={() => void add()}>Add step</Button>}</div>
    <section className="stepset" aria-label={mine || k ? `${mine?.name ?? k!.name} settings` : 'Step settings'}>
      {undo && !at ? <div className="line"><span className="grow" role="status">{undo.text}</span><Button onClick={() => { set({ ...Object.fromEntries(Object.keys(c).map((x) => [x, undefined])), ...undo.was }); show(undo.step); }}>Undo</Button></div> : (mine || k) && <h3>{mine?.name ?? k!.name}</h3>}
      {at === 'geo' && <>{tool('vbsp', [['mallet', "Mallet's", { mbsp: true }], ['valve', "Valve's", { mbsp: false }]], c.mbsp === false ? 'valve' : 'mallet')}{typed('vbsp', c.mbsp !== false && !tools.vbsp && !ents)}
        {check('Seal small leaks', 'Closes gaps of up to 16 units that lead out of the map, with nodraw brushes in the compiled map. The log says where. Your map file is not changed.', c.mseal !== false, (on) => set({ mseal: on }), ents)}
        {check('Optimize the map', 'Brushes that block no view, such as pillars and trim, become func_detail in the compiled map, so the game has less to work out. Rooms without a cubemap get one, so shiny surfaces reflect the room. Your map file is not changed.', c.mopt !== false, (on) => set({ mopt: on }), ents)}</>}
      {at === 'addons' && <>{tool('addons', [['usual', "The game's", {}]], 'usual')}{typed('addons')}</>}
      {at === 'vis' && <>{quality('vis', 'Fast is fine for testing. Full takes longer, and the game draws less.', [['fast', 'Fast'], ['full', 'Full']])}{tool('vvis', [['mallet', "Mallet's", { mvis: true }], ['valve', "Valve's", { mvis: false }]], c.mvis === false ? 'valve' : 'mallet')}{typed('vvis', c.mvis !== false && !tools.vvis)}</>}
      {at === 'light' && <>{quality('light', "Full gives the finished look, and Ultra takes longer for finer shadows. Valve looks like Valve's own lighting. Mallet softens shadows, in a bigger map file. Fast and Mallet let the right amount of light through grates and glass. Only Mallet's tool has these choices.", lights(c))}{tool('vrad', [['mallet', "Mallet's", { mrad: true }], ['valve', "Valve's", { mrad: false }]], c.mrad === false ? 'valve' : 'mallet')}{typed('vrad')}
        {check('HDR lighting', 'Lights the map for both HDR and standard displays.', c.hdr, (on) => set({ hdr: on }), idle)}</>}
      {at === 'game' && <>{tool('game', [['usual', "The map's game", {}]], 'usual')}{typed('game', false, PLAY)}{check('Start at the camera', "You start where the 3D view's camera is now, in a copy of the map. Your map file is not changed.", !!c.here, (on) => set({ here: on }), !c.run)}{p2 && check('Take notes while playing', NOTES, !!c.notes, (on) => set({ notes: on }), !c.run)}</>}
      {mine && <><Row label="Name" htmlFor="c-on"><Field key={mine.id} id="c-on" value={mine.name} onCommit={(v) => { if (v.trim()) change(mine.id, { name: v.trim() }); }} /></Row>
        {program(mine.exe, (exe) => change(mine.id, { exe }))}
        <Row label="Options" tip={`What the program is started with. ${NAMES}`} htmlFor="c-oa"><Field key={mine.id} id="c-oa" value={mine.args} onCommit={(args) => change(mine.id, { args })} /></Row>
        {check('Stop the compile if it fails', 'A program fails when it ends with a code other than 0.', !mine.skip, (on) => change(mine.id, { skip: !on }))}</>}
      {(mine || k?.flip) && <div className="line stepend">{mine && <><IconButton icon={ArrowUp} label="Run earlier" disabled={!moveStep(c, mine.id, -1)} onClick={() => move(-1)} /><IconButton icon={ArrowDown} label="Run later" disabled={!moveStep(c, mine.id, 1)} onClick={() => move(1)} /></>}<span className="grow" /><Button kind="danger" onClick={remove}>Remove step</Button></div>}
    </section></fieldset>;
}
