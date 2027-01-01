import { RotateCcw } from 'lucide-react';
import { DEFAULTS, type Editor, type HideKind, type Prefs, PREVIEWS, type Preview } from '../view/editor';
import { HIDES } from './commands';
import { Button, Dialog } from './kit';

const TIPS: Partial<Record<Preview, string>> = { launch: 'The way players and cubes fly from a catapult.', gel: 'The splashes that paint droppers leave.', screens: 'Monitors show what their camera sees.', start: 'What the map does to itself when it starts, such as a door that opens or a light that turns on.', drops: 'The shadows the game draws under props that can move.' };
const AIDS: [keyof Prefs & ('showGrid' | 'grid3' | 'marker' | 'names' | 'showNotes' | 'helpers' | 'showLinks'), string, string?][] = [['showGrid', 'Grid in flat views'], ['grid3', 'Grid in the 3D view', 'Lies level with the bottom of what was last selected.'], ['marker', 'Directions in the 3D view', 'Shows which way X, Y and Z go, and where the camera is, in the lower left corner.'], ['names', 'Names in flat views'], ['showNotes', 'Notes'], ['helpers', 'Ranges and cones', 'How far a selected light or sound reaches, the cone of a spotlight, and points such as the ends of a hinge.'], ['showLinks', 'Output lines', 'Lines between entities that send outputs to each other.']];

/** Everything that can be shown or hidden, in one place. The map changes at once behind it. */
export function Look({ ed, onClose }: { ed: Editor; onClose(): void }) {
  const p = ed.prefs, own = ['previews', 'hide', ...AIDS.map(([k]) => k)] as (keyof Prefs)[], same = own.every((k) => JSON.stringify(p[k]) === JSON.stringify(DEFAULTS[k]));
  const check = (label: string, on: boolean, set: (on: boolean) => void, tip?: string) => <label key={label} className="check" title={tip}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{label}</label>;
  const hide = (k: HideKind, on: boolean) => ed.set('hide', on ? p.hide.filter((x) => x !== k) : [...p.hide, k]);
  return <Dialog title="Show and hide" wide="live" onClose={onClose} foot={<><Button icon={RotateCcw} disabled={same} onClick={() => { for (const k of own) ed.set(k, structuredClone(DEFAULTS[k])); }}>Reset</Button><span className="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}><div className="looks">
    <section><h3>Objects</h3>{HIDES.map(([k, n]) => check(n, !p.hide.includes(k), (on) => hide(k, on), k === 'tools' ? 'Nodraw, clip, hint and other textures that players never see.' : undefined))}</section>
    <section><h3>Helpers</h3>{AIDS.map(([k, n, tip]) => check(n, p[k] as boolean, (on) => ed.set(k, on), tip))}{ed.parent && check('Map around this instance', p.around, (on) => { ed.set('around', on); void ed.showAround(); })}</section>
    <section><h3>3D view</h3>{PREVIEWS.map(([k, n]) => check(n, p.previews[k], (on) => ed.set('previews', { ...p.previews, [k]: on }), TIPS[k]))}</section></div></Dialog>;
}

const FACE: Record<string, string> = { push: 'Click a face, then drag its arrow to push or pull it.', slide: 'Drag a face to slide its texture.', scale: 'Drag a face to make its texture bigger or smaller.', turn: 'Drag a face to turn its texture.', auto: 'Click or drag over walls to cover them with a mix of textures.' };
/** What to do next with the tool in hand. Shown at the bottom of the window. */
export function hintFor(ed: Editor): { text: string; bad?: boolean } | null {
  const has = ed.doc.selection.size > 0, brushes = ed.doc.selectedSolids().length > 0, t = ed.tools, say = (text: string) => ({ text });
  switch (ed.tool.id) {
    case 'select': return ed.doc.objects.size ? null : say('Pick the Brush tool to build the first room, or open a map from the File menu.');
    case 'camera': return say('Drag in a flat view to put the camera there, looking where you let go.');
    case 'entity': return say('Click a surface to place it. R turns it.');
    case 'prefab': return say('Click a surface to place it. R turns it.');
    case 'brush': return say(ed.prefs.shape === 'polygon' ? 'Click each corner, press Enter, then move up to set the height and click.' : 'Drag out the base, move up to set the height, then click.');
    case 'face': return say(FACE[t.face.mode]);
    case 'clip': return say(t.clip.ready ? 'Press Enter to cut. Drag the points to change the line.' : brushes ? 'Drag a line across the selected brush.' : 'Click the brush to cut.');
    case 'vertex': return say(brushes ? 'Drag a corner, edge or face. Ctrl click picks more than one.' : 'Select a brush to edit its corners.');
    case 'overlay': return say(ed.prefs.overlay.decal ? 'Click a surface to place.' : t.overlay.data ? 'Drag it to move it, or its corners to resize it.' : 'Click a surface to place, or drag to set the size.');
    case 'sculpt': return say(ed.prefs.sculpt.mode === 'new' ? 'Drag on the ground to make a flat piece of terrain.' : 'Drag over the ground to shape it. Hold Shift to smooth.');
    case 'sprinkle': return say(t.sprinkle.items.length ? 'Drag over a surface to sprinkle. Hold Ctrl to erase.' : 'Press Add, then click an object to sprinkle copies of it.');
    case 'path': return say(!has ? 'Click what to copy.' : t.path.copies().length ? 'Click to add points, then press Enter to make the copies.' : 'Click where the path should go.');
    case 'curve': return t.curve.bad ? { text: 'The curve is too tight for something this wide.', bad: true } : say(!t.curve.source ? 'Click a wall, ramp or hallway to bend.' : t.curve.count ? 'Press Enter to keep the curve.' : 'Drag a point to bend it.');
    case 'barrier': return say('Point at a wall and click to fill the gap to the wall across from it. R lays it flat.');
    case 'note': return say('Click where the note belongs.');
    case 'measure': return say('Drag between two places.');
    case 'area': return say(t.area.box ? 'Drag the edges to change the area.' : 'Drag around a part of the map.');
    default: return null;
  }
}
