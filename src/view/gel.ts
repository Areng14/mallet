import * as THREE from 'three';
import { type Coat, coat, type Drop, dropAt, type Mark, type Spray, spray } from '../core/gel';
import { Blobs } from '../core/blobs';
import { add, dot, mul, type Vec3 } from '../core/math';
import { isTool } from '../core/model';
import type { Walls } from '../core/sweep';
import { type Library, surfaceWith } from './library';
import { LAYER_3D, LAYER_GAME } from './scene';

/** Bounce, speed, conversion and the unused reflection gel, on a screen. */
const BLUE: Vec3 = [0, 0.643, 1], ORANGE: Vec3 = [1, 0.416, 0], WHITE: Vec3 = [0.79, 0.8, 0.81], OTHER: Vec3 = [0.5, 0.42, 0.7], CLEAR: Vec3 = [0.753, 0.78, 0.827], OF = [BLUE, OTHER, ORANGE, WHITE, CLEAR], glsl = (c: Vec3) => `vec3(${c.map((x) => x.toFixed(3)).join()})`;

/** How the game's own paint shader (lightmappedpaint) does it, step by step. Its textures are the splat relief, whose alpha frays the edge, the shape of one bubble, and where bubbles sit. */
const COAT_HEAD = `uniform vec3 uGelU, uGelV; vec3 gelDeep = vec3(0.0), gelTop = vec3(0.0);
float ease(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
vec3 room(vec3 d) { vec3 c = textureCube(uEnv, d).rgb; return uHdrEnv > 0.5 ? c : pow(c, vec3(2.2)); }
`;
const COAT_BODY = `vec4 cover = texture2D(map, vUv); float paint = cover.r + cover.g + cover.b + cover.a; if (paint < 0.01) discard; vec3 eye = normalize(cameraPosition - vP); if (dot(n, eye) < 0.0) n = -n;
  vec2 lie = vec2(dot(vP, uGelU), dot(vP, uGelV)), at = lie / 204.8, spot = at * 6.5; vec3 seen = vec3(dot(eye, uGelU), dot(eye, uGelV), dot(eye, n)); float grain = texture2D(map2, at).a, x = (paint + grain) * 0.5, full = ease(0.34, 0.63, x), deep = ease(0.0, 1.0, x * 2.0 - 1.0) * x * 2.0;
  // The edge is lumpy and the middle nearly flat.
  vec3 bend = texture2D(map2, at + seen.xy * 0.01 * grain).xyz * 2.0 - 1.0; bend.xy *= (1.0 - ease(0.3, 0.6, x)) * full * 3.9 + 0.35;
  // Two layers of small bubbles, each a round picture that faces the eye.
  vec3 side = normalize(vec3(seen.z + 0.0001, 0.0, -seen.x)), rise = cross(seen, side); vec4 one = texture2D(uMixTex, (spot + seen.xy * 0.0014) * 1.76 + seen.xy * 0.0007), two = texture2D(uMixTex, spot + seen.xy * 0.0314);
  vec2 slip = vec2(dot(bend.xy, side.xy), dot(bend.xy, rise.xy)) * deep, l1 = one.xy - 0.5, l2 = two.xy - 0.5; float has1 = ease(0.4, 0.75, x) * one.z, has2 = ease(0.75, 0.8, x) * two.z;
  vec4 b1 = texture2D(map3, vec2(dot(l1, side.xy), dot(l1, rise.xy)) + 0.5 + slip * 0.2), b2 = texture2D(map3, vec2(dot(l2, side.xy), dot(l2, rise.xy)) + 0.5 + slip * 0.05); vec3 lump = texture2D(map3, l2 * 0.5 + 0.5).xyz * 2.0 - 1.0; b1 = mix(vec4(0.5, 0.5, 1.0, 0.0), b1, has1); b2 = mix(vec4(0.5, 0.5, 1.0, 0.0), b2, has2);
  vec4 both = b1 + (b2 - b1 * vec4(1.0, 1.0, 1.0, 0.4)) * b2.a; vec3 inner = both.xyz * 2.0 - 1.0; bend = normalize(lump * vec3(-2.0, -2.0, 1.0) * pow(max(has2, 0.0), 3.5) * 0.4 + bend); vec3 N0 = n; n = normalize(uGelU * bend.x + uGelV * bend.y + N0 * bend.z); inner = normalize(uGelU * inner.x + uGelV * inner.y + N0 * inner.z); n = normalize(n + eye * max(0.0, 0.03 - dot(n, eye)));
  vec3 gel = pow((cover.r * ${glsl(BLUE)} + cover.g * ${glsl(ORANGE)} + cover.b * ${glsl(WHITE)} + cover.a * ${glsl(OTHER)}) / paint, vec3(2.2)); vec3 grey = vec3(dot(gel, vec3(0.299, 0.587, 0.114)) * 0.5); gel = (gel - grey) * full + grey;
  float facing = clamp(dot(n, eye), 0.0, 1.0); gelDeep = 2.0 * room(reflect(-eye, inner)) * gel * both.a / sqrt(1.0 + both.a * both.a) * facing; gelTop = 0.67 * room(reflect(-eye, n)) * (1.5 - facing);
  vec4 t = vec4(pow(max(gel, 0.0), vec3(1.0 / 2.2)), clamp(0.85 * (ease(0.4, 0.45, x) - 1.25 * (0.3 * b2.a + 0.2 * b1.a)), 0.0, 1.0)), base = t;`;
const COAT_LIGHT = 'vec3 light = lightAt(vP, N) * open; spec = (gelDeep + gelTop) * (light + 1.0) * uEnvHow.w; light = light * 0.82 + 0.04; albedo *= vec3(0.8, 0.85, 1.0);';
const DROP_VERT = `varying vec2 vUv; varying vec3 vN; varying float vB; varying vec3 vP; varying vec4 vT; varying float vKin; uniform vec3 uGelTone;
void main() { vUv = vec2(0.5); vB = 0.0; vKin = 1.0; vT = vec4(uGelTone, 1.0); vN = normal; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
/** How strong the reflection is, matched to pictures of the game. */
const GLOSS = 0.09;
/** What a falling drop looks like: ripples from all three sides, and a reflection that grows towards its rim. From the game's paintblob shader. */
const DROP_BODY = `vec4 t = vec4(1.0), base = t; vec3 eye = normalize(cameraPosition - vP), w = max((abs(n) - 0.2) * 7.0, 0.0); w /= w.x + w.y + w.z; vec3 q = vP * 0.006;
  vec2 bx = texture2D(map2, q.yz).xy * 2.0 - 1.0, by = texture2D(map2, q.xz).xy * 2.0 - 1.0, bz = texture2D(map2, q.xy).xy * 2.0 - 1.0; n = normalize(n + 0.4 * (w.x * vec3(0.0, bx) + w.y * vec3(by.x, 0.0, by.y) + w.z * vec3(bz, 0.0)));
  float rim = 1.0 - clamp(dot(n, eye), 0.0, 1.0); gelTop = 0.67 * room(reflect(-eye, n)) * rim * 2.2;`;

interface Stream { drops: Drop[]; rate: number; round: number; blobs: Blobs; mesh: THREE.Mesh; now: Float32Array }

/** Gel sprayers: drops in the air, and what they have painted after a while. */
export class Gel {
  readonly group = new THREE.Group(); moving = false; private key = ''; private streams: Stream[] = []; private waters: THREE.ShaderMaterial[] = []; private paints: THREE.ShaderMaterial[] = [];
  constructor(private lib: Library) { this.group.matrixAutoUpdate = false; }
  forget() { this.key = ''; this.asked = false; }
  /** The game's own pictures for paint. */
  private art = { splat: { value: null as THREE.Texture | null }, bubble: { value: null as THREE.Texture | null }, layout: { value: null as THREE.Texture | null }, ripple: { value: null as THREE.Texture | null }, room: { value: null as THREE.CubeTexture | null }, hdr: { value: 1 } }; private asked = false;
  update(list: Spray[], stamp: string, walls: () => Walls) {
    const key = list.length ? stamp + JSON.stringify(list) : ''; if (key === this.key) return; this.key = key; this.clear(); if (!list.length) return; const w = walls(); if (!this.asked) { this.asked = true; const ready = () => this.lib.onReady('material', 'gel'); for (const [k, n] of [['splat', 'paint/splatnormal_default'], ['bubble', 'paint/bubble'], ['layout', 'paint/bubblelayout'], ['ripple', 'paintblobs/blob_surface_normal']] as const) void this.lib.textureOf(n).then((t) => { if (t) { this.art[k].value = t; ready(); } }); void this.lib.cubeOf('paint/paint_envmap_hdr').then((t) => { if (t) { this.art.room.value = t; this.art.hdr.value = t.type === THREE.HalfFloatType ? 1 : 0; ready(); } }); }
    const all: Mark[][] = []; for (const s of list) { const r = spray(s, w); if (!s.silent) this.air(s, r.drops); all.push(r.marks); }
    for (const c of coat(shuffle(all), w, (m) => this.takes(m))) this.paint(c);
  }
  /** Glass, water, tool textures and materials that say so take no paint. */
  private takes(name: string) { if (isTool(name)) return false; const v = this.lib.material(name).vmt; return !v || !(v.noPaint || v.translucent || v.water || v.tool); }
  private clear() { for (const c of [...this.group.children]) { const m = c as THREE.Mesh; m.geometry.dispose(); this.group.remove(c); } for (const m of this.paints) { m.uniforms.map.value.dispose(); m.dispose(); } for (const m of this.waters) m.dispose(); this.paints = []; this.waters = []; this.streams = []; this.turn = 0; this.at = -1; this.moving = false; }
  private show(m: THREE.Mesh) { m.layers.set(LAYER_3D); m.layers.enable(LAYER_GAME); m.frustumCulled = false; m.matrixAutoUpdate = false; m.userData.noCast = true; this.group.add(m); }
  private air(s: Spray, all: Drop[]) {
    const rate = Math.max(0.5, s.rate), life = Math.max(...all.map((d) => d.life)), n = Math.max(1, Math.min(all.length, s.most, Math.ceil(rate * (life + 0.05)))), blobs = new Blobs(), m = surfaceWith(DROP_VERT, (f) => f.replace('void main() {', () => COAT_HEAD + 'void main() {').replace('vec4 t = tex(map, a), base = t;', () => DROP_BODY).replace('vec3 light = lightAt(vP, N) * open;', () => COAT_LIGHT)), u = m.uniforms, geo = new THREE.BufferGeometry();
    u.uInv.value.set(1, 1); u.uPhong.value.set(3, 220, 1, 1); u.uRanges.value.set(1, 1, 1); u.map2 = this.art.ripple; u.uEnv = this.art.room; u.uHdrEnv = this.art.hdr; u.uEnvHow.value.set(0, 1, 0, GLOSS); u.uGelTone = { value: new THREE.Vector3(...(OF[s.kind] ?? BLUE)) }; this.waters.push(m); const mesh = new THREE.Mesh(geo, m); this.show(mesh); this.streams.push({ drops: all.slice(0, n), rate, round: Math.max(n / rate, 0.05), blobs, mesh, now: new Float32Array(n * 4) }); this.moving = true;
  }
  private at = -1; private turn = 0;
  /** Moves the drops and wraps them in one skin again. */
  flow(time: number) {
    if (time === this.at) return; this.at = time;
    // With many sprayers running, four take their turn in each frame, so a big map stays quick.
    const l = this.streams, k = Math.min(4, l.length), from = this.turn; this.turn = l.length ? (from + k) % l.length : 0;
    for (const s of l.filter((x, i) => !x.mesh.geometry.index || (i - from + l.length) % l.length < k)) {
      s.drops.forEach((d, i) => { const t = (((time - i / s.rate) % s.round) + s.round) % s.round, on = t < d.life, p = on ? dropAt(d.p, d.v, t) : d.p; s.now.set(p, i * 4); s.now[i * 4 + 3] = on ? d.size * Math.min(1, 0.35 + t * 8) : 0; }); s.blobs.build(s.now, s.drops.length);
      const b = s.blobs, g = s.mesh.geometry, put = (k: 'position' | 'normal') => { const a = g.getAttribute(k) as THREE.BufferAttribute | undefined; if (a?.array !== b[k]) { const n = new THREE.BufferAttribute(b[k], 3); n.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, n); } else { a.clearUpdateRanges(); a.addUpdateRange(0, b.points * 3); a.needsUpdate = true; } };
      if (g.index && g.index.array !== b.index) { g.dispose(); g.setIndex(null); } put('position'); put('normal'); if (!g.index) { const x = new THREE.BufferAttribute(b.index, 1); x.setUsage(THREE.DynamicDrawUsage); g.setIndex(x); } else { g.index.clearUpdateRanges(); g.index.addUpdateRange(0, b.count); g.index.needsUpdate = true; } g.setDrawRange(0, b.count);
    }
  }
  private paint(c: Coat) {
    const px = new Uint8Array(c.cover.length); let any = false; for (let i = 0; i < px.length; i++) { px[i] = Math.round(c.cover[i] * 255); any ||= px[i] > 40; } if (!any) return;
    const tex = new THREE.DataTexture(px, c.w, c.h); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    const m = surfaceWith(null, (f) => f.replace('void main() {', () => COAT_HEAD + 'void main() {').replace('vec4 t = tex(map, a), base = t;', () => COAT_BODY).replace('vec3 light = lightAt(vP, N) * open;', () => COAT_LIGHT)), u = m.uniforms; u.uInv.value.set(1, 1); u.map.value = tex; u.map3 = this.art.bubble; u.uMixTex = this.art.layout; u.uEnv = this.art.room; u.uHdrEnv = this.art.hdr; u.uEnvHow.value.set(0, 1, 0, GLOSS); u.uOpaque.value = 0; m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -24;
    u.map2 = this.art.splat; u.uGelU = { value: new THREE.Vector3(...c.u) }; u.uGelV = { value: new THREE.Vector3(...c.v) }; this.paints.push(m);
    const pts = c.tris ?? c.poly.slice(2).flatMap((_, i) => [c.poly[0], c.poly[i + 1], c.poly[i + 2]]), pos: number[] = [], nor: number[] = [], uv: number[] = []; for (const p of pts) { const q = add(p, mul(c.n, 0.08)), d = [p[0] - c.o[0], p[1] - c.o[1], p[2] - c.o[2]] as Vec3; pos.push(...q); nor.push(...c.n); uv.push(dot(d, c.u) / c.step / c.w, dot(d, c.v) / c.step / c.h); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); if (c.tris) g.computeVertexNormals();
    const x = new THREE.Mesh(g, m); x.renderOrder = 3; this.show(x);
  }
}
/** Sprayers that run at the same time paint over each other in turn. */
const shuffle = (l: Mark[][]) => { const out: Mark[] = []; for (let i = 0; i < Math.max(0, ...l.map((x) => x.length)); i++) for (const x of l) if (x[i]) out.push(x[i]); return out; };
