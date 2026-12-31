import type { Fgd } from './fgd';
import type { AskInstance } from './flood';
import { anglesToMat, applyPoint, compose, type Mat, matToAngles, parseVec, sub, translation, vecStr, type Vec3 } from './math';
import { classOf, type Entity, keyOf, type Obj, type Output, type Side, type Solid, WORLD } from './model';
import { transformSolid } from './solid';
import type { MapData } from './vmf';

// Puts the instances of a map in place, as vbsp does: one after the other, with those inside others looked up from the main map as well.

export interface Flat { data: MapData; /** Instance files that could not be read. */ missing: string[] }
/** Key types that name another entity, by how the entity lists write them. */
/** Brush entities whose brushes become part of the world. */
const PART = /^(func_detail|func_areaportal|func_areaportalwindow|func_viscluster)$/i;
const NAMES = /^(target_source|target_destination|target_name_or_class|filterclass|pointentityclass)$/, TURN = /^angle$/, WAY = /^basis(u|v|normal)$/, POINT = /^(origin|vecline|axis)$/, SIDES = /^(sidelist)$/;
/** An instance as others call it. */
interface Call { fix(n: string): string; /** What goes in and out through the instance's proxy, in its order. */ relays: string[]; proxy: string }
/** The most instances to place. One that holds itself would never end. */
const MOST = 20000;
const num = (x: number) => Number(x.toFixed(6)) + 0, near = (x: number) => Math.abs(x - Math.round(x)) < 1e-4 ? Math.round(x) + 0 : num(x);

export function flatten(data: MapData, ask: NonNullable<AskInstance>, fgd: Fgd | null): Flat {
  const missing = new Set<string>(), solids: Solid[] = [], ents: Entity[] = [], blockOf = new Map<Solid | Entity, number>(), types = new Map<string, Map<string, string>>();
  if (!data.objects.some((o) => o.kind === 'entity' && /^func_instance$/i.test(classOf(o)))) return { data, missing: [] };
  let uid = 1, id = 1, sideId = 1, /** Unnamed ones are called by their place among all of them, as in vbsp. */ count = 0;
  for (const o of data.objects) { uid = Math.max(uid, o.uid + 1); id = Math.max(id, o.id + 1); if (o.kind === 'solid') { for (const s of o.sides) sideId = Math.max(sideId, s.id + 1); solids.push(o); } else ents.push(o); blockOf.set(o, 0); }
  const typesOf = (cls: string) => { cls = cls.toLowerCase(); let t = types.get(cls); if (!t) { t = new Map((fgd?.classes.get(cls)?.props ?? []).map((p) => [p.name.toLowerCase(), p.type.toLowerCase()])); types.set(cls, t); } return t; };
  const done = new Set<Entity>(), links: { from: string; call: Call; out: Output }[] = [], byName = new Map<string, Call>();
  for (let i = 0; i < ents.length && i < MOST; i++) {
    const e = ents[i]; if (!/^func_instance$/i.test(classOf(e))) continue;
    done.add(e); const file = keyOf(e, 'file'); if (!file) continue;
    const inner = ask(file); if (!inner) { missing.add(file); continue; } count++;
    const turn = parseVec(keyOf(e, 'angles') ?? '0 0 0'), at: Mat = compose(translation(parseVec(keyOf(e, 'origin') ?? '0 0 0')), anglesToMat(turn)), turned = turn.some((x) => x % 360 !== 0);
    const name = keyOf(e, 'targetname') || `InstanceAuto${count}`, style = Number(keyOf(e, 'fixup_style') ?? 0) || 0;
    const fix = (n: string) => !n || /^[@!]/.test(n) || style === 2 ? n : style === 1 ? `${n}-${name}` : `${name}-${n}`;
    const call: Call = { fix, relays: [], proxy: '' }; byName.set(name.toLowerCase(), call);
    // What the instance itself says to use when nothing is filled in.
    const parms = inner.objects.filter((o): o is Entity => o.kind === 'entity' && /^func_instance_parms$/i.test(classOf(o))).flatMap((o) => o.keys).filter(([k]) => /^parm\d+$/i.test(k)).map(([, v]) => /^(\S+)\s+\S+\s+(.+)$/.exec(v.trim())).filter((m): m is RegExpExecArray => !!m);
    // Longer names first, so that $a does not eat the start of $ab.
    const given = e.keys.filter(([k]) => /^replace\d+$/i.test(k)).map(([, v]) => /^(\S+)\s+(.+)$/.exec(v.trim())).filter((m): m is RegExpExecArray => !!m).map((m) => [m[1], m[2]] as const);
    // Of two for one name the last counts. ??? is what Hammer writes for one nobody filled in.
    const vars = given.filter(([k, v], i) => !given.some(([n], j) => j > i && n.toLowerCase() === k.toLowerCase()) && !(v === '???' && parms.some((p) => p[1].toLowerCase() === k.toLowerCase())));
    for (const p of parms) if (!vars.some(([k]) => k.toLowerCase() === p[1].toLowerCase())) vars.push([p[1], p[2]]);
    vars.sort((a, b) => b[0].length - a[0].length);
    const swap = (s: string) => { for (const [k, v] of vars) if (s.toLowerCase().includes(k.toLowerCase())) s = s.replace(new RegExp(k.replace(/[$.*+?^{}()|[\]\\]/g, '\\$&'), 'gi'), () => v); return s; };
    const block = i + 1, holder = new Map(inner.objects.filter((o): o is Entity => o.kind === 'entity').map((o) => [o.uid, o]));
    const uids = new Map<number, number>([[WORLD, WORLD]]), sideIds = new Map<number, number>();
    for (const o of inner.objects) { if (o.kind === 'entity') uids.set(o.uid, uid++); else for (const s of o.sides) sideIds.set(s.id, sideId++); }
    for (const o of inner.objects) if (o.kind === 'solid') {
      // The game turns an entity by its angles, so its brushes are only moved.
      const h = holder.get(o.parent), mid = h && !PART.test(classOf(h)) ? parseVec(keyOf(h, 'origin') ?? '0 0 0') : undefined;
      const s = transformSolid(o, mid && turned ? translation(sub(applyPoint(at, mid), mid)) : at, { lock: true, scaleLock: true }), made: Solid = { ...s, uid: uid++, id: id++, parent: uids.get(o.parent) ?? WORLD, sides: s.sides.map((x): Side => ({ ...x, id: sideIds.get(x.id)!, material: vars.length ? swap(x.material) : x.material })) }; solids.push(made); blockOf.set(made, block); }
    for (const o of inner.objects) {
      if (o.kind !== 'entity' || /^func_instance_parms$/i.test(classOf(o))) continue;
      const cls = swap(classOf(o)), t = typesOf(cls), keys = o.keys.map(([k, v0]): [string, string] => {
        const v = swap(v0), low = k.toLowerCase(), type = low === 'origin' ? 'origin' : low === 'angles' ? 'angle' : low === 'targetname' ? 'target_source' : t.get(low) ?? '';
        if (NAMES.test(type)) return [k, type === 'target_name_or_class' && fgd?.classes.has(v.toLowerCase()) ? v : fix(v)];
        if (type === 'angle_negative_pitch') return [k, turned && /\d/.test(v) ? String(-parseVec(turnedBy(turn, `${-parseFloat(v)} 0 0`))[0] + 0) : v];
        if (TURN.test(type)) return [k, turned ? turnedBy(turn, v) : v];
        if (WAY.test(low)) return [k, vecStr(sub(applyPoint(at, parseVec(v)), [at[3], at[7], at[11]]).map(near) as Vec3)];
        if (POINT.test(type) || low === 'basisorigin') return [k, v.split(',').map((p) => /\d/.test(p) ? vecStr(applyPoint(at, parseVec(p)).map(near) as Vec3) : p).join(', ')];
        if (SIDES.test(type) || low === 'sides') return [k, v.split(/\s+/).filter(Boolean).map((x) => String(sideIds.get(Number(x)) ?? x)).join(' ')];
        return [k, v];
      });
      if (turned && !o.keys.some(([k]) => k.toLowerCase() === 'angles')) keys.unshift(['angles', turnedBy(turn, '0 0 0')]);
      if (!o.keys.some(([k]) => k.toLowerCase() === 'origin')) keys.unshift(['origin', vecStr([at[3], at[7], at[11]])]);
      const proxy = /^func_instance_io_proxy$/i.test(cls), relay = (n: string, x: Output) => { if (!proxy || !/^OnProxyRelay$/i.test(n) || !keyOf(e, 'targetname')) return n; call.proxy = keys.find(([k]) => k.toLowerCase() === 'targetname')?.[1] ?? ''; return n + call.relays.push(`${fix(swap(x.target))};${swap(x.input)}`.toLowerCase()); };
      const made: Entity = { ...o, uid: uids.get(o.uid)!, id: id++, keys, outputs: o.outputs.map((x): Output => ({ ...x, name: relay(x.name, x), target: fix(swap(x.target)), input: swap(x.input), param: swap(x.param), delay: swap(x.delay), times: swap(x.times) })) }; ents.push(made); blockOf.set(made, block);
    }
    for (const x of e.outputs) { const m = /^instance:([^;]+);(.+)$/i.exec(x.name); if (m) links.push({ from: fix(m[1]).toLowerCase(), call, out: { ...x, name: m[2] } }); }
  }
  // Outputs that reach into an instance, or come out of one, now name what is inside.
  const into = (x: Output): Output => {
    const m = /^instance:([^;]+);(.+)$/i.exec(x.input), c = m && byName.get(x.target.toLowerCase()); if (!m || !c) return x;
    const n = c.relays.indexOf(`${c.fix(m[1])};${m[2]}`.toLowerCase());
    return n < 0 || !c.proxy ? { ...x, target: c.fix(m[1]), input: m[2] } : { ...x, target: c.proxy, input: `OnProxyRelay${n + 1}` };
  };
  const out = new Map<string, Output[]>(), add = (to: string, x: Output) => { const l = out.get(to); if (l) l.push(x); else out.set(to, [x]); }, routed = new Map<string, Call>();
  // What an instance sends out goes through its proxy when the entity inside is wired to it, and straight there otherwise.
  const wired = (l: typeof links[number], x: Output) => x.name.toLowerCase() === l.out.name.toLowerCase() && x.target.toLowerCase() === l.call.proxy.toLowerCase() && /^ProxyRelay$/i.test(x.input);
  for (const l of links) {
    const from = ents.filter((e) => (keyOf(e, 'targetname') ?? '').toLowerCase() === l.from); if (!l.call.proxy) l.call.proxy = l.call.fix('proxy');
    if (!from.some((e) => e.outputs.some((x) => wired(l, x)))) { add(l.from, l.out); continue; }
    const k = `${l.from};${l.out.name}`.toLowerCase(); if (!l.call.relays.includes(k)) l.call.relays.push(k); routed.set(k, l.call); add(l.call.proxy.toLowerCase(), { ...l.out, name: `OnProxyRelay${l.call.relays.indexOf(k) + 1}` });
  }
  const viaProxy = (from: string, x: Output): Output => { const k = `${from};${x.name}`.toLowerCase(), c = routed.get(k); return c && x.target.toLowerCase() === c.proxy.toLowerCase() && /^ProxyRelay$/i.test(x.input) ? { ...x, input: `OnProxyRelay${c.relays.indexOf(k) + 1}` } : x; };
  const objects: Obj[] = [], world = new Map<number, Solid[]>(), kids = new Map<number, Solid[]>(); let shown = -1;
  for (const s of solids) if (s.parent === WORLD) { const b = blockOf.get(s)!, l = world.get(b); if (l) l.push(s); else world.set(b, [s]); }
  // Each instance in one go: its own brushes first, then its entities.
  const upTo = (b: number) => { for (; shown < b; ) objects.push(...world.get(++shown) ?? []); };
  for (const s of solids) if (s.parent !== WORLD) { const l = kids.get(s.parent); if (l) l.push(s); else kids.set(s.parent, [s]); }
  for (const e of ents) { upTo(blockOf.get(e)!); if (done.has(e)) continue; const extra = out.get((keyOf(e, 'targetname') ?? '').toLowerCase()); objects.push({ ...e, outputs: [...e.outputs.map((x) => viaProxy(keyOf(e, 'targetname') ?? '', x)), ...(extra ?? [])].map(into) }, ...(kids.get(e.uid) ?? [])); }
  upTo(ents.length);
  return { data: { ...data, objects }, missing: [...missing] };
}
const turnedBy = (turn: Vec3, v: string) => vecStr(matToAngles(compose(anglesToMat(turn), anglesToMat(parseVec(v)))).map((x) => { x = near(x); return x > 180 ? x - 360 : x < -180 ? x + 360 : x; }) as Vec3);
