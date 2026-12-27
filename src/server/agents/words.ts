/**
 * What came back, said so that a model can act on it: a few lines to read, the one thing to do next, and the same as data without
 * what only a screen needs. Written from the shape of a result and not the name of an operation, so whatever is added later and
 * returns a change, a question or a list already reads well here.
 */
import { amount, shuffled } from '../../shared/judge.ts';
import { DAY, dayStart, standing, until, type Mind } from '../../shared/memory.ts';
import type { Change, Did, Found, IdeaCard, IdeaFull, Known, Result, Step, Study, Today, TopicCard } from '../../shared/types.ts';
import { entry } from './catalog.ts';

export interface Reader { now: number; tz: string; /** Where the app is, ending in a slash. */ home: string; /** The person sees the question in a page of its own (view.ts). */ shows?: boolean; /** How they remember. Left out: like everyone */ mind?: Mind }
export interface Told { text: string; /** The one thing to do now, if there is one. */ next: string }
type Shape = Record<string, any>;

const cut = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** `of`: how many there are, when these are only some of them. */
const list = (lines: string[], most = 40, of = lines.length) => { const some = lines.slice(0, most), left = of - some.length; return [...some, ...(left > 0 ? [`…and ${count(left, 'more', 'more')}.`] : [])].join('\n'); };
const blocks = (...parts: (string | false | undefined | 0)[]) => parts.filter(Boolean).join('\n\n');
const day = (ms: number, tz: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz || 'UTC' }).format(ms);
const clock = (ms: number) => new Date(ms).toISOString().slice(0, 16) + 'Z';
/** How to call an operation from here: some are tools of their own, the rest go through `run`. */
const call = (name: string, input: Record<string, unknown> = {}) => { const given = Object.entries(input).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', '); return entry(name)?.core ? `\`${name}\`${given ? ` with ${given}` : ''}` : `\`run\` with name: "${name}"${given ? `, input: { ${given} }` : ''}`; };

// ── Studying ─────────────────────────────────────────────────────────────────

/**
 * The order an agent sees things in that have a number. As they are stored, the right choice is often the first. It stays the same for
 * one question, so a number means the same thing whenever it is sent; `inOrder` in tools.ts turns it back.
 */
export const order = (id: string, body: Shape): number[] | null => (body.kind === 'choose' ? shuffled(body.options.length, id) : null);
function dealt(q: Shape): Shape {
  const by = typeof q.id === 'string' && q.body && order(q.id, q.body); if (!by) return q;
  return { ...q, body: { ...q.body, options: by.map((i: number) => q.body.options[i]), ...(typeof q.body.right === 'number' ? { right: by.indexOf(q.body.right) } : {}) } };
}
/** A question as it can be put to someone in a conversation, and which field their answer goes in. */
function put(q: Shape): [show: string, send: string] {
  const b = (dealt(q).body ?? {}) as Shape, says = `  ${q.prompt}`, numbered = (all: string[]) => all.map((t, i) => `    ${i}. ${t}`).join('\n'), words = 'reply.text: exactly what they said';
  switch (b.kind) {
    case 'choose': return [`${says}\n${numbered((b.options as (string | { text: string })[]).map((o) => (typeof o === 'string' ? o : o.text)))}`, 'reply.pick: [the number of their choice, counted from 0]'];
    case 'order': return [`${says}\n${numbered(b.items as string[])}`, 'reply.pick: these numbers in the order they gave'];
    case 'estimate': return [b.low === undefined ? says : `${says}\n    Somewhere between ${amount(b.low, b.unit)} and ${amount(b.high, b.unit)}.`, 'reply.pick: [the number they said]'];
    case 'place': return [says, 'reply.pick: [longitude, latitude] of the place they describe'];
    case 'recite': return [`${b.before ? `    ${String(b.before).split('\n').join('\n    ')}\n` : ''}${says}`, `${words}, word for word`];
    case 'spell': return [`${says}\n    ${b.word}`, words];
    default: return [says, words];
  }
}
/** Whether a step can be put in words. Drawing, and anything about a picture or a recording, needs the app. */
export const spoken = (s: Step) => s.do === 'learn' || (s.question.body.kind !== 'draw' && !s.question.media && !(s.question.body.kind === 'place' && s.question.body.on !== 'world'));
const REASON: Record<string, string> = { again: 'missed a moment ago', due: 'due today', new: 'new', apart: 'to tell it from something like it', easier: 'missed twice, so an easier way in', early: 'early, because they asked for more' };

function step(s: Step, shows = false): Told {
  const where = `${s.topic.title}, ${REASON[s.because] ?? s.because}`;
  if (s.do === 'learn' && shows) return { text: blocks(`They are reading this now, with its picture (${where}):`, `  ${s.idea.title}: ${s.idea.claim}`, s.text), next: 'Let them read. The page asks them about it when they are ready, and tells you how it went. Explain more if they ask you to.' };
  if (s.do === 'learn') return { text: blocks(`Teach this first (${where}):`, `  ${s.idea.title}: ${s.idea.claim}`, s.text), next: `Teach it before asking anything: in your own words, one thing at a time, letting them react. Then ${call('learned', { idea: s.idea.id })}, and \`study\` again, which will ask them about it.` };
  const [show, send] = put(s.question);
  if (shows && s.question.body.kind !== 'place') return { text: `They see this now, with its picture, and answer it there (${where}):\n\n${show}`, next: `Leave it to them: one short line from you, or none. Do not ask it again, and say nothing that gives it away. The page judges what they answer, goes on to the next, and tells you how it went. If they answer you instead, \`answer\` with question: "${s.question.id}" and ${send}.` };
  return { text: `Ask this (${where}):\n\n${show}`, next: `Ask it as it stands and wait for their answer. Then \`answer\` with question: "${s.question.id}" and ${send}. Say nothing about whether it is right before that. If they are stuck, ${call('hint', { question: s.question.id })}; if they give up, send reply.how: "gave_up".` };
}
function today(t: Today, r: Reader): string {
  const did = [t.answered && count(t.answered, 'answer'), t.learned && count(t.learned, 'new idea')].filter(Boolean).join(' and ');
  return [did ? `Today so far: ${did}.` : t.left ? 'Nothing answered yet today.' : '', t.left ? `${t.left} to go.` : t.next ? `The next question comes ${until(t.next, r.now, r.tz)}.` : ''].filter(Boolean).join(' ');
}
function study({ steps, today: t }: Study, r: Reader): Told {
  const one = steps.find(spoken); if (one) { const first = step(one, r.shows); return { text: blocks(first.text, today(t, r)), next: first.next }; }
  if (steps.length) return { text: `${steps.length === 1 ? 'What is left has' : `The ${steps.length} questions left have`} to be drawn, heard or pointed at, which only the app can do. ${today(t, r)}`, next: `Tell them what they kept, and that ${steps.length === 1 ? 'one more waits' : 'the rest wait'} for them at ${new URL('study', r.home).href}. Then stop.` };
  const o = t.offer, title = o?.topic?.title ?? '';
  if (o?.do === 'rest') return { text: `That topic is done for today. ${today(t, r)}`, next: `Tell them what they kept. ${count(o.count!, 'question')} ${o.count === 1 ? 'is' : 'are'} still due today in other topics: ask whether to go on, and if so \`study\` without a topic.` };
  const more = !o ? '' : o.do === 'learn' ? `If they want more, \`study\` with more: true starts the next of ${count(o.count ?? 1, 'new idea')} in “${title}”.` : o.do === 'start' ? `If they want more, “${title}” is waiting: ${call('set_topic', { id: o.topic!.id, state: 'learning' })} starts it.` : o.do === 'ahead' ? 'If they want more, `study` with more: true asks the weakest early.' : 'If they want more, ask what they would like to know next, and `add` it.';
  const begun = t.answered || t.learned; return { text: `${begun ? 'Done for today.' : 'Nothing to go over right now.'} ${today(t, r)}`.trim(), next: `${begun ? 'Tell them what they kept, and stop.' : 'Tell them so.'} ${more}`.trim() };
}
/** What was missed is asked again the same day. The date it has is for when that goes well. */
const back = (a: Pick<Result, 'again' | 'due'>, r: Reader) => (a.again ? 'in a few minutes' : until(a.due, r.now, r.tz));
function judged(a: Result, r: Reader): Told {
  const word = { right: 'Right', close: 'Close', miss: 'Not yet' }[a.outcome], short = a.outcome !== 'right', had = a.parts.filter((p) => p.got === 'yes').map((p) => p.says), lost = a.parts.filter((p) => p.got !== 'yes').map((p) => p.says + (p.got === 'wrong' ? ' (they said otherwise)' : ''));
  const text = [`${word}.${a.note ? ` ${a.note}` : ''}`, short && had.length && `They had: ${had.join('; ')}`, short && lost.length && `Missing: ${lost.join('; ')}`, `Answer: ${a.answer}`, a.why && `Why: ${a.why}`, `It comes back ${back(a, r)}.`].filter(Boolean).join('\n');
  return { text, next: `${short ? 'Tell them what they had, what was missing, and why it is so, in a sentence or two' : 'Say so in a few words, with the why if it adds something'}. Then \`study\` for the next one. If they think that was unfair: \`overrule\` with answer: "${a.id}".` };
}

// ── The library ──────────────────────────────────────────────────────────────

/** "fading, back tomorrow": how well one idea is known, as someone would say it. */
export function strength(i: Pick<IdeaCard, 'memory' | 'taught'>, r: Reader): string {
  if ((i as Shape).waiting) return 'to be asked today'; if (!i.memory?.reps) return i.taught ? 'taught, not asked yet' : 'not learned yet';
  const s = standing(i.memory, r.now, r.mind); return `${s >= 0.85 ? 'strong' : s >= 0.5 ? 'fading' : 'nearly gone'}, back ${until(i.memory.due, r.now, r.tz)}`;
}
const STATE: Record<string, string> = { making: 'being made', queued: 'waiting its turn', paused: 'paused', failed: 'stopped' }, state = (t: TopicCard) => (t.state === 'learning' ? '' : `, ${STATE[t.state] ?? t.state}`);
const known = (t: TopicCard) => t.ideas.filter((i) => i.memory?.reps).length;

function topic(t: TopicCard & { note?: string }, r: Reader): Told {
  const busy = t.making || t.state === 'making';
  return {
    text: blocks(`${t.title} (${t.id})${t.about ? `\n${t.about}` : ''}\n${count(t.ideas.length, 'idea')}, kept at ${Math.round(t.keep * 100)}%${t.by ? `, by ${day(t.by, r.tz)}` : ''}${state(t)}.`, t.state === 'failed' && t.note, list(t.ideas.map((i) => `- ${i.title} (${i.id})${i.claim ? `: ${i.claim}` : ''} [${strength(i, r)}]`), 80)),
    next: busy ? `Scry is still writing this${t.making ? `: ${t.making.done} of ${t.making.of} done` : ''}. Look again in ten seconds, or go on; it does not need you.` : t.state === 'failed' ? `Making it stopped partway. ${call('retry', { topic: t.id })} goes on from there.` : '',
  };
}
function idea(i: IdeaFull & { hidden?: string; lastLessonAt?: number }, r: Reader): Told {
  const near = i.near.map((n) => `${n.idea.title} (${n.idea.id}, ${n.how === 'like' ? 'easily confused' : n.how === 'needs' ? 'learn first' : 'builds on this'})`);
  return {
    text: blocks(`${i.title || 'This idea'} (${i.id}), in ${i.topicRef.title} [${strength(i, r)}]`,
      i.lastLessonAt !== undefined && `Last lesson on ${clock(i.lastLessonAt)}`,
      i.claim, i.text, i.why && `Why it matters: ${i.why}`, i.questions.length && `Questions:\n${list(i.questions.map((q) => `- ${q.prompt} (${q.id})${q.answer ? ` ${q.answer}` : ''}`), 12)}`,
      i.cites.length && `From: ${i.cites.map((c) => `${c.source.title}${c.where ? `, ${c.where}` : ''}${c.quote ? `: “${c.quote}”` : ''}`).join('; ')}`, near.length && `Near it: ${near.join(', ')}`), next: i.hidden ?? '',
  };
}
const library = ({ topics }: { topics: TopicCard[] }, due = topics.some((t) => t.ideas.some((i) => (i as Shape).waiting))): Told => (topics.length
  ? { text: `${count(topics.length, 'topic')}, ${count(topics.reduce((n, t) => n + t.ideas.length, 0), 'idea')}, in the order they are learned.\n\n${list(topics.map((t) => `- ${t.title} (${t.id}): ${count(t.ideas.length, 'idea')}${known(t) ? `, ${known(t)} learned` : ''}${state(t)}`), 100)}`, next: `${due ? '`study` asks what is due today. ' : ''}\`topic\` shows the ideas of one.` }
  : { text: 'Nothing here yet.', next: 'Ask what they want to know, and `add` it.' });
const know = (k: { ideas: Known[]; known: number; of: number }, r: Reader): Told => ({ text: `They would recall about ${k.known} of ${count(k.of, 'idea')} now.\n\n${list(k.ideas.map((i) => `- ${i.title} (${i.id}): ${i.learned ? `${Math.round(i.recall * 100)}%${i.due <= r.now ? ', due' : ''}` : 'not learned yet'}`), 80, k.of)}`, next: '' });
const found = (f: Found[]): Told => (f.length ? { text: list(f.map((x) => `- ${x.title} (${x.id}${x.topic ? `, in ${x.topic}` : ''})${x.text ? `: ${cut(x.text, 160)}` : (x as Shape).waiting ? ': to be asked today, so its words are left out' : ''}`)), next: '' } : { text: 'Nothing like that is here.', next: 'If they want to know it, `add` it.' });

// ── Changes ──────────────────────────────────────────────────────────────────

const doubts = (d: { idea?: string; say: string }[] = []) => (d.length ? `Worth another look:\n${list(d.map((x) => `- ${x.say}${x.idea ? ` (${x.idea})` : ''}`), 50)}` : '');
const did = (d: Did) => (d.event ? `${d.say}. Change ${d.event}: ${call('undo', { event: d.event })} takes it back.` : `${d.say}.`);
function changes(p: Shape): Told {
  const problems = (p.problems ?? []) as { line: number; say: string; stops?: boolean }[], stop = problems.filter((x) => x.stops), rest = problems.filter((x) => !x.stops), at = (x: { line: number; say: string }) => `- ${x.line ? `Line ${x.line}: ` : ''}${x.say}`;
  return {
    text: blocks(p.did ? did(p.did) : p.say && `${p.say}.`, p.changes.length && list(p.changes.map((c: Change & { say?: string }) => `- ${c.say ?? [c.do, c.what, c.to].filter(Boolean).join(' ')}`), 60), stop.length && `To fix before it can be applied:\n${list(stop.map(at))}`, rest.length && `Left as it is:\n${list(rest.map(at))}`, doubts(p.doubts)),
    next: p.did ? '' : stop.length ? 'Fix those lines and `plan` again.' : p.changes.length ? 'Show them this, unless they asked for exactly these changes. Then `apply` the same document.' : '',
  };
}

/** Everything else: names and values, with as few marks as possible. */
function plainly(v: unknown, deep = 0): string {
  if (v === null || v === undefined || v === '') return ''; if (typeof v !== 'object') return String(v);
  const pad = '  '.repeat(deep), items = Array.isArray(v) ? v.slice(0, 60).map((x) => [`${pad}-`, x] as const) : Object.entries(v).map(([k, x]) => [`${pad}${k}:`, x] as const);
  return items.flatMap(([mark, x]) => { const says = plainly(x, deep + 1); return !says ? [] : [typeof x === 'object' ? `${mark}\n${says}` : `${mark} ${says}`]; }).join('\n');
}

export function inWords(result: unknown, r: Reader): Told {
  if (!result || typeof result !== 'object') return { text: String(result ?? 'Done.'), next: '' };
  const v = result as Shape;
  if (v.steps && v.today) return study(v as Study, r);
  if (v.outcome && v.parts && 'due' in v) return judged(v as Result, r);
  if (v.questions && v.topicRef) return idea(v as IdeaFull, r);
  if (Array.isArray(v.topics) && v.topics.every((t: Shape) => Array.isArray(t.ideas))) return library(v as { topics: TopicCard[] });
  if (Array.isArray(v.ideas) && v.state && v.title) return topic(v as TopicCard, r);
  if (Array.isArray(v.ideas) && typeof v.known === 'number') return know(v as { ideas: Known[]; known: number; of: number }, r);
  if (Array.isArray(v.found)) return found(v.found as Found[]);
  if (Array.isArray(v.changes)) return changes(v);
  if (typeof v.markdown === 'string') return { text: v.markdown || 'Nothing here yet.', next: '' };
  if (v.did) { const { did: d, doubts: list, ...rest } = v; return { text: [did(d), plainly(rest), doubts(list)].filter(Boolean).join('\n'), next: list?.length ? 'Put those right with `edit`.' : '' }; }
  return { text: plainly(forModel(v, r)) || 'Done.', next: '' };
}

// ── As data ──────────────────────────────────────────────────────────────────

/** How something looks, and how the app keeps its place. */
const LOOKS = new Set(['glyph', 'ink', 'alt', 'position', 'madeBy', 'createdAt', 'updatedAt', 'key', 'picture']), DRAWN = new Set(['svg', 'html', 'focus']), INNER = new Set(['by', 'model', 'sure', 'ms', 'recall']), KEPT = new Set(['steps', 'found', 'changes', 'problems', 'ideas', 'topics']), TIMES = new Set(['at', 'by', 'now', 'until', 'lastLessonAt', 'lastUsed', 'addedAt', 'pausedUntil', 'syncedAt']), COMES = new Set(['due', 'next']);
/** `drawings`: only for a lesson asked for by itself. `inside`: the topic everything here belongs to, which need not be said again. */
function forModel(v: unknown, r: Reader, how: { drawings?: boolean; inside?: string } = {}): unknown {
  if (Array.isArray(v)) return v.map((x) => forModel(x, r, how)); if (!v || typeof v !== 'object') return v;
  const o = dealt(v as Shape), out: Shape = {};
  for (const [k, x] of Object.entries(o)) {
    if (LOOKS.has(k) || (o.outcome && INNER.has(k)) || (DRAWN.has(k) && !how.drawings) || (k === 'topic' && x === how.inside) || k === 'memory' || k === 'taught' || x === null || x === '' || x === undefined || (Array.isArray(x) && !x.length && !KEPT.has(k)) || (k === 'archived' && !x)) continue;
    // When something comes back is said as they would say it: a model reads a time out as it stands.
    out[k] = COMES.has(k) && typeof x === 'number' ? (o.outcome ? back(o as Result, r) : x ? until(x, r.now, r.tz) : undefined) : TIMES.has(k) && typeof x === 'number' ? (x > 1e11 ? clock(x) : undefined) : forModel(x, r, k === 'ideas' && o.id ? { ...how, inside: o.id } : how);
  }
  if ('memory' in o && 'title' in o) out.strength = strength(o as IdeaCard, r);
  return out;
}
/** Ideas in one result before the rest are better asked for a topic at a time, and before their sentences are too much. */
const MANY = 150;
export function inData(result: unknown, r: Reader): Shape {
  const v = (result && typeof result === 'object' ? (Array.isArray(result) ? { items: result } : result) : { result }) as Shape, all = Array.isArray(v.topics) && v.topics.every((t: Shape) => Array.isArray(t.ideas)) ? (v.topics as TopicCard[]) : null;
  if (all && all.reduce((n, t) => n + t.ideas.length, 0) > MANY) return { ...(forModel({ topics: all.map(({ ideas, ...t }) => ({ ...t, count: ideas.length, learned: known({ ideas } as TopicCard) })) }, r) as Shape), more: 'Ideas are left out because there are many. `topic` shows those of one topic, `search` finds one.' };
  if (Array.isArray(v.ideas) && v.state && v.ideas.length > MANY / 3) { const { text: _, cites: __, lessons: ___, ...t } = v; return { ...(forModel({ ...t, ideas: v.ideas.map((i: IdeaCard) => (v.ideas.length > MANY ? { ...i, claim: '' } : i)) }, r) as Shape), more: `${v.ideas.length > MANY ? 'Sentences and lessons' : 'Lessons'} are left out because there are many ideas. \`idea\` shows one in full.` }; }
  // One at a time: what comes after depends on how this one goes.
  if (v.steps && v.today) { const one = (v.steps as Step[]).find(spoken), after = v.steps.length - (one ? 1 : 0); return { ...(forModel({ ...v, steps: one ? [one] : [] }, r) as Shape), ...(after ? { after: one ? `${after} more` : `${after} in the app` } : {}) }; }
  return forModel(v, r, { drawings: !!v.purpose }) as Shape;
}
