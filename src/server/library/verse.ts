/** A text to know by heart asks for its lines in many ways. When a line is corrected, added or moved, every question that quotes it has to follow. */
import type { Body, Part } from '../../shared/types.ts';
import { json, type Ctx } from '../env.ts';

type Recite = Extract<Body, { kind: 'recite' }>;
export interface Quoting { id: string; idea: string; prompt: string; body: string; answer: string; parts: string }
export interface Verse { idea: string; line: string }
export type Requoted = Omit<Quoting, 'idea'>;
const BEGINS = 'How does it begin?', NEXT = 'What comes next?';

/** What has to change in the questions, given the lines before and after. */
export function requote(questions: Quoting[], before: Verse[], after: Verse[]): Requoted[] {
  const old = new Map(before.map((v) => [v.idea, v.line])), changed = new Map<string, string>();
  for (const v of after) { const was = old.get(v.idea); if (was !== undefined && was !== v.line) changed.set(was, v.line); }
  /** The n lines that lead up to this one. */
  const lead = (list: Verse[], idea: string, n: number) => { const at = list.findIndex((v) => v.idea === idea); return at < 0 ? null : list.slice(Math.max(0, at - n), at).map((v) => v.line).join('\n'); };
  const swap = (text: string) => (changed.size ? text.split('\n').map((l) => changed.get(l) ?? l).join('\n') : text);
  return questions.flatMap((q) => {
    const body = json<Body | null>(q.body, null); if (body?.kind !== 'recite') return [];
    // One line is led in by whatever comes before it now. A whole stanza keeps its way in, with the words corrected.
    const n = Math.max(1, body.before.split('\n').length), single = !body.line.includes('\n'), leads = single && lead(before, q.idea, n) === body.before ? lead(after, q.idea, n) : null;
    const next: Recite = { ...body, before: leads ?? swap(body.before), line: swap(body.line), after: swap(body.after) }, parts = json<Part[]>(q.parts, []).map((p) => ({ ...p, says: changed.get(p.says) ?? p.says }));
    const made = { id: q.id, prompt: q.prompt === BEGINS && next.before ? NEXT : q.prompt === NEXT && !next.before ? BEGINS : q.prompt, body: JSON.stringify(next), answer: swap(q.answer), parts: JSON.stringify(parts) };
    return made.body === JSON.stringify(body) ? [] : [made];
  });
}
/** The lines of a text in order, and the questions that quote them. */
export async function versesOf(ctx: Ctx, topic: string): Promise<{ lines: Verse[]; questions: Quoting[] }> {
  const [lines, questions] = await Promise.all([
    ctx.db.prepare('SELECT id idea, claim line FROM idea WHERE topic=? AND owner=? AND deleted_at=0 AND archived_at=0 ORDER BY position, created_at, id').bind(topic, ctx.owner).all<Verse>(),
    ctx.db.prepare(`SELECT id, idea, prompt, body, answer, parts FROM question WHERE owner=?2 AND deleted_at=0 AND kind='recite' AND idea IN (SELECT id FROM idea WHERE topic=?1 AND owner=?2 AND deleted_at=0)`).bind(topic, ctx.owner).all<Quoting>(),
  ]);
  return { lines: lines.results, questions: questions.results };
}
/** Three ways to ask for a new line: with some of it, most of it, then all of it hidden. */
export const reciting = (line: string, before: string) => (['some', 'most', 'all'] as const).map((hide, n) => ({ prompt: before ? NEXT : BEGINS, answer: line, parts: [], why: '', rung: n + 1, body: { kind: 'recite' as const, before, line, after: '', hide } }));
