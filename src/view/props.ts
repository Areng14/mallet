import { anglesOf, copyText, newEntity, originOf, pasteInto, transformObj, type Tx } from '../core/doc';
import { anglesToMat, boxCenter, compose, scaling, translation, type Vec3, vecStr } from '../core/math';
import { classOf, type Entity, keyOf, type Solid } from '../core/model';
import { propText, type PropKind } from '../core/propper';
import { sizeOf } from '../core/resize';
import { blankMeta, readVMF, writeVMF } from '../core/vmf';
import type { Editor } from './editor';

export interface PropOpts { /** Its place in the models folder, already cleaned up. */ name: string; kind: PropKind; at: 'bottom' | 'middle'; solid: boolean }
const LOCK = { lock: true, scaleLock: true };
/** Makes a model of some brushes. What it gives back swaps them for the prop, as part of an edit, and tells the prop's uid. */
export async function toProp(ed: Editor, l: Solid[], o: PropOpts): Promise<(t: Tx) => number> {
  const doc = ed.doc, b = ed.bounds(l.map((s) => s.uid)), c = boxCenter(b).map((v) => ed.snapTo(v)) as Vec3, solid = o.solid || o.kind === 'prop_physics'; if (o.at === 'bottom') c[2] = b.min[2]; else c[2] = boxCenter(b)[2];
  const mats = new Map([...new Set(l.flatMap((s) => s.sides.map((x) => x.material)))].map((m) => [m, ed.lib.material(m)])); await Promise.all([...mats.values()].map((m) => m.ready));
  const { triangles, ...made } = propText(l, c, (m) => { const x = mats.get(m)!; return [x.width || 512, x.height || 512]; }); if (!triangles) throw new Error('These brushes have nothing to see. Give them a texture first.');
  const data = readVMF(copyText(doc, l.map((s) => s.uid))), source = writeVMF({ objects: data.objects.map((x) => transformObj(x, translation(c.map((v) => -v) as Vec3), LOCK)), meta: { ...blankMeta(), groups: data.meta.groups } });
  await window.api.makeProp({ ...made, phys: solid ? made.phys : null, name: o.name, source });
  // The user can go on working while the model is made.
  if (ed.doc !== doc || l.some((s) => doc.objects.get(s.uid) !== s)) throw new Error('The brushes changed while the model was made, so they were left alone. Try again.');
  return (t) => { const ids = new Set(l.map((s) => s.uid)), up = new Set(l.map((s) => s.parent)); for (const p of up) if (doc.kids.has(p) && doc.childrenOf(p).every((s) => ids.has(s.uid))) ids.add(p); for (const u of ids) t.remove(u); return t.add(newEntity([['classname', o.kind], ['model', `models/${o.name}.mdl`], ['origin', vecStr(c)], ['angles', '0 0 0'], ['solid', solid ? '6' : '0'], ['skin', '0']])).uid; };
}
export const isProp = (e: Entity) => /^prop_/i.test(classOf(e)) && !!keyOf(e, 'model');
/** The brushes some props were made of. What it gives back puts them in place of the props and tells their uids. Null when Mallet made none of them. */
export async function fromProps(l: Entity[]): Promise<{ made: number; put: (t: Tx) => number[] } | null> {
  const got: { e: Entity; text: string }[] = []; for (const e of l) { const text = await window.api.propSource(keyOf(e, 'model')!).catch(() => null); if (text) got.push({ e, text }); } if (!got.length) return null;
  return { made: got.length, put: (t) => { const out: number[] = []; for (const { e, text } of got) { if (!t.get(e.uid)) continue; const k = sizeOf(keyOf(e, 'modelscale') ?? keyOf(e, 'uniformscale')), m = compose(translation(originOf(e) ?? [0, 0, 0]), compose(anglesToMat(anglesOf(e)), scaling(k))); out.push(...pasteInto(t, readVMF(text), (x) => transformObj(x, m, LOCK))); t.remove(e.uid); } return out; } };
}
