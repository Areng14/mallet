import type { Doc } from './doc';
import { type Gate, gateOuts, GATES, gatesOf } from './gates';
import { allLinks, targetsOf } from './io';
import { classOf, type Entity, keyOf, type Output } from './model';

/** One box in the connection graph. Besides entities there are targets that are not one entity: several with one name, `!activator`, or nothing at all. */
export interface GNode { key: string; kind: 'entity' | 'instance' | 'group' | 'special' | 'missing'; uid?: number; target?: string; title: string; sub: string; ins: string[]; outs: string[]; moreIn: number[]; moreOut: number[]; /** Ports that are always there and have no connection, so there is nothing to take off. */ idle?: Set<string>; /** Set when several entities are drawn as one gate. */ gate?: Gate; /** What to call a port, by its name in small letters. */ names?: Map<string, string> }
export interface Wire { key: string; uid: number; i: number; o: Output; from: string; to: string; /** The input port it ends at. */ port: string; /** Place among wires joining the same two ports. */ n: number; of: number }
export interface Graph { nodes: GNode[]; wires: Wire[]; /** From a group to its members on the graph. */ members: [string, string][] }
export interface Resolved { from: Entity; i: number; o: Output; to: Entity[]; /** The input port, when that is not simply the input's name. */ port?: string }
export interface Spot { x: number; y: number }

/** The distance between the dots, which blocks sit on. Their own sizes are multiples of it, so ports line up too. */
export const GRID = 24;
export const onGrid = (v: number) => Math.round(v / GRID) * GRID;
export const NODE = { w: 240, head: 48, row: 24, foot: 24 };
export const nodeH = (n: GNode) => NODE.head + Math.max(n.ins.length, n.outs.length) * NODE.row + (n.kind === 'entity' || n.kind === 'instance' ? NODE.foot : 0);
export const portY = (l: string[], name: string) => NODE.head + Math.max(0, l.findIndex((x) => x.toLowerCase() === name.toLowerCase())) * NODE.row + NODE.row / 2;
export const keyFor = (u: number) => 'e' + u;
/** The kinds of logic_gate, by the number the game stores. */
export { GATES };
export const gateOf = (e: Entity) => (classOf(e).toLowerCase() === 'logic_gate' ? GATES[Number(keyOf(e, 'mode') ?? 1)] ?? 'OR' : null);
/** The value to send when wiring something to a gate or branch: off for outputs that mean something ended. */
export const onOrOff = (output: string) => (/off$|un[a-z]*(press|power|lock|touch)|false|end|close|stop|disable|releas|exit|break|lost|notall/i.test(output.replace(/^On/, '')) ? '0' : '1');
const nameOf = (e: Entity) => keyOf(e, 'targetname') ?? '';

/** Every connection. Those inside a gate are left out, and those to one of its parts go to the gate. */
export function resolveAll(d: Doc): Resolved[] {
  const { owner } = gatesOf(d), out: Resolved[] = [];
  for (const l of allLinks(d)) {
    if (owner.has(l.from.uid)) continue;
    const to = targetsOf(d, l.from, l.o), first = to.length === 1 ? owner.get(to[0].uid) : undefined;
    out.push({ ...l, to: to.some((e) => owner.has(e.uid)) ? [...new Set(to.map((e) => d.objects.get(owner.get(e.uid)?.main ?? e.uid) as Entity))] : to, port: first?.inputs.find((x) => x.uid === to[0].uid)?.port });
  }
  return out;
}
/** Entities one step away from these. */
export function neighbors(all: Resolved[], uids: Iterable<number>): Set<number> {
  const s = new Set(uids), out = new Set(s);
  for (const l of all) { if (s.has(l.from.uid) && l.to.length <= 1) l.to.forEach((e) => out.add(e.uid)); if (l.to.some((e) => s.has(e.uid))) out.add(l.from.uid); }
  return out;
}

export function buildGraph(d: Doc, all: Resolved[], shown: Set<number>, offers: (e: Entity) => { inputs: string[]; outputs: string[] } | null): Graph {
  const nodes = new Map<string, GNode>(), wires: Wire[] = [], members: [string, string][] = [], bundles = new Map<string, Wire[]>();
  const port = (l: string[], p: string) => { if (!l.some((x) => x.toLowerCase() === p.toLowerCase())) l.push(p); };
  const { main, owner } = gatesOf(d);
  for (const u of new Set([...shown].map((x) => owner.get(x)?.main ?? x))) {
    const e = d.objects.get(u);
    if (e?.kind !== 'entity') continue;
    const set = main.get(u);
    if (set) { const l = gateOuts(set); nodes.set(keyFor(u), { key: keyFor(u), kind: 'entity', uid: u, title: nameOf(e) || 'No name', sub: set.kind ? `${set.kind} gate` : 'Logic gate', ins: set.inputs.map((x) => x.port), outs: l.map(([k]) => k), moreIn: [], moreOut: [], gate: set, names: new Map(l.map(([k, n]) => [k.toLowerCase(), n])) }); continue; }
    const x = offers(e), gate = gateOf(e), inst = classOf(e).toLowerCase() === 'func_instance';
    nodes.set(keyFor(u), { key: keyFor(u), kind: inst ? 'instance' : 'entity', uid: u, title: nameOf(e) || classOf(e), sub: gate ? `${gate} gate` : inst ? (keyOf(e, 'file') ?? '').split(/[\\/]/).pop()! : nameOf(e) ? classOf(e) : 'No name', ins: gate ? (gate === 'NOT' ? ['SetStateA'] : ['SetStateA', 'SetStateB']) : [...(x?.inputs ?? [])].slice(0, 16), outs: gate ? ['OnResultTrue', 'OnResultFalse'] : [...(x?.outputs ?? [])].slice(0, 16), moreIn: [], moreOut: [] });
  }
  for (const l of all) {
    const a = nodes.get(keyFor(l.from.uid));
    if (!a) { for (const t of l.to.length <= 40 ? l.to : []) { const b = nodes.get(keyFor(t.uid)); if (b && !b.moreIn.includes(l.from.uid)) b.moreIn.push(l.from.uid); } continue; }
    const t = l.o.target;
    let b: GNode | undefined;
    if (l.to.length === 1) { b = nodes.get(keyFor(l.to[0].uid)); if (!b) { if (!a.moreOut.includes(l.to[0].uid)) a.moreOut.push(l.to[0].uid); continue; } }
    else {
      const special = /^[!@]/.test(t), key = l.to.length ? 'g:' + t.toLowerCase() : special ? `s:${l.from.uid}:${t.toLowerCase()}` : t ? 'm:' + t.toLowerCase() : 'm:' + l.from.uid;
      b = nodes.get(key);
      if (!b) nodes.set(key, b = { key, kind: l.to.length ? 'group' : special ? 'special' : 'missing', target: t, title: t || 'No target', sub: l.to.length ? `${l.to.length} entities` : special ? 'Decided in the game' : 'Not in this map', ins: [], outs: [], moreIn: [], moreOut: l.to.map((e) => e.uid).filter((u) => !shown.has(u)) });
      if (l.to.length) for (const e of l.to) if (shown.has(e.uid) && !members.some(([p, q]) => p === key && q === keyFor(e.uid))) members.push([key, keyFor(e.uid)]);
    }
    const into = l.port ?? l.o.input; port(a.outs, l.o.name); port(b.ins, into);
    const w: Wire = { key: l.from.uid + '/' + l.i, uid: l.from.uid, i: l.i, o: l.o, from: a.key, to: b.key, port: into, n: 0, of: 1 }, k = [a.key, l.o.name, b.key, into].join('\n').toLowerCase();
    wires.push(w); (bundles.get(k) ?? bundles.set(k, []).get(k)!).push(w);
  }
  const busy = new Set(wires.flatMap((w) => [`${w.from}>${w.o.name}`.toLowerCase(), `${w.to}<${w.port}`.toLowerCase()]));
  for (const n of nodes.values()) if (n.ins.length || n.outs.length) n.idle = new Set([...(n.gate ? [] : n.ins.map((p) => '<' + p)), ...n.outs.map((p) => '>' + p)].map((p) => p.toLowerCase()).filter((p) => !busy.has(n.key + p)));
  for (const l of bundles.values()) l.forEach((w, n) => { w.n = n; w.of = l.length; });
  return { nodes: [...nodes.values()], wires, members };
}

/** Places nodes left to right in the order signals travel, each unconnected cluster on its own patch. */
export function layout(g: Graph, gapX = 120, gapY = 24, size = (n: GNode) => ({ w: NODE.w, h: nodeH(n) })): Map<string, Spot> {
  const out = new Map<string, Spot>(), by = new Map(g.nodes.map((n) => [n.key, n])), next = new Map<string, Set<string>>(), prev = new Map<string, Set<string>>(), near = new Map<string, Set<string>>();
  for (const n of g.nodes) for (const m of [next, prev, near]) m.set(n.key, new Set());
  for (const [a, b] of [...g.wires.map((w) => [w.from, w.to]), ...g.members]) if (a !== b) { near.get(a)!.add(b); near.get(b)!.add(a); next.get(a)!.add(b); }
  // Loops are cut where a walk comes back to a node it is still inside.
  const state = new Map<string, number>();
  const starts = [...g.nodes].sort((a, b) => +g.wires.some((w) => w.to === a.key) - +g.wires.some((w) => w.to === b.key));
  for (const s of starts) {
    if (state.has(s.key)) continue;
    const stack: [string, string[]][] = [[s.key, [...next.get(s.key)!]]]; state.set(s.key, 1);
    while (stack.length) {
      const [k, rest] = stack[stack.length - 1], c = rest.pop();
      if (c === undefined) { state.set(k, 2); stack.pop(); } else if (state.get(c) === 1) next.get(k)!.delete(c); else if (!state.has(c)) { state.set(c, 1); stack.push([c, [...next.get(c)!]]); }
    }
  }
  for (const [a, l] of next) for (const b of l) prev.get(b)!.add(a);
  const seen = new Set<string>(), patches: { spots: Map<string, Spot>; w: number; h: number }[] = [];
  for (const n of g.nodes) {
    if (seen.has(n.key)) continue;
    const group = [n.key]; seen.add(n.key);
    for (let i = 0; i < group.length; i++) for (const k of near.get(group[i])!) if (!seen.has(k)) { seen.add(k); group.push(k); }
    const level = new Map<string, number>(), left = new Map(group.map((k) => [k, prev.get(k)!.size])), q = group.filter((k) => !left.get(k));
    q.forEach((k) => level.set(k, 0));
    for (let i = 0; i < q.length; i++) for (const c of next.get(q[i])!) { level.set(c, Math.max(level.get(c) ?? 0, level.get(q[i])! + 1)); left.set(c, left.get(c)! - 1); if (!left.get(c)) q.push(c); }
    // Something with nothing before it sits right beside what it triggers.
    for (const k of group) if (!prev.get(k)!.size && next.get(k)!.size) level.set(k, Math.min(...[...next.get(k)!].map((c) => level.get(c)!)) - 1);
    const cols: string[][] = [];
    for (const k of group) (cols[level.get(k)!] ??= []).push(k);
    const rank = new Map<string, number>(), number = () => cols.forEach((c) => c.forEach((k, i) => rank.set(k, i))); number();
    for (let pass = 0; pass < 6; pass++) {
      const m = pass % 2 ? next : prev;
      for (const c of pass % 2 ? [...cols].reverse() : cols) { if (!c) continue; const at = new Map(c.map((k) => { const l = [...m.get(k)!]; return [k, l.length ? l.reduce((s, x) => s + rank.get(x)!, 0) / l.length : rank.get(k)!]; })); c.sort((a, b) => at.get(a)! - at.get(b)!); c.forEach((k, i) => rank.set(k, i)); }
    }
    const spots = new Map<string, Spot>(), mid = (k: string) => spots.get(k)!.y + size(by.get(k)!).h / 2; let x = 0;
    cols.forEach((c) => {
      let y = -Infinity;
      for (const k of c) { const h = size(by.get(k)!).h, p = [...prev.get(k)!].filter((q) => spots.has(q)), want = p.length ? p.reduce((s, q) => s + mid(q), 0) / p.length - h / 2 : y === -Infinity ? 0 : y; y = Math.max(y, onGrid(want)); spots.set(k, { x, y }); y += h + gapY; }
      x += onGrid(Math.max(...c.map((k) => size(by.get(k)!).w)) + gapX);
    });
    const top = Math.min(...[...spots.values()].map((s) => s.y)), low = Math.min(...[...spots.values()].map((s) => s.x));
    let w = 0, h = 0;
    for (const [k, s] of spots) { s.y = Math.round(s.y - top); s.x -= low; const z = size(by.get(k)!); w = Math.max(w, s.x + z.w); h = Math.max(h, s.y + z.h); }
    patches.push({ spots, w, h });
  }
  // Clusters go wherever they keep the whole picture smallest, like packing boxes.
  patches.sort((a, b) => b.w * b.h - a.w * a.h);
  const put: Rect[] = [];
  let wide = 0, tall = 0;
  for (const p of patches) {
    let best = { x: 0, y: 0 }, cost = Infinity;
    for (const [x, y] of put.length ? put.flatMap((r) => [[r.x + r.w + 80, r.y], [r.x, r.y + r.h + 60], [r.x + r.w + 80, 0], [0, r.y + r.h + 60]]) : [[0, 0]]) {
      if (put.some((r) => x < r.x + r.w + 79 && r.x < x + p.w + 79 && y < r.y + r.h + 59 && r.y < y + p.h + 59)) continue;
      const c = Math.max(Math.max(wide, x + p.w), Math.max(tall, y + p.h) * 1.6) * 1e4 + x + y;
      if (c < cost) { cost = c; best = { x, y }; }
    }
    put.push({ ...best, w: p.w, h: p.h }); wide = Math.max(wide, best.x + p.w); tall = Math.max(tall, best.y + p.h);
    for (const [k, s] of p.spots) out.set(k, { x: onGrid(s.x + best.x), y: onGrid(s.y + best.y) });
  }
  return out;
}
/** Finds room for nodes that have no place yet, next to what they connect to, without moving the others. */
export function settle(g: Graph, at: Map<string, Spot>, gapX = 120) {
  const todo = g.nodes.filter((n) => !at.has(n.key));
  if (!todo.length) return;
  if (todo.length === g.nodes.length) { for (const [k, s] of layout(g, gapX)) at.set(k, s); return; }
  const by = new Map(g.nodes.map((n) => [n.key, n])), pairs = [...g.wires.map((w) => [w.from, w.to]), ...g.members];
  const taken = g.nodes.filter((n) => at.has(n.key));
  for (let round = 0; todo.length; round++) {
    let i = todo.findIndex((n) => pairs.some(([a, b]) => (a === n.key && at.has(b)) || (b === n.key && at.has(a))));
    if (i < 0) i = 0;
    const [n] = todo.splice(i, 1), before = pairs.find(([a, b]) => b === n.key && a !== b && at.has(a)), after = pairs.find(([a, b]) => a === n.key && a !== b && at.has(b));
    const s = before ? { x: at.get(before[0])!.x + NODE.w + gapX, y: at.get(before[0])!.y } : after ? { x: at.get(after[1])!.x - NODE.w - gapX, y: at.get(after[1])!.y } : { x: Math.min(...taken.map((t) => at.get(t.key)!.x)), y: Math.max(...taken.map((t) => at.get(t.key)!.y + nodeH(t))) + 40 };
    const h = nodeH(n), hits = () => taken.find((t) => { const q = at.get(t.key)!; return Math.abs(q.x - s.x) < NODE.w + 24 && s.y < q.y + nodeH(by.get(t.key)!) + 20 && s.y + h + 20 > q.y; });
    for (let k = 0, t = hits(); t && k < 500; k++, t = hits()) s.y = at.get(t.key)!.y + nodeH(t) + 21;
    s.x = onGrid(s.x); s.y = onGrid(s.y); for (let k = 0; hits() && k < 500; k++) s.y += GRID; at.set(n.key, s); taken.push(n);
  }
}

export interface Route { /** Where to write beside it, when not in the middle. */ label?: Spot; /** Where its handle goes, when not in the middle. */ grip?: Spot; d: string; box: { x: number; y: number; w: number; h: number }; at(t: number): Spot }
const boxOf = (l: Spot[]) => { const x = Math.min(...l.map((p) => p.x)), y = Math.min(...l.map((p) => p.y)); return { x, y, w: Math.max(...l.map((p) => p.x)) - x, h: Math.max(...l.map((p) => p.y)) - y }; };
/** A smooth wire from left to right. */
export function straight(a: Spot, b: Spot, bow = 0): Route {
  const r = Math.max(40, Math.abs(b.x - a.x) / 2), c = [a, { x: a.x + r, y: a.y + bow }, { x: b.x - r, y: b.y + bow }, b];
  return { d: `M${a.x} ${a.y}C${c.slice(1).map((p) => `${p.x} ${p.y}`).join(' ')}`, box: boxOf(c), at: (t) => { const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return { x: c.reduce((s, p, i) => s + p.x * k[i], 0), y: c.reduce((s, p, i) => s + p.y * k[i], 0) }; } };
}
/** Whether a wire runs behind a node that is not one of its ends. */
export const blocked = (w: Route, from: Rect, to: Rect, rects: Rect[]) => { const l = Array.from({ length: 15 }, (_, i) => w.at((i + 1) / 16)); return rects.some((r) => r !== from && r !== to && r.x < w.box.x + w.box.w && r.x + r.w > w.box.x && l.some((p) => p.x > r.x - 4 && p.x < r.x + r.w + 4 && p.y > r.y - 4 && p.y < r.y + r.h + 4)); };
/** A wire that has to go back, or past something: out of the right side, around every node in the way, and into the left side. `n` keeps several apart. */
export function around(a: Spot, b: Spot, from: Rect, to: Rect, rects: Rect[], n = 0): Route {
  const forward = b.x >= a.x + 60, off = (n % 6) * 8, out = a.x + 24 + off, back = b.x - 24 - off, near = rects.filter((r) => !(forward && (r === from || r === to)) && r.x < Math.max(out, back) + 8 && r.x + NODE.w > Math.min(out, back) - 8);
  const lane = (down: boolean) => {
    let y = forward ? (a.y + b.y) / 2 : down ? Math.max(from.y + from.h, to.y + to.h) + 20 + off : Math.min(from.y, to.y) - 20 - off;
    for (let i = 0; i <= near.length; i++) { const r = near.find((q) => y > q.y - 12 && y < q.y + q.h + 12); if (!r) break; y = down ? r.y + r.h + 20 + off : r.y - 20 - off; }
    return y;
  };
  const lanes = [lane(true), lane(false)], cost = (y: number) => Math.abs(y - a.y) + Math.abs(y - b.y);
  // One node above the other: the gap between them is the shortest way.
  const [top, low] = from.y < to.y ? [from, to] : [to, from], gap = low.y - top.y - top.h, mid = top.y + top.h + gap / 2 + (gap > 80 ? off - 20 : 0);
  if (gap >= 24 && !near.some((q) => mid > q.y - 8 && mid < q.y + q.h + 8)) lanes.push(mid);
  const y = lanes.reduce((p, q) => (cost(q) < cost(p) ? q : p));
  const l = [a, { x: out, y: a.y }, { x: out, y }, { x: back, y }, { x: back, y: b.y }, b];
  return rounded(l);
}
/** A line through these places with its corners rounded off. */
function rounded(l: Spot[]): Route {
  const a = l[0], b = l[l.length - 1], len = (p: Spot, q: Spot) => Math.hypot(q.x - p.x, q.y - p.y), to2 = (p: Spot, q: Spot, d: number) => { const m = len(p, q) || 1; return { x: p.x + (q.x - p.x) * d / m, y: p.y + (q.y - p.y) * d / m }; };
  let d = `M${a.x} ${a.y}`;
  for (let i = 1; i < l.length - 1; i++) { const r = Math.min(16, len(l[i], l[i - 1]) / 2, len(l[i], l[i + 1]) / 2), p = to2(l[i], l[i - 1], r), q = to2(l[i], l[i + 1], r); d += `L${p.x} ${p.y}Q${l[i].x} ${l[i].y} ${q.x} ${q.y}`; }
  const whole = l.slice(1).reduce((s, p, i) => s + len(l[i], p), 0);
  return { d: d + `L${b.x} ${b.y}`, box: boxOf(l), at: (t) => { let left = t * whole; for (let i = 1; i < l.length; i++) { const m = len(l[i - 1], l[i]); if (left <= m || i === l.length - 1) return to2(l[i - 1], l[i], Math.min(left, m)); left -= m; } return b; } };
}
/** Out to `x`, up or down, and on to the end, with round corners. */
function elbow(a: Spot, b: Spot, x: number, r1: number, r2: number): Route {
  const h = Math.abs(b.y - a.y), s = Math.sign(b.y - a.y), fit = Math.min(1, h / (r1 + r2)), p = Math.min(r1 * fit, x - a.x), q = Math.min(r2 * fit, b.x - x), l = [a, { x: x - p, y: a.y }, { x: x - p * 0.29, y: a.y + s * p * 0.29 }, { x, y: a.y + s * p }, { x, y: b.y - s * q }, { x: x + q * 0.29, y: b.y - s * q * 0.29 }, { x: x + q, y: b.y }, b], len = (i: number) => Math.hypot(l[i].x - l[i - 1].x, l[i].y - l[i - 1].y), whole = l.slice(1).reduce((t, _, i) => t + len(i + 1), 0), turn = s > 0 ? 1 : 0;
  return { d: `M${a.x} ${a.y}H${x - p}A${p} ${p} 0 0 ${turn} ${x} ${a.y + s * p}V${b.y - s * q}A${q} ${q} 0 0 ${1 - turn} ${x + q} ${b.y}H${b.x}`, box: boxOf(l), label: { x: (x + b.x) / 2 + 4, y: b.y }, grip: { x, y: (a.y + b.y) / 2 }, at: (t) => { let left = t * whole; for (let i = 1; i < l.length; i++) { const m = len(i); if (left <= m || i === l.length - 1) { const k = m ? Math.min(1, left / m) : 1; return { x: l[i - 1].x + (l[i].x - l[i - 1].x) * k, y: l[i - 1].y + (l[i].y - l[i - 1].y) * k }; } left -= m; } return b; } };
}
/** A wire pulled through a place: straight up or down there when that is on the way, otherwise along at that height. */
export function through(a: Spot, b: Spot, at: Spot): Route {
  if (b.x >= a.x + 48 && a.y !== b.y && at.y >= Math.min(a.y, b.y) && at.y <= Math.max(a.y, b.y)) { const x = Math.max(a.x + 16, Math.min(b.x - 16, at.x)); return { ...elbow(a, b, x, 16, 16), grip: { x, y: at.y } }; }
  const out = a.x + 24, back = b.x - 24, x = Math.max(Math.min(out, back) + 12, Math.min(Math.max(out, back) - 12, at.x));
  return { ...rounded([a, { x: out, y: a.y }, { x: out, y: at.y }, { x: back, y: at.y }, { x: back, y: b.y }, b]), label: { x: (out + back) / 2 + (x > (out + back) / 2 ? -28 : 28), y: at.y }, grip: { x: Math.abs(back - out) < 24 ? (out + back) / 2 : x, y: at.y } };
}
/** Names a wire by what it joins, so it is still the same one after other connections come and go. */
export const wireId = (d: Doc, w: Wire) => { const id = (k: string) => (k[0] === 'e' ? 'e' + (d.objects.get(Number(k.slice(1)))?.id ?? '') : k.replace(/^([sm]:)\d+/, '$1')); return [id(w.from), w.o.name, id(w.to), w.port, w.n].join('|').toLowerCase(); };
/** Draws every wire. Wires that run side by side turn one after the other, so they stay the same distance apart the whole way. */
export function routeAll(g: Graph, at: Map<string, Spot>, bends?: (w: Wire) => Spot | undefined): Map<string, Route> {
  const by = new Map(g.nodes.map((n) => [n.key, n])), rects = new Map(g.nodes.map((n) => [n.key, { ...at.get(n.key)!, w: NODE.w, h: nodeH(n) }])), boxes = [...rects.values()], out = new Map<string, Route>();
  interface Lane { y: number; x: number; ends: { w: Wire; p: Spot; q: Spot }[]; top: number; low: number; down: boolean; n: number }
  const lanes = new Map<string, Lane>(); let turns = 0;
  for (const w of g.wires) {
    const a = rects.get(w.from)!, b = rects.get(w.to)!, p = { x: a.x + NODE.w, y: a.y + portY(by.get(w.from)!.outs, w.o.name) }, q = { x: b.x, y: b.y + portY(by.get(w.to)!.ins, w.port) };
    const bend = bends?.(w); if (bend) { out.set(w.key, through(p, q, { x: p.x + bend.x, y: p.y + bend.y })); continue; }
    if (w.of > 1 || p.y === q.y || q.x < p.x + 48) { const s = straight(p, q, (w.n - (w.of - 1) / 2) * 34); out.set(w.key, q.x < p.x + 20 || (q.x >= p.x + 60 && blocked(s, a, b, boxes)) ? around(p, q, a, b, boxes, turns++) : s); continue; }
    const k = w.from + '\n' + w.o.name.toLowerCase(), l = lanes.get(k) ?? { y: p.y, x: p.x, ends: [], top: p.y, low: p.y, down: true, n: 0 }; lanes.set(k, l);
    l.ends.push({ w, p, q }); l.top = Math.min(l.top, q.y); l.low = Math.max(l.low, q.y);
  }
  for (const l of lanes.values()) l.down = l.ends.reduce((s, e) => s + e.q.y - e.p.y, 0) > 0;
  // Only wires leaving about the same place, at overlapping heights, have to make room for each other.
  const groups: Lane[][] = [];
  for (const l of [...lanes.values()].sort((a, b) => a.top - b.top)) { const near = groups.find((q) => q.some((o) => Math.abs(o.x - l.x) < NODE.w / 2 && l.top <= o.low + GRID)); if (near) near.push(l); else groups.push([l]); }
  for (const q of groups) {
    q.sort((a, b) => +a.down - +b.down || (a.down ? b.y - a.y : a.y - b.y));
    q.forEach((l, i) => { l.n = Math.max(0, ...q.slice(0, i).filter((o) => o.top <= l.low + GRID && l.top <= o.low + GRID).map((o) => o.n + 1)); });
    const ends = q.flatMap((l) => l.ends), left = Math.max(...ends.map((e) => e.p.x)), right = Math.min(...ends.map((e) => e.q.x)), most = Math.max(...q.map((l) => l.n)), room = right - left, gap = most ? Math.min(GRID, (room - 32) / most) : 0, wide = gap * most, start = left + Math.min((room - wide) / 2, 72);
    for (const l of q) {
      const same = q.filter((o) => o.down === l.down).map((o) => o.n), lo = Math.min(...same), hi = Math.max(...same);
      for (const { w, p, q: to } of l.ends) {
        const x = room >= 48 ? start + l.n * gap : (p.x + to.x) / 2, a = rects.get(w.from)!, b = rects.get(w.to)!, r = elbow(p, to, x, 16 + (l.n - lo) * gap, 16 + (hi - l.n) * gap);
        out.set(w.key, blocked(r, a, b, boxes) ? around(p, to, a, b, boxes, turns++) : r);
      }
    }
  }
  // Wires that end at the same port would write over each other there, so each writes on its own way down.
  const into = new Map<string, Wire[]>(); for (const w of g.wires) { const k = w.to + '\n' + w.port.toLowerCase(); (into.get(k) ?? into.set(k, []).get(k)!).push(w); }
  for (const l of into.values()) if (l.length > 1) l.forEach((w, i) => { const r = out.get(w.key)!; if (r.label && r.grip) { const up = r.grip.y < r.label.y ? -1 : 1, far = Math.abs(r.grip.y - r.label.y) - 12, n = 44 + i * 16; r.label = n < far ? { x: r.grip.x, y: r.label.y + up * n } : { x: r.label.x, y: r.label.y - i * 14 }; } });
  return out;
}
export interface Rect { x: number; y: number; w: number; h: number }

/** Space inside a frame around its blocks, and above it for its name. */
export const FRAME = { pad: 24, top: 48 };
/** Arranges the graph with the blocks of each frame kept together. Every frame is arranged by itself first and is then one big block. */
export function layoutFramed(g: Graph, frames: string[][], gapX = 120, gapY = 24): Map<string, Spot> {
  const by = new Map(g.nodes.map((n) => [n.key, n])), of = new Map<string, number>(), here = frames.map((f, i) => f.filter((k) => by.has(k) && !of.has(k) && of.set(k, i))), big = new Map<string, { w: number; h: number; at: Map<string, Spot> }>();
  if (!here.some((f) => f.length)) return layout(g, gapX, gapY);
  const up = (k: string) => (of.has(k) ? 'f:' + of.get(k) : k), within = (l: string[]) => new Set(l), extra: GNode[] = [];
  here.forEach((f, i) => {
    if (!f.length) return; const set = within(f), at = layout({ nodes: f.map((k) => by.get(k)!), wires: g.wires.filter((w) => set.has(w.from) && set.has(w.to)), members: g.members.filter(([a, b]) => set.has(a) && set.has(b)) }, gapX, gapY), x = Math.min(...[...at.values()].map((s) => s.x)), y = Math.min(...[...at.values()].map((s) => s.y));
    let w = 0, h = 0; for (const [k, s] of at) { s.x += FRAME.pad - x; s.y += FRAME.pad + FRAME.top - y; w = Math.max(w, s.x + NODE.w + FRAME.pad); h = Math.max(h, s.y + nodeH(by.get(k)!) + FRAME.pad); }
    big.set('f:' + i, { w, h, at }); extra.push({ key: 'f:' + i, kind: 'group', title: '', sub: '', ins: [], outs: [], moreIn: [], moreOut: [] });
  });
  const outer = layout({ nodes: [...g.nodes.filter((n) => !of.has(n.key)), ...extra], wires: g.wires.filter((w) => up(w.from) !== up(w.to)).map((w) => ({ ...w, from: up(w.from), to: up(w.to) })), members: g.members.map(([a, b]): [string, string] => [up(a), up(b)]).filter(([a, b]) => a !== b) }, gapX, gapY, (n) => big.get(n.key) ?? { w: NODE.w, h: nodeH(n) });
  const out = new Map<string, Spot>(); for (const [k, s] of outer) { const b = big.get(k); if (b) for (const [q, p] of b.at) out.set(q, { x: s.x + p.x, y: s.y + p.y }); else out.set(k, s); }
  return out;
}
/** Which blocks hang together. */
export function clusters(g: Graph): string[][] {
  const near = new Map<string, string[]>(g.nodes.map((n) => [n.key, []])), seen = new Set<string>(), out: string[][] = [];
  for (const [a, b] of [...g.wires.map((w) => [w.from, w.to]), ...g.members]) { near.get(a)?.push(b); near.get(b)?.push(a); }
  for (const n of g.nodes) { if (seen.has(n.key)) continue; const l = [n.key]; seen.add(n.key); for (let i = 0; i < l.length; i++) for (const k of near.get(l[i])!) if (!seen.has(k)) { seen.add(k); l.push(k); } out.push(l); }
  return out;
}
/** A name for things that belong together: the longest start most of their names share. */
export function commonName(names: string[]): string {
  const parts = names.filter(Boolean).map((n) => n.replace(/^[@!]+/, '').split(/[_\-. ]+/).filter(Boolean)), need = Math.max(2, Math.ceil(parts.length * 0.6)); let best: string[] = [];
  for (let n = 1; n < 6; n++) { const seen = new Map<string, number>(); for (const p of parts) if (p.length >= n) { const k = p.slice(0, n).join('_').toLowerCase(); seen.set(k, (seen.get(k) ?? 0) + 1); } const top = [...seen].sort((a, b) => b[1] - a[1])[0]; if (!top || top[1] < need) break; best = top[0].split('_'); }
  while (best.length && /^\d+$/.test(best[best.length - 1])) best.pop();
  const s = best.join(' '); return s && s[0].toUpperCase() + s.slice(1);
}
