// Changes single values in a material's text and leaves the rest of it, comments included, as the author wrote it.

export interface Token { text: string; from: number; to: number; quoted: boolean }
export interface VmtValue { key: string; value: string; from: number; to: number; /** Where the value itself stands. */ at: number; end: number }
export interface VmtText { shader: string; shaderAt: [number, number]; /** Values of the material itself, without those in blocks such as Proxies. */ values: VmtValue[]; /** Values in blocks for today's graphics cards, which win over the material's own. The ones that count most come first. */ ours: VmtValue[]; blocks: string[]; /** Right after the opening bracket, and right before the closing one. */ open: number; close: number }

export function tokens(s: string): Token[] {
  const out: Token[] = []; let i = 0;
  for (;;) {
    while (i < s.length && s.charCodeAt(i) <= 32) i++; if (i >= s.length) return out; const from = i;
    if (s[i] === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (s[i] === '"') { let e = s.indexOf('"', i + 1); if (e < 0) e = s.length; out.push({ text: s.slice(i + 1, e), from, to: Math.min(s.length, e + 1), quoted: true }); i = e + 1; continue; }
    if (s[i] === '{' || s[i] === '}') { out.push({ text: s[i], from, to: ++i, quoted: false }); continue; }
    while (i < s.length && s.charCodeAt(i) > 32 && !'"{}'.includes(s[i])) i++; out.push({ text: s.slice(from, i), from, to: i, quoted: false });
  }
}
/** Blocks that count on a computer of today, most important first, as `readVMT` takes them. */
const FOR_US = ['hdr_dx9', 'hdr', 'dx9', 'gpu>=3', 'gpu>=2', 'gpu>=1', '>=dx90_20b', '>=dx90'];
const is = (t: Token | undefined, c: string) => !!t && !t.quoted && t.text === c;
/** What a material's text holds, or null when it is not one. */
export function openVMT(s: string): VmtText | null {
  const l = tokens(s); if (!l[0] || !is(l[1], '{') || is(l[0], '{')) return null;
  const r: VmtText = { shader: l[0].text, shaderAt: [l[0].from, l[0].to], values: [], ours: [], blocks: [], open: l[1].to, close: s.length };
  const found: { rank: number; l: VmtValue[] }[] = [], sh = r.shader.toLowerCase() + '_';
  for (let i = 2; i < l.length;) {
    if (is(l[i], '}')) { r.close = l[i].from; r.ours = found.sort((a, b) => a.rank - b.rank).flatMap((f) => f.l); return r; } const k = l[i], v = l[i + 1]; if (!v) break;
    if (!k.quoted && k.text[0] === '[') { i++; continue; }
    if (is(v, '{')) { r.blocks.push(k.text); const low = k.text.toLowerCase(), rank = FOR_US.indexOf(low.startsWith(sh) ? low.slice(sh.length) : low), mine: VmtValue[] = []; if (rank >= 0) found.push({ rank, l: mine });
      let deep = 1; i += 2; while (i < l.length && deep) { const t = l[i], n = l[i + 1]; if (is(t, '{')) deep++; else if (is(t, '}')) deep--; else if (deep === 1 && n && !(!t.quoted && t.text[0] === '[') && !is(n, '{') && !is(n, '}')) { mine.push({ key: t.text, value: n.text, from: t.from, to: n.to, at: n.from, end: n.to }); i++; } i++; } continue; }
    if (is(v, '}')) { i++; continue; }
    r.values.push({ key: k.text, value: v.text, from: k.from, to: v.to, at: v.from, end: v.to }); i += 2;
  }
  return null;
}
/** What the game goes by: the block for today's graphics cards, or else the material itself. */
export const valueOf = (s: string, key: string) => { const r = openVMT(s), k = key.toLowerCase(); return r && [...r.ours, ...r.values].find((v) => v.key.toLowerCase() === k)?.value; };
const safe = (v: string) => v.replace(/["\r\n]/g, '').trim();
/** Sets a value everywhere it counts, adds it, or takes it out when it is null. */
export function setValue(s: string, key: string, value: string | null): string {
  const r = openVMT(s); if (!r) return s; const all = [...r.values, ...r.ours].filter((v) => v.key.toLowerCase() === key.toLowerCase()).sort((a, b) => a.from - b.from);
  if (value === null) { for (const v of all.reverse()) { let a = v.from, b = v.to; while (a > 0 && /[ \t]/.test(s[a - 1])) a--; while (b < s.length && /[ \t]/.test(s[b])) b++; const alone = (a === 0 || s[a - 1] === '\n') && (b >= s.length || /[\r\n]/.test(s[b])); if (alone) { if (s[b] === '\r') b++; if (s[b] === '\n') b++; s = s.slice(0, a) + s.slice(b); } else s = s.slice(0, v.from) + s.slice(v.to); } return s; }
  if (all.length) { for (const v of all.reverse()) s = s.slice(0, v.at) + `"${safe(value)}"` + s.slice(v.end); return s; }
  const nl = s.includes('\r\n') ? '\r\n' : '\n', last = r.values[r.values.length - 1], line = `"${safe(key)}" "${safe(value)}"`;
  if (!last) return s.slice(0, r.open) + `${nl}\t${line}` + (/^[ \t]*\r?\n/.test(s.slice(r.open)) ? '' : nl) + s.slice(r.open);
  let a = last.from; while (a > 0 && /[ \t]/.test(s[a - 1])) a--; const own = a === 0 || s[a - 1] === '\n', tab = own ? s.slice(a, last.from) : '\t';
  // After a comment on the same line, if there is one.
  let e = last.to; while (e < s.length && /[ \t]/.test(s[e])) e++; if (s.startsWith('//', e)) { while (e < s.length && !/[\r\n]/.test(s[e])) e++; } else e = last.to;
  return s.slice(0, e) + nl + tab + line + (/^[ \t]*\}/.test(s.slice(e)) ? nl : '') + s.slice(e);
}
export function setValues(s: string, l: [string, string | null][]): string { for (const [k, v] of l) s = setValue(s, k, v); return s; }
export function setShader(s: string, name: string): string { const r = openVMT(s); return r ? s.slice(0, r.shaderAt[0]) + `"${safe(name)}"` + s.slice(r.shaderAt[1]) : s; }
/** The three numbers of a color, from 0 to 1. It may be written in brackets as 0 to 1, or in braces as 0 to 255. */
export function colorIn(v: string | undefined): [number, number, number] | null {
  if (!v) return null; const n = (v.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number); if (!n.length || n.some((x) => !Number.isFinite(x))) return null;
  const c = (n.length < 3 ? [n[0], n[0], n[0]] : n.slice(0, 3)) as [number, number, number]; return v.includes('{') ? c.map((x) => x / 255) as [number, number, number] : c;
}
export const colorOut = (c: number[]) => `[${c.map((x) => Math.round(x * 1000) / 1000).join(' ')}]`;
