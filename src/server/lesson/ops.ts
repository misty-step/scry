import { z } from 'zod';
import type { Did, Lesson } from '../../shared/types.ts';
import { lesson as shown } from '../db/rows.ts';
import { Fault, type Ctx } from '../env.ts';
import { ideaRow } from '../library/read.ts';
import { waiting } from '../learn/waiting.ts';
import { start } from '../make/jobs.ts';
import { allowance } from '../models/meter.ts';
import { ROUTES } from '../models/routes.ts';
import { op } from '../ops/define.ts';
import { helpWith, lastTry } from './ahead.ts';
import { finish } from './check.ts';
import { leftOut, pageOf, troubleWith } from './draw.ts';
import { askedOf, type Order } from './kinds.ts';
import { BUILD, HAND, SCENE } from './prompts.ts';
import { put } from './put.ts';

/** Said now, not a minute later by work that fails in the background. */
async function afford(ctx: Ctx, hold: number) { if ((await allowance(ctx)).left < hold) throw new Fault('plan', 'This month’s allowance does not stretch to another lesson.', 'What you have still works. New ones can be made when your plan renews.'); }

const make_lesson = op({
  name: 'make_lesson', summary: 'Make a drawn lesson or something to play with, for one idea.', reach: 'core', writes: true,
  detail: 'steps: a few pictures of one scene, each a moment after the last. Scry decides whether they are engravings or diagrams that move. The words of engravings can be read at once, and the pictures follow one by one. play: a small model to change and watch. purpose help: a different way in, starting from what they last answered. It takes a minute or two; then `idea` lists it under lessons. It takes the place of the one before, which `undo` brings back. To draw one yourself, use `draw_lesson`.',
  input: z.object({ idea: z.string().describe('Idea ID, like i_3f9x2abc7d'), kind: z.enum(['steps', 'play']).default('steps'), purpose: z.enum(['teach', 'help']).default('teach'), about: z.string().max(500).default('').describe('What it should show, or what is not clear, in their words') }),
  async run(ctx, { idea, kind, purpose, about }): Promise<{ job: string }> {
    await ideaRow(ctx, idea); await afford(ctx, ROUTES[purpose === 'help' ? 'help' : kind].hold);
    if (purpose === 'help') return { job: await helpWith(ctx, idea, { ...(await lastTry(ctx, idea)), about }) };
    return { job: await start(ctx, kind === 'play' ? 'plaything' : 'lesson', null, { idea, wanted: true, about } satisfies Order) };
  },
});

const draw_lesson = op({
  name: 'draw_lesson', summary: 'Give an idea a lesson you have drawn yourself, or something to play with that you have built.', reach: 'more', writes: true, free: true,
  detail: `Costs nothing. steps: three to eight drawings that move from one to the next. play: a small model to change and watch. Send one of the two; an idea can have both. Drawn steps are shown in place of the idea's text, so they must say everything its questions ask for by name. It is checked before anyone sees it: what is wrong comes back as flaws, and nothing is kept while one of them says must. Look at it in the app afterwards: Play the lesson, or Try it yourself, on the idea's page.\n\n${SCENE}\n\n${HAND}\n\n${BUILD}`,
  input: z.object({ idea: z.string().describe('Idea ID, like i_3f9x2abc7d'), steps: z.array(z.object({
    say: z.string().max(600).describe('8 to 28 plain words about what is in the drawing'), draw: z.string().max(80_000).default('').describe('The first step: the whole scene. After that: only what changes'), gone: z.array(z.string()).default([]).describe('ids that leave'),
    guess: z.object({ prompt: z.string(), options: z.array(z.string()).min(2).max(3), right: z.number().int().min(0) }).nullable().default(null).describe('In one step at most: a question the next drawing answers by moving'),
  })).max(8).default([]), play: z.string().max(60_000).default('').describe('JavaScript that uses the kit called scry, and nothing else') }),
  async run(ctx, { idea, steps, play }): Promise<{ lesson: string | null; did?: Did; flaws: { step: number; says: string; must: boolean }[] }> {
    const row = await ideaRow(ctx, idea); if (!steps.length === !play.trim()) throw new Fault('bad_input', steps.length ? 'That is a drawn lesson and something to play with at once.' : 'There is nothing in it.', 'Send steps or play. An idea can have both, one call for each.');
    if (play) { const says = troubleWith(play); return { ...(says.length ? { lesson: null } : await put(ctx, row, { kind: 'play', html: pageOf(play) }, { wanted: true, by: ctx.actor })), flaws: says.map((s) => ({ step: 0, says: s, must: true })) }; }
    const made = finish(steps, 'hand'), flaws = [...made.flaws, ...leftOut(await askedOf(ctx, idea), row.title, made.steps)].map(({ step, says, fatal }) => ({ step, says, must: fatal }));
    return { ...(flaws.some((f) => f.must) ? { lesson: null } : await put(ctx, row, { kind: 'steps', steps: made.steps }, { wanted: true, by: ctx.actor })), flaws };
  },
});

const lesson = op({
  name: 'lesson', summary: 'One lesson: its words and drawings, or what there is to play with.', reach: 'more', writes: false, free: true,
  detail: 'Lesson IDs are in `topic` and `idea`.', input: z.object({ id: z.string().describe('Lesson ID, like l_5m2k8x1q0z') }),
  async run(ctx, { id }): Promise<Lesson> {
    const row = await ctx.db.prepare(`SELECT * FROM lesson WHERE id=? AND owner=? AND state='ready' AND deleted_at=0`).bind(id, ctx.owner).first<Parameters<typeof shown>[0]>(); if (!row) throw new Fault('not_found', `There is no lesson ${id}.`, 'Use `topic` or `idea` to find one. Lesson IDs start with l_.');
    if ((await waiting(ctx))(await ideaRow(ctx, row.idea))) throw new Fault('clash', 'Its idea is about to be asked, and the lesson would give the answer away.', 'Ask it first with `study`. Afterwards the lesson is open.');
    return shown(row);
  },
});

const mend_lesson = op({
  name: 'mend_lesson', summary: 'Say that something to play with did not run. It is put away, and made again once.', reach: 'app', writes: true, free: true,
  input: z.object({ id: z.string(), why: z.string().max(400) }),
  async run(ctx, { id, why }): Promise<{ again: boolean }> {
    const broke = await ctx.db.prepare(`UPDATE lesson SET state='broken' WHERE id=? AND owner=? AND kind='play' AND state='ready' AND deleted_at=0 RETURNING idea, made_by`).bind(id, ctx.owner).first<{ idea: string; made_by: string }>();
    if (!broke) return { again: false };
    console.error('plaything', id, why);
    // Once, and only what Scry made itself. A second one that breaks was a bad idea to begin with, and the words are there.
    const again = broke.made_by === 'scry' && (await allowance(ctx)).left >= ROUTES.play.hold && !!(await ctx.db.prepare('INSERT INTO lesson_need(idea,owner,decided_at,mended) VALUES(?1,?2,0,1) ON CONFLICT(idea) DO UPDATE SET mended=1 WHERE mended=0 RETURNING idea').bind(broke.idea, ctx.owner).first());
    if (again) await start(ctx, 'plaything', null, { idea: broke.idea, broke: { lesson: id, why } });
    return { again };
  },
});
export const ops = { make_lesson, draw_lesson, lesson, mend_lesson };
