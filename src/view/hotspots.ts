import { type Rect, readRects, rectsInVTF, writeRects } from '../core/hotspot';
import type { Editor } from './editor';

const dec = new TextDecoder();
/** The hotspots of each texture: the ones drawn here, or the ones that came with it. */
export class Hotspots {
  private got = new Map<string, Rect[] | null>();
  constructor(private ed: Editor) {}
  private key = (m: string) => m.toLowerCase().replace(/\\/g, '/');
  /** Undefined while they are still being looked up. */
  get(mat: string): Rect[] | undefined {
    const k = this.key(mat), mine = this.ed.prefs.hotspots[k]; if (mine) return mine; const g = this.got.get(k); if (g) return g; if (g === null) return undefined;
    this.got.set(k, null); void this.find(k).catch(() => []).then((r) => { this.got.set(k, r); this.ed.notify(); }); return undefined;
  }
  private async find(k: string): Promise<Rect[]> {
    const text = async (f: string) => { const b = await window.api.read(f); return b ? dec.decode(b) : ''; }, vmt = await text(`materials/${k}.vmt`), map = /["\s]%rectanglemap"?\s+"?([^"\s]+)/i.exec(vmt)?.[1];
    for (const f of [map && `materials/${map.replace(/\\/g, '/').replace(/^materials\//i, '').replace(/\.rect$/i, '')}.rect`, `materials/${k}.rect`]) if (f) { const l = readRects(await text(f)); if (l.length) return l; }
    const base = /["\s]\$basetexture"?\s+"?([^"\s]+)/i.exec(vmt)?.[1]; const b = base ? await window.api.read(`materials/${base.replace(/\\/g, '/').replace(/\.vtf$/i, '')}.vtf`) : null; return b ? rectsInVTF(b) : [];
  }
  /** Keeps them in the project when the texture is part of it, and with Mallet's settings otherwise. */
  set(mat: string, l: Rect[]) {
    const k = this.key(mat), p = this.ed.project, own = p.files.some((f) => f.path.toLowerCase() === `materials/${k}.vmt`), { [k]: _, ...rest } = this.ed.prefs.hotspots; this.got.set(k, l);
    this.ed.set('hotspots', own ? rest : { ...rest, [k]: l }); if (own) void window.api.writeProject(`materials/${k}.rect`, writeRects(l)).catch(() => this.ed.say('The hotspots could not be saved in the project.', true));
  }
}
