/**
 * The declaration as text: everything someone wants to know, as Markdown a person enjoys editing.
 *
 *   # How storms work ^t_8k2m4x1q0z
 *   keep: 95%
 *   by: 1 March 2027
 *
 *   - Thunder is air expanding · strong ^i_3f9x2abc7d
 *     Lightning heats the air so fast that it expands faster than sound.
 *   - [ ] Why some lightning never reaches the ground
 *
 * `print` writes it and `parse` reads it. Nothing here knows about a database. What is compared later is always one parsed document
 * with another, so words that do not survive the trip exactly (a line break in a title) can never look like an edit.
 */
import { DAY } from '../../shared/memory.ts';
import type { IdeaKind, TopicKind, TopicState } from '../../shared/types.ts';

export interface DocIdea { id: string; title: string; claim: string; section: string; /** Something for Scry to write. */ wish: boolean; /** Its sentence was left out, because it is about to be asked. */ hidden?: boolean; line: number }
/** What the lines under a topic's name can say. Left out is not the same as empty: only a whole document means it. */
export interface DocTopic { id: string; title: string; about?: string; /** "95%" */ keep?: string; /** "2027-03-01", or "" for no date */ by?: string; state?: string; ideas: DocIdea[]; line: number }
export interface Problem { line: number; say: string }
export interface Doc { topics: DocTopic[]; /** Which pull this came from: d_… */ stamp: string; problems: Problem[] }

export interface Shown {
  id: string; title: string; about: string; keep: number; by: number; state: TopicState; kind: TopicKind;
  ideas: { id: string; title: string; claim: string; kind: IdeaKind; section: string; /** How well it is known, in a word. */ strength?: string; /** Leave its sentence out: whoever reads this is about to ask it. */ hidden?: boolean }[];
}

const STATES: Record<TopicState, string> = { learning: 'learning', queued: 'waiting', paused: 'paused', making: 'being made', failed: 'not finished' };
const SAID: Record<string, string> = { learning: 'learning', now: 'learning', started: 'learning', active: 'learning', waiting: 'waiting', queued: 'waiting', later: 'waiting', paused: 'paused', stopped: 'paused', 'being made': 'being made', 'not finished': 'not finished' };
const KEEPS: Record<string, string> = { lightly: '80%', normally: '90%', normal: '90%', 'must not forget': '95%', always: '95%' };
const STRENGTHS = ['strong', 'fading', 'nearly gone'] as const;
const WAITS = 'to be asked today', MARKS = [...STRENGTHS, WAITS].join('|');

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** "1." and "1)", with any backslashes that are there already. */
const NUMBER = /^(\d{1,3})(\\*[.)](?=\s|$))/;
const MARKER = /^([-*+]|\d{1,3}[.)])(?=\s|$)/, SETTING = /^(keep|by|state)\s*:\s*(.*)$/i, STRENGTH = new RegExp(`\\s*(?<!\\\\)·\\s*(${MARKS})$`), OWN = new RegExp(`(\\\\?)·(?=\\s*(?:${MARKS})$)`), ID = /\s*\^([a-z]_[0-9A-Za-z_-]+)$/;
/** Words that would read as something else at the start of a line get a backslash, as Markdown has it. */
const guard = (s: string) => (NUMBER.test(s) ? s.replace(NUMBER, '$1\\$2') : /^[-*+](?=\s|$)|^(\\|#|<!--|\[[ xX]\]|-{3,}$|_{3,}$|\*{3,}$)/.test(s) ? '\\' + s : s);
/** A name that happens to end in “· strong” keeps it. */
const guardEnd = (s: string) => s.replace(OWN, '$1\\·'), unguardEnd = (s: string) => s.replace(OWN, '·');
/** In a heading, Markdown takes hashes at the end for decoration. */
const head = (s: string) => guard(one(s)).replace(/(\s)(\\*#+)$/, '$1\\$2'), unhead = (s: string) => unguard(s).replace(/(\s)\\(\\*#+)$/, '$1$2');
const unguard = (s: string) => (NUMBER.test(s) ? s.replace(NUMBER, (_, n: string, rest: string) => n + rest.replace('\\', '')) : s.replace(/^\\(?=\S)/, ''));

export const percent = (keep: number) => `${Number((keep * 100).toFixed(1))}%`;
export const longDate = (ms: number, tz: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz || 'UTC' }).format(ms);

export function print(topics: Shown[], tz: string, foot = ''): string {
  const out: string[] = [];
  for (const t of topics) {
    if (out.length) out.push('');
    out.push(`# ${head(t.title)} ^${t.id}`);
    if (Math.abs(t.keep - 0.9) > 1e-6) out.push(`keep: ${percent(t.keep)}`);
    if (t.by > 0) out.push(`by: ${longDate(t.by, tz)}`);
    if (t.state !== 'learning') out.push(`state: ${STATES[t.state]}`);
    if (t.about.trim()) { const about = one(t.about); out.push('', SETTING.test(about) ? '\\' + about : guard(about)); }
    let section = '', first = true;
    for (const i of t.ideas) {
      const here = one(i.section);
      if (here !== section) { out.push('', here ? `## ${head(here)}` : '##', ''); section = here; } else if (first) out.push('');
      first = false;
      // A line to know by heart is its own title, so a poem reads as a poem.
      const line = i.kind === 'line', says = line && !i.hidden ? i.claim : i.title, mark = i.hidden ? WAITS : line ? '' : i.strength;
      out.push(`- ${guardEnd(guard(one(says)))}${mark ? ` · ${mark}` : ''} ^${i.id}`.replace(/^-\s+\^/, '- ^'));
      if (line || i.hidden) continue;
      const claim = i.claim.split(/\r\n|\r|\n/).map(one).filter(Boolean);
      claim.forEach((c, n) => out.push(`  ${guard(c).replace(/\\+$/, '$&$&')}${n < claim.length - 1 ? '\\' : ''}`));
    }
  }
  return out.join('\n') + '\n' + (foot ? `\n${foot}\n` : '');
}

/** The last line says which pull this is. Without it Scry cannot know what someone else has changed since. */
export const foot = (what: string, at: number, tz: string, stamp: string) => `<!-- ${what}, as of ${longDate(at, tz)} (${stamp}). Leave this line in: it is how Scry notices what has changed since. -->`;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "1 March 2027", "March 1, 2027", "2027-03-01", "March 2027", "1 March": the day meant, as year-month-day, or null. Without a year it is the next one. */
export function readDate(said: string, now: number, tz: string): string | null {
  const s = said.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/[,.]/g, ' ').replace(/\bof\b/g, ' ').replace(/\s+/g, ' ').trim(), iso = /^(\d{4,6})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let y = 0, m = 0, d = 0;
  if (iso) { y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]); } else {
    const words = s.split(' '), at = words.findIndex((w) => /^[a-z]{3,}$/.test(w) && MONTHS.some((name) => name.startsWith(w))); if (at < 0 || words.length > 3) return null;
    m = MONTHS.findIndex((name) => name.startsWith(words[at]!)) + 1;
    const rest = words.filter((_, i) => i !== at); if (rest.some((r) => !/^\d+$/.test(r))) return null;
    for (const r of rest) if (r.length >= 4) y = Number(r); else if (!d) d = Number(r); else return null;
    if (!d) { if (!y) return null; d = 1; }
  }
  const real = (year: number) => { const t = new Date(0); t.setUTCFullYear(year, m - 1, d); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; }, form = (year: number) => `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (!y) { const today = isoDay(now, tz), year = Number(today.split('-')[0]); y = form(year) < today ? year + 1 : year; if (m === 2 && d === 29) while (!real(y)) y++; }
  return m >= 1 && m <= 12 && real(y) ? form(y) : null;
}
export function isoDay(ms: number, tz: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(ms).map((x) => [x.type, x.value]));
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
/** Noon on that day where the person is. It is the same date almost everywhere, whoever reads it back. */
export function noon(day: string, tz: string): number {
  const [y, m, d] = day.split('-').map(Number), t = new Date(0); t.setUTCFullYear(y!, m! - 1, d!); let at = t.getTime() + DAY / 2;
  for (let i = 0; i < 2; i++) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)])), local = new Date(0); local.setUTCFullYear(p.year!, p.month! - 1, p.day!); at += t.getTime() + DAY / 2 - (local.getTime() + (p.hour! * 60 + p.minute!) * 60_000); }
  return at;
}

export function parse(markdown: string, now: number, tz: string): Doc {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/), doc: Doc = { topics: [], stamp: '', problems: [] };
  let topic: DocTopic | null = null, idea: DocIdea | null = null, section = '', blank = true, broken = false, start = 0;
  const problem = (line: number, say: string) => { doc.problems.push({ line, say }); };
  const endOf = (from: number, mark: string) => { for (let k = from; k < lines.length; k++) if (lines[k]!.includes(mark)) return k; return lines.length - 1; };
  if (lines[0]?.trim() === '---') { const end = lines.findIndex((l, k) => k > 0 && l.trim() === '---'); if (end > 0) start = end + 1; }        // front matter some editors add

  for (let n = start; n < lines.length; n++) {
    const raw = lines[n]!, text = raw.trim(), at = n + 1, indented = /^\s/.test(raw);
    if (!text) { blank = true; continue; }
    if (!indented && text.startsWith('<!--')) {
      const end = endOf(n, '-->'), all = lines.slice(n, end + 1).join(' '); doc.stamp = /\((d_[0-9a-z]+)\)/.exec(all)?.[1] ?? doc.stamp; n = end; blank = true; continue;
    }
    if (!indented && /^(-{3,}|\*{3,}|_{3,})$/.test(text)) { blank = true; continue; }
    const heading = indented ? null : /^(#{1,6})(?:\s+(.*))?$/.exec(text);
    if (heading) {
      let words = (heading[2] ?? '').replace(/\s+#+$/, '').trim(); idea = null; blank = true; broken = false;
      if (heading[1]!.length > 1) { if (topic) section = unhead(words); else problem(at, `“${words}” is a section, but there is no topic above it. A topic starts with one “#”.`); continue; }
      const id = ID.exec(words)?.[1] ?? ''; words = words.replace(ID, '').trim(); section = '';
      if (id && !id.startsWith('t_')) problem(at, `“^${id}” is not the ID of a topic. Take it off.`);
      topic = { id: id.startsWith('t_') ? id : '', title: unhead(words), ideas: [], line: at }; doc.topics.push(topic);
      if (!words && !id) problem(at, 'This topic has no name.');
      continue;
    }
    const marker = MARKER.exec(text);
    if (marker) {
      blank = false; broken = false;
      if (!topic) { problem(at, 'This is not under a topic. Start one above it with “# ” and its name.'); idea = null; broken = true; continue; }
      let words = text.slice(marker[0].length).trim(); const id = ID.exec(words)?.[1] ?? '', box = /^\[([ xX])\](?:\s+|$)/.exec(words);
      if (id) words = words.replace(ID, '').trim();
      const mark = id ? STRENGTH.exec(words) : null; if (mark) words = words.slice(0, mark.index).trim();
      if (box) words = words.slice(box[0].length).trim();
      if (id && !id.startsWith('i_')) problem(at, `“^${id}” is not the ID of an idea. Take it off.`);
      idea = { id: id.startsWith('i_') ? id : '', title: one(unguardEnd(unguard(words))), claim: '', section, wish: !id && box?.[1] === ' ', ...(mark?.[1] === WAITS ? { hidden: true } : {}), line: at };
      if (!words && !id) { idea = null; broken = true; if (box || marker[0] !== '-') problem(at, 'This idea has no name.'); continue; }
      topic.ideas.push(idea); continue;
    }
    if (idea && (indented || !blank)) {
      // One backslash at the end is a line break; two are a backslash.
      const slashes = /\\*$/.exec(text)![0].length, more = unguard(text.slice(0, text.length - Math.ceil(slashes / 2)).trimEnd());
      idea.claim += (idea.claim && !idea.claim.endsWith('\n') ? ' ' : '') + more + (slashes % 2 ? '\n' : ''); blank = false; continue;
    }
    if (broken) continue;                                                      // it belongs to a line already reported
    if (topic && !topic.ideas.length && !section) {
      const set = SETTING.exec(text); blank = false;
      if (!set) { topic.about = one(`${topic.about ?? ''} ${unguard(text)}`); continue; }
      const key = set[1]!.toLowerCase(), value = set[2]!.trim(), said = value.toLowerCase();
      if (key === 'keep') { const share = /^(\d{1,3}(?:\.\d+)?)\s*%?$/.exec(said) ?? /^(0?\.\d+)$/.exec(said), number = share ? Number(share[1]) * (Number(share[1]) < 1 ? 100 : 1) : NaN; if (KEEPS[said]) topic.keep = KEEPS[said]!; else if (share) topic.keep = `${Number(number.toFixed(1))}%`; else problem(at, `“${value}” does not say how well to keep it. Write lightly, normally, must not forget, or a number like 90%.`); }
      if (key === 'by') { const day = value ? readDate(value, now, tz) : ''; if (day === null) problem(at, `“${value}” is not a date I can read. Write it like 1 March 2027.`); else topic.by = day; }
      if (key === 'state') { if (SAID[said]) topic.state = SAID[said]!; else problem(at, `A topic cannot be “${value}”. Write learning, waiting or paused.`); }
      continue;
    }
    problem(at, topic && SETTING.test(text) ? `“${text.split(':')[0]!.trim()}” goes directly under the name of its topic, before the ideas.` : topic ? 'This belongs to nothing. Indent it under an idea, or start it with “- ” to make it one.' : 'This is not under a topic. Start one above it with “# ” and its name.'); blank = false; broken = true;
  }
  for (const t of doc.topics) for (const i of t.ideas) i.claim = i.claim.trimEnd();
  return doc;
}
