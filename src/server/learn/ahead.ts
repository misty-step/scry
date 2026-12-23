/**
 * How many minutes a day the coming weeks will take. No dice: every memory is taken forward day by day, and where it could be recalled
 * or missed it divides into a share of each. Shares that are alike move on together, so thousands of ideas take a few milliseconds and
 * the same library always gives the same answer. New ideas arrive as the plan would bring them.
 */
import type { FSRS7State } from 'ts-fsrs/models/fsrs-7';
import { EVERYONE, MINUTE, type Mind } from '../../shared/memory.ts';
import type { IdeaKind, Memory, QuestionKind, Rung, TopicKind } from '../../shared/types.ts';
import type { Pace } from './pace.ts';
import { choose, HALF_IN_ALL, HALF_IN_TOPIC, weight, type PlanQuestion } from './planner.ts';
import { AT_MOST, FIRST_AT_MOST, modelOf } from './schedule.ts';

/** One memory, with days counted from today. */
export interface Upheld { kind: IdeaKind; s: number; f: number; d: number; /** Days since it was asked */ ago: number; /** Days until it is due. 0 or less: today */ due: number; rung: number; reps: number; /** Has been solid, even if it was missed since */ solid: boolean; /** The next check is tomorrow, whatever the model says */ step: boolean; /** How many like it this one stands for */ times: number }
export interface Ahead { id: string; kind: TopicKind; keep: number; /** Days until it should be known. 0: no date */ by: number; /** In the order they will be met */ fresh: { kind: IdeaKind; n: number }[]; held: Upheld[] }
export interface Coming { minutes: number; pace: Pace; /** How they remember. Left out: like everyone */ mind?: Mind; /** The questions there are for some ideas of each kind, and how many ideas that was */ asks: { of: IdeaKind; kind: QuestionKind; rung: number; n: number; ideas: number }[]; /** In the order their new ideas are taken */ topics: Ahead[] }
/** For each day, starting today. */
export interface Days { minutes: number[]; reviews: number[]; fresh: number[]; /** New ideas not met by the end */ left: number }

const MISS = 1, GOOD = 3;
/** A miss is asked again the same day until it is right, and most are right the next time. */
const AGAIN = 1.17;
/** Asked right after the lesson, most people have it. */
const FIRST = 0.92;
/** A share of one idea smaller than this is let go. */
const TINY = 0.0001;

/** What a memory comes to, for one person. */
function memoryOf(mind: Mind) {
  const model = modelOf(mind), state = (m: Pick<Crowd, 's' | 'f' | 'd'>): FSRS7State => ({ stability: m.s, stabilityFast: m.f, difficulty: m.d });
  return {
    days: (m: FSRS7State, keep: number, most = AT_MOST) => Math.min(most, mind.far, Math.max(1, Math.round(model.next_interval(m, keep)))),
    after: (m: Crowd | null, outcome: 1 | 3): FSRS7State => model.next_state(m && state(m), m?.since ?? 0, outcome),
    right: (c: Crowd) => model.curve(c.since, state(c)).retrievability,
  };
}

/** `n` ideas that are alike, or a share of one, last asked `since` days before they are due. */
interface Crowd { kind: IdeaKind; /** The topic, while they have never been solid */ fresh: string; s: number; f: number; d: number; since: number; rung: number; /** Which question they had last */ was: number; n: number }
type Asked = { minutes: number; which: number };
/** What the next question takes, chosen by the plan's own rule from what an ordinary idea of the kind has. */
type Cost = (kind: IdeaKind, rung: number, was: number, missed?: boolean) => Asked;

/** What an idea of a kind has when nobody has written it any questions yet. */
const WRITTEN: Record<IdeaKind, [QuestionKind, number][]> = { concept: [['choose', 1], ['recall', 3], ['recall', 4], ['recall', 5]], fact: [['choose', 1], ['recall', 3]], word: [['choose', 1], ['recall', 3]], number: [['choose', 1], ['recall', 3]], symbol: [['choose', 1], ['recall', 3]], place: [['place', 2], ['place', 3]], line: [['recite', 1], ['recite', 2], ['recite', 3]] };
function costs({ asks, pace }: Coming): Cost {
  const has = new Map<IdeaKind, PlanQuestion[]>(), known = new Map<string, Asked>();
  const usual = (of: IdeaKind) => {
    const own = asks.filter((a) => a.of === of), often = own.flatMap((a) => Array.from({ length: Math.min(3, Math.round(a.n / a.ideas)) }, (): [QuestionKind, number] => [a.kind, a.rung])), most = own.sort((a, b) => b.n - a.n)[0];
    return (often.length ? often : most ? [[most.kind, most.rung] as [QuestionKind, number]] : WRITTEN[of]).map(([kind, rung], n): PlanQuestion => ({ id: String(n), kind, rung, askedAt: 0, tests: [], ready: true, apart: '', missed: false }));
  };
  return (kind, rung, was, missed = false) => {
    const key = `${kind} ${rung} ${was} ${missed}`; let v = known.get(key); if (v) return v;
    let list = has.get(kind); if (!list) has.set(kind, (list = usual(kind)));
    const q = choose({ id: '', topic: '', position: 0, kind, taught: true, ready: true, like: [], help: '', memory: { rung: rung as Rung, reps: 1, misses: missed ? 1 : 0 } as Memory, questions: list.map((x, n) => ({ ...x, askedAt: n === was ? 1 : 0 })) }, missed ? 'again' : 'due', 'subject')!;
    known.set(key, (v = { minutes: (pace.ask(q.kind, q.rung) + pace.read) / MINUTE, which: Number(q.id) })); return v;
  };
}

/** What a day of asking comes to. */
interface Load { looks: number; minutes: number; /** By topic: how much is still half-learned at the end of it */ half: Map<string, number> }
/** Everything kept at one strength, by the day on which it is next asked. */
class Crowds {
  private on: Map<string, Crowd>[];
  constructor(private keep: number, private end: number, private cost: Cost, private memory: ReturnType<typeof memoryOf>) { this.on = Array.from({ length: end }, () => new Map()); }

  add(day: number, c: Crowd): void {
    if (day >= this.end || c.n < TINY) return;
    const key = `${c.kind} ${c.fresh} ${((c.rung * 16 + c.was) * 16 + Math.round(c.d)) * 64 + Math.round(Math.log2(c.s) * 2)}`, like = this.on[day]!.get(key); if (!like) return void this.on[day]!.set(key, c);
    const n = like.n + c.n, k = c.n / n; for (const x of ['s', 'f', 'd', 'since'] as const) like[x] += (c[x] - like[x]) * k; like.n = n;
  }
  /** A memory as it is now. At another strength than its own it comes due on another day. */
  hold(topic: string, h: Upheld, moved: boolean): void {
    const c: Crowd = { kind: h.kind, fresh: h.solid ? '' : topic, s: h.s, f: h.f, d: h.d, since: 0, rung: h.rung, was: -1, n: h.times }, m = { stability: h.s, stabilityFast: h.f, difficulty: h.d };
    const due = Math.max(0, !moved ? h.due : h.step ? 1 - h.ago : this.memory.days(m, this.keep, h.reps === 1 ? FIRST_AT_MOST : AT_MOST) - h.ago); this.add(due, { ...c, since: due + h.ago });
  }
  /** `n` new ideas, taught and asked today. */
  meet(day: number, topic: string, kind: IdeaKind, n: number): Load {
    const q = this.cost(kind, 2, -1), again = this.cost(kind, 1, q.which, true), next = (m: FSRS7State, rung: number, was: number, share: number) => this.add(day + 1, { kind, fresh: topic, s: m.stability, f: m.stabilityFast, d: m.difficulty, since: 1, rung, was, n: n * share });
    next(this.memory.after(null, GOOD), 3, q.which, FIRST); next(this.memory.after(null, MISS), 1, again.which, 1 - FIRST);
    return { looks: n * (1 + (1 - FIRST) * AGAIN), minutes: n * (q.minutes + (1 - FIRST) * AGAIN * again.minutes), half: new Map() };
  }
  /** Ask everything that is due on this day. */
  live(day: number): Load {
    const load: Load = { looks: 0, minutes: 0, half: new Map() };
    for (const c of this.on[day]!.values()) {
      const right = this.memory.right(c), missed = c.n * (1 - right), q = this.cost(c.kind, c.rung, c.was), down = Math.max(1, c.rung - 1), again = this.cost(c.kind, down, q.which, true);
      load.looks += c.n + missed * AGAIN; load.minutes += c.n * q.minutes + missed * AGAIN * again.minutes;
      if (c.fresh) load.half.set(c.fresh, (load.half.get(c.fresh) ?? 0) + missed * weight(c.kind));
      if (c.n * right >= TINY) { const m = this.memory.after(c, GOOD), next = this.memory.days(m, this.keep); if (day + next < this.end) this.add(day + next, { ...c, fresh: '', s: m.stability, f: m.stabilityFast, d: m.difficulty, since: next, rung: Math.min(5, c.rung + 1), was: q.which, n: c.n * right }); }
      if (missed >= TINY && day + 1 < this.end) { const m = this.memory.after(c, MISS); this.add(day + 1, { ...c, s: m.stability, f: m.stabilityFast, d: m.difficulty, since: 1, rung: down, was: again.which, n: missed }); }
    }
    this.on[day]!.clear(); return load;
  }
}

/**
 * Look `end` days ahead. Give `only` to count one topic: the others still take their share of the day. Then ask as often as you like what
 * another strength would take.
 */
export function ahead(c: Coming, end: number, only?: string): (keep?: number) => Days {
  const cost = costs(c), memory = memoryOf(c.mind ?? EVERYONE), mine = c.topics.filter((t) => !only || t.id === only), others = c.topics.filter((t) => !mine.includes(t));
  const kept = [...Map.groupBy(others, (t) => t.keep)].map(([keep, topics]) => { const all = new Crowds(keep, end, cost, memory); for (const t of topics) for (const h of t.held) all.hold(t.id, h, false); return all; }), theirs = Array.from({ length: end }, (_, day) => kept.map((k) => k.live(day)));

  return (keep) => {
    const crowds = new Map<string, Crowds>(), at = (own: boolean, k: number) => { const key = `${own} ${k}`; let all = crowds.get(key); if (!all) crowds.set(key, (all = new Crowds(k, end, cost, memory))); return all; };
    for (const t of mine) for (const h of t.held) at(true, keep ?? t.keep).hold(t.id, h, keep !== undefined && keep !== t.keep);
    const queue = new Map(c.topics.map((t) => [t.id, t.fresh.map((f) => ({ ...f }))])), unmet = (t: Ahead) => queue.get(t.id)!.reduce((n, f) => n + f.n, 0), out: Days = { minutes: [], reviews: [], fresh: [], left: 0 };
    for (let day = 0; day < end; day++) {
      let room = c.minutes, minutes = 0, looks = 0, fresh = 0, met = 0, held = 0; const half = new Map<string, number>();
      const count = (l: Load, own: boolean) => { room -= l.minutes; if (own) { minutes += l.minutes; looks += l.looks; } for (const [t, n] of l.half) { half.set(t, (half.get(t) ?? 0) + n); held += n; } };
      for (const l of theirs[day]!) count(l, false);
      for (const [key, all] of crowds) count(all.live(day), key.startsWith('true'));
      // As in the plan: a few at a time, more when there is a date to meet, and one a day even when the rest takes all there is.
      const full = room <= 0;
      for (const t of c.topics) {
        const own = mine.includes(t), all = at(own, own ? keep ?? t.keep : t.keep), need = t.by > day ? (unmet(t) / (t.by - day)) * 1.3 + 1 : 0;
        for (const f of queue.get(t.id)!) {
          if (f.n <= TINY) continue;
          const learn = c.pace.learn(f.kind) / MINUTE, each = learn + cost(f.kind, 2, -1).minutes, w = weight(f.kind), may = Math.min(Math.max(HALF_IN_TOPIC, need) - (half.get(t.id) ?? 0), Math.max(HALF_IN_ALL, need) - held) / w;
          // The last one starts if there is still time for its lesson, which on average leaves this much room.
          const n = Math.min(f.n, full ? (!met && learn < c.minutes / 4 ? 1 : 0) : Math.max(0, Math.min(may, (room - learn) / each + 0.5))); if (n <= TINY) break;
          count(all.meet(day, t.id, f.kind, n), own); room -= n * learn; if (own) { minutes += n * learn; fresh += n; }
          f.n -= n; met += n; half.set(t.id, (half.get(t.id) ?? 0) + n * w); held += n * w; if (f.n > TINY) break;
        }
      }
      out.minutes.push(minutes); out.reviews.push(looks); out.fresh.push(fresh);
    }
    out.left = mine.reduce((n, t) => n + unmet(t), 0); return out;
  };
}
