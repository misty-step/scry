/**
 * How the stand-in models read answers and hold a conversation: rules instead of a model, good enough that a right answer to the seeded
 * questions is right, half of one is close and a common mistake is a miss, and that "what do I know about storms" looks, answers and shows.
 */
import { readFileSync } from 'node:fs';
import { kin, tells } from '../../src/server/talk/telling.ts';
import { plain } from '../../src/shared/judge.ts';

type Json = Record<string, unknown>;
type Body = Json & { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };

const SMALL = new Set('a an the and or of to in on at by for from with is are was were be it its this that as so not very than then when which who how what why into inside about'.split(' '));
/** Other ways people say the same thing. */
const SAME = ['heat heats heated hot warm superheat burn', 'expand explode burst swell outward bigger blow blast bang shock wave violent', 'sudden suddenly fast quick quickly instant instantly', 'ice icy crystal hail graupel frozen pellet', 'collide collision bump crash hit smash rub touch', 'charge electric electricity static', 'hidden behind inside hide cover', 'ordinary normal usual regular', 'drop droplet liquid rain water'].map((s) => s.split(' '));
/** What people get wrong about these questions. */
const MISTAKES = /\bclouds? (?:bump|collid|crash|hit|smash|bang|rub)|two clouds|(?:rush|fall|com|go)\w* back|fill\w* (?:the |a )?(?:gap|hole|space)|\bangry\b|\bgods?\b|different (?:kind|type) of lightning/;
const words = (s: string) => plain(s).split(' ').filter((w) => w && !SMALL.has(w));
const means = (a: string, b: string) => kin(a, b) || SAME.some((g) => g.some((x) => kin(x, a)) && g.some((x) => kin(x, b)));
/** How much of a part some words cover, 0 to 1. */
const covers = (part: string, said: string) => { const need = words(part), have = words(said); return need.length ? need.filter((n) => have.some((h) => means(n, h))).length / need.length : 0; };
const got = (part: string, said: string): 'yes' | 'no' => (covers(part, said) >= 0.5 ? 'yes' : 'no');

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: Json) => String(x.text ?? '')).join('\n') : '');

/** One question of a decision call: a part of an answer, whether it is false, what someone wants, or which idea they mean. */
export function decide(id: string, q: Json, state: Json): string | [string, number] | undefined {
  const said = String(state.learner_answer ?? state.they_said ?? ''), low = plain(said);
  if (id === 'want') {
    if (/^(?:please )?(?:undo|drop|delete|remove|pause|archive|forget|stop|rename|move|make (?:the|my|it|that)|keep|set|change|remind)\b|badly worded|bad question|too (?:easy|hard)/.test(low)) return 'change';
    if (/^(?:please )?(?:teach me|add|i want to (?:learn|know))\b/.test(low)) return 'learn';
    return !/empty box/.test(String(state.on_screen)) || /\b(?:my|i know|do i|did i|have i|am i|me a day)\b/.test(low) ? 'ask' : 'learn';
  }
  if (id === 'into') return /\b(?:more|deeper)\b.*\b(?:this|it|that)?\b/.test(low) ? 'yes' : 'no';
  if (id === 'which') return 'none';
  // Aloud, whatever the app does not know by heart is an answer, and which choice it means is not clear.
  if (id === 'means') return 'answer';
  if (id === 'option') return 'unclear';
  if (id === 'gives') return tells(String(state.tutor_said), [String(state.right_answer ?? '')], [String(state.question)]) ? 'gives' : 'holds';
  if (id === 'wrong') return MISTAKES.test(low) ? 'yes' : 'no';
  const part = /"([^"]+)"/.exec(String(q.instructions))?.[1]; if (!part || !('present' in (q.criteria as object))) return undefined;
  return got(part, said) === 'yes' ? 'present' : 'absent';
}

/** What someone wants looked up: the last telling words of what they said. */
const about = (said: string) => /\b(?:about|on|of)\s+(?:the\s+)?([\p{L}\p{N}' -]+)/iu.exec(said)?.[1]?.trim() ?? words(said).slice(-2).join(' ');

/** A reply in words, or tools to use first. */
export interface Turn { say?: string; use?: [string, Json][] }
function converse(body: Body): Turn {
  const system = text(body.messages[0]!.content), last = body.messages.at(-1)!, said = text([...body.messages].reverse().find((m) => m.role === 'user')?.content), low = plain(said), can = new Set(body.tools?.map((t) => t.function.name));
  const topics = [...system.matchAll(/^(t_\w+) (.+?): (?:.*\. )?\d+ ideas/gm)].map((m) => ({ id: m[1]!, title: m[2]! })), named = topics.find((t) => words(t.title).some((w) => words(said).some((x) => kin(w, x))) || (/place/.test(low) && /where/i.test(t.title)));
  const open = /which you must not give/.test(system);
  if (last.role === 'tool') {
    const found = /"id":"([ti]_\w+)","kind":"(topic|idea)","title":"([^"]+)"/.exec(text(last.content));
    if (/^(?:drop|archive|forget|stop)/.test(low)) return { say: `${named?.title ?? 'That'} is put away. Everything in it is kept, but I will not ask about it.` };
    if (/did.*event/.test(text(last.content))) return { say: 'Done.' };
    if (found && !/It is on screen/.test(text(last.content))) return { use: [['show', { id: found[1]! }]] };
    return { say: open ? 'Think of what the flash does to whatever is closest to it. What happens to something that gets very hot, very fast?' : 'Two of these are firm: where the charge comes from, and why the air makes a noise.\n\nCounting the seconds has slipped twice, so it comes back tomorrow.' };
  }
  if (/^(?:drop|archive|forget|stop)/.test(low) && named && can.has('archive')) return { use: [['archive', { ids: [named.id] }]] };
  if (/^(?:make|keep|set)/.test(low) && named && can.has('set_topic')) return { use: [['set_topic', { id: named.id, keep: /light|easier/.test(low) ? 0.8 : 0.95 }]] };
  if (/\b(?:my|i know|do i|did i|have i)\b/.test(low) && can.has('search')) return { use: [['search', { q: about(said) }]] };
  return { say: open ? 'Start from what you can see and what you can hear. Which one comes first, and what could the first do to the air?' : 'The flash and the noise come from the same place, but they are different things. The light is there at once. The noise is the air around it, bursting outward because it was heated so suddenly.\n\nPut a drop of water in a hot pan and you hear the same thing, very small.' };
}

/** The answer to a chat call this area makes, or undefined when it is someone else's. */
export function chat(body: Body): Json | string | undefined {
  const system = text(body.messages[0]?.content), user = text(body.messages.at(-1)?.content), name = ((body.response_format as Json | undefined)?.json_schema as Json | undefined)?.name;
  if (body.tools && /^You are Scry\./.test(system)) return converse(body) as Json;
  if (name === 'judge_again') { const j = JSON.parse(user) as { required_parts: string[]; their_answer: string }; return { parts: j.required_parts.map((p) => got(p, j.their_answer)), contradicts: MISTAKES.test(plain(j.their_answer)) }; }
  // Nobody looks at a drawing here. A large file is a careful one.
  if (name === 'see') { const j = JSON.parse(user.split('\n')[0]!) as { required_parts: string[] }, had = JSON.stringify(body.messages.at(-1)).length > 6000; return { shows: 'A few lines.', parts: j.required_parts.map((_, i) => (had || i === 0 ? 'yes' : 'no')), note: had ? '' : 'The first part is there; the rest of it is still missing.' }; }
  if (/asked for a hint/.test(system)) return 'Think of what happens just before, and what it does to everything around it.';
  if (/did not quite have it/.test(system)) { const j = JSON.parse(user) as { they_said: string; parts: { part: string; had: string }[] }, had = j.parts.find((p) => p.had === 'yes'); return MISTAKES.test(plain(j.they_said)) ? 'Two clouds meeting makes no sound at all; look at what the flash does to the air it passes through.' : had ? 'You have what sets it off, but not yet what happens next, and that second step is the part you hear.' : 'That is the place to look, but it leaves out what actually changes there.'; }
  return undefined;
}

const voice = readFileSync(new URL('./voice.mp3', import.meta.url));
/** A real voice, about as long as the words would take: a two-second clip said over and over. */
export const speech = (words: string) => Buffer.concat(Array<Buffer>(Math.min(40, Math.max(1, Math.round(words.length / 30)))).fill(voice));
export const heard = 'The lightning heats the air so fast that it explodes outward.';
