/** The shapes a question may take when a model writes it, and turning one into what Scry stores. Whatever code can work out or check, it does. */
import { z } from 'zod';
import { plain, shuffled } from '../../shared/judge.ts';
import type { Body, Part, Question } from '../../shared/types.ts';
import { lies, target } from './atlas.ts';
import { inMiddle } from './check.ts';

/** Said wherever a model writes something they will read. */
export const AMERICAN = 'English is spelled the American way unless they spell it the British way.';
/** Said last where someone is waiting. Without it a model may think for several seconds before its first word. */
export const BEGIN = 'Do not deliberate first: begin at once.';

const part = z.object({ says: z.string(), core: z.boolean() }), start = { rung: z.number().int(), prompt: z.string() };
export const Asked = z.union([
  z.object({ ask: z.literal('choose'), ...start, choices: z.array(z.object({ text: z.string(), note: z.string() })), why: z.string() }),
  z.object({ ask: z.literal('say'), ...start, hear: z.string(), answer: z.string(), parts: z.array(part), accept: z.array(z.string()), why: z.string() }),
  z.object({ ask: z.literal('order'), ...start, steps: z.array(z.string()), why: z.string() }),
  z.object({ ask: z.literal('number'), ...start, value: z.number(), unit: z.string(), within: z.number(), why: z.string() }),
  z.object({ ask: z.literal('map'), ...start, name: z.string(), country: z.string(), longitude: z.number(), latitude: z.number(), is: z.enum(['spot', 'country', 'wide']), along: z.array(z.array(z.number())), within: z.number(), why: z.string() }),
  z.object({ ask: z.literal('draw'), ...start, answer: z.string(), shows: z.string(), parts: z.array(part), why: z.string() }),
]);

const words = z.string().catch('');
/** The same, read forgivingly: a missing field is a gap to work round, not a reason to lose the question. */
const Loose = z.object({
  ask: z.enum(['choose', 'say', 'order', 'number', 'map', 'draw']).optional().catch(undefined), rung: z.number().catch(3), prompt: z.string().min(1), answer: words, hear: words, why: words, shows: words, name: words, country: words, unit: words,
  parts: z.array(z.object({ says: z.string().min(1), core: z.boolean().catch(true) })).catch([]), accept: z.array(z.string()).catch([]), choices: z.array(z.object({ text: z.string().min(1), note: words })).catch([]), steps: z.array(z.string()).catch([]),
  value: z.number().optional().catch(undefined), within: z.number().catch(0), longitude: z.number().optional().catch(undefined), latitude: z.number().optional().catch(undefined),
  is: z.enum(['spot', 'country', 'wide']).optional().catch(undefined), along: z.array(z.array(z.number())).catch([]),
});

export interface Draft { rung: number; prompt: string; answer: string; parts: Part[]; why: string; body: Body; media?: Question['media'] }

/** Round to a number someone would choose for the end of a scale. */
const round = (n: number, up: boolean) => { if (!n) return 0; const size = 10 ** Math.floor(Math.log10(Math.abs(n))), steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10], x = Math.abs(n) / size; return Math.sign(n) * size * (up === n > 0 ? steps.find((s) => s >= x - 1e-9)! : steps.findLast((s) => s <= x + 1e-9)!); };
/** Somewhere to set a value, wide enough that a guess is a guess, with the answer in no telling place on it. */
export function scale(value: number, unit: string, within: number, seed: string, year = new Date().getFullYear()): Extract<Body, { kind: 'estimate' }> {
  const all = shuffled(12, seed).map((k) => around(value, unit, within, 0.28 + (k / 11) * 0.44, year)); return all.find((b) => !inMiddle(b)) ?? all[0]!;
}
/** `at`: how far along the answer sits. */
function around(value: number, unit: string, within: number, at: number, year: number): Extract<Body, { kind: 'estimate' }> {
  const by = Math.abs(within);
  if (/^years?$|^(?:AD|BC|CE|BCE)$/i.test(unit) && Number.isInteger(value) && value > -4000 && value < 2200 && (unit !== 'years' || value > 1000)) {
    const span = Math.max(80, by * 14, value < 1800 ? 300 : 0, value < 0 ? 1200 : 0), ten = span > 250 ? 50 : 10; let low = Math.round((value - span * at) / ten) * ten, high = low + span;
    if (value <= year && high > year) { low -= high - year; high = year; low = Math.floor(low / ten) * ten; }
    return { kind: 'estimate', value, unit: 'year', low, high, within: Math.min(Math.max(1, by || 5), span / 8), scale: 'year' };
  }
  const u = unit.trim(); if (/^(?:%|percent|per cent)/i.test(u)) return { kind: 'estimate', value, unit: '%', low: 0, high: 100, within: Math.min(12, Math.max(2, by || 5)), scale: 'linear' };
  // When only the size of it matters, equal steps on the scale are equal multiples.
  if (value > 0 && by / value >= 0.2 && value >= 1000) return { kind: 'estimate', value, unit: u, low: round(value / 10 ** (0.8 + at * 2), false), high: round(value * 10 ** (0.8 + (1 - at) * 2), true), within: Math.min(by, value * 0.5), scale: 'log' };
  const whole = Number.isInteger(value), close = Math.min(by || (whole && Math.abs(value) <= 20 ? 0.5 : Math.abs(value) * 0.1), (Math.abs(value) || 1) * 0.3), least = whole ? Math.max(0.5, close) : close;
  if (value >= 0) { const high = round(Math.max(value / at, value + least * 5, whole ? 6 : 0), true); return { kind: 'estimate', value, unit: u, low: 0, high, within: Math.min(least, high / 8), scale: 'linear' }; }
  const span = Math.abs(value) * 3; return { kind: 'estimate', value, unit: u, low: round(value - span * at, false), high: round(value + span * (1 - at), true), within: Math.min(least, span / 8), scale: 'linear' };
}

/** The screen says whether a choice was right. A note that says it again is cut down to what it adds. */
const VERDICT = /^(?:right|wrong|correct|incorrect|yes|no|true|false|not quite|exactly|sí|correcto|incorrecto|vrai|faux|oui|non|richtig|falsch|ja|nein|certo|errado|giusto|sbagliato)(?:\s*[.,:;!—–-]+\s*|$)/iu;
const unjudged = (note: string) => { const s = note.trim().replace(VERDICT, ''); return s.charAt(0).toUpperCase() + s.slice(1); };
const cut = (s: string) => (s.length > 240 ? s.slice(0, 238).replace(/\s+\S*$/, '') + '…' : s);
/** What a model wrote, as a question. Null when there is nothing to ask. */
export function draft(raw: unknown): Draft | null {
  const read = Loose.safeParse(raw); if (!read.success) return null;
  const q = read.data, prompt = q.prompt.trim(), rung = Math.min(5, Math.max(1, Math.round(q.rung))), why = q.why.trim(), kind = q.ask ?? (q.choices.length > 1 ? 'choose' : 'say'); if (!prompt) return null;
  const parts = (answer: string): Part[] => { const p = q.parts.map((x) => ({ says: cut(x.says.trim()), core: x.core })).slice(0, 6); return p.length ? p : [{ says: cut(answer), core: true }]; };
  switch (kind) {
    case 'choose': {
      const options = q.choices.map((c) => ({ text: c.text.trim().replace(/(?<!\b\w)\.$/, ''), note: unjudged(c.note) })).slice(0, 5); if (options.length < 2) return null;
      return { rung, prompt, answer: options[0]!.text, parts: [{ says: cut(options[0]!.text), core: true }], why, body: { kind: 'choose', options, right: 0 } };
    }
    case 'order': { const items = q.steps.map((s) => s.trim()).filter(Boolean).slice(0, 7); if (items.length < 3) return null; return { rung, prompt, answer: items.join(', '), parts: [{ says: cut(items.join(', ')), core: true }], why, body: { kind: 'order', items } }; }
    case 'number': {
      if (q.value === undefined || !Number.isFinite(q.value)) return null;
      const body = scale(q.value, q.unit, q.within, prompt), said = `${body.scale === 'year' ? q.value : q.value.toLocaleString('en-US', { maximumFractionDigits: 6 })}${body.unit && body.unit !== 'year' ? (/^[%°]/.test(body.unit) ? '' : ' ') + body.unit : ''}`;
      return { rung, prompt, answer: said, parts: [{ says: said, core: true }], why, body };
    }
    case 'map': {
      const { longitude: x, latitude: y, country } = q, name = q.name.trim() || q.answer.trim(); if (x === undefined || y === undefined || !name || Math.abs(x) > 180 || Math.abs(y) > 90) return null;
      if (country && lies([x, y], country) === false) return null;                         // it was put in the wrong country
      return { rung, prompt, answer: name, parts: [{ says: cut(name), core: true }], why, body: target(name, { longitude: x, latitude: y, country, is: q.is, along: q.along, within: q.within }, 350) };
    }
    case 'draw': { const expect = q.shows.trim(), answer = q.answer.trim() || expect; if (!expect) return null; return { rung: Math.max(3, rung), prompt, answer, parts: parts(answer), why, body: { kind: 'draw', expect } }; }
    case 'say': {
      const answer = q.answer.trim(), hear = q.hear.trim(); if (!answer) return null;
      return { rung, prompt, answer, parts: parts(answer), why, body: { kind: 'recall', accept: [...new Set(q.accept.map((a) => a.trim()).filter((a) => a && plain(a) !== plain(answer)))].slice(0, 8), long: rung >= 4 }, ...(hear ? { media: { kind: 'audio' as const, src: 'say:' + hear.slice(0, 200), alt: '' } } : {}) };
    }
  }
}
