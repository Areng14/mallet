import { type KV, block, parseKV, writeKV } from '../src/core/kv';
import { CONTENTS as C, type MbspMaterial, SURF as F } from '../src/core/mbsp';
import { texPath } from '../src/core/vmt';
import { readVTF } from '../src/core/vtf';

/** Shaders that take a lightmap. */
const LIT = /^(lightmappedgeneric|lightmappedreflective|worldvertextransition|worldtwotextureblend|lightmapped_4wayblend|multiblend)/;
/** Shaders that always let what is behind them through. */
const BLENDED = /^(decal)?modulate|^spritecard|^subrect|^portal(_|$)|^shadow|^windowimposter|^projected/;
type Read = (path: string) => Promise<Uint8Array | null>;
/** Every value of a material, `patch` files followed. */
async function values(name: string, read: Read): Promise<{ shader: string; get: Map<string, string>; layers: { name: string; text: string }[]; /** The file with its patches filled in. */ whole: KV[] } | null> {
  const get = new Map<string, string>(), take = (l: KV[]) => { for (const k of l) if (k.value !== undefined) { const n = k.key.toLowerCase().replace(/^.*\?/, ''); if (!get.has(n)) get.set(n, k.value); } };
  const layers: { name: string; text: string }[] = []; let at = `materials/${name}.vmt`; const patches: KV[] = [];
  for (let i = 0; i < 8; i++) {
    const f = await read(at); if (!f) return null;
    const text = Buffer.from(f).toString('latin1'); layers.push({ name: at.slice(10, -4), text });
    const root = parseKV(text).find((k) => k.kids); if (!root) return null;
    const shader = root.key.toLowerCase(), kids = root.kids!, inc = kids.find((k) => k.key.toLowerCase() === 'include')?.value;
    if (shader !== 'patch' || !inc) { for (const k of kids) if (k.kids && ([shader + '_hdr_dx9', shader + '_dx9', 'hdr_dx9', 'hdr'].includes(k.key.toLowerCase()) || CARD.test(k.key))) take(k.kids); take(kids);
      return { shader, get, layers, whole: [...kids.filter((k) => !patches.some((q) => q.key.toLowerCase() === k.key.toLowerCase())), ...patches.filter((k, n) => patches.findIndex((q) => q.key.toLowerCase() === k.key.toLowerCase()) === n)] }; }
    patches.push(...block(kids, 'replace') ?? [], ...block(kids, 'insert') ?? []);
    take(block(kids, 'replace') ?? []); take(block(kids, 'insert') ?? []); at = texPath(inc);
  }
  return null;
}
/** Parts that only count on a good enough graphics card, which is any card today. */
const CARD = /^gpu>=?[0-3]$/i;
/** What only the second texture of a blend needs. */
const SECOND = /^\$(basetexture2|bumpmap2|bumpframe2|basetexture2noenvmap|blendmodulatetexture|maskedblending|surfaceprop2)$/i;
/** The first texture of a blend as a material of its own, for brushes, which have nothing to blend by. */
const firstOnly = (l: KV[]) => { const bare = l.some((k) => /^\$basetexturenoenvmap$/i.test(k.key) && Number(k.value)); return writeKV([{ key: 'LightmappedGeneric', kids: l.filter((k) => !SECOND.test(k.key) && !(bare && /^\$envmap$/i.test(k.key))) }]).join('\n') + '\n'; };
const three = (s: string | undefined) => { const n = (s?.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number).map((x) => s!.includes('{') ? x / 255 : x); return n.length >= 3 ? n.slice(0, 3) : null; };
/** Density and wall thickness of every kind of surface. */
/** A material with its patches filled in. */
export async function materialOf(name: string, read: Read): Promise<{ shader: string; kids: KV[] } | null> { const m = await values(name, read); return m && { shader: m.shader, kids: m.whole }; }
async function surfaces(read: Read) {
  const out = new Map<string, { density: number; thickness: number }>(), list = await read('scripts/surfaceproperties_manifest.txt'), files = list ? [...Buffer.from(list).toString('latin1').matchAll(/"file"\s+"([^"]+)"/gi)].map((m) => m[1]) : [];
  for (const f of files.length ? files : ['scripts/surfaceproperties.txt']) {
    const t = await read(f); if (!t) continue;
    for (const k of parseKV(Buffer.from(t).toString('latin1'))) { const n = k.key.toLowerCase(), v = (x: string) => k.kids?.find((q) => q.key.toLowerCase() === x)?.value; if (!k.kids || out.has(n)) continue; const base = out.get((v('base') ?? 'default').toLowerCase()) ?? { density: 2000, thickness: 0 }; out.set(n, { density: Number(v('density') ?? base.density) || base.density, thickness: Number(v('thickness') ?? base.thickness) || 0 }); }
  }
  return out;
}
/** What vbsp makes of a material. One that cannot be read is left out. */
export async function mbspMaterials(names: Iterable<string>, read: Read): Promise<Map<string, MbspMaterial>> {
  const out = new Map<string, MbspMaterial>(), sizes = new Map<string, Promise<{ width: number; height: number; reflect: number[] } | null>>();
  const size = (n: string) => { let p = sizes.get(n); if (!p) { p = read(`materials/${n}.vtf`).then((f) => f ? readVTF(f, 1).catch(() => null) : null); sizes.set(n, p); } return p; };
  const made = await surfaces(read);
  const one = async (n: string): Promise<void> => {
    const m = await values(texPath(n), read); if (!m) return;
    // As vbsp's StringIsTrue: a number that is not 0, or the word.
    const on = (k: string) => { const v = m.get.get(k); return v !== undefined && (parseFloat(v) !== 0 && !Number.isNaN(parseFloat(v)) || /^true$/i.test(v)); }, has = (k: string) => m.get.has(k), clip = on('%compileclip'), player = clip || on('%playerclip'), npc = clip || !player && on('%compilenpcclip');
    // A part of another picture is lit as that one is.
    const whole = m.shader === 'subrect' ? await values(texPath(m.get.get('$material') ?? ''), read) : null, water = on('%compilewater'), lit = LIT.test((whole ?? m).shader), refract = /^(portal)?refract/.test(m.shader);
    let contents = 0, flags = 0;
    // One of these says all there is to say, in this order, so what else is set and what it looks like in the editor does not count.
    if (on('%compilesky')) { flags = F.sky | F.nolight; contents = C.solid; } else if (on('%compile2dsky')) { flags = F.sky | F.sky2d | F.nolight; contents = C.solid; }
    else if (on('%compilehint')) flags = F.nodraw | F.hint | F.nolight; else if (on('%compileskip')) flags = F.nodraw | F.skip | F.nolight;
    else if (on('%compileorigin')) { flags = F.nodraw | F.nolight; contents = C.origin; }
    else if (player || npc) { flags = F.nodraw | F.nolight; contents = (player ? C.playerclip : 0) | (npc ? C.monsterclip : 0) | C.detail; }
    else if (on('%compilenochop')) { flags = F.nochop; contents = C.solid; } else if (on('%compiletrigger')) { flags = F.trigger | F.nolight; contents = C.solid; }
    else if (on('%compilenolight') && !water) { flags = F.nolight; contents = C.solid; }
    else {
      const slime = on('%compileslime'), liquid = (water ? C.water : 0) | (slime ? C.slime : 0), grate = on('%compilepassbullets') || on('%compileinvisible'), air = on('%compileblocklos') ? C.blocklos : on('%compilenonsolid') ? C.opaque : 0;
      const clear = m.shader === 'sprite' ? Number(m.get.get('$spriterendermode')) > 0 : on('$translucent') || on('$additive') || on('$vertexalpha') || BLENDED.test(m.shader) || refract && !on('$localrefract') || Number(m.get.get('$alpha') ?? 1) < 1;
      if (liquid) { contents = liquid | C.translucent | air | (grate ? C.grate : 0); flags |= F.nopaint | (water ? F.warp | F.noshadows : 0) | (clear ? F.trans : 0); }
      else {
        contents = air || (grate ? C.grate | C.translucent : C.solid); if (on('%compiledetail')) contents |= C.detail;
        if (!air) { if (!grate && (clear || on('$alphatest'))) contents = contents & ~C.solid | C.window | C.translucent; if (clear) flags |= F.trans; }
      }
      if (!air || liquid) contents |= (on('%compileladder') ? C.ladder : 0) | (on('%compileteam') ? C.team : 0);
      if (on('%compilenodraw') || on('%compileinvisible')) flags |= F.nodraw | F.nolight; if (on('%compilenoshadows')) flags |= F.noshadows; if (on('%hotsurface')) flags |= F.noportal;
      if (!lit && !liquid) flags |= F.nolight;
      if (m.shader === 'water' ? has('$basetexture') && has('$normalmap') : lit && has('$bumpmap') && !on('$nodiffusebumplighting')) flags |= F.bump;
    }
    if (!(contents & (C.playerclip | C.monsterclip | C.origin) || flags & F.sky)) { if (on('%noportal')) flags |= F.noportal; if (on('%nopaint')) flags |= F.nopaint; }
    const under = m.get.get('$bottommaterial'), bottom = contents & (C.water | C.slime) && under ? texPath(under) : undefined;
    const mirror = /^env_cubemap$/i.test(m.get.get('$envmap') ?? '') ? { mirror: m.layers } : {};
    const pic = m.get.get('$basetexture'), t = pic ? await size(texPath(pic)) : null;
    const grows = m.get.get('%detailtype'); out.set(n, { ...mirror, ...(grows ? { grows } : {}), ...(m.shader.startsWith('worldvertextransition') ? { flat: firstOnly(m.whole) } : {}), ...(bottom ? { bottom } : {}), contents, flags, width: t?.width ?? 128, height: t?.height ?? 128, reflectivity: (three(m.get.get('$reflectivity')) ?? t?.reflect ?? [0.2, 0.2, 0.2]) as MbspMaterial['reflectivity'], surfaceprop: m.get.get('$surfaceprop') ?? 'default', ...made.get((m.get.get('$surfaceprop') ?? 'default').toLowerCase()) });
    if (bottom && !out.has(bottom)) await one(bottom);
  };
  await Promise.all([...new Set(names)].map(one));
  return out;
}
