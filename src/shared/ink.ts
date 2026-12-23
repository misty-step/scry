/** The colours a topic can have. On its own so that a page can use the list without everything else in types.ts. */
export const INKS = ['vermilion', 'ultramarine', 'viridian', 'ochre', 'magenta', 'violet'] as const;
export type Ink = (typeof INKS)[number];
