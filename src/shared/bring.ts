/** What only bringing things in needs: a receipt with its next steps, and what is inside a file before it is brought. */
import type { Receipt } from './types.ts';

/** What a file is called, without what only a computer needs. Anki calls every collection "collection" and adds the time. */
export function nameOf(file: string): string {
  const last = file.split('/').pop()!, bare = last.replace(/(\.(apkg|colpkg|zip|csv|tsv|tab|txt|text|md|markdown|mdown|pdf|epub|docx|pptx))+$/i, '');
  if (/^collection([-@_ ]|$)/i.test(bare) && /\.(apkg|colpkg)/i.test(last)) return 'Your Anki collection'; if (/^scry[- ]\d{4}-\d\d-\d\d/i.test(bare)) return 'Your Scry library';
  const said = bare.replace(/__+| ?_ ?/g, ' ').replace(/\s+/g, ' ').trim(); return said.charAt(0).toUpperCase() + said.slice(1) || 'Your file';
}
/** The same in the middle of a sentence. */
export const nameIn = (file: string) => nameOf(file).replace(/^Your /, 'your ');

/** What a line of a receipt counts. */
export type Came = 'ideas' | 'questions' | 'reviews' | 'due' | 'overdue' | 'away' | 'media' | 'sources' | 'marks' | 'topics' | 'lessons' | 'back' | 'here' | 'newer';
export interface Brought extends Receipt {
  /** What came, most important first. `say` goes on from the number. */ brought: { say: string; n: number; is: Came }[];
  /** What did not, and why. `waits`: it still can, with `read_covered`. */ left: { say: string; n: number; examples: string[]; waits?: true }[];
  id: string; name: string; kind: string; at: number;
  /** How far it is, in whatever `doing` counts. */ done: number; of: number;
  /** How far it is altogether, 0 to 1. */ share: number;
  /** Undo takes it all out again. 0 when there is nothing to take out. */ event: number; /** It was. */ undone: boolean;
  /** Ideas that are new here. */ ideas: number;
  /** When the oldest review it brought was made, 0 when it brought none. */ since: number;
  /** Of the ideas that came with a memory, how many can be recalled this moment. */ knows: { now: number; of: number } | null;
  /** Minutes a day: what these ideas will ask for, what they gave before, and what Scry has now. */ minutes: { needs: number; before: number; now: number } | null;
  /** Ideas they keep missing, which Scry could look over. */ hard: { n: number; ideas: { id: string; title: string; missed: number }[] } | null;
  /** Pictures with their labels covered, which Scry could read, and what that would cost in millionths of a dollar. */ covered: { n: number; micros: number } | null;
  /** Notes in prose that came along, longest first. Each can be learned from. */ pages: { n: number; list: { id: string; title: string; words: number }[] };
  /** After looking over ideas they keep missing: what makes each one hard. */ looked: { id: string; title: string; says: string }[];
}
/** One line about something brought in earlier. `receipt` has the whole story. */
export type Earlier = Pick<Brought, 'id' | 'name' | 'kind' | 'at' | 'state' | 'ideas' | 'undone'>;
/** A large file on its way in pieces: where to send them, how large each is and how many there are. */
export interface Arriving { id: string; piece: number; pieces: number }
export type Field = 'question' | 'answer' | 'note' | 'section' | 'tags' | 'none';
/** A file before anything is done with it. */
export interface Inside {
  kind: 'anki' | 'scry' | 'cards' | 'prose' | 'unknown'; title: string; /** Questions, notes or words, as `kind` counts them. */ count: number;
  /** For rows: what each column is taken to be, and a few of its values. */ columns: { name: string; is: Field; values: string[] }[]; /** The first line names the columns. */ heading: boolean;
  /** The first few, as they will be asked. */ examples: { prompt: string; answer: string; section: string }[];
  /** Lines or files that will not come, and why. */ left: Receipt['left'];
  /** Notes in prose, kept to learn from later. */ pages: number;
}
