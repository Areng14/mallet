import { block, type KV, parseKV } from './kv';
import { type Program, programOf } from './proxies';

export interface Vmt { /** Gel does not stick to it. */ noPaint?: boolean;
  shader: string; /** Ends in `#x,y,wide,high` when it is a part of a bigger picture. */ base?: string; base2?: string; alpha: number; translucent: boolean; alphatest: boolean; /** How solid a point must be to show, when it is cut out. */ cut: number; nocull: boolean;
  additive: boolean; color?: [number, number, number]; keywords: string; tool: boolean; decalScale: number; noDraw: boolean;
  /** Rows of the 2x3 matrix the material applies to its texture coordinates. */
  transform?: number[]; seamless: number; glow: boolean; glowMask?: string;
  /** Color and strength of the glowing parts. */
  glowTint?: [number, number, number]; glowGain: number;
  /** A reflection mask whose alpha says what glows. */
  glowEnv?: string;
  /** A glowing picture laid over the texture: how often it repeats, and how strong it is. */
  over?: { tex: string; scale: number; gain: number } & Grain;
  /** Colours what is seen through it by multiplying: a flat colour, a picture, or both. */
  through?: { tint: [number, number, number]; tex?: string };
  /** Glass that bends what is behind it, or with `depth` shows its own picture a little way inside. */
  bend?: { normal?: string; amount: number; soft: number; tint: [number, number, number]; tex?: string; depth?: number };
  /** Colored picture laid over a refracting surface, as on test chamber signs and indicator lights. */
  tint?: string;
  /** Which part an entity's color reaches: only where the texture's alpha says so, or nothing. Everything when unset. */
  tintOnly?: 'alpha' | 'none';
  /** The color of an energy field. Its base texture only holds the ripples. */
  energy?: [number, number, number];
  /** An energy field that flows, such as a fizzler. `bounds` says where: blue where it moves, green where a still pattern sits. `color` is in linear light. */
  field?: { flow: string; bounds?: string; noise?: string; color: [number, number, number]; world: number; size: number; noiseScale: number; time: number; reach: number; sharp: number; /** How dim and how bright it flickers, and the seconds between flickers. */ flicker?: [number, number, number] };
  /** An energy field that brings its own colors, such as a laser field. Two more pictures break up the first. */
  layers?: { drift: string; flicker: string; gain: number; turn: number; rate: number };
  /** How far the texture slides per second, and how many pictures per second it plays. */
  scroll?: [number, number]; fps?: number;
  /** A second picture multiplied over the first, as on screens and lasers, and how it slides. */
  second?: { tex: string; scroll?: [number, number]; scale: number };
  /** The picture comes from a camera in the map. */
  camera?: boolean;
  /** How much light it bounces, when the material sets that itself instead of leaving it to the picture's average. */
  reflect?: [number, number, number];
  /** Fine relief on the surface: an ordinary normal map, or one that also shades itself. */
  bump?: { tex: string; self: boolean; fix: boolean };
  /** A picture reflected in the surface. `mask` says where: everywhere, or by a picture's alpha or colors. */
  env?: { tex: string; tint: [number, number, number]; contrast: number; saturation: number; light: number; fresnel: number; mask: 'all' | 'bump' | 'base' | 'own'; own?: string };
  water?: Water;
  /** It reflects the room as the nearest env_cubemap sees it. `mask` says where; on shiny models the picture's alpha counts the other way round. */
  room?: { tint: [number, number, number]; contrast: number; saturation: number; light: number; fresnel: number; mask: 'all' | 'bump' | 'base' | 'own' | 'solid'; own?: string };
  /** Highlights on a model. `size` is how small they are, or 0 when `tex` says so. `edge` is a second light around its outline. */
  phong?: { boost: number; size: number; tex?: string; ranges: [number, number, number]; mask: 'all' | 'bump' | 'base' | 'bright'; /** The mask counts the other way round. */ flip?: boolean; /** Its colour, or the surface's own. */ tint?: [number, number, number] | 'own'; edge?: { size: number; gain: number }; fresnel: number; /** A picture that colors highlights by how strong they are and how far the surface turns away. */ warp?: string };
  /** A strip of colours that says how bright and what colour each amount of light becomes. */
  ramp?: string;
  /** Rows of the matrix for the relief, when it does not lie like the texture. */
  bumpAt?: number[];
  /** A plant that bends in the map's wind: how far, how fast, and where up the plant it begins, in units. */
  sway?: { by: number; rate: number; high: number; from: number };
  /** What changes by itself all the time. */
  live?: Program;
  /** The glow is weaker or stronger where the surface turns away: the least, the most and how fast. */ glowRim?: [number, number, number];
  /** Light wraps around it, so the side facing away is not black. */
  wrap?: boolean;
  /** For a blend of two textures: a picture that shapes the seam, and the second one's own relief. */
  seam?: string; bump2?: string;
  /** A fine pattern repeated over the texture. `mode` is how the game mixes it in. */
  detail?: { tex: string; scale: number; gain: number; mode: number } & Grain;
}
/** How a fine pattern lies: another size up and down, a place of its own instead of the texture's, and a color over it. */
export interface Grain { tall?: number; at?: number[]; tint?: [number, number, number] }
/** Splits a picture's name from the part of it that is wanted. */
export function cutOf(base: string): { path: string; rect?: [number, number, number, number] } { const [path, r] = base.split('#'); return r ? { path, rect: r.split(',').map(Number) as [number, number, number, number] } : { path }; }
/** The wanted part of a picture that may be stored smaller than it says. */
export function cutOut(px: Uint8Array, w: number, h: number, full: [number, number], [x, y, a, b]: [number, number, number, number]): { data: Uint8Array; width: number; height: number } {
  const k = w / full[0], l = h / full[1], x0 = Math.max(0, Math.min(w - 1, Math.round(x * k))), y0 = Math.max(0, Math.min(h - 1, Math.round(y * l))), width = Math.max(1, Math.min(w - x0, Math.round(a * k))), height = Math.max(1, Math.min(h - y0, Math.round(b * l))), data = new Uint8Array(width * height * 4);
  for (let r = 0; r < height; r++) data.set(px.subarray(((y0 + r) * w + x0) * 4, ((y0 + r) * w + x0 + width) * 4), r * width * 4); return { data, width, height };
}
/** How the game's water moves and looks. Sizes are in units, times in seconds. */
export interface Water {
  normal?: string; /** The picture whose size counts for lining it up. */ size?: string; /** Currents, and what staggers them. */ flow?: { tex: string; noise?: string; scale: number; noiseScale: number; size: number; time: number; reach: number; height: number };
  /** What floats on it. */ scum?: { tex: string; size: number; time: number; reach: number; sharp: number; shift: number };
  /** Its colour, and whether light falls on that. */ deep: [number, number, number]; lit: boolean; end: number; /** You can see into it. */ clear: boolean; above: boolean;
  /** How much ripples bend reflections, and their colour. */ mirror?: { bend: number; tint: [number, number, number] };
}
/** Reads "center x y scale x y rotate degrees translate x y". */
export function readTransform(s: string | undefined): number[] | undefined {
  if (!s) return undefined;
  const get = (k: string, n: number, d: number[]) => { const m = s.toLowerCase().match(new RegExp(k + '\\s+' + Array(n).fill('(-?[\\d.]+(?:e-?\\d+)?)').join('\\s+'))); return m ? m.slice(1).map(Number) : d; };
  const raw = s.match(/^\s*\[(.*)\]\s*$/);
  if (raw) { const v = raw[1].trim().split(/\s+/).map(Number); return v.length >= 8 && v.every(Number.isFinite) ? [v[0], v[1], v[3], v[4], v[5], v[7]] : undefined; }
  const [cx, cy] = get('center', 2, [0.5, 0.5]), [sx, sy] = get('scale', 2, [1, 1]), r = get('rotate', 1, [0])[0] * Math.PI / 180, [tx, ty] = get('translate', 2, [0, 0]), c = Math.cos(r), n = Math.sin(r);
  const m = [c * sx, -n * sy, 0, n * sx, c * sy, 0];
  m[2] = cx + tx - (m[0] * cx + m[1] * cy); m[5] = cy + ty - (m[3] * cx + m[4] * cy);
  return m.every(Number.isFinite) && m.some((v, i) => Math.abs(v - [1, 0, 0, 0, 1, 0][i]) > 1e-6) ? m : undefined;
}
/** Marks of editor-only surfaces. Others, such as %compilepassbullets on railings or %compilewater, belong to things you see in the game. */
const TOOL = /^%compile(nodraw|\w*clip|trigger|hint|skip|sky|2dsky|invisible|areaportal|occluder|origin|fog|blocklos|noshadows|noportal)$/;
export const texPath = (s: string) => s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\//, '').replace(/\.vtf$/i, '').toLowerCase();

/** Blocks that count on a computer of today, most important first. One that starts with _ has the shader's name before it. */
const FOR_US = ['_hdr_dx9', 'hdr_dx9', 'hdr', '_dx9', 'dx9', 'gpu>=3', 'gpu>=2', 'gpu>=1', '>=dx90_20b', '>=dx90'];
/** Whether a condition before a key holds. Null when it is not one we know. */
const meant = (c: string): boolean | null => { const not = c[0] === '!', n = not ? c.slice(1) : c, v = /^(srgb|srgb_pc|hdr|gpu>=[0-3])$/.test(n) ? true : /^(360|x360|sonyps3|ps3|gameconsole|srgb_gameconsole|lowfill|ldr|gpu<[0-3])$/.test(n) ? false : null; return v === null ? null : v !== not; };
/** Energy fields and water have their own ways to move. */
const wetless = (shader: string) => !/^(water|solidenergy|refract)/.test(shader);
/** Reads a material, following `patch` includes. */
export async function readVMT(text: string, read: (path: string) => Promise<string | null>, depth = 0): Promise<Vmt> {
  const root = parseKV(text).find((k) => k.kids);
  if (!root) throw new Error('Empty material');
  let shader = root.key.toLowerCase(), kids: KV[] = root.kids!;
  if (shader === 'patch' && depth < 6) {
    const inc = kids.find((k) => k.key.toLowerCase() === 'include')?.value, src = inc && await read(texPath(inc));
    const over = [...(block(kids, 'insert') ?? []), ...(block(kids, 'replace') ?? [])];
    const inner = src ? parseKV(src).find((k) => k.kids) : undefined;
    if (inner?.key.toLowerCase() === 'patch') return readVMT(src!, read, depth + 1);
    if (inner) { shader = inner.key.toLowerCase(); kids = [...over, ...inner.kids!]; } else kids = over;
  }
  // One picture cut out of a sheet, as small decals are. The sheet says how it is drawn.
  if (shader === 'subrect' && depth < 6) {
    const own = (k: string) => kids.find((x) => x.key.toLowerCase() === k)?.value, sheet = own('$material'), two = (k: string) => (own(k)?.match(/-?[\d.]+/g) ?? []).map(Number), at = two('$pos'), size = two('$size');
    const src = sheet && await read(`materials/${texPath(sheet).replace(/\.vmt$/, '')}.vmt`), of = src ? await readVMT(src, read, depth + 1).catch(() => null) : null;
    if (of?.base && at.length > 1 && size[0] > 0 && size[1] > 0) return { ...of, base: `${of.base}#${at[0]},${at[1]},${size[0]},${size[1]}`, decalScale: Number(own('$decalscale') ?? 0.25) || 0.25, keywords: (own('%keywords') ?? '').toLowerCase() };
  }
  const vals = new Map<string, string>();
  // Blocks and keys can be meant for some computers only. A new one takes everything meant for high range light and good graphics cards, before the plain values.
  for (const list of [...FOR_US.map((n) => kids.find((k) => k.kids && k.key.toLowerCase() === (n[0] === '_' ? shader + n : n))?.kids ?? []), kids]) for (const sure of [true, false]) for (const k of list) {
    if (k.value === undefined) continue; const key = k.key.toLowerCase(), q = key.lastIndexOf('?'), n = key.slice(q + 1), is = q < 0 ? null : meant(key.slice(0, q)); if ((is === true) === sure && is !== false && !vals.has(n)) vals.set(n, k.value);
  }
  const on = (k: string) => Number(vals.get(k) ?? 0) !== 0;
  const col = vals.get('$color2') ?? vals.get('$color') ?? vals.get('$layertint1');
  let color: Vmt['color'];
  if (col) { const c = (col.match(/-?[\d.]+/g) ?? []).map(Number), d = col.includes('{') ? 255 : 1; if (c.length === 1) color = [c[0], c[0], c[0]]; else if (c.length >= 3) color = [c[0] / d, c[1] / d, c[2] / d]; }
  const base = vals.get('$basetexture') ?? vals.get('$hdrbasetexture') ?? vals.get('$hdrcompressedtexture') ?? vals.get('%tooltexture') ?? vals.get('$albedo') ?? vals.get('$normalmap');
  const refl = (vals.get('$reflectivity')?.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number).map((x) => Math.min(1, Math.max(0, x)));
  const three = (k: string) => { const s = vals.get(k), n = (s?.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number).map((x) => (s!.includes('{') ? x / 255 : x)); return n.length >= 3 ? [n[0], n[1], n[2]] as [number, number, number] : n.length === 1 ? [n[0], n[0], n[0]] as [number, number, number] : undefined; };
  const num = (k: string, d: number) => { const n = parseFloat((vals.get(k) ?? '').replace(/^[\s[]+/, '')); return Number.isFinite(n) ? n : d; };
  const flow = shader === 'solidenergy' ? (vals.get('$flow_color')?.match(/-?[\d.]+/g) ?? []).map(Number) : [], top = Math.max(...flow.slice(0, 3), 1e-6);
  const px = block(kids, 'proxies') ?? [], get = (n: string, k: string) => px.find((q) => q.key.toLowerCase() === n)?.kids?.find((q) => q.key.toLowerCase() === k)?.value;
  // The old Aperture fizzlers multiply their strength by a fast wave, by way of a value of their own.
  const flicker = (): [number, number, number] | undefined => {
    const all = px.map((q) => ({ n: q.key.toLowerCase(), g: (k: string) => q.kids?.find((x) => x.key.toLowerCase() === k)?.value?.toLowerCase() ?? '' })), to = '$flow_color_intensity', s = all.find((q) => q.n === 'sine'), w = s?.g('resultvar'); if (!s || !w) return;
    const m = all.find((q) => q.n === 'multiply' && [q.g('srcvar1'), q.g('srcvar2')].sort().join() === [to, w].sort().join()), out = m?.g('resultvar'); if (w !== to && !(m && (out === to || all.some((q) => q.n === 'equals' && q.g('srcvar1') === out && q.g('resultvar') === to)))) return;
    const at = (k: string, d: number) => { const n = parseFloat(s.g(k)); return Number.isFinite(n) ? n : d; }; return [at('sinemin', -1), at('sinemax', 1), at('sineperiod', 1) || 1];
  };
  const rate = Number(get('texturescroll', 'texturescrollrate') ?? 0), turn = Number(get('texturescroll', 'texturescrollangle') ?? 0) * Math.PI / 180, slides = /^\$basetexturetransform$/i.test(get('texturescroll', 'texturescrollvar') ?? '');
  const fps = /^\$basetexture$/i.test(get('animatedtexture', 'animatedtexturevar') ?? '') ? Number(get('animatedtexture', 'animatedtextureframerate') ?? 0) : 0;
  // A value that climbs steadily and is then used to move a texture also makes it slide.
  const slide = (v: string): { by?: [number, number]; scale: number } => {
    for (const q of px) { const g = (k: string) => q.kids?.find((x) => x.key.toLowerCase() === k)?.value?.toLowerCase(), n = q.key.toLowerCase();
      if (n === 'texturescroll' && g('texturescrollvar') === v) { const r = Number(g('texturescrollrate') ?? 0), a = Number(g('texturescrollangle') ?? 0) * Math.PI / 180; return { by: [r * Math.cos(a), r * Math.sin(a)], scale: 1 }; }
      if (n === 'texturetransform' && g('resultvar') === v) {
        const name = g('translatevar') ?? '', two = name.replace(/\[.\]$/, ''), size = Number(vals.get(g('scalevar') ?? '') ?? 1) || 1, by: [number, number] = [0, 0];
        for (const l of px) if (l.key.toLowerCase() === 'linearramp') { const to = l.kids?.find((x) => x.key.toLowerCase() === 'resultvar')?.value?.toLowerCase() ?? '', r = Number(l.kids?.find((x) => x.key.toLowerCase() === 'rate')?.value ?? 0); if (to === `${two}[0]`) by[0] = r; else if (to === `${two}[1]` || to === two) by[1] = r; }
        return { by: by[0] || by[1] ? by : undefined, scale: size };
      } }
    return { scale: 1 };
  };
  const live = wetless(shader) ? programOf(px, vals) : undefined;
  const grain = (): Grain => { const two = (vals.get('$detailscale')?.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number), at = readTransform(vals.get('$detailtexturetransform')), tint = three('$detailtint'); return { ...(two.length > 1 && two[1] !== two[0] ? { tall: two[1] } : {}), ...(at ? { at } : {}), ...(tint ? { tint } : {}) }; };
  const lit = /^(lightmappedgeneric|worldvertextransition|vertexlitgeneric|lightmapped_4wayblend|multiblend)/.test(shader), env = vals.get('$envmap');
  const path = (k: string) => (vals.has(k) ? texPath(vals.get(k)!) : undefined), wet = shader.startsWith('water');
  const shiny = shader === 'vertexlitgeneric' && on('$phong'), baseMask = on('$basemapalphaphongmask'), relief = vals.has('$bumpmap') || vals.has('$normalmap');
  const water: Water | undefined = wet ? {
    normal: path('$normalmap') ?? path('$bumpmap'), size: path('%tooltexture'), deep: three('$fogcolor') ?? [0.1, 0.12, 0.12], lit: on('$lightmapwaterfog'), end: num('$fogend', 200), clear: vals.has('$refracttexture'), above: num('$abovewater', 1) !== 0,
    flow: path('$flowmap') ? { tex: path('$flowmap')!, noise: path('$flow_noise_texture'), scale: num('$flow_worlduvscale', 1), noiseScale: num('$flow_noise_scale', 0.0002), size: num('$flow_normaluvscale', 1) || 1, time: num('$flow_timeintervalinseconds', 0.4) || 0.4, reach: num('$flow_uvscrolldistance', 0.2), height: num('$flow_bumpstrength', 1) } : undefined,
    scum: path('$flowmap') && path('$basetexture') ? { tex: path('$basetexture')!, size: num('$color_flow_uvscale', 1) || 1, time: num('$color_flow_timeintervalinseconds', 0.4) || 0.4, reach: num('$color_flow_uvscrolldistance', 0.2), sharp: num('$color_flow_lerpexp', 1), shift: num('$color_flow_displacebynormalstrength', 0.0025) } : undefined,
    mirror: vals.has('$reflecttexture') || on('$forceexpensive') ? { bend: num('$reflectamount', 0.8), tint: three('$reflecttint') ?? [1, 1, 1] } : undefined,
  } : undefined;
  return {
    water, detail: lit && vals.has('$detail') && [0, 1, 2, 3, 7, 8, 10, 11].includes(num('$detailblendmode', 0)) ? { tex: texPath(vals.get('$detail')!), scale: num('$detailscale', 4), gain: num('$detailblendfactor', 1), mode: num('$detailblendmode', 0), ...grain() } : undefined,
    bump: lit && vals.has('$bumpmap') && !on('$nodiffusebumplighting') ? { tex: texPath(vals.get('$bumpmap')!), self: on('$ssbump'), fix: on('$ssbumpmathfix') } : undefined,
    env: lit && env && !/^env_cubemap$/i.test(env) ? { tex: texPath(env), tint: three('$envmaptint') ?? [1, 1, 1], contrast: num('$envmapcontrast', 0), saturation: num('$envmapsaturation', 1), light: num('$envmaplightscale', 0), fresnel: num('$fresnelreflection', 1), mask: vals.has('$bumpmap') && (on('$normalmapalphaenvmapmask') || on('$normalmapenvmapmask')) ? 'bump' : on('$basealphaenvmapmask') ? 'base' : vals.has('$envmapmask') ? 'own' : 'all', own: vals.has('$envmapmask') ? texPath(vals.get('$envmapmask')!) : undefined } : undefined,
    room: (lit || shader.startsWith('refract') || shader.startsWith('unlitgeneric')) && env && /^env_cubemap$/i.test(env) ? { tint: three('$envmaptint') ?? [1, 1, 1], contrast: shiny ? 0 : num('$envmapcontrast', 0), saturation: shiny ? 1 : num('$envmapsaturation', 1), light: num('$envmaplightscale', 0), fresnel: num('$fresnelreflection', 1), own: vals.has('$envmapmask') ? texPath(vals.get('$envmapmask')!) : undefined,
      mask: relief && (on('$normalmapalphaenvmapmask') || on('$normalmapenvmapmask')) ? 'bump' : shiny ? 'solid' : on('$basealphaenvmapmask') ? 'base' : vals.has('$envmapmask') && !relief ? 'own' : 'all' } : undefined,
    phong: shiny ? { boost: num('$phongboost', 1), size: num('$phongexponent', 0) > 0 ? num('$phongexponent', 0) : vals.has('$phongexponenttexture') ? 0 : 150, tex: num('$phongexponent', 0) > 0 ? undefined : path('$phongexponenttexture'), ranges: three('$phongfresnelranges') ?? [0, 0.5, 1], mask: on('$basemapluminancephongmask') ? 'bright' : baseMask || !relief ? 'base' : 'bump', ...(on('$invertphongmask') ? { flip: true } : {}), ...(three('$phongtint') ? { tint: three('$phongtint') } : on('$phongalbedotint') ? { tint: 'own' as const } : {}), edge: on('$rimlight') ? { size: Math.max(1, num('$rimlightexponent', 4)), gain: num('$rimlightboost', 1) } : undefined, fresnel: num('$envmapfresnel', 0), ...(path('$phongwarptexture') ? { warp: path('$phongwarptexture') } : {}) } : undefined,
    wrap: (shiny || (shader === 'vertexlitgeneric' && on('$halflambert'))) && !on('$phongdisablehalflambert') ? true : undefined,
    ...(shader === 'vertexlitgeneric' && path('$lightwarptexture') ? { ramp: path('$lightwarptexture') } : {}), ...(lit && vals.has('$bumpmap') && vals.has('$bumptransform') && String(readTransform(vals.get('$bumptransform'))) !== String(readTransform(vals.get('$basetexturetransform'))) ? { bumpAt: readTransform(vals.get('$bumptransform')) ?? [1, 0, 0, 0, 1, 0] } : {}),
    ...(num('$treesway', 0) > 0 ? { sway: { by: num('$treeswaystrength', 10), rate: num('$treeswayspeed', 1), high: num('$treeswayheight', 1000), from: num('$treeswaystartheight', 0.2) } } : {}), ...(live ? { live } : {}),
    seam: path('$blendmodulatetexture'), bump2: path('$bumpmap2'),
    second: shader === 'unlittwotexture' && vals.has('$texture2') ? { tex: texPath(vals.get('$texture2')!), scroll: slide('$texture2transform').by, scale: slide('$texture2transform').scale } : undefined, camera: /^_rt_camera$/i.test(base ?? '') || undefined,
    scroll: slides && rate ? [rate * Math.cos(turn), rate * Math.sin(turn)] : shader === 'unlittwotexture' ? slide('$basetexturetransform').by : undefined, fps: fps > 0 ? fps : undefined,
    reflect: refl.length >= 3 ? [refl[0], refl[1], refl[2]] : undefined,
    shader, base: base && !base.startsWith('_rt') ? texPath(base) : undefined, base2: vals.has('$basetexture2') ? texPath(vals.get('$basetexture2')!) : undefined,
    alpha: Number(vals.get('$alpha') ?? 1), translucent: on('$translucent') || on('$vertexalpha'), alphatest: on('$alphatest'), cut: num('$alphatestreference', 0) > 0 ? num('$alphatestreference', 0) : 0.5,
    nocull: on('$nocull'), ...(on('%nopaint') ? { noPaint: true } : {}), additive: on('$additive'), color, keywords: (vals.get('%keywords') ?? '').toLowerCase(),
    tool: [...vals].some(([k, v]) => TOOL.test(k) && Number(v) !== 0), decalScale: Number(vals.get('$decalscale') ?? 0.25) || 0.25, noDraw: on('%compilenodraw'),
    transform: readTransform(vals.get('$basetexturetransform')), seamless: Number(vals.get('$seamless_scale') ?? 0) || 0,
    glow: on('$selfillum'), glowMask: vals.has('$selfillummask') ? texPath(vals.get('$selfillummask')!) : undefined,
    ...(shader === 'vertexlitgeneric' && on('$selfillum') && on('$selfillumfresnel') ? { glowRim: three('$selfillumfresnelminmaxexp') ?? [0, 1, 1] as [number, number, number] } : {}), glowTint: three('$selfillumtint'), glowGain: num('$selfillummaskscale', 1),
    glowEnv: on('$selfillum_envmapmask_alpha') && vals.has('$envmapmask') ? texPath(vals.get('$envmapmask')!) : undefined,
    over: vals.has('$detail') && num('$detailblendmode', 0) === 5 ? { tex: texPath(vals.get('$detail')!), scale: num('$detailscale', 4), gain: num('$detailblendfactor', 1), ...grain() } : undefined,
    tint: shader === 'refract' && on('$localrefract') && vals.has('$refracttinttexture') ? texPath(vals.get('$refracttinttexture')!) : undefined,
    bend: shader.startsWith('refract') ? { normal: path('$normalmap') ?? path('$dudvmap'), amount: num('$refractamount', 0), soft: num('$bluramount', 1), tint: three('$refracttint') ?? [1, 1, 1], tex: path('$refracttinttexture'), depth: on('$localrefract') && vals.has('$basetexture') ? num('$localrefractdepth', 0) : undefined } : undefined,
    through: shader === 'refract' && (vals.has('$refracttint') || vals.has('$refracttinttexture')) ? { tint: three('$refracttint') ?? [1, 1, 1], tex: path('$refracttinttexture') } : shader.startsWith('modulate') && vals.has('$basetexture') ? { tint: on('$mod2x') ? [2, 2, 2] : [1, 1, 1], tex: path('$basetexture') } : undefined,
    tintOnly: on('$notint') || Number(vals.get('$allowdiffusemodulation') ?? 1) === 0 ? 'none' : shader.startsWith('vertexlit') && on('$blendtintbybasealpha') ? 'alpha' : undefined,
    field: shader === 'solidenergy' && path('$flowmap') ? { flow: path('$flowmap')!, bounds: path('$flowbounds'), noise: path('$flow_noise_texture'), color: (flow.length >= 3 ? flow.slice(0, 3) : [0.025, 0.08, 0.1]).map((x) => x * (flow.some((q) => q > 20) ? 1 / 255 : 1) * num('$outputintensity', 1) * num('$flow_color_intensity', 1)) as [number, number, number], world: num('$flow_worlduvscale', 0.008), size: num('$flow_normaluvscale', 0.008), noiseScale: num('$flow_noise_scale', 0.003), time: num('$flow_timeintervalinseconds', 1.2) || 1.2, reach: num('$flow_uvscrolldistance', 0.25), sharp: num('$flow_lerpexp', 1.5), flicker: flicker() } : undefined,
    energy: flow.length >= 3 ? [flow[0] / top, flow[1] / top, flow[2] / top] : shader === 'solidenergy' && path('$flowmap') ? [0.25, 0.8, 1] : undefined,
    layers: shader === 'solidenergy' && !path('$flowmap') && path('$detail1') && path('$detail2') && num('$detail1blendmode', 0) === 1 && num('$detail2blendmode', 0) === 1 ? { drift: path('$detail1')!, flicker: path('$detail2')!, gain: num('$outputintensity', 1), turn: num('$detail1rot', 0) * Math.PI / 180, rate: parseFloat(get('linearramp', 'rate') ?? '0') || 0 } : undefined,
  };
}
