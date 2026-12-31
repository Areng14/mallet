import * as THREE from 'three';
import { boundsOf, Doc } from '../core/doc';
import type { Mat } from '../core/math';
import { boxCenter, boxSize, len } from '../core/math';
import type { Box } from '../core/math';
import type { Library } from './library';
import { GHOST, SHADE } from './library';
import { LAYER_3D, m4, MapScene } from './scene';

/** Another map's things, shown in this one without being part of it. */
export class Ghost {
  readonly scene: MapScene;
  constructor(readonly doc: Doc, lib: Library, path: string | null, visible: (uid: number) => boolean = () => true) { this.scene = new MapScene(doc, lib); this.scene.mapPath = path; this.scene.visible = visible; }
  set at(m: Mat) { this.scene.root.matrix.copy(m4(m)); }
  /** Dim ones read as background. */
  draw(gl: THREE.WebGLRenderer, cam: THREE.Camera, dim: boolean, flat: boolean) {
    this.scene.update(); this.scene.root.matrixWorldNeedsUpdate = true; this.scene.faint(dim);
    GHOST.value = flat ? 1 : dim ? 2 : 0; gl.render(this.scene.root, cam); GHOST.value = 0;
  }
  drop() { this.scene.root.traverse((x) => { const m = x as THREE.Mesh; if (m.geometry && !m.userData.shared && !(m instanceof THREE.InstancedMesh)) m.geometry.dispose(); }); }
}

/** A picture of some map objects from above one corner. */
export async function pictureOf(gl: THREE.WebGLRenderer, lib: Library, text: string, w = 320, h = 200): Promise<string> {
  const doc = Doc.load(text), g = new Ghost(doc, lib, null), all = [...doc.objects.keys()], box = (): Box => boundsOf(doc, all, g.scene.entBox);
  // Textures and models arrive one by one, and each can bring more.
  for (let i = 0; i < 40; i++) { box(); g.scene.onReady('model', ''); g.scene.rebuildAll(); g.scene.update(); if (!lib.waiting) break; await new Promise((r) => setTimeout(r, 50)); }
  const b = box(), c = boxCenter(b), r = Math.max(8, len(boxSize(b)) / 2), cam = new THREE.PerspectiveCamera(35, w / h, r / 20, r * 20), k = r / Math.sin(35 * Math.PI / 360) * 0.82;
  const from = (i: number) => { cam.position.set(c[0] + k * (i & 1 ? 0.6 : -0.6), c[1] + k * (i & 2 ? 0.62 : -0.62), c[2] + k * 0.5); cam.lookAt(c[0], c[1], c[2]); cam.updateMatrixWorld(); }; cam.up.set(0, 0, 1); cam.layers.set(0); cam.layers.enable(LAYER_3D);
  const t = new THREE.WebGLRenderTarget(w * 2, h * 2, { samples: 4 }), px = new Uint8Array(w * h * 16), shade = SHADE.value; SHADE.value = 0;
  const take = () => { gl.setRenderTarget(t); gl.setScissorTest(false); gl.setClearColor(0, 0); gl.clear(); g.draw(gl, cam, false, false); gl.readRenderTargetPixels(t, 0, 0, w * 2, h * 2, px); };
  // Many pieces have a blank back that belongs into a wall. The best corner is the one that shows most of what the game draws.
  const seen = [0, 1, 2, 3].map((i) => { from(i); lib.showTools(false); try { take(); } finally { lib.showTools(true); } let n = 0; for (let j = 3; j < px.length; j += 16) if (px[j]) n++; return n; }), most = Math.max(...seen), bare = most > w * h * 0.004;
  from(bare && seen[0] < most * 0.9 ? seen.indexOf(most) : 0); lib.showTools(!bare); try { take(); } finally { lib.showTools(true); } gl.setRenderTarget(null); t.dispose(); SHADE.value = shade; g.drop();
  const big = new OffscreenCanvas(w * 2, h * 2), x = big.getContext('2d')!, d = x.createImageData(w * 2, h * 2);
  for (let y = 0; y < h * 2; y++) d.data.set(px.subarray((h * 2 - 1 - y) * w * 8, (h * 2 - y) * w * 8), y * w * 8);
  x.putImageData(d, 0, 0); const out = document.createElement('canvas'); out.width = w; out.height = h; const o = out.getContext('2d')!; o.imageSmoothingQuality = 'high'; o.drawImage(big, 0, 0, w, h); return out.toDataURL('image/png');
}
