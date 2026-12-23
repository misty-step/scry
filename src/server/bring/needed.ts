/**
 * What an answer from someone's own cards has to contain. A card says more than it asks: "Canberra", and under it a remark about Sydney. While
 * cards come in, code guesses by where the lines break. Then this reads the long ones once, in the background, and copies out what the question asks for.
 * The words stay the person's own. Whatever is not read, for want of a model or of money, keeps the guess.
 */
import { z } from 'zod';
import { plain } from '../../shared/judge.ts';
import type { Body, Part } from '../../shared/types.ts';
import { json, type Ctx } from '../env.ts';
import { start, type Kind, type Work } from '../make/jobs.ts';
import { unasked } from '../models/meter.ts';
import { write } from '../models/openrouter.ts';
import { ROUTES } from '../models/routes.ts';
import { pieces as packs } from './many.ts';
import { clip } from './plain.ts';

const NEEDED = `Someone's own flashcards. Whoever answers one says it in their own words, and is judged by whether they said what the question asks for. For each card, by its number n, find what of its answer a right reply has to contain.

First, asks:
- "one": the question has one answer, however much the card says about it. So does nearly every question that asks why, how, what something is or what it does, or for the first or the largest. This is the usual case.
- "several": the question itself asks for two or more different things, or who did something that two or three did together.
- "list": the question asks for all the things of one kind: stages, parts, members. Also a why whose answer names several causes ("the main causes were ..."), each of them a reason by itself.

Then pieces, copied letter for letter from the answer. Each is as short as it can be, a name, a number or a few words, two to eight as a rule. It begins and ends where the point does and takes in no figure, date, place or condition that a right reply could do without: of "a comet some 5 km wide struck Siberia in 1908" only "a comet struck". Read alone, it still answers the question.
- For "one", exactly one piece: the heart of the answer. Someone who said only that would be right, and someone who said all the rest without it would not. It answers this very question: for what something does, what it does and not what it is made of; for why, the cause and not what people wrongly think; for how, the step that does it.
- For "several", one piece for each thing asked for. Someone who only came close, came later or helped is no piece.
- For "list", one piece for each thing on the list, all of them.
Never a piece: a remark, a warning about what it is not, background, a date or place nobody asked for, an example, a source, a memory aid, a pronunciation, or an opening such as "there is no single answer".`;
const Needed = z.object({ cards: z.array(z.object({ n: z.number().int(), asks: z.enum(['one', 'several', 'list']), pieces: z.array(z.string()) })) });

const NOT = /\b(?:not|no|never|nor|neither|without|cannot|\p{L}+n't|nicht|kein\p{L}*|nie|pas|jamais|sans|nunca|jamás|sin|non|senza|não|nem|sem)\b/iu;
/** Whether a piece is the person's own: the words as they stand, or one sentence of theirs with words left out, as long as "not" is none of them. */
function stands(piece: string, whole: string): boolean {
  const p = plain(piece); if (!p) return false; if (plain(whole).includes(p)) return true;
  const words = p.split(' '); return whole.split(/[.!?;\n]+/).some((s) => { const has = new Set(plain(s).split(' ')); return words.every((x) => has.has(x)) && (!NOT.test(s) || NOT.test(piece)); });
}

export interface Card { prompt: string; whole: string }
/** What each card needs, or null where nothing usable came back. A piece counts only if it stands in the person's own answer. */
export async function needed(ctx: Ctx, cards: Card[]): Promise<(Part[] | null)[]> {
  const { cards: read } = await write(ctx, 'skim', NEEDED, JSON.stringify(cards.map((c, i) => ({ n: i + 1, question: c.prompt.slice(0, 600), answer: c.whole.slice(0, 2000) }))), Needed, { name: 'needed' });
  return cards.map((c, i) => {
    const r = read.find((x) => x.n === i + 1), own = [...new Set((r?.pieces ?? []).map((p) => p.trim().replace(/^•\s*/, '')))].filter((p) => stands(p, c.whole));
    return own.length ? partsOf(r!.asks === 'one' ? own.slice(0, 1) : own, r!.asks === 'list') : null;
  });
}
function partsOf(own: string[], list: boolean): Part[] {
  const each = Math.ceil(own.length / 6), some = Array.from({ length: Math.ceil(own.length / each) }, (_, i) => own.slice(i * each, (i + 1) * each).join('; '));
  return some.map((says) => ({ says: clip(says, 240), core: !(list && some.length > 2) }));
}

// ── In the background ────────────────────────────────────────────────────────

/** So many at a time, and so many of one import at most: about two cents. Those they will be asked first come first; what is over keeps the guess. */
const SOME = 12, ABREAST = 3, MOST = 480;
interface Row extends Card { id: string; idea: string; claim: string; answer: string; parts: string; body: string; why: string }
/** Look again at what one import brought, if anything in it was only guessed. */
export async function lookAgain(ctx: Ctx, at: number): Promise<void> {
  if (ctx.env.OPENROUTER_API_KEY && (await ctx.db.prepare('SELECT 1 FROM cut WHERE owner=? AND at=? LIMIT 1').bind(ctx.owner, at).first())) await start(ctx, 'needed', null, { at }); else await forget(ctx, at);
}
const forget = (ctx: Ctx, at: number) => ctx.db.prepare('DELETE FROM cut WHERE owner=? AND at=?').bind(ctx.owner, at).run();

export const need: Kind = {
  async run(ctx, { input: { at }, kept, keep }: Work<{ at: number }>) {
    let left = Number(kept.left ?? MOST), failed: unknown;
    const rows = (await ctx.db.prepare(`SELECT q.id, q.idea, i.claim, q.prompt, q.answer, q.parts, q.body, q.why, c.whole FROM cut c JOIN question q ON q.id=c.question JOIN idea i ON i.id=q.idea LEFT JOIN memory m ON m.idea=i.id
      WHERE c.owner=? AND c.at=? AND q.deleted_at=0 AND i.deleted_at=0 AND q.updated_at=c.at ORDER BY i.archived_at>0, m.due IS NULL, m.due, i.position, q.id LIMIT ?`).bind(ctx.owner, at, left).all<Row>()).results;
    const groups = Array.from({ length: Math.ceil(rows.length / SOME) }, (_, i) => rows.slice(i * SOME, (i + 1) * SOME));
    await Promise.all(Array.from({ length: ABREAST }, async () => {
      for (let g; !failed && (g = groups.shift());) {
        if ((await unasked(ctx)) < ROUTES.skim.hold) return;                 // the rest of the month is for what they ask for
        try { const found = await needed(ctx, g); await ctx.db.batch(settled(ctx, g, found, at)); left -= g.length; await keep({ left }); } catch (e) { failed = e; }
      }
    }));
    if (failed) throw failed;                                                // tried again from where it stopped
    await forget(ctx, at);
  },
  async gaveUp(ctx, { input: { at } }: Work<{ at: number }>) { await forget(ctx, at); },
};

/** One row for each question that something was found out about. Whatever its owner changed meanwhile is left alone. */
function settled(ctx: Ctx, group: Row[], found: (Part[] | null)[], at: number): D1PreparedStatement[] {
  const rows = group.flatMap((r, i) => {
    const parts = found[i]; if (!parts) return [];
    // What was put aside as a remark may be half of the answer. Then all of it is the answer.
    const said = plain(r.answer), all = parts.every((p) => p.says.split('; ').every((x) => stands(x, r.answer))), answer = all ? r.answer : r.whole.slice(0, 4000), was = json<Body>(r.body, { kind: 'recall', accept: [], long: false });
    const only = parts.length === 1 && parts[0]!.says.split(/\s+/).length <= 6 ? [parts[0]!.says] : [], accept = was.kind === 'recall' ? [...new Set([...only, ...(all ? was.accept : [])])].filter((x) => x !== answer).slice(0, 6) : [];
    const claim = !all && r.claim === clip(r.answer, 400) ? clip(parts.map((p) => p.says).join(', '), 400) : r.claim;
    return [[r.id, answer, JSON.stringify(parts), JSON.stringify({ ...was, accept, long: parts.length > 2 || parts.map((p) => p.says).join(' ').length > 80 }), all || !plain(r.whole).includes(plain(r.why)) ? r.why : '', r.idea, claim]];
  });
  return [
    ...packs(rows).flatMap((p) => [
      ctx.db.prepare(`UPDATE question SET answer=json_extract(j.value,'$[1]'), parts=json_extract(j.value,'$[2]'), body=json_extract(j.value,'$[3]'), why=json_extract(j.value,'$[4]') FROM json_each(?1) j WHERE question.id=json_extract(j.value,'$[0]') AND question.owner=?2 AND question.updated_at=?3`).bind(p, ctx.owner, at),
      ctx.db.prepare(`UPDATE idea SET claim=json_extract(j.value,'$[6]') FROM json_each(?1) j WHERE idea.id=json_extract(j.value,'$[5]') AND idea.owner=?2 AND idea.updated_at=?3 AND idea.claim<>json_extract(j.value,'$[6]')`).bind(p, ctx.owner, at),
    ]),
    ctx.db.prepare('DELETE FROM cut WHERE owner=?1 AND question IN (SELECT value FROM json_each(?2))').bind(ctx.owner, JSON.stringify(group.map((r) => r.id))),
  ];
}
