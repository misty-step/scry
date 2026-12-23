import { reopened } from '../../shared/judge';
import type { Outcome, Step, Today } from '../../shared/types';

/** Something done on this device. */
export interface Done {
  key: string; idea: string; outcome: Outcome | 'waiting' | 'taught';
  /** The step it answered, to ask again after a miss. */ step: Step;
  /** The server's last plan already takes it into account. */ known: boolean;
  /** The words of a line they did not have, counted from 0. */ missed?: number[];
}
/** What is kept on the device, so a session can start without a connection. */
export interface Pack { at: number; steps: Step[]; today: Today; done: Done[] }

/** A missed idea comes back after this many others. */
const BETWEEN = 2;

type Ask = Extract<Step, { do: 'ask' }>;
/** The line a step asks for by itself, if that is what it does. */
const lineOf = (s: Step) => (s.do === 'ask' && s.idea.kind === 'line' && s.question.body.kind === 'recite' && !s.question.body.line.includes('\n') ? s.question.body : null);
/** The same question once more, with so much of its line covered. The server judges by what was asked for, not by how much was covered, so it needs no question of its own. */
const covered = (s: Ask, hide: 'some' | 'most', gaps?: number[]): Ask => { const { gaps: _, ...rest } = s; return { ...rest, question: { ...s.question, body: { ...s.question.body, hide } as Ask['question']['body'] }, ...(gaps ? { gaps } : {}) }; };

/**
 * What comes next, from the server's last plan and what has been done here since. Pure.
 * The server decides. This only takes out what is already done and brings a miss back, so that the next question
 * is there on the next frame, and a whole session works without a connection.
 */
export function upcoming(plan: readonly Step[], done: readonly Done[]): Step[] {
  const latest = new Map(done.filter((d) => !d.known).map((d) => [d.idea, d])), planned = new Set(plan.map((p) => p.idea.id));
  const misses = (idea: string) => done.filter((d) => d.idea === idea && d.outcome === 'miss').length;
  const back = (d: Done): Step => {
    if (d.step.do !== 'ask') return d.step; const line = lineOf(d.step), s: Ask = { ...d.step, because: 'again', key: `${d.step.key}~${misses(d.idea)}` }; if (!line) return s;
    // A line comes back with the words open that they did not have. Giving up says nothing new about that.
    const open = reopened(line.line, d.missed ?? []); return covered(s, 'some', open.length ? open : d.step.gaps ?? []);
  };
  /** They had it with a few words open. Once more, with most of it covered. */
  const wider = (d: Done) => d.outcome === 'right' && d.step.do === 'ask' && !!d.step.gaps && misses(d.idea) > 0 && !!lineOf(d.step);
  const out = plan.filter((p) => { const d = latest.get(p.idea.id); return !d || (d.outcome === 'taught' && p.do === 'ask'); });
  // The server has not heard of these misses, so bring each back behind two others. After three it is left for another day.
  for (const d of latest.values()) {
    const more = wider(d); if ((d.outcome !== 'miss' && !more) || misses(d.idea) > 2) continue;
    const between = new Set(done.slice(done.indexOf(d) + 1).filter((x) => x.outcome !== 'taught').map((x) => x.idea)).size;
    out.splice(Math.max(0, BETWEEN - between), 0, more ? { ...covered(d.step as Ask, 'most'), because: 'again', key: `${d.step.key}~+` } : back(d));
  }
  // Better to end on something they can do than on a miss.
  if (!out.length) for (const d of new Map(done.map((x) => [x.idea, x])).values()) if (d.known && d.outcome === 'miss' && misses(d.idea) < 2 && !planned.has(d.idea)) out.push(back(d));
  return out;
}

/** Ideas kept today: asked, and got. */
export const keptToday = (before: readonly string[], done: readonly Done[]): string[] => [...new Set([...before, ...done.filter((d) => d.outcome === 'right' || d.outcome === 'close').map((d) => d.idea)])];
