/** Cold answers: the questions go to someone who has not seen the lesson. Where a fair judge would mark their answer wrong, the question is unclear or its answer is. */
import { z } from 'zod';
import { away } from '../../shared/earth.ts';
import { judgeHere, shuffled } from '../../shared/judge.ts';
import type { Ctx } from '../env.ts';
import { decide, write } from '../models/openrouter.ts';
import type { Draft } from './ask.ts';

const ANSWER = `Answer each question from what you know. Each stands alone. Give the shortest complete answer, a few words where a few words do, one sentence where it asks why or how. Where there are choices, answer with the letter of the best one. For a place, answer with its longitude and latitude in degrees. For a number, give only the number, in the unit asked for. If a question could fairly be answered in quite different ways, answer the way most people who know the subject would. Return one answer for each question, in order.`;
const Answers = z.object({ answers: z.array(z.string()) });
const LETTERS = 'ABCDEF';

/** Kinds a reader can be tried on. Sketches, recitations and spelled words are made and checked by code. */
const tryable = (d: Draft) => ['recall', 'choose', 'estimate', 'place', 'order'].includes(d.body.kind) && d.media?.kind !== 'audio';
function put(d: Draft): Record<string, unknown> {
  const b = d.body;
  if (b.kind === 'choose') { const order = shuffled(b.options.length, d.prompt); return { question: d.prompt, choices: Object.fromEntries(order.map((k, i) => [LETTERS[i], b.options[k]!.text])) }; }
  if (b.kind === 'order') return { question: d.prompt, put_in_order: shuffled(b.items.length, d.prompt).map((k) => b.items[k]), answer_with: 'the items in order, separated by " > "' };
  if (b.kind === 'estimate') return { question: d.prompt, unit: b.unit };
  return { question: d.prompt };
}
/** Decided without a model where it can be: true, false, or null when somebody has to read it. */
function settled(d: Draft, said: string): boolean | null {
  const b = d.body;
  if (b.kind === 'choose') { const pick = LETTERS.indexOf(/\b([A-F])\b/.exec(said)?.[1] ?? '-'); return pick < 0 ? null : shuffled(b.options.length, d.prompt)[pick] === b.right; }
  if (b.kind === 'estimate') { const v = Number.parseFloat(said.replace(/,(?=\d{3}\b)/g, '').replace(/[^\d.\-]/g, '')); if (!Number.isFinite(v)) return null; return b.scale === 'log' ? v / b.value < 4 && b.value / v < 4 : Math.abs(v - b.value) <= Math.max(b.within * 2.5, Math.abs(b.value) * 0.1 * (b.scale === 'year' ? 0 : 1)); }
  if (b.kind === 'place') { const [x, y] = (said.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number); return x === undefined || y === undefined ? null : Math.min(away(b, [x, y]), Math.abs(x) <= 90 ? away(b, [y, x]) : Infinity) < b.within * 2.5; }
  if (b.kind === 'order') { const given = said.split(/\s*>\s*/); return given.length === b.items.length ? given.every((g, i) => g.trim().toLowerCase() === b.items[i]!.toLowerCase()) : null; }
  return judgeHere(d, { text: said, how: 'typed' })?.outcome === 'right' ? true : null;
}

const FAIR = { right: 'It means the same as correct_answer or conveys everything in must_convey, in any wording, or is another name for the same thing', wrong: 'It says something different from correct_answer, or leaves out what must_convey requires' };
async function attempt(ctx: Ctx, route: 'skim' | 'check', drafts: Draft[], passage: string): Promise<{ n: number; said: string }[]> {
  const { answers } = await write(ctx, route, ANSWER, JSON.stringify({ ...(passage ? { background: passage } : {}), questions: drafts.map((d, i) => ({ n: i + 1, ...put(d) })) }), Answers, { name: 'cold' });
  const failed: { n: number; said: string }[] = [], open: number[] = [];
  drafts.forEach((d, n) => { const said = answers[n]?.trim(); if (!said) return; const is = settled(d, said); if (is === false) failed.push({ n, said: d.body.kind === 'choose' ? d.body.options[shuffled(d.body.options.length, d.prompt)[LETTERS.indexOf(/\b([A-F])\b/.exec(said)![1]!)] ?? 0]!.text : said }); else if (is === null) open.push(n); });
  if (open.length) {
    const items = Object.fromEntries(open.map((n) => ['item_' + n, { question: drafts[n]!.prompt, correct_answer: drafts[n]!.answer, must_convey: drafts[n]!.parts.filter((p) => p.core).map((p) => p.says), given_answer: answers[n]!.slice(0, 600) }]));
    const judged = await decide(ctx, 'judge', items, Object.fromEntries(open.map((n) => ['item_' + n, { instructions: `Look only at item_${n}. Would a fair examiner who knows the subject accept given_answer as right for that question?`, criteria: FAIR }])));
    for (const n of open) { const j = judged['item_' + n]; if (j?.choice === 'wrong' && j.confidence >= 0.6) failed.push({ n, said: answers[n]! }); }
  }
  return failed.sort((a, b) => a.n - b.n);
}

/** Which of these a knowledgeable reader gets wrong, and what they said. A quick reader goes first; only what it misses is put to a better one, so a topic costs about a cent. */
export async function cold(ctx: Ctx, drafts: Draft[], passage = ''): Promise<{ n: number; said: string }[]> {
  const tried = drafts.map((d, n) => ({ d, n })).filter(({ d }) => tryable(d)); if (!tried.length) return [];
  const first = await attempt(ctx, 'skim', tried.map((t) => t.d), passage); if (!first.length) return [];
  const second = await attempt(ctx, 'check', first.map((f) => tried[f.n]!.d), passage);
  return second.map((f) => ({ n: tried[first[f.n]!.n]!.n, said: f.said }));
}
