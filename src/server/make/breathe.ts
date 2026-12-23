/** Asks a model where someone saying a prose text aloud would breathe. It is only ever a proposal: cut.ts keeps the words. */
import { z } from 'zod';
import type { Ctx } from '../env.ts';
import { write } from '../models/openrouter.ts';
import { lined, paragraphs, type Unit } from './cut.ts';

const CUT = `Someone will learn a text by heart, word for word, one line at a time, and say it aloud. You are given its paragraphs, numbered. Cut each one into lines, where a person saying it well would pause for breath and sense.
- Each line is one whole unit of sense, good to say by itself: a clause, or a phrase that belongs together. Usually 5 to 12 words. Longer only where any cut would hurt it; under 4 words only where it is a sentence of its own.
- A line never ends on a word that leans on what follows: not on "the", "of", "and", "who" or "to", and not on a loose opening such as "and do thou," or "but when". Those begin the next line.
- Never cut between a verb and a short object, a name and its title, an adjective and its noun, or inside a fixed expression.
- Prefer a comma, a dash or the end of a sentence. A long sentence without any is cut before "and", "that", "who", "which" or a phrase such as "for the …". Things listed in parallel get parallel lines.
- A last word standing alone, such as "Amen.", goes with the line before it.
- When it is a prayer, oath, pledge or creed that people say together, cut it where they pause when they say it together.
Copy every word and mark exactly as it stands, in order, leaving nothing out. Never correct anything.`;
const Lines = z.object({ paragraphs: z.array(z.object({ n: z.number().int(), lines: z.array(z.string()) })) });
/** As much as one call copies out without tiring, in letters. */
const PIECE = 6000;

/** Prose in lines to learn. When no model answers, or it did not keep to the words, code cuts that paragraph by itself. */
export async function breathe(ctx: Ctx, text: string, title = ''): Promise<Unit[]> {
  const all = paragraphs(text), parts: number[][] = []; let size = Infinity;
  for (const [n, p] of all.entries()) { if (size + p.length > PIECE) { parts.push([]); size = 0; } parts.at(-1)!.push(n); size += p.length; }
  const told = new Map<number, string[]>();
  await Promise.all(parts.map(async (some) => {
    // A line or two needs no opinion.
    if (some.every((n) => lined(all[n]!, n).length < 2)) return;
    try { for (const p of (await write(ctx, 'cut', CUT, `${title ? `It is known as: ${title}\n\n` : ''}${some.map((n) => `${n + 1}. ${all[n]}`).join('\n\n')}`, Lines, { name: 'cut' })).paragraphs) if (some.includes(p.n - 1)) told.set(p.n - 1, p.lines); }
    catch (e) { console.error('cut', e instanceof Error ? e.message : e); }
  }));
  return all.flatMap((p, n) => lined(p, n, told.get(n)));
}
