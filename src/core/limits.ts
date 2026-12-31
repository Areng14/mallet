import { classOf, type Entity, keyOf, type Obj, WORLD } from './model';

/** The most of each thing the game's own compiler allows. Read out of Portal 2's vbsp, which older games share. Strata Source games (`big`) allow far more, by their own documentation. */
export interface Limit { name: string; used: number; max: number; tip: string }
type Inside = (file: string) => { objects: Iterable<Obj> } | null | undefined;

/** Turned into part of the world or a baked list by the compiler, so they are no entities in the game. */
const GONE = /^(func_detail|func_instance|func_instance_parms|func_viscluster|func_ladder|prop_static|prop_detail|info_overlay|info_lighting|info_no_dynamic_shadow|infodecal|env_cubemap|worldspawn|hammer_|comp_)/i;
/** Only the server knows about these, and they take none of the room the others share. */
const QUIET = /^(logic_|math_|filter_|game_(?!ui)|point_template|info_null|env_entity_maker|phys_(?!bone)|info_(node|hint)|gibshooter|scripted_|ai_|path_corner|info_player_start$)/i;
const WHOLE = /^(func_detail|func_viscluster|func_ladder|func_areaportal$)/i;

/** What a map uses, with its instances counted in. */
export function limitsOf(objects: Iterable<Obj>, inside: Inside, big = false): Limit[] {
  const n = { brushes: 0, sides: 0, models: 0, disps: 0, overlays: 0, gates: 0, ents: 0 }, mats = new Set<string>();
  // One file is only read once, however often it is used.
  interface Sum { n: typeof n; mats: Set<string> } const known = new Map<string, Sum | null>();
  const count = (list: Iterable<Obj>, to: Sum, depth: number) => {
    const ents = new Map<number, Entity>(), filled = new Set<number>(), shown = (o: Obj) => o.ed.shown; const l = [...list]; for (const o of l) if (o.kind === 'entity') ents.set(o.uid, o);
    for (const o of l) {
      if (o.kind !== 'solid' || !shown(o)) continue; if (o.parent !== WORLD) { const e = ents.get(o.parent); if (!e || !shown(e)) continue; filled.add(o.parent); }
      to.n.brushes++; to.n.sides += o.sides.length; for (const s of o.sides) { if (s.disp) to.n.disps++; to.mats.add(s.material.toLowerCase().replace(/\\/g, '/')); }
    }
    for (const e of ents.values()) {
      if (!shown(e)) continue; const c = classOf(e);
      if (/^info_overlay$/i.test(c)) to.n.overlays++; if (/^func_areaportal/i.test(c)) to.n.gates++;
      if (filled.has(e.uid) && !WHOLE.test(c)) to.n.models++;
      if (/^func_instance$/i.test(c)) {
        const f = (keyOf(e, 'file') ?? '').toLowerCase(); if (!f || depth > 8) continue; let s = known.get(f);
        if (s === undefined) { known.set(f, null); const d = inside(f); if (d) { s = { n: { brushes: 0, sides: 0, models: 0, disps: 0, overlays: 0, gates: 0, ents: 0 }, mats: new Set() }; count(d.objects, s, depth + 1); known.set(f, s); } else known.delete(f); }
        if (s) { for (const k of Object.keys(to.n) as (keyof typeof n)[]) to.n[k] += s.n[k]; for (const m of s.mats) to.mats.add(m); }
      } else if (!GONE.test(c) && !QUIET.test(c) && !(/^light(_spot)?$/i.test(c) && !keyOf(e, 'targetname'))) to.n.ents++;
    }
  };
  const all: Sum = { n, mats }; count(objects, all, 0);
  const row = (name: string, used: number, max: number, tip: string): Limit => ({ name, used, max, tip });
  return [
    row('Brushes', n.brushes, big ? 131072 : 8192, 'World brushes and the ones that belong to entities.'), row('Brush sides', n.sides, big ? 1310720 : 65536, 'All faces of all brushes, seen or not.'), row('Brush entities', n.models + 1, big ? 65536 : 1024, 'Entities made of brushes, such as doors and triggers. The world itself counts as one. func_detail does not count.'),
    row('Entities', n.ents, 2048, 'About how many the game has to keep when the map starts. It also needs room for the player, portals and things that appear while playing.'), row('Overlays', n.overlays, big ? 16384 : 512, 'Signs and other pictures placed with the Overlay tool.'), row('Terrain pieces', n.disps, big ? 262144 : 2048, 'Brush faces turned into terrain.'),
    row('Textures', mats.size, big ? 16384 : 1024, 'Different materials on brushes.'), row('Areas', n.gates + 1, big ? 65536 : 256, 'Parts of the map kept apart by func_areaportal brushes.')];
}
/** What only a compile can tell, from the compiled map's list of contents. */
export function limitsOfBsp(b: Uint8Array): Limit[] | null {
  if (b.length < 1036 || b[0] !== 0x56 || b[1] !== 0x42 || b[2] !== 0x53 || b[3] !== 0x50) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), row = (name: string, lump: number, size: number, max: number, tip: string): Limit => ({ name, used: Math.floor(v.getUint32(8 + lump * 16 + 4, true) / size), max, tip });
  // Strata Source writes wider records and has room for many more.
  const big = v.getInt32(4, true) === 25, most = big ? 1048576 : 65536;
  return [row('Faces', 7, big ? 72 : 56, most, 'Surfaces that are drawn, after the compiler cut them up.'), row('Leaves', 10, big ? 56 : 32, most, 'Pieces the open space was cut into. Fewer complicated world brushes make fewer of them.'), row('Planes', 1, 20, most, 'Different flat directions and places brushes are cut along.'), row('Corners', 3, 12, most, 'Points where faces meet.'), row('Edges', 12, big ? 8 : 4, big ? 4096000 : 256000, 'Lines between corners.'), ...(big ? [] : [row('Texture placements', 6, 72, 12288, 'Different ways a texture is moved, turned or scaled.')])];
}
export const part = (l: Limit) => l.used / l.max;
