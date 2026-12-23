/** What the page says about something brought in. Plain functions, so that every case can be read in a test. */
import { nameIn, type Brought, type Came } from '../../shared/bring';

const DAY = 86_400_000, SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const many = (n: number) => n.toLocaleString('en-US');
export const some = (n: number, one: string, more = one + 's') => `${many(n)} ${n === 1 ? one : more}`;
const told = (n: number, unit: string) => `${SMALL[n] ?? many(n)} ${unit}${n === 1 ? '' : 's'}`;
/** "eight years", "seven months", "three weeks". Never more than it was. */
export function howLong(ms: number): string {
  const d = ms / DAY; if (d >= 365) return told(Math.floor(d / 365.25 + 0.01) || 1, 'year'); if (d >= 61) return told(Math.floor(d / 30.44), 'month'); if (d >= 14) return told(Math.floor(d / 7), 'week'); return '';
}

/** The number that stands in the picture, and the line that goes on from it. */
export interface Headline { n: number; says: string; /** One sentence more, when the line leaves something open. */ then: string; /** What the number counts. */ of: 'ideas' | 'things' }
export function headline(r: Brought): Headline {
  const count = (is: Came) => r.brought.find((b) => b.is === is)?.n ?? 0, here = count('here'), back = count('back'), newer = count('newer'), years = r.since ? howLong(r.at - r.since) : '', line = (n: number, says: string, then = '', of: Headline['of'] = 'ideas') => ({ n, says, then, of });
  if (r.undone) return line(r.ideas, r.kind === 'hard' ? 'Taken out again' : 'Taken out of your library', r.kind === 'hard' ? 'Your questions are as they were.' : 'Bring the same file again and all of it is back, as it was.');
  if (r.kind === 'hard') return r.looked.length ? line(r.looked.length, 'What makes these hard', count('questions') ? `${some(count('questions'), 'new question')} beside yours.` : '') : line(0, 'Nothing better came to mind', 'Your questions are as they were.');
  if (r.kind === 'readwise') { const n = count('marks'); return n ? line(n, `new ${n === 1 ? 'highlight' : 'highlights'}`, '', 'things') : line(0, 'Nothing new yet', 'Scry looks again every day.'); }
  if (r.ideas) return line(r.ideas, `${r.ideas === 1 ? 'idea' : 'ideas'}${r.kind === 'scry' ? ', and all you knew about them' : years ? `, with ${years} of reviews` : r.knows ? '' : ' to learn'}`, r.knows?.now ? `You know ${r.knows.now === r.knows.of && r.knows.of === r.ideas ? (r.ideas === 1 ? 'it' : 'all of them') : `${many(r.knows.now)} of them`} today.` : '');
  if (back) return line(back, `${back === 1 ? 'idea' : 'ideas'}, back in your library`, newer ? `${some(newer, 'review')} made since came with ${back === 1 ? 'it' : 'them'}.` : back === 1 ? 'It is as you left it.' : 'They are as you left them.');
  if (newer) return line(here, `${here === 1 ? 'idea' : 'ideas'} brought up to date`, `${some(newer, 'review')} made since last time.`);
  if (here) return line(here, here === 1 ? 'idea, and it was here already' : 'ideas, all here already', 'Nothing in it is new.');
  if (r.covered) return line(r.covered.n, r.covered.n === 1 ? 'picture with covered labels' : 'pictures with covered labels', 'There is nothing else in it to ask about.', 'things');
  if (r.pages.n) return line(r.pages.n, r.pages.n === 1 ? 'page of notes to learn from' : 'pages of notes to learn from', '', 'things');
  return line(0, 'There was nothing in it to ask about');
}
/** For someone who had gone on to something else by the time it arrived. */
export function arrived(r: Brought): string {
  const whole = (t: string) => t.charAt(0).toUpperCase() + t.slice(1), from = nameIn(r.name), { n, says } = headline(r);
  if (r.state === 'failed') return whole(`${['hard', 'covered', 'readwise'].includes(r.kind) ? r.name : from} did not come in`);
  if (r.kind === 'hard') return n ? 'Scry has looked over what you keep missing' : says; if (r.kind === 'readwise') return n ? `${many(n)} ${says} from Readwise` : 'Nothing new from Readwise';
  const back = r.brought.find((b) => b.is === 'back')?.n ?? 0, came = r.ideas || back; return came ? `${some(came, 'idea')} from ${r.kind === 'covered' ? r.name : from} ${came === 1 ? 'is' : 'are'} ${r.ideas ? 'here' : 'back'}` : whole(`${from} is in`);
}
