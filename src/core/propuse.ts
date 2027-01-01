// Which props a model is made for. The game silently removes a prop whose model is made for another kind.

export interface MadeFor { /** It was built to stand still. */ still: boolean; /** It says how it breaks or how heavy it is, so it is made for physics. */ physics: boolean; /** It may be used by props without physics all the same. */ both: boolean }
export function madeFor(mdl: Uint8Array): MadeFor {
  const v = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength), at = mdl.length > 320 ? v.getInt32(312, true) : 0, size = at > 0 ? v.getInt32(316, true) : 0, text = size > 0 ? new TextDecoder('latin1').decode(mdl.subarray(at, at + size)) : '', p = /"?prop_data"?\s*\{([^}]*)/i.exec(text);
  return { still: mdl.length > 156 && (v.getInt32(152, true) & 16) !== 0, physics: !!p, both: !!p && /"?allowstatic"?\s+"?[1-9]/i.test(p[1]) };
}
/** Why a class does not work with a model, and the class that does. */
export function misfit(cls: string, m: MadeFor): { why: string; use: string } | null {
  const c = cls.toLowerCase(), only = m.physics && !m.both;
  if (c === 'prop_dynamic' && only) return { why: 'its model is made for physics', use: 'prop_dynamic_override' };
  if (c === 'prop_static' && only) return { why: 'its model is made for physics', use: 'prop_dynamic_override' };
  if (c === 'prop_static' && !m.still) return { why: 'its model is not made to stand still', use: 'prop_dynamic' };
  if (c === 'prop_physics' && !m.physics) return { why: 'its model is not made for physics', use: 'prop_physics_override' };
  return null;
}
