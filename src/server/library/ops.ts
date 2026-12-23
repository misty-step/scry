import { z } from 'zod';
import type { Body, Did } from '../../shared/types.ts';
import { Changes } from '../db/changes.ts';
import { Fault } from '../env.ts';
import { op } from '../ops/define.ts';
import { doubtsAbout } from '../make/check.ts';
import { remember } from '../talk/alike.ts';
import { changing, questionsOf } from './change.ts';
import { declaring } from './declare.ts';
import { ideaRow, reading, topicRow } from './read.ts';
import { ops as starters } from './starters.ts';
import { addIdeas, among, broken, few, fill, named, NewIdea, NewQuestion, NewTopic, pointed, questionRow, refsOf, same, writeTopic, type Doubt, type NewTopic as NewTopicIn } from './write.ts';

export { ideaRow, topicRow };

// ── Writing by hand, or by an agent ──────────────────────────────────────────

const write_topic = op({
  name: 'write_topic', summary: 'Add a finished topic you have written yourself: ideas, lessons and questions.', reach: 'core', writes: true,
  detail: 'Prefer `add` and let Scry write, unless the person asked you to write it or has the material already. Read the skill first (the resource skill://scry/SKILL.md, or /skill.md): it says what makes a good idea and a good question. `needs` and `like` may name other ideas by title. Whatever is left out, such as questions and pictures, Scry makes as its turn comes. `doubts` says what to put right with `edit`; everything else is in.',
  input: NewTopic,
  run: (ctx, t): Promise<{ topic: string; ideas: string[]; doubts: Doubt[]; did: Did }> => writeTopic(ctx, t as NewTopicIn),
});
const write_idea = op({
  name: 'write_idea', summary: 'Add one finished idea to a topic.', reach: 'core', writes: true,
  detail: 'One idea, one claim. Give it a lesson (text) and three to five questions, or leave the questions out and Scry writes them. For something not written yet, use `add` with this topic.',
  input: NewIdea.extend({ topic: z.string().describe('Topic ID, like t_8k2m4x1q0z') }),
  async run(ctx, { topic: to, ...i }): Promise<{ idea: string; doubts: Doubt[]; did: Did }> {
    const t = await topicRow(ctx, to), last = await ctx.db.prepare('SELECT COALESCE(MAX(position),-1) n FROM idea WHERE topic=? AND deleted_at=0').bind(to).first<{ n: number }>();
    const c = new Changes(ctx, 'write_idea'), { ids, bare, plain, doubts } = await addIdeas(ctx, c, to, [i], last!.n + 1), did = await c.commit(`Added “${i.title}” to “${t.title}”`, ids[0]!);
    await fill(ctx, to, bare, plain); ctx.later(remember(ctx, ids));
    return { idea: ids[0]!, doubts, did };
  },
});
const write_question = op({
  name: 'write_question', summary: 'Add another way of asking about an idea.', reach: 'more', writes: true,
  detail: 'A new wording, a harder rung or a new situation is worth adding; the same question in other words is not. `doubts` says what to fix with `edit`.',
  input: NewQuestion.extend({ idea: z.string().describe('Idea ID, like i_3f9x2abc7d') }),
  async run(ctx, { idea: to, ...given }): Promise<{ question: string; doubts: Doubt[]; did: Did }> {
    const i = await ideaRow(ctx, to), wrong = broken(given), have = await named(ctx, refsOf(given)), { question: q, letters, parts } = pointed(given, (ref) => among(have, ref));
    if (wrong) throw new Fault('bad_input', `That question cannot be asked: ${wrong}.`, 'Fix it and send it again.');
    if (letters.length) throw new Fault('bad_input', `Nothing is called ${few(letters)}, and a spelled word needs an idea for every letter.`, 'Give each unit the ID or title of its idea.');
    const row = questionRow(ctx, to, q), twin = (await questionsOf(ctx, [to])).find((o) => same(o.prompt) === same(q.prompt) && o.kind === row.kind);
    const did = await new Changes(ctx, 'write_question').insert('question', row).commit(`Added a question about “${i.title}”`, row.id);
    const doubts = [...(twin ? [`That question was there already (${twin.id}). \`remove\` one of them.`] : []), ...(parts.length ? [`Nothing is called ${few(parts)}. Those parts count for “${i.title}” instead.`] : []), ...doubtsAbout({ prompt: q.prompt, answer: q.answer, parts: q.parts, rung: q.rung, body: JSON.parse(row.body) as Body }, i)];
    return { question: row.id, doubts: doubts.map((say) => ({ idea: to, say })), did };
  },
});

const { library, topic, idea, search } = reading, { set_topic, archive, restore, remove, undo, edit } = changing, { declaration, plan, apply } = declaring;
export const ops = { library, topic, idea, set_topic, archive, restore, remove, undo, write_topic, write_idea, write_question, edit, search, declaration, plan, apply, ...starters };
