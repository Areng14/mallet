import type { Compiled } from '../api';
import { type Draft, editOf, fresh, itemFor, jobOf, titleOf, type WorkshopItem } from '../core/workshop';
import type { Editor } from './editor';

const plain = (e: unknown) => (e as Error).message.replace(/^Error invoking.*?Error: /, '');
/** Putting a map on the Workshop. It goes on while the user works, so it belongs to the editor and not to its window. */
export class Publishing {
  /** Null until Steam has answered. */ items: WorkshopItem[] | null = null; bsp: Compiled | null = null; loading = false; error = ''; draft: Draft | null = null; path: string | null = null;
  running = false; step = ''; part = -1; done: { id: string; terms: boolean; text: string } | null = null; watched = false;
  /** What was typed for each map, so that closing the window loses nothing. */ private kept = new Map<string, Draft>(); private subs = new Set<() => void>(); private tick = 0;
  constructor(private ed: Editor) {}
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  now = () => this.tick;
  private tell() { this.tick++; for (const f of this.subs) f(); }
  listen() { return window.api.onPublish((e) => { this.step = e.name; this.part = e.part; this.tell(); }); }
  get was(): WorkshopItem | null { return this.items?.find((i) => i.id === this.draft?.id) ?? null; }
  /** Reads the compiled map and the user's items again. */
  async load(path: string) {
    if (this.running || this.loading) return; if (path !== this.path) { this.done = null; this.draft = this.kept.get(path) ?? null; } this.path = path; this.loading = true; this.error = ''; this.tell();
    try {
      this.bsp = await window.api.compiledMap(path); this.tell(); this.items = await window.api.workshopItems();
      const name = path.replace(/^.*[\\/]|\.vmf$/gi, ''); if (!this.draft || (this.draft.id && !this.was)) { const i = itemFor(this.items, name); this.draft = i ? editOf(i, !!this.bsp) : fresh(titleOf(name), this.bsp?.tags ?? ['Singleplayer']); }
    } catch (e) { this.error = plain(e); }
    this.loading = false; this.tell();
  }
  /** Which item to change, or an empty text for a new one. */
  pick(id: string) { const i = this.items?.find((x) => x.id === id), name = (this.path ?? '').replace(/^.*[\\/]|\.vmf$/gi, ''), pic = this.draft?.picture ?? null; this.done = null; this.set(i ? editOf(i, !!this.bsp && itemFor([i], name) !== null) : { ...fresh(titleOf(name), this.bsp?.tags ?? ['Singleplayer']), picture: pic }); }
  set(p: Partial<Draft>) { if (!this.draft || this.running) return; this.draft = { ...this.draft, ...p }; this.error = ''; if (this.path) this.kept.set(this.path, this.draft); this.tell(); }
  async send() {
    const d = this.draft, was = this.was, path = this.path; if (!d || !path || this.running) return;
    this.running = true; this.done = null; this.error = ''; this.step = 'Starting'; this.part = -1; this.tell();
    try {
      const r = await window.api.publishMap(path, jobOf(d, was)), text = was ? `${d.title.trim()} is updated on the Workshop.` : `${d.title.trim()} is on the Workshop.`; this.running = false; this.done = { ...r, text }; this.kept.delete(path);
      const page = { name: 'View page', run: () => void window.api.workshopPage(r.id) }; if (!this.watched) this.ed.say(r.terms ? 'Accept the Workshop agreement so that others can see the map.' : text, r.terms, r.terms ? { name: 'Open agreement', run: () => void window.api.workshopPage(null) } : page);
      this.draft = { ...d, id: r.id, note: '', picture: null, map: false }; this.tell();
      // Steam needs a moment before the change shows in the list.
      this.items = await window.api.workshopItems().catch(() => this.items); const now = this.was; if (now) this.draft = editOf(now, false); else if (this.items) this.items = [{ id: r.id, title: d.title.trim(), description: d.description, visible: d.visible, tags: d.tags, file: '', size: this.bsp?.size ?? 0, updated: Date.now() / 1000, picture: d.picture ?? was?.picture ?? '' }, ...this.items];
      this.tell();
    } catch (e) { this.running = false; const t = plain(e); if (t !== 'Stopped.') { this.error = t; if (!this.watched) this.ed.say(t, true); } this.tell(); }
  }
}
/** Cuts a picture to the Workshop's shape and size. */
export async function pictureOf(from: Blob | string): Promise<string> {
  const i = typeof from === 'string' ? new Image() : await createImageBitmap(from); if (i instanceof Image) { i.src = from as string; await i.decode(); } const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const k = Math.max(c.width / i.width, c.height / i.height), x = c.getContext('2d')!; x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(i, (c.width - i.width * k) / 2, (c.height - i.height * k) / 2, i.width * k, i.height * k); if (!(i instanceof Image)) i.close();
  // Steam takes pictures of up to 1 MB.
  for (const q of [0.92, 0.85, 0.75, 0.6]) { const u = c.toDataURL('image/jpeg', q); if (u.length * 0.75 < 950000 || q === 0.6) return u; } return '';
}
