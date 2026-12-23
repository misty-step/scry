import { z } from 'zod';
import { op } from '../ops/define.ts';
import { hintFor } from './hint.ts';
import { meant as meantBy, type Meant } from './meant.ts';
import { remarkOn, type Remark } from './remark.ts';
import { listen, recording } from './speech.ts';

/** `ask` streams, so it is a route: POST /api/v2/ask in talk/routes.ts. */
const hint = op({
  name: 'hint', summary: 'The smallest useful nudge towards an answer. Never the answer.', reach: 'core', writes: false,
  detail: 'For someone who is stuck on a question from `study`. Say it to them, let them try, and send that to `answer` with help: 1.',
  input: z.object({ question: z.string().describe('Question ID, like q_7m1c5d9x2a'), so_far: z.string().max(2000).default('').describe('What they have said already') }),
  async run(ctx, { question, so_far }): Promise<{ hint: string }> { return { hint: await hintFor(ctx, question, so_far) }; },
});
const hear = op({
  name: 'hear', summary: 'Turn speech into words.', reach: 'more', writes: false,
  input: z.object({ audio: z.string().max(14_000_000).describe('base64'), format: z.enum(['webm', 'm4a', 'mp3', 'wav', 'ogg']), about: z.string().max(500).default('').describe('Names and terms likely to come up') }),
  async run(ctx, { audio, format, about }): Promise<{ text: string }> { return { text: await listen(ctx, audio, format, about) }; },
});
const meant = op({
  name: 'meant', summary: 'What someone wants who said something aloud while a question was open.', reach: 'app', writes: false,
  detail: 'For hands-free: an answer, and to a choice which one, or a request in words the app does not know. Nothing is judged or kept.',
  input: z.object({ question: z.string(), said: z.string().trim().min(1).max(1000), order: z.array(z.number().int().min(0)).max(12).default([]).describe('The choices, in the order they were read out') }),
  async run(ctx, { question, said, order }): Promise<Meant> { return meantBy(ctx, question, said, order); },
});
const say = op({
  name: 'say', summary: 'Read something aloud. Gives the address of a recording.', reach: 'more', writes: false,
  detail: 'The address is relative to Scry’s own, and needs the same sign-in or token.',
  input: z.object({ text: z.string().min(1).max(3000), voice: z.string().max(40).optional() }),
  async run(ctx, { text, voice }): Promise<{ url: string }> { return { url: await recording(ctx, text, voice) }; },
});
const remark = op({
  name: 'remark', summary: 'One sentence on what an answer had and what it was missing, from what was actually said.', reach: 'more', writes: false,
  detail: 'Only worth calling for `close` and `miss`. Arrives about a second after the judgement.',
  input: z.object({ answer: z.string().describe('Answer ID, like a_4h8s2k6w0t') }),
  async run(ctx, { answer }): Promise<Remark> { return remarkOn(ctx, answer); },
});
export const ops = { hint, hear, meant, say, remark };
