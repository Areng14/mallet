import type { KV } from './kv';
import type { Vec3 } from './math';

/** Everything here is treated as immutable: an edit replaces the object. */
export interface Editor {
  color?: string; group?: number; visgroups: number[]; shown: boolean; extra: KV[];
}
export interface Disp {
  power: number; start: Vec3; elevation: number; subdiv: number; flags: string;
  /** All per-vertex arrays are (2^power + 1)^2 long, row by row. */
  normals: Vec3[]; distances: number[]; offsets: Vec3[]; offsetNormals: Vec3[]; alphas: number[];
  /** Two per quad, 2^power * 2 per row. */
  tags: number[]; extra: KV[];
}
export interface TexAxis { axis: Vec3; shift: number; scale: number }
export interface Side {
  id: number; plane: [Vec3, Vec3, Vec3]; material: string; u: TexAxis; v: TexAxis;
  rotation: number; lightmap: number; smoothing: number; disp?: Disp; extra: KV[];
}
export interface Solid { kind: 'solid'; uid: number; id: number; parent: number; sides: Side[]; ed: Editor; extra: KV[];
  /** Hidden in the file although its own setting says shown. Read as not shown. */
  hidden?: boolean;
  /** Hammer++ vertex lists. Only written back while `sides` is untouched, since they go stale. */
  plus?: { sides: Side[]; lists: (KV | undefined)[] } }
export interface Output { name: string; target: string; input: string; param: string; delay: string; times: string; sep: string }
export interface Entity {
  kind: 'entity'; uid: number; id: number; keys: [string, string][]; outputs: Output[]; ed: Editor; extra: KV[]; /** The same as for a brush. */ hidden: boolean;
}
export type Obj = Solid | Entity;
export interface Visgroup { id: number; name: string; color: string; kids: Visgroup[] }
export interface Group { id: number; ed: Editor }
export interface Meta {
  /** worldspawn keys, without id */
  world: [string, string][]; worldId: number; worldOutputs: Output[]; worldExtra: KV[];
  groups: Group[]; visgroups: Visgroup[];
  /** Blocks kept as they were (versioninfo, viewsettings, cameras, cordons and anything unknown). */
  head: KV[]; tail: KV[];
}
export const WORLD = 0;
/** Materials only the editor shows, like hint, clip and nodraw. The black one does show in the game. */
export const isTool = (material: string) => /^(materials[\\/])?tools[\\/](?!toolsblack|toolswhite)/i.test(material);
export const newEditor = (color = '0 180 220'): Editor => ({ color, visgroups: [], shown: true, extra: [] });
export const keyOf = (e: { keys: [string, string][] }, k: string): string | undefined => {
  const l = k.toLowerCase();
  for (const [a, b] of e.keys) if (a.length === l.length && a.toLowerCase() === l) return b;
  return undefined;
};
export const classOf = (e: Entity) => keyOf(e, 'classname') ?? '';
export function withKey(e: Entity, k: string, v: string | undefined): Entity {
  const l = k.toLowerCase(), at = e.keys.findIndex(([a]) => a.toLowerCase() === l);
  const keys = e.keys.slice();
  if (v === undefined) { if (at >= 0) keys.splice(at, 1); }
  else if (at >= 0) keys[at] = [keys[at][0], v];
  else keys.push([k, v]);
  return { ...e, keys };
}
