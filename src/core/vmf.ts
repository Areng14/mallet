import { type KV, parseKV, writeKV } from './kv';
import { num, parseVec, type Vec3, vecStr } from './math';
import { geoOf } from './solid';
import { type Disp, type Editor, type Entity, type Group, type Meta, type Obj, type Output, type Side, type Solid, type TexAxis, type Visgroup, WORLD } from './model';

const ESC = '\x1b';

function readEditor(k: KV[] | undefined): Editor {
  const ed: Editor = { visgroups: [], shown: true, extra: [] };
  for (const { key, value, kids } of k ?? []) {
    if (key === 'color') ed.color = value;
    else if (key === 'groupid') ed.group = Number(value);
    else if (key === 'visgroupid') ed.visgroups.push(Number(value));
    else if (key === 'visgroupshown') ed.shown = value !== '0';
    else ed.extra.push({ key, value, kids });
  }
  return ed;
}
function writeEditor(ed: Editor, hidden = false): KV {
  const kids: KV[] = [];
  if (ed.color !== undefined) kids.push({ key: 'color', value: ed.color });
  if (ed.group !== undefined) kids.push({ key: 'groupid', value: String(ed.group) });
  for (const v of ed.visgroups) kids.push({ key: 'visgroupid', value: String(v) });
  kids.push({ key: 'visgroupshown', value: ed.shown || hidden ? '1' : '0' });
  if (!ed.extra.some((e) => e.key === 'visgroupautoshown')) kids.push({ key: 'visgroupautoshown', value: '1' });
  kids.push(...ed.extra);
  return { key: 'editor', kids };
}

const nums = (s: string) => s.trim().split(/\s+/).map(Number);
function readAxis(s: string): TexAxis {
  const m = nums(s.replace(/[[\]]/g, ' '));
  return { axis: [m[0] || 0, m[1] || 0, m[2] || 0], shift: m[3] || 0, scale: m[4] || 0.25 };
}
const writeAxis = (a: TexAxis) => `[${vecStr(a.axis)} ${num(a.shift)}] ${num(a.scale)}`;

function readDisp(k: KV[]): Disp {
  const val = (n: string) => k.find((x) => x.key === n)?.value;
  const rows = (n: string) => (k.find((x) => x.key === n)?.kids ?? [])
    .filter((r) => r.key.startsWith('row')).sort((a, b) => +a.key.slice(3) - +b.key.slice(3)).flatMap((r) => nums(r.value!));
  const power = Number(val('power')) || 3, cnt = (2 ** power + 1) ** 2;
  const vecs = (n: string): Vec3[] => { const r = rows(n); return Array.from({ length: cnt }, (_, i) => [r[i * 3] || 0, r[i * 3 + 1] || 0, r[i * 3 + 2] || 0]); };
  const sc = (n: string, c = cnt, d = 0) => { const r = rows(n); return Array.from({ length: c }, (_, i) => r[i] ?? d); };
  const known = new Set(['power', 'startposition', 'elevation', 'subdiv', 'flags', 'normals', 'distances', 'offsets', 'offset_normals', 'alphas', 'triangle_tags']);
  return {
    power, start: parseVec((val('startposition') ?? '').replace(/[[\]]/g, ' ')), elevation: Number(val('elevation')) || 0,
    subdiv: Number(val('subdiv')) || 0, flags: val('flags') ?? '0', normals: vecs('normals'), distances: sc('distances'),
    offsets: vecs('offsets'), offsetNormals: vecs('offset_normals'), alphas: sc('alphas'),
    tags: sc('triangle_tags', 2 * 4 ** power, 9), extra: k.filter((x) => !known.has(x.key)),
  };
}
function writeDisp(d: Disp): KV {
  const n = 2 ** d.power + 1;
  const rows = (key: string, arr: string[], w = n): KV => ({
    key, kids: Array.from({ length: arr.length / w }, (_, i) => ({ key: 'row' + i, value: arr.slice(i * w, i * w + w).join(' ') })),
  });
  return { key: 'dispinfo', kids: [
    { key: 'power', value: String(d.power) }, { key: 'startposition', value: `[${vecStr(d.start)}]` },
    { key: 'flags', value: d.flags }, { key: 'elevation', value: num(d.elevation) }, { key: 'subdiv', value: String(d.subdiv) },
    rows('normals', d.normals.map(vecStr)), rows('distances', d.distances.map(num)), rows('offsets', d.offsets.map(vecStr)),
    rows('offset_normals', d.offsetNormals.map(vecStr)), rows('alphas', d.alphas.map(num)),
    rows('triangle_tags', d.tags.map(String), 2 * (n - 1)), ...d.extra,
  ] };
}

function readSide(k: KV[]): Side {
  const s: Side = { id: 0, plane: [[0, 0, 0], [0, 0, 0], [0, 0, 0]], material: '', u: { axis: [1, 0, 0], shift: 0, scale: 0.25 }, v: { axis: [0, -1, 0], shift: 0, scale: 0.25 }, rotation: 0, lightmap: 16, smoothing: 0, extra: [] };
  for (const n of k) {
    const v = n.value ?? '';
    switch (n.key) {
      case 'id': s.id = Number(v); break;
      case 'plane': { const p = nums(v.replace(/[()]/g, ' ')); s.plane = [[p[0], p[1], p[2]], [p[3], p[4], p[5]], [p[6], p[7], p[8]]]; break; }
      case 'material': s.material = v; break;
      case 'uaxis': s.u = readAxis(v); break;
      case 'vaxis': s.v = readAxis(v); break;
      case 'rotation': s.rotation = Number(v) || 0; break;
      case 'lightmapscale': s.lightmap = Number.isFinite(Number(v)) ? Number(v) : 16; break;
      case 'smoothing_groups': s.smoothing = Number(v) || 0; break;
      case 'dispinfo': if (n.kids) s.disp = readDisp(n.kids); else s.extra.push(n); break;
      default: s.extra.push(n);
    }
  }
  return s;
}
const writeSide = (s: Side, plus?: KV): KV => ({ key: 'side', kids: [
  { key: 'id', value: String(s.id) }, { key: 'plane', value: s.plane.map((p) => `(${vecStr(p)})`).join(' ') },
  ...(plus ? [plus] : []),
  { key: 'material', value: s.material }, { key: 'uaxis', value: writeAxis(s.u) }, { key: 'vaxis', value: writeAxis(s.v) },
  { key: 'rotation', value: num(s.rotation) }, { key: 'lightmapscale', value: num(s.lightmap) },
  { key: 'smoothing_groups', value: String(s.smoothing) }, ...(s.disp ? [writeDisp(s.disp)] : []), ...s.extra,
] });

function readOutputs(k: KV[]): Output[] {
  return k.filter((c) => c.value !== undefined).map(({ key, value }) => {
    const sep = value!.includes(ESC) ? ESC : ',', p = value!.split(sep);
    // A parameter may itself hold commas, so take the ends and join the middle.
    const times = p.length > 4 ? p[p.length - 1] : p[4] ?? '-1', delay = p.length > 4 ? p[p.length - 2] : p[3] ?? '0';
    return { name: key, target: p[0] ?? '', input: p[1] ?? '', param: p.length > 5 ? p.slice(2, -2).join(sep) : p[2] ?? '', delay, times, sep };
  });
}
const writeOutputs = (o: Output[]): KV => ({ key: 'connections', kids: o.map((c) => ({ key: c.name, value: [c.target, c.input, c.param, c.delay, c.times].join(c.sep) })) });

const readVis = (k: KV[]): Visgroup[] => k.filter((v) => v.key === 'visgroup' && v.kids).map((v) => ({
  id: Number(v.kids!.find((x) => x.key === 'visgroupid')?.value), name: v.kids!.find((x) => x.key === 'name')?.value ?? 'Visgroup',
  color: v.kids!.find((x) => x.key === 'color')?.value ?? '255 255 255', kids: readVis(v.kids!),
}));
const writeVis = (v: Visgroup[]): KV[] => v.map((g) => ({ key: 'visgroup', kids: [
  { key: 'name', value: g.name }, { key: 'visgroupid', value: String(g.id) }, { key: 'color', value: g.color }, ...writeVis(g.kids)] }));

export interface MapData { objects: Obj[]; meta: Meta; /** What had to be repaired, in plain words. */ repairs?: string[] }

export function readVMF(text: string, firstUid = 1): MapData {
  let ended = false, rebuilt = 0, dropped = 0;
  const root = parseKV(text, () => { ended = true; });
  let uid = firstUid;
  const objects: Obj[] = [];
  const meta: Meta = { world: [], worldId: 1, worldOutputs: [], worldExtra: [], groups: [], visgroups: [], head: [], tail: [] };
  let sawWorld = false;
  // The compiler leaves out whatever sits in a hidden block, so it must not come back as shown.
  const bury = (o: Obj) => { if (o.ed.shown) { o.hidden = true; o.ed = { ...o.ed, shown: false }; } };
  const solid = (k: KV[], parent: number, hidden = false) => {
    const s: Solid = { kind: 'solid', uid: uid++, id: 0, parent, sides: [], ed: { visgroups: [], shown: true, extra: [] }, extra: [] };
    for (const n of k) {
      if (n.key === 'id') s.id = Number(n.value);
      else if (n.key === 'side' && n.kids) s.sides.push(readSide(n.kids));
      else if (n.key === 'editor' && n.kids) s.ed = readEditor(n.kids);
      else s.extra.push(n);
    }
    const lists = s.sides.map((x) => { const i = x.extra.findIndex((e) => e.key === 'vertices_plus'); return i < 0 ? undefined : x.extra.splice(i, 1)[0]; });
    // Garbled numbers: rebuild the plane from the vertex list when there is one.
    let mended = false;
    s.sides.forEach((x, i) => {
      if (x.plane.every((p) => p.every(Number.isFinite))) return;
      const v = lists[i]?.kids?.map((e) => parseVec(e.value)) ?? [];
      mended = true;
      if (v.length >= 3) x.plane = [v[0], v[1], v[2]];
    });
    if (mended) {
      s.sides = s.sides.filter((x) => x.plane.every((p) => p.every(Number.isFinite)));
      if (geoOf(s).valid) rebuilt++; else { dropped++; return; }
    } else if (ended && s.sides.length < 4) return;
    if (!mended && lists.some(Boolean)) s.plus = { sides: s.sides, lists };
    if (hidden) bury(s);
    objects.push(s);
  };
  const entity = (k: KV[], hidden: boolean) => {
    const e: Entity = { kind: 'entity', uid: uid++, id: 0, keys: [], outputs: [], ed: { visgroups: [], shown: true, extra: [] }, extra: [], hidden: false };
    objects.push(e);
    for (const n of k) {
      if (n.kids) {
        if (n.key === 'solid') solid(n.kids, e.uid);
        else if (n.key === 'hidden') n.kids.forEach((h) => h.key === 'solid' && h.kids && solid(h.kids, e.uid, true));
        else if (n.key === 'editor') e.ed = readEditor(n.kids);
        else if (n.key === 'connections') e.outputs = readOutputs(n.kids);
        else e.extra.push(n);
      } else if (n.key === 'id') e.id = Number(n.value);
      else e.keys.push([n.key, n.value!]);
    }
    if (hidden) bury(e);
  };
  for (const n of root) {
    if (n.key === 'world' && n.kids) {
      sawWorld = true;
      for (const w of n.kids) {
        if (w.kids) {
          if (w.key === 'solid') solid(w.kids, WORLD);
          else if (w.key === 'hidden') w.kids.forEach((h) => h.key === 'solid' && h.kids && solid(h.kids, WORLD, true));
          else if (w.key === 'group') meta.groups.push({ id: Number(w.kids.find((x) => x.key === 'id')?.value), ed: readEditor(w.kids.find((x) => x.key === 'editor')?.kids) } satisfies Group);
          else if (w.key === 'connections') meta.worldOutputs = readOutputs(w.kids);
          else meta.worldExtra.push(w);
        } else if (w.key === 'id') meta.worldId = Number(w.value);
        else meta.world.push([w.key, w.value!]);
      }
    } else if (n.key === 'entity' && n.kids) entity(n.kids, false);
    else if (n.key === 'hidden' && n.kids) n.kids.forEach((h) => h.key === 'entity' && h.kids && entity(h.kids, true));
    else if (n.key === 'visgroups') meta.visgroups = readVis(n.kids ?? []);
    else (sawWorld ? meta.tail : meta.head).push(n);
  }
  if (!sawWorld && !objects.length) throw new Error('This is not a map file: it has no world in it.');
  if (!meta.world.length) meta.world = [['classname', 'worldspawn']];
  let free = Math.max(0, ...objects.map((o) => o.id || 0), ...meta.groups.map((g) => g.id || 0)), freeSide = 0;
  for (const o of objects) if (o.kind === 'solid') for (const x of o.sides) freeSide = Math.max(freeSide, x.id || 0);
  for (const o of objects) { if (!o.id) o.id = ++free; if (o.kind === 'solid') for (const x of o.sides) if (!x.id) x.id = ++freeSide; }
  const repairs: string[] = [];
  if (ended) repairs.push('The file was cut off before its end. Everything up to that point was loaded.');
  if (rebuilt) repairs.push(`${rebuilt} brushes had damaged numbers and were rebuilt.`);
  if (dropped) repairs.push(`${dropped} brushes were too damaged to load.`);
  return { objects, meta, repairs };
}

export function writeVMF({ objects, meta }: { objects: Iterable<Obj>; meta: Meta }): string {
  const solids = new Map<number, Solid[]>(), ents: Entity[] = [];
  for (const o of objects) {
    if (o.kind === 'entity') ents.push(o);
    else (solids.get(o.parent) ?? solids.set(o.parent, []).get(o.parent)!).push(o);
  }
  const out: string[] = [];
  const put = (k: KV[], d = 0) => writeKV(k, d, out);
  const solidKV = (s: Solid): KV => {
    const body: KV = { key: 'solid', kids: [{ key: 'id', value: String(s.id) }, ...s.sides.map((x, i) => writeSide(x, s.plus?.sides === s.sides ? s.plus.lists[i] : undefined)), writeEditor(s.ed, s.hidden), ...s.extra] };
    return s.ed.shown ? body : { key: 'hidden', kids: [body] };
  };
  put(meta.head);
  put([{ key: 'visgroups', kids: writeVis(meta.visgroups) }]);
  out.push('world', '{');
  put([{ key: 'id', value: String(meta.worldId) }, ...meta.world.map(([key, value]) => ({ key, value }))], 1);
  if (meta.worldOutputs.length) put([writeOutputs(meta.worldOutputs)], 1);
  for (const s of (solids.get(WORLD) ?? []).sort((a, b) => a.uid - b.uid)) put([solidKV(s)], 1);
  for (const g of meta.groups) put([{ key: 'group', kids: [{ key: 'id', value: String(g.id) }, writeEditor(g.ed)] }], 1);
  put(meta.worldExtra, 1);
  out.push('}');
  for (const e of ents.sort((a, b) => a.uid - b.uid)) {
    const kv: KV = { key: 'entity', kids: [
      { key: 'id', value: String(e.id) }, ...e.keys.map(([key, value]) => ({ key, value })),
      ...(e.outputs.length ? [writeOutputs(e.outputs)] : []),
      ...(solids.get(e.uid) ?? []).sort((a, b) => a.uid - b.uid).map(solidKV), writeEditor(e.ed, e.hidden), ...e.extra] };
    put([!e.ed.shown ? { key: 'hidden', kids: [kv] } : kv]);
  }
  put(meta.tail);
  return out.join('\r\n') + '\r\n';
}

export const blankMeta = (sky = 'sky_day01_01'): Meta => ({
  world: [['mapversion', '1'], ['classname', 'worldspawn'], ['detailmaterial', 'detail/detailsprites'], ['detailvbsp', 'detail.vbsp'], ['maxpropscreenwidth', '-1'], ['skyname', sky]],
  worldId: 1, worldOutputs: [], worldExtra: [], groups: [], visgroups: [],
  head: [{ key: 'versioninfo', kids: [['editorversion', '400'], ['editorbuild', '8997'], ['mapversion', '1'], ['formatversion', '100'], ['prefab', '0']].map(([key, value]) => ({ key, value })) }],
  tail: [{ key: 'cameras', kids: [{ key: 'activecamera', value: '-1' }] }, { key: 'cordon', kids: [{ key: 'mins', value: '(-1024 -1024 -1024)' }, { key: 'maxs', value: '(1024 1024 1024)' }, { key: 'active', value: '0' }] }],
});
