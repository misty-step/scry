/**
 * What comes next. Pure: the same day in the same state always gives the same plan. SPEC.md, "What comes next", says the same in words.
 * read.ts finds the few ideas that could matter today; this puts them in order.
 */
import { dayOf, MINUTE, nextDay, recallAt, type Mind } from '../../shared/memory.ts';
import type { Because, IdeaKind, Memory, Outcome, QuestionKind, TopicKind } from '../../shared/types.ts';
import type { Pace } from './pace.ts';

/** Enough about a question to choose it. */
export interface PlanQuestion {
  id: string; kind: QuestionKind; rung: number; askedAt: number;
  /** The ideas it tests, and whether all of them have been learned. */ tests: string[]; ready: boolean;
  /** The idea this tells its own idea from. Such a question is used for nothing else. */ apart: string; /** The last answer to it was a miss. */ missed: boolean;
}
export interface PlanIdea {
  id: string; topic: string; position: number; kind: IdeaKind; memory: Memory | null; taught: boolean;
  /** Everything it builds on is learned. In a text: the line before it has been recalled. */ ready: boolean;
  /** Ideas it is easily confused with. */ like: string[];
  questions: PlanQuestion[];
  /** A different explanation that is ready, unseen, and newer than their last answer. */ help: string;
}
export interface PlanTopic { id: string; kind: TopicKind; keep: number; position: number; by: number; /** Ideas not met yet. Only counted where there is a date to meet them by */ fresh: number; /** Met but never solid yet, by weight */ half: number }
/** One thing that happened to one idea today. A spelled word is several, all of the same `turn`. taught: its first lesson · helped: another explanation */
export interface Look { idea: string; turn: number; outcome: Outcome | 'taught' | 'helped'; apart: boolean; /** A line of which only a few words were open */ eased?: boolean }
export interface PlanInput {
  now: number; tz: string; pace: Pace; /** How they remember. Left out: like everyone */ mind?: Mind;
  /** For the day, and how much of it is gone. */ minutes: number; spent: number;
  /** Only topics being learned, or the one they asked for. */ topics: PlanTopic[]; ideas: PlanIdea[];
  /** Oldest first. */ today: Look[];
  /** When they last answered before today. 0 if never. */ lastSeen: number;
  /** A question to begin with, if it is still worth asking. */ first?: string;
  /** Past the day's plan, because they asked for more. */ more?: boolean;
}
export interface Planned { do: 'ask' | 'learn'; idea: string; because: Because; /** To ask */ question?: string; /** To show, when it is not the usual one */ lesson?: string; /** How much of a line is covered on the way back from a miss, whatever the question says */ hide?: 'some' | 'most' }

/** Ideas met but never solid yet: at most this much in one topic, and this much in all. */
export const HALF_IN_TOPIC = 5, HALF_IN_ALL = 9;
/** And this much on top when they ask for more. */
export const MORE = 3;
/** A letter or a word is half as much to hold as an idea or a line of a poem. */
export const weight = (kind: IdeaKind) => (kind === 'concept' || kind === 'line' ? 1 : 0.5);
/** Others that come between a miss and asking again. */
const BETWEEN = 2;
/** After this many misses in a day an idea is left alone until tomorrow. */
export const REST = 3;
/** Answers that come between one new idea and the next, while there are any to give. */
const WARM = 3;
/** Pairs told apart in a day, and days before the same pair again. */
const PAIRS = 2, WEEK = 7;
/** Days away after which coming back should feel good. */
const AWAY = 3;
/** How many to look at early, when they want more and nothing is due. */
export const EARLY = 8;

/** Steps that stay together. One, except in a text. */
interface Unit { steps: Planned[]; ideas: PlanIdea[]; topic: PlanTopic; /** How far recall is above its target */ gap: number }
const byName = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

export function plan(input: PlanInput): Planned[] {
  const { now, tz, pace, today, more } = input, tomorrow = nextDay(now, tz);
  const topics = new Map(input.topics.map((t) => [t.id, t])), last = new Map(today.map((l) => [l.idea, l]));
  // What they met last first, then in the order of the library, so that nothing depends on the order things were read in.
  const place = (i: PlanIdea) => topics.get(i.topic)!.position, ideas = input.ideas.filter((i) => topics.has(i.topic)).sort((a, b) => (last.get(b.id)?.turn ?? -1) - (last.get(a.id)?.turn ?? -1) || place(a) - place(b) || a.position - b.position || byName(a, b)), idea = new Map(ideas.map((i) => [i.id, i]));
  const misses = (id: string) => today.filter((l) => l.idea === id && l.outcome === 'miss').length, turn = (today.at(-1)?.turn ?? -1) + 1;

  const planned = new Set<string>(); let left = more ? Infinity : (input.minutes - input.spent) * MINUTE;
  const cost = (p: Planned) => { const i = idea.get(p.idea)!, q = i.questions.find((x) => x.id === p.question); return p.do === 'learn' ? pace.learn(i.kind) : pace.ask(q!.kind, q!.rung) + pace.read; };
  const take = (u: Unit) => { for (const p of u.steps) left -= cost(p); for (const i of u.ideas) planned.add(i.id); return u; };
  const unit = (steps: Planned[], of: PlanIdea[]): Unit => ({ steps, ideas: of, topic: topics.get(of[0]!.topic)!, gap: of.reduce((n, i) => n + recallAt(i.memory, now, input.mind) - topics.get(i.topic)!.keep, 0) / of.length });
  const teach = (i: PlanIdea, lesson?: string): Unit => unit([{ do: 'learn', idea: i.id, because: lesson ? 'easier' : 'new', ...(lesson ? { lesson } : {}) }], [i]);
  const isDue = (i: PlanIdea) => !!i.memory?.reps && i.memory.due < tomorrow;
  /** A line they are stuck on, or a letter that is not solid yet. It is asked by itself first, and a verse or a word that holds it waits. */
  const shaky = (id: string) => { const i = idea.get(id); return !!i?.memory && (isDue(i) || last.has(id)) && (topics.get(i.topic)!.kind === 'text' ? i.memory.misses > 1 : !i.memory.solid); }, calm = (q: PlanQuestion) => q.tests.length < 2 || !q.tests.some(shaky);
  /** A question about one idea. After two misses in a row, a different explanation if there is one, or else the easiest question there is. */
  const ask = (i: PlanIdea, because: Because, wider = false): Unit[] => {
    if (i.help && !wider) return [teach(i, i.help)];
    const stuck = (i.memory?.misses ?? 0) >= 2, why = stuck ? 'easier' : because, q = choose({ ...i, questions: prefer(prefer(i.questions.filter(usable), calm), (x) => !wider || x.rung > 1) }, why, topics.get(i.topic)!.kind);
    // A line that was missed today comes back with a few words open, then once more with most of them.
    const hide = q?.kind !== 'recite' || i.kind !== 'line' || q.tests.length > 1 || !misses(i.id) ? {} : { hide: wider ? 'most' as const : 'some' as const };
    return q ? [unit([{ do: 'ask', idea: i.id, because: why, question: q.id, ...hide }], [i])] : [];
  };

  // First of all a question they came for, then whatever has just been explained.
  const front: Unit[] = [];
  for (const i of ideas) {
    const q = input.first ? i.questions.find((x) => x.id === input.first && x.ready) : undefined;
    // One they missed earlier today was on its way back already, unless it is to be explained another way first.
    const again = last.get(i.id)?.outcome === 'miss' && misses(i.id) < REST && !i.help;
    if (q && i.memory?.reps && (again || (!last.has(i.id) && (isDue(i) || !i.memory.solid)))) front.unshift(take(unit([{ do: 'ask', idea: i.id, because: again ? 'again' : isDue(i) ? 'due' : 'early', question: q.id }], [i])));
  }
  for (const i of ideas) {
    if (planned.has(i.id)) continue;
    const look = last.get(i.id)?.outcome;
    // They said they knew it and did not.
    if (look === 'miss' && !i.memory && !i.taught) front.push(take(teach(i)));
    else if (i.taught && !i.memory) front.push(...ask(i, 'new').map(take));
    else if (look === 'helped' && (i.memory!.misses || isDue(i))) front.push(...ask(i, i.memory!.misses ? 'easier' : 'due').map(take));
    // They asked for another explanation, and it is ready.
    else if (i.help && look !== 'helped' && !i.memory?.misses && !misses(i.id)) front.push(take(teach(i, i.help)));
  }

  // 1. Missed today: once a few others have come between. A line they then had with a few words open, once more in the same way.
  const further = (l: Look) => l.outcome === 'right' && !!l.eased && misses(l.idea) > 0;
  const again = [...last.values()].filter((l) => (l.outcome === 'miss' || further(l)) && idea.get(l.idea)?.memory && !planned.has(l.idea) && misses(l.idea) < REST).flatMap((l) => ask(idea.get(l.idea)!, 'again', further(l)).map((u) => ({ ...take(u), wait: Math.max(0, BETWEEN - (turn - 1 - l.turn)) }))).sort((a, b) => a.wait - b.wait);

  // 2. Due: weakest first. After days away, or when it does not all fit, strongest first: as much is kept either way, and it feels better. What does not fit waits.
  const due = together(ideas.filter((i) => isDue(i) && !last.has(i.id) && !planned.has(i.id))), full = due.reduce((n, u) => n + u.steps.reduce((m, p) => m + cost(p), 0), 0) > left;
  const away = input.lastSeen > 0 && dayOf(now, tz) - dayOf(input.lastSeen, tz) > AWAY, strongest = full || away, fits: Unit[] = [];
  // Even then something new comes, one idea a day.
  const treat = full && !away && !today.some((l) => l.outcome === 'taught') ? inTurn(input.topics).flatMap((t) => introducible(t, ideas)).find((i) => pace.learn(i.kind) < (input.minutes * MINUTE) / 4) : undefined, fresh = treat ? [take(teach(treat))] : [];
  for (const u of due.sort((a, b) => (strongest ? b.gap - a.gap : a.gap - b.gap) || byName(a.ideas[0]!, b.ideas[0]!))) if (left > 0) fits.push(take(u));
  let line = mixed(fits);

  // 3. Ideas that get mixed up, asked against each other.
  for (const u of pairs().slice(0, Math.max(0, PAIRS - new Set(today.filter((l) => l.apart).map((l) => l.turn)).size))) if (left > 0) line.push(take(u));

  // 4. New ideas, a few at a time, so that yesterday's have settled before more arrive.
  let half = input.topics.reduce((n, t) => n + t.half, 0);
  for (const t of inTurn(input.topics)) {
    // With a date to meet, as many a day as it takes.
    const need = t.by > now ? (t.fresh / Math.max(1, dayOf(t.by, tz) - dayOf(now, tz))) * 1.3 + 1 : 0, most = Math.max(HALF_IN_TOPIC, need) + (more ? MORE : 0), over = Math.max(HALF_IN_ALL, need) + (more ? MORE : 0); let own = t.half;
    for (const i of introducible(t, ideas)) {
      const u = teach(i), q = choose(i, 'new', t.kind)!, w = weight(i.kind); if (own + w > most || half + w > over || left < cost(u.steps[0]!)) break;
      take(u); left -= pace.ask(q.kind, q.rung) + pace.read; own += w; half += w;
      // The next line of a text follows the lines before it.
      const before = t.kind === 'text' ? line.find((x) => x.topic === t) : undefined; if (before) before.steps.push(...u.steps); else fresh.push(u);
    }
  }

  // 5. They asked for more and there is nothing: the weakest, early.
  if (more && !front.length && !again.length && !line.length && !fresh.length) line = mixed(ideas.filter((i) => i.memory?.reps && !last.has(i.id)).flatMap((i) => ask(i, 'early')).sort((a, b) => a.gap - b.gap || byName(a.ideas[0]!, b.ideas[0]!)).slice(0, EARLY));

  // New ideas sit among the due ones, because learning is easier once warm. The last question is the one they are likeliest to get.
  const end = line.filter((u) => u.steps[0]!.because === 'due' && u.topic.kind !== 'text').sort((a, b) => b.gap - a.gap)[0]; if (end) line = line.filter((u) => u !== end);
  const lesson = today.filter((l) => l.outcome === 'taught' || l.outcome === 'helped').at(-1); let at = WARM - (turn - 1 - (lesson?.turn ?? -1));
  for (const u of fresh) { insert(line, at, u); at += WARM + 1; }
  if (end) line.push(end);
  // A text that has been begun is gone through before anything else, except a line of its own that was missed.
  const open = topics.get(idea.get(today.at(-1)?.idea ?? '')?.topic ?? ''), first = line.filter((u) => u.topic === open && open.kind === 'text'), out = [...front, ...first, ...line.filter((u) => !first.includes(u))];
  for (const u of again) insert(out, u.wait, u, front.length + (u.topic === open ? 0 : first.length));
  return out.flatMap((u) => u.steps);

  /** Put something after `steps` others, or at the end, but not before the unit at `from` and never in the middle of one. */
  function insert(units: Unit[], steps: number, u: Unit, from = 0) { let k = 0; for (let n = 0; k < units.length && (n < steps || k < from); k++) n += units[k]!.steps.length; units.splice(k, 0, u); }

  /** Lines of one text are asked together and in order. Where one question covers several due ideas, a verse or a spelled word, it is asked instead of each. */
  function together(due: PlanIdea[]): Unit[] {
    return [...Map.groupBy(due, (i) => i.topic)].flatMap(([id, list]) => {
      const text = topics.get(id)!.kind === 'text', open = new Map(list.map((i) => [i.id, i])), units: Unit[] = [], several = list.flatMap((i) => i.questions.filter((q) => usable(q) && q.tests.length > 1 && calm(q)));
      for (;;) {
        const best = several.map((q) => ({ q, of: q.tests.flatMap((t) => open.get(t) ?? []) })).filter(({ q, of }) => of.length > 1 && of.length * 2 >= q.tests.length).sort((a, b) => b.of.length - a.of.length || a.q.askedAt - b.q.askedAt || byName(a.q, b.q))[0]; if (!best) break;
        units.push(unit([{ do: 'ask', idea: list.find((i) => i.questions.includes(best.q))!.id, because: 'due', question: best.q.id }], best.of)); for (const i of best.of) open.delete(i.id);
      }
      const done = new Set(units.flatMap((u) => u.ideas)); units.push(...list.filter((i) => !done.has(i)).flatMap((i) => ask(i, 'due'))); if (!text || !units.length) return units;
      const start = (u: Unit) => Math.min(...u.ideas.map((i) => i.position)), whole = units.sort((a, b) => start(a) - start(b)); return [unit(whole.flatMap((u) => u.steps), whole.flatMap((u) => u.ideas))];
    });
  }

  /** Pairs that could be told apart today, the one waiting longest first. Not the same pair within a week, unless it was missed. */
  function pairs(): Unit[] {
    const known = (id: string) => { const m = idea.get(id)?.memory; return !!m?.reps && !m.misses; }, sides = ideas.flatMap((i) => i.questions.filter((q) => q.apart && q.ready && known(i.id) && known(q.apart)).map((q) => ({ i, q })));
    return [...Map.groupBy(sides, ({ i, q }) => [i.id, q.apart].sort().join()).values()].flatMap((of) => {
      const latest = of.reduce((a, b) => (b.q.askedAt > a.q.askedAt ? b : a)).q, ago = latest.askedAt ? dayOf(now, tz) - dayOf(latest.askedAt, tz) : Infinity; if (ago < (latest.missed ? 1 : WEEK)) return [];
      const { i, q } = of.sort((a, b) => a.q.askedAt - b.q.askedAt || Number(last.has(a.i.id)) - Number(last.has(b.i.id)) || byName(a.q, b.q))[0]!; return [{ ...unit([{ do: 'ask', idea: i.id, because: 'apart', question: q.id }], [i]), ago }];
    }).sort((a, b) => b.ago - a.ago || byName(a.ideas[0]!, b.ideas[0]!));
  }

  /** Keep the order, but change topic where that costs little, and never ask two lookalikes in a row. */
  function mixed(list: Unit[]): Unit[] {
    const rest = [...list], out: Unit[] = [], alike = (a: Unit, b: Unit) => a.ideas.some((i) => b.ideas.some((j) => i.like.includes(j.id)));
    while (rest.length) {
      const prev = out.at(-1); let k = prev ? rest.findIndex((u, n) => n < 4 && u.topic !== prev.topic && !alike(prev, u)) : 0;
      if (k < 0) k = rest.findIndex((u) => !alike(prev!, u));
      out.push(...rest.splice(Math.max(0, k), 1));
    }
    return out;
  }
}

/** Topics in the order their new ideas are taken: the nearest date first, then as they are arranged. */
export const inTurn = (topics: PlanTopic[]) => [...topics].sort((a, b) => (a.by || Infinity) - (b.by || Infinity) || a.position - b.position || byName(a, b));
const notMet = (t: PlanTopic, ideas: PlanIdea[]) => ideas.filter((i) => i.topic === t.id && !i.taught && !i.memory && i.questions.some(usable)).sort((a, b) => a.position - b.position || byName(a, b));
/** What can be introduced in a topic now, in order: a text one line at a time, anything else once what it builds on is learned. If everything waits for something else, the first goes ahead. */
function introducible(t: PlanTopic, ideas: PlanIdea[]): PlanIdea[] {
  const fresh = notMet(t, ideas), ready = fresh.filter((i) => i.ready); if (t.kind === 'text') return fresh.slice(0, 1).filter((i) => i.ready);
  return ready.length || t.half ? ready : fresh.slice(0, 1);
}
/** The next ideas to be introduced, whether or not today has room for them, so that their lessons can be drawn beforehand. */
export const coming = (input: PlanInput, n: number): string[] => inTurn(input.topics).flatMap((t) => { const now = introducible(t, input.ideas); return [...now, ...notMet(t, input.ideas).filter((i) => !now.includes(i))]; }).slice(0, n).map((i) => i.id);

/** Not waiting for something else to be learned, and not kept for telling two ideas apart. */
export const usable = (q: PlanQuestion) => q.ready && !q.apart;
const prefer = <T>(list: T[], ok: (x: T) => boolean) => { const some = list.filter(ok); return some.length ? some : list; };
/** The question for this visit. */
export function choose(i: PlanIdea, because: Because, topic: TopicKind): PlanQuestion | undefined {
  const m = i.memory, back = because === 'again' || because === 'easier' || !!m?.misses, rung = because === 'easier' || (because === 'again' && i.kind === 'line') ? 1 : m?.rung ?? 2;
  let pool = i.questions.filter(usable); if (topic === 'text') pool = prefer(pool, (q) => q.tests.length < 2);
  // What is kept of a line is its words. Knowing what it means is worth a guess before the lesson, and proves nothing about them.
  if (i.kind === 'line') pool = prefer(pool, (q) => q.kind === 'recite');
  // Choosing from a list proves little. It is for the way back from a miss, when nothing else is as close.
  if (!back) pool = prefer(pool, (q) => q.kind !== 'choose');
  // Once recalled, another wording every time, wherever there is one. The words of a text never change.
  if (i.kind !== 'line' && m?.reps && !back) { const latest = Math.max(...pool.map((q) => q.askedAt)); if (latest > 0) pool = prefer(pool, (q) => q.askedAt < latest); }
  // As near as there is to the rung they are on. Of two as near, one they have to recall, except when they are stuck: then the one with the answer in it.
  const far = (q: PlanQuestion) => Math.abs(q.rung - rung), given = (q: PlanQuestion) => Number((q.kind === 'choose') !== (because === 'easier'));
  return [...pool].sort((a, b) => far(a) - far(b) || given(a) - given(b) || (back ? a.rung - b.rung : b.rung - a.rung) || a.askedAt - b.askedAt || byName(a, b))[0];
}
