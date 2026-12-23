/**
 * What someone may ask of Scry out loud, understood on the device in no time. It counts only when it is everything they said:
 * "stop" is a request, "stop the car" is not, and "I don't know, maybe the tilt" is an answer.
 */
import { gaveUp } from '../../shared/judge';
import { denies, keysOf, near, plain, saidAlike, sounds } from '../../shared/words';

export type Command = 'repeat' | 'slower' | 'faster' | 'hint' | 'unknown' | 'skip' | 'stop' | 'right' | 'wrong' | 'known' | 'pause' | 'wait' | 'um' | 'on' | 'here';
const SAID: Record<Exclude<Command, 'unknown'>, string> = {
  repeat: 'repeat|repeat that|repeat it|repeat the question|repeat question|say that again|say it again|say again|again|once again|once more|one more time|come again|pardon|pardon me|sorry|excuse me|what|what was that|what was it|what was the question|what is the question|whats the question|what did you say|i didnt hear that|i didnt hear you|i didnt catch that|i missed that|read it again|read that again|start again|start over|the question again|question again',
  slower: 'slower|slow|slow down|slow it down|go slower|more slowly|speak slower|speak more slowly|talk slower|read slower|slowly|too fast|thats too fast|youre too fast|a bit slower|a little slower',
  faster: 'faster|speed up|speed it up|go faster|speak faster|talk faster|read faster|quicker|too slow|thats too slow|a bit faster|a little faster',
  hint: 'hint|hints|a hint|the hint|give me a hint|get a hint|have a hint|i have a hint|i get a hint|i need a hint|i want a hint|another hint|a clue|clue|give me a clue|i need a clue|help|help me|a little help|give me a tip|tip|a tip',
  skip: 'skip|skip it|skip this|skip that|skip this one|skip that one|skip this question|skip the question|next|next one|next question|the next one|move on|not now|not this one|later|ask me later|come back to it|come back to this|come back to that',
  stop: 'stop|stop it|stop that|stop here|stop there|stop now|stop talking|stop listening|lets stop|we can stop|you can stop|i want to stop|thats enough|enough|enough for today|enough for now|thats enough for today|thats enough for now|that is enough|thats all|that is all|thats all for today|thats it|thats it for today|im done for today|im done for now|im finished|finish|quit|exit|end|end it|end session|end the session|shut up|be quiet|goodbye|good bye|bye|bye bye|good night',
  right: 'i was right|i am right|im right|i got it right|i got that right|i was correct|that was right|that was correct|that is right|thats right|thats correct|that is correct|mine was right|my answer was right|my answer was correct|i said that|thats what i said|that is what i said|thats what i meant|that is what i meant|i meant that|i had that|i had it|i had that right|i knew that|count it|count that|count it as right|count that as right|mark it right|mark that right|mark it as right|mark that as right|same thing|its the same thing|thats the same thing|thats the same',
  wrong: 'i was wrong|i got it wrong|i got that wrong|that was wrong|i didnt know that|i didnt know it|i guessed|that was a guess|i was guessing|count it as wrong|count that as wrong|mark it wrong|mark that wrong|mark it as wrong|mark that as wrong',
  known: 'i know this|i know that|i know this one|i know that one|i know it|i already know this|i already know that|i already know it|i know this already|i know that already|ask me',
  pause: 'pause|pause it|pause that|pause here|pause for a moment|pause for a minute|pause for a second|take a break|lets take a break|lets pause|wait there|hold it',
  wait: 'wait|hold on|hang on|one moment|a moment|one second|one minute|a second|a minute|just a moment|just a second|just a minute|just one second|give me a moment|give me a second|give me a minute|let me think|let me see|let me think about it|let me think about that|im thinking|im still thinking|still thinking|thinking|i need a moment|i need a minute|more time|i need more time|give me time|give me more time|its on the tip of my tongue|dont tell me|i know this wait|hmm let me think',
  um: 'hm',
  on: 'go on|carry on|keep going|continue|go ahead|resume|lets go on|lets continue|you can go on',
  here: 'yes|yeah|yep|yup|yes i am|i am|im here|im still here|still here|i am here|i am still here|here|present|mhm|sure|of course|ready|im ready|im back',
};
const MEANS = new Map(Object.entries(SAID).flatMap(([c, all]) => all.split('|').map((s) => [s, c as Command] as const)));
/** Politeness, hesitation, and calling Scry by its name, which a machine writes down in many ways. */
const BEFORE = /^(?:hey|hi|okay|ok|oh|ah|uh|um|er|erm|hm+|mm+|well|so|and|but|no|now|actually|please|just|scry|scrye|skry|scri|scrai|sky|can you|could you|would you|will you|can we|could we|can i|could i|may i|id like|i would like|i think)\s+/, AFTER = /\s+(?:please|now|then|again please|thanks|thank you|scry|sky|okay|ok|for me|actually|though|you know)$/;
/** Sounds and words that go before a thought, and what a cough or a scrap of a voice is written down as. Alone, they are nobody's answer. */
const EMPTY = /^(?:(?:hm+|mm+|uh+|um+|er+m?|ah+|a?ha|huh|eh|ew+|ooh+|oh|ow|whoa|wow|hi|hey|hello|thanks|thank|well|so|like|okay|ok|right|now|and|the|an?|this|that|its?|is|i|think|guess|just|really|you|know) )+$/;
const bare = (said: string) => { let s = plain(said).replace(/'/g, ''); for (let was = ''; was !== s;) { was = s; if (!MEANS.has(s)) s = s.replace(BEFORE, ''); if (!MEANS.has(s)) s = s.replace(AFTER, ''); } return s; };

export function command(said: string): Command | null {
  const s = bare(said), known = MEANS.get(s) ?? MEANS.get(s.replace(/^(?:yes|yeah|yep) /, '')); if (known) return known === 'hint' && gaveUp(said) ? 'unknown' : known;   // "no clue"
  // "Repeat, please repeat" and "stop, stop" are said by people who were not heard the first time.
  const again = /^(.+?)(?: \1)+$/.exec(s)?.[1]; if (again && MEANS.has(again)) return MEANS.get(again)!;
  if (!s || EMPTY.test(s + ' ')) return s || said.trim() ? 'um' : null;
  return gaveUp(said) ? 'unknown' : null;
}
/** Said in a hurry and never the beginning of anything else, so there is no need to wait for more. */
export const urgent = (c: Command | null) => c !== null && ['repeat', 'slower', 'faster', 'hint', 'stop', 'pause'].includes(c);

/** Something to talk about, not an answer: "why does it bang?" */
export const asks = (said: string) => { const s = bare(said); return s.split(' ').length > 0 && (/^(?:why|how come|how so|what do you mean|what does (?:that|this|it) mean|explain|tell me (?:more|about|why|how)|say more|i dont (?:get|understand)|what is the difference|whats the difference|give me an example|another example|for example|like what|is (?:it|that|this) (?:because|like|the same)|does (?:it|that|this)|do you mean|so (?:is|does|do|are|what|why|how))\b/.test(s) || (/\?\s*$/.test(said.trim()) && s.split(' ').length > 2)); };
/** The same while a question is open: only what cannot be an answer. "Is it because it leans?" and "The tilt?" can. */
export const wonders = (said: string) => /^(?:why|how come|what do you mean|what does (?:[^ ]+ )+mean|explain|tell me (?:more|about|why|how)|i dont (?:get|understand)|what is the difference|whats the difference|give me an example)\b/.test(bare(said));

// ── Choices ──────────────────────────────────────────────────────────────────

const SMALL = new Set('a an the of and or in on to is it its by for with from at as that this one i think'.split(' '));
const AROUND = new Set("um umm uh er hm hmm well ok okay maybe probably think guess believe say option answer number letter it's its i'd i'll i the is be would go with take pick choose it that please".split(' '));
/** Which of these they mean, by its words or by its place, in the order they were read out. null when that is not clear, or when they rule something out: what is left takes understanding. */
export function chosen(options: readonly string[], said: string): number | null {
  const s = plain(said), only = (has: (o: string) => boolean) => { const all = options.flatMap((o, i) => (has(o) ? [i] : [])); return all.length === 1 ? all[0]! : null; };
  const named = only((o) => plain(o) === s) ?? only((o) => saidAlike(o, said)); if (named !== null) return named; if (denies(said)) return null;
  // "The second one", "B", "number two", "the last". A lone word may have been written down as another that sounds the same, and "one" is a number only when nothing else is.
  const heard = keysOf(said).filter((k) => !AROUND.has(k)), alone = heard.filter((k) => k !== '1'), keys = alone.length && !/\b(?:number|option|answer) (?:one|1)\b/.test(s) ? alone : heard;
  const place = (k: string) => {
    const n = /^(\d)(?:th)?$/.exec(k)?.[1]; if (n) return Number(n) - 1; if (k === 'second') return 1; if (k === 'last' || k === 'final') return options.length - 1; if (k === 'middle') return options.length === 3 ? 1 : -1;
    return keys.length > 1 ? -1 : [...'abcdef'].findIndex((c, i) => c === k || sounds(c, k) || sounds(String(i + 1), k));
  };
  const places = [...new Set(keys.map(place).filter((i) => i >= 0 && i < options.length))];
  // Part of one option, and clearly more of it than of any other.
  const theirs = keys.filter((k) => !SMALL.has(k)), of = options.map((o) => { const all = [...new Set(keysOf(o).filter((k) => !SMALL.has(k)))], has = all.filter((k) => theirs.some((t) => near(k, t) || sounds(k, t))).length; return { has, share: has / (all.length || 1) }; });
  const order = of.map((_, i) => i).sort((a, b) => of[b]!.share - of[a]!.share), [first = 0, second = 0] = order, words = of[first]!.has && of[first]!.has >= theirs.length / 2 && (!of[second]!.has || of[first]!.share - of[second]!.share >= 0.2) ? first : null;
  return only((o) => !!plain(o) && ` ${s} `.includes(` ${plain(o)} `)) ?? (places.length === 1 && (words === null || words === places[0] || !of[words]!.share) ? places[0]! : places.length ? null : words);
}
/** Whether naming this option is all they did. "The second one, two clouds" is; "the tilt is the wrong one" has words left over that may turn it round. */
export function nothingElse(option: string, said: string): boolean {
  const own = keysOf(option), all = keysOf(said);
  return all.length < 2 || saidAlike(option, said) || all.every((k) => AROUND.has(k) || SMALL.has(k) || /^(?:\d(?:th)?|second|last|final|middle|[a-f])$/.test(k) || own.some((o) => near(o, k) || sounds(o, k)));
}
