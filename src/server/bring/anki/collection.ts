/** An Anki package, whatever its age, as one plain shape: note types, decks, cards and every review. */
import { Fault, type Env } from '../../env.ts';
import { hex, inStorage, keep, whole, words, type Bytes } from '../bytes.ts';
import { bin, fields, many, num, str } from '../proto.ts';
import { Sqlite, type Cell } from '../sqlite.ts';
import { contents, unpack, unzstd, type Entry } from '../zip.ts';
import type { NoteType } from './note.ts';

export interface Card { id: number; note: number; deck: number; ord: number; type: number; queue: number; due: number; days: number; ease: number; reps: number; lapses: number; /** Anki's own memory of it, where it kept one. */ s: number; d: number; want: number }
export interface Media { name: string; entry: Entry; size: number; sha1: string; zstd: boolean }
export interface Package { zip: Map<string, Entry>; collection: Entry; zstd: boolean; media: Map<string, Media> }

const PACKAGES = ['collection.anki21b', 'collection.anki21', 'collection.anki2'];
export const isPackage = (zip: Map<string, Entry>) => PACKAGES.some((n) => zip.has(n));

/**
 * `meta` says which format this is. A new package also holds a dummy `collection.anki2` for old versions of Anki, with one note
 * telling you to upgrade, so the newest collection present always wins and the dummy is never read by mistake.
 */
export async function openPackage(file: Bytes, zip: Map<string, Entry>): Promise<Package> {
  const meta = zip.get('meta'), version = meta ? num(fields(await whole(unpack(file, meta), 1 << 16)), 1) : 0;
  if (version > 3) throw new Fault('bad_input', 'That came from a newer Anki than Scry knows.', 'In Anki’s export window tick “Support older Anki versions”, then send that file.');
  const name = PACKAGES.find((n) => zip.has(n) && (version < 3 || n === PACKAGES[0])); if (!name) throw new Fault('bad_input', 'There is no collection in that file.', 'Export it from Anki again.');
  const zstd = name === PACKAGES[0], list = zip.get('media'), media = new Map<string, Media>();
  if (list) {
    const raw = await whole(unpack(file, list), 64 << 20), known = zstd && raw.length ? await whole(unzstd((async function* () { yield raw; })()), 96 << 20) : raw;
    const add = (at: string, n: string, size: number, sha1: string) => { const entry = zip.get(at), clean = n.normalize('NFC'); if (entry && clean && !/[\\/\0]|^\.\.?$/.test(clean)) media.set(clean, { name: clean, entry, size, sha1, zstd }); };
    if (zstd) many(fields(known), 1).forEach((b, i) => { const f = fields(b); add(String(i), str(f, 1), num(f, 2), hex(bin(f, 3))); });
    else { let map: unknown = {}; try { map = JSON.parse(words(known) || '{}'); } catch { /* no media, then */ } for (const [at, n] of Object.entries(map as Record<string, unknown>)) if (typeof n === 'string') add(at, n, zip.get(at)?.size ?? 0, ''); }
  }
  return { zip, collection: zip.get(name)!, zstd, media };
}

/** The database out of the package: in memory when small, in storage under `key` when not, where the next turn finds it again. */
export async function spill(files: Env['FILES'], file: Bytes, p: Package, key: string): Promise<Bytes> {
  if (await files.head(key)) return inStorage(files, key);
  const raw = unpack(file, p.collection); return keep(files, key, p.zstd ? unzstd(raw) : raw, 4 * 2 ** 30);
}

export async function mediaBytes(file: Bytes, m: Media, most: number): Promise<Uint8Array | null> {
  const raw = unpack(file, m.entry), b = await whole(m.zstd ? unzstd(raw) : raw, most);
  return m.sha1 && hex(new Uint8Array(await crypto.subtle.digest('SHA-1', b as BufferSource))) !== m.sha1 ? null : b;
}

const n = (c: Cell | undefined) => (typeof c === 'number' ? c : typeof c === 'string' ? Number(c) || 0 : 0), s = (c: Cell | undefined) => (typeof c === 'string' ? c : c instanceof Uint8Array ? words(c) : c === null || c === undefined ? '' : String(c));
const parsed = (c: Cell | undefined): Record<string, unknown> => { try { const v: unknown = JSON.parse(s(c) || '{}'); return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
type Json = Record<string, unknown>;

/** Every card, a column for each thing Anki keeps about it: a hundred thousand of them fit in 9 MB, where as objects they would take thirty. */
export class Cards {
  size = 0; private cols = room(4096); private byId = new Uint32Array(); private byNote = new Uint32Array();
  add(c: Card): void {
    const { cols } = this; if (this.size === cols.id.length) { const more = room(this.size * 2); for (const k of KEYS) more[k].set(cols[k] as never); this.cols = more; }
    for (const k of KEYS) this.cols[k][this.size] = c[k]; this.size++;
  }
  /** All of them are in: put them where they can be found. */
  close(): void {
    const { size } = this, cols = room(size), rows = (order: (a: number, b: number) => number) => Uint32Array.from({ length: size }, (_, i) => i).sort(order); for (const k of KEYS) cols[k].set(this.cols[k].subarray(0, size) as never);
    this.cols = cols; this.byId = rows((a, b) => cols.id[a]! - cols.id[b]!); this.byNote = rows((a, b) => cols.note[a]! - cols.note[b]! || cols.ord[a]! - cols.ord[b]!);
  }
  get(i: number): Card { return Object.fromEntries(KEYS.map((k) => [k, this.cols[k][i]!])) as unknown as Card; }
  *[Symbol.iterator](): Iterator<Card> { for (let i = 0; i < this.size; i++) yield this.get(i); }
  /** Where a card is, or -1. */
  at(id: number): number { const i = this.byId[first(this.byId, this.cols.id, id)]; return i !== undefined && this.cols.id[i] === id ? i : -1; }
  /** Where a note's cards are, in their order. */
  of(note: number): number[] { const out: number[] = [], { note: notes } = this.cols; for (let k = first(this.byNote, notes, note); k < this.size && notes[this.byNote[k]!] === note; k++) out.push(this.byNote[k]!); return out; }
  /** How many notes have cards. */
  get notes(): number { let n = 0, last = NaN; for (const i of this.byNote) { const x = this.cols.note[i]!; if (x !== last) n++; last = x; } return n; }
}
const room = (n: number) => ({ id: new Float64Array(n), note: new Float64Array(n), deck: new Float64Array(n), due: new Float64Array(n), s: new Float64Array(n), d: new Float64Array(n), want: new Float64Array(n), ord: new Int32Array(n), days: new Int32Array(n), ease: new Int32Array(n), reps: new Int32Array(n), lapses: new Int32Array(n), type: new Int8Array(n), queue: new Int8Array(n) }) satisfies Record<keyof Card, unknown>;
const KEYS = Object.keys(room(0)) as (keyof Card)[];
/** The first place in `order` whose value is not below `value`. */
function first(order: Uint32Array, column: Float64Array, value: number): number { let lo = 0, hi = order.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (column[order[mid]!]! < value) lo = mid + 1; else hi = mid; } return lo; }

export class Collection {
  types = new Map<number, NoteType>();
  /** Deck names as people see them, one part a level. */ decks = new Map<number, string[]>();
  /** The first morning of this collection, in Unix seconds: due days are counted from it. */ born = 0;
  cards = new Cards();
  constructor(readonly db: Sqlite) {}

  static async open(file: Bytes): Promise<Collection> {
    const c = new Collection(await Sqlite.open(file)), { db } = c; if (!db.has('notes', 'flds') || !db.has('cards', 'nid') || !db.has('col', 'crt')) throw new Fault('bad_input', 'That is not an Anki collection.');
    const [born, models, decks] = (await db.all('col', ['crt', 'models', 'decks']))[0] ?? []; c.born = n(born);
    if (db.has('notetypes', 'config')) {
      const slots = Map.groupBy(await db.all('fields', ['ntid', 'ord', 'name']), (r) => n(r[0])), shapes = Map.groupBy(await db.all('templates', ['ntid', 'ord', 'name', 'config']), (r) => n(r[0])), byOrd = (a: Cell[], b: Cell[]) => n(a[1]) - n(b[1]);
      for (const [id, name, config] of await db.all('notetypes', ['id', 'name', 'config'])) c.types.set(n(id), { id: n(id), name: s(name), cloze: config instanceof Uint8Array && num(fields(config), 1) === 1, fields: (slots.get(n(id)) ?? []).sort(byOrd).map((r) => s(r[2])), templates: (shapes.get(n(id)) ?? []).sort(byOrd).map((r) => { const f = r[3] instanceof Uint8Array ? fields(r[3]) : new Map(); return { name: s(r[2]), front: str(f, 1), back: str(f, 2) }; }) });
      for (const [id, name] of await db.all('decks', ['id', 'name'])) c.decks.set(n(id), s(name).split('\x1f'));
    } else {
      const list = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : []).slice().sort((a, b) => Number(a.ord ?? 0) - Number(b.ord ?? 0));
      for (const [id, m] of Object.entries(parsed(models)) as [string, Json][]) if (m && typeof m === 'object') c.types.set(Number(id), { id: Number(id), name: String(m.name ?? ''), cloze: Number(m.type) === 1, fields: list(m.flds).map((f) => String(f.name ?? '')), templates: list(m.tmpls).map((t) => ({ name: String(t.name ?? ''), front: String(t.qfmt ?? ''), back: String(t.afmt ?? '') })) });
      for (const [id, d] of Object.entries(parsed(decks)) as [string, Json][]) if (d && typeof d === 'object') c.decks.set(Number(id), String(d.name ?? '').split('::'));
    }
    for await (const rows of db.rows('cards', ['id', 'nid', 'did', 'ord', 'type', 'queue', 'due', 'ivl', 'factor', 'reps', 'lapses', 'odue', 'odid', 'data'], true)) for (const r of rows) {
      const home = n(r[12]), data = typeof r[13] === 'string' && r[13].length > 2 ? parsed(r[13]) : null;       // a card lent to a filtered deck goes home, with the date it had there
      c.cards.add({ id: n(r[0]), note: n(r[1]), deck: home || n(r[2]), ord: n(r[3]), type: n(r[4]), queue: n(r[5]), due: home && n(r[11]) ? n(r[11]) : n(r[6]), days: n(r[7]), ease: n(r[8]), reps: n(r[9]), lapses: n(r[10]), s: Number(data?.s) || 0, d: Number(data?.d) || 0, want: Number(data?.dr) || 0 });
    }
    c.cards.close(); return c;
  }
}

/** Every review, packed small and grouped by card: a million of them fit in 14 MB. The file is read twice, once to count and once to fill, so that nothing is ever held twice. */
export class Log {
  private constructor(private from: Uint32Array, private at: Float64Array, private took: Uint32Array, private ease: Uint8Array, private kind: Uint8Array) {}
  static async read({ db, cards }: Collection): Promise<Log> {
    const from = new Uint32Array(cards.size + 1); for await (const rows of db.rows('revlog', ['cid'], true)) for (const [cid] of rows) { const i = cards.at(n(cid)); if (i >= 0) from[i + 1]!++; }
    for (let i = 0; i < cards.size; i++) from[i + 1]! += from[i]!;
    const size = from[cards.size]!, next = from.slice(), at = new Float64Array(size), took = new Uint32Array(size), grade = new Uint8Array(size), kind = new Uint8Array(size);
    for await (const rows of db.rows('revlog', ['id', 'cid', 'ease', 'time', 'type', 'factor'], true)) for (const [id, cid, ease, time, type, factor] of rows) {
      const i = cards.at(n(cid)); if (i < 0) continue; const k = next[i]!++;
      at[k] = n(id); took[k] = Math.max(0, Math.min(3_600_000, n(time))); grade[k] = Math.max(0, Math.min(4, n(ease))); kind[k] = n(type) === 4 && !n(factor) ? RESET : Math.max(0, Math.min(5, n(type)));
    }
    return new Log(from, at, took, grade, kind);
  }
  /** Minutes a day they gave it over the last month they used it: the middle day, so that one long evening does not count for all. */
  pace(now: number): number {
    const { at, took } = this; let last = 0; for (const t of at) if (t > last && t <= now) last = t; const days = new Map<number, number>();
    for (let i = 0; i < at.length; i++) if (at[i]! > last - 30 * 86_400_000) { const d = Math.floor(at[i]! / 86_400_000); days.set(d, (days.get(d) ?? 0) + Math.min(60_000, took[i]!)); }
    const all = [...days.values()].sort((a, b) => a - b); return all.length ? all[all.length >> 1]! / 60_000 : 0;
  }
  /** One card's reviews, oldest first, by its place among the cards. */
  of(card: number): Seen[] { const out: Seen[] = []; for (let k = this.from[card]!; k < this.from[card + 1]!; k++) out.push({ at: this.at[k]!, took: this.took[k]!, ease: this.ease[k]!, kind: this.kind[k]! }); return out.sort((a, b) => a.at - b.at); }
}
export interface Seen { at: number; took: number; ease: number; /** 0 learning · 1 review · 2 relearning · 3 cram · 4, 5 moved by hand · RESET forgotten on purpose */ kind: number }
export const RESET = 9;
