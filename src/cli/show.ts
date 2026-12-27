/** What came back, for a person to read. Whatever has no picture of its own here is laid out as names and values, so nothing is ever a wall of JSON. */
import type { Ink } from '../shared/ink.ts';
import { recallAt, until } from '../shared/memory.ts';
import type { Answered, Calibration, Forecast, Found, IdeaCard, IdeaFull, Known, Memory } from '../shared/types.ts';
import { cut, pad, widthOf, type Terminal } from './terminal.ts';

type Hidden = { waiting?: true };
interface Topic { id: string; title: string; ink: Ink; state: string; about: string; note?: string; archived?: boolean; making?: { done: number; of: number; doing: string } | null; ideas: (IdeaCard & Hidden)[] }
interface Line { say: string; do: string; line: number } interface Problem { say: string; line: number; stops: boolean }
const now = () => Date.now();

// ── Strength ─────────────────────────────────────────────────────────────────

const FILL = ['⡀', '⣀', '⣄', '⣤', '⣦', '⣶', '⣷', '⣿'];
/** One character for how likely something is to be recalled: more dots, more certain. One faint dot for what was never learned. */
const cell = (t: Terminal, ink: Ink, m: Memory | null) => (m?.reps ? t.tint(ink, FILL[Math.max(0, Math.min(7, Math.ceil(recallAt(m, now()) * 8) - 1))]!) : t.dim('⠄'));
const known = (m: Memory | null) => !!m?.reps && recallAt(m, now()) >= 0.5;
/** A topic at a glance, one mark for each idea; for a large one, each stands for several. */
function strip(t: Terminal, topic: Topic, wide: number): string {
  const all = topic.ideas, n = Math.ceil(all.length / wide) || 1; let out = ''; for (let i = 0; i < all.length; i += n) { const some = all.slice(i, i + n); out += cell(t, topic.ink, [...some].sort((a, b) => recallAt(a.memory, now()) - recallAt(b.memory, now()))[some.length >> 1]!.memory); } return out;
}
const STATE: Record<string, string> = { making: 'being made', queued: 'waiting', paused: 'paused', failed: 'did not work' };

// ── Each kind of answer ──────────────────────────────────────────────────────

export function library(t: Terminal, topics: Topic[]) {
  if (!topics.length) { t.line('Nothing here yet.'); t.line(t.dim('scry add “what you want to know”')); return; }
  const wide = t.measure, name = Math.min(Math.max(...topics.map((x) => widthOf(x.title))), Math.max(16, Math.floor(wide * 0.36))), room = Math.max(6, wide - name - 22);
  for (const x of topics) {
    const said = x.state === 'learning' ? '' : STATE[x.state] ?? x.state, had = x.ideas.filter((i) => known(i.memory)).length, marks = strip(t, x, Math.min(room, 48));
    t.line(`  ${pad(x.state === 'learning' ? cut(x.title, name) : t.dim(cut(x.title, name)), name)}  ${pad(marks, Math.min(room, 48))}  ${t.dim(said || `${had} of ${x.ideas.length}`)}`);
  }
}
export function topic(t: Terminal, x: Topic) {
  t.line(t.bold(x.title)); if (x.about) t.fit(x.about).forEach((l) => t.line(t.dim(l))); if (STATE[x.state]) t.line(t.dim(x.making ? `${x.making.doing || 'Being made'}, ${x.making.done} of ${x.making.of}` : `${STATE[x.state]!.replace(/^./, (c) => c.toUpperCase())}${x.note ? `. ${x.note}` : ''}`)); t.line();
  let section = ''; const wide = t.measure, when = 16;
  for (const i of x.ideas) {
    if (i.section && i.section !== section) { if (section) t.line(); t.line(t.dim(i.section)); section = i.section; }
    t.line(`${cell(t, x.ink, i.memory)} ${pad(cut(i.title, wide - when - 4), wide - when - 2)}${t.dim(back(i))}`); if (i.claim) t.fit(i.claim, wide - 2).forEach((l) => t.line('  ' + t.dim(l)));
  }
}
/** When it is asked again. */
const back = (i: { memory: Memory | null; taught?: boolean } & Hidden) => (i.memory?.reps ? (i.memory.due <= now() || until(i.memory.due, now()) === 'later today' ? 'asked today' : until(i.memory.due, now())) : i.waiting ? 'asked today' : i.taught ? 'learned' : 'not learned yet');

/** An idea with its picture beside it, or above it on a narrow screen. */
export function idea(t: Terminal, i: IdeaFull & Hidden, picture: string[]) {
  const beside = picture.length && t.width >= 84, left = beside ? Math.max(...picture.map(widthOf)) + 4 : 0, wide = Math.min(t.measure, t.width - left - 2), out: string[] = [], text = (s: string, paint = (l: string) => l) => { if (s) out.push(...t.fit(s, wide).map(paint), ''); };
  if (i.waiting) { text(i.topicRef.title, (l) => t.dim(l)); text('It is asked today, so what it says is left out until you have answered.'); text('scry study', (l) => t.dim(l)); }
  else {
    out.push(...t.fit(i.title, wide).map((l) => t.bold(l)), ...t.fit(i.topicRef.title, wide).map((l) => t.dim(l)), ''); text(i.claim); if (i.text !== i.claim) text(i.text); if (i.why) text(i.why, (l) => t.dim(l));
    const right = i.answers.filter((a) => a.outcome === 'right').length; text([i.memory?.reps ? `Back ${until(i.memory.due, now())}` : 'Not learned yet', i.answers.length ? `answered ${i.answers.length === 1 ? 'once' : `${i.answers.length} times`}, ${right} right` : '', `${i.questions.length} question${i.questions.length === 1 ? '' : 's'}`].filter(Boolean).join(', '), (l) => t.dim(l));
  }
  while (out.at(-1) === '') out.pop();
  if (!beside) { [...picture, ...(picture.length ? [''] : []), ...out].forEach((l) => t.line(l)); return; }
  const lead = Math.max(0, Math.floor((picture.length - out.length) / 2)); for (let n = 0; n < Math.max(picture.length, out.length + lead); n++) t.line((pad(picture[n] ?? '', left) + (out[n - lead] ?? '')).trimEnd());
}
/** The server has already selected questions that test just this idea. */
export function practice(t: Terminal, i: Pick<IdeaFull, 'questions'> & { lastLessonAt?: number }) {
  if (i.lastLessonAt !== undefined) {
    const when = new Date(i.lastLessonAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    t.line(t.dim(`Last lesson on ${when}`));
  }
  if (!i.questions.length) t.line('No questions ready yet.');
  for (const q of i.questions) {
    t.fit(q.prompt).forEach((line) => t.line(line));
    t.line(t.dim(q.id));
  }
}
export function know(t: Terminal, { ideas, known: had, of }: { ideas: (Known & Hidden)[]; known: number; of: number }, topics: Topic[]) {
  if (!of) { t.line('Nothing here yet.'); return; } const by = Map.groupBy(ideas, (i) => i.topic), wide = t.measure;
  for (const x of topics) { const mine = by.get(x.id); if (!mine) continue; t.line(t.bold(x.title)); for (const i of mine) t.line(`${pad(i.learned ? `${Math.round(i.recall * 100)}%` : '', 5)}${i.learned ? cut(i.title, wide - 5) : t.dim(cut(i.title, wide - 5))}`); t.line(); }
  t.line(`You know ${had} of ${of}.${ideas.length < of ? ` The first ${ideas.length} are listed.` : ''}`);
}
export function search(t: Terminal, found: (Found & Hidden)[]) {
  if (!found.length) { t.line('Nothing like that here.'); return; }
  for (const f of found) { t.line(`${f.title}  ${t.dim(f.kind === 'idea' ? f.id : `${f.kind}, ${f.id}`)}`); if (f.text) t.line('  ' + t.dim(cut(f.text.replace(/\s+/g, ' '), t.measure - 2))); }
}
export function history(t: Terminal, answers: (Answered & Hidden)[]) {
  if (!answers.length) { t.line('No answers yet.'); return; }
  for (const a of answers) { t.line(`${{ right: '●', close: '◐', miss: '○' }[a.outcome as 'right'] ?? ' '} ${pad(cut(a.prompt.replace(/\s+/g, ' '), t.measure - 18), t.measure - 18)}${t.dim(ago(a.at).padStart(16))}`); if (a.said) t.line('  ' + t.dim(cut(a.said.replace(/\s+/g, ' '), t.measure - 2))); }
}
export function ago(at: number, from = now()) { const s = (from - at) / 1000, say = (n: number, unit: string) => `${Math.floor(n)} ${unit}${Math.floor(n) === 1 ? '' : 's'} ago`; return s < 60 ? 'just now' : s < 3600 ? say(s / 60, 'minute') : s < 86_400 ? say(s / 3600, 'hour') : s < 60 * 86_400 ? say(s / 86_400, 'day') : say(s / (30.4 * 86_400), 'month'); }

/** Who this is, and what they have. */
export function me(t: Terminal, m: { email: string; counts: Record<string, number>; prefs: { minutes: number }; reminder: { on: boolean; minute: number }; plan: { state: string; until: number; allowance: number; used: number }; agents: { name: string; lastUsed: number }[] }) {
  const n = (count: number, one: string) => `${count.toLocaleString('en-US')} ${one}${count === 1 ? '' : 's'}`, dollars = (micros: number) => `$${(micros / 1e6).toFixed(2)}`, day = (at: number) => new Date(at).toLocaleDateString('en-GB', { dateStyle: 'long' }), clock = `${Math.floor(m.reminder.minute / 60)}:${String(m.reminder.minute % 60).padStart(2, '0')}`;
  t.line(t.bold(m.email)); t.line([n(m.counts.topics ?? 0, 'topic'), n(m.counts.ideas ?? 0, 'idea'), n(m.counts.answers ?? 0, 'answer')].join(', ')); t.line(`${n(m.prefs.minutes, 'minute')} a day, ${m.reminder.on ? `reminded at ${clock}` : 'no reminder'}`);
  t.line(`${{ trial: 'Trial', active: 'Paid', past_due: 'Payment is late', ended: 'Ended' }[m.plan.state] ?? m.plan.state}${m.plan.until ? ` until ${day(m.plan.until)}` : ''}, ${dollars(m.plan.used)} of ${dollars(m.plan.allowance)} used`);
  if (m.agents.length) t.line(t.dim(`${n(m.agents.length, 'agent')} let in, the last one used ${ago(Math.max(...m.agents.map((a) => a.lastUsed)))}`));
}
const percent = (n: number) => `${Math.round(n * 100)}%`, spell = (minutes: number) => (minutes < 1 ? 'under a minute' : `${minutes < 10 ? Math.round(minutes * 2) / 2 : Math.round(minutes)} minute${minutes >= 1.25 ? 's' : ''}`);
/** What keeping it costs, at this strength and at others. */
export function forecast(t: Terminal, f: Forecast) {
  t.line(`Keeping it at ${percent(f.keep)} takes ${spell(f.minutes)} a day.`); t.line(); for (const o of f.options) t.line(`  ${percent(o.keep)}  ${o.keep === f.keep ? spell(o.minutes) : t.dim(spell(o.minutes))}`);
  if (f.by?.newPerDay) { t.line(); t.line(`${f.by.newPerDay} new idea${f.by.newPerDay === 1 ? '' : 's'} a day for ${f.by.days} day${f.by.days === 1 ? '' : 's'}${f.by.fits ? '.' : ', which is more than your minutes allow.'}`); }
}
/** Whether Scry was right about what would be remembered. */
export function calibration(t: Terminal, c: Calibration) {
  if (!c.answers) { t.line('No answers to compare yet.'); return; } t.line(`Scry expected ${percent(c.expected)} to be remembered, and ${percent(c.actual)} was, over ${c.answers.toLocaleString('en-US')} answer${c.answers === 1 ? '' : 's'}.`); t.line();
  t.line(t.dim(`  ${'expected'.padEnd(10)}${'was'.padEnd(6)}answers`)); for (const b of c.bins) t.line(`  ${percent(b.expected).padEnd(10)}${percent(b.actual).padEnd(6)}${t.dim(String(b.n))}`);
}
/** Topics that are finished and waiting to be started. */
export function starters(t: Terminal, all: { slug: string; title: string; about: string; ideas: number; have: boolean }[]) {
  for (const s of all) { t.line(`${t.bold(s.title)}  ${t.dim(s.have ? 'yours already' : `${s.ideas} ideas`)}`); t.fit(s.about, t.measure - 2).forEach((l) => t.line('  ' + t.dim(l))); if (!s.have) t.line(`  scry start_with ${s.slug}`); }
}
/** What a document would change, or has changed. */
export function plan(t: Terminal, { say, changes, problems }: { say: string; changes: Line[]; problems: Problem[] }) {
  t.fit(say).forEach((l) => t.line(l)); if (!changes.length && !problems.length) return; t.line();
  const many = 40, row = (mark: string, text: string) => t.fit(text, t.measure - 2).forEach((l, i) => t.line(`${i ? ' ' : mark} ${l}`));
  for (const c of changes.slice(0, many)) row({ make: '+', restore: '+', archive: '-' }[c.do] ?? ' ', c.say); if (changes.length > many) t.line(t.dim(`  and ${changes.length - many} more`));
  if (problems.length) { if (changes.length) t.line(); for (const p of problems) row(p.stops ? '!' : ' ', `${p.line ? `Line ${p.line}: ` : ''}${p.say}`); }
}

// ── Anything else ────────────────────────────────────────────────────────────

const TIME = /(^|_)(at|due|until|by|used|synced|next|seen|last)$|(At|Until|Used)$/, spaced = (key: string) => key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const scalar = (key: string, v: unknown): string => (v === null || v === '' ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'number' && v > 1e12 && TIME.test(key) ? new Date(v).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v));
const flat = (v: unknown) => v === null || typeof v !== 'object';
/** Names and values, set in as deep as they are. */
export function outline(t: Terminal, v: unknown, key = '', deep = 0) {
  const set = '  '.repeat(deep), put = (name: string, text: string) => { const head = name ? `${set}${name}: ` : set; t.fit(text, Math.max(20, t.measure - widthOf(head))).forEach((l, i) => t.line((i ? ' '.repeat(widthOf(head)) : head.slice(0, set.length) + (name ? t.dim(name + ': ') : '')) + l)); };
  if (flat(v)) { const s = scalar(key, v); if (s) put(spaced(key), s); return; }
  if (Array.isArray(v)) { if (!v.length) return; if (v.every(flat)) { put(spaced(key), v.map((x) => scalar(key, x)).join(', ')); return; } if (key) t.line(set + t.dim(spaced(key) + ':')); v.forEach((x, i) => { if (i && !flat(x)) t.line(); outline(t, x, '', deep + (key ? 1 : 0)); }); return; }
  const all = Object.entries(v as object).filter(([, x]) => x !== null && x !== '' && !(Array.isArray(x) && !x.length)); if (key) t.line(set + t.dim(spaced(key) + ':')); for (const [k, x] of all) outline(t, x, k, deep + (key ? 1 : 0));
}
