import { isKind } from '../../core/mattype';
import { isDecal, readDecal } from '../../core/decal';
import { isOverlay } from '../../core/overlay';
import { classOf, isTool, keyOf } from '../../core/model';
import { type ModelNotes, readNotes } from '../../core/sequences';
import { soundFile } from '../../core/sound';
import { modelKey } from '../../view/library';
import { effectsOf } from '../../view/particles';
import { pictureOf } from '../../view/ghost';
import { type Args, type Claude, fix, near, round, type Run, wait } from '../host';
import { type Content, NO_GAME, Pack, Say } from '../say';

const low = (m: string) => m.trim().toLowerCase().replace(/\\/g, '/'), latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b), plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
const slow = <T,>(p: Promise<T>, ms = 15000): Promise<T | null> => Promise.race([p, wait(ms).then(() => null)]);
const picture = (url: string): Content => { const [head, data] = url.split(','); return { type: 'image', data, mimeType: /data:([^;]+)/.exec(head)?.[1] ?? 'image/png' }; };
const full = (m: string) => `models/${modelKey(m)}.mdl`;
const need = (c: Claude) => { if (!c.ed.lib.game) throw new Say(NO_GAME); return c.ed.lib; };
async function effects(c: Claude) { const e = await slow(effectsOf(c.ed.lib), 30000); if (!e) throw new Say('The game\'s particle files are still being read. Try again in a moment.'); return e; }

/** What the open map uses of one kind. */
function inMap(c: Claude, kind: string): string[] {
  const out = new Set<string>(), es = c.d.entities();
  if (kind === 'material') { for (const o of c.d.objects.values()) if (o.kind === 'solid') for (const s of o.sides) out.add(low(s.material)); for (const e of es) { const m = isOverlay(e) ? keyOf(e, 'material') : isDecal(e) ? readDecal(e).material : null; if (m) out.add(low(m)); } }
  else if (kind === 'model') { for (const e of es) for (const [, v] of e.keys) if (/\.mdl$/i.test(v)) out.add(modelKey(v)); }
  else if (kind === 'particle') { for (const e of es) { const v = keyOf(e, 'effect_name'); if (v) out.add(v); } }
  else if (kind === 'instance') { for (const e of es) if (classOf(e).toLowerCase() === 'func_instance') { const v = keyOf(e, 'file'); if (v) out.add(v.replace(/\\/g, '/')); } }
  else for (const e of es) { const own = new Set((c.ed.lib.cls(classOf(e))?.props ?? []).filter((p) => p.type === 'sound').map((p) => p.name.toLowerCase())); for (const [k, v] of e.keys) if (v && (own.has(k.toLowerCase()) || /\.(wav|mp3)$/i.test(v) || classOf(e) === 'ambient_generic' && k.toLowerCase() === 'message')) out.add(v); }
  return [...out].sort();
}
async function modelPicture(c: Claude, m: string, w: number, h: number, skin = 0, body = 0, yaw = 0): Promise<string | null> {
  if (!c.ed.gl) return null; await slow(c.ed.lib.loadModel(m));
  const text = `world\n{\n"id" "1"\n"classname" "worldspawn"\n}\nentity\n{\n"id" "2"\n"classname" "prop_dynamic"\n"model" "${full(m)}"\n"skin" "${skin}"\n"body" "${body}"\n"angles" "0 ${yaw} 0"\n"origin" "0 0 0"\n}\n`;
  const p = await slow(pictureOf(c.ed.gl, c.ed.lib, text, w, h)); c.ed.redraw(); return p;
}

export async function searchAssets(c: Claude, a: Args): Promise<Pack> {
  const lib = need(c), kind = a.kind as string, from = a.from ?? 'game', w = low(a.query ?? '').split(/\s+/).filter(Boolean), at = a.offset ?? 0, most = a.limit ?? 40;
  if (a.made_of && kind !== 'material') throw new Say('made_of is only for materials.');
  if (!w.length && from === 'game' && !a.made_of) throw new Say('Give query: words to look for in the path. Only from map, project or starred can list everything.');
  if (from === 'project' && !c.ed.project.info) throw new Say('This map does not belong to a project.');
  if (a.pictures && !/^(material|model)$/.test(kind)) throw new Say('pictures works for materials and models.');
  const files = () => c.ed.project.files.map((f) => low(f.path)), under = (dir: string, ext: RegExp) => files().filter((f) => f.startsWith(dir) && ext.test(f)).map((f) => f.slice(dir.length)); let names: string[] = [];
  let all: string[];
  if (from === 'map') all = inMap(c, kind);
  else if (from === 'starred') { if (!/^(material|model)$/.test(kind)) throw new Say('Only materials and models can be starred.'); all = (c.ed.prefs.fav[kind === 'model' ? 'models' : 'mats'] ?? []).map(kind === 'model' ? modelKey : low); }
  else if (from === 'project') {
    if (kind === 'particle') { const own = new Set(files().filter((f) => f.endsWith('.pcf'))); const e = own.size ? await effects(c) : null; all = e ? [...e.systems.entries()].filter(([k]) => own.has(low(e.files.get(k) ?? ''))).map(([, s]) => s.name) : []; }
    else all = kind === 'material' ? lib.ownMaterials : kind === 'model' ? under('models/', /\.mdl$/).map(modelKey) : kind === 'sound' ? under('sound/', /\.(wav|mp3)$/) : files().filter((f) => f.startsWith('instances/') && f.endsWith('.vmf'));
  } else if (kind === 'instance') all = await window.api.mcpInstances(c.ed.path);
  else if (kind === 'particle') all = [...(await effects(c)).systems.values()].filter((s) => s.at.get('preventnamebasedlookup') !== true).map((s) => s.name);
  else { all = kind === 'material' ? lib.materials : kind === 'model' ? lib.models : lib.sounds; if (kind === 'sound') { await slow(lib.audio.load()); names = [...lib.audio.cues.keys()]; } }
  if (a.made_of) { const t = await slow(lib.matTypes(), 30000) ?? {}; all = all.filter((m) => isKind(a.made_of, m, t[m] ?? t[low(m)])); }
  const pick = (l: string[]) => l.filter((x) => { const q = low(x); return w.every((y) => q.includes(y)); }).sort((x, y) => x.length - y.length || x.localeCompare(y)), hit = pick(all), said = pick(names), some = hit.slice(at, at + most);
  if (!hit.length && !said.length) throw new Say(`${from === 'game' ? 'No' : from === 'map' ? 'In this map, no' : from === 'project' ? 'In this project, no' : 'Among the starred ones, no'} ${kind} ${!w.length ? 'was found.' : `has ${w.length > 1 ? 'all of these words' : `"${a.query}"`} in its ${kind === 'particle' ? 'name' : 'path'}. Try fewer or shorter words.`}`);
  const most2 = Math.max(hit.length, said.length), info: Record<string, unknown> = { found: hit.length, ...(most2 > at + most ? { more: `Use offset ${at + most} for the rest.` } : {}), [kind + 's']: kind === 'model' ? some.map(full) : some };
  if (said.length) { info.sound_names_found = said.length; info.sound_names = said.slice(at, at + most); info.note = 'Entity keys take either a sound name or a file path.'; }
  const out: Content[] = [{ type: 'text', text: JSON.stringify(info) }];
  if (a.pictures) for (const m of some.slice(0, kind === 'model' ? 4 : 8)) { const t = kind === 'model' ? lib.hasModel(m) ? await modelPicture(c, m, 256, 192).catch(() => null) : null : await slow(lib.thumb(m), 4000); if (t) out.push({ type: 'text', text: kind === 'model' ? full(m) : m }, picture(t)); }
  return new Pack(out);
}

/** How long a wave file plays, and whether it is marked to loop. */
function wave(b: Uint8Array): { seconds?: number; loops?: boolean } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (o: number) => String.fromCharCode(...b.subarray(o, o + 4)); if (b.length < 44 || tag(0) !== 'RIFF') return {};
  let rate = 0, size = 0, loops = false; for (let o = 12; o + 8 <= b.length;) { const n = v.getUint32(o + 4, true), k = tag(o); if (k === 'fmt ') rate = v.getUint32(o + 16, true); else if (k === 'data') size = Math.min(n, b.length - o - 8); else if (k === 'cue ' && v.getUint32(o + 8, true) || k === 'smpl' && o + 40 <= b.length && v.getUint32(o + 36, true)) loops = true; o += 8 + n + (n & 1); }
  return rate && size ? { seconds: fix(size / rate), ...(loops ? { loops } : {}) } : {};
}
async function materialInfo(c: Claude, name: string, text: boolean) {
  const k = low(name).replace(/^materials\//, '').replace(/\.vmt$/, ''), lib = c.ed.lib; if (!lib.hasMaterial(k)) return { name: k, missing: `The game has no such material.${near(k.split('/').pop()!, lib.materials, (x) => x.split('/').pop()!)}` };
  const m = lib.material(k); await slow(m.ready); const v = m.vmt; if (!v) return { name: k, broken: 'The material file could not be read.' };
  const yes = Object.entries({ see_through: v.translucent || v.alpha < 1, has_holes: v.alphatest, additive: v.additive, both_sides: v.nocull, glows: v.glow || !!v.over || !!v.glowEnv, gives_light_when_compiled: lib.glows.has(k), animated: !!v.fps, reflects: !!v.env, water: !!v.water, bends_light: !!v.bend, editor_only: isTool(k) || v.tool, not_drawn_in_game: v.noDraw }).filter(([, q]) => q).map(([q]) => q);
  let file: string | undefined; if (text) { const b = await window.api.read(`materials/${k}.vmt`); if (b) file = latin(b); }
  return { name: k, ...(m.state === 'ok' ? { pixels: [m.width, m.height], size_at_usual_scale: [m.width / 4, m.height / 4] } : { broken: 'Its picture was not found.' }), shader: v.shader, is: yes, ...(v.scroll ? { scrolls: v.scroll.map(fix) } : {}), ...(v.base2 ? { second_texture_for_terrain: v.base2 } : {}), ...(v.decalScale !== 0.25 ? { decal_scale: v.decalScale } : {}), ...(v.keywords ? { keywords: v.keywords } : {}), picture_file: v.base, ...(file !== undefined ? { file: file.slice(0, 6000), ...(file.length > 6000 ? { file_cut: `${file.length - 6000} more characters` } : {}) } : {}) };
}
async function modelInfo(c: Claude, name: string) {
  const lib = c.ed.lib, k = modelKey(name); if (!lib.hasModel(k)) return { name: full(k), missing: `The game has no such model.${near(k.split('/').pop()!, lib.models, (x) => x.split('/').pop()!)}` };
  const r = await slow(lib.loadModel(k)); if (!r) return { name: full(k), broken: 'The model could not be read.' };
  const { mdl } = r, base = r.matNames(0), solid = await slow(lib.solids(k)), notes: ModelNotes[] = [], seen = new Set<string>(), todo = [full(k)];
  while (todo.length && seen.size < 12) { const f = low(todo.shift()!); if (seen.has(f)) continue; seen.add(f); const b = await window.api.read(f); if (b) { const n = readNotes(b); notes.push(n); todo.push(...n.includes); } }
  const seq = [...new Set(notes.flatMap((n) => n.sequences))];
  return { name: full(k), size: round([0, 1, 2].map((i) => mdl.max[i] - mdl.min[i]) as [number, number, number]), min: round(mdl.min), max: round(mdl.max), note: 'min and max are from the origin at angles 0 0 0.',
    skins: Array.from({ length: Math.min(64, Math.max(1, mdl.skins.length)) }, (_, i) => { const l = r.matNames(i), d = l.find((x, q) => x !== base[q]) ?? l[0]; return `${i}: ${d ?? 'none'}`; }), materials: [...new Set(base)].slice(0, 30),
    ...(mdl.parts.some((p) => p.forms.length > 1) ? { body_groups: mdl.parts.filter((p) => p.forms.length > 1).map((p) => ({ name: p.name, forms: p.forms.map((f, i) => ({ add_to_body: i * p.base, name: f.name || 'nothing' })) })) } : {}),
    collision: solid ? solid.length > 0 : 'not known', ...(notes[0]?.surface ? { made_of: notes[0].surface } : {}), ...(notes[0]?.mass ? { mass: fix(notes[0].mass) } : {}), animations: seq.slice(0, 80), ...(seq.length > 80 ? { more_animations: seq.length - 80 } : {}), ...(notes[0]?.attachments.length ? { attachments: notes[0].attachments.slice(0, 40) } : {}) };
}
async function soundInfo(c: Claude, name: string) {
  const lib = c.ed.lib; await slow(lib.audio.load()); const direct = /\.(wav|mp3|ogg)$/i.test(name.trim()), cue = lib.audio.cues.get(name.trim().toLowerCase());
  if (!direct && !cue) return { name, missing: `The game has no sound with that name.${near(name, [...lib.audio.cues.keys()])}` };
  const files = await Promise.all((direct ? [name] : cue!.waves).slice(0, 12).map(async (f) => { const p = soundFile(f), b = await window.api.read('sound/' + p); return b ? { file: p, ...wave(b) } : { file: p, missing: true }; }));
  return { name, ...(cue && !direct ? { volume: fix(cue.volume), pitch: fix(cue.pitch), ...(cue.waves.length > 1 ? { picks_one_of: cue.waves.length } : {}) } : {}), files };
}
async function particleInfo(c: Claude, name: string) {
  const e = await effects(c), s = e.systems.get(name.trim().toLowerCase()); if (!s) return { name, missing: `The game has no particle effect with that name.${near(name, [...e.systems.values()].map((x) => x.name))}` };
  const mats = new Set<string>(), seen = new Set<string>(), walk = (n: string) => { const q = e.systems.get(n.toLowerCase()); if (!q || seen.has(n.toLowerCase()) || seen.size > 60) return; seen.add(n.toLowerCase()); if (q.material && q.renderers.length) mats.add(low(q.material).replace(/\.vmt$/, '')); q.kids.forEach((k) => walk(k.name)); }; walk(s.name);
  return { name: s.name, file: e.files.get(name.trim().toLowerCase()), made_of: s.kids.map((k) => (k.delay ? `${k.name} after ${fix(k.delay)} s` : k.name)).slice(0, 40), materials: [...mats].slice(0, 30), emits: s.emitters.map((x) => x.fn), use: 'Put the name in effect_name of an info_particle_system.' };
}
async function assetInfo(c: Claude, a: Args) {
  need(c); const names = [...new Set([a.name].flat() as string[])]; if (names.length > 20) throw new Say('Give at most 20 names at a time.');
  if (a.kind !== 'model' && ['skin', 'body', 'turn'].some((k) => a[k] !== undefined)) throw new Say('skin, body and turn are only for models.'); if (a.text && a.kind !== 'material') throw new Say('text is only for materials.'); if (a.picture && !/^(material|model)$/.test(a.kind)) throw new Say('Only materials and models have pictures.');
  const l: { name: string; missing?: unknown; broken?: unknown }[] = []; for (const n of names) l.push(await (a.kind === 'material' ? materialInfo(c, n, !!a.text) : a.kind === 'model' ? modelInfo(c, n) : a.kind === 'sound' ? soundInfo(c, n) : particleInfo(c, n)));
  if (l.length === 1 && l[0].missing) throw new Say(`${l[0].missing} (${l[0].name})`);
  const out: Content[] = [{ type: 'text', text: JSON.stringify(l.length === 1 ? l[0] : l) }];
  if (a.picture) for (const x of l.filter((q) => !q.missing && !q.broken).slice(0, 6)) {
    const p = a.kind === 'material' ? await slow(c.ed.lib.thumb(x.name, 512)) : await modelPicture(c, x.name, 640, 480, a.skin ?? 0, a.body ?? 0, a.turn ?? 0).catch(() => null);
    if (p) { if (l.length > 1) out.push({ type: 'text', text: x.name }); out.push(picture(p)); } else out.push({ type: 'text', text: `No picture of ${x.name} could be made.` });
  }
  return new Pack(out);
}

const KIND: Record<string, { shader: string; more: string }> = { surface: { shader: 'LightmappedGeneric', more: '' }, decal: { shader: 'LightmappedGeneric', more: '\t"$decal" "1"\r\n' }, unlit: { shader: 'UnlitGeneric', more: '' }, model: { shader: 'VertexLitGeneric', more: '' } };
async function addTexture(c: Claude, a: Args) {
  const p = c.ed.project, doc = c.d; if (!p.info) throw new Say('This map is not in a project, so there is no folder for its own textures. The user can make one in Mallet\'s Files panel.');
  if (!a.file === !a.picture) throw new Say('Give either file, the path of a picture on this computer, or picture, its bytes as base64.');
  const make = async () => {
    let b: Uint8Array; if (a.file) try { b = await window.api.mcpPicture(a.file); } catch (e) { throw new Say(plain(e)); } else try { b = Uint8Array.from(atob(a.picture.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')), (x) => x.charCodeAt(0)); } catch { throw new Say('picture is not base64.'); }
    const bmp = await createImageBitmap(new Blob([b as Uint8Array<ArrayBuffer>])).catch(() => { throw new Say('That is not a picture Mallet can read. png, jpg, webp, bmp and gif work.'); }), was = [bmp.width, bmp.height], [w, h] = was.map((q) => Math.min(2048, 2 ** Math.max(2, Math.round(Math.log2(q))))), x = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, w, h); bmp.close(); const px = x.getImageData(0, 0, w, h).data; if (c.d !== doc) throw new Say('The user opened another map in the meantime, so nothing was added.');
    let name: string; try { name = await window.api.addTexture(a.name + '.png', new Uint8Array(px.buffer), w, h); } catch (e) { throw new Say(`The texture could not be saved: ${plain(e)}`); }
    let clear = false; for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { clear = true; break; }
    // The texture was only just made under a free name, so this writes over nothing of the user's.
    const k = KIND[a.use ?? 'surface']; if (a.use && a.use !== 'surface') try { await window.api.writeProject(`materials/${name}.vmt`, `"${k.shader}"\r\n{\r\n\t"$basetexture" "${name}"\r\n${clear ? '\t"$translucent" "1"\r\n' : ''}${k.more}}\r\n`); } catch (e) { throw new Say(`The texture was added as ${name}, but only as an ordinary surface: ${plain(e)}`); }
    for (let i = 0; i < 100 && !c.ed.lib.ownMaterials.includes(name.toLowerCase()); i++) await wait(100);
    return { done: `Added the material ${name}.`, material: name, pixels: [w, h], ...(was[0] !== w || was[1] !== h ? { note: `The picture was ${was[0]} x ${was[1]}. Textures need powers of two, so it was stretched. Set the size or repeats where you use it to get the shape back.` } : {}), ...(clear ? { see_through: true } : {}), files: [`materials/${name}.vtf`, `materials/${name}.vmt`], undo: 'Undo does not remove files. The user can delete them in the Files panel.', ...(c.ed.lib.hasMaterial(name) ? {} : { wait: 'Mallet has not noticed the new files yet. Try using the material in a moment.' }) };
  };
  if (!a.file) return make();
  const f = low(a.file).replace(/\/+/g, '/'), home = low(p.info.root).replace(/\/+$/, '') + '/'; if (/^[\\/]{2}/.test(a.file.trim()) || !/^[a-z]:\//.test(f)) throw new Say('file must be the full path of a picture on this computer, such as C:/pictures/sign.png.');
  if (f.startsWith(home) && !f.split('/').includes('..')) return make();
  return c.permit('add_texture ' + JSON.stringify(a), { title: `Let ${c.who} read a picture?`, text: [`${a.file}`, `It would be copied into the project as a new texture named ${a.name}.`], yes: 'Add' }, make);
}

export const assetsRun: Record<string, Run> = { asset_info: assetInfo, add_texture: addTexture };
