/** Splits typed command line options at spaces, keeping what is in quotes together. */
export function splitArgs(s: string | undefined): string[] {
  return [...(s ?? '').matchAll(/(?:[^\s"]+|"[^"]*"?)+/g)].map(([x]) => x.replace(/"/g, '')).filter(Boolean);
}
/** What the game is started with, unless something else was typed. */
export const PLAY = '-dev -console -novid';
