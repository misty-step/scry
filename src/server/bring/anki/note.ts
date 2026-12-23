/** One Anki note becomes one idea, and its cards become ways of asking about it. Pure: no database, no clock. */
import type { Body, IdeaKind, Part } from '../../../shared/types.ts';
import { glyphFor } from '../../db/rows.ts';
import type { Why } from '../tally.ts';
import { BLANK, clip, plain, SHUT, type Plain } from '../plain.ts';
import { answers, clozed, filled } from './cloze.ts';
import { side, type Side } from './template.ts';

/** `id` 0 is a shape of our own, whose field names mean nothing to the person. */
export interface NoteType { id: number; name: string; cloze: boolean; fields: string[]; templates: { name: string; front: string; back: string }[] }
/** Why something did not come along as it was. The words for each are in tally.ts. */
export type Loss = Extract<Why, 'silent' | 'blank' | 'drawn' | 'unseen' | 'picture_answer' | 'extra_media' | 'back_media' | 'script' | 'web' | 'formula' | 'filter' | 'template' | 'missing'>;
export interface Asked { card: number; rung: number; prompt: string; body: Body; answer: string; parts: Part[]; why: string; media: Look | null; /** On the answer side, so it may only be shown after answering. */ after: Look | null; /** The whole answer, when it has several lines or is long: what of it a right answer needs is only a guess here. `needed.ts` looks again. */ cut?: string }
export interface Look { kind: 'image' | 'audio'; src: string; alt: string }
export interface MadeNote {
  title: string; claim: string; text: string; kind: IdeaKind; glyph: string; questions: Asked[];
  /** Every file it mentions, by name. */ media: string[];
  lost: { why: Loss; what: string }[];
  /** An occlusion note: the picture and what covers it, still to be read. */ covered: { picture: string; shapes: string; header: string } | null;
}

/** Fields people keep beside an answer rather than as one. */
const BESIDE = /extra|note|source|reference|\bref\b|mnemonic|example|sentence|context|audio|sound|image|picture|photo|\bimg\b|hint|link|url|tag|comment|remark|page|chapter|difficult|frequen|\bid\b|index|sort|usage|etymolog|added/i;
/** These stand beside an answer that comes before them. Where one comes first, it may be what was asked: the author of a quotation, the date of a battle. */
const OFTEN = /explan|more|info|credit|author|detail|date/i, aside = (field: string) => BESIDE.test(field) || OFTEN.test(field);
const LISTED = /\b(two|both|three|four|five|six|seven|list|name the|which|what are|parts|steps|types|kinds|causes|signs|symptoms|components|\d+)\b/i;
const tidy = (html: string) => html.replace(/[\ue000-\ue0ff]/g, '');
/** Japanese written as 食[た]べる. */
const ruby = (s: string) => s.replace(/ ?([\u3400-\u9fff々〆ヶ]+)\[([\u3040-\u30ff]+)\]/g, '$1($2)').trim();
const blanks = (s: string) => s.replace(new RegExp(`${BLANK}([^${SHUT}]*)${SHUT}`, 'g'), (_, hint: string) => (hint.trim() ? `____ (${hint.trim()})` : '____')).replace(/[\ue001\ue002]/g, '');

/** `has` says whether a picture or sound is really in the package. `told` names the fields that answer a card, the main one first, where that is known. */
export function convert(type: NoteType, values: string[], cards: number[], has: (name: string) => boolean = () => true, told: (card: number) => string[] | undefined = () => undefined): MadeNote {
  const note = new Map(type.fields.map((f, i) => [f, tidy(values[i] ?? '')])), whole = new Map([...note].map(([f, v]) => { const p = plain(filled(v)); return [f, { ...p, text: ruby(p.text) }]; })), lost: MadeNote['lost'] = [], media = new Set<string>();
  for (const v of whole.values()) { for (const m of [...v.pictures, ...v.sounds]) media.add(m); }
  const first = whole.get(type.fields[0] ?? '') ?? plain(''), shapes = type.cloze ? [...note.values()].find((v) => /\{\{c[\d,]+::image-occlusion:/i.test(v)) : undefined;
  if (shapes) {
    const picture = [...whole.values()].flatMap((v) => v.pictures)[0] ?? '', words = [...whole].filter(([f]) => note.get(f) !== shapes).map(([, v]) => v.text).filter(Boolean), title = clip(words[0] ?? '', 80) || clip(picture.replace(/\.\w+$/, '').replace(/[-_]+/g, ' '), 80) || 'Picture';
    return { title, claim: '', text: words.join('\n\n'), kind: 'place', glyph: glyphFor('place', title), questions: [], media: [...media], lost: picture ? [] : [{ why: 'silent', what: title }], covered: picture ? { picture, shapes, header: words[0] ?? '' } : null };
  }
  const questions: Asked[] = [], seen = new Set<string>();
  for (const n of cards) {
    const t = type.templates[type.cloze ? 0 : n]; if (!t) { lost.push({ why: 'template', what: type.name }); continue; }
    const q = ask(type.cloze ? n + 1 : 0, t, note, n, has, told(n)); if ('why' in q) { lost.push({ why: q.why, what: q.what || clip(first.text, 60) || type.name }); continue; }
    lost.push(...q.lost.map((why) => ({ why, what: why === 'filter' ? q.odd.join(', ') : why === 'script' ? type.name : clip(q.made.prompt, 60) }))); questions.push(q.made); seen.add(q.made.answer);
  }
  const said = clip(first.text, 80), answer = questions[0]?.answer ?? '', title = said || clip(answer, 80) || clip([...media][0]?.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ') ?? '', 80) || type.name;
  const other = answer !== title ? questions[0] : questions[1], claim = clip(type.cloze ? first.text : other ? sentence(other) : '', 400), few = (s: string) => s.split(/\s+/).length <= 2 && s.length <= 30;
  const kind: IdeaKind = /^[\s\d.,:%°+−-]+$/.test(claim) && claim ? 'number' : !type.cloze && few(title) && claim && few(claim) ? 'word' : 'fact';
  // The title says the first field already.
  const all = [...whole].filter(([, v]) => v.text), shown = all.length > 2 && !type.cloze && all[0]![1].text === title ? all.slice(1) : all, text = (all.length > 2 && !type.cloze && type.id ? shown.map(([f, v]) => `${called(f)}: ${v.text}`) : shown.map(([, v]) => v.text)).join('\n\n').slice(0, 20_000);
  return { title, claim, text, kind, glyph: letter(kind, title, claim, type.cloze ? plain(note.get(type.fields[0] ?? '')!.replace(/\{\{c[\d,]+::[\s\S]*?\}\}/g, ' ')).text : title), questions, media: [...media], lost, covered: null };
}

/** A field's name without the signs and remarks its maker put there for themselves. */
const called = (f: string) => f.replace(/\([^)]*\)/g, '').replace(/^[^\p{L}\p{N}]+|[\s:]+$/gu, '') || f;

/** What so many questions and words open with that a library of their first letters would look all the same: W, W, W, E, L, D. */
const OPENERS = new Set(`what which who whom whose when where why how is are was were be been does do did can could will would should has have had in on at of to for from with by the a an this that these those it its you we they name give define describe explain list state
  identify translate complete many much long far old often big large called known as and or not kind type sort two three four five main following mean means word term there your one if true false el la los las un una unos unas le les des du l d il lo gli uno der die das den dem ein eine
  einen het een o os um uma que qué cuál cuáles quién cómo dónde cuándo cuántos wer wie wo wann warum welche welcher welches qui quoi quel quelle comment où quand pourquoi`.split(/\s+/));
/** The letter drawn for a note is that of a name inside `said`, or else of its first word that is not one of those: K for the capital of Kyrgyzstan. In a sentence with gaps, `said` leaves out what the gaps hide. */
const letter = (kind: IdeaKind, title: string, claim: string, said: string): string => { const words = said.match(/[\p{L}\p{N}]+/gu) ?? [], tells = (w: string) => !OPENERS.has(w.toLowerCase()); return glyphFor(kind, words.slice(1).find((w) => /^\p{Lu}./u.test(w) && tells(w)) ?? words.find(tells) ?? title, claim); };

/** An answer as one line: a list reads as one. */
const sentence = ({ answer, parts }: Asked) => { const lines = answer.split('\n').map((l) => l.trim()).filter(Boolean), lead = lines.filter((l) => !l.startsWith('• ')), items = lines.filter((l) => l.startsWith('• ')).map((l) => l.slice(2)); return items.length ? (lead.length ? lead.join(' ').replace(/[.:]$/, '') + ': ' : '') + items.join(', ') : lines.join(parts.length > 1 ? ', ' : ' '); };

type Tried = { made: Asked; lost: Loss[]; odd: string[] } | { why: Loss; what: string };
function ask(hole: number, t: NoteType['templates'][number], note: Map<string, string>, card: number, has: (name: string) => boolean, told?: string[]): Tried {
  const front = side(t.front, note, hole, false), back = side(t.back, note, hole, true), html = (s: Side) => s.pieces.map((p) => p.html).join(''), shown = plain(html(front)), lost = new Set<Loss>();
  for (const l of shown.lost) lost.add(l); if (/<script/i.test(t.back)) lost.add('script');
  const odd = [...new Set([...front.odd, ...back.odd])]; if (odd.length) lost.add('filter');
  const speech = front.spoken.map((h) => plain(h).text).filter(Boolean)[0], sound = shown.sounds.find(has), picture = shown.pictures.find(has);
  let prompt = blanks(shown.text).trim();
  if (hole && !html(front).includes(BLANK)) return { why: 'blank', what: '' };
  if (!picture && !sound && !speech && (!prompt || (hole && !/[\p{L}\p{N}]/u.test(prompt.replace(/____/g, ''))))) { const gone = shown.pictures[0] ?? shown.sounds[0]; return gone ? { why: 'unseen', what: gone } : { why: /<script/i.test(t.front) ? 'drawn' : 'blank', what: '' }; }
  if (!prompt) prompt = picture ? 'What is this?' : 'What do you hear?';
  if (shown.pictures.filter(has).length + shown.sounds.filter(has).length > 1) lost.add('extra_media');

  const { mains, asides, media, led } = hole ? holes(back, note, hole, front) : turned(back, front, shown, told), behind = media.pictures.find(has), heard = media.sounds.find(has);
  if (behind || heard) lost.add('back_media');
  if (!mains.some((m) => m.text)) return { why: media.pictures.length || media.sounds.length || mains.some((m) => m.pictures.length || m.sounds.length) ? 'picture_answer' : 'silent', what: clip(prompt, 60) };
  const worded = mains.filter((m) => m.text), { answer, parts, rest } = split(worded, prompt, !!hole, led), whole = worded[0]!.text, cut = !hole && worded.length === 1 && (whole.length > SHORT || whole.includes('\n')), beside = [...rest, ...asides].filter(Boolean).join(' ');
  const typed = front.typed.map((h) => plain(h).text).filter(Boolean), bare = answer.replace(/\s*[([][^)\]]*[)\]]/g, '').trim(), one = !answer.includes('\n'), accept = [...new Set([...typed, ...(one && bare && bare !== answer && bare.length > 1 ? [bare] : []), ...(/ \/ /.test(answer) && answer.length < 120 ? answer.split(' / ').map((x) => x.trim()) : [])])].filter((x) => x && x !== answer && x.length <= 200).slice(0, 6);
  return {
    odd, lost: [...lost],
    made: { card, rung: hole ? 2 : 3, prompt: prompt.slice(0, 2000), answer: answer.slice(0, 4000), parts, why: beside.length <= 240 ? beside : '', ...(cut ? { cut: whole } : {}), body: { kind: 'recall', accept, long: answer.length > 80 || parts.length > 2 },
      media: picture ? { kind: 'image', src: picture, alt: clip(prompt, 120) } : sound ? { kind: 'audio', src: sound, alt: '' } : speech ? { kind: 'audio', src: 'say:' + clip(speech, 300), alt: '' } : null,
      after: behind ? { kind: 'image', src: behind, alt: clip(answer, 120) } : heard ? { kind: 'audio', src: heard, alt: '' } : null },
  };
}

type Behind = { mains: Plain[]; /** The first is known to be what was asked for. */ led?: boolean; asides: string[]; media: { pictures: string[]; sounds: string[] } };
const files = (all: Plain[]) => ({ pictures: all.flatMap((p) => p.pictures), sounds: all.flatMap((p) => p.sounds) });
/** The answer side of an ordinary card: what it adds to the front. The first field added is the answer; the others may belong to it or stand beside it. */
function turned(back: Side, front: Side, shown: Plain, told?: string[]): Behind {
  let from = back.pieces.findIndex((p) => !p.field && /<hr[^>]*\bid\s*=\s*["']?answer/i.test(p.html)), pieces = back.pieces;
  if (from >= 0) pieces = [{ field: '', html: pieces[from]!.html.replace(/^[\s\S]*<hr[^>]*\bid\s*=\s*["']?answer[^>]*>/i, '') }, ...pieces.slice(from + 1)]; else if ((from = back.front) >= 0) pieces = pieces.slice(from);
  const again = new Set([...shown.pictures, ...shown.sounds]);
  const all = plain(pieces.map((p) => p.html).join('')), media = { pictures: all.pictures.filter((x) => !again.has(x)), sounds: all.sounds.filter((x) => !again.has(x)) }, worded = added({ pieces }, front);
  if (!worded.length) return { mains: [{ ...all, text: all.text.startsWith(shown.text) ? all.text.slice(shown.text.length).trim() : all.text }], asides: [], media };   // written out in the template, or the front said again with more
  const known = (told ?? []).flatMap((f) => worded.find(({ field }) => field === f) ?? []), led = !!known.length && known[0]!.field === told![0]; let mains = worded.filter(({ field, it }, i) => i === 0 || (i < 4 && !aside(field) && it.text.length <= 120)).map(({ it }) => it);
  if (led) mains = known.map(({ it }) => it);
  else if (BESIDE.test(worded[0]!.field)) { const real = worded.find(({ field }) => !aside(field)) ?? worded.find(({ field }) => !BESIDE.test(field)); if (real) mains = [real.it]; }
  return { mains, led, asides: worded.filter(({ it }) => !mains.includes(it)).map(({ it }) => it.text), media };
}

/** The fields that turning the card adds, with words in them. */
const added = (back: Pick<Side, 'pieces'>, front: Side) => { const before = new Set(front.pieces.map((p) => p.field)); return back.pieces.filter((p) => p.field && !before.has(p.field)).map((p) => ({ field: p.field, it: plain(p.html) })).filter(({ it }) => it.text); };
/** One card as whoever decides which field is its answer sees it: what it shows, and each field its other side adds. */
export function sides(type: NoteType, values: string[], card: number): { shows: string; adds: { field: string; text: string }[] } | null {
  const t = type.templates[card]; if (type.cloze || !t) return null;
  const note = new Map(type.fields.map((f, i) => [f, tidy(values[i] ?? '')])), front = side(t.front, note, 0, false), seen = new Set<string>();
  return { shows: clip(plain(front.pieces.map((p) => p.html).join('')).text, 300), adds: added(side(t.back, note, 0, true), front).filter(({ field }) => !seen.has(field) && seen.add(field)).map(({ field, it }) => ({ field, text: clip(it.text, 200) })) };
}

function holes(back: Side, note: Map<string, string>, hole: number, front: Side): Behind {
  const field = front.pieces.find((p) => p.html.includes(BLANK))!.field, mains = answers(note.get(field) ?? '', hole).map(plain), others = back.pieces.filter((p) => p.field && p.field !== field && !front.pieces.some((f) => f.field === p.field)).map((p) => plain(p.html));
  return { mains, asides: others.map((o) => o.text).filter(Boolean), media: files([...mains, ...others]) };
}

/** What a right answer has to contain. Fair rather than strict: people graded these themselves, and only on the point of the card. */
function split(mains: Plain[], prompt: string, hole: boolean, led = false): { answer: string; parts: Part[]; rest: string[] } {
  const one = (says: string, core: boolean): Part => ({ says: clip(says, 240), core }), group = (list: string[]) => { const each = Math.ceil(list.length / 6); return Array.from({ length: Math.ceil(list.length / each) }, (_, i) => list.slice(i * each, (i + 1) * each).join('; ')); };
  if (mains.length > 1) { const texts = [...new Set(mains.map((m) => m.text))]; return { answer: texts.join(hole ? ', ' : '\n'), parts: group(texts).map((t, i) => one(t, hole || texts.length === 1 || (led && !i))), rest: [] }; }
  const { text, items } = mains[0]!, lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (items.length > 1) { const lead = lines.filter((l) => !l.startsWith('• ')); return { answer: text, parts: [...(lead[0] && !/:$/.test(lead[0]) ? [one(lead[0], true)] : []), ...group(items).map((i) => one(i, false))].slice(0, 6), rest: [] }; }
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean), head = paragraphs[0]!, inside = head.split('\n').map((l) => l.trim()).filter(Boolean);
  if (inside.length > 1 && inside.every((l) => l.length <= 80) && (inside.length > 2 || LISTED.test(prompt))) return { answer: head, parts: group(inside.map((l) => l.replace(/^([-–*•]|\d+[.)])\s+/, ''))).map((l) => one(l, false)), rest: paragraphs.slice(1) };
  if (inside.length === 2 && inside[0]!.length <= 100 && !/[:,]$/.test(inside[0]!) && !/^\p{Ll}/u.test(inside[1]!)) return { answer: inside[0]!, parts: [one(inside[0]!, true)], rest: [inside[1]!, ...paragraphs.slice(1)] };
  if (paragraphs.length > 1 && head.length <= 240) return { answer: head, parts: [one(head, true)], rest: paragraphs.slice(1) };
  return { answer: text, parts: [one(gist(text), true)], rest: [] };
}
/** An answer in one line of up to this many letters is one thing to say. */
const SHORT = 160;
/** The first sentence or two of a long answer: what someone who knows it would say. */
function gist(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim(); if (line.length <= SHORT) return line;
  let out = ''; for (const s of line.match(/[^.!?。]+[.!?。]+(\s|$)|[^.!?。]+$/g) ?? [line]) { out += s; if (out.trim().length >= 40) break; } return out.trim();
}
export { clozed };
