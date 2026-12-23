/** Counting what comes along and what does not, and saying it so that someone can check it against what they had. */
import type { Brought, Came } from '../../shared/bring.ts';
import { clip } from './plain.ts';

export type Why = 'silent' | 'blank' | 'drawn' | 'unseen' | 'picture_answer' | 'extra_media' | 'back_media' | 'script' | 'web' | 'formula' | 'filter' | 'covered' | 'template' | 'missing' | 'heavy' | 'format' | 'removed' | 'changed' | 'row' | 'unread' | 'replaced' | 'nameless';
export interface Tally {
  notes: number; ideas: number; questions: number; reviews: number; media: number; pictures: number; tagged: number;
  /** Ideas that were here already, those of them that had been taken out and came back, and reviews made since that joined them. */ already: number; back: number; newer: number;
  /** Due dates kept to the day, those that were overdue, and over how many days they are spread. */ kept: number; overdue: number; days: number;
  /** When the oldest review was made. */ since: number;
  /** Put away in Anki, so put away here. */ away: number; sources: number; topics: number; lessons: number; files: number;
  lost: Partial<Record<Why, { n: number; examples: string[] }>>;
}
export const none = (): Tally => ({ notes: 0, ideas: 0, questions: 0, reviews: 0, media: 0, pictures: 0, tagged: 0, already: 0, back: 0, newer: 0, kept: 0, overdue: 0, days: 0, since: 0, away: 0, sources: 0, topics: 0, lessons: 0, files: 0, lost: {} });
export function lose(t: Tally, why: Why, what: string, n = 1): void { const l = (t.lost[why] ??= { n: 0, examples: [] }), one = clip(what, 80); l.n += n; if (one && l.examples.length < 5 && !l.examples.includes(one)) l.examples.push(one); }

export const reviewed = (t: Tally, at: number): void => { if (at > 0 && (!t.since || at < t.since)) t.since = at; };

const S = (n: number, one: string, more: string) => (n === 1 ? one : more);
const LOST: Record<Why, (n: number) => string> = {
  silent: (n) => S(n, 'note has nothing on its answer side', 'notes have nothing on their answer side'),
  blank: (n) => S(n, 'card has no question left once its answer is hidden', 'cards have no question left once the answer is hidden'),
  drawn: (n) => S(n, 'card is drawn by a script, which Scry does not run', 'cards are drawn by a script, which Scry does not run'),
  unseen: (n) => S(n, 'card asks about a picture or sound that was not in the file', 'cards ask about a picture or sound that was not in the file'),
  picture_answer: (n) => S(n, 'card is answered with only a picture or a sound. Scry needs words to judge by', 'cards are answered with only a picture or a sound. Scry needs words to judge by'),
  covered: (n) => S(n, 'picture has its labels covered, and its answers are inside the picture', 'pictures have their labels covered, and their answers are inside the pictures'),
  back_media: (n) => S(n, 'question has a picture or sound on its answer side. It is kept with the idea', 'questions have pictures or sounds on their answer side. They are kept with the ideas'),
  extra_media: (n) => S(n, 'question had more than one picture or sound. It shows the first', 'questions had more than one picture or sound. They show the first'),
  missing: (n) => S(n, 'picture or sound was not in the file', 'pictures and sounds were not in the file'),
  heavy: (n) => S(n, 'file is over 25 MB', 'files are over 25 MB'),
  format: (n) => S(n, 'file is a video, or of a kind that cannot be shown safely', 'files are videos, or of a kind that cannot be shown safely'),
  web: (n) => S(n, 'card uses something from another website. It was not fetched', 'cards use something from other websites. Nothing was fetched'),
  script: (n) => S(n, 'card has a script in it. Its words came, the script did not', 'cards have scripts in them. Their words came, the scripts did not'),
  formula: (n) => S(n, 'formula could not be put in plain signs. It is as you typed it', 'formulas could not be put in plain signs. They are as you typed them'),
  filter: (n) => S(n, 'card uses an add-on’s filter. Its text came as it is', 'cards use an add-on’s filter. Their text came as it is'),
  template: (n) => S(n, 'card has lost its card type', 'cards have lost their card type'),
  changed: (n) => S(n, 'note has changed in Anki since last time. Scry kept its own version', 'notes have changed in Anki since last time. Scry kept its own versions'),
  removed: (n) => S(n, 'idea you had deleted here stays deleted', 'ideas you had deleted here stay deleted'),
  row: (n) => S(n, 'line has a question or an answer missing', 'lines have a question or an answer missing'),
  replaced: (n) => S(n, 'question had been replaced by a newer one', 'questions had been replaced by newer ones'),
  unread: (n) => S(n, 'file could not be read', 'files could not be read'),
  nameless: (n) => S(n, 'covered part has nothing under it that Scry could make out', 'covered parts have nothing under them that Scry could make out'),
};
/** Most important first: what cannot be studied, then what looks different, then what is only worth knowing. */
const ORDER: Why[] = ['covered', 'nameless', 'picture_answer', 'silent', 'blank', 'unseen', 'drawn', 'template', 'row', 'unread', 'missing', 'back_media', 'extra_media', 'format', 'heavy', 'web', 'formula', 'script', 'filter', 'changed', 'removed', 'replaced'];

export const leftOut = (t: Tally, waits = false): Brought['left'] => ORDER.flatMap((w) => { const l = t.lost[w]; return l?.n ? [{ say: LOST[w](l.n), n: l.n, examples: l.examples, ...(w === 'covered' && waits ? { waits: true as const } : {}) }] : []; });
export function broughtIn(t: Tally, kind: string): Brought['brought'] {
  const anki = kind === 'anki', line = (is: Came, n: number, one: string, more = one + 's') => (n ? [{ say: S(n, one, more), n, is }] : []);
  if (kind === 'readwise') return [...line('marks', t.newer, 'new highlight'), ...line('sources', t.sources, 'book or article with something new in it', 'books and articles with something new in them')];
  if (kind === 'hard') return [...line('ideas', t.ideas, 'idea looked over', 'ideas looked over'), ...line('questions', t.questions, 'new question, beside yours', 'new questions, beside yours')];
  if (kind === 'scry') return [...line('ideas', t.ideas, 'idea'), ...line('topics', t.topics, 'topic'), ...line('questions', t.questions, 'question'), ...line('lessons', t.lessons, 'lesson'), ...line('reviews', t.reviews, 'answer you have given', 'answers you have given'), ...line('sources', t.sources, 'source'), ...line('marks', t.newer, 'highlight'), ...line('media', t.files, 'picture or file', 'pictures and files'), ...line('here', t.already, 'idea was here already', 'ideas were here already')];
  return [
    ...(anki ? line('ideas', t.ideas, 'note, now an idea', 'notes, each now an idea') : kind === 'covered' ? line('ideas', t.ideas, 'covered part, now an idea', 'covered parts, each now an idea') : line('ideas', t.ideas, 'idea')), ...(anki ? line('questions', t.questions, 'card, now a question', 'cards, now questions') : line('questions', t.questions, 'question')),
    ...line('reviews', t.reviews, 'past review'), ...line('due', t.kept, 'due date, kept to the day', 'due dates, kept to the day'),
    ...line('overdue', t.overdue, 'was overdue. It comes back first', t.days > 1 ? `were overdue. They come back over the next ${t.days} days` : 'were overdue. They come back first'),
    ...line('away', t.away, 'was suspended, so it is put away', 'were suspended, so they are put away'), ...(kind === 'covered' ? line('media', t.media, 'picture read', 'pictures read') : line('media', t.media, 'picture or sound', 'pictures and sounds')), ...line('sources', t.sources, 'page of notes, kept to learn from', 'pages of notes, kept to learn from'),
    ...line('back', t.back, 'is back, as it was', 'are back, as they were'), ...line('here', Math.max(0, t.already - t.back), 'was here already', 'were here already'), ...line('newer', t.newer, 'review made since last time', 'reviews made since last time'),
  ];
}
