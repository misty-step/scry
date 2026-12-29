/**
 * What is in an export, field by field. One list says how a thing is read from the database, written in the file, explained to whoever opens it,
 * and checked on the way back in. Whatever comes back in may have been through anybody's hands.
 */
import { z } from 'zod';
import { Body, INKS, Part } from '../../../shared/types.ts';
import { json } from '../../env.ts';

type Cell = string | number | null;
/** One kind of value: how it looks in the file, and what it is in the database. `in` gives nothing back for a value that will not do. */
interface Kind { out(v: unknown): unknown; in(v: unknown): Cell | undefined }
export interface Field { as: string; col: string; is: Kind; says: string; /** What it is when it is left out. Without one, the whole thing is refused. */ or?: Cell }

const asIs = (v: unknown) => v ?? null;
const text = (most: number): Kind => ({ out: (v) => v ?? '', in: (v) => (typeof v === 'string' ? v.slice(0, most) : undefined) });
/** Text that may not be there at all, which is not the same as empty. */
const some = (most: number): Kind => ({ out: asIs, in: text(most).in });
const number = (low = -1e15, high = 1e15): Kind => ({ out: asIs, in: (v) => (typeof v === 'number' && v >= low && v <= high ? v : undefined) });
const count: Kind = { out: asIs, in: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1e9 ? (v as number) : undefined) };
const yes: Kind = { out: (v) => !!v, in: (v) => (typeof v === 'boolean' ? Number(v) : undefined) };
const time: Kind = { out: (v) => (v ? new Date(v as number).toISOString() : null), in: (v) => { if (v === null) return 0; const at = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(at) ? at : undefined; } };
const one = (...of: Cell[]): Kind => ({ out: asIs, in: (v) => (of.includes(v as Cell) ? (v as Cell) : undefined) });
export const ID = /^[a-z]_[0-9a-z]{4,40}$/;
const id = (letter: string): Kind => ({ out: asIs, in: (v) => (typeof v === 'string' && v[0] === letter && ID.test(v) ? v : undefined) });
/** Anything with a shape of its own. It is kept as it came once the shape is right. */
const data = (shape: z.ZodType, most = 1_500_000): Kind => ({ out: (v) => json<unknown>(v as string, null), in: (v) => { if (v === null || v === undefined || !shape.safeParse(v).success) return undefined; const s = JSON.stringify(v); return s.length <= most ? s : undefined; } });
/** The same, where an empty string in the database means there is none. */
const perhaps = (shape: z.ZodType, most?: number): Kind => { const d = data(shape, most); return { out: d.out, in: (v) => (v === null ? '' : d.in(v)) }; };

const f = (as: string, is: Kind, says: string, or?: Cell, col = as): Field => ({ as, col, is, says, ...(or === undefined ? {} : { or }) });
const words = z.string().max(20_000), Outcome = z.enum(['right', 'close', 'miss']);
/** A page may show only what is in the library, never something fetched from elsewhere. */
const Media = z.object({ kind: z.enum(['picture', 'image', 'audio']), src: z.string().regex(/^(say:[^]{1,2000}|media\/(file|picture)\/[a-z]_[0-9a-z]+)$/), alt: words });
const Memory = z.object({ s: z.number(), f: z.number(), d: z.number(), at: z.number(), due: z.number(), reps: z.number(), lapses: z.number(), misses: z.number(), solid: z.boolean(), rung: z.number(), state: z.number(), step: z.number() });
const Asked = z.object({ prompt: words.optional(), answer: words.optional(), why: words.optional(), body: Body.optional(), parts: z.array(Part).max(400).optional() });
const Said = z.object({ text: words.optional(), how: words.optional(), pick: z.array(z.number()).max(400).optional() });
const Judged = z.object({ outcome: Outcome.optional(), note: words.optional(), by: words.optional(), parts: z.array(z.object({ says: words, core: z.boolean(), got: z.enum(['yes', 'no', 'wrong']), idea: z.string().optional() })).max(400).optional(), diff: z.array(z.object({ text: words, is: z.enum(['same', 'missing', 'extra']) })).max(4000).optional() });
const Step = z.object({ say: words, svg: z.string().max(400_000).optional(), focus: z.object({ x: z.number(), y: z.number(), zoom: z.number() }).optional(), guess: z.object({ prompt: words, options: z.array(words).min(1).max(6), right: z.number().int().min(0) }).optional() });
const Lesson = z.discriminatedUnion('kind', [z.object({ kind: z.literal('steps'), steps: z.array(Step).max(40) }), z.object({ kind: z.literal('play'), html: z.string().max(600_000) }), z.object({ kind: z.literal('clip'), url: z.string().max(2000).regex(/^https:\/\//), from: z.number(), to: z.number() })]);
const Set = z.object({ kind: words, names: z.enum(['a', 'b']), ask: words, back: words, says: words, after: words, sort: words, spell: words, words: z.array(words).max(1000), place: words, members: z.array(z.looseObject({ id: z.string().regex(ID), a: words, b: words, also: z.array(words), script: words, say: words, note: words, like: z.union([words, z.array(words)]), section: words, scene: words })).max(2000) });
/** Pictures come with their own questions' answers in them, so what Anki said of them is only ever read by Scry. */
const Shape = z.array(z.object({ card: z.number(), id: z.number(), life: z.looseObject({}) })).max(400);

const madeBy = f('made_by', text(100), 'Who made it: “you”, “scry”, or “agent:” and the agent’s name.', 'you'), model = f('model', text(100), 'Which model wrote it, if one did.', ''), origin = f('origin', text(400), 'Where it came from, when it was brought from somewhere. It keeps the same thing from being brought twice.', '');
const created = f('created', time, 'When it was made.', 0, 'created_at'), updated = f('updated', time, 'When it last changed.', 0, 'updated_at');

export const TOPIC: Field[] = [
  f('id', id('t'), 'Its ID.'), f('title', text(300), 'What it is called.'), f('wish', text(20_000), 'What you asked for, in your own words.', ''), f('about', text(4000), 'What you will be able to do or explain.', ''),
  f('kind', one('subject', 'text', 'set', 'book'), '“subject”, “text” (to know by heart), “set” (all members of one kind) or “book”.', 'subject'),
  f('state', one('learning', 'queued', 'paused', 'making', 'failed'), '“learning”, “queued” (waiting its turn), “paused”, “making”, or “failed”.', 'queued'),
  f('keep', number(0.5, 0.99), 'How well to keep it: an idea comes back when the chance of recalling it falls to this.', 0.9), f('by', time, 'When you want to know it by.', 0), f('position', number(), 'Its place among your topics.', 0),
  f('ink', one(...INKS), 'Its color.', INKS[0]), f('note', text(2000), 'Why making it stopped, if it did.', ''), madeBy, origin, created, updated, f('archived', time, 'When it was put away, if it was.', 0, 'archived_at'),
  f('set', perhaps(Set), 'For a set: its members, and the sentences its questions are made from.', '', 'roster'), f('aimed', number(0, 1), 'The value of “keep” its days were last worked out for.', null, 'aimed'), f('x', number(), 'Where it lies on the map.', null), f('y', number(), 'Where it lies on the map.', null),
];
export const IDEA: Field[] = [
  f('id', id('i'), 'Its ID.'), f('topic', id('t'), 'The topic it is in.'), f('title', text(300), 'What it is called.'), f('claim', text(4000), 'The one thing worth knowing, as a sentence.', ''), f('why', text(4000), 'Why anyone would want to know it.', ''), f('text', text(100_000), 'The lesson in words.', ''),
  f('kind', one('concept', 'fact', 'word', 'line', 'symbol', 'place', 'number'), '“concept”, “fact”, “word”, “line” (of a text), “symbol”, “place” or “number”.', 'concept'), f('glyph', text(16), 'What is drawn while it has no picture.', ''), f('autoGlyph', yes, 'Whether its mark follows the title.', 0, 'auto_glyph'), f('picture', id('p'), 'Its picture.', null), f('scene', text(4000), 'What its picture should show.', ''),
  f('section', text(300), 'The part of the topic it belongs to.', ''), f('position', number(), 'Its place in the topic.', 0), f('taught', time, 'When you first met it.', 0, 'taught_at'), f('stale', time, 'When it should be looked up again, for facts that change.', 0, 'stale_at'), f('version', count, 'How often it has changed.', 1),
  madeBy, model, origin, created, updated, f('archived', time, 'When it was put away, if it was.', 0, 'archived_at'), f('original', some(1_500_000), 'What it was before it was brought here, word for word.', null, 'raw'),
];
export const MEMORY: Field[] = [
  f('s', number(0), 'Stability in days: how slowly it fades.'), f('f', number(0), 'The same for the part that fades fast.'), f('d', number(0, 20), 'Difficulty, from 1 to 10.'), f('state', count, '1: has never been solid. 2: has been.', 0), f('step', count, '1: comes back the next day, whatever the rest says.', 0),
  f('at', time, 'When you were last asked.'), f('due', time, 'When it comes back.'), f('reps', count, 'Answers that counted.', 0), f('lapses', count, 'How often you missed it after having known it.', 0), f('misses', count, 'Misses in a row just now.', 0), f('solid', yes, 'Recalled without help on a later day than you learned it.', 0),
  f('rung', number(1, 5), 'How hard the questions are, from 1 to 5.', 1), f('model', text(40), 'How it was worked out.', 'fsrs-7'), f('ours', yes, 'Worked out by Scry from your answers. If not, it came from somewhere else.', 0), f('from', perhaps(Memory), 'The memory it came with, if your answers here started from one.', '', 'held'),
];
export const LINK: Field[] = [f('to', id('i'), 'The other idea.', undefined, 'b'), f('how', one('needs', 'like'), '“needs”: the other comes first. “like”: the two are easily confused.'), madeBy, created];
export const QUESTION: Field[] = [
  f('id', id('q'), 'Its ID.'), f('rung', one(1, 2, 3, 4, 5), '1 choose, 2 with a cue, 3 from memory, 4 why or how, 5 use it somewhere new.', 3), f('prompt', text(4000), 'What is asked.'), f('answer', text(20_000), 'The right answer.'), f('parts', data(z.array(Part).max(400)), 'What a right answer has to say. “core” is what it cannot do without.', '[]'),
  f('why', text(4000), 'Shown after you answer.', ''), f('body', data(Body), 'How it is answered, with whatever that takes: the choices, the place, the line.'), f('media', perhaps(Media), 'A picture or sound that goes with it.', ''), f('state', one('ready', 'doubted', 'retired'), '“ready”, “doubted”, or “retired” (no longer asked).', 'ready'),
  f('asked', count, 'How often it has been asked.', 0), f('asked_last', time, 'When it was last asked.', 0, 'asked_at'), madeBy, model, origin, created, updated,
];
export const LESSON: Field[] = [f('id', id('l'), 'Its ID.'), f('purpose', one('teach', 'help'), '“teach” the first time, “help” after misses.', 'teach'), f('body', data(Lesson), '“steps” (drawings with words), “play” (something to try) or “clip” (part of a video).'), f('state', one('ready', 'broken', 'making'), '“ready”, or “broken” if it did not work.', 'ready'), madeBy, model, created];
export const CITE: Field[] = [f('source', id('s'), 'Where it is from.'), f('quote', text(20_000), 'What it says there, word for word.', ''), f('place', text(300), 'Page, chapter or minute.', '')];
export const MET: Field[] = [f('at', time, 'When.'), f('lesson', text(40), 'Which lesson, if it was a drawn one.', ''), f('help', yes, 'It was explained again after misses.', 0), f('took', count, 'How long, in milliseconds.', 0), f('asked', yes, 'You have been asked about it since.', 0)];
export const ANSWER: Field[] = [
  f('id', id('a'), 'Its ID.'), f('at', time, 'When.'), f('tz', text(60), 'Your time zone then.', ''), f('question', text(60), 'Which question.', ''), f('asked', data(Asked), 'The question as it was asked.', '{}'), f('reply', data(Said), 'What you said, chose or pointed to.', '{}'), f('outcome', one('right', 'close', 'miss'), '“right”, “close” or “miss”.'),
  f('judged', data(Judged), 'How it was judged, and by what.', '{}'), f('counts', yes, 'It changed the memory. The first answer of a day does.', 0), f('help', one(0, 1, 2), '1 after a hint, 2 on a second try.', 0), f('already', yes, 'You said you knew it before any lesson.', 0), f('void', yes, 'You took it back.', 0), f('was', data(Judged), 'The first judgment, if you overruled it.', null),
  f('because', text(20), 'Why it came up.', ''), f('expected', number(0, 1), 'The chance that you would recall it, just before.', null), f('took', count, 'How long, in milliseconds.', 0), f('via', text(100), 'Where you answered: “app”, “push”, “offline”, “agent:” and a name, or “import”.', 'app'), f('key', some(200), 'Sent by whoever answered, so that the same answer never counts twice.', null),
  f('before', data(Memory), 'The memory before.', null), f('after', data(Memory), 'The memory after.', null),
];
/** An answer can say something about several ideas: a spelled word about every letter. */
export const SAYS: Field[] = [f('idea', id('i'), 'About which idea.'), f('outcome', one('right', 'close', 'miss', 'void'), 'What it says about it.'), f('help', count, 'As above.', 0), f('already', yes, 'As above.', 0), f('counts', yes, 'It changed that idea’s memory.', 0), f('expected', number(0, 1), 'The chance of recalling that idea.', null)];
const url: Kind = { out: asIs, in: (v) => (typeof v === 'string' && (/^https?:\/\//i.test(v) || !v) ? v.slice(0, 4000) : '') };
export const SOURCE: Field[] = [
  f('id', id('s'), 'Its ID.'), f('topic', id('t'), 'The topic made from it.', null), f('kind', one('web', 'pdf', 'video', 'image', 'audio', 'text', 'highlight', 'book'), 'What it is.', 'text'), f('title', text(1000), 'What it is called.', ''), f('author', text(1000), 'Who made it.', ''), f('url', url, 'Where it is.', ''),
  f('text', text(1_800_000), 'What it says.', ''), f('note', text(20_000), 'A note about it.', ''), f('file', text(60), 'The file it was read from.', ''), origin, f('labels', perhaps(z.looseObject({})), 'Names found on a picture, and where.', ''), f('added', time, 'When it was added.', 0, 'added_at'),
];
export const HIGHLIGHT: Field[] = [f('key', some(200), 'Its number in Readwise.'), f('text', text(100_000), 'What you marked.'), f('note', text(100_000), 'What you wrote beside it.', ''), f('place', number(), 'How far into the book.', 0), f('at', time, 'When you marked it.', 0), f('used', time, 'When an idea was made from it.', 0, 'used_at')];
export const PICTURE: Field[] = [f('id', id('p'), 'Its ID, and the name of its files in pictures/.'), f('scene', text(4000), 'What it was asked to show.', ''), f('alt', text(4000), 'What it shows, in words.', ''), model, created];
export const FILE: Field[] = [f('id', id('f'), 'Its ID.'), f('name', text(300), 'What it was called.', ''), f('type', text(100), 'What kind of file it is.', ''), created];
export const COVERED: Field[] = [f('id', id('q'), 'Its ID.'), f('topic', id('t'), 'The topic it is for.'), origin, f('file', id('f'), 'The picture.'), f('title', text(1000), 'What it is called.', ''), f('note', text(100_000), 'What was written with it.', ''), f('section', text(300), 'The part of the topic.', ''), f('position', number(), 'Its place there.', 0), f('shapes', text(1_000_000), 'What covers what, in Anki’s words.'), f('cards', data(Shape), 'Each covered part with its reviews.'), f('raw', text(1_500_000), 'The note, word for word.', ''), f('at', time, 'When it was brought.', 0), f('read', time, 'When it was made into ideas.', 0, 'read_at')];
export const EVENT: Field[] = [f('at', time, 'When.'), f('actor', text(100), 'Who: “you”, “scry”, or “agent:” and its name.', 'you'), f('op', text(60), 'What kind of change.'), f('ref', text(60), 'What was changed.', ''), f('say', text(4000), 'The change in words.', ''), f('undone', time, 'When it was undone, if it was.', 0, 'undone_at')];
export const TALK: Field[] = [f('id', id('k'), 'Its ID.'), f('thread', id('k'), 'Which conversation.'), f('about', data(z.looseObject({}).nullable()), 'What was on the screen.', ''), f('who', one('you', 'scry'), 'Who said it.'), f('text', text(100_000), 'What was said.'), f('at', time, 'When.')];
export const PREFS: Field[] = [f('minutes', number(1, 240), 'Minutes a day.', 10), f('voice', text(60), 'The voice that reads aloud.', 'Ashley'), f('rate', number(0.25, 4), 'How fast it speaks.', 1), f('read_aloud', yes, 'Questions are read aloud.', 0), f('sound', yes, 'Sounds.', 1), f('touch', yes, 'Taps you can feel.', 1)];

type Row = Record<string, unknown>;
/** A row as it is written in the file. */
export const said = (fields: Field[], row: Row): Row => { const out: Row = {}; for (const { as, col, is } of fields) out[as] = is.out(row[col]); return out; };
/** What the file says as a row, or nothing if something it cannot do without is missing or wrong. */
export function heard(fields: Field[], v: unknown): Record<string, Cell> | null {
  if (!v || typeof v !== 'object') return null; const row: Record<string, Cell> = {};
  for (const { as, col, is, or } of fields) { const value = is.in((v as Row)[as]) ?? or; if (value === undefined) return null; row[col] = value; }
  return row;
}

// ── Moving in beside someone else ────────────────────────────────────────────

const GOOD = '0123456789abcdefghjkmnpqrstvwxyz', ANY = '0123456789abcdefghijklmnopqrstuvwxyz', INSIDE = /^(?:media\/(?:file|picture)\/)?([a-z]_[0-9a-z]{4,40})$/;
export type Move = (id: string) => string;
/**
 * New IDs for a library whose IDs are somebody else's here: every letter turned by a key that belongs to this person and this library. The same ID always
 * becomes the same new one, no two become one, and nothing has to be written down, so the same file twice is still brought once.
 */
export async function mover(owner: number, library: string): Promise<Move> {
  const key = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`move ${owner} ${library}`)));
  return (was) => { const tail = was.slice(2), good = [...tail].every((c) => GOOD.includes(c)); return was.slice(0, 2) + [...tail].map((c, i) => (good ? GOOD[GOOD.indexOf(c) ^ (key[i % 32]! & 31)] : ANY[(ANY.indexOf(c) + key[i % 32]!) % 36])).join(''); };
}
/** Everything that names an ID, however deep. Prose is never an ID and nothing else, so it stays as it is. */
export function moved<T>(v: T, to: Move): T {
  if (typeof v === 'string') { const m = INSIDE.exec(v); return (m ? v.slice(0, v.length - m[1]!.length) + to(m[1]!) : v) as T; }
  if (Array.isArray(v)) return v.map((x) => moved(x, to)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x, to)])) as T;
  return v;
}
