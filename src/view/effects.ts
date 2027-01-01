import * as THREE from 'three';
import type { Doc } from '../core/doc';
import { anglesOf, originOf } from '../core/doc';
import { type Start, startOf } from '../core/start';
import { fogOf, type Fog, type Grade, gradeAt, gradeOf, type Look, looksOf, moveLook, type SkyCam, skyOf } from '../core/looks';
import { add, anglesToMat, applyPoint, type Box, boxCorners, compose, cross, dot, emptyBox, growBox, type Mat, mul, norm, sub, translation, type Vec3 } from '../core/math';
import { classOf, type Entity, keyOf, type Solid } from '../core/model';
import { hang } from '../core/rope';
import { absent } from '../core/wear';
import { WATER } from './water';
import { geoOf } from '../core/solid';
import type { MapData } from '../core/vmf';
import { FOG, type Library, SKYBOX } from './library';
import { Gel } from './gel';
import { FUNNEL_ART, type Funnel, glowGeo, glowMat, tubeGeo, tubeMat } from './funnel';
import { type Burn, burnGeo, burnMat, scorchGeo } from './burn';
import { filmed, GLOW, HDR } from './film';
import { legsOf } from './laser';
import { LAYER_2D, LAYER_3D, LAYER_EDIT, LAYER_GAME, type MapScene } from './scene';
import { Viewport } from './viewport';

const SKY = /^tools\/toolsskybox/i, isSky = (o: Solid) => o.sides.some((s) => SKY.test(s.material.replace(/\\/g, '/')));
const EFFECT = /^(path_track|path_corner|path_corner_crash|move_rope|keyframe_rope|env_sprite|env_glow|env_sprite_clientside|env_sprite_oriented|env_beam|point_spotlight|beam_spotlight|env_sun|env_lightglow|env_laser|env_portal_laser|prop_wall_projector|prop_tractor_beam|npc_portal_turret_floor|info_paint_sprayer|vgui_screen|linked_portal_door|point_worldtext|editor_text|point_message)$/i;
/** `gone` is not there when the map starts. */
type Shown = Look & { gone?: boolean; /** The attached entity it belongs to, when that can move. */ ride?: number; /** The entity in the map it comes from. */ of?: number };
interface Found { looks: Shown[]; fogs: Fog[]; sky: SkyCam | null; walls: Box[]; grades: Grade[]; /** What lasers may hit without burning it. */ catchers: Vec3[] }
/** The six pictures of a sky: name ending, then the screen axes of its face as the game lays them out. */
const FACES: [string, Vec3, Vec3, Vec3][] = [['rt', [1, 0, 0], [0, -1, 0], [0, 0, 1]], ['lf', [-1, 0, 0], [0, 1, 0], [0, 0, 1]], ['bk', [0, 1, 0], [1, 0, 0], [0, 0, 1]], ['ft', [0, -1, 0], [-1, 0, 0], [0, 0, 1]], ['up', [0, 0, 1], [0, -1, 0], [-1, 0, 0]], ['dn', [0, 0, -1], [0, -1, 0], [1, 0, 0]]];
const BEAM_VERT = 'attribute vec3 along; attribute vec2 side; attribute vec4 tone; varying vec2 vUv; varying vec4 vC; void main() { vUv = uv; vC = tone; vec3 at = (modelMatrix * vec4(position, 1.0)).xyz, s = cross(mat3(modelMatrix) * along, cameraPosition - at); if (side.y > 0.5) { float w = min(12.0, abs(side.x) * 2.0); vC.a *= clamp((length(s) - w) / (3.0 * w), 0.0, 1.0); } vec3 p = at + s / max(length(s), 0.0001) * side.x; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }';
const BEAM_FRAG = 'uniform sampler2D map; varying vec2 vUv; varying vec4 vC; uniform float uHdr; void main() { vec3 c = texture2D(map, vUv).rgb * vC.rgb; gl_FragColor = vec4((uHdr > 0.5 ? pow(max(c, 0.0), vec3(2.2)) : c) * vC.a, 1.0); }';

const FLARE_VERT = `attribute vec2 corner; attribute vec4 tone; attribute vec2 look; attribute vec3 way; attribute vec3 span; varying vec2 vUv; varying vec4 vC;
void main() {
  vUv = vec2(corner.x > 0.0 ? 1.0 : 0.0, corner.y > 0.0 ? 0.0 : 1.0); vC = tone; vec3 at = (modelMatrix * vec4(position, 1.0)).xyz, to = cameraPosition - at, dir = mat3(modelMatrix) * way; float d = length(to), size = 1.0; vec4 p = viewMatrix * vec4(at, 1.0);
  // The sun is always behind everything else.
  if (look.x > 10.5 && look.x < 11.5) { p = viewMatrix * vec4(cameraPosition + dir * 500.0, 1.0); p.xy += corner; gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.999999; return; }
  if (look.x > 11.5) { vC.a *= span.z > span.y && d > span.y ? 1.0 - clamp((d - span.y) / (span.z - span.y), 0.0, 1.0) : clamp((d - span.x) / (span.y - span.x), 0.0, 1.0); if (dot(dir, dir) > 0.5 && dot(dir, to) < 0.0) vC.a = 0.0; }
  else if (look.x > 2.5 && look.x != 5.0) vC.a *= min(1.0, 1440000.0 / (d * d));
  if (look.x < 0.0) { float f = max(0.0, 2.0 * dot(dir, to / max(d, 0.01))), w = max(look.y, 1.0), off = length(cross(to, dir)); vC.a *= min(1.0, f * f); size = clamp(1.0 + (4.0 * w - off) / (3.5 * w), 1.0, 2.0); }
  if (look.x == 3.0) size = max(1.0, -p.z);
  p.xy += corner * size; gl_Position = projectionMatrix * p; if (look.x != 5.0) { vec4 q = projectionMatrix * vec4(p.xy, p.z + min(16.0, max(0.0, -p.z - 6.0)), 1.0); gl_Position.z = q.z / q.w * gl_Position.w; }
}`;
const FLARE_FRAG = 'uniform sampler2D map; varying vec2 vUv; varying vec4 vC; uniform float uHdr; void main() { vec4 t = texture2D(map, vUv); vec3 c = t.rgb * vC.rgb; gl_FragColor = vec4((uHdr > 0.5 ? pow(max(c, 0.0), vec3(2.2)) : c) * vC.a, 1.0); }';
const FIELD_VERT = 'varying vec2 vUv; varying vec3 vN, vTo; void main() { vec3 at = (modelMatrix * vec4(position, 1.0)).xyz; vUv = uv; vN = mat3(modelMatrix) * normal; vTo = cameraPosition - at; gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0); }';
const FIELD_HEAD = 'uniform sampler2D a, b, c; uniform float uHdr, uTime; varying vec2 vUv; varying vec3 vN, vTo; vec3 lin(vec3 x) { return pow(max(x, 0.0), vec3(2.2)); }\n';
/** Slides and sways as the game's projected_wall material does. */
const SHEET_FRAG = FIELD_HEAD + 'void main() { float s = sin((uTime + 3.0) * 1.2566); vec3 base = lin(texture2D(a, vUv + vec2(0.0, uTime * 0.15)).rgb), draw = lin(texture2D(b, vUv + vec2(0.47 + 0.47 * s, -3.0 * uTime)).rgb), grain = lin(texture2D(c, vUv + vec2(0.0, uTime * 0.18)).rgb); vec3 x = base * (0.6 + 2.0 * draw) + grain * base; float e = min(vUv.x, 1.0 - vUv.x) * 118.0; x += vec3(0.25, 0.75, 1.0) * exp(-e * e * 0.35) * (0.9 + 0.1 * sin(uTime * 62.8)); gl_FragColor = vec4(uHdr > 0.5 ? x : pow(x, vec3(0.4545)) * 0.8, 1.0); }';

/** Draws what point entities show in the game: ropes, sprites, beams, text, fog and the sky. */
export class Effects {
  private group = new THREE.Group(); private glow = new THREE.Group(); private key = ''; private found: Found = { looks: [], fogs: [], sky: null, walls: [], grades: [], catchers: [] };
  private inside = new WeakMap<MapData, Found | null>(); private lineMat = new THREE.LineBasicMaterial({ color: 0x9fb4c8 }); private pathMat = new THREE.LineBasicMaterial({ color: 0xe0a03a });
  private sprites = new Map<string, THREE.SpriteMaterial>(); private beams = new Map<string, THREE.ShaderMaterial>(); private texts = new Map<string, { m: THREE.SpriteMaterial; w: number }>();
  private skyScene = new THREE.Scene(); private skyCam = new THREE.PerspectiveCamera(75, 1, 0.1, 100); private skyName = ''; private skyReady = false; private deep = new THREE.PerspectiveCamera(75, 1, 0.5, 60000);
  constructor(private lib: Library, private scene: MapScene) { this.gel = new Gel(lib); this.group.add(this.glow); this.group.matrixAutoUpdate = false; this.deep.up.set(0, 0, 1); this.deep.layers.set(LAYER_3D); this.skyCam.up.set(0, 0, 1); }

  forget() { this.key = ''; this.gel.forget(); this.skyName = ''; this.skyReady = false; this.inside = new WeakMap(); this.sprites.clear(); this.beams.clear(); this.flares.clear(); this.fields.clear(); this.boards.clear(); this.scorch = null; for (const t of this.grades.values()) t?.dispose(); this.grades.clear(); }
  /** Sprayers in the map: which entity to select to see one that is off. */
  private sprays: { s: Extract<Shown, { k: 'gel' }>; of: number }[] = []; readonly gel: Gel;
  /** The selected sprayers whose drops fall, until they are stopped or no longer selected. The others only show the paint that is there from the start. */
  readonly going = new Set<number>();
  gelNow(doc: Doc, on: boolean) { if (this.gel.group.parent !== this.scene.root) this.scene.root.add(this.gel.group); for (const u of this.going) if (!on || !doc.selection.has(u)) this.going.delete(u); this.gel.update(on ? this.sprays.filter(({ s, of }) => (s.runs && !s.gone) || this.going.has(of)).map(({ s: { k: _k, runs: _r, gone: _g, ride: _i, of: _o, ...s }, of }) => ({ ...s, silent: s.silent || !this.going.has(of) })) : [], this.scene.shape + '|' + this.scene.seen, () => this.scene.walls()); this.gel.flow(performance.now() / 1000 % 3600); }
  /** Reads the map again if it changed. */
  update(doc: Doc, on: boolean) {
    if (this.group.parent !== this.scene.root) this.scene.root.add(this.group);
    const drag = this.scene.dragging, key = `${this.scene.shape}|${on}|${drag?.join() ?? ''}|${this.scene.seen}`;
    if (key === this.key) return;
    this.key = key;
    const leaves = drag ? this.scene.moving : null, list: Entity[] = [], out: Found = { looks: [], fogs: [], sky: null, walls: [], grades: [], catchers: [] }, at = (e: Entity) => { const o = originOf(e); return drag && leaves!.has(e.uid) ? applyPoint(drag, o) : o; };
    for (const o of doc.objects.values()) {
      if (o.kind === 'solid') { if (isSky(o)) out.walls.push(geoOf(o).box); continue; }
      const c = classOf(o), fx = EFFECT.test(c); if (!fx && c !== 'func_instance' && c !== 'env_fog_controller' && c !== 'sky_camera' && c !== 'color_correction' && c !== 'prop_laser_catcher') continue;
      const e = doc.shown(o.uid) as Entity | undefined; if (!e || (c !== 'env_fog_controller' && !this.scene.visible(o.uid))) continue;
      if (fx) list.push(e); else if (c === 'env_fog_controller') { const f = fogOf(e); if (f) { if (doc.selection.has(e.uid)) out.fogs.unshift({ ...f, picked: true }); else out.fogs.push(f); } } else if (c === 'prop_laser_catcher') out.catchers.push(at(e)); else if (c === 'sky_camera') out.sky ??= skyOf(e); else if (c === 'color_correction') { const g = gradeOf(e); if (g) out.grades.push({ ...g, at: at(e) }); }
      else { const v = this.scene.visual(e).mat; const from = out.looks.length; this.take(out, this.lib.instanceOf(this.scene.mapPath, e), drag && leaves!.has(e.uid) ? compose(drag, v) : v, 0); for (let i = from; i < out.looks.length; i++) out.looks[i].of = e.uid; }
    }
    for (const e of list) if (on || /^(path_|info_paint)/i.test(classOf(e))) { const gone = !this.scene.starts(e.uid) && !doc.selection.has(e.uid); for (const l of looksOf(e, at, (n) => { const t = n ? doc.named(n)[0] : undefined; return t && ((doc.shown(t.uid) as Entity | undefined) ?? t); })) out.looks.push({ ...l, gone, of: e.uid, ride: this.scene.rides(e.uid) ? e.uid : undefined }); }
    this.sprays = []; out.looks = out.looks.filter((l) => { if (l.k === 'gel') this.sprays.push({ s: l, of: l.of ?? 0 }); return l.k !== 'gel'; });
    if (!on) out.looks = out.looks.filter((l) => l.k === 'path');
    this.start = startOf(doc.objects.values(), (e) => this.lib.instanceOf(this.scene.mapPath, e)?.objects);
    // A laser becomes one beam for each stretch between redirection cubes.
    out.looks = out.looks.flatMap((l): Shown[] => {
      if (l.k !== 'beam' || !l.burns) return [l];
      const legs = legsOf(l.a, sub(l.b, l.a), l.far ?? 8192, (o, d, far) => { const hit: { n: Vec3 | null } = { n: null }, t = this.scene.trace(o, d, true, far, hit); return { t, n: hit.n }; }, (o, d, far, not) => this.scene.laserHit(o, d, far, not));
      return legs.map((q, i) => ({ ...l, a: q.a, b: q.b, bent: i > 0, prop: q.prop, out: q.out && !out.catchers.some((c) => Math.hypot(...sub(c, q.b)) < 40) ? q.out : undefined }));
    });
    for (const l of out.looks) if (l.k === 'field') l.far = this.scene.trace(l.a, l.dir); else if (l.k === 'beam' && l.hit && !l.burns) { const d = sub(l.b, l.a), way = norm(d); l.b = add(l.a, mul(way, this.scene.trace(l.a, way, l.hit === 'glass', l.far ?? Math.hypot(...d)))); }
    this.found = out; this.build();
  }
  private take(out: Found, data: MapData | null | undefined, m: Mat, depth: number) {
    if (!data || depth > 6) return;
    let f = this.inside.get(data);
    if (f === undefined) {
      f = { looks: [], fogs: [], sky: null, walls: [], grades: [], catchers: [] };
      const ents = data.objects.filter((o): o is Entity => o.kind === 'entity' && o.ed.shown), none = absent(data.objects, startOf(data.objects, () => null).on), names = new Map(ents.map((e) => [(keyOf(e, 'targetname') ?? '').toLowerCase(), e]));
      for (const e of ents) { const c = classOf(e); if (EFFECT.test(c)) for (const l of looksOf(e, originOf, (n) => (n ? names.get(n.toLowerCase()) : undefined))) f.looks.push(none.has(e.uid) ? { ...l, gone: true } : l); else if (c === 'env_fog_controller') { const g = fogOf(e); if (g) f.fogs.push(g); } else if (c === 'prop_laser_catcher') f.catchers.push(originOf(e)); else if (c === 'sky_camera') f.sky ??= skyOf(e); else if (c === 'color_correction') { const g = gradeOf(e); if (g) f.grades.push(g); } }
      for (const o of data.objects) if (o.kind === 'solid' && isSky(o)) f.walls.push(geoOf(o).box);
      this.inside.set(data, f);
    }
    if (f) { for (const l of f.looks) out.looks.push({ ...moveLook(l, m), gone: l.gone }); out.fogs.push(...f.fogs); for (const p of f.catchers) out.catchers.push(applyPoint(m, p)); for (const g of f.grades) out.grades.push({ ...g, at: applyPoint(m, g.at) }); if (f.sky) out.sky ??= { ...f.sky, at: applyPoint(m, f.sky.at) }; for (const w of f.walls) { const b = emptyBox(); for (const q of boxCorners(w)) growBox(b, applyPoint(m, q)); out.walls.push(b); } }
    for (const o of data.objects) if (o.kind === 'entity' && classOf(o) === 'func_instance' && o.ed.shown) this.take(out, this.lib.instanceOf(this.scene.mapPath, o), compose(m, compose(translation(originOf(o)), anglesToMat(anglesOf(o)))), depth + 1);
  }

  /** Whose looks are being built, and the groups that move along with an animated model. */
  private home: number | undefined; private carried = new Map<number, THREE.Group>();
  carry() { for (const [u, g] of this.carried) { const m = this.scene.ride(u); g.matrix.copy(m ? new THREE.Matrix4().set(...m, 0, 0, 0, 1) : new THREE.Matrix4()); g.matrixWorldNeedsUpdate = true; } }
  private build() {
    for (const g of this.carried.values()) { for (const c of g.children) if (!(c instanceof THREE.Sprite)) (c as THREE.Mesh).geometry?.dispose(); g.removeFromParent(); } this.carried.clear(); this.moving = false;
    this.home = undefined; this.buildPart(true); for (const u of new Set(this.found.looks.map((l) => l.ride))) if (u !== undefined) { const g = new THREE.Group(); g.matrixAutoUpdate = false; this.carried.set(u, g); this.glow.add(g); this.home = u; this.buildPart(false); } this.home = undefined;
  }
  private buildPart(first: boolean) {
    if (first) for (const g of [this.glow, this.group]) for (const c of [...g.children]) { if (c === this.glow) continue; const m = c as THREE.Mesh; if (!(c instanceof THREE.Sprite)) m.geometry?.dispose(); g.remove(c); }
    const ropes = new Map<string, { pos: number[]; nor: number[]; uv: number[]; ix: number[] }>(), beams = new Map<string, { pos: number[]; along: number[]; side: number[]; tone: number[]; uv: number[]; ix: number[] }>(), lines: number[] = [], paths: number[] = [], burns: Burn[] = [], flares = new Map<string, { pos: number[]; corner: number[]; tone: number[]; look: number[]; way: number[]; span: number[]; ix: number[] }>();
    const now = this.home; for (const l of this.found.looks) {
      if (l.ride !== now) continue;
      if (l.k === 'path') { paths.push(...l.a, ...l.b); continue; }
      if (l.k === 'rope') {
        const p = hang(l.a, l.b, l.slack, l.parts, l.free), k = l.mat.toLowerCase(), g = ropes.get(k) ?? ropes.set(k, { pos: [], nor: [], uv: [], ix: [] }).get(k)!, mt = this.lib.material(l.mat), R = 6, r = l.width / 2, tall = Math.max(4, l.width * 3.14 * mt.height / mt.width) * l.stretch, base = g.pos.length / 3;
        let v = 0, was: Vec3 = Math.abs(norm(sub(p[1], p[0]))[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1];
        p.forEach((q, i) => {
          const d = norm(sub(p[Math.min(p.length - 1, i + 1)], p[Math.max(0, i - 1)])), s = norm(cross(d, was)), u = cross(s, d); was = u;
          if (i) { v += Math.hypot(...sub(q, p[i - 1])) / tall; lines.push(...p[i - 1], ...q); }
          for (let j = 0; j <= R; j++) { const a = j / R * Math.PI * 2, n = add(mul(s, Math.cos(a)), mul(u, Math.sin(a))); g.pos.push(...add(q, mul(n, r))); g.nor.push(...n); g.uv.push(j / R, v); }
          if (i) for (let j = 0; j < R; j++) { const x = base + (i - 1) * (R + 1) + j, y = x + R + 1; g.ix.push(x, y, x + 1, x + 1, y, y + 1, x, x + 1, y, x + 1, y + 1, y); }
        });
      } else if (l.k === 'beam') {
        const bk = l.mat + (l.two ? '|2' : '') + (l.gone ? '|!' : ''), g = beams.get(bk) ?? beams.set(bk, { pos: [], along: [], side: [], tone: [], uv: [], ix: [] }).get(bk)!, b = g.pos.length / 3, d = norm(sub(l.b, l.a)), n = l.fade ? 1 : Math.max(1, Math.hypot(...sub(l.b, l.a)) / Math.max(8, l.width * 4));
        for (const e of [0, 1]) for (const s of [0, 1]) { g.pos.push(...(e ? l.b : l.a)); g.along.push(...d); g.side.push((s - 0.5) * l.width, l.fade ? 1 : 0); g.tone.push(l.color[0], l.color[1], l.color[2], l.fade && e ? 0 : l.color[3]); g.uv.push(s, l.fade ? 0.5 : e * n); }
        g.ix.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        if (l.burns && !l.gone) { burns.push({ at: l.a, way: d, start: true }); if (l.out) burns.push({ at: l.b, way: l.out, clean: l.prop }); }
      } else if (l.k === 'sprite') { 
        const m = this.lib.material(l.mat); if (l.mode > 10 || l.mode === 3 || l.mode === 9 || l.mode === 5 || l.mode === -1) {
          const fk = l.mat + (l.gone ? '|!' : ''), g = flares.get(fk) ?? flares.set(fk, { pos: [], corner: [], tone: [], look: [], way: [], span: [], ix: [] }).get(fk)!, b = g.pos.length / 3, k = l.size * (l.mode === 3 ? 1 / 200 : 1), w = l.mode > 10 ? l.size * 2 : l.mode === -1 ? l.size : m.width * k, h = l.mode > 10 ? (l.tall ?? l.size) * 2 : l.mode === -1 ? l.size : m.height * k;
          for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.pos.push(...l.at); g.corner.push(x * w / 2, y * h / 2); g.tone.push(...l.color); g.look.push(l.mode, l.wide ?? 0); g.way.push(...(l.facing ?? [0, 0, 0])); g.span.push(...(l.span ?? [0, 0, 0])); } g.ix.push(b, b + 1, b + 2, b, b + 2, b + 3);
        } else { const s = new THREE.Sprite(this.sprite(l)), k = l.size; s.position.set(...l.at); s.scale.set(m.width * k, m.height * k, 1); s.visible = m.state === 'ok'; this.put(s, this.glow, LAYER_3D, l.gone); }
      } else if (l.k === 'field') this.field(l);
      else if (l.k === 'sign') this.sign(l);
      else if (l.k === 'text') { const t = this.text(l), s = new THREE.Sprite(t.m); s.position.set(...l.at); s.scale.set(t.w * l.size, l.text.split('\n').length * l.size * 1.2, 1); this.put(s, this.glow, LAYER_3D, l.gone); }
    }
    const geo = (o: Record<string, [number[], number]>, ix: number[]) => { const g = new THREE.BufferGeometry(); for (const [n, [a, s]] of Object.entries(o)) g.setAttribute(n, new THREE.Float32BufferAttribute(a, s)); g.setIndex(ix); return g; };
    for (const [k, r] of ropes) { const x = new THREE.Mesh(geo({ position: [r.pos, 3], normal: [r.nor, 3], uv: [r.uv, 2], blend: [new Array(r.pos.length / 3).fill(0), 1] }, r.ix), this.lib.material(k).model); x.userData.noCast = true; this.put(x, this.group); }
    for (const [k, b] of beams) { const x = new THREE.Mesh(geo({ position: [b.pos, 3], along: [b.along, 3], side: [b.side, 2], tone: [b.tone, 4], uv: [b.uv, 2] }, b.ix), this.beam(k.replace('|!', ''))); x.frustumCulled = false; x.renderOrder = 5; this.put(x, this.glow, LAYER_3D, k.endsWith('|!')); }
    for (const [k, f] of flares) { const x = new THREE.Mesh(geo({ position: [f.pos, 3], corner: [f.corner, 2], tone: [f.tone, 4], look: [f.look, 2], way: [f.way, 3], span: [f.span, 3] }, f.ix), this.flare(k.replace('|!', ''))); x.frustumCulled = false; x.renderOrder = 6; this.put(x, this.glow, LAYER_3D, k.endsWith('|!')); }
    if (burns.length) {
      this.moving = true; const x = new THREE.Mesh(burnGeo(burns), this.burn ??= burnMat(WATER.uTime)); x.frustumCulled = false; x.renderOrder = 7; this.put(x, this.glow);
      if (burns.some((b) => !b.start && !b.clean)) { const y = new THREE.Mesh(scorchGeo(burns.filter((b) => !b.clean)), this.scorchMat()); y.renderOrder = 4; this.put(y, this.glow); }
    }
    if (paths.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(paths, 3)); const x = new THREE.LineSegments(g, this.pathMat); this.put(x, this.group, LAYER_3D); x.layers.enable(LAYER_2D); x.layers.disable(LAYER_GAME); }
    if (lines.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)); const x = new THREE.LineSegments(g, this.lineMat); this.put(x, this.group, LAYER_2D); }
  }
  private put(o: THREE.Object3D, g: THREE.Group, layer = LAYER_3D, gone = false) { o.layers.set(layer); if (layer === LAYER_3D) o.layers.enable(gone ? LAYER_EDIT : LAYER_GAME); (this.home !== undefined ? this.carried.get(this.home)! : g).add(o); o.updateMatrixWorld(); }
  private boards = new Map<string, THREE.MeshBasicMaterial>();
  /** A test chamber sign, put together from the game's own pictures: the board, two digits and the row of warnings. The number is only known in the game, so it reads 00. */
  private sign(l: Extract<Look, { k: 'sign' }>) {
    const V = 'vgui/screens/', n = norm(cross(l.side, l.up)), parts: [string, number, number, number, number, number, number, number, number, number][] = [[V + 'vgui_coop_progress_board', 0, 0, 1, 1, 0, 0, 1, 1, 1]];
    for (const k of [0, 1]) parts.push([V + 'vgui_coop_progress_board_numbers', 0.2 + k * 0.36, 0.105, 0.34, 0.44, 0, 0, 1 / 6, 0.5, 1]);
    for (let i = 0; i < 10; i++) parts.push([V + 'p2_lightboard_vgui', 0.2 + (i % 5) * 0.155, 0.715 + Math.floor(i / 5) * 0.08, 0.15, 0.075, (i % 5) / 5, Math.floor(i / 5) / 5, 0.2, 0.2, 0.25]);
    parts.forEach(([mat, x, y, w, h, u, v, uw, vh, a], i) => {
      const key = mat + a; let m = this.boards.get(key);
      if (!m) { const made = m = filmed(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: !i, opacity: a, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 * Math.min(3, i + 1), visible: false }), true), src = this.lib.material(mat); this.boards.set(key, m); void src.ready.then(() => { if (src.state === 'ok') { made.map = src.normal.uniforms.map.value as THREE.Texture; made.visible = true; made.needsUpdate = true; this.lib.onReady('material', mat); } }); }
      const at = (s: number, t: number) => add(add(add(l.at, mul(l.side, s)), mul(l.up, 1 - t)), mul(n, 0.1 + Math.min(i, 3) * 0.05)), g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([...at(x, y), ...at(x + w, y), ...at(x + w, y + h), ...at(x, y + h)], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([u, v, u + uw, v, u + uw, v + vh, u, v + vh], 2)); g.setIndex([0, 2, 1, 0, 3, 2]);
      const q = new THREE.Mesh(g, m); q.renderOrder = 4 + Math.min(i, 3) * 0.1; this.put(q, this.glow, LAYER_3D, (l as Shown).gone);
    });
  }
  private grades = new Map<string, THREE.Data3DTexture | null>();
  /** The colour table that counts most from here, and how much. */
  grade(eye: Vec3): { table: THREE.Data3DTexture; weight: number } | null {
    let best: Grade | null = null, w = 0.004; for (const g of this.found.grades) { const k = gradeAt(g, Math.hypot(...sub(eye, g.at))); if (k > w && this.grades.get(g.file) !== null) { best = g; w = k; } } if (!best) return null;
    const f = best.file, t = this.grades.get(f); if (t) return { table: t, weight: w };
    if (t === undefined) { this.grades.set(f, null); void window.api.read(f).then((b) => {
      // Without the right file the game changes nothing either.
      if (!b || b.length !== 98304) return; const d = new Uint8Array(32768 * 4); for (let i = 0; i < 32768; i++) { d[i * 4] = b[i * 3]; d[i * 4 + 1] = b[i * 3 + 1]; d[i * 4 + 2] = b[i * 3 + 2]; d[i * 4 + 3] = 255; }
      const x = new THREE.Data3DTexture(d, 32, 32, 32); x.minFilter = x.magFilter = THREE.LinearFilter; x.unpackAlignment = 1; x.needsUpdate = true; this.grades.set(f, x); this.lib.onReady('material', f);
    }).catch(() => {}); }
    return null;
  }
  private sprite(l: Extract<Look, { k: 'sprite' }>) {
    const k = [l.mat, l.color, l.mode].join('|'); let s = this.sprites.get(k); if (s) return s;
    const src = this.lib.material(l.mat), bright = l.mode === 3 || l.mode === 5 || l.mode === 9, m = s = filmed(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, sizeAttenuation: l.mode !== 3 })); this.sprites.set(k, m);
    m.color.setRGB(l.color[0], l.color[1], l.color[2]); m.opacity = l.color[3]; if (bright) m.blending = THREE.AdditiveBlending;
    // Glows sit on lamps, so they are pulled a little toward the viewer instead of being cut in half.
    if (l.mode === 3 || l.mode === 9) { m.polygonOffset = true; m.polygonOffsetUnits = -3000; }
    void src.ready.then(() => { if (src.state !== 'ok') return; const t = (src.normal.uniforms.map.value as THREE.Texture).clone(); t.repeat.set(1, -1); t.offset.set(0, 1); t.needsUpdate = true; if (src.vmt?.additive) m.blending = THREE.AdditiveBlending; m.map = t; m.needsUpdate = true; });
    return s;
  }
  /** True while something slides or flickers. */
  moving = false;
  private flares = new Map<string, THREE.ShaderMaterial>(); private fields = new Map<string, THREE.ShaderMaterial>();
  /** Glows: they keep their size, dim with distance and come a little toward the viewer, so a lamp does not cut them in half. */
  private flare(name: string) {
    let b = this.flares.get(name); if (b) return b; const src = this.lib.material(name), m = b = new THREE.ShaderMaterial({ vertexShader: FLARE_VERT, fragmentShader: FLARE_FRAG, uniforms: { uHdr: HDR, map: { value: src.normal.uniforms.map.value } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...GLOW, visible: false }); this.flares.set(name, m);
    void src.ready.then(() => { m.uniforms.map.value = src.normal.uniforms.map.value; m.visible = src.state === 'ok'; }); return b;
  }
  /** A picture by its own name, for things whose material only the game's own code can draw. */
  private pic(path: string) { const u = { value: null as THREE.Texture | null }; void this.lib.textureOf(path).then((t) => { if (t) { u.value = t; this.lib.onReady('material', path); } }); return u; }
  private field(l: Extract<Look, { k: 'field' }> & { gone?: boolean }) {
    this.moving = true; if (l.tube) { const f: Funnel = { a: l.a, dir: l.dir, side: l.side, up: l.up, far: l.far, small: !!l.small, plain: !!l.plain, back: l.speed < 0 }, show = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number) => { const x = new THREE.Mesh(geo, mat); x.frustumCulled = false; x.renderOrder = order; x.userData.noCast = true; this.put(x, this.glow, LAYER_3D, l.gone); }; show(tubeGeo(f), this.fieldMat(true, l.speed), 4); show(glowGeo([f]), this.halo ??= glowMat(WATER.uTime), 7); return; }
    const pos: number[] = [], uv: number[] = [], nor: number[] = [], ix: number[] = [], end = add(l.a, mul(l.dir, l.far));
    for (let i = 0; i <= 1; i++) { const off = mul(l.side, i * 2 - 1); for (const e of [0, 1]) { pos.push(...add(e ? end : l.a, off)); nor.push(...l.up); uv.push(i, e * l.far / 128); } if (i) { const b = i * 2 - 2; ix.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); } }
    const put = (mat: THREE.ShaderMaterial, order: number) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); const x = new THREE.Mesh(g, mat); x.frustumCulled = false; x.renderOrder = order; x.userData.noCast = true; this.put(x, this.glow, LAYER_3D, l.gone); };
    put(this.fieldMat(false, l.speed), 4);
  }
  private halo: THREE.ShaderMaterial | null = null;
  private fieldMat(tube: boolean, speed: number) {
    const k = [tube, speed].join('|'); let m = this.fields.get(k); if (m) return m; if (tube) { m = tubeMat(WATER.uTime, speed, FUNNEL_ART.map((n) => this.pic(n))); this.fields.set(k, m); return m; } const p = ['projected_wall', 'projected_wall_draw', 'projected_wall_noise'];
    m = new THREE.ShaderMaterial({ vertexShader: FIELD_VERT, fragmentShader: SHEET_FRAG, uniforms: { uHdr: HDR, uTime: WATER.uTime, a: this.pic('effects/' + p[0]), b: this.pic('effects/' + p[1]), c: this.pic('effects/' + p[2]) }, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...GLOW });
    this.fields.set(k, m); return m;
  }
  private burn: THREE.ShaderMaterial | null = null; private scorch: THREE.MeshBasicMaterial | null = null;
  private scorchMat() {
    if (this.scorch) return this.scorch; const m = this.scorch = filmed(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, visible: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), true), src = this.lib.material('decals/smscorch1');
    void src.ready.then(() => { if (src.state === 'ok') { m.map = src.normal.uniforms.map.value as THREE.Texture; m.visible = true; m.needsUpdate = true; } }); return m;
  }
  private beam(id: string) {
    let b = this.beams.get(id); if (id.endsWith('|2')) this.moving = true; if (b) return b; const name = id.replace('|2', ''), two = id !== name, u2 = two ? this.pic('effects/laserplane_atmosphere') : null;
    const src = this.lib.material(name), m = b = new THREE.ShaderMaterial({ vertexShader: BEAM_VERT, fragmentShader: two ? BEAM_FRAG.replace('vec3 c = ', 'float t = 0.4796; vec2 q = mat2(cos(t), sin(t), -sin(t), cos(t)) * vUv * 0.4 + vec2(uTime * 0.02, 0.0); vec3 c = (1.45 + 0.25 * fract(sin(floor(uTime * 30.0) * 12.9898) * 43758.5453)) * texture2D(map2, q).rgb * ').replace('texture2D(map, vUv)', 'texture2D(map, vec2(vUv.x, 0.4))').replace('varying vec2 vUv;', 'uniform sampler2D map2; uniform float uTime; varying vec2 vUv;') : BEAM_FRAG, uniforms: { uHdr: HDR, uTime: WATER.uTime, ...(u2 ? { map2: u2 } : {}), map: { value: src.normal.uniforms.map.value } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...GLOW, visible: false }); this.beams.set(id, m);
    void src.ready.then(() => { m.uniforms.map.value = src.normal.uniforms.map.value; m.visible = src.state === 'ok'; });
    return b;
  }
  private text(l: Extract<Look, { k: 'text' }>) {
    const k = l.text + '|' + l.color; let t = this.texts.get(k); if (t) return t;
    const c = document.createElement('canvas'), g = c.getContext('2d')!, rows = l.text.split('\n').slice(0, 20), font = '600 48px "Segoe UI", sans-serif'; g.font = font;
    c.width = Math.min(4096, Math.ceil(Math.max(...rows.map((r) => g.measureText(r).width))) + 16); c.height = Math.ceil(rows.length * 57.6);
    g.font = font; g.fillStyle = `rgb(${l.color.slice(0, 3).map((v) => Math.round(v * 255)).join()})`; g.textBaseline = 'middle'; g.textAlign = 'center'; rows.forEach((r, i) => g.fillText(r, c.width / 2, (i + 0.5) * 57.6));
    const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.NoColorSpace; this.texts.set(k, t = { m: filmed(new THREE.SpriteMaterial({ map: x, transparent: true, alphaTest: 0.05 })), w: c.width / 48 }); return t;
  }

  /** What the map sets up for itself when it starts. */
  start: Start = { fog: null, eyes: [], rooms: [], on: new Map(), told: new Map() };
  /** A fog the user picked, then the one the map starts with, then the map's main one. */
  private get fogNow() { const f = this.found.fogs, n = this.start.fog; return f.find((x) => x.picked) ?? (n ? f.find((x) => x.name === n || n.endsWith('-' + x.name)) : undefined) ?? f.find((x) => x.main) ?? f[0] ?? null; }
  get fogs() { return this.found.fogs.length; }
  /** Sets the fog the next draw uses. */
  fog(v: Viewport | null, f: Fog | null = this.fogNow, scale = 1) {
    FOG.uFogAt.value.w = v && f ? 1 : 0; if (!v || !f) return;
    const k = f.other ? dot(v.forward, norm(f.dir)) * 0.5 + 0.5 : 1, c = f.color.map((x, i) => x * k + (f.other?.[i] ?? 0) * (1 - k));
    FOG.uFogAt.value.set(f.start / scale, f.end / scale, f.max, 1); FOG.uFogCol.value.set(...(c.map((x) => x ** 2.2) as Vec3));
  }
  /** Draws the sky behind everything. True if there was one, so sky brushes can be left out. */
  sky(gl: THREE.WebGLRenderer, v: Viewport, doc: Doc, fog: boolean, game = false): boolean {
    this.deep.layers.set(game ? LAYER_GAME : LAYER_3D);
    if (!this.found.walls.length) return false;
    const name = (doc.meta.world.find(([k]) => k.toLowerCase() === 'skyname')?.[1] ?? 'sky_black').toLowerCase(), aim = (c: THREE.PerspectiveCamera, at: Vec3) => { c.aspect = v.w / v.h; c.fov = Viewport.fov; c.position.set(...at); c.up.set(...(v.tilt ?? [0, 0, 1] as Vec3)); c.lookAt(...add(at, v.forward)); c.updateProjectionMatrix(); c.updateMatrixWorld(); };
    if (name !== this.skyName) this.loadSky(name);
    if (!this.skyReady) return false;
    this.hideSky(true);
    aim(this.skyCam, [0, 0, 0]); gl.render(this.skyScene, this.skyCam);
    const s = this.found.sky;
    if (s) {
      // The small sky room, seen from inside it, cut off at its walls.
      const lo: Vec3 = [-1e6, -1e6, -1e6], hi: Vec3 = [1e6, 1e6, 1e6];
      for (const b of this.found.walls) for (let i = 0; i < 3; i++) { const p = (i + 1) % 3, q = (i + 2) % 3; if (s.at[p] < b.min[p] || s.at[p] > b.max[p] || s.at[q] < b.min[q] || s.at[q] > b.max[q]) continue; if (b.min[i] >= s.at[i]) hi[i] = Math.min(hi[i], b.min[i]); else if (b.max[i] <= s.at[i]) lo[i] = Math.max(lo[i], b.max[i]); }
      if (lo.every((x) => x > -1e6) && hi.every((x) => x < 1e6)) {
        SKYBOX.uLo.value.set(...sub(lo, [1, 1, 1])); SKYBOX.uHi.value.set(...add(hi, [1, 1, 1])); SKYBOX.uRoom.value = 1; this.glow.visible = false; this.scene.boxes(false);
        this.fog(fog && s.fog ? v : null, s.fog, s.scale); aim(this.deep, add(s.at, mul(v.eye, 1 / s.scale))); gl.render(this.scene.root, this.deep);
        SKYBOX.uRoom.value = 0; this.glow.visible = true; this.scene.boxes(true); gl.clearDepth();
      }
    }
    return true;
  }
  hideSky(on: boolean) { for (const n of ['tools/toolsskybox', 'tools/toolsskybox2d']) if (this.lib.has(n)) { const m = this.lib.material(n); m.normal.visible = m.model.visible = !on; } }
  private loadSky(name: string) {
    this.skyName = name; this.skyReady = false; const scene = new THREE.Scene(), at = this.lib;
    void Promise.all(FACES.map(async ([end, w, s, t]) => {
      const m = at.material(`skybox/${name}${end}`); await m.ready; if (m.state !== 'ok') return false;
      const tex = (m.normal.uniforms.map.value as THREE.Texture).clone(); tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
      const tm = m.vmt?.transform ?? [1, 0, 0, 0, 1, 0], g = new THREE.BufferGeometry(), p: number[] = [], uv: number[] = [];
      // Side pictures may be half as tall, covering only the part above the horizon. Rows below repeat the last one.
      const cuts = [0, 0.5, 1]; for (const y of cuts) for (const x of [0, 1]) { p.push(...add(w, add(mul(s, x * 2 - 1), mul(t, 1 - y * 2)))); uv.push(tm[0] * x + tm[1] * y + tm[2], tm[3] * x + tm[4] * y + tm[5]); }
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]);
      const x = new THREE.Mesh(g, filmed(new THREE.MeshBasicMaterial({ map: tex, color: m.vmt?.base ? 0xffffff : new THREE.Color().setRGB(...(m.vmt?.color ?? [1, 1, 1]), THREE.LinearSRGBColorSpace), side: THREE.DoubleSide, depthTest: false, depthWrite: false }))); x.frustumCulled = false; scene.add(x); return true;
    })).then((l) => { if (this.skyName !== name) return; this.skyScene = scene; this.skyReady = l.some(Boolean); at.onReady('material', name); });
  }
}
