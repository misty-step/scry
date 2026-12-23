/** A question as words that can be changed one by one, and what to send when they were. The server keeps the answer and what it is checked against in step where it can. */
import type { Body, Part, Question } from '../../shared/types';

export type Fields = Record<string, string>;
type Changes = { prompt?: string; answer?: string; why?: string; parts?: Part[]; body?: Body };

const NUMBER = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
/** How it is asked, in words. */
export function kindOf(q: Pick<Question, 'body' | 'rung'>): string {
  const b = q.body;
  return b.kind === 'choose' ? `Choose one of ${NUMBER[b.options.length] ?? b.options.length}` : b.kind === 'order' ? 'Put in order' : b.kind === 'place' ? 'Point to it' : b.kind === 'recite' ? 'Word for word' : b.kind === 'spell' ? 'Spell it' : b.kind === 'estimate' ? 'Estimate' : b.kind === 'draw' ? 'Draw it' : b.long ? 'Explain it' : 'From memory';
}
/** What a right answer has to say, when that is more than the answer itself. */
export const partsOf = (q: Pick<Question, 'parts' | 'answer'>): Part[] => (q.parts.length === 1 && q.parts[0]!.says === q.answer.slice(0, 240) ? [] : q.parts);
const joint = (items: string[], answer: string) => [', ', '; ', ' → ', '\n', ' – ', ' > '].find((s) => items.join(s) === answer);
const figure = (n: number) => String(n);
/** The answer with its number changed, written the way it was: 1,066 or 1066. */
const renumber = (answer: string, from: number, to: number) => answer.replace(/\d[\d,]*(?:\.\d+)?/g, (t) => (Number(t.replace(/,/g, '')) !== from ? t : t.includes(',') ? to.toLocaleString('en-US') : figure(to)));

/** Its words by name. `o0`… are choices or steps, `p0`… what a right answer has to say; an empty one at the end takes another. */
export function fieldsOf(q: Question): Fields {
  const b = q.body, f: Fields = { prompt: q.prompt, why: q.why };
  if (b.kind === 'choose') { b.options.forEach((o, n) => { f[`o${n}`] = o.text; f[`n${n}`] = o.note; }); f.right = figure(b.right); return f; }
  if (b.kind === 'order') { b.items.forEach((t, n) => { f[`o${n}`] = t; }); if (joint(b.items, q.answer) === undefined) f.answer = q.answer; return f; }
  if (b.kind === 'spell') return f;
  f.answer = q.answer;
  if (b.kind === 'estimate') f.value = figure(b.value);
  if (b.kind === 'recall') { const parts = partsOf(q); if (parts.length) [...parts.map((p) => p.says), ''].forEach((says, n) => { f[`p${n}`] = says; }); }
  return f;
}

/** What to send for the fields that were changed. An emptied choice, step or part is taken out. Says what is wrong instead when it could no longer be asked. */
export function changesOf(q: Question, f: Fields): Changes | string {
  const was = fieldsOf(q), out: Changes = {}, b = q.body, t = (k: string) => (f[k] ?? was[k] ?? '').trim(), differs = (k: string) => k in was && t(k) !== was[k]!.trim(), list = (at: string) => Object.keys(was).filter((k) => k[0] === at && /\d/.test(k)).map((k) => ({ n: Number(k.slice(1)), says: t(k) }));
  if (!t('prompt')) return 'A question needs its words.'; if ('answer' in was && !t('answer')) return 'A question needs an answer.';
  if (differs('prompt')) out.prompt = t('prompt'); if (differs('why')) out.why = t('why'); if (differs('answer')) out.answer = t('answer');
  if (b.kind === 'choose' && Object.keys(was).some((k) => /^(o|n|right)/.test(k) && differs(k))) {
    const kept = list('o').filter((o) => o.says), right = kept.findIndex((o) => o.n === Number(t('right')));
    if (kept.length < 2) return 'Leave at least two to choose from.'; if (right < 0) return 'Mark the right one.'; if (new Set(kept.map((o) => o.says.toLowerCase())).size < kept.length) return 'Two of them are the same.';
    out.body = { ...b, options: kept.map((o) => ({ text: o.says, note: t(`n${o.n}`) })), right }; if (kept[right]!.says !== q.answer) out.answer = kept[right]!.says;
  }
  if (b.kind === 'order' && list('o').some((o) => differs(`o${o.n}`))) {
    const items = list('o').map((o) => o.says).filter(Boolean), by = joint(b.items, q.answer);
    if (items.length < 3) return 'Leave at least three to put in order.'; if (new Set(items.map((i) => i.toLowerCase())).size < items.length) return 'Two of them are the same.';
    out.body = { ...b, items }; if (by !== undefined) out.answer = items.join(by);
  }
  if (b.kind === 'estimate' && differs('value')) {
    const value = Number(t('value').replace(/[\s,_]/g, '')); if (!t('value') || !Number.isFinite(value)) return 'Write the number in figures.';
    out.body = { ...b, value, low: Math.min(b.low, value), high: Math.max(b.high, value) }; const says = renumber(q.answer, b.value, value); if (!out.answer && says !== q.answer) out.answer = says;
  }
  if (b.kind === 'draw' && out.answer && b.expect.trim() === q.answer.trim()) out.body = { ...b, expect: out.answer };
  if (list('p').some((p) => differs(`p${p.n}`))) out.parts = list('p').filter((p) => p.says).map((p) => ({ ...(q.parts[p.n] ?? { core: true }), says: p.says.slice(0, 240) }));
  return out;
}

/** The server's remarks are written for whoever can call its operations. What is left here is what a person can use, by question. */
export function remarksOf(doubts: { say: string }[], questions: Pick<Question, 'id' | 'prompt'>[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const { say } of doubts) {
    const id = /q_[0-9a-z]+/.exec(say)?.[0] ?? questions.find((q) => say.startsWith(`“${q.prompt}”`))?.id; if (!id) continue;
    const words = say.replace(/^“[^”]*”(?: \(q_\w+\))?:? /, '').split(/(?<=[.!?])\s+/).filter((x) => !/`|[a-z]_[0-9a-z]{6}/.test(x)).join(' '), first = words && words[0]!.toUpperCase() + words.slice(1);
    if (first) out.set(id, [out.get(id), /^Still has the old answer/.test(first) ? 'It still has the old answer.' : first].filter(Boolean).join(' '));
  }
  return out;
}
