import { type Token, tokens } from './vmtedit';

/** One sound of a sound script, and where its parts stand in the text. */
export interface CueText { name: string; nameAt: [number, number]; from: number; to: number; /** Right after the opening bracket, and right before the closing one. */ open: number; close: number; values: { key: string; value: string; from: number; to: number; at: [number, number] }[]; waves: string[]; /** The lines and blocks that hold the files. */ wavesAt: [number, number][]; /** Other blocks it has, which Mallet leaves alone. */ others: string[] }
const is = (t: Token | undefined, c: string) => !!t && !t.quoted && t.text === c, tag = (t: Token | undefined) => !!t && !t.quoted && t.text[0] === '[', clean = (s: string) => s.replace(/["\r\n]/g, '');
/** The sounds in a script, or null when its brackets do not match. */
export function openCues(s: string): CueText[] | null {
  const l = tokens(s), out: CueText[] = []; let i = 0;
  const skip = (): boolean => { let d = 1; while (i < l.length && d) { if (is(l[i], '{')) d++; else if (is(l[i], '}')) d--; i++; } return !d; };
  while (i < l.length) {
    const name = l[i++]; if (is(name, '{') || is(name, '}')) return null; if (tag(name)) continue; if (!is(l[i], '{')) { i++; if (i > l.length) return null; continue; }
    const c: CueText = { name: name.text, nameAt: [name.from, name.to], from: name.from, to: 0, open: l[i++].to, close: 0, values: [], waves: [], wavesAt: [], others: [] };
    for (;;) {
      const k = l[i++]; if (!k) return null; if (is(k, '}')) { c.close = k.from; c.to = k.to; break; } if (is(k, '{')) return null; if (tag(k)) continue;
      if (is(l[i], '{')) { const at = ++i, rnd = /^rndwave$/i.test(k.text); if (!skip()) return null; if (rnd) { for (let j = at; j + 1 < i - 1; j += 2) c.waves.push(l[j + 1].text); c.wavesAt.push([k.from, l[i - 1].to]); } else c.others.push(k.text); continue; }
      const v = l[i++]; if (!v || is(v, '}')) return null;
      if (/^wave$/i.test(k.text)) { c.waves.push(v.text); c.wavesAt.push([k.from, v.to]); } else c.values.push({ key: k.text, value: v.text, from: k.from, to: v.to, at: [v.from, v.to] });
    }
    out.push(c);
  }
  return out;
}
const nl = (s: string) => (s.includes('\r\n') ? '\r\n' : '\n');
/** From the start of its line to the end of it, when nothing else is there. */
function line(s: string, from: number, to: number): [number, number] { let a = from, b = to; while (a > 0 && (s[a - 1] === ' ' || s[a - 1] === '\t')) a--; while (b < s.length && (s[b] === ' ' || s[b] === '\t')) b++; if ((a === 0 || s[a - 1] === '\n') && (b >= s.length || s[b] === '\n' || s[b] === '\r')) { if (s[b] === '\r') b++; if (s[b] === '\n') b++; return [a, b]; } return [from, to]; }
/** The space before the settings a block already has. */
const pad = (s: string, c: CueText) => { const v = c.values[0]; return (v && /(?:^|\n)([ \t]*)$/.exec(s.slice(0, v.from))?.[1]) || '\t'; };
function insert(s: string, c: CueText, text: string): string {
  const last = Math.max(c.open, ...c.values.map((v) => v.to), ...c.wavesAt.map((w) => w[1])), e = s.indexOf('\n', last), at = e >= 0 && e < c.close ? e + 1 : -1, n = nl(s);
  return at < 0 ? s.slice(0, c.close).trimEnd() + n + text + n + s.slice(c.close) : s.slice(0, at) + text + n + s.slice(at);
}
/** Changes one setting of a sound. Null takes it out. */
export function setCue(s: string, i: number, key: string, value: string | null): string {
  const c = openCues(s)?.[i]; if (!c) return s; const v = c.values.find((x) => x.key.toLowerCase() === key.toLowerCase());
  if (value === null) { if (!v) return s; const [a, b] = line(s, v.from, v.to); return s.slice(0, a) + s.slice(b); }
  return v ? s.slice(0, v.at[0]) + `"${clean(value)}"` + s.slice(v.at[1]) : insert(s, c, `${pad(s, c)}"${key}"\t"${clean(value)}"`);
}
/** Changes which files a sound plays. With several, the game picks one each time. */
export function setWaves(s: string, i: number, l: string[], /** Keeps a single file in a list as well. */ list = false): string {
  const c = openCues(s)?.[i]; if (!c) return s; const n = nl(s), p = pad(s, c), text = l.length === 1 && !list ? `"wave"\t"${clean(l[0])}"` : `"rndwave"${n}${p}{${n}${l.map((w) => `${p}\t"wave"\t"${clean(w)}"${n}`).join('')}${p}}`;
  if (!c.wavesAt.length) return insert(s, c, p + text); let out = s;
  c.wavesAt.slice(1).reverse().forEach(([a, b]) => { const [x, y] = line(out, a, b); out = out.slice(0, x) + out.slice(y); });
  const [a, b] = c.wavesAt[0]; return out.slice(0, a) + text + out.slice(b);
}
export const nameCue = (s: string, i: number, name: string) => { const c = openCues(s)?.[i]; return c && clean(name).trim() ? s.slice(0, c.nameAt[0]) + `"${clean(name).trim()}"` + s.slice(c.nameAt[1]) : s; };
export const removeCue = (s: string, i: number) => { const c = openCues(s)?.[i]; if (!c) return s; const [a, b] = line(s, c.from, c.to); let e = b; if (/^\r?\n/.test(s.slice(e))) e += s[e] === '\r' ? 2 : 1; return s.slice(0, a) + s.slice(e); };
/** A new sound at the end. The level is how far it carries: 75 is a normal voice across a room. */
export const addCue = (s: string, name: string, waves: string[] = []) => { const n = nl(s || '\r\n'), t = `${s.trimEnd()}${s.trim() ? n + n : ''}"${clean(name)}"${n}{${n}\t"channel"\t"CHAN_AUTO"${n}\t"soundlevel"\t"SNDLVL_75dB"${n}\t"volume"\t"1.0"${n}\t"pitch"\t"100"${n}}${n}`; return setWaves(t, (openCues(t)?.length ?? 1) - 1, waves.length ? waves : ['']); };
export const copyCue = (s: string, i: number, name: string) => { const c = openCues(s)?.[i]; if (!c) return s; const n = nl(s), t = `${s.slice(0, c.to)}${n}${n}${s.slice(c.from, c.to)}${s.slice(c.to)}`; return nameCue(t, i + 1, name); };
/** A name no other sound of the script has. */
export const freeName = (l: CueText[], want: string) => { const has = new Set(l.map((c) => c.name.toLowerCase())); let n = want; for (let i = 2; has.has(n.toLowerCase()); i++) n = want + i; return n; };
