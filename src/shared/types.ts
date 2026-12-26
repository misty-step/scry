/** The terms in intent/foundations.md as types. The server, the app, the command line and agents all use these. Times are Unix milliseconds. */
import { z } from 'zod';
import type { Ink } from './ink.ts';
import type { Mind } from './memory.ts';

export { INKS, type Ink } from './ink.ts';

export type TopicKind = 'subject' | 'text' | 'set' | 'book';
export type TopicState = 'making' | 'queued' | 'learning' | 'paused' | 'failed';
export type IdeaKind = 'concept' | 'fact' | 'word' | 'line' | 'symbol' | 'place' | 'number';
export type Outcome = 'right' | 'close' | 'miss';
/** 1 choose · 2 cued · 3 recall · 4 why or how · 5 use it somewhere new */
export type Rung = 1 | 2 | 3 | 4 | 5;

/** How strong one idea is. `s`/`f` slow and fast stability in days, `d` difficulty 1..10, `at` last asked, `due` next. */
export interface Memory { s: number; f: number; d: number; at: number; due: number; reps: number; lapses: number; misses: number; solid: boolean; rung: Rung }

export interface TopicRef { id: string; title: string; ink: Ink; kind: TopicKind; keep: number }
export interface IdeaCard {
  id: string; topic: string; title: string; claim: string; kind: IdeaKind; section: string; position: number;
  /** One to four characters, drawn in grains while there is no picture. */
  glyph: string; picture: string | null; alt: string;
  /** For a place on the globe: the country it lies in, and its longitude and latitude. */
  where?: { in: string; at: [number, number] };
  taught: boolean; memory: Memory | null; archived: boolean;
}
export interface TopicCard extends TopicRef {
  about: string; state: TopicState; note: string; by: number; position: number; madeBy: string; createdAt: number;
  ideas: IdeaCard[];
  /** Present while material is being made. */
  making: { done: number; of: number; doing: string } | null;
}
export interface Source { id: string; kind: 'web' | 'pdf' | 'video' | 'image' | 'audio' | 'text' | 'highlight' | 'book'; title: string; author: string; url: string; note: string; addedAt: number }
export interface Cite { source: Source; quote: string; where: string }

// ── Questions ────────────────────────────────────────────────────────────────

export const Part = z.object({ says: z.string().min(1).max(240), core: z.boolean(), idea: z.string().optional() });
export type Part = z.infer<typeof Part>;

/** What a question needs beyond its words. `right`, `at`, `line` and the like are the answer: agents never see them before an attempt. */
export const Body = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('recall'), accept: z.array(z.string()).default([]).describe('Other wordings that are just as right'), long: z.boolean().default(false).describe('A sentence or more is expected') }),
  z.object({ kind: z.literal('choose'), options: z.array(z.object({ text: z.string(), note: z.string().default('').describe('For a wrong one: what someone who picks it has mixed up') })).min(2).max(6), right: z.number().int().min(0).describe('Index of the right one, counted from 0') }),
  z.object({ kind: z.literal('order'), items: z.array(z.string()).min(3).max(7).describe('In the right order. They are shown shuffled') }),
  /** on: `world` with [longitude, latitude] and `within` in km, or a picture (`p_…`) or attached image (`f_…`) with [x, y] and `within` as shares of its width */
  z.object({ kind: z.literal('place'), on: z.string().describe('“world”, or the ID of a picture (p_…) or image (f_…)'), at: z.tuple([z.number(), z.number()]).describe('On the world [longitude, latitude]; on a picture [x, y] as shares of its width'), within: z.number().describe('How far off still counts: km on the world, a share of the width on a picture'), name: z.string(), shape: z.string().default(''),
    along: z.array(z.tuple([z.number(), z.number()])).max(12).optional().describe('On the world, for something long or wide, such as a river or a desert: more points on it. The nearest one counts'), land: z.array(z.array(z.tuple([z.number(), z.number()]))).optional().describe('The outline of a country, filled in by Scry: anywhere inside it is right, and `within` counts from its edge') }),
  /** `line` may be several lines, split by newlines. Then `parts` has one entry a line, each with that line's idea, and each is judged on its own. */
  z.object({ kind: z.literal('recite'), before: z.string().default(''), line: z.string(), after: z.string().default(''), hide: z.enum(['some', 'most', 'all']).describe('How much of the line is covered') }),
  z.object({ kind: z.literal('spell'), word: z.string(), units: z.array(z.object({ unit: z.string(), says: z.string(), idea: z.string() })) }),
  z.object({ kind: z.literal('estimate'), value: z.number(), unit: z.string().default(''), low: z.number().describe('Left end of the scale'), high: z.number().describe('Right end of the scale'), within: z.number().describe('How far off still counts as right, in the same unit as the value, not a percentage'), scale: z.enum(['linear', 'log', 'year']).default('linear') }),
  z.object({ kind: z.literal('draw'), expect: z.string().describe('What the drawing has to show') }),
]);
export type Body = z.infer<typeof Body>;
export type QuestionKind = Body['kind'];

export interface Question {
  id: string; idea: string; rung: Rung; prompt: string; body: Body;
  /** Shown after answering. */
  answer: string; parts: Part[]; why: string;
  /** Shown with the prompt. Audio may be `say:<words>`: spoken when asked for, never stored. */
  media?: { kind: 'picture' | 'image' | 'audio'; src: string; alt: string };
  madeBy: string; createdAt: number;
}

/** What someone gives back, for any kind of question. */
export const Reply = z.object({
  text: z.string().max(8000).default(''),
  how: z.enum(['typed', 'spoken', 'chosen', 'ordered', 'pointed', 'set', 'drawn', 'gave_up']).default('typed'),
  /** choose: index · order: indexes in the order given · place: [x, y] · estimate: value */
  pick: z.array(z.number()).max(12).optional(),
  /** draw: data URL of the drawing */
  drawing: z.string().max(2_000_000).optional(),
});
export type Reply = z.infer<typeof Reply>;

export interface JudgedPart { says: string; core: boolean; got: 'yes' | 'no' | 'wrong'; idea?: string }
/** One piece of a word-for-word comparison. */
export interface Diff { text: string; is: 'same' | 'missing' | 'extra'; /** What they wrote, when it was let pass as this word and yet is not it: “lands” for “sands”. */ wrote?: string }
export interface Judgement {
  outcome: Outcome; parts: JudgedPart[]; note: string; diff?: Diff[];
  /** exact: plain code · model: a model · you: overruled · waiting: offline, not judged yet */
  by: 'exact' | 'model' | 'you' | 'waiting'; model?: string; sure: boolean; ms: number; confusedWith?: string;
}
export interface Result extends Judgement {
  id: string; question: string; idea: string; answer: string; why: string; at: number;
  recall: { before: number | null; after: number }; due: number; memory: Memory;
  /** Missed, and it comes back later today. After three misses in a day it rests until `due`. */ again?: true;
}

// ── Lessons ──────────────────────────────────────────────────────────────────

export interface LessonStep { say: string; svg?: string; /** An engraving. One that ships with Scry is there by day and by night: `starters/remember/closing-the-book-0` is that name with `.webp` and `-night.webp`. One made for somebody is a file of theirs, `media/file/f_…`. */ scene?: string; /** The same by night, for one of theirs. It may be missing. */ night?: string; /** x, y in 0..1 and zoom: the idea's picture, close up */ focus?: { x: number; y: number; zoom: number }; guess?: { prompt: string; options: string[]; right: number } }
export type LessonBody =
  | { kind: 'steps'; steps: LessonStep[] }
  | { kind: 'play'; html: string }
  | { kind: 'clip'; url: string; from: number; to: number };
export interface Lesson { id: string; idea: string; purpose: 'teach' | 'help'; body: LessonBody; madeBy: string; createdAt: number }

export interface AnswerRow { id: string; at: number; prompt: string; said: string; outcome: Outcome; by: Judgement['by']; expected: number | null; helped: boolean }
export interface IdeaFull extends IdeaCard {
  why: string; text: string; topicRef: TopicRef; lessons: Lesson[]; questions: Question[]; cites: Cite[]; answers: AnswerRow[];
  near: { idea: IdeaCard; how: 'needs' | 'needed_by' | 'like' }[]; madeBy: string; createdAt: number; updatedAt: number;
}

// ── Study ────────────────────────────────────────────────────────────────────

/** again: missed a moment ago · due · new · apart: told from its lookalike · easier: after two misses · early: nothing is due */
export type Because = 'again' | 'due' | 'new' | 'apart' | 'easier' | 'early';
export type Step =
  | { do: 'ask'; key: string; because: Because; idea: IdeaCard; topic: TopicRef; question: Question; recall: number | null; /** A line they missed a moment ago comes back with these words open, counted from 0. Empty: any few. Left out: this is no second go */ gaps?: number[] }
  | { do: 'learn'; key: string; because: 'new' | 'easier'; idea: IdeaCard; topic: TopicRef; lesson: Lesson | null; text: string; /** Asked before the lesson, to wake up what they have. Never counts. */ guess: Question | null; /** Asked instead of the lesson when they say they know this. */ prove: Question | null };
export interface Today {
  minutes: number; spent: number; answered: number; learned: number;
  /** Ideas asked and got today, by id. */ kept: string[];
  left: number; next: number | null;
  /** What else there is. `rest`: they studied one topic, and this many questions are still due today in others. A `topic` says where it is. */
  offer: { do: 'rest' | 'learn' | 'ahead' | 'start' | 'add'; topic?: TopicRef; idea?: IdeaCard; count?: number } | null;
}
export interface Study { steps: Step[]; today: Today }

// ── People ───────────────────────────────────────────────────────────────────

export interface Prefs { minutes: number; voice: string; rate: number; readAloud: boolean; sound: boolean; touch: boolean }
export interface Plan { state: 'trial' | 'active' | 'past_due' | 'ended'; until: number; cancels: boolean; open: boolean; allowance: number; used: number }
export interface Me {
  email: string; tz: string; prefs: Prefs; plan: Plan;
  reminder: { on: boolean; minute: number; pausedUntil: number; devices: number; /** What a browser needs to subscribe this device. */ key: string };
  agents: { id: number; name: string; writes: boolean; lastUsed: number }[];
  readwise: { connected: boolean; syncedAt: number };
  counts: { topics: number; ideas: number; answers: number };
  local: boolean;
  /** How they remember, for `rememberLike`. Null: like everyone. */ mind: Mind | null;
}

/** One line of a plan: what applying a declaration would do. */
export interface Change { do: 'make' | 'edit' | 'archive' | 'restore' | 'move' | 'target'; what: string; id?: string; from?: string; to?: string }
export interface Did { event: number; say: string }

/** One idea as an agent sees it when asking what someone knows. */
export interface Known { id: string; title: string; claim: string; topic: string; recall: number; solid: boolean; learned: boolean; due: number }
export interface Answered extends AnswerRow { idea: string; title: string; topic: string; answer: string }
/** Minutes a day, averaged over the next 30 days, at each strength on offer. */
export interface Forecast { keep: number; minutes: number; reviews: number; options: { keep: number; minutes: number }[]; /** With a date: whether the new ideas fit before it. */ by?: { days: number; newPerDay: number; fits: boolean } }
/** Answers grouped by how likely recall was thought to be. */
export interface Calibration { answers: number; /** Scry has learned how they remember, from so many answers. Null: like everyone, so far */ learned: { answers: number; at: number } | null; expected: number; actual: number; bins: { from: number; to: number; expected: number; actual: number; n: number }[] }
export interface Found { id: string; kind: 'topic' | 'idea' | 'source'; title: string; text: string; topic?: string; score: number }
/** What an import did, in words and numbers. */
export interface Receipt { state: 'waiting' | 'running' | 'done' | 'failed'; doing: string; topics: { id: string; title: string; ideas: number }[]; brought: { say: string; n: number }[]; left: { say: string; n: number; examples: string[] }[]; error: string }
/** What `ask` takes: POST /api/v2/ask. `about` is what is on screen. With a question and no answer, the answer is never given away. */
export const Asked = z.object({ say: z.string().trim().max(200_000).default(''), files: z.array(z.string()).max(12).default([]), thread: z.string().optional(), about: z.object({ topic: z.string().optional(), idea: z.string().optional(), question: z.string().optional(), answer: z.string().optional() }).default({}), talk: z.boolean().default(false).describe('They want an answer now, not something new to learn') }).refine((v) => v.say || v.files.length, 'Say something, or attach something.');
export type Asked = z.input<typeof Asked>;
/** What `ask` streams, one JSON object a line. */
export type Said = { say: string } | { doing: string } | { did: Did } | { show: { kind: 'idea' | 'topic'; id: string } } | { thread: string } | { problem: string };
