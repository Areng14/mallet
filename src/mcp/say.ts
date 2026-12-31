export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
/** An error meant to be read by the AI, as opposed to a fault in Mallet. */
export class Say extends Error {}
/** An answer with pictures in it. */
export class Pack { constructor(readonly content: Content[]) {} }
export const NO_GAME = 'No game is chosen in Mallet, so its classes and files are not known. Ask the user to pick one under File, Change game.';
