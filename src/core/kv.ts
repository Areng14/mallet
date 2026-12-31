/** Valve KeyValues text. Order and duplicate keys are kept, since VMF relies on both. */
export interface KV { key: string; value?: string; kids?: KV[] }

/** A file that stops early is read as far as it goes; `cut` is told about it. */
export function parseKV(src: string, cut?: () => void): KV[] {
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = src.length;
  let quoted = false;
  const next = (): string | null => {
    for (;;) {
      while (i < n && src.charCodeAt(i) <= 32) i++;
      if (i >= n) return null;
      if (src[i] === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      break;
    }
    const c = src[i];
    quoted = false;
    if (c === '"') {
      let e = src.indexOf('"', i + 1);
      if (e < 0) e = n;
      const s = src.slice(i + 1, e);
      i = e + 1; quoted = true;
      return s;
    }
    if (c === '{' || c === '}') { i++; return c; }
    const s = i;
    while (i < n) { const k = src.charCodeAt(i); if (k <= 32 || k === 34 || k === 123 || k === 125) break; i++; }
    return src.slice(s, i);
  };
  const root: KV[] = [], stack: KV[][] = [root];
  let key: string | null = null;
  for (;;) {
    const t = next();
    if (t === null) break;
    if (!quoted && t === '{') {
      const kids: KV[] = [];
      stack[stack.length - 1].push({ key: key ?? '', kids });
      stack.push(kids); key = null;
    } else if (!quoted && t === '}') {
      if (stack.length > 1) stack.pop();
      key = null;
    } else if (!quoted && t[0] === '[' && key === null) {
      continue; // platform condition such as [$X360]
    } else if (key === null) key = t;
    else { stack[stack.length - 1].push({ key, value: t }); key = null; }
  }
  if (stack.length > 1) cut?.();
  return root;
}

export function writeKV(nodes: KV[], depth = 0, out: string[] = []): string[] {
  const tab = '\t'.repeat(depth);
  for (const k of nodes) {
    if (k.kids) {
      out.push(tab + k.key, tab + '{');
      writeKV(k.kids, depth + 1, out);
      out.push(tab + '}');
    } else out.push(`${tab}"${k.key}" "${k.value?.includes('"') ? k.value.replace(/"/g, '`') : k.value}"`);
  }
  return out;
}
export const get = (n: KV[] | undefined, key: string): string | undefined => {
  if (!n) return undefined;
  const k = key.toLowerCase();
  return n.find((x) => x.value !== undefined && x.key.toLowerCase() === k)?.value;
};
export const block = (n: KV[] | undefined, key: string): KV[] | undefined => {
  const k = key.toLowerCase();
  return n?.find((x) => x.kids && x.key.toLowerCase() === k)?.kids;
};
