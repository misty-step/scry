import { plain, slips } from '../../shared/judge.ts';
import type { Body, LessonStep, Part } from '../../shared/types.ts';

export interface Checked { prompt: string; answer: string; parts: Part[]; rung: number; body: Body }
type Idea = { title: string; claim: string; text: string };

const words = (s: string) => plain(s).split(' ').filter(Boolean);
/** Words too common to give anything away. */
const SMALL = new Set('a an the of to in on at by for from with and or but as is are was were be been it its this that these those than then so not no do does did has have had can will would which what who whom whose when where why how one two three more most less very own each other some any all only just about into over under between when while your you they them their he she his her we our us i el la los las un una de del en y o que es son por para con se su al lo le les des et ou est dans der die das ein eine und oder ist im zu'.split(' '));
const telling = (s: string) => words(s).filter((w) => !SMALL.has(w) && (w.length > 2 || /\d/.test(w)));
/** The same word in another ending: scatter, scatters, scattering. */
const kin = (a: string, b: string) => { if (a === b || (a.length > 3 && a + 's' === b) || (b.length > 3 && b + 's' === a)) return true; const n = Math.min(a.length, b.length); let k = 0; while (k < n && a[k] === b[k]) k++; return k >= 5 && k >= Math.max(a.length, b.length) * 0.62; };

const ASK = 'why|how|what|when|where|who|whom|whose|which';
/** "…, and why does it…": a second question hanging on the first. Two words that share one verb ("when and how it begins") are one. */
const JOINED = [
  new RegExp(`(?<!\\b(?:${ASK}))[\\s,;]+(?:and|or|but)\\s+(?:(?:therefore|then|so|thus|hence|if so),?\\s+)?(?:only that\\b|(?:(?:for|in|by|to|from|with|at|on|of|through)\\s+)?(?:${ASK})\\b|(?:does|do|did|is|are|was|were|has|have|had|can|could|should|would|will)\\s+(?:it|its|they|he|she|the|this|that|these|we|you)\\b)`, 'i'),
  /[\s,;]+[ye]\s+(?:por qu[eé]|cómo|qué|cuál|cuándo|dónde|quién|como|quando|onde|quem|perch[eé]|cosa|quale|dove|chi)\s/iu,
  /[\s,;]+et\s+(?:pourquoi|comment|quel(?:le)?s?|quand|où|qui|que)\s/iu,
  /[\s,;]+und\s+(?:warum|wie|was|wann|wo|wer|welche[rsnm]?)\s/iu,
];
const LESSON = /\b(?:the|this|that) (?:text|passage(?! of)|lesson|excerpt|snippet)\b|\b(?:the|this|that) (?:article|paragraph|material|reading|card|note)(?= (?:says?|states?|mentions?|describes?|explains?|gives?|calls?|provided|given|above|below)\b|[?.,]|$)|\b(?:mentioned|described|discussed|stated|shown|listed) (?:above|below|earlier|in the)\b|\bel (?:texto|pasaje|artículo)\b|\ble (?:texte|passage)\b|\bder (?:text|artikel)\b/i;
/** “The passage”, said to someone who has none before them. Not when a passage is what the idea is about. */
const leansOn = (asks: string, idea?: Idea) => { const at = LESSON.exec(asks)?.[0], thing = at && words(at).at(-1)!; return !!thing && !(idea && words(`${idea.title} ${idea.claim}`).some((w) => kin(w, thing))); };
const ACCORDING = /\b(?:according to|as stated by|in the words of) (?:the|this|that|an?)\b|\bsegún el (?:texto|autor|artículo)\b|\bselon (?:le texte|l['’]auteur|l['’]article)\b|\blaut (?:dem )?(?:text|artikel)\b/i;
const YESNO = /^(?:is|are|was|were|does|do|did|can|could|will|would|should|has|have|had|may|might|must|true or false|est-ce que|ist|sind|kann|hat)\b[^?]*\?*$/i;
const VERDICT = /^(?:right|wrong|correct|incorrect|yes|no|true|false|not quite|exactly|sí|si|correcto|incorrecto|vrai|faux|oui|non|richtig|falsch|ja|nein|certo|errado|giusto|sbagliato)\b[\s.,:;!—–-]/iu;
const EITHER = /\b(?:either\b.*\bor|entweder\b.*\boder|soit\b.*\bsoit)\b/is;
const CATCHALL = /^(?:all|none|both|neither|any) of (?:the above|these|them|those)\b|^(?:both|neither) (?:a|b|of)\b/i;

/** The handle of a scale waits in the middle. Where that counts as right, a touch is an answer. A percentage has no other scale. */
export function inMiddle({ value, low, high, within, scale, unit }: Extract<Body, { kind: 'estimate' }>): boolean {
  if (unit === '%' && low === 0 && high === 100) return false;
  if (scale === 'log' && low > 0 && value > 0) { const off = Math.sqrt(low * high) / value; return Math.max(off, 1 / off) <= 1 + within / value; }
  return Math.abs((low + high) / 2 - value) <= within;
}

/**
 * What is wrong with a question, in words for whoever wrote it. Code only: no model, no cost. Empty means fine.
 * It cannot know whether a question is good or true; it catches what is always wrong. See `cold.ts` for the rest.
 */
export function doubtsAbout(question: Checked, idea?: Idea): string[] {
  const { prompt, answer, parts, rung, body } = question, out: string[] = [], say = (s: string) => { out.push(s); };
  const asks = prompt.trim(), said = asks.split(/(?<=[.!?…:])\s+/).filter(Boolean), marks = (asks.match(/\?/g) ?? []).length;
  /** The sentence that asks. What comes before it sets the scene. */
  const last = said.at(-1) ?? asks;
  const exact = body.kind === 'recite' || body.kind === 'spell';

  if (!exact) {
    if (marks > 1 || JOINED.some((r) => r.test(last))) say('It asks two things at once. Ask one; make the other a question of its own.');
    if (ACCORDING.test(asks) || leansOn(asks, idea)) say('It leans on the lesson (“the text”, “according to the…”). Ask about the thing itself, so it makes sense to someone who never saw the lesson.');
    if (body.kind !== 'choose' && YESNO.test(last)) say('It can be answered yes or no, so a guess is right half the time. Ask what, why or how.');
    if (/^(?:yes|no|true|false|sí|oui|non|ja|nein)[.!]?$/i.test(answer.trim())) say('Its answer is only yes or no. Ask for the thing itself.');
    if (/\b(?:starts?|begins?|beginning|starting) with (?:the letter )?["“']?\w\b/i.test(asks) && body.kind !== 'choose') say('It gives the first letter of its answer. Give a cue about the meaning instead.');
    if (said.length === 1 && /^(?:what|why|how|who|where|when|which)\b.{0,24}\b(?:this|these)\b(?! (?:day|week|year|century|kind|sort|type|way))/i.test(asks) && asks.length < 60) say('It says “this” without saying what. Name the thing it is about.');
  }

  const leak = leaks(rung >= 4 && !EITHER.test(asks) ? last : asks, last, body, answer); if (leak) say(leak);
  if (idea && body.kind === 'recall' && rung >= 3 && words(asks).length > 3 && plain(asks).includes(plain(idea.claim))) say('It states the whole idea before asking about it.');

  switch (body.kind) {
    case 'choose': {
      const right = body.options[body.right], others = body.options.filter((_, i) => i !== body.right);
      if (!right) { say(`The right choice is number ${body.right}, but there are only ${body.options.length}, counted from 0.`); break; }
      const long = Math.max(...others.map((o) => o.text.length)), size = right.text.length;
      if (size > long * 1.3 + 6) say('The right choice is clearly the longest, which gives it away. Make them all about the same length.');
      else if (others.length > 1 && [/\d/, /[(),;:]/, /\b(?:because|which|so that|by|porque|weil|parce que)\b/i].some((r) => r.test(right.text) && !others.some((o) => r.test(o.text))) && size > long * 1.12 + 3) say('The right choice is the most detailed, which gives it away. Give the others as much detail, or this one less.');
      const texts = body.options.map((o) => plain(o.text)), clash = texts.some((t, i) => texts.some((u, j) => i < j && (t === u || (Math.min(t.length, u.length) > 3 && (` ${t} `.includes(` ${u} `) || ` ${u} `.includes(` ${t} `))))));
      if (clash) say('Two of the choices overlap: one contains or repeats the other. Each must be clearly a different answer.');
      if (body.options.some((o) => CATCHALL.test(o.text.trim()))) say('“All of these” or “none of these” tests test-taking. Use another thing people really mix it up with.');
      if (body.options.some((o) => VERDICT.test(o.note.trim() + ' '))) say('A note begins with a verdict such as “Right” or “Wrong”. The screen already shows that: say why, or what that choice really is.');
      break;
    }
    case 'order': {
      const items = body.items.map(plain);
      if (items.length < 3) say('A sequence needs at least three steps, or it is a coin toss.');
      if (new Set(items).size < items.length) say('Two steps are the same.');
      if (body.items.some((i) => /^\s*(?:\d+[.):]|step \d|first\b|firstly|then\b|next\b|finally|lastly|primero|luego|después|finalmente|zuerst|dann|enfin|puis)/i.test(i))) say('A step says where it goes (“first”, “then”, “3.”). Take that out: the order is what is asked.');
      break;
    }
    case 'estimate': {
      if (!(body.low < body.high)) say('The scale runs backwards: `low` must be less than `high`.');
      else if (body.value <= body.low || body.value >= body.high) say(`The value ${body.value} is not inside its scale, ${body.low} to ${body.high}.`);
      if (body.scale === 'log' && body.low <= 0) say('A log scale cannot start at zero or below.');
      if (!(body.within > 0)) say('Say how far off still counts as right: `within` must be more than 0.');
      else if (body.scale !== 'year' && body.within < Math.abs(body.value) * 0.0005) say(`Only ${body.value} itself would count as right. \`within\` is how far off still counts, in the same unit: make it larger.`);
      else if (body.low < body.high && body.scale !== 'log' && body.within * 2 > (body.high - body.low) * 0.5) say('Half the scale counts as right, so any guess will do. Make `within` smaller or the scale wider.');
      else if (body.low < body.value && body.value < body.high && inMiddle(body)) say('The answer lies in the middle of its scale, where the handle waits, so a touch would be right. Move `low` or `high`.');
      break;
    }
    case 'place': {
      const [x, y] = body.at, world = body.on === 'world';
      if (world ? Math.abs(x) > 180 || Math.abs(y) > 90 : x < 0 || x > 1 || y < 0 || y > 1) say(world ? 'Its position is not on the map. Give [longitude, latitude].' : 'Its position is outside the picture. Give shares of its width and height, 0 to 1.');
      if (!(body.within > 0) || (world ? body.within > 3000 : body.within > 0.35)) say('The area that counts as right is empty or far too large.');
      break;
    }
    case 'recite': if (!body.line.trim()) say('There is no line to say.'); break;
    case 'spell': {
      if (!body.units.length || plain(body.units.map((u) => u.unit).join('')).replace(/ /g, '') !== plain(body.word).replace(/ /g, '')) say(`Its pieces do not spell “${body.word}”.`);
      break;
    }
    case 'draw': if (!body.expect.trim()) say('Say what a right drawing must show, or it cannot be judged.'); break;
    case 'recall': {
      const n = words(answer).length; if (rung <= 3 && idea?.text && !taught(asks, [answer, ...body.accept], idea)) say(`Its answer (“${answer}”) is never taught: the lesson does not say it. Ask for something the lesson does say.`);
      if (rung <= 3 && n > 12) say(`An answer of ${n} words is too long for this rung. Ask for a name or a short phrase, or move it to rung 4.`);
      else if (n > 45) say(`An answer of ${n} words is too much to recall and too much to judge. Ask for less.`);
    }
  }

  if (body.kind === 'recall' || body.kind === 'draw') {
    if (parts.length && !parts.some((p) => p.core)) say('No part is marked as essential, so nothing decides whether an answer is right. Mark at least one `core`.');
    if (parts.filter((p) => p.core).length > 3) say('It needs more than three things in one answer. Split it.');
    if (parts.length && !parts.some((p) => telling(p.says).length || /\d/.test(p.says) || !/\p{Script=Latin}/u.test(p.says)) && rung >= 3) say('Its parts say nothing that could be checked.');
  }
  return out;
}

/**
 * Is a name or a term, by any of its names, somewhere in what they were shown? A longer answer may put the lesson's thought in other words.
 * What the question says itself is no sign that it was taught. Only told for Latin letters, where endings can be seen past, and of a lesson: a line or two is a note, not a lesson.
 */
function taught(prompt: string, [answer = '', ...accept]: string[], idea: Idea): boolean {
  const name = words(answer.replace(/^(?:an?|the|el|la|los|las|le|les|l['’]|der|die|das)\s+/i, '')); if (!name.length || name.length > 3 || /\d/.test(answer) || /[^\p{Script=Latin}\p{P}\p{Z}\p{S}]/u.test(answer)) return true;
  const shown = words(`${idea.title} ${idea.claim} ${idea.text}`), asked = words(prompt); if (words(idea.text).length < 12) return true;
  const among = (list: string[], w: string) => list.some((x) => x === w || kin(x, w) || (w.length > 4 && x.startsWith(w.slice(0, -1))));
  return [answer, ...accept].some((n, i) => { const key = telling(n).filter((w) => !among(asked, w)); return key.length ? key.some((w) => among(shown, w)) : i === 0; });
}

/** What is asked for soon after an idea is taught, by name: something the lesson must have said. */
export interface Asked { prompt: string; answer: string; accept: string[] }
export const askedSoon = (questions: { rung: number; prompt: string; answer: string; body?: Body | null }[]): Asked[] => questions.flatMap((q) => (q.rung <= 3 && (q.body?.kind ?? 'recall') === 'recall' ? [{ prompt: q.prompt, answer: q.answer, accept: q.body?.kind === 'recall' ? q.body.accept : [] }] : []));
/** Drawn steps are shown in place of what is written about an idea, so what only the text says was never taught. These are the questions they leave out. */
export const unsaid = (asked: Asked[], title: string, steps: LessonStep[]) => { const text = steps.map((s) => `${s.say} ${[...(s.svg ?? '').matchAll(/>([^<>]+)</g)].map((m) => m[1]).join(' ')}`).join(' '); return asked.filter((q) => !taught(q.prompt, [q.answer, ...q.accept], { title, claim: '', text })); };

/** How much of two sayings is the same, by their telling words: of the longer one, or of the shorter. */
function shared(a: string, b: string, of: 'longer' | 'shorter'): number {
  const x = new Set(telling(a)), y = new Set(telling(b)), [less, more] = x.size <= y.size ? [x, y] : [y, x]; if (!less.size) return 0;
  return [...less].filter((w) => [...more].some((o) => kin(o, w))).length / (of === 'longer' ? more.size : less.size);
}
/** A question as two of them are compared. */
export interface Asks { prompt: string; answer: string }
/** Nearly the same question, by its words: the same scene and much the same answer, or the very same short answer to nearly half the same words. */
export function same(a: Asks, b: Asks): boolean {
  const asks = shared(a.prompt, b.prompt, 'longer'), short = words(a.answer).length <= 4 && (plain(a.answer) === plain(b.answer) || shared(a.answer, b.answer, 'longer') === 1);
  return plain(a.prompt) === plain(b.prompt) || (asks >= 0.55 && shared(a.answer, b.answer, 'shorter') >= 0.4) || (asks >= 0.4 && short);
}
/** The few that share most words with it. */
export const nearest = <T extends Asks>(q: Asks, others: T[], n: number): T[] => { const all = (x: Asks) => `${x.prompt} ${x.answer}`; return others.map((o) => ({ o, s: shared(all(q), all(o), 'longer') })).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.o); };

/** Does the question carry its own answer? Judged on the telling words only. A scene may name things; the sentence that asks may not hand one over. */
function leaks(prompt: string, last: string, body: Body, answer: string): string | null {
  if (body.kind !== 'recall' && body.kind !== 'choose' && body.kind !== 'estimate') return null;
  const asked = telling(prompt), has = (w: string) => asked.some((a) => a === w || kin(a, w) || (w.length > 6 && slips(a, w) === 1));
  if (body.kind === 'estimate') { const n = String(body.value); return body.unit !== 'year' && n.length > 1 && (prompt.match(/\d[\d.,]*/g) ?? []).some((d) => d.replace(/[.,]$/, '').replace(/,/g, '') === n) ? 'The number asked for is in the question.' : null; }
  if (body.kind === 'choose') {
    const right = body.options[body.right]?.text ?? '', others = body.options.filter((_, i) => i !== body.right).flatMap((o) => telling(o.text));
    const only = telling(right).find((w) => w.length > 3 && !others.some((o) => kin(o, w)) && has(w));
    return only ? `The question uses “${only}”, which only the right choice has.` : null;
  }
  // "Which of the two bolts…", "In class, who decides when a child stops?": the answer has to be one of the things or people named. But "Which is harder, X or Y?" is a coin toss.
  const offered = /\b(?:or|oder|ou|o)\b/i.test(last) || EITHER.test(prompt);
  if ((!offered && /^(?:which|cuál|quel|quelle|welche[rs]?|qual)\b/i.test(last)) || /^(?:(?:when|where|while|if|in|at|on|during|after|before)\b[^?]*,\s*)?who\b/i.test(last)) return null;
  // In "three years" the number is what is asked for, however small.
  const few = (w: string) => /^(?:one|two|three)$/.test(w), key = words(answer).filter((w) => few(w) || telling(w).length); if (!key.length) return null;
  const given = key.filter((w) => has(w) || (few(w) && words(prompt).includes(w)));
  // A short answer is a name or a term. A sentence naturally shares some words with what it answers.
  return given.length >= (offered ? Math.ceil(key.length / 2) : key.length <= 2 ? key.length : Math.ceil(key.length * (key.length <= 4 ? 0.67 : 0.8))) ? `The answer, or its key word (“${given.join(' ')}”), is in the question.${offered ? ' Ask for it without naming it, or make it a choice of three.' : ''}` : null;
}
