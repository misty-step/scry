/**
 * Years of reviews, made into one memory a note.
 *
 * In Scry a memory belongs to an idea, and a note's cards are ways of asking about the same idea. So of several histories one has to speak for all:
 * the one of the side known least. An idea is as strong as its weakest side, and following that side never asks for more than Anki did.
 * What Anki knew is a floor: if our scheduler reads the same history less kindly, the interval someone earned still stands. Nobody relearns what they know.
 */
import { DAY, dayOf, recallAt, startOf } from '../../../shared/memory.ts';
import type { Outcome } from '../../../shared/types.ts';
import { learn, type Held } from '../../learn/schedule.ts';
import { RESET, type Card, type Seen } from './collection.ts';

export interface Past { at: number; outcome: Outcome; took: number; card: number; /** Whether it moved the memory. */ counts: boolean }
export interface Life {
  memory: Held | null; answers: Past[]; /** First seen; 0 if never, or if they asked Anki to forget it. */ taught: number;
  /** The card to ask first, and which were put away. */ next: number; away: Set<number>; allAway: boolean;
}
const AWAY = -1, NEW = 0, LEARNING = 1, RELEARNING = 3;
const verdict = (ease: number): Outcome => (ease === 1 ? 'miss' : ease === 2 ? 'close' : 'right');

const stands = (m: Held, days: number) => recallAt(m, m.at + days * DAY) >= 0.9;
/** The same memory, made exactly as strong as it takes to last `days`. Both strengths grow together, so its shape stays its own. */
function lasting(m: Held, days: number): Held {
  const by = (k: number): Held => ({ ...m, s: m.s * k, f: m.f * k }); let lo = 1, hi = 1;
  if (stands(m, days)) while (lo > 1e-4 && stands(by(lo), days)) lo /= 2; else while (hi < 1e6 && !stands(by(hi), days)) hi *= 2;
  for (let i = 0; i < 24; i++) { const mid = Math.sqrt(lo * hi); if (stands(by(mid), days)) hi = mid; else lo = mid; } return by(hi);
}
/** An interval someone earned still stands. A day or two after a miss is no such thing. */
export const atLeast = (m: Held, days: number): Held => (days < 3 || stands(m, days) ? m : lasting(m, Math.min(days, 36_500)));

/** One card's reviews through our own scheduler, and which of them moved the memory: the first of each day. */
function replay(idea: string, seen: Seen[], keep: number, tz: string): { held: Held | null; moved: Set<number> } {
  let held: Held | null = null; const moved = new Set<number>();
  for (const r of seen) {
    if (r.kind === RESET) { held = null; moved.clear(); continue; }
    if (!r.ease) continue;                                                                  // moved by hand: not something they answered
    const next = learn(idea, held, { at: r.at, tz, outcome: verdict(r.ease) }, keep); if (next && next.reps !== (held?.reps ?? 0)) moved.add(r.at); held = next;
  }
  return { held, moved };
}

/** A card with an interval and no history. What history would have led here? Right each time it was asked, until it reached this far. */
const ladders = new Map<number, Held[]>();
function ladder(keep: number): Held[] {
  let l = ladders.get(keep);
  if (!l) { l = []; let m: Held | null = null; for (let i = 0, at = Date.UTC(2020, 0, 1, 12); i < 14; i++) { m = learn('', m, { at, tz: 'UTC', outcome: 'right' }, keep)!; l.push(m); at = Math.max(m.due + DAY / 3, at + DAY); } ladders.set(keep, l); }
  return l;
}
type Told = Pick<Card, 's' | 'days' | 'd' | 'ease' | 'reps' | 'lapses'>;
/** What another scheduler said of something: as strong as it takes to last that long. */
export function guessed(c: Told, at: number, keep: number): Held {
  const steps = ladder(keep), days = Math.max(1, c.s || c.days), like = steps.find((m) => stands(m, days)) ?? steps.at(-1)!, d = c.d || (c.ease ? 5 + (2.5 - c.ease / 1000) * (5 / 1.2) : like.d), proven = c.days >= 3 && c.reps >= 2;
  return { ...lasting({ ...like, d: Math.min(10, Math.max(1, d)) }, days), at, state: proven ? 2 : 1, step: 0, reps: Math.max(1, c.reps), lapses: c.lapses, misses: 0, solid: proven, rung: proven ? (Math.min(5, like.rung) as Held['rung']) : 2 };
}

/** The day a card is due, as Scry counts days. `due` is a position for new cards, a moment for ones being learned, and a number of days since the collection began for the rest. */
function dueDay(c: Card, born: number, tz: string, last: number): number {
  if (c.type === LEARNING || c.type === RELEARNING || c.due > 1_000_000) return Math.max(last ? dayOf(last, tz) + 1 : 0, dayOf(c.due > 1_000_000 ? c.due * 1000 : (born + c.due * 86_400 + 8 * 3600) * 1000, tz));
  return dayOf((born + c.due * 86_400 + 8 * 3600) * 1000, tz);                              // eight hours in, so a clock change cannot push it over midnight
}

const allAwayOf = (cards: unknown[], away: Set<number>) => cards.length > 0 && away.size === cards.length;
export function remember(idea: string, cards: { card: Card; seen: Seen[] }[], born: number, keep: number, tz: string, now: number): Life {
  const away = new Set(cards.filter(({ card }) => card.queue === AWAY).map(({ card }) => card.ord)), started = cards.filter(({ card }) => card.type !== NEW), use = started.filter(({ card }) => !away.has(card.ord)), from = use.length ? use : started;
  const strength = (c: Card) => (c.type === LEARNING ? 0 : c.s || c.days), lead = from.toSorted((a, b) => strength(a.card) - strength(b.card) || b.seen.length - a.seen.length)[0];
  const spoken = lead ? replay(idea, lead.seen, keep, tz) : null, answers: Past[] = [];
  for (const { card, seen } of cards) for (const r of seen) if (r.ease && r.kind !== RESET) answers.push({ at: r.at, outcome: verdict(r.ease), took: r.took, card: card.ord, counts: card === lead?.card && !!spoken?.moved.has(r.at) });
  answers.sort((a, b) => a.at - b.at);
  // Another side looked at since then is evidence about the same idea, and leaves nothing in the log that the memory has not heard of.
  if (spoken?.held && !allAwayOf(cards, away)) for (const a of answers) if (a.at > spoken.held.at && a.card !== lead!.card.ord && !away.has(a.card)) { const next = learn(idea, spoken.held, { at: a.at, tz, outcome: a.outcome }, keep); if (next && next.reps > spoken.held.reps) a.counts = true; if (next) spoken.held = next; }
  const none = { answers, away, allAway: allAwayOf(cards, away) };
  if (!lead) return { memory: null, taught: 0, next: cards.find(({ card }) => !away.has(card.ord))?.card.ord ?? 0, ...none };

  const c = lead.card, day = dueDay(c, born, tz, lead.seen.at(-1)?.at ?? 0), last = spoken!.held?.at ?? Math.min(now, startOf(day - Math.max(1, c.days), tz) + 8 * 3_600_000);
  const held = spoken!.held ? atLeast(spoken!.held, strength(c)) : guessed(c, last, keep);
  let first = lead, soonest = day; for (const x of from) { const d = dueDay(x.card, born, tz, x.seen.at(-1)?.at ?? 0); if (d < soonest) { soonest = d; first = x; } }
  // A log may have been cut short. Anki's own count of how often it slipped has not.
  return { memory: { ...held, lapses: Math.max(held.lapses, ...from.map((x) => x.card.lapses)), due: startOf(soonest, tz) }, taught: answers.find((a) => a.card === c.ord)?.at ?? last, next: first.card.ord, ...none };
}
