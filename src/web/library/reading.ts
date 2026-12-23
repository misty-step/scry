/** A topic as something to read: its words in paragraphs, its parts, and whatever was quoted as numbered notes. */
import type { IdeaCard, Source } from '../../shared/types';
import type { Out } from '../lib/api';

export interface Note { n: number; /** What was quoted, or said about a line. */ says: string; where: string; source: Source | null }
export interface Passage { i: IdeaCard; /** The part that begins here. */ part: string; /** Nothing when its picture is its name, as with a letter. */ name: string; words: string[]; notes: Note[]; lessons: Out<'topic'>['lessons'] }
/** Something that can be read aloud from: a title or a paragraph. */
export interface Spot { words: string; /** Quiet after it, in milliseconds. */ rest: number }

const paragraphs = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

/** Ideas that say nothing are left out, and so is whatever was put away. */
export function passagesOf(t: Out<'topic'>): Passage[] {
  const text = new Map(t.text.map((x) => [x.idea, x.text])), sources = new Map(t.sources.map((x) => [x.id, x])), cites = Map.groupBy(t.cites, (c) => c.idea), lessons = Map.groupBy(t.lessons, (l) => l.idea); let n = 0, part = '';
  return t.ideas.filter((i) => !i.archived && (i.claim || text.get(i.id))).map((i) => {
    const full = text.get(i.id)?.trim() ?? '', line = i.kind === 'line', notes: Note[] = [];
    // A line of a text is itself. What was written about it is a note.
    const about = line ? (full.startsWith(i.claim) ? full.slice(i.claim.length).trim() : full) : ''; if (about && about !== i.claim) notes.push({ n: ++n, says: about, where: '', source: null });
    for (const c of cites.get(i.id) ?? []) { const source = sources.get(c.source); if (source) notes.push({ n: ++n, says: c.quote, where: c.where, source }); }
    const begins = i.section !== part ? i.section : ''; part = i.section;
    return { i, part: begins, name: i.title === i.glyph && !i.picture ? '' : i.title, words: line ? [i.claim] : paragraphs(full || i.claim), notes, lessons: (lessons.get(i.id) ?? []).filter((l) => l.purpose === 'teach') };
  });
}

/** One line beside a small picture says all of it. */
export const isShort = (p: Passage) => !p.lessons.length && p.words.join(' ').length < 140;
/** Thirty letters or forty birds with a line each are looked up more than read through, so they stand close together. */
export const isList = (passages: Passage[]) => passages.length > 3 && passages.filter(isShort).length > passages.length * 0.6;

/** Everything in the order it is read aloud. `first` says where each passage begins in it. */
export function spotsOf(t: { title: string; about: string; kind: string }, passages: Passage[]): { spots: Spot[]; first: number[] } {
  const spots: Spot[] = [{ words: t.title, rest: 500 }], verse = t.kind === 'text', first: number[] = []; if (t.about && !verse) spots.push({ words: t.about, rest: 900 });
  passages.forEach((p, k) => {
    if (p.part && k) spots.at(-1)!.rest = 1100;
    first.push(spots.length); if (!verse) { if (p.part) spots.push({ words: p.part, rest: 600 }); if (p.name) spots.push({ words: p.name, rest: 450 }); }
    p.words.forEach((words, n) => spots.push({ words, rest: verse ? 160 : n < p.words.length - 1 ? 420 : 800 }));
  });
  return { spots, first };
}

/** Where someone stopped reading in each topic: the idea they had got to. Only on this device, and only the last forty. */
const PLACES = 'scry.read';
const places = (): Record<string, string> => { try { return (JSON.parse(localStorage.getItem(PLACES) ?? '{}') as Record<string, string> | null) ?? {}; } catch { return {}; } };
export const stoppedAt = (topic: string): string | null => places()[topic] ?? null;
export function stopAt(topic: string, idea: string | null) { const { [topic]: was, ...rest } = places(); if (was === (idea ?? undefined)) return; try { localStorage.setItem(PLACES, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(-39), ...(idea ? [[topic, idea]] : [])]))); } catch { /* the page opens at its beginning next time */ } }

/** How far a picture reaches to the left on each of `rows` heights, 0 to 1, so that words can run along its edge. A few stray grains do not count. */
export function edge(at: Float32Array, rows = 22, stray = 0.02): number[] {
  const by: number[][] = Array.from({ length: rows }, () => []); for (let i = 0; i < at.length; i += 2) by[Math.min(rows - 1, Math.floor(at[i + 1]! * rows))]!.push(at[i]!);
  const own = by.map((xs) => (xs.length < at.length / 2 / rows / 12 ? 1 : xs.sort((a, b) => a - b)[Math.floor(xs.length * stray)]!));
  // A line of words is taller than one row, so each row gives as much room as its neighbours do.
  return own.map((_, r) => Math.min(own[r - 1] ?? 1, own[r]!, own[r + 1] ?? 1));
}
