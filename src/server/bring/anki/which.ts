/** Which field of a note answers its card. Their names say it badly, so it is decided once for each way a note type asks, from a few of its notes. */
import type { Ctx } from '../../env.ts';
import { decide } from '../../models/openrouter.ts';
import { sides, type NoteType } from './note.ts';

/** How many notes show what a field is for. */
export const FEW = 5;
type Shown = NonNullable<ReturnType<typeof sides>>;

/** The fields that answer it, the main one first. Nothing when it cannot be told, and then the names decide. */
export async function which(ctx: Ctx, type: string, notes: Shown[]): Promise<string[]> {
  const fields = [...new Set(notes.flatMap((n) => n.adds.map((a) => a.field)))].slice(0, 12); if (fields.length < 2) return [];
  const state = { note_type: type, cards: notes.map((n) => ({ question: n.shows, other_side: Object.fromEntries(n.adds.map((a) => [a.field, a.text])) })) };
  const said = await decide(ctx, 'sort', state, {
    main: { instructions: 'These flashcards are all made the same way. Each shows question, then turns over to other_side. Which field of other_side is the answer that someone is meant to say to the question?', criteria: Object.fromEntries(fields.map((f, i) => ['field_' + i, `The field “${f}”`])) },
    ...Object.fromEntries(fields.map((f, i) => ['also_' + i, { instructions: `Would these cards count a reply as incomplete if it left out what is in the field “${f}”?`, criteria: { no: 'No: it stands beside the answer, as a remark, an example, a source, a date nobody asked for or a label', yes: 'Yes: the question asks for this too' } }])),
  } as Record<string, { instructions: string; criteria: Record<string, string> }>);
  const main = fields[Number(said.main?.choice.slice(6))]; if (!main || said.main!.confidence < 0.5) return [];
  return [main, ...fields.filter((f, i) => f !== main && said['also_' + i]?.choice === 'yes' && said['also_' + i]!.confidence >= 0.7)];
}
