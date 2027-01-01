import { type FSWatcher, promises as fs, watch } from 'node:fs';
import path from 'node:path';
import type { Game } from '../src/api';
import { mountsOf } from './games';
import { Vpk } from './vpk';

type Where = { vpk: Vpk; key: string } | { file: string };
const WANT = /^(materials|models|sound|scripts|resource|particles|scenes)$/i;

/** All of a game's mounted files as one case-insensitive tree. Earlier mounts win. */
export class Content {
  private files = new Map<string, Where>();
  private vpks: Vpk[] = [];
  /** Every mount in order, the ones that win first. */
  private mounts: (string | Vpk)[] = []; private eyes: FSWatcher[] = []; private due: ReturnType<typeof setTimeout> | undefined;

  static async open(g: Game): Promise<Content> {
    const c = new Content();
    const parts = await Promise.all(mountsOf(g).map(async (m, i) => {
      const list = new Map<string, Where>();
      try {
        if (m.kind === 'vpk') { const vpk = await Vpk.open(m.path); c.vpks.push(vpk); c.mounts[i] = vpk; for (const key of vpk.files.keys()) list.set(key, { vpk, key }); }
        else c.mounts[i] = m.path; if (m.kind === 'dir') for (const d of await fs.readdir(m.path, { withFileTypes: true })) if (d.isDirectory() && WANT.test(d.name)) await walk(path.join(m.path, d.name), d.name.toLowerCase() + '/', list);
      } catch (e) { console.error('Mount skipped', m.path, e); }
      return list;
    }));
    for (const p of parts) for (const [k, v] of p) if (!c.files.has(k)) c.files.set(k, v);
    return c;
  }
  /** Files of the open project. They come before the game's own. */
  private own = new Map<string, string>();
  overlay(files: [string, string][]) { this.own = new Map(files.map(([k, f]) => [k.toLowerCase(), f])); }
  /** Files that were packed in a compiled map that is open. Everything else comes before them. */
  packed = new Map<string, string>();
  /** Where a file is on this computer when the game's own archives do not have it. */
  loose(p: string): string | null { const mine = this.own.get(p); if (mine) return mine; const w = this.files.get(p); return w ? ('file' in w && !this.vpks.some((v) => v.files.has(p)) ? w.file : null) : this.packed.get(p) ?? null; }
  /** Takes in files that were just written into the game's folder. */
  put(dir: string, files: string[]) { for (const f of files) this.files.set(f.toLowerCase(), { file: path.join(dir, f) }); }
  has(p: string) { return this.own.has(p) || this.files.has(p) || this.packed.has(p); }
  async read(p: string): Promise<Buffer | null> {
    const k = p.toLowerCase().replace(/\\/g, '/').replace(/\/+/g, '/'), mine = this.own.get(k), from = this.packed.get(k), w = mine ? { file: mine } : this.files.get(k) ?? (from ? { file: from } : undefined);
    if (!w) return null;
    try { return 'file' in w ? await fs.readFile(w.file) : await w.vpk.read(w.vpk.files.get(w.key)!); } catch (e) { console.error('Read failed', p, e); return null; }
  }
  /** Every copy of a file, the one that wins first. The game adds some lists together, such as captions. */
  async copies(p: string): Promise<Buffer[]> {
    const l = await Promise.all([this.own.get(p), ...this.mounts].map(async (m, i) => { try { return !m ? null : typeof m !== 'string' ? (m.files.has(p) ? await m.read(m.files.get(p)!) : null) : await fs.readFile(i ? path.join(m, p) : m); } catch { return null; } })); return l.filter((b): b is Buffer => !!b);
  }
  /** Names under a folder with an extension, without either. */
  list(folder: string, ext: string): string[] {
    const out: string[] = [];
    for (const k of this.files.keys()) if (k.startsWith(folder) && k.endsWith(ext)) out.push(k.slice(folder.length, -ext.length));
    return out.sort();
  }
  /** Tells when loose files of the game change. What Mallet's own compiles write is left out. */
  watch(tell: (l: { path: string; there: boolean }[]) => void) {
    const seen = new Set<string>(), go = async () => {
      const l: { path: string; there: boolean }[] = [];
      for (const k of [...seen]) {
        seen.delete(k); let at: Where | null = null, folder = false;
        for (const m of this.mounts) { if (!m) continue; if (typeof m !== 'string') { if (m.files.has(k)) { at = { vpk: m, key: k }; break; } continue; } const f = path.join(m, k), s = await fs.stat(f).catch(() => null); if (s?.isDirectory()) folder = true; if (s?.isFile()) { at = { file: f }; break; } }
        if (folder) continue; const was = this.files.has(k); if (at) this.files.set(k, at); else if (was) this.files.delete(k); else continue; l.push({ path: k, there: !!at });
      }
      if (l.length) tell(l);
    };
    for (const m of this.mounts) if (typeof m === 'string') try {
      const e = watch(m, { recursive: true }, (_e, f) => { if (!f) return; const k = f.toLowerCase().replace(/\\/g, '/'); if (!/^(materials|models|sound|particles|scripts|resource)\/.+\.(vmt|vtf|mdl|vvd|vtx|phy|ani|wav|mp3|pcf|txt|res)$/.test(k) || /^materials\/maps\/|^models\/mallet\//.test(k)) return; seen.add(k); clearTimeout(this.due); this.due = setTimeout(() => void go(), 400); });
      e.on('error', () => e.close()); this.eyes.push(e);
    } catch { /* this folder cannot be watched */ }
  }
  async close() { clearTimeout(this.due); for (const e of this.eyes) e.close(); this.eyes = []; await Promise.all(this.vpks.map((v) => v.close())); }
}
async function walk(dir: string, rel: string, out: Map<string, Where>, depth = 0): Promise<void> {
  if (depth > 16) return;
  const subs: Promise<void>[] = [];
  for (const d of await fs.readdir(dir, { withFileTypes: true })) {
    const f = path.join(dir, d.name);
    if (d.isDirectory()) subs.push(walk(f, rel + d.name.toLowerCase() + '/', out, depth + 1));
    else if (d.isFile()) out.set(rel + d.name.toLowerCase(), { file: f });
  }
  await Promise.all(subs);
}
