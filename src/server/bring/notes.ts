/** Notes as people keep them: questions with answers, terms with definitions, sentences with ==something== marked, whole files that are one question, and prose. */
import type { Body, Part, TopicKind } from '../../shared/types.ts';
import { shuffled } from '../../shared/judge.ts';
import { glyphsFor } from '../db/glyph.ts';
import { convert, type Asked, type MadeNote, type NoteType } from './anki/note.ts';
import { blocks, escape, inline } from './md.ts';
import { clip, plain } from './plain.ts';
import type { Table } from './table.ts';
import { lose, none, type Tally } from './tally.ts';
import { front, strings, type Yaml } from './yaml.ts';

export interface Item extends MadeNote { /** The same thing brought twice has the same key. */ key: string; section: string; /** What other files call it. */ ref: string[]; needs: string[]; like: string[]; cites: { title: string; quote: string }[] }
/** One piece of a text to know by heart, as `make` cuts them. */
export interface Unit { text: string; part: number; stop: boolean }
type Cut = (text: string, verse: boolean) => Unit[];
export interface Group { key: string; title: string; kind: TopicKind; items: Item[]; /** Words to know by heart, a line an idea. */ verse?: { all: Unit[]; verse: boolean } }
export interface Page { key: string; title: string; text: string; section: string }
export interface Read { groups: Group[]; /** Prose: something to learn from, once someone asks. */ pages: Page[]; left: Tally }

const CARD: NoteType = { id: 0, name: '', cloze: false, fields: ['Question', 'Answer', 'Note'], templates: [{ name: '', front: '{{Question}}', back: '{{FrontSide}}<hr id=answer>{{Answer}}<br>{{Note}}' }, { name: '', front: '{{Answer}}', back: '{{FrontSide}}<hr id=answer>{{Question}}<br>{{Note}}' }] };
const GAPS: NoteType = { id: 0, name: '', cloze: true, fields: ['Text', 'Note'], templates: [{ name: '', front: '{{cloze:Text}}', back: '{{cloze:Text}}<br>{{Note}}' }] };
const same = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const item = (made: MadeNote, key: string, section = ''): Item => ({ ...made, key: same(key).slice(0, 400), section, ref: [], needs: [], like: [], cites: [] });

/** Fields are HTML. `both`: ask it either way round. */
export function pair(question: string, answer: string, note = '', section = '', both = false, has?: (name: string) => boolean, topic = ''): Item { return item(convert(CARD, [question, answer, note], both ? [0, 1] : [0], has, undefined, topic), plain(question).text || question, section); }
export function gaps(text: string, note = '', section = '', has?: (name: string) => boolean, topic = ''): Item {
  let n = 0; const marked = /\{\{c\d+::/.test(text) ? text : text.replace(/==(?=\S)([^=\n]*?\S)==/g, (_, x: string) => `{{c${++n}::${x}}}`), cards = [...new Set([...marked.matchAll(/\{\{c([\d,]+)::/g)].flatMap((m) => m[1]!.split(',').map(Number)))].filter((c) => c > 0).sort((a, b) => a - b).map((c) => c - 1);
  return item(convert(GAPS, [marked, note], cards.slice(0, 40), has, undefined, topic), plain(marked.replace(/\{\{c[\d,]+::|\}\}/g, '')).text, section);
}
/** Give every non-line item in a group a distinct glyph using the group title and siblings. */
const markGroup = (items: Item[], title: string) => {
  const glyphs = glyphsFor(items.map((i) => ({ kind: i.kind, title: i.title, claim: i.claim, said: i.said ?? i.title })), title);
  items.forEach((it, n) => { if (it.kind !== 'line') it.glyph = glyphs[n]!; });
};
export const titled = (file: string) => { const t = file.split('/').at(-1)!.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[_]+/g, ' ').replace(/(?<=\w)-(?=\w)/g, ' ').replace(/\s+/g, ' ').trim(); return clip(t.charAt(0).toUpperCase() + t.slice(1), 120) || 'Untitled'; };

// ── Rows ─────────────────────────────────────────────────────────────────────

export function rows(t: Table, title: string): Read {
  const left = none(), items: Item[] = [], at = (f: string) => t.columns.map((c, i) => (c.is === f ? i : -1)).filter((i) => i >= 0), q = at('question')[0]!, a = at('answer')[0] ?? -1, notes = at('note'), section = at('section')[0] ?? -1, seen = new Set<string>(), html = (s: string) => (t.html ? s : escape(s.trim()).replace(/\n/g, '<br>'));
  for (const r of t.rows) {
    const ask = (r[q] ?? '').trim(), says = (r[a] ?? '').trim(), note = notes.map((i) => (r[i] ?? '').trim()).filter(Boolean).map(html).join('<br>'), part = clip((r[section] ?? '').split('::').at(-1) ?? '', 120), cloze = /\{\{c\d+::/.test(ask);
    if (!ask || (!says && !cloze)) { if (r.some((c) => c.trim())) lose(left, 'row', ask || says || r.find((c) => c.trim())!); continue; }
    const made = cloze ? gaps(html(ask), [says && html(says), note].filter(Boolean).join('<br>'), part) : pair(html(ask), html(says), note, part); if (!made.questions.length) { lose(left, 'row', ask); continue; }
    if (seen.has(made.key + same(says))) continue; if (seen.has(made.key)) made.key += ' ' + same(says); seen.add(made.key + same(says)).add(made.key); items.push(made);
  }
  markGroup(items, title);
  return { groups: items.length ? [{ key: same(title), title, kind: 'subject', items }] : [], pages: [], left };
}

// ── Markdown ─────────────────────────────────────────────────────────────────

const LEAD = String.raw`^\s*(?:[-*+]\s+)?(?:\*\*|__)?`, Q = new RegExp(LEAD + String.raw`(?:q|question|front|prompt)\s*\d{0,4}\s*[:.)](?:\*\*|__)?\s*(.*)$`, 'i'), A = new RegExp(LEAD + String.raw`(?:a|answer|back)\s*\d{0,4}\s*[:.)](?:\*\*|__)?\s*(.*)$`, 'i');
/** Not a term with a definition: a property some note-taking apps keep on a line like that, or a piece of code. */
const PROPERTY = /^[\s-]*(status|tags?|types?|alias(es)?|date|created|updated|modified|author|source|title|template|id|url|collapsed|public|icon|cover|parent|up|related)$/i;
const MARKED = /==(?=\S)[^=\n]*?\S==|\{\{c\d+::/;
/** `term :: definition`, or `:::` for one that is asked both ways. */
const defined = (l: string): RegExpExecArray | null => {
  const d = /^(\s*(?:[-*+]|\d+[.)])\s+)?(.{1,400}?)\s*(:::?)(?!:)\s*(\S.*)$/.exec(l);
  return d && !/`[^`]*::/.test(l) && !MARKED.test(l) && !PROPERTY.test(d[2]!) && (/\s:::?(\s|$)/.test(l) || /[\s?]/.test(d[2]!.trim()) || /::\s/.test(l)) ? d : null;
};

/** One file of notes. What is not a question stays together as prose. */
export function markdown(source: string, file: string, has?: (name: string) => boolean): { title: string; items: Item[]; prose: string } {
  const { head, body } = front(source), lines = body.replace(/\r/g, '').split('\n'), items: Item[] = [], prose: string[] = [], trail: string[] = [], seen = new Set<string>(); let title = strings(head?.title)[0] ?? '', para: string[] = [], code = false;
  const add = (i: Item) => { if (!i.questions.length || seen.has(i.key)) return; seen.add(i.key); items.push(i); }, section = () => clip(trail.filter(Boolean).join(' · '), 120);
  const flush = () => {
    if (para.length) { const each: string[] = []; for (const l of para) if (!each.length || /^\s*([-*+]|\d+[.)])\s/.test(l)) each.push(l); else each[each.length - 1] += '\n' + l; for (const p of each) if (MARKED.test(p)) add(gaps(blocks(p.replace(/^\s*([-*+]|\d+[.)])\s+/, '')).replace(/(<br>)+$/, ''), '', section(), has)); prose.push(para.join('\n'), ''); } para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!; if (/^\s*(```|~~~)/.test(l)) code = !code; if (code) { para.push(l); continue; }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) { flush(); const deep = h[1]!.length, says = plain(inline(h[2]!)).text; if (deep === 1 && !title) title = says; else { trail.length = Math.min(trail.length, Math.max(0, deep - 2)); while (trail.length < deep - 2) trail.push(''); trail.push(says); } prose.push(l, ''); continue; }
    if (!l.trim()) { flush(); continue; }
    const q = Q.exec(l);
    if (q) {
      // The question runs until its answer, the answer until the next question, heading or rule, or a paragraph that asks something itself.
      let at = i + 1, ask = [q[1]!], says: string[] | null = null; const asks = (n: number) => { if (lines[n - 1]!.trim()) return false; if (defined(lines[n]!)) return true; for (; n < lines.length && lines[n]!.trim(); n++) if (MARKED.test(lines[n]!) || /^\s*\?\??\s*$/.test(lines[n]!)) return true; return false; };
      const stop = (n: number) => { const x = lines[n]!; return Q.test(x) || /^\s{0,3}#{1,6}\s/.test(x) || /^\s*([-*_]\s*){3,}$/.test(x) || (!!says && asks(n)); };
      for (; at < lines.length && !stop(at); at++) { const a = A.exec(lines[at]!); if (a && !says) says = [a[1]!]; else (says ?? ask).push(lines[at]!); }
      if (says && says.join('').trim() && ask.join('').trim()) { flush(); add(pair(blocks(ask.join('\n').trim()).replace(/(<br>)+$/, ''), blocks(says.join('\n').trim()), '', section(), false, has)); i = at - 1; continue; }
    }
    const d = defined(l); if (d) { flush(); add(pair(inline(d[2]!), inline(d[4]!), '', section(), d[3] === ':::', has)); continue; }
    if (/^\s*\?\??\s*$/.test(l) && para.length) { let at = i + 1; const says: string[] = []; for (; at < lines.length && lines[at]!.trim(); at++) says.push(lines[at]!); if (says.length) { add(pair(blocks(para.join('\n')).replace(/(<br>)+$/, ''), blocks(says.join('\n')), '', section(), /\?\?/.test(l), has)); para = []; i = at - 1; continue; } }
    para.push(l);
  }
  flush(); const name = clip(title, 120) || titled(file); markGroup(items, name); return { title: name, items, prose: prose.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

// ── A file that is one question ──────────────────────────────────────────────

/** From the front matter at the top of the file, whatever of it is there. */
export interface Draft { file: string; folder: string; id: string; concept: string; type: string; prompt: string; accepted: string[]; choices: { text: string; note: string }[]; right: Yaml | undefined; criteria: Part[]; sources: string[]; tags: string[]; group: string; stage: number; requires: string[]; replaces: string[]; title: string; explains: string; connects: string }
export function draft(source: string, file: string): Draft | null {
  const { head, body } = front(source); if (!head || !strings(head.prompt).length) return null;
  const parts = new Map<string, string>(); let title = '', now = ''; for (const l of body.replace(/\r/g, '').split('\n')) { const h = /^(#{1,3})\s+(.*?)\s*#*$/.exec(l); if (h && h[1] === '#') { title ||= plain(inline(h[2]!)).text; now = ''; } else if (h) now = h[2]!.toLowerCase(); else parts.set(now, (parts.get(now) ?? '') + l + '\n'); }
  const said = (r: RegExp) => [...parts].filter(([k]) => r.test(k)).map(([, v]) => v.trim()).join('\n\n'), rubric = head.rubric, list = rubric && typeof rubric === 'object' && !Array.isArray(rubric) ? rubric.criteria ?? null : rubric ?? null;
  const criteria = (Array.isArray(list) ? list : []).flatMap((c): Part[] => { const says = clip(strings(c)[0] ?? '', 240); if (!says) return []; const o = c && typeof c === 'object' && !Array.isArray(c) ? c : {}; return [{ says, core: o.required === false || o.core === false || o.optional === true ? false : o.required === true || o.core === true ? true : NaN as never }]; });
  const unsaid = criteria.filter((c) => typeof c.core !== 'boolean').length; let n = 0; for (const c of criteria) if (typeof c.core !== 'boolean') c.core = unsaid <= 2 || n++ < Math.ceil(unsaid / 2);
  const choices = (Array.isArray(head.choices) ? head.choices : head.choices && typeof head.choices === 'object' ? Object.values(head.choices) : []).map((c) => ({ text: plain(inline(strings(c)[0] ?? '')).text.replace(/^[A-Fa-f][).:]\s+/, ''), note: c && typeof c === 'object' && !Array.isArray(c) ? strings(c.note ?? c.explanation ?? c.why)[0] ?? '' : '' })).filter((c) => c.text);
  const one = (k: string) => strings(head[k])[0] ?? '';
  return { file, folder: file.split('/').slice(0, -1).join('/'), id: one('id') || titled(file), concept: one('concept'), type: one('item_type').toLowerCase(), prompt: one('prompt'), accepted: strings(head.accepted_answers), choices, right: rightOf(head), criteria, sources: strings(head.source_notes), tags: strings(head.tags), group: one('progression_group'), stage: Number(strings(head.stage_order)[0]) || 0, requires: strings(head.requires), replaces: strings(head.supersedes), title, explains: said(/^explan|^why|^answer|^notes?$/), connects: said(/^connect|^relat|^see also/) };
}
const rightOf = (head: Record<string, Yaml>): Yaml | undefined => { const list = Array.isArray(head.choices) ? head.choices : [], r = head.correct_choice; if (r === undefined || r === null || typeof r === 'object') return undefined; const ids = list.map((c) => (c && typeof c === 'object' && !Array.isArray(c) ? String(c.id ?? c.key ?? c.letter ?? '') : '')), at = ids.indexOf(String(r)); return at >= 0 ? `#${at}` : r; };

/** What a kind of question, a tag or a group is called when its words are to be known by heart, and what a question says when it asks for them. A question may well be about a poem, a passage or memorizing. */
const VERBATIM = /recit|verbatim|word[- ]for[- ]word|by heart|memori[sz]|passage|poem|exact (words|text|wording)/i, RECITE = /\brecite\b|\bverbatim\b|\bword[- ]for[- ]word\b|\bby heart\b|\bexact (words|text|wording)\b/i, ABOUT = /^\s*(who|whose|when|where|why)\b/i;
/** The first sentence that says something, or nothing. A stop after "Dr." or in "U.S.", "5 a.m." or "St. Paul" ends none. */
const opening = (s: string) => s.match(/^.{25,}?(?<!\b(?:\p{L}|Dr|St|Mr|Mrs|Ms|Mt|Jr|Sr|Prof|Gen|vs))[.!?]+(?=["”’)]*(?:\s+["“‘(¿¡]*[\p{Lu}\p{Lo}]|\s*$))/su)?.[0]?.trim() ?? '';
const long = (s: string) => s.split(/\s+/).length;
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wordForWord = (d: Draft) => (VERBATIM.test(d.type) || RECITE.test(d.prompt) || (!ABOUT.test(d.prompt) && VERBATIM.test([...d.tags, d.group].join(' ')))) && d.accepted.length > 0 && !d.choices.length;

/** A folder of question files: what they are about, how they hang together, and the repairs they need on the way in. */
export function questions(all: Draft[], title: string, units: Cut): Read {
  const left = none(), gone = new Set(all.flatMap((d) => d.replaces)), live = all.filter((d) => !gone.has(d.id) || all.some((x) => x.id === d.id && x.replaces.includes(d.id))); for (const d of all) if (!live.includes(d)) lose(left, 'replaced', d.prompt);
  // Numbers for the right choice may count from nought or from one. A folder counts one way.
  const numbers = live.filter((d) => typeof d.right === 'number'), fromOne = !numbers.some((d) => d.right === 0) && (numbers.some((d) => d.right === d.choices.length) || numbers.length > 5);
  const texts: Group[] = [], rest: Draft[] = [];
  for (const [name, set] of Map.groupBy(live, (d) => d.group)) {
    if (!name || set.length < 2 || !set.every(wordForWord)) { rest.push(...set); continue; }
    // Staged recitations are one text, learned a line at a time. The last stage usually holds all of it; if not, the stages follow each other.
    const steps = set.toSorted((a, b) => a.stage - b.stage), full = steps.reduce((a, b) => (long(b.accepted[0]!) > long(a) ? b.accepted[0]! : a), ''), nested = steps.every((d) => bare(full).includes(bare(d.accepted[0]!))), text = nested ? full : steps.map((d) => d.accepted[0]!).join('\n'), verse = text.trim().split('\n').filter((l) => l.trim()).length > 2, cut = units(text, verse);
    if (cut.length < 2) { rest.push(...set); continue; }
    texts.push({ key: `text ${same(name)}`, title: clip(steps.find((d) => d.concept)?.concept || titled(name), 120), kind: 'text', items: [], verse: { all: cut, verse } });
  }
  const items: Item[] = [], sectionOf = (d: Draft) => clip(d.folder.split('/').filter(Boolean).map(titled).join(' · ') || (d.tags[0] ? titled(d.tags[0]) : ''), 120);
  for (const [, set] of Map.groupBy(rest, (d) => (d.concept ? same(d.concept) : 'id ' + d.id))) {
    const steps = set.toSorted((a, b) => a.stage - b.stage), first = steps[0]!, asked = steps.flatMap((d, n) => { const q = askOf(d, n, steps.length, fromOne); if (!q) lose(left, 'row', d.prompt); return q ? [q] : []; }); if (!asked.length) continue;
    const text = [...new Set(steps.map((d) => d.explains).filter(Boolean))].join('\n\n'), said = plain(blocks(text)).text, name = clip(first.concept ? titled(first.concept) : first.title || first.prompt, 120), sentence = opening(said), claim = clip(sentence && sentence.length <= 300 ? sentence : asked[0]!.answer, 400);
    const base = pair(escape(name), escape(claim || asked[0]!.answer), '', sectionOf(first)), links = steps.flatMap((d) => [...d.connects.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1]!.split('/').at(-1)!.trim()));
    items.push({ ...base, title: name, claim, kind: base.kind === 'word' ? 'fact' : base.kind, text: [said || claim, plain(blocks(steps.map((d) => d.connects).filter(Boolean).join('\n\n'))).text].filter(Boolean).join('\n\n'), questions: asked, key: same(first.concept || first.id), lost: [], media: [],
      ref: steps.flatMap((d) => [d.id, titled(d.file), d.title]).filter(Boolean), needs: steps.flatMap((d) => d.requires), like: links, cites: [...new Set(steps.flatMap((d) => d.sources))].map((s) => ({ title: titled(s.replace(/^\[\[|\]\]$/g, '')), quote: '' })) });
  }
  markGroup(items, title);
  return { groups: [...(items.length ? [{ key: same(title), title, kind: 'subject' as const, items }] : []), ...texts], pages: [], left };
}

function askOf(d: Draft, n: number, of: number, fromOne: boolean): Asked | null {
  const prompt = plain(inline(d.prompt)).text.slice(0, 2000), says = plain(blocks(d.explains)).text, sentence = opening(says) || says, why = sentence.length <= 240 ? sentence : '', card = n, none = { media: null, after: null };
  if (d.choices.length >= 2) {
    const r = d.right, at = typeof r === 'number' ? r - (fromOne ? 1 : 0) : typeof r === 'string' ? (r[0] === '#' ? Number(r.slice(1)) : d.choices.findIndex((c) => same(c.text) === same(r)) >= 0 ? d.choices.findIndex((c) => same(c.text) === same(r)) : /^[A-F]$/i.test(r) ? r.toUpperCase().charCodeAt(0) - 65 : -1) : d.choices.findIndex((c) => d.accepted.some((a) => same(a) === same(c.text)));
    if (!d.choices[at]) return null; const pick = d.choices.length > 6 ? [d.choices[at]!, ...d.choices.filter((_, i) => i !== at).slice(0, 5)] : d.choices, right = d.choices[at]!, order = shuffled(pick.length, d.id).map((i) => pick[i]!);   // never in the order they were written
    return { card, rung: 1, prompt, body: { kind: 'choose', options: order, right: order.indexOf(right) }, answer: right.text, parts: [{ says: clip(right.text, 240), core: true }], why, ...none };
  }
  const rung = of > 1 ? Math.min(5, 2 + Math.round((n * 3) / Math.max(1, of - 1))) : 3, best = d.accepted[0] ?? '';
  if (best && wordForWord(d)) return { card, rung, prompt, body: { kind: 'recite', before: '', line: best, after: '', hide: 'all' }, answer: best, parts: [{ says: clip(best, 240), core: true }], why, ...none };
  const answer = best || d.criteria.map((c) => c.says).join('\n'); if (!answer) return null;
  // A sentence marked "exact" was never meant to be typed word for word. Only a short one is; the rest is judged by what it says.
  const short = d.accepted.filter((a) => long(a) <= 6), made = pair(escape(prompt), escape(answer)).questions[0], body: Body = { kind: 'recall', accept: short.filter((a) => a !== answer).slice(0, 8), long: long(answer) > 12 || d.criteria.length > 2 };
  return { card, rung, prompt, body, answer, parts: d.criteria.length ? d.criteria.slice(0, 6) : made?.parts ?? [{ says: clip(answer, 240), core: true }], why, ...none, ...(made?.cut && !d.criteria.length ? { cut: made.cut } : {}) };
}
