import { classOf, type Entity, keyOf, type Obj, withKey } from './model';
import type { Told } from './start';

type Keys = Pick<Entity, 'keys'>;
const num = (e: Keys, k: string) => parseInt(keyOf(e, k) ?? '', 10) || 0, P = 'models/props/', CUBES = /(^|\/)(metal_box|reflection_cube|mp_ball|underground_weighted_cube)(\.mdl)?$/i;
/** What the game's own code picks for an entity: its model, its skin, and the animation it holds. Some choose by number, whatever model is written on them. */
export function wearOf(e: Keys, def?: string): { path?: string; skin: number; anim?: string; hold?: boolean } {
  const c = (keyOf(e, 'classname') ?? '').toLowerCase(), key = keyOf(e, 'model'), own = key && /\.mdl$/i.test(key) ? key : undefined, skin = num(e, 'skin'), path = own ?? def;
  if (c === 'prop_weighted_cube' && (!own || CUBES.test(own.replace(/\\/g, '/')))) {
    let type = num(e, 'CubeType'); const old = keyOf(e, 'NewSkins') !== '1', rust = num(e, 'SkinType') === 1;
    if (old && skin >= 3 && skin <= 5) type = skin - 1; else if (old && skin === 1) type = 1;
    if (type === 0) return { path: P + 'metal_box.mdl', skin: rust ? 3 : 0 }; if (type === 1) return { path: P + 'metal_box.mdl', skin: 1 };
    if (type === 2) return { path: P + 'reflection_cube.mdl', skin: rust ? 1 : 0 }; if (type === 3) return { path: 'models/props_gameplay/mp_ball.mdl', skin: 0 }; if (type === 4) return { path: 'models/props_underground/underground_weighted_cube.mdl', skin: 0 };
  }
  if (c === 'npc_portal_turret_floor') { const n = num(e, 'ModelIndex'), kind = [ '', '', '_boxed', '_backwards', '_skeleton'][n]; return { path: n === 1 && own ? own : `models/npcs/turret/turret${kind ?? ''}.mdl`, skin: num(e, 'SkinNumber') }; }
  if (c === 'prop_tractor_beam' && num(e, 'use128model') === 1) return { path: 'models/props_ingame/tractor_beam_128.mdl', skin };
  if (c === 'npc_personality_core' && num(e, 'altmodel') === 1) return { path: 'models/npcs/personality_sphere/personality_sphere_skins.mdl', skin };
  if (c === 'prop_monster_box' && num(e, 'StartAsBox') === 1) return { path: 'models/npcs/monsters/monster_a_box.mdl', skin };
  // The entity list only has an open stand-in for this door. It starts closed.
  if (c === 'prop_testchamber_door') return { path: P + 'portal_door_combined.mdl', skin: 0, anim: 'idleclose' };
  const anim = /^prop_dynamic(_override|_glow)?$/.test(c) ? keyOf(e, 'DefaultAnim')?.trim() : undefined;
  return { path, skin, anim: anim || undefined, hold: keyOf(e, 'HoldAnimation') === '1' };
}

/** A prop as the map's own logic leaves it when it starts. One that was told to play something once holds the end of it, unless it has something to go back to. */
export function begun(e: Entity, t: Told | undefined): Entity {
  if (!t) return e; let o = e; if (t.skin !== undefined) o = withKey(o, 'skin', String(t.skin)); if (t.body !== undefined) o = withKey(o, 'body', String(t.body));
  if (!/^prop_dynamic(_override|_glow)?$/i.test(classOf(e)) || !(t.anim || t.usual)) return o;
  const usual = t.usual ?? keyOf(e, 'DefaultAnim')?.trim(), once = t.anim && (!usual || keyOf(e, 'HoldAnimation') === '1');
  return withKey(withKey(o, 'DefaultAnim', (once ? t.anim : usual)!), 'HoldAnimation', once ? '1' : '0');
}

const HIDES = /^(func_brush|prop_dynamic|prop_dynamic_override|prop_dynamic_glow|func_monitor|func_illusionary)$/, LIT = /^(env_sprite|env_glow|env_sprite_oriented|env_beam|env_laser)$/;
/** Made invisible for good by its own look, whatever the map's logic does. */
export function unseen(e: Entity): boolean { const mode = num(e, 'rendermode'); return mode === 10 || (num(e, 'effects') & 32) !== 0 || (mode > 0 && !/^env_/i.test(classOf(e)) && keyOf(e, 'renderamt') !== undefined && num(e, 'renderamt') === 0); }
/** False for things that are switched off when the map starts. */
export function startsOn(e: Entity): boolean {
  const c = classOf(e).toLowerCase(), flags = num(e, 'spawnflags');
  if (HIDES.test(c) && keyOf(e, 'StartDisabled') === '1') return false;
  if (c === 'env_portal_laser') return keyOf(e, 'StartState') !== '1';
  if (/^prop_(wall_projector|tractor_beam)$/.test(c)) return keyOf(e, 'StartEnabled') === '1';
  if (/^(point|beam)_spotlight$/.test(c)) return (flags & 1) !== 0;
  if (LIT.test(c) && keyOf(e, 'targetname')?.trim() && !(flags & 1)) return false;
  return !(c === 'env_beam' && (parseFloat(keyOf(e, 'life') ?? '') || 0) > 0);
}
/** Entities that only exist as patterns to make copies of, so the map starts without them. */
export function templated(list: Iterable<Obj>, made?: Map<number, boolean>): Set<number> {
  const ents = [...list].filter((o): o is Entity => o.kind === 'entity'), gone = new Set<number>(), names = new Set<string>(), stars: string[] = [];
  for (const e of ents) if (/^point_template$/i.test(classOf(e)) && !(num(e, 'spawnflags') & 1) && !made?.get(e.uid)) for (const [k, v] of e.keys) if (/^template\d+$/i.test(k) && v.trim()) { const n = v.trim().toLowerCase(); if (n.endsWith('*')) stars.push(n.slice(0, -1)); else names.add(n); }
  if (!names.size && !stars.length) return gone;
  const name = (e: Entity) => (keyOf(e, 'targetname') ?? '').toLowerCase();
  for (const e of ents) { const n = name(e); if (n && (names.has(n) || stars.some((s) => n.startsWith(s)))) gone.add(e.uid); }
  return gone;
}
/** Everything in one map file that a player cannot see at first. `now` says what the map's logic already switched on or off. */
export function absent(list: Obj[], now: Map<number, boolean>): Set<number> {
  const gone = templated(list, now); for (const o of list) if (o.kind === 'entity' && (unseen(o) || !(now.get(o.uid) ?? startsOn(o)))) gone.add(o.uid); return gone;
}
