/** Studying without looking: what works by ear, and how questions, results and lessons are put into spoken words. */
import { shuffled } from '../../shared/judge';
import { bare } from '../../shared/rich';
import type { Judgement, Lesson, Question, Reply, Step } from '../../shared/types';
import { chosen } from './commands';

/** Something to say, or a recording that belongs to a question. */
export type Line = string | { sound: string };

const ORDER = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'], COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const numeral = (n: number) => COUNT[n] ?? String(n);
export const count = (n: number, one: string) => `${numeral(n)} ${one}${n === 1 ? '' : 's'}`;
export const begins = (s: string) => s.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
/** Ends like a sentence, so the voice falls. */
const full = (s: string) => { const t = s.trim(); return !t || /[.!?…]["”’)]*$/.test(t) ? t : t.replace(/[\s,;:–—-]+$/, '') + '.'; };

/** A question that needs no eyes. Places, orders, drawings, numbers on a scale and anything with a picture wait for the screen. */
export const byEar = (q: Question | null): q is Question => !!q && ['recall', 'choose', 'recite', 'spell'].includes(q.body.kind) && (!q.media || q.media.kind === 'audio');
/** What is asked by itself after a lesson, when nothing better is planned. */
export const after = (s: Step): Question | null => (s.do !== 'learn' ? null : byEar(s.prove) ? s.prove : byEar(s.guess) ? s.guess : null);
/** Something new is only taught here if it can also be asked here. */
export const worksByEar = (s: Step) => (s.do === 'ask' ? byEar(s.question) : !!(s.text || told(s.lesson).length) && after(s) !== null);

/** The options in the order they are read out. Never the order they were written in. */
export const orderOf = (q: Question, key: string): number[] => (q.body.kind === 'choose' ? shuffled(q.body.options.length, q.id + key) : []);

/** A question as it is read out. */
export function question(q: Question, step: Pick<Step, 'key' | 'topic'>): Line[] {
  const { body, media } = q, prompt = full(q.prompt), sound: Line[] = !media ? [] : [media.src.startsWith('say:') ? media.src.slice(4) : { sound: media.src }];
  switch (body.kind) {
    case 'choose': {
      const all = orderOf(q, step.key).map((i) => body.options[i]!.text.trim());
      return [prompt, ...sound, ...(all.length === 2 && all.every((t) => t.split(/\s+/).length <= 3) ? [`${begins(all[0]!.replace(/[.?!]+$/, ''))}, or ${all[1]!.replace(/[.?!]+$/, '')}?`] : all.map((t, i) => `${ORDER[i]}: ${full(t)}`))];
    }
    // The line before is what the screen would show. A beginning has none, so it needs the name of the text.
    case 'recite': return body.before ? [full(body.before.split('\n').slice(-2).join('\n')), prompt] : [`${full(step.topic.title)} ${prompt}`];
    case 'spell': return [prompt, ...(body.units.length <= 8 && /^\p{L}+$/u.test(body.units.map((u) => u.unit).join('')) ? [`${body.units.map((u) => u.unit.toUpperCase()).join(', ')}.`] : [])];
    default: return [prompt, ...sound];
  }
}
/** Match the sentence to the line being read, including its ordinal. One short choice can be part of another. */
export function readingQuestion(q: Question, step: Pick<Step, 'key' | 'topic'>, saying: string | null) {
  const active: number[] = [];
  if (!saying) return { active, extra: '' };
  const lines = question(q, step), words = bare(saying);
  const at = lines.findIndex((line) => typeof line === 'string' && (line.includes(saying) || (words && bare(line).includes(words))));
  // Choices follow the prompt and optional recording. Two short choices share a single line.
  const first = q.media ? 2 : 1;
  if (q.body.kind === 'choose' && at >= first) {
    if (lines.length === first + 1) active.push(0, 1);
    else active.push(at - first);
  }
  return { active, extra: at < 0 ? saying : '' };
}
/** What they said, as an answer. null when a choice is still needed. `heard`: which one somebody understood, by its place, or null when it was not clear to them either. */
export function reply(q: Question, key: string, said: string, heard?: number | null): Reply | null {
  if (q.body.kind !== 'choose') return { text: said, how: 'spoken' };
  const order = orderOf(q, key), { options } = q.body, place = heard === undefined ? chosen(order.map((i) => options[i]!.text), said) : heard; if (place === null || order[place] === undefined) return null;
  return { text: options[order[place]!]!.text, how: 'spoken', pick: [order[place]!] };
}
/** Asked again when it is not clear which they chose. */
export const which = (q: Question): string => (q.body.kind === 'choose' && q.body.options.length > 2 ? `${ORDER.slice(0, q.body.options.length - 1).map((o, i) => (i ? o.toLowerCase() : o)).join(', ')} or ${ORDER[q.body.options.length - 1]!.toLowerCase()}?` : 'Which one?');

/** The answer itself, as it would be said. */
export function answer(q: Question, key: string): string {
  const { body } = q;
  if (body.kind === 'choose') { const place = orderOf(q, key).indexOf(body.right), text = full(body.options[body.right]!.text); return body.options.length > 2 ? `${ORDER[place]}: ${text}` : begins(text); }
  if (body.kind === 'recite') return full(body.line);
  if (body.kind === 'spell') return `${body.units.map((u) => u.says).join(', ')}.`;
  return begins(full(q.answer));
}
/** What is said again and again, and what has to be said when nothing can be fetched any more. They are recorded before they are needed. */
export const OFFLINE = ['You are offline.', 'I’ll go on when you are back.'], SLOW = ['The connection is too slow.', 'I’ll go on when it is better.'], AGAIN = 'I didn’t catch that.', THERE = 'Are you still there?', MOMENT = 'Let me see.';
export const ALWAYS = ['Right.', 'Not yet.', 'Close.', 'Right, with a hint.', MOMENT, AGAIN, THERE, ...OFFLINE, ...SLOW];
/** How it went, then what was missing. One or two short sentences: they are walking, and the next question is waiting. */
export function verdict(judged: Judgement, given: Reply, help: number): string | null {
  if (given.how === 'gave_up') return null;
  if (judged.outcome === 'right') return 'Right.';
  return judged.outcome === 'close' ? (help && judged.parts.every((p) => p.got === 'yes') ? 'Right, with a hint.' : 'Close.') : 'Not yet.';
}
export function missing(q: Question, judged: Judgement, given: Reply, key: string, note = ''): string[] {
  if (judged.outcome === 'right') return [];
  const lost = judged.parts.filter((p) => p.got !== 'yes'), words = note || (judged.by !== 'model' ? judged.note : ''), parts = ['recall', 'draw'].includes(q.body.kind) ? lost.slice(0, 2).map((p) => p.says) : [];
  if (given.how !== 'gave_up' && judged.outcome === 'close') return !lost.length ? [] : words ? [full(words)] : parts.length ? [full(`What was missing: ${parts.join(', and ')}`)] : [answer(q, key)];
  return [...(words && given.how !== 'gave_up' ? [full(words)] : []), answer(q, key)];
}

/** The words of a drawn lesson, a step at a time. A lesson that is only something to look at has none. */
export const told = (l: Lesson | null): { say: string; focus: { x: number; y: number; zoom: number } | null }[] => (l?.body.kind === 'steps' ? l.body.steps.filter((x) => x.say.trim()).map((x) => ({ say: x.say, focus: x.focus ?? null })) : []);
export const lesson = (s: Extract<Step, { do: 'learn' }>) => { const steps = told(s.lesson); return steps.length ? steps : s.text.split(/\n{2,}/).filter((x) => x.trim()).map((say) => ({ say, focus: null })); };
