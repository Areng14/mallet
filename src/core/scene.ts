/** One line that is said in a scene. */
export interface Line { /** Seconds from the start of the scene. */ at: number; end: number; sound: string; actor: string }
/** What a scene (.vcd) says, in order, and who has to be in the map to say it. */
export interface Scene { lines: Line[]; actors: string[] }

/** Reads the lines of a scene. What its actors do with their faces and hands is left out. */
export function readScene(text: string): Scene {
  const l = [...text.matchAll(/\/\/[^\n]*|"([^"]*)"|([{}])|([^\s"{}]+)/g)].flatMap((m) => (m[1] !== undefined ? ['"' + m[1]] : m[2] ?? m[3] ? [m[2] ?? m[3]] : [])), lines: Line[] = [], actors: string[] = [], word = (i: number) => (l[i] ?? '').replace(/^"/, '');
  let depth = 0, actor = '', event: { kind: string; at: number; end: number; sound: string; depth: number } | null = null;
  for (let i = 0; i < l.length; i++) {
    const t = l[i]; if (t === '{') { depth++; continue; }
    if (t === '}') { depth--; if (event && depth === event.depth) { if (event.kind === 'speak' && event.sound) { lines.push({ at: event.at, end: event.end, sound: event.sound, actor }); if (actor && !actors.includes(actor)) actors.push(actor); } event = null; } if (!depth) actor = ''; continue; }
    if (!event && !depth && t.toLowerCase() === 'actor') actor = word(++i);
    else if (!event && t.toLowerCase() === 'event') { event = { kind: word(++i).toLowerCase(), at: 0, end: 0, sound: '', depth }; i++; }
    else if (event && depth === event.depth + 1) { const k = t.toLowerCase(); if (k === 'time') { event.at = Number(word(++i)) || 0; event.end = Number(word(++i)) || 0; } else if (k === 'param') event.sound = word(++i); }
  }
  return { lines: lines.sort((a, b) => a.at - b.at), actors };
}
/** A scene by the name a map gives it, as a file of the game. */
export const sceneFile = (n: string) => { const p = n.trim().toLowerCase().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, ''); return p && (p.startsWith('scenes/') ? p : 'scenes/' + p).replace(/(\.vcd)?$/, '.vcd'); };
/** The words of a caption without its marks for color, size and time. */
export const spoken = (s: string) => s.replace(/<cr>/gi, ' ').replace(/<[a-z]+(:[^>]*)?>/gi, '').replace(/\s+/g, ' ').trim();
