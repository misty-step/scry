/** A question as it is put in a terminal, and what is typed as an answer to it. The terminal never knows the answer beforehand. */
import type { Reply } from '../../shared/types.ts';
import { shuffled } from '../../shared/judge.ts';

export interface Put {
  id: string; prompt: string; kind: string; rung: number; media?: { kind: string; src: string; alt?: string };
  /** choose: in the order shown, each with its number in Scry */ choices: { text: string; stored: number }[];
  /** order: as dealt */ items: string[];
  /** recite: the line before */ before: string; /** spell */ word: string; /** estimate */ unit: string; low: number; high: number;
  /** place: `world`, a picture or a photo */ on: string;
  /** More than a few words are expected. */ long: boolean;
}
/** What `study` or `idea` gave, whether or not its answer was left out. `seed` deals the choices: the same all day, different tomorrow. */
export function put(q: { id: string; prompt: string; rung?: number; body: any; media?: Put['media'] }, seed: string): Put {
  const b = q.body ?? { kind: 'recall' }, options: string[] = (b.options ?? []).map((o: string | { text: string }) => (typeof o === 'string' ? o : o.text)), items: string[] = b.items ?? [];
  return {
    id: q.id, prompt: q.prompt, kind: b.kind, rung: q.rung ?? 3, ...(q.media ? { media: q.media } : {}), choices: shuffled(options.length, q.id + seed).map((stored) => ({ text: options[stored]!, stored })), items: shuffled(items.length, q.id + seed).map((i) => items[i]!),
    before: b.before ?? '', word: b.word ?? '', unit: b.unit ?? '', low: b.low ?? 0, high: b.high ?? 0, on: b.on ?? '', long: !!b.long,
  };
}
/** Whether it can be asked here. Drawing, listening and photographs need the app; pointing needs a screen that can be drawn on. */
export const askable = (p: Put, drawn: boolean) => p.kind !== 'draw' && !(p.media && p.media.kind !== 'picture') && !(p.media && !drawn) && (p.kind !== 'place' || p.on === 'world' || (p.on.startsWith('p_') && drawn));

export type Given = Pick<Reply, 'text' | 'how'> & { pick?: number[] };
/** What someone typed, as an answer; or what to tell them when it cannot be one. */
export function typed(p: Put, said: string): Given | { again: string } {
  const text = said.trim();
  switch (p.kind) {
    case 'choose': { const n = /^\(?(\d|[a-z])[).]?$/i.exec(text)?.[1], at = n === undefined ? -1 : /\d/.test(n) ? Number(n) - 1 : n.toLowerCase().charCodeAt(0) - 97, c = p.choices[at]; return c ? { text: c.text, how: 'chosen', pick: [c.stored] } : n !== undefined && /\d/.test(n) ? { again: `Choose 1 to ${p.choices.length}.` } : { text, how: 'typed' }; }
    case 'order': { const n = (/^\d+$/.test(text) ? [...text] : text.split(/[\s,>-]+/).filter(Boolean)).map(Number); return n.length === p.items.length && new Set(n).size === n.length && n.every((k) => p.items[k - 1] !== undefined) ? { text: n.map((k) => p.items[k - 1]).join('\n'), how: 'ordered' } : { again: `Give all ${p.items.length} numbers in order, like ${p.items.map((_, i) => p.items.length - i).join(' ')}.` }; }
    case 'place': { const at = spot(text); return at ? { text, how: 'pointed', pick: at } : { again: 'Give latitude and longitude, like 48.9 N, 2.3 E.' }; }
    case 'estimate': return { text, how: 'set' };
    default: return { text, how: 'typed' };
  }
}
/** "48.9 N, 2.3 E" or "48.9 2.3", as longitude and latitude. */
export function spot(text: string): [number, number] | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*°?\s*([ns])?[\s,;]+(-?\d+(?:\.\d+)?)\s*°?\s*([ew])?\s*$/i.exec(text); if (!m) return null;
  const lat = Number(m[1]) * (/s/i.test(m[2] ?? '') ? -1 : 1), lon = Number(m[3]) * (/w/i.test(m[4] ?? '') ? -1 : 1); return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}
