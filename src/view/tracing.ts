import type { Editor } from './editor';
import type { Viewport, ViewKind } from './viewport';

/** A picture behind a flat view, to build from. */
export interface Trace { file: string; view: Exclude<ViewKind, '3d'>; /** Where its middle is, to the right and up in that view. */ x: number; y: number; /** How many units it is wide. */ width: number; /** How strong it is, from 0 to 100. */ strength: number }
export class Tracing {
  private pics = new Map<string, ImageBitmap | 'wait' | 'gone'>();
  constructor(private ed: Editor) {}
  private get key() { return (this.ed.path ?? '').toLowerCase(); }
  get now(): Trace | undefined { return this.ed.prefs.traces[this.key]; }
  set(t: Trace | null) { const l = { ...this.ed.prefs.traces }; delete l[this.key]; if (t) l[this.key] = t; this.ed.set('traces', l); this.ed.redraw(); }
  picture(file: string): ImageBitmap | 'wait' | 'gone' {
    const was = this.pics.get(file); if (was) return was; this.pics.set(file, 'wait');
    void window.api.readPicture(file).then((b) => (b ? createImageBitmap(new Blob([b as BlobPart])) : null)).catch(() => null).then((p) => { this.pics.set(file, p ?? 'gone'); this.ed.redraw(); this.ed.notify(); }); return 'wait';
  }
  draw(c: CanvasRenderingContext2D, v: Viewport) {
    const t = this.now; if (!t || t.view !== v.kind) return; const p = this.picture(t.file); if (typeof p === 'string') return;
    const [r, u] = v.axes, w = t.width * v.zoom, h = w * p.height / p.width; c.save(); c.globalAlpha = t.strength / 100; c.imageSmoothingQuality = 'high'; c.drawImage(p, v.w / 2 + (t.x - v.center[r]) * v.zoom - w / 2, v.h / 2 - (t.y - v.center[u]) * v.zoom - h / 2, w, h); c.restore();
  }
}
