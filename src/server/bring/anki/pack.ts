/**
 * An Anki package made from a library, so that nobody is ever held here. A topic is a deck, its sections are subdecks, and an idea is one note whose cards
 * are its ways of asking. Written from the format's description; Anki's own code was never read.
 */
import { DAY, dayOf, startOf } from '../../../shared/memory.ts';
import type { Body, Part, Question } from '../../../shared/types.ts';
import { interval } from '../../learn/schedule.ts';
import type { MemoryRow } from '../../db/rows.ts';
import { hex } from '../bytes.ts';
import { Writing, type Table } from '../sqlite.out.ts';

export interface PackIdea { id: string; topic: string; deck: string; section: string; keep: number; title: string; claim: string; tags: string; archived: boolean; picture: string | null; memory: MemoryRow | null; questions: (Pick<Question, 'id' | 'rung' | 'prompt' | 'body' | 'answer' | 'why' | 'media'> & { asked: number; parts?: Part[] })[]; answers: { at: number; outcome: string; took: number; help: number }[] }
/** What a note may hold. More ways of asking than this about one idea are rare; the rest are in the data beside this package. */
export const PAIRS = 12;
const NOTES = 'CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null)';
const CARDS = 'CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null)';
const LOG = 'CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null)';
const COL = 'CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null)';
const CSS = `.card { font: 22px/1.45 Georgia, serif; max-width: 34em; margin: 0 auto; padding: 1em; color: #1a1a1a; background: #fff; }
.nightMode.card { color: #ececec; background: #171717; }
.before, .more { opacity: .65; font-size: .85em; }
.answer { font-weight: 600; }
img { max-width: 100%; max-height: 60vh; border-radius: 6px; background: #fff; }
.on { position: relative; display: inline-block; } .on img { display: block; }
.at { position: absolute; width: 22px; height: 22px; margin: -14px 0 0 -14px; border: 3px solid #e34234; border-radius: 50%; }
hr { border: 0; border-top: 1px solid currentColor; opacity: .25; margin: 1.2em 0; }`;

/** Words as a page shows them. Nothing of theirs is ever markup, or one of Anki's own marks for running something. */
export const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\[(?=\/?(?:latex|\$|sound:|anki:))/gi, '&#91;').replace(/\x1f/g, ' ').replace(/\r?\n/g, '<br>');
const FILE = /^media\/file\/(f_[0-9a-z]+)$/, few = (n: number) => Math.round(n * 1000) / 10;

export class Pack {
  /** What the cards show: names in the package, and where each lies in storage. */
  readonly media = new Map<string, { file: string; picture: boolean }>();
  private db = new Writing(); private notes: Table; private cards: Table; private n = 0; private decks = new Map<string, number>(); private begun: number;
  private log = new Log(); private born: number;
  /** `types` says what each file is, `first` is the earliest day in the library, `most` how many ways of asking the longest note has. */
  constructor(private readonly tz: string, private readonly now: number, first: number, private readonly most: number, private readonly types: Map<string, string>) {
    this.notes = this.db.table(NOTES); this.cards = this.db.table(CARDS); this.born = dayOf(first, tz); this.begun = now - (now % 1000);
  }

  async add(i: PackIdea): Promise<void> {
    const asked = i.questions.flatMap((q) => { const sides = this.sides(q); return sides ? [{ q, sides }] : []; }).sort((a, b) => better(a.q) - better(b.q)).slice(0, this.most); if (!asked.length) return;
    const nid = this.begun + ++this.n, mod = Math.floor(this.now / 1000), deck = this.deck(i.deck, i.section), m = i.memory, more = plain(i.claim) === plain(asked[0]!.q.answer) ? '' : safe(i.claim);
    const picture = i.picture ? `<div>${this.image(i.picture, true)}</div>` : '', fields = [safe(i.title), more, ...Array.from({ length: this.most }, (_, k) => { const s = asked[k]?.sides; return s ? [s[0], s[1] + (k ? '' : picture)] : ['', '']; }).flat()];
    const sum = parseInt(hex(new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(i.title)))).slice(0, 8), 16);
    this.notes.add(nid, [null, i.id, MODEL + this.most, mod, -1, i.tags ? ` ${i.tags.trim()} ` : '', fields.join('\x1f'), i.title, sum, 0, '']);
    asked.forEach(({ q }, ord) => {
      // Everything they know about an idea is on the way of asking that suits it best. The others are there, asleep: awake, they would make every day several times as long as it was here.
      const id = this.begun + this.n * 20 + ord, main = !ord, known = main && m && m.reps > 0, awake = main && !i.archived;
      const s = known ? Math.max(0.1, interval(m, 0.9)) : 0, last = known ? dayOf(m.at, this.tz) : 0, due = known ? dayOf(m.due, this.tz) : 0, days = known ? Math.max(1, due - last) : 0;
      this.cards.add(id, [null, nid, deck, ord, mod, -1, known ? 2 : 0, awake ? (known ? 2 : 0) : -1, known ? due - this.born : this.n, days, known ? Math.round(Math.min(3100, Math.max(1300, 2500 + (5 - m.d) * 200))) : 0, known ? m.reps : 0, known ? m.lapses : 0, 0, 0, 0, 0, known ? JSON.stringify({ s: round(s), d: round(m.d), dr: i.keep, lrt: Math.floor(m.at / 1000) }) : '{}']);
      if (main) i.answers.forEach((a, k) => this.log.add(a.at, id, a.outcome === 'miss' ? 1 : a.outcome === 'close' || a.help ? 2 : 3, Math.max(1, k + 1 < i.answers.length ? Math.round((i.answers[k + 1]!.at - a.at) / DAY) : days), k ? Math.max(1, Math.round((a.at - i.answers[k - 1]!.at) / DAY)) : 0, Math.min(a.took, 60_000), k ? 1 : 0));
    });
  }

  /** The database, a page at a time. */
  close(): Uint8Array[] {
    this.log.write(this.db.table(LOG)); this.db.table('CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)');
    const mod = Math.floor(this.now / 1000), birth = startOf(this.born, this.tz), id = MODEL + this.most, pairs = Array.from({ length: this.most }, (_, k) => (k ? ` ${k + 1}` : ''));
    const model = { id, name: 'Scry', type: 0, mod, usn: -1, sortf: 0, did: null, css: CSS, latexPre: '', latexPost: '', latexsvg: false, tags: [], vers: [], req: pairs.map((_, k) => [k, 'any', [2 + k * 2]]),
      flds: ['Idea', 'Sentence', ...pairs.flatMap((p) => ['Question' + p, 'Answer' + p])].map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] })),
      tmpls: pairs.map((p, ord) => ({ name: ord ? `Another way${p}` : 'Question', ord, did: null, bqfmt: '', bafmt: '', qfmt: `{{#Question${p}}}{{Question${p}}}{{/Question${p}}}`, afmt: `{{FrontSide}}<hr id=answer>{{Answer${p}}}{{#Sentence}}<p class="more">{{Sentence}}</p>{{/Sentence}}` })) };
    const deck = (did: number, name: string) => ({ id: did, name, mod, usn: -1, desc: '', dyn: 0, conf: 1, collapsed: false, browserCollapsed: false, extendNew: 0, extendRev: 0, newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0] });
    const conf = { schedVer: 2, sched2021: true, rollover: 4, creationOffset: -Math.round(offset(birth, this.tz) / 60_000), curDeck: 1, activeDecks: [1], nextPos: this.n + 1, sortType: 'noteFld', sortBackwards: false, addToCur: true, newSpread: 0, dueCounts: true, estTimes: true, collapseTime: 1200, timeLim: 0, dayLearnFirst: false };
    this.db.table(COL).add(1, [null, Math.floor(birth / 1000), this.now, this.now, 11, 0, -1, 0, JSON.stringify(conf), JSON.stringify({ [id]: model }), JSON.stringify({ 1: deck(1, 'Default'), ...Object.fromEntries([...this.decks].map(([name, did]) => [did, deck(did, name)])) }), PRESET, '{}']);
    return this.db.close();
  }

  private deck(title: string, section: string): number {
    const clean = (s: string) => s.replace(/::+/g, ': ').replace(/["\x00-\x1f]/g, ' ').trim() || 'Scry', path = [clean(title), ...(section.trim() ? [clean(section)] : [])];
    for (let k = 1; k <= path.length; k++) { const name = path.slice(0, k).join('::'); if (!this.decks.has(name)) this.decks.set(name, this.begun + this.decks.size + 1); } return this.decks.get(path.join('::'))!;
  }
  private image(id: string, picture: boolean): string { const type = picture ? 'image/png' : this.types.get(id) ?? '', name = `scry-${id}.${endOf(type)}`; this.media.set(name, { file: id, picture }); return `<img src="${name}">`; }
  /** Front and back as Anki shows them, or nothing for a question that only makes sense here. */
  private sides(q: PackIdea['questions'][number]): [string, string] | null {
    const b = q.body as Body, ask = safe(q.prompt), said = `<div class="answer">${safe(q.answer)}</div>`, why = q.why ? `<p>${safe(q.why)}</p>` : '', m = q.media, file = m && FILE.exec(m.src)?.[1]; if (m?.kind === 'audio' && !file) return null;
    const type = file ? this.types.get(file) ?? '' : '', name = file && `scry-${file}.${endOf(type)}`; if (file && type.startsWith('audio/')) this.media.set(name!, { file, picture: false });
    const shown = !file ? '' : type.startsWith('image/') ? `<div>${this.image(file, false)}</div>` : type.startsWith('audio/') ? `[sound:${name}]` : '', front = (s: string) => `${shown}<div>${ask}</div>${s}`, back = (s: string) => s + why;
    switch (b.kind) {
      case 'choose': { const note = b.options[b.right]?.note; return [front(`<ol type="A">${b.options.map((o) => `<li>${safe(o.text)}</li>`).join('')}</ol>`), `<div class="answer">${'ABCDEF'[b.right]}. ${safe(b.options[b.right]?.text ?? q.answer)}</div>${note ? `<p>${safe(note)}</p>` : ''}${why}`]; }
      case 'order': return [front(`<ul>${mixed(b.items).map((x) => `<li>${safe(x)}</li>`).join('')}</ul>`), back(`<ol class="answer">${b.items.map((x) => `<li>${safe(x)}</li>`).join('')}</ol>`)];
      case 'recite': return [`${b.before ? `<div class="before">${safe(b.before)}</div>` : ''}${front('')}`, back(`<div class="answer">${safe(b.line)}</div>`)];
      case 'spell': return [front(''), back(`<div class="answer">${b.units.map((u) => safe(u.says)).join(' ')}</div>`)];
      case 'place': {
        if (b.on === 'world') return [front(''), back(`<div class="answer">${safe([b.name, b.shape].filter((x, k, all) => x && all.indexOf(x) === k).join(', ') || q.answer)}</div><p class="more">${Math.abs(few(b.at[1] / 100))}° ${b.at[1] < 0 ? 'S' : 'N'}, ${Math.abs(few(b.at[0] / 100))}° ${b.at[0] < 0 ? 'W' : 'E'}</p>`)];
        const picture = b.on.startsWith('p_'), img = this.image(b.on, picture); return [front(`<div>${img}</div>`), back(`<div class="on">${img}<span class="at" style="left:${few(b.at[0])}%;top:${few(b.at[1])}%"></span></div>${said}`)];
      }
      default: return [front(''), back(said)];
    }
  }
}
/** From memory before anything else, because that is what Anki is for; then what they have been asked most. */
const better = (q: PackIdea['questions'][number]) => (q.body.kind === 'recall' || q.body.kind === 'recite' ? 0 : 1000) + Math.abs(q.rung - 3) * 100 - Math.min(99, q.asked);
const MODEL = 1_766_000_000_000, PRESET = JSON.stringify({ 1: { id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false, new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 }, rev: { bury: true, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 }, lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 } } });
const round = (n: number) => Math.round(n * 1000) / 1000, plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The same muddle every time, and never the right order. */
function mixed(items: string[]): string[] { const out = items.map((x, i) => [((i + 1) * 7919) % 101, x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x); return out.join() === items.join() ? [...items].reverse() : out; }
const offset = (at: number, tz: string) => { const day = dayOf(at, tz); return day * DAY + 4 * 3_600_000 - startOf(day, tz); };
const ENDS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'video/mp4': 'mp4', 'video/webm': 'webm', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md', 'text/html': 'html', 'text/csv': 'csv', 'application/epub+zip': 'epub' };
export const endOf = (type: string) => ENDS[type.split(';')[0]!.trim()] ?? 'bin';

/** Every review there has been, few bytes each: Anki files them by the millisecond, so they can only be written once all are known. */
class Log {
  private n = 0; private room = 4096; private at = new Float64Array(this.room); private card = new Float64Array(this.room); private rest = new Int32Array(this.room * 5);
  add(at: number, card: number, ...rest: [ease: number, days: number, before: number, took: number, kind: number]): void {
    if (this.n === this.room) { this.room *= 2; const grow = <T extends Float64Array | Int32Array>(old: T, to: T) => { to.set(old as never); return to; }; this.at = grow(this.at, new Float64Array(this.room)); this.card = grow(this.card, new Float64Array(this.room)); this.rest = grow(this.rest, new Int32Array(this.room * 5)); }
    this.at[this.n] = at; this.card[this.n] = card; this.rest.set(rest, this.n * 5); this.n++;
  }
  write(t: Table): void {
    const order = Uint32Array.from({ length: this.n }, (_, i) => i).sort((a, b) => this.at[a]! - this.at[b]!); let last = 0;
    for (const i of order) { const id = Math.max(last + 1, this.at[i]!), [ease, days, before, took, kind] = this.rest.subarray(i * 5, i * 5 + 5); t.add(id, [null, this.card[i]!, -1, ease!, days!, before!, 2500, took!, kind!]); last = id; }
  }
}

/** The names of pictures and sounds by the numbers they are packed under. */
export const mediaList = (names: string[]) => new TextEncoder().encode(JSON.stringify(Object.fromEntries(names.map((n, i) => [i, n]))));
/** Says which of Anki's formats this is: the one every Anki since 2.1 reads. */
export const META = Uint8Array.of(8, 2);
