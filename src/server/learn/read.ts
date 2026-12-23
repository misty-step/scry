/**
 * What a plan needs to know, and no more. Only ideas that could matter today are read: due, fresh, half-learned or met today. So a
 * library of twenty thousand ideas costs about what one of twenty does.
 */
import { missedIn, reopened } from '../../shared/judge.ts';
import { DAY, dayStart, nextDay } from '../../shared/memory.ts';
import type { Diff, IdeaKind, JudgedPart, Outcome, QuestionKind } from '../../shared/types.ts';
import { memoryOf, shown, type MemoryRow, type TopicRow } from '../db/rows.ts';
import { json, type Ctx } from '../env.ts';
import { replan } from './log.ts';
import { mindFrom, type MindRow } from './mind.ts';
import { pace, spent, type Answered, type Pace } from './pace.ts';
import { EARLY, HALF_IN_TOPIC, inTurn, MORE, weight, type Look, type PlanIdea, type PlanInput, type PlanQuestion, type PlanTopic } from './planner.ts';

/** A statement that remembers what its rows look like, and several asked in one go. */
type Query<T> = D1PreparedStatement & { readonly row?: T };
const all = <Q extends Query<any>[]>(db: D1Database, queries: [...Q]) => db.batch(queries) as unknown as Promise<{ [K in keyof Q]: { results: (Q[K] extends Query<infer T> ? T : never)[] } }>;

interface Narrow extends Partial<MemoryRow> { id: string; topic: string; position: number; kind: IdeaKind; taught_at: number; before: number | null }
interface Did { idea: string; at: number; answer: string; outcome: Outcome; already: number; took: number; kind: QuestionKind | null; rung: number | null; origin: string | null; /** Only a few words of a line were open */ eased: number | null; /** A line that was missed, and how it was judged */ line: string | null; judged: string | null }
interface Met { idea: string; at: number; help: number; took: number; kind: IdeaKind }
interface AskedRow { id: string; idea: string; kind: QuestionKind; rung: number; asked_at: number; origin: string; tests: string | null; unready: number | null; last: string | null }

export interface Reading {
  /** For the plan they asked for. */ input: PlanInput;
  /** For the plan of the day, whatever they asked for. */ day: PlanInput;
  topics: Map<string, TopicRow>; pace: Pace;
  answered: number; learned: number; kept: string[]; turns: number;
  /** When the next idea comes back, after today. */ next: number | null;
  /** The words to leave open in each line missed today. */ gaps: Map<string, number[]>;
}

/** What they did lately, to know their pace by. */
export const LATELY = {
  answers: `SELECT a.at, a.took, COALESCE(q.kind,'recall') kind, COALESCE(q.rung,3) rung FROM (SELECT * FROM answer WHERE owner=?1 ORDER BY at DESC LIMIT 150) a LEFT JOIN question q ON q.id=a.question WHERE a.via<>'import' ORDER BY a.at`,
  lessons: `SELECT x.took, i.kind FROM (SELECT * FROM taught WHERE owner=?1 ORDER BY at DESC LIMIT 40) x JOIN idea i ON i.id=x.idea WHERE x.help=0`,
};
/** Another explanation that was made for them is still worth showing after this long. */
const WHILE = 30 * DAY;
const NARROW = 'i.id, i.topic, i.position, i.kind, i.taught_at, m.s, m.f, m.d, m.state, m.step, m.at, m.due, m.reps, m.lapses, m.misses, m.solid, m.rung';
/** Topics being learned, and the one they asked for by name unless it is still being made. */
const PLAY = `t.deleted_at=0 AND t.archived_at=0 AND (t.state='learning' OR (t.id=?4 AND t.state<>'making'))`, HERE = 'i.deleted_at=0 AND i.archived_at=0';
/** From the memories that are due outwards, so that nothing else is touched. */
const DUE = `SELECT ${NARROW}, NULL before FROM memory m INDEXED BY memory_due CROSS JOIN idea i ON i.id=m.idea CROSS JOIN topic t ON t.id=i.topic WHERE m.owner=?1 AND ${HERE} AND ${PLAY}`;

/** From a short list of ideas outwards, so that the rest of the library is not touched. */
const these = (list: string) => `SELECT ${NARROW}, NULL before FROM (${list}) x CROSS JOIN idea i ON i.id=x.idea CROSS JOIN topic t ON t.id=i.topic LEFT JOIN memory m ON m.idea=i.id WHERE i.owner=?1 AND ${HERE} AND ${PLAY}`;
const APART = `WHERE owner=?1 AND origin<>'' AND origin>='apart:' AND origin<'apart;' AND state='ready' AND deleted_at=0`;
/** The next ideas of each topic that nobody has met yet, and for a line of a text whether the one before it has been recalled. */
const newOnes = (each: number) => `SELECT ${NARROW}, CASE WHEN t.kind='text' THEN (SELECT COALESCE(b.reps>0 AND b.misses=0,0) FROM idea p LEFT JOIN memory b ON b.idea=p.id WHERE p.topic=i.topic AND p.position<i.position AND p.deleted_at=0 AND p.archived_at=0 ORDER BY p.position DESC LIMIT 1) END before
  FROM topic t CROSS JOIN idea i ON i.id IN (SELECT f.id FROM idea f INDEXED BY idea_fresh WHERE f.topic=t.id AND f.taught_at=0 AND f.deleted_at=0 AND f.archived_at=0 AND NOT EXISTS (SELECT 1 FROM memory k WHERE k.idea=f.id) ORDER BY f.position LIMIT ${each}) LEFT JOIN memory m ON m.idea=i.id WHERE t.owner=?1 AND ${PLAY}`;

export async function read(ctx: Ctx, o: { topic?: string; more?: boolean; first?: string } = {}): Promise<Reading> {
  const { db, owner, now, tz } = ctx, start = dayStart(now, tz), end = nextDay(now, tz), only = o.topic ?? '';
  const q = <T>(sql: string, ...more: unknown[]): Query<T> => { const values = [owner, start, end, only, ...more], most = Math.max(...[...sql.matchAll(/\?(\d)/g)].map((m) => Number(m[1]))); return db.prepare(sql).bind(...values.slice(0, most)); };
  // More than could be asked in the day, however quick they are. If even that is not all, those least overdue for their strength, from the latest to fall due.
  const cap = '(COALESCE((SELECT minutes FROM prefs WHERE owner=?1),10)*8+60)', ripe = (which = '') => `SELECT * FROM (${DUE} AND m.due<?3 ${which} ORDER BY m.due DESC LIMIT ${cap}*3) ORDER BY 1.0*(?2-at)/(due-at), id LIMIT ${cap}`;
  const [prefs, topicRows, did, met, latest, lessons, seen, due, dueHere, special, pairs, fresh, counts, halves, open, after, early, help, minds] = await all(db, [
    q<{ minutes: number }>('SELECT minutes FROM prefs WHERE owner=?1'),
    q<TopicRow & { aimed: number | null }>(`SELECT t.*, a.keep aimed FROM topic t LEFT JOIN aim a ON a.topic=t.id WHERE t.owner=?1 AND t.deleted_at=0 AND t.archived_at=0 ORDER BY t.position`),
    q<Did>(`SELECT e.idea, e.at, e.answer, e.outcome, e.already, a.took, q.kind, q.rung, q.origin, q.kind='recite' AND json_extract(a.reply,'$.pick') IS NOT NULL eased, CASE WHEN q.kind='recite' AND e.outcome='miss' THEN json_extract(a.asked,'$.body.line') END line, CASE WHEN q.kind='recite' AND e.outcome='miss' THEN a.judged END judged FROM evidence e JOIN answer a ON a.id=e.answer LEFT JOIN question q ON q.id=e.question WHERE e.owner=?1 AND e.at>=?2 AND e.outcome<>'void' ORDER BY e.at, e.answer`),
    q<Met>(`SELECT x.idea, x.at, x.help, x.took, i.kind FROM taught x JOIN idea i ON i.id=x.idea WHERE x.owner=?1 AND x.at>=?2 ORDER BY x.at`),
    q<Answered>(LATELY.answers),
    q<{ took: number; kind: IdeaKind }>(LATELY.lessons),
    q<{ at: number | null }>('SELECT MAX(at) at FROM answer WHERE owner=?1 AND at<?2'),
    q<Narrow>(ripe()),
    q<Narrow>(only ? ripe('AND i.topic=?4') : 'SELECT ?1 WHERE 0'),
    // Whatever was met today, has been taught and not asked, was sent in a notification, or has a new explanation waiting.
    q<Narrow>(these(`SELECT idea FROM evidence WHERE owner=?1 AND at>=?2 UNION SELECT idea FROM taught WHERE owner=?1 AND (at>=?2 OR asked=0) UNION SELECT idea FROM question WHERE id=?5 AND owner=?1 UNION SELECT idea FROM lesson WHERE owner=?1 AND purpose='help' AND created_at>?2-${WHILE}`), o.first ?? ''),
    // Both sides of every pair there is a question for.
    q<Narrow>(these(`SELECT idea FROM question ${APART} UNION SELECT substr(origin, instr(substr(origin,7),':')+7) FROM question ${APART}`)),
    q<Narrow>(`${newOnes(16)} AND t.by<=?6 UNION ALL ${newOnes(64)} AND t.by>?6`, '', now),
    // How many are left to meet only matters where there is a date to meet them by.
    q<{ topic: string; n: number }>(`SELECT t.id topic, (SELECT COUNT(*) FROM idea f INDEXED BY idea_fresh WHERE f.topic=t.id AND f.taught_at=0 AND f.deleted_at=0 AND f.archived_at=0) n FROM topic t WHERE t.owner=?1 AND t.by>?6 AND ${PLAY}`, '', now),
    q<{ topic: string; kind: IdeaKind; n: number }>(`SELECT i.topic, i.kind, COUNT(*) n FROM memory m INDEXED BY memory_half CROSS JOIN idea i ON i.id=m.idea WHERE m.owner=?1 AND m.state=1 AND m.solid=0 AND ${HERE} GROUP BY i.topic, i.kind`),
    q<{ topic: string; kind: IdeaKind; n: number }>(`SELECT i.topic, i.kind, COUNT(DISTINCT i.id) n FROM taught x JOIN idea i ON i.id=x.idea WHERE x.owner=?1 AND x.asked=0 AND ${HERE} GROUP BY i.topic, i.kind`),
    q<{ due: number }>(`SELECT m.due FROM memory m INDEXED BY memory_due CROSS JOIN idea i ON i.id=m.idea CROSS JOIN topic t ON t.id=i.topic WHERE m.owner=?1 AND ${HERE} AND ${PLAY} AND m.due>=?3 ORDER BY m.due LIMIT 1`),
    q<Narrow>(o.more && only ? `SELECT ${NARROW}, NULL before FROM idea i CROSS JOIN memory m ON m.idea=i.id WHERE i.topic=?4 AND i.owner=?1 AND ${HERE} AND m.due>=?3 AND m.at<?2 ORDER BY m.due LIMIT ?5` : `${DUE} AND m.due>=?3 AND m.at<?2 ORDER BY m.due LIMIT ?5`, o.more ? 40 : EARLY),
    q<{ id: string; idea: string }>(`SELECT l.id, l.idea FROM lesson l WHERE l.owner=?1 AND l.purpose='help' AND l.state='ready' AND l.deleted_at=0 AND l.created_at>?2-${WHILE} AND l.created_at>COALESCE((SELECT MAX(e.at) FROM evidence e WHERE e.idea=l.idea AND e.outcome<>'void'),0) AND NOT EXISTS (SELECT 1 FROM taught x WHERE x.idea=l.idea AND x.lesson=l.id) ORDER BY l.created_at`),
    q<MindRow>('SELECT weights, far FROM mind WHERE owner=?1'),
  ]);

  // Someone changed how well a topic is kept: its due dates follow.
  if (await replan(ctx, topicRows.results)) return read(ctx, o);

  const topics = new Map(topicRows.results.map((t) => [t.id, t])), playing = topicRows.results.filter((t) => t.state === 'learning' || (t.id === only && t.state !== 'making'));
  const half = new Map<string, number>(); for (const h of [...halves.results, ...open.results]) half.set(h.topic, (half.get(h.topic) ?? 0) + h.n * weight(h.kind));
  const plans = playing.map((t): PlanTopic => ({ id: t.id, kind: t.kind, keep: t.keep, position: t.position, by: t.by, fresh: counts.results.find((c) => c.topic === t.id)?.n ?? 0, half: half.get(t.id) ?? 0 }));
  // New ideas are taken from one topic after another, so the first few dozen are all that could be reached. A topic with enough half-learned only gets its next ones ready.
  const next = inTurn(plans).flatMap((t) => fresh.results.filter((i) => i.topic === t.id).sort((a, b) => a.position - b.position).slice(0, t.half >= HALF_IN_TOPIC + MORE && !t.by ? 3 : 64)).slice(0, 128);
  const rows = [...new Map([...due.results, ...dueHere.results, ...special.results, ...pairs.results, ...early.results, ...next, ...fresh.results.filter((i) => i.topic === only)].map((i) => [i.id, i])).values()], ids = JSON.stringify(rows.map((i) => i.id));

  // A question about several ideas, a word to spell or a verse, waits until all of them are learned, and is not asked while one of them is put away.
  const parts = (of: string) => `CASE WHEN q.kind='spell' THEN (SELECT ${of} FROM (SELECT value->>'idea' idea FROM json_each(q.body,'$.units')) x LEFT JOIN idea o ON o.id=x.idea LEFT JOIN memory k ON k.idea=x.idea)
        WHEN instr(q.parts,'"idea"')>0 THEN (SELECT ${of} FROM (SELECT value->>'idea' idea FROM json_each(q.parts) WHERE value->>'idea'<>q.idea) x LEFT JOIN idea o ON o.id=x.idea LEFT JOIN memory k ON k.idea=x.idea) END`;
  const [asked, links] = await all(db, [
    db.prepare(`SELECT q.id, q.idea, q.kind, q.rung, q.asked_at, q.origin, ${parts('json_group_array(x.idea)')} tests, ${parts('COALESCE(SUM(k.idea IS NULL OR o.id IS NULL OR o.archived_at>0 OR o.deleted_at>0),0)')} unready,
      CASE WHEN q.origin LIKE 'apart:%' THEN (SELECT e.outcome FROM evidence e WHERE e.idea=q.idea AND e.question=q.id AND e.outcome<>'void' ORDER BY e.at DESC LIMIT 1) END last
      FROM question q WHERE q.idea IN (SELECT value FROM json_each(?)) AND q.state='ready' AND q.deleted_at=0`).bind(ids) as Query<AskedRow>,
    db.prepare(`SELECT l.a, l.b, l.how, (k.idea IS NOT NULL OR i.deleted_at>0 OR i.archived_at>0) met FROM link l JOIN idea i ON i.id=l.b LEFT JOIN memory k ON k.idea=l.b WHERE l.a IN (SELECT value FROM json_each(?1)) UNION ALL SELECT l.b, l.a, l.how, 1 FROM link l WHERE l.how='like' AND l.b IN (SELECT value FROM json_each(?1))`).bind(ids) as Query<{ a: string; b: string; how: 'needs' | 'like'; met: number }>,
  ]);
  const questions = Map.groupBy(asked.results, (x) => x.idea), linked = Map.groupBy(links.results, (l) => l.a), other = new Map(help.results.map((l) => [l.idea, l.id]));
  const ideas = rows.map((i): PlanIdea => ({
    id: i.id, topic: i.topic, position: i.position, kind: i.kind, memory: shown(memoryOf(i)), taught: i.taught_at > 0, help: other.get(i.id) ?? '',
    ready: i.before !== 0 && (linked.get(i.id) ?? []).every((l) => l.how !== 'needs' || !!l.met), like: (linked.get(i.id) ?? []).filter((l) => l.how === 'like').map((l) => l.b),
    questions: (questions.get(i.id) ?? []).map((x): PlanQuestion => ({ id: x.id, kind: x.kind, rung: x.rung, askedAt: x.asked_at, tests: x.tests ? [...new Set([...json<string[]>(x.tests, []), i.id])] : [i.id], ready: !x.unready, apart: x.origin.startsWith('apart:') ? x.origin.split(':')[2] ?? '' : '', missed: x.last === 'miss' })),
  }));

  // The words they did not have, for when the line comes back. Of a verse, those of the idea's own line. The last go that had anything counts.
  const gaps = new Map<string, number[]>();
  for (const d of did.results) if (d.line && d.judged) {
    const j = json<{ diff?: Diff[]; parts?: JudgedPart[] }>(d.judged, {}), lines = d.line.split('\n').map((l) => l.trim()).filter(Boolean), n = lines.length > 1 ? (j.parts ?? []).findIndex((p) => p.idea === d.idea) : 0, open = lines[n] ? reopened(lines[n], missedIn(d.line, j.diff)[n] ?? []) : []; if (open.length) gaps.set(d.idea, open);
  }

  // The day so far, answers and lessons in the order they came.
  const acts = [...[...Map.groupBy(did.results, (d) => d.answer).values()].map((of) => ({ at: of[0]!.at, looks: of.map((d) => ({ idea: d.idea, outcome: d.outcome as Look['outcome'], apart: !!d.origin?.startsWith('apart:'), eased: !!d.eased })) })), ...met.results.map((m) => ({ at: m.at, looks: [{ idea: m.idea, outcome: (m.help ? 'helped' : 'taught') as Look['outcome'], apart: false }] }))].sort((a, b) => a.at - b.at);
  const today = acts.flatMap((a, turn) => a.looks.map((l) => ({ ...l, turn }))), own = pace(latest.results, lessons.results), minutes = prefs.results[0]?.minutes ?? 10, given = [...new Map(did.results.map((d) => [d.answer, d])).values()], last = new Map(did.results.map((d) => [d.idea, d.outcome]));
  const day: PlanInput = { now, tz, pace: own, mind: mindFrom(minds.results[0]), minutes, spent: spent(given.map((d) => ({ kind: d.kind ?? 'recall', rung: d.rung ?? 3, at: d.at, took: d.took })), met.results, own), topics: plans.filter((t) => topics.get(t.id)!.state === 'learning'), ideas, today, lastSeen: seen.results[0]?.at ?? 0 };
  return {
    input: { ...day, topics: only ? plans.filter((t) => t.id === only) : day.topics, first: o.first, more: o.more }, day, topics, pace: own, turns: acts.length,
    answered: given.length, learned: new Set([...met.results.filter((m) => !m.help).map((m) => m.idea), ...did.results.filter((d) => d.already && d.outcome !== 'miss').map((d) => d.idea)]).size, kept: [...last].filter(([, o]) => o !== 'miss').map(([idea]) => idea),
    next: after.results[0]?.due ?? null, gaps,
  };
}
