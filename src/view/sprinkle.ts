import { boundsOf, copyText, Doc, newEntity, pasteInto, transformObj } from '../core/doc';
import { add, type Box, boxCenter, compose, cross, dist, type Mat, matToAngles, mul, norm, translation, type Vec3, vecStr } from '../core/math';
import { freshNames } from '../core/prefab';
import { type MapData, readVMF } from '../core/vmf';
import { classOf, type Entity, keyOf, type Solid, withKey, WORLD } from '../core/model';
import { geoOf, raySolid } from '../core/solid';
import type { Editor, Pointer } from './editor';
import { ACCENT, boxLines, defaultKeys, fitting, label, line, type Tool } from './tools';
import type { Viewport } from './viewport';

export const SKIP = /^tools[\\/]tools(trigger|clip|playerclip|npcclip|grateclip|areaportal|hint|skip|occluder|blocklight|skybox)/i;
const isProp = (e: Entity) => /^prop_/i.test(classOf(e));
/** Marks the group around each sprinkled piece, so later strokes can tell it apart. */
export const MARK = 'sprinkled';
export const boxDist = (p: Vec3, b: Box) => Math.hypot(...p.map((v, i) => Math.max(b.min[i] - v, 0, v - b.max[i])));
interface Piece { name: string; text: string; data: MapData; doc: Doc; brushes: boolean }
type Spot = { p: Vec3 } | { box: Box };
const away = (p: Vec3, s: Spot) => ('p' in s ? dist(p, s.p) : boxDist(p, s.box));
/** Brushes copies of chosen objects onto whatever is under the pointer. */
export class SprinkleTool implements Tool {
  id = 'sprinkle' as const;
  private at: { p: Vec3; n: Vec3 } | null = null; private on = false; private last: Vec3 | null = null; private stroke = 0; private near: { s: Solid; box: Box }[] = []; private spots: Spot[] = []; private pieces = new Map<string, Piece>();
  constructor(private ed: Editor) {}
  get o() { return this.ed.prefs.sprinkle; }
  /** Waiting for a click on the thing to sprinkle. */
  asking = false; private under: number[] = [];
  /** How a clicked prop looked, so its copies match. */
  private looks = new Map<string, Entity>();
  leave() { this.on = this.asking = false; this.at = null; this.under = []; }
  right() { if (this.asking) this.ask(false); else this.ed.setTool('select'); }
  ask(on: boolean) { this.asking = on; this.under = []; this.at = null; this.ed.redraw(); this.ed.notify(); }
  /** Everything that gets sprinkled. */
  get items() { return [...this.o.models.map((m) => ({ name: m.split('/').pop()!.replace(/\.mdl$/, ''), drop: () => { this.looks.delete(m); this.ed.set('sprinkle', { ...this.o, models: this.o.models.filter((x) => x !== m) }); } })), ...[...this.pieces.keys()].map((name) => ({ name, drop: () => { this.pieces.delete(name); this.ed.notify(); } }))]; }
  /** The object under the pointer, with its whole group. */
  private find(p: Pointer): number[] {
    const l = p.vp.flat ? this.ed.tools.select.flatPick(p) : this.ed.pickAll(p).map((h) => h.uid), u = l.find((x) => !this.ed.isLocked(x)); return u === undefined ? [] : this.ed.doc.whole(u);
  }
  /** Adds map objects to what gets sprinkled. */
  take(uids: number[]) {
    const d = this.ed.doc, one = uids.length === 1 ? d.objects.get(uids[0]) : undefined, model = one?.kind === 'entity' && isProp(one) && one.ed.group === undefined ? (keyOf(one, 'model') ?? '').toLowerCase().replace(/\\/g, '/') : '', style = (e: Entity) => JSON.stringify(e.keys.filter(([k]) => !/^(origin|angles|targetname)$/i.test(k)));
    if (/\.mdl$/.test(model)) { const was = this.looks.get(model), e = one as Entity; if (!was || !this.o.models.includes(model) || style(was) === style(e)) { this.looks.set(model, { ...e, keys: e.keys.filter(([k]) => k.toLowerCase() !== 'targetname'), outputs: [] }); this.add([model]); return; } }
    const { groups, own, top } = this.placed(), first = d.objects.get(uids[0]), mark = first && own.has(first.uid) ? groups.get(top.get(first.ed.group!)!)?.name : undefined, text = copyText(d, uids), data = readVMF(text);
    if (mark && this.pieces.has(mark)) return;
    for (const g of data.meta.groups) g.ed.extra = g.ed.extra.filter((e) => e.key !== MARK);
    // Each copy gets a group of its own, so the one around the original isn't needed.
    const outer = data.meta.groups.filter((g) => g.ed.group === undefined);
    if (outer.length === 1) { const id = outer[0].id; data.meta.groups = data.meta.groups.filter((g) => g !== outer[0]); for (const x of [...data.meta.groups, ...data.objects]) if (x.ed.group === id) x.ed.group = undefined; }
    if ([...this.pieces.values()].some((x) => x.text === text)) return;
    const base = mark ?? (one?.kind === 'entity' ? keyOf(one, 'targetname') || classOf(one) : one ? 'Brush' : `Group of ${uids.length}`); let name = base; for (let i = 2; this.pieces.has(name); i++) name = `${base} ${i}`;
    const doc = Doc.load(text); this.pieces.set(name, { name, text, data, doc, brushes: data.objects.some((o) => o.kind === 'solid') }); this.ed.notify();
  }
  /** Sprinkled pieces in the map: what each is, and its objects. */
  private placed() {
    const d = this.ed.doc, out = new Map<number, { name: string; uids: number[] }>(), up = new Map(d.meta.groups.map((g) => [g.id, g])), top = new Map<number, number>();
    for (const g of d.meta.groups) { let hit: number | undefined; const seen = new Set<number>(); for (let x: typeof g | undefined = g; x && !seen.has(x.id); x = x.ed.group === undefined ? undefined : up.get(x.ed.group)) { seen.add(x.id); if (x.ed.extra.some((e) => e.key === MARK)) hit = x.id; } if (hit !== undefined) { top.set(g.id, hit); if (!out.has(hit)) out.set(hit, { name: up.get(hit)!.ed.extra.find((e) => e.key === MARK)!.value ?? '', uids: [] }); } }
    const own = new Set<number>(); if (top.size) for (const o of d.objects.values()) if (o.ed.group !== undefined && (o.kind === 'entity' || o.parent === WORLD)) { const t = top.get(o.ed.group); if (t !== undefined) { out.get(t)!.uids.push(o.uid); own.add(o.uid); } }
    return { groups: out, own, top };
  }
  add(models: string[]) { const l = [...new Set([...this.o.models, ...models.map((m) => m.toLowerCase().replace(/\\/g, '/'))])]; this.ed.set('sprinkle', { ...this.o, models: l }); }
  private solids() { const d = this.ed.doc, out: typeof this.near = [], { own } = this.placed(); for (const o of d.objects.values()) { if (o.kind !== 'solid' || own.has(o.uid) || own.has(o.parent) || !this.ed.isVisible(o.uid) || o.sides.every((x) => SKIP.test(x.material))) continue; if (o.parent !== WORLD && /^trigger_/i.test(classOf(d.objects.get(o.parent) as Entity))) continue; const g = geoOf(o); if (g.valid) out.push({ s: o, box: g.box }); } return out; }
  private cast(o: Vec3, d: Vec3, far: number, l = this.near): { p: Vec3; n: Vec3; up: Vec3; t: number } | null {
    let best: { p: Vec3; n: Vec3; up: Vec3; t: number } | null = null; const e = add(o, mul(d, far));
    for (const { s, box } of l) {
      if ([0, 1, 2].some((i) => Math.max(o[i], e[i]) < box.min[i] - 256 || Math.min(o[i], e[i]) > box.max[i] + 256)) continue;
      const land = s.sides.some((x) => x.disp), h = land ? this.ed.rayDisp(o, d, s) : raySolid(o, d, s); if (!h || h.t < 0 || h.t > far || (best && h.t >= best.t)) continue;
      if (!land && SKIP.test(s.sides[h.face!].material)) continue; const n = geoOf(s).planes[h.face!].n; best = { p: add(o, mul(d, h.t)), n, up: 'lean' in h && h.lean ? h.lean as Vec3 : n, t: h.t };
    }
    return best;
  }
  private aim(p: Pointer) { if (p.vp.flat) return null; const { o, d } = p.vp.ray(p.x, p.y); return this.cast(o, d, 32000, this.on ? this.near : this.solids()); }
  private dab(erase: boolean) {
    const c = this.at, { radius, gap, models, turn, lean } = this.o, ed = this.ed, doc = ed.doc; if (!c) return;
    if (erase) {
      const all = !models.length && !this.pieces.size, mine = new Set(models), { groups, own, top } = this.placed(), out = [...groups].filter(([, g]) => g.uids.length && (all || this.pieces.has(g.name)) && g.uids.every((u) => ed.isVisible(u)) && boxDist(c.p, ed.bounds(g.uids)) < radius), gone = [...doc.objects.values()].filter((e): e is Entity => e.kind === 'entity' && isProp(e) && !own.has(e.uid) && (all || mine.has((keyOf(e, 'model') ?? '').toLowerCase().replace(/\\/g, '/'))) && ed.isVisible(e.uid) && dist(this.origin(e), c.p) < radius);
      if (gone.length || out.length) doc.edit('Sprinkle', (t) => {
        for (const e of gone) t.remove(e.uid);
        const ids = new Set(out.map(([id]) => id)); for (const [, g] of out) for (const u of doc.leaves(g.uids)) t.remove(u);
        if (ids.size) t.meta = { ...t.meta, groups: t.meta.groups.filter((g) => !ids.has(top.get(g.id) ?? -1)) };
      }, 'sprinkle' + this.stroke);
      return;
    }
    const u = norm(cross(c.n, Math.abs(c.n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), w = cross(c.n, u), fresh: Entity[] = [], pool = [...models, ...this.pieces.values()], tries = Math.min(60, Math.ceil(Math.PI * radius * radius / (gap * gap) * 1.5) + 2);
    for (let i = 0; i < tries; i++) {
      const r = Math.sqrt(Math.random()) * radius, a = Math.random() * Math.PI * 2, from = add(add(c.p, mul(c.n, radius + 16)), add(mul(u, Math.cos(a) * r), mul(w, Math.sin(a) * r))), h = this.cast(from, mul(c.n, -1), radius * 2 + 32);
      if (!pool.length || !h || h.n[0] * c.n[0] + h.n[1] * c.n[1] + h.n[2] * c.n[2] < 0.3) continue;
      const pick = pool[Math.floor(Math.random() * pool.length)], piece = typeof pick === 'string' ? null : pick, model = piece ? '' : pick as string, box = piece ? boundsOf(piece.doc, piece.doc.objects.keys(), ed.scene.entBox) : null, reach = box ? Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1]) / 2 : 0;
      if (this.spots.some((q) => away(h.p, q) < gap + reach)) continue;
      // Brushes stay square to the grid, so they keep clean edges.
      const res = piece ? null : ed.lib.model(model), yaw = !turn ? 0 : piece?.brushes ? Math.floor(Math.random() * 4) * Math.PI / 2 : Math.random() * Math.PI * 2;
      // Up is the surface's own direction when leaning, and always is on walls and ceilings.
      const up: Vec3 = lean || Math.abs(h.n[2]) < 0.3 || h.n[2] < 0 ? h.up : [0, 0, 1], side = norm(cross(up, Math.abs(up[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0])), ahead = cross(side, up), f = add(mul(ahead, Math.cos(yaw)), mul(side, Math.sin(yaw))), l = cross(up, f), m: Mat = [f[0], l[0], up[0], 0, f[1], l[1], up[1], 0, f[2], l[2], up[2], 0];
      if (piece && box) {
        const c0 = boxCenter(box), at = (piece.brushes ? h.p.map(Math.round) : h.p) as Vec3, to = compose(translation(at), compose(m.map((v) => Math.round(v * 1e9) / 1e9) as Mat, translation([-c0[0], -c0[1], -box.min[2]]))), data = freshNames(piece.data, doc); let uids: number[] = [];
        doc.edit('Sprinkle', (t) => {
          const old = new Set(t.meta.groups.map((g) => g.id)); uids = pasteInto(t, data, (o) => transformObj(o, to, { lock: true, scaleLock: true })); const id = doc.nextId++;
          t.meta = { ...t.meta, groups: [...t.meta.groups.map((g) => (old.has(g.id) || g.ed.group !== undefined ? g : { ...g, ed: { ...g.ed, group: id } })), { id, ed: { visgroups: [], shown: true, color: '0 180 0', extra: [{ key: MARK, value: piece.name }] } }] };
          for (const u of uids) { const o = t.get(u)!; if (o.ed.group === undefined) t.set({ ...o, ed: { ...o.ed, group: id } }); }
        }, 'sprinkle' + this.stroke);
        this.spots.push({ box: ed.bounds(uids) }); continue;
      }
      this.spots.push({ p: h.p });
      const like = this.looks.get(model), at = add(h.p, mul(up, res ? -res.mdl.min[2] : 0)).map((v) => Math.round(v * 100) / 100) as Vec3, cls = isProp(newEntity([['classname', ed.prefs.entClass]])) ? ed.prefs.entClass : 'prop_static', fit = fitting(ed, cls, model)?.use ?? cls;
      fresh.push(withKey(withKey(withKey(like ? { ...like, ed: newEntity([]).ed } : newEntity(defaultKeys(ed, fit, at)), 'model', model), 'origin', vecStr(at)), 'angles', vecStr(matToAngles(m).map((v) => Math.round(v * 100) / 100) as Vec3)));
    }
    if (fresh.length) doc.edit('Sprinkle', (t) => { for (const e of fresh) t.add(e); }, 'sprinkle' + this.stroke);
  }
  private origin(e: Entity): Vec3 { return (keyOf(e, 'origin') ?? '0 0 0').split(/\s+/).map(Number) as Vec3; }
  down(p: Pointer) {
    if (this.asking) { const u = this.find(p); if (!u.length) { this.ed.say('There is nothing to sprinkle here.', true); return; } this.ask(false); this.take(u); return; }
    if (p.vp.flat) { this.ed.say('Sprinkle in the 3D view.', true); return; } if (!this.o.models.length && !this.pieces.size && !p.ctrl) { this.ed.say('Click Add, then the object to sprinkle.', true); return; }
    this.on = true; this.stroke = Date.now(); this.near = this.solids(); { const { groups, own } = this.placed(); this.spots = [...[...this.ed.doc.objects.values()].flatMap((e): Spot[] => (e.kind === 'entity' && isProp(e) && !own.has(e.uid) ? [{ p: this.origin(e) }] : [])), ...[...groups.values()].flatMap((g): Spot[] => (g.uids.length ? [{ box: this.ed.bounds(g.uids) }] : []))]; } this.at = this.aim(p); this.last = this.at?.p ?? null; this.dab(p.ctrl);
  }
  move(p: Pointer) { if (this.asking) { this.under = this.find(p); return; } this.at = this.aim(p); if (this.on && this.at && (!this.last || dist(this.last, this.at.p) > this.o.radius * (p.ctrl ? 0.1 : 0.35))) { this.last = this.at.p; this.dab(p.ctrl); } }
  up() { this.on = false; this.near = []; this.spots = []; }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.asking) { this.ask(false); return true; }
    if (e.key === 'Escape') { this.ed.setTool('select'); return true; }
    if (!e.ctrlKey && !e.altKey && (e.key === '[' || e.key === ']')) { this.ed.set('sprinkle', { ...this.o, radius: Math.round(Math.max(16, Math.min(2048, this.o.radius * (e.key === '[' ? 0.8 : 1.25)))) }); return true; }
    return false;
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    if (this.asking) { if (this.under.length) boxLines(c, v, this.ed.bounds(this.under), ACCENT); return; }
    if (!this.at || v.flat) return; const { p, n } = this.at, u = norm(cross(n, Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), w = cross(n, u), r = this.o.radius, f = (i: number): Vec3 => add(add(p, n), add(mul(u, Math.cos(i / 24 * Math.PI) * r), mul(w, Math.sin(i / 24 * Math.PI) * r)));
    for (let i = 0; i < 48; i++) line(c, v, f(i), f(i + 1), ACCENT, 2); line(c, v, p, add(p, mul(n, Math.min(48, r / 2))), ACCENT, 1.5);
    const h = this.ed.hover; if (h?.ctrl && h.vp === v) label(c, 'Erase', h.x + 16, h.y + 18, 'left');
  }
}
