import { z } from 'zod';
import type { IdeaRow } from '../db/rows.ts';
import { json, type Ctx } from '../env.ts';
import { stream, type Message } from '../models/openrouter.ts';
import { ROUTES, type RouteName } from '../models/routes.ts';
import type { Ink, LessonStep } from '../../shared/types.ts';
import { unsaid, type Asked } from '../make/check.ts';
import { fair, finish, HOW_MANY, shuffled, WORDS, type Flaw, type Told } from './check.ts';
import type { Moment } from './engraving.ts';
import { HELP, HELP_DRAW, PLAY, REPAIR, SCENES, STEPS } from './prompts.ts';

/** Asks a model for JSON of a shape. Null when what came back is not that shape. */
export type Ask = <S extends z.ZodType>(name: string, messages: Message[], shape: S) => Promise<z.output<S> | null>;
export const askWith = (ctx: Ctx, route: RouteName): Ask => async (name, messages, shape) => {
  let text = ''; for await (const d of stream(ctx, route, messages, { schema: shape, name })) text += d.text ?? '';
  const read = shape.safeParse(json(text, null)); if (!read.success) console.error('shape', name, ROUTES[route].model, text.length, read.error.issues[0]);
  return read.success ? read.data : null;
};

export interface Brief { topic: string; ink: Ink; title: string; claim: string; why: string; text: string; /** What the person asked for, or did not follow, in their words. */ about?: string; /** What they will be asked for by name once they have seen it. */ asked?: Asked[] }
export const briefOf = (i: IdeaRow, topic: { title: string; ink: Ink }, about = ''): Brief => ({ topic: topic.title, ink: topic.ink, title: i.title, claim: i.claim, why: i.why, text: i.text, about });
/** What the accent looks like in this topic, so that nothing blue is drawn in red. */
const ACCENT: Record<Ink, string> = { vermilion: 'an orange red', ultramarine: 'a deep blue', viridian: 'a green', ochre: 'a golden brown', magenta: 'a deep pink', violet: 'a violet' };
const said = (b: Brief) => [`Topic: ${b.topic}`, `Idea: ${b.title}`, `What is worth knowing: ${b.claim}`, b.why && `Why anyone would want to know it: ${b.why}`, b.text && `What they read about it: ${b.text}`, `The accent colour is ${ACCENT[b.ink]}.`, b.about && `They asked for this in particular: ${b.about}`, b.asked?.length && `Soon afterwards they are asked these, so the words of some step must say what each answer needs, by name, where it belongs:\n${b.asked.map((q) => `- ${q.prompt} (${q.answer})`).join('\n')}`].filter(Boolean).join('\n');
/** The long part of a prompt is the same every time, and costs a twentieth when it was sent a moment ago. */
const always = (text: string): Message => ({ role: 'system', content: [{ type: 'text', text, cache_control: { type: 'ephemeral' } }] });

const Change = { draw: z.string(), gone: z.array(z.string()) }, Guess = z.object({ prompt: z.string(), options: z.array(z.string()), right: z.number().int() }).nullable();
const Lesson = z.object({ plan: z.string(), steps: z.array(z.object({ say: z.string(), ...Change, guess: Guess })) });
const Scenes = z.object({ steps: z.array(z.object({ say: z.string(), draw: z.string(), red: z.string(), true: z.string(), guess: Guess, from: z.number().int().nullable() })) });
const Repair = z.object({ steps: z.array(z.object({ step: z.number().int(), say: z.string(), ...Change })) });
const Help = z.object({ picture: z.string(), scene: z.string(), says: z.array(z.string()) }), HelpDrawn = z.object({ plan: z.string(), drawings: z.array(z.object(Change)) });
const Code = z.object({ plan: z.string(), code: z.string() });

export interface Drawn { steps: LessonStep[]; flaws: Flaw[]; /** What it was before it was put right, for whoever tunes the prompt. */ first: Flaw[] }
/** Drawings of an idea, checked. What is wrong with them is put right once. After that a lesson that is still poor is null: the words are better. */
export async function draw(ask: Ask, brief: Brief): Promise<Drawn | null> {
  const messages: Message[] = [always(STEPS), { role: 'user', content: said(brief) }], made = await ask('steps', messages, Lesson);
  return made && repaired(ask, messages, JSON.stringify(made), made.steps, 'teach', (steps) => leftOut(brief.asked ?? [], brief.title, steps));
}
/** One step of an engraved lesson: what it says, and what whoever draws and whoever checks it are told. */
export interface Scene extends Moment { say: string; guess?: LessonStep['guess']; /** The step whose picture this one is drawn from. */ from: number }
/** An engraved lesson in words, before anything is drawn. Null when nothing came of it. */
export async function stage(ask: Ask, brief: Brief): Promise<Scene[] | null> {
  const messages: Message[] = [always(SCENES), { role: 'user', content: said({ ...brief, ink: 'vermilion' }) }], [least, most] = HOW_MANY.scenes;
  const wrong = (steps: z.output<typeof Scenes>['steps']) => [
    ...(steps.length < least || steps.length > most ? [`There are ${steps.length} steps. There must be ${least} or ${most}.`] : []),
    ...steps.flatMap((x, i) => [[x.say, 'say'], [x.draw, 'draw'], [x.red, 'red'], [x.true, 'true']].filter(([v]) => !v!.trim()).map(([, k]) => `Step ${i + 1}: ${k} is empty.`)),
    ...steps.flatMap((x, i) => { const n = x.say.split(/\s+/).length; return n > WORDS + 8 ? [`Step ${i + 1}: its words run to ${n}. Say it in ${WORDS - 4} or fewer.`] : []; }),
  ], left = (steps: LessonStep[]) => leftOut(brief.asked ?? [], brief.title, steps).map((f) => f.says);
  let made = await ask('scenes', messages, Scenes); if (!made) return null;
  const flaws = [...wrong(made.steps), ...left(made.steps.map(({ say }) => ({ say })))];
  if (flaws.length) {
    const again = await ask('scenes', [...messages, { role: 'assistant', content: JSON.stringify(made) }, { role: 'user', content: `This was checked, and these things are wrong:\n${flaws.map((f) => `- ${f}`).join('\n')}\n\nPut exactly these right, and return all of it again.` }], Scenes).catch(() => null);
    if (again && !wrong(again.steps).length) made = again;
  }
  if (wrong(made.steps).length) return null;
  const which = made.steps.findIndex((x, i) => i < made.steps.length - 1 && fair(x.guess));
  return made.steps.map((x, i) => ({ say: x.say.trim(), draw: x.draw.trim(), red: x.red.trim(), true: x.true.trim(), ...(i === which ? { guess: shuffled(x.guess!) } : {}), from: x.from !== null && x.from >= 0 && x.from < i ? x.from : i - 1 }));
}
/** Whatever will be asked for by name must have been said. */
export const leftOut = (asked: Asked[], title: string, steps: LessonStep[]): Flaw[] => unsaid(asked, title, steps).map((q) => ({ step: 0, fatal: false, says: `No step says what this question asks for: “${q.prompt}” (${q.answer}). Say it, by name, in the step where it belongs.` }));
async function repaired(ask: Ask, messages: Message[], answer: string, told: Told[], purpose: 'teach' | 'help', also: (steps: LessonStep[]) => Flaw[] = () => []): Promise<Drawn | null> {
  const seen = (t: Told[]) => { const { steps, flaws } = finish(t, purpose); return { steps, flaws: [...flaws, ...also(steps)] }; };
  let { steps, flaws } = seen(told); const first = flaws;
  if (flaws.length) {
    const list = flaws.map((f) => `- ${f.step ? `Step ${f.step}: ` : ''}${f.says}`).join('\n'), put = await ask('repair', [...messages, { role: 'assistant', content: answer }, { role: 'user', content: REPAIR.replace('{flaws}', () => list) }], Repair).catch(() => null);
    if (put) {
      const next = told.map((t) => ({ ...t, more: [...(t.more ?? [])] }));
      for (const p of put.steps) { const at = next[p.step - 1]; if (at) { at.more.push(p); if (p.say.trim()) at.say = p.say; } else if (p.step === next.length + 1 && p.say.trim()) next.push({ say: p.say, draw: p.draw, gone: p.gone, guess: null, more: [] }); }
      const again = seen(next); if (weight(again.flaws) <= weight(flaws)) ({ steps, flaws } = again);
    }
  }
  return flaws.some((f) => f.fatal) ? null : { steps, flaws, first };
}
const weight = (flaws: Flaw[]) => flaws.reduce((n, f) => n + (f.fatal ? 5 : 1), 0);

export interface Stuck { asked: string; said: string; missing: string[] }
/** Another way in, for one person. `words` gets the sentences within seconds. The drawings are made for them after that. */
export async function explain(ask: Ask, brief: Brief, stuck: Stuck, words: (says: string[]) => Promise<void>): Promise<{ says: string[]; drawn: Drawn | null }> {
  const theirs = [said({ ...brief, about: '' }), '', stuck.asked && `They were asked: ${stuck.asked}`, stuck.said ? `They said: ${stuck.said}` : 'They said nothing that helps.', stuck.missing.length && `What was missing: ${stuck.missing.join('; ')}`, brief.about && `What they say is not clear: ${brief.about}`].filter((x) => typeof x === 'string').join('\n');
  const told = await ask('help', [always(HELP), { role: 'user', content: theirs }], Help), says = told?.says.map((w) => w.trim()).filter(Boolean).slice(0, 5) ?? []; if (!told || !says.length) return { says: [], drawn: null };
  await words(says);
  const messages: Message[] = [always(HELP_DRAW), { role: 'user', content: `${said({ ...brief, about: '' })}\n\nWhat they seem to have in mind: ${told.picture}\nThe scene: ${told.scene}\n\nThe words, step by step:\n${says.map((w, i) => `${i + 1}. ${w}`).join('\n')}` }];
  const made = await ask('help_draw', messages, HelpDrawn).catch(() => null); if (!made) return { says, drawn: null };
  const steps = says.map((say, i) => ({ say, guess: null, draw: made.drawings[i]?.draw ?? '', gone: made.drawings[i]?.gone ?? [] }));
  // Someone is waiting for this one, so what is slightly wrong stays. Only what cannot be shown at all is put right.
  const done = finish(steps, 'help'); return { says, drawn: done.flaws.some((f) => f.fatal) ? await repaired(ask, messages, JSON.stringify(made), steps, 'help') : { ...done, first: done.flaws } };
}

/** Something to play with, or null when what came back could not run. `broke` is how the last one failed. */
export async function plaything(ask: Ask, brief: Brief, broke?: { code: string; why: string }): Promise<string | null> {
  const messages: Message[] = [always(PLAY), { role: 'user', content: said(brief) }];
  if (broke) messages.push({ role: 'assistant', content: JSON.stringify({ plan: '', code: broke.code }) }, { role: 'user', content: `On someone's phone this failed: ${broke.why}\nFind out why and return all of it again, working.` });
  const made = await ask('play', messages, Code); return made && !troubleWith(made.code).length ? pageOf(made.code) : null;
}
export const pageOf = (code: string) => `<script>${code.replace(/<\/(script)/gi, '<\\/$1')}</script>`;
/** What code can say about code without running it. The frame can reach nothing whatever it tries; this is so nobody waits for something that cannot work. */
export function troubleWith(code: string): string[] {
  const out: string[] = [], no = /\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|import|alert|prompt|eval)\s*\(/.exec(code)?.[1];
  if (!/scry\.scene\s*\(/.test(code)) out.push('It never calls scry.scene, so there is nothing to see.');
  if (code.length >= 40_000) out.push('It is longer than 40,000 characters.');
  if (no) out.push(`It calls ${no}, which does not work here: a plaything reaches nothing but its own scene.`);
  if (/\b(while\s*\(\s*(true|1)\s*\)|for\s*\(\s*;\s*;\s*\))/.test(code)) out.push('It has a loop without an end. scry.scene is called for every frame by itself.');
  return out;
}
