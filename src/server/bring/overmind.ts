import type { Curriculum } from '../../shared/overmind.ts';
import { dayStart } from '../../shared/memory.ts';
import { INKS } from '../../shared/types.ts';
import { Changes, insert } from '../db/changes.ts';
import { glyphFor, type IdeaRow, type QuestionRow, type TopicRow } from '../db/rows.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { waiting } from '../learn/waiting.ts';
import { questionRow } from '../library/write.ts';

type Existing = IdeaRow & { origin: string; version: number; pending: number | null };
type Source = { id: string; title: string; origin: string; note: string; idea: string; deleted_at: number };
type Question = QuestionRow & { origin: string; deleted_at: number };
type Status = 'created' | 'updated' | 'unchanged';
const origin = (key: string) => 'overmind:' + key;
const index = <T extends { origin: string }>(rows: T[]) => new Map(rows.map(r => [r.origin, r]));
const conflict = () => new Fault('clash', 'A studio topic, card or source was moved, removed or put away.', 'Check the library and restore it or omit it from this sync.');

// One owner-scoped origin per concept, including its single managed question
// and citation. Extra questions, answers, scheduling and learner edits to order stay put.
export async function syncOvermind(ctx: Ctx, { sunday, topics }: Curriculum) {
  const { db, owner, now, actor } = ctx, changes = new Changes(ctx, 'sync_overmind');
  const today = dayStart(now, ctx.tz);
  const keys = JSON.stringify(topics.flatMap(t => t.cards.map(c => origin(c.key))));
  const rows = async <T extends { origin: string }>(sql: string, list = keys) =>
    index((await db.prepare(sql).bind(owner, list).all<T>()).results);
  const [known, ideas, questions, sources, waits, last] = await Promise.all([
    rows<TopicRow & { tail: number }>(`SELECT t.*, (SELECT COALESCE(MAX(position),-1) FROM idea WHERE owner=t.owner AND topic=t.id) tail
      FROM topic t WHERE owner=? AND origin IN (SELECT value FROM json_each(?))`, JSON.stringify(topics.map(t => origin(t.key)))),
    rows<Existing>(`SELECT i.*, m.reps, m.due, (SELECT at FROM unanswered WHERE owner=i.owner AND idea=i.id) pending
      FROM idea i LEFT JOIN memory m ON m.idea=i.id AND m.owner=i.owner WHERE i.owner=? AND i.origin IN (SELECT value FROM json_each(?))`),
    rows<Question>(`SELECT q.* FROM idea i JOIN question q ON q.idea=i.id AND q.owner=i.owner AND q.origin=i.origin
      WHERE i.owner=? AND i.origin IN (SELECT value FROM json_each(?))`),
    rows<Source>(`SELECT s.id,s.title,s.origin,s.note,s.deleted_at,c.idea FROM source s LEFT JOIN cite c ON c.source=s.id
      WHERE s.owner=? AND s.origin IN (SELECT value FROM json_each(?))`),
    waiting(ctx),
    db.prepare('SELECT COALESCE(MAX(position),0) top, COUNT(*) n FROM topic WHERE owner=? AND deleted_at=0').bind(owner).first<{ top: number; n: number }>(),
  ]);
  let top = last!.top, count = last!.n;
  const cards: { key: string; idea: string; status: Status; introduced: string }[] = [];
  const synced: { key: string; topic: string; status: Status; state: string }[] = [];
  for (const t of topics) {
    const ref = origin(t.key), old = known.get(ref), topic = old?.id ?? newId('t');
    if (old?.deleted_at || old?.archived_at) throw conflict();
    let position = old?.tail ?? -1;
    if (!old) changes.insert('topic', { id: topic, owner, origin: ref, title: t.title, state: 'queued',
      position: ++top, ink: INKS[count++ % INKS.length]!, made_by: actor, created_at: now, updated_at: now });
    else if (old.title !== t.title) changes.update('topic', topic, { title: t.title, updated_at: now });
    synced.push({ key: t.key, topic, status: !old ? 'created' : old.title === t.title ? 'unchanged' : 'updated', state: old?.state ?? 'queued' });

    for (const card of t.cards) {
      const { key, title, claim, example, counterfactual, framing, prompt, answer } = card;
      const ref = origin(key), i = ideas.get(ref), q = questions.get(ref), s = sources.get(ref);
      const idea = i?.id ?? newId('i'), introduced = s?.note ?? sunday;
      const text = [example, claim, counterfactual];
      if (framing) text.push(`Original wording · “${framing.before}”`, `Suggested rewrite · “${framing.after}”`);
      const words = { title, claim, text: text.join('\n\n'), why: counterfactual };
      const question = questionRow(ctx, idea, { prompt, answer, parts: [], rung: 4, why: counterfactual });
      const start = changes.size;
      if (!i) {
        if (s || q) throw conflict();
        const source = newId('s');
        changes.insert('idea', { ...words, id: idea, owner, topic, origin: ref, glyph: glyphFor('concept', title, claim),
          position: ++position, made_by: actor, created_at: now, updated_at: now });
        changes.insert('question', { ...question, origin: ref });
        changes.insert('source', { id: source, owner, topic, origin: ref, kind: 'text', title: card.source, note: sunday, added_at: now });
        changes.also(insert(db, 'cite', { idea, source }));
      } else {
        if (i.topic !== topic || i.deleted_at || i.archived_at || !s || s.deleted_at || s.idea !== idea ||
            !q || q.idea !== idea || q.deleted_at || q.state !== 'ready') throw conflict();
        if (waits(i) || (i.pending !== null && i.pending >= today)) throw new Fault('clash', 'A studio question is waiting.', 'Answer it before syncing these cards.');
        if (s.title !== card.source) changes.update('source', s.id, { title: card.source });
        if (i.title !== title || i.claim !== claim || i.text !== words.text || i.why !== words.why)
          changes.update('idea', idea, { ...words, glyph: glyphFor('concept', title, claim), version: i.version + 1, updated_at: now });
        const { body, parts, why } = question;
        if (q.prompt !== prompt || q.answer !== answer || q.body !== body || q.parts !== parts || q.why !== why)
          changes.update('question', q.id, { prompt, answer, body, parts, why, updated_at: now });
      }
      cards.push({ key, idea, introduced, status: !i ? 'created' : changes.size === start ? 'unchanged' : 'updated' });
    }
  }
  const did = changes.size ? await changes.commit('Synced studio lessons from Overmind').catch((e: unknown) => {
    // D1 rolls back the entire batch if another writer just claimed the same origin.
    if (e instanceof Error && /UNIQUE constraint failed: (topic|idea|source)\.owner/.test(e.message))
      throw new Fault('clash', 'Another sync just added one of these cards.', 'Retry the same batch.', e);
    throw e;
  }) : null;
  return { topics: synced, cards, did };
}
