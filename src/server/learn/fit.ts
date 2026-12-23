/**
 * How one person remembers. Everyone starts with the average of ten thousand people. After about ten days their own answers say more, so
 * the official FSRS optimiser is asked for weights that explain them. It is only believed when it proves itself: it learns from the
 * first four fifths of the answers, and has to predict the last fifth better than the weights in use. Then it learns from all of them.
 *
 * Tried on 144 made-up learners, a third of them with a kind of memory this model does not describe. From 100 answers on it helps: those
 * were predicted far better (log loss 0.02 lower at 150 answers, 0.04 at 1,000), and people who are the average lost little (0.003, then
 * 0.001). A stricter test for believing it did no better. The published benchmark, on 9,999 real people with long histories, says 0.025.
 *
 * A few hundred answers say nothing yet about gaps of months, but the weights that explain them do, and wildly: an ordinary person's next
 * gap could go from 37 days to 107. So no gap may be more than twice as long as those already tested. Followed through eight months in
 * which the weights chose the schedule, people unlike the model then remembered 90% of what came back, give or take 1 (without the limit
 * 2, with everyone's weights 3), from a seventh fewer answers, and nobody else lost anything.
 */
import { createInstance, type WasiBinding } from '@open-spaced-repetition/binding-wasm32-wasip1/workerd';
import optimiser from '@open-spaced-repetition/binding-wasm32-wasip1/wasm.wasm';
import { clipFSRS7Parameters, FSRS7Algorithm, FSRS7_MODEL_BOUNDS, type FSRS7State } from 'ts-fsrs/models/fsrs-7';

/** An answer that moved a memory: when, and how it counted (1 missed, 2 close, 3 right, 4 known before the lesson). */
export interface Counted { at: number; grade: 1 | 2 | 3 | 4 }
export interface Fit { weights: number[]; /** How many answers it learned from. */ answers: number; /** How wrong the weights in use were about answers they had not seen, and how wrong these are. Lower is better. */ was: number; now: number }

/** Fewer say too little. More than this no longer change anything, and have to fit in a Worker's memory. */
export const LEAST = 100, MOST = 20_000;
const DAY = 86_400_000;

/** Twice the longest gap that has been tested twenty times, in days. */
export function far(lives: Counted[][]): number {
  const gaps = lives.flatMap((life) => life.slice(1).map((e, k) => (e.at - life[k]!.at) / DAY)).sort((a, b) => b - a); return Math.max(7, 2 * (gaps[19] ?? 0));
}

/** Mean log loss of some weights on what was answered after `since`. */
export function wrong(lives: Counted[][], weights: readonly number[], since: number): number {
  const model = new FSRS7Algorithm(weights, FSRS7_MODEL_BOUNDS); let loss = 0, n = 0;
  for (const life of lives) {
    let state: FSRS7State | null = null, last = 0;
    for (const { at, grade } of life) {
      const days = state ? Math.max(0, at - last) / DAY : 0;
      if (state && at > since) { const p = model.curve(days, state).retrievability; loss -= Math.log(grade > 1 ? p : 1 - p); n++; }
      state = model.next_state(state, days, grade); last = at;
    }
  }
  return n ? loss / n : 0;
}

/** Weights learned from someone's answers, or null when there are too few, or when they would not have predicted any better. Each life is one idea's answers, oldest first. */
export async function fit(lives: Counted[][], using: readonly number[]): Promise<Fit | null> {
  const asked = lives.flatMap((life, idea) => life.slice(1).map((e, k) => ({ idea, k: k + 1, at: e.at }))).sort((a, b) => a.at - b.at).slice(-MOST);
  if (asked.length < LEAST) return null;
  const cut = asked[Math.floor(asked.length * 0.8)]!.at, tool = await createInstance(optimiser);
  try {
    const { FSRSBindingItem: Item, FSRSBindingReview: Review, computeParameters } = tool.exports as WasiBinding, wanted = new Set(asked.map((a) => a.idea));
    const reviews = new Map([...wanted].map((idea) => [idea, lives[idea]!.map((e, k, all) => new Review(e.grade, k ? Math.max(0, e.at - all[k - 1]!.at) / DAY : 0))]));
    const learn = async (some: typeof asked) => clipFSRS7Parameters(await computeParameters(some.map((a) => new Item(reviews.get(a.idea)!.slice(0, a.k + 1))), { enableShortTerm: true, modelVersion: 'FSRS-7' }));
    const was = wrong(lives, using, cut), now = wrong(lives, await learn(asked.filter((a) => a.at <= cut)), cut);
    return now < was ? { weights: await learn(asked), answers: asked.length, was, now } : null;
  } finally { await tool.dispose(); }
}
