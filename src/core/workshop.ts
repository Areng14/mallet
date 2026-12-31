import { type Bsp, entities, readPak } from './bsp';

/** What Valve's own tool offers for a map made in an editor. */
export const TAGS = ['Bounce Gel', 'Conversion Gel', 'Speed Gel', 'Faith Plate', 'Laser Emitter', 'Laser Relay', 'Light Bridge', 'Tractor Beam', 'Turret', 'Custom Story', 'Custom Visuals'];
const HAS: Record<string, string> = { trigger_catapult: 'Faith Plate', env_portal_laser: 'Laser Emitter', prop_laser_relay: 'Laser Relay', prop_wall_projector: 'Light Bridge', prop_tractor_beam: 'Tractor Beam', npc_portal_turret_floor: 'Turret' };
const GEL: Record<string, string> = { 0: 'Bounce Gel', 2: 'Speed Gel', 3: 'Conversion Gel' };
/** The Workshop tags that fit a compiled map. */
export function tagsOf(b: Bsp): string[] {
  const out = new Set<string>(); let coop = false;
  for (const e of entities(b)) {
    const get = (k: string) => e.find((x) => x.key.toLowerCase() === k)?.value ?? '', c = get('classname').toLowerCase();
    if (c === 'info_coop_spawn') coop = true;
    if (HAS[c]) out.add(HAS[c]); else if (/^(info_paint_sprayer|prop_paint_bomb|paint_sphere)$/.test(c)) { const g = GEL[get('painttype') || '0']; if (g) out.add(g); }
  }
  // The reflections and lighting that every compile puts in are not custom.
  if (readPak(b).some((f) => /^(materials|models)\/(?!maps\/)/i.test(f.name.replace(/\\/g, '/')))) out.add('Custom Visuals');
  return [coop ? 'Cooperative' : 'Singleplayer', ...TAGS.filter((t) => out.has(t))];
}

const FIXED = ['Singleplayer', 'Cooperative', ...TAGS];
/** The tags the user made up. */
export const ownTags = (l: string[]) => l.filter((t) => !FIXED.includes(t));
/** Adds what was typed, which can be several tags with commas between them. */
export function withTags(l: string[], text: string): string[] {
  const out = [...l];
  for (const p of text.split(',')) { const t = p.replace(/[\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64), known = FIXED.find((x) => x.toLowerCase() === t.toLowerCase()); if (t && !/^(singleplayer|cooperative)$/i.test(t) && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(known ?? t); }
  return out;
}

export interface WorkshopItem { id: string; title: string; description: string; visible: number; tags: string[]; file: string; size: number; updated: number; picture: string }
export interface Draft { /** Empty for a new map. */ id: string; title: string; description: string; visible: number; tags: string[]; note: string; /** Send the compiled map too. */ map: boolean; /** A new picture as a JPEG data address, or null to keep the one there. */ picture: string | null }
/** What is sent. Left out means it stays as it is. */
export interface PublishJob { id: string; map: boolean; picture: string | null; title?: string; description?: string; visible?: number; tags?: string[]; note: string }
export const fresh = (title: string, tags: string[]): Draft => ({ id: '', title, description: '', visible: 0, tags, note: '', map: true, picture: null });
export const editOf = (i: WorkshopItem, map: boolean): Draft => ({ id: i.id, title: i.title, description: i.description, visible: i.visible, tags: i.tags, note: '', map, picture: null });
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
/** Only what is different from the item goes out, so nothing else on it is touched. */
export function jobOf(d: Draft, was: WorkshopItem | null): PublishJob {
  const j: PublishJob = { id: d.id, map: d.map || !was, picture: d.picture, note: was ? d.note.trim() : '' }, t = d.title.trim();
  if (!was || t !== was.title) j.title = t; if (!was || d.description !== was.description) j.description = d.description;
  if (!was || d.visible !== was.visible) j.visible = d.visible; if (!was || !same(d.tags, was.tags)) j.tags = d.tags; return j;
}
const long = (s: string) => new TextEncoder().encode(s).length;
/** Why it cannot go out yet, or null. */
export function missing(d: Draft, was: WorkshopItem | null, compiled: boolean): string | null {
  if (!d.title.trim()) return 'Give the map a title.'; if (long(d.title.trim()) > 128) return 'The title is too long. Steam takes up to 128 letters.';
  if (long(d.description) >= 8000 || long(d.note) >= 8000) return 'The text is too long. Steam takes up to 8000 letters.';
  if ((!was || d.map) && !compiled) return 'Compile the map first.'; if (!was && !d.picture) return 'Add a picture.';
  if (was) { const j = jobOf(d, was); if (!j.map && !j.picture && !j.note && j.title === undefined && j.description === undefined && j.visible === undefined && !j.tags) return 'Nothing has changed yet.'; }
  return null;
}
/** The item that was last made from this map, going by its file name. */
export const itemFor = (l: WorkshopItem[], name: string) => l.filter((i) => i.file.toLowerCase() === `mymaps/${name}.bsp`.toLowerCase()).sort((a, b) => b.updated - a.updated)[0] ?? null;
/** "sp_my_first_map" reads "My first map". */
export const titleOf = (name: string) => { const t = name.replace(/^(sp|mp|mp_coop|coop)_+/i, '').replace(/^coop_+/i, '').replace(/_+/g, ' ').trim() || name; return t[0].toUpperCase() + t.slice(1); };
