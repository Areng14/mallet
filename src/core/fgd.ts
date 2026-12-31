import type { Vec3 } from './math';

export interface Choice { value: string; name: string; on?: boolean }
export interface Prop { name: string; type: string; label: string; def: string; help: string; choices?: Choice[]; readonly?: boolean }
export interface IO { name: string; type: string; help: string }
export interface EntClass {
  name: string; kind: string; help: string; bases: string[]; props: Prop[]; inputs: IO[]; outputs: IO[];
  model?: string; modelFromKey?: boolean; sprite?: string; size?: [Vec3, Vec3]; color?: Vec3; /** Ranges, cones and lines an editor draws around it. */ shapes?: { kind: string; args: string[] }[];
}
export interface Fgd { classes: Map<string, EntClass>; materialExclude: string[]; /** Which classes belong to which group of the automatic visgroups. */ auto?: { parent: string; name: string; classes: Set<string> }[] }

interface Tok { t: string; q: boolean }
function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = s.length, punct = '()[]:=,+@';
  while (i < n) {
    const c = s[i];
    if (c <= ' ') { i++; continue; }
    if (c === '/' && s[i + 1] === '/') { while (i < n && s[i] !== '\n') i++; continue; }
    if (c === '"') {
      let e = i + 1, v = '';
      while (e < n && s[e] !== '"') { if (s[e] === '\\' && e + 1 < n) { v += s[e + 1] === 'n' ? '\n' : s[e + 1]; e += 2; } else v += s[e++]; }
      out.push({ t: v, q: true }); i = e + 1; continue;
    }
    if (punct.includes(c)) { out.push({ t: c, q: false }); i++; continue; }
    let e = i;
    while (e < n && s[e] > ' ' && s[e] !== '"' && !punct.includes(s[e])) e++;
    out.push({ t: s.slice(i, e), q: false }); i = e;
  }
  return out;
}

/** Reads FGD text. `include` returns the text of an @include, or null. Bad parts are skipped, never fatal. */
export function parseFGD(text: string, include: (name: string) => string | null): Fgd {
  const classes = new Map<string, EntClass>(), materialExclude: string[] = [], auto: NonNullable<Fgd['auto']> = [], seen = new Set<string>();
  const run = (src: string) => {
    const T = tokenize(src);
    let p = 0;
    const is = (t: string, o = 0) => T[p + o] && !T[p + o].q && T[p + o].t === t;
    const skipBlock = () => { let d = 0; do { if (is('[')) d++; if (is(']')) d--; p++; } while (d > 0 && p < T.length); };
    const args = (): Tok[] => { const a: Tok[] = []; if (!is('(')) return a; p++; let d = 1; while (p < T.length) { if (is('(')) d++; if (is(')') && --d === 0) { p++; break; } a.push(T[p++]); } return a; };
    const text = () => { let v = ''; while (T[p]?.q) { v += T[p++].t; if (is('+') && T[p + 1]?.q) p++; else break; } return v; };
    const choices = (flags: boolean): Choice[] => {
      const list: Choice[] = [];
      if (!is('[')) return list;
      p++;
      while (p < T.length && !is(']')) {
        const value = T[p++].t;
        if (!is(':')) continue;
        p++;
        const name = T[p]?.q ? text() : T[p++]?.t ?? '', c: Choice = { value, name };
        if (is(':')) { p++; const v = T[p]; if (v && !is(']')) { p++; if (flags) c.on = v.t === '1'; } if (is(':')) { p++; text(); } }
        list.push(c);
      }
      p++;
      return list;
    };
    const body = (c: EntClass) => {
      if (!is('[')) return;
      p++;
      while (p < T.length && !is(']')) {
        const at = p, first = T[p].t.toLowerCase();
        if ((first === 'input' || first === 'output') && T[p + 1] && !T[p + 1].q && !is('(', 1)) {
          const name = T[p + 1].t; p += 2;
          if (is('[')) skipBlock();
          const type = args().map((a) => a.t).join(' ');
          let help = '';
          if (is(':')) { p++; help = text(); }
          (first === 'input' ? c.inputs : c.outputs).push({ name, type, help });
        } else if (!T[p].q && (is('(', 1) || is('[', 1))) {
          const prop: Prop = { name: T[p].t, type: '', label: T[p].t, def: '', help: '' };
          p++;
          if (is('[')) skipBlock();
          prop.type = args().map((a) => a.t).join(' ').toLowerCase();
          while (T[p] && !T[p].q && /^(readonly|report)$/i.test(T[p].t)) { if (/readonly/i.test(T[p].t)) prop.readonly = true; p++; }
          const parts: string[] = [];
          while (is(':')) {
            p++;
            if (is(':') || is('=') || is(']')) { parts.push(''); continue; }
            if (T[p]?.q) parts.push(text());
            else if (T[p] && !is('(', 1)) parts.push(T[p++].t);
            else parts.push('');
          }
          if (parts[0]) prop.label = parts[0];
          prop.def = parts[1] ?? ''; prop.help = parts[2] ?? '';
          if (is('=')) {
            p++;
            prop.choices = choices(prop.type === 'flags');
            if (prop.type === 'flags') prop.def = String(prop.choices.reduce((a, x) => a + (x.on ? Number(x.value) || 0 : 0), 0));
          }
          c.props.push(prop);
        }
        if (p === at) p++;
      }
      p++;
    };
    while (p < T.length) {
      if (!is('@')) { p++; continue; }
      p++;
      const word = (T[p++]?.t ?? '').toLowerCase();
      if (word === 'include') { const f = T[p++]?.t ?? ''; if (!seen.has(f.toLowerCase())) { seen.add(f.toLowerCase()); const s = include(f); if (s) run(s); } continue; }
      if (word === 'materialexclusion') { if (is('[')) { p++; while (p < T.length && !is(']')) materialExclude.push(T[p++].t.toLowerCase()); p++; } continue; }
      if (word === 'autovisgroup' && is('=')) {
        p++; const parent = text(); if (!is('[')) continue; p++;
        while (p < T.length && !is(']')) { const name = T[p++].t; if (!is('[')) continue; p++; let g = auto.find((x) => x.parent === parent && x.name === name); if (!g) auto.push(g = { parent, name, classes: new Set() }); while (p < T.length && !is(']')) g.classes.add(T[p++].t.toLowerCase()); p++; }
        p++; continue;
      }
      if (!word.endsWith('class')) { while (p < T.length && !is('@')) { if (is('[')) skipBlock(); else p++; } continue; }
      const c: EntClass = { name: '', kind: word, help: '', bases: [], props: [], inputs: [], outputs: [] };
      while (p < T.length && !is('=')) {
        const h = T[p++].t.toLowerCase();
        if (!is('(')) continue;
        const a = args(), s = a.map((x) => x.t), n = s.filter((x) => x !== ',').join(' ').split(/\s+/).filter(Boolean).map(Number);
        if (h === 'base') c.bases.push(...s.filter((x) => x !== ',').map((x) => x.toLowerCase()));
        else if (h === 'studio' || h === 'studioprop' || h === 'lightprop') { if (a[0]) c.model = s[0]; else c.modelFromKey = true; }
        else if (h === 'iconsprite' || h === 'sprite') { if (a[0]) c.sprite = s[0]; }
        else if (h === 'sphere' || h === 'lightcone' || h === 'frustum' || h === 'line') (c.shapes ??= []).push({ kind: h, args: s.join(' ').split(',').map((x) => x.trim()).filter(Boolean) });
        else if (h === 'color' && n.length >= 3) c.color = [n[0], n[1], n[2]];
        else if (h === 'size') { if (n.length >= 6) c.size = [[n[0], n[1], n[2]], [n[3], n[4], n[5]]]; else if (n.length === 3) c.size = [[-n[0] / 2, -n[1] / 2, -n[2] / 2], [n[0] / 2, n[1] / 2, n[2] / 2]]; }
      }
      p++;
      c.name = T[p++]?.t ?? '';
      if (is(':')) { p++; c.help = text(); }
      while (p < T.length && !is('[') && !is('@')) p++;
      body(c);
      // A later definition of a class adds to the earlier one.
      const k = c.name.toLowerCase(), old = classes.get(k);
      if (old && c.bases.includes(k)) c.bases = c.bases.flatMap((b) => b === k ? old.bases : [b]);
      if (k) classes.set(k, c);
    }
  };
  run(text);
  // Flatten bases once so lookups are direct.
  const done = new Set<string>();
  const flat = (k: string, trail: Set<string>): EntClass | undefined => {
    const c = classes.get(k);
    if (!c || done.has(k) || trail.has(k)) return c;
    trail.add(k);
    const props = new Map<string, Prop>(), ins = new Map<string, IO>(), outs = new Map<string, IO>();
    for (const b of c.bases) {
      const x = flat(b, trail);
      if (!x) continue;
      x.props.forEach((q) => props.set(q.name.toLowerCase(), q)); x.inputs.forEach((q) => ins.set(q.name.toLowerCase(), q)); x.outputs.forEach((q) => outs.set(q.name.toLowerCase(), q));
      c.model ??= x.model; c.modelFromKey ||= x.modelFromKey; c.sprite ??= x.sprite; c.size ??= x.size; c.color ??= x.color; if (x.shapes) c.shapes = [...x.shapes, ...(c.shapes ?? [])];
    }
    for (const q of c.props) {
      const k2 = q.name.toLowerCase(), was = props.get(k2);
      // Flags lists merge across bases.
      if (was && q.type === 'flags' && was.choices && q.choices) {
        const own = new Set(q.choices.map((x) => x.value)), all = [...was.choices.filter((x) => !own.has(x.value)), ...q.choices].sort((a, b) => +a.value - +b.value);
        props.set(k2, { ...q, choices: all, def: String(all.reduce((a, x) => a + (x.on ? +x.value || 0 : 0), 0)) });
      } else props.set(k2, q);
    }
    c.inputs.forEach((q) => ins.set(q.name.toLowerCase(), q)); c.outputs.forEach((q) => outs.set(q.name.toLowerCase(), q));
    c.props = [...props.values()]; c.inputs = [...ins.values()]; c.outputs = [...outs.values()];
    done.add(k);
    return c;
  };
  for (const k of classes.keys()) flat(k, new Set());
  return { classes, materialExclude, auto };
}
export const isBrushClass = (c: EntClass | undefined) => c?.kind === 'solidclass';
