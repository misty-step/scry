/** Anki packages made from nothing, in each of the three formats there have been. Everything in them is invented. */
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { zipSync } from 'fflate';

export type Format = 'newest' | 'older' | 'oldest';
export interface FakeType { name: string; cloze?: boolean; fields: string[]; templates: [name: string, front: string, back: string][] }
/** `due` as Anki stores it. `log` is [when, ease, kind, factor?]. */
export interface FakeCard { ord: number; type?: number; queue?: number; due?: number; days?: number; ease?: number; reps?: number; lapses?: number; data?: object; home?: [deck: string, due: number]; log?: [at: number, ease: number, kind?: number, factor?: number][] }
export interface FakeNote { guid: string; type: string; deck: string; tags?: string; fields: string[]; cards: FakeCard[] }
export interface FakeDeck { /** Unix seconds */ born: number; types: FakeType[]; notes: Iterable<FakeNote>; media?: Record<string, Uint8Array> }

export const basic: FakeType = { name: 'Basic', fields: ['Front', 'Back'], templates: [['Card 1', '{{Front}}', '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}']] };
export const reversed: FakeType = { ...basic, name: 'Basic (and reversed card)', templates: [...basic.templates, ['Card 2', '{{Back}}', '{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}']] };
export const cloze: FakeType = { name: 'Cloze', cloze: true, fields: ['Text', 'Back Extra'], templates: [['Cloze', '{{cloze:Text}}', '{{cloze:Text}}<br>\n{{Back Extra}}']] };
export const typed: FakeType = { name: 'Basic (type in the answer)', fields: ['Front', 'Back'], templates: [['Card 1', '{{Front}}\n\n{{type:Back}}', '{{Front}}\n\n<hr id=answer>\n\n{{type:Back}}']] };
export const occlusion: FakeType = { name: 'Image Occlusion', cloze: true, fields: ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'], templates: [['Image Occlusion', '{{#Header}}<div>{{Header}}</div>{{/Header}}<div style="display: none">{{cloze:Occlusion}}</div>{{Image}}', '{{#Header}}<div>{{Header}}</div>{{/Header}}<div style="display: none">{{cloze:Occlusion}}</div>{{Image}}{{#Back Extra}}<div>{{Back Extra}}</div>{{/Back Extra}}']] };

// Protocol buffers, as far as writing three kinds of message goes.
const varint = (n: number) => { const out: number[] = []; do { const b = n % 128; n = Math.floor(n / 128); out.push(n ? b | 128 : b); } while (n); return out; };
const pb = (f: number, v: number | string | Uint8Array | Buffer) => { if (typeof v === 'number') return Buffer.from([...varint(f * 8), ...varint(v)]); const b = Buffer.from(v as string); return Buffer.concat([Buffer.from([...varint(f * 8 + 2), ...varint(b.length)]), b]); };

const NOTES = `CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_cards_nid on cards (nid); CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);`;
const NEW = `CREATE TABLE notetypes (id integer NOT NULL PRIMARY KEY, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL);
CREATE TABLE fields (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL, config blob NOT NULL, PRIMARY KEY (ntid, ord)) without rowid;
CREATE TABLE templates (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL, PRIMARY KEY (ntid, ord)) without rowid;
CREATE TABLE decks (id integer PRIMARY KEY NOT NULL, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL, common blob NOT NULL, kind blob NOT NULL);`;

/** A database file, made by real SQLite. */
export function database(make: (db: DatabaseSync) => void): Uint8Array {
  const dir = mkdtempSync(join(homedir(), '.cache/tmp/scry-deck-')), file = join(dir, 'x'); try { const db = new DatabaseSync(file, { defensive: false } as object); make(db); db.close(); return new Uint8Array(readFileSync(file)); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function collection(d: FakeDeck, schema: 11 | 18): Uint8Array {
  return database((db) => {
    db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;' + NOTES + (schema === 18 ? NEW : '')); db.exec('BEGIN');
    const decks = new Map<string, number>([['Default', 1]]), deck = (name: string) => { const parts = name.split('::'); for (let i = 1; i <= parts.length; i++) { const p = parts.slice(0, i).join('::'); if (!decks.has(p)) decks.set(p, 1_700_000_000_000 + decks.size); } return decks.get(name)!; };
    const types = new Map(d.types.map((t, i) => [t.name, { ...t, id: 1_600_000_000_000 + i }])), note = db.prepare('INSERT INTO notes VALUES(?,?,?,?,-1,?,?,?,0,0,\'\')'), card = db.prepare('INSERT INTO cards VALUES(?,?,?,?,0,-1,?,?,?,?,?,?,?,0,?,?,0,?)'), log = db.prepare('INSERT INTO revlog VALUES(?,?,-1,?,?,0,?,?,?)');
    let n = 0, c = 0; const used = new Set<number>();
    for (const x of d.notes) {
      const id = d.born * 1000 + n++ * 1000; note.run(id, x.guid, types.get(x.type)!.id, 0, x.tags ? ` ${x.tags} ` : '', x.fields.join('\x1f'), x.fields[0]!);
      for (const k of x.cards) {
        const cid = d.born * 1000 + 500 + c++; card.run(cid, id, deck(x.deck), k.ord, k.type ?? 0, k.queue ?? k.type ?? 0, k.due ?? n, k.days ?? 0, k.ease ?? (k.type ? 2500 : 0), k.reps ?? k.log?.length ?? 0, k.lapses ?? 0, k.home?.[1] ?? 0, k.home ? deck(k.home[0]) : 0, k.data ? JSON.stringify(k.data) : '{}');
        for (const [at, ease, kind = 1, factor = 2500] of k.log ?? []) { let t = at; while (used.has(t)) t++; used.add(t); log.run(t, cid, ease, k.days ?? 1, factor, 5200, kind); }
      }
    }
    const models = Object.fromEntries([...types.values()].map((t) => [t.id, { id: t.id, name: t.name, type: t.cloze ? 1 : 0, css: '.card { color: black; }', flds: t.fields.map((name, ord) => ({ name, ord })), tmpls: t.templates.map(([name, qfmt, afmt], ord) => ({ name, ord, qfmt, afmt })) }])), named = Object.fromEntries([...decks].map(([name, id]) => [id, { id, name, dyn: 0 }]));
    db.prepare("INSERT INTO col VALUES(1,?,0,0,?,0,0,0,'{}',?,?,'{}','{}')").run(d.born, schema, schema === 11 ? JSON.stringify(models) : '', schema === 11 ? JSON.stringify(named) : '');
    if (schema === 18) {
      for (const t of types.values()) {
        db.prepare('INSERT INTO notetypes VALUES(?,?,0,0,?)').run(t.id, t.name, Buffer.concat([...(t.cloze ? [pb(1, 1)] : []), pb(3, '.card {}')])); t.fields.forEach((f, i) => db.prepare('INSERT INTO fields VALUES(?,?,?,?)').run(t.id, i, f, Buffer.alloc(0)));
        t.templates.forEach(([name, front, back], i) => db.prepare('INSERT INTO templates VALUES(?,?,?,0,0,?)').run(t.id, i, name, Buffer.concat([pb(1, front), pb(2, back)])));
      }
      for (const [name, id] of decks) db.prepare('INSERT INTO decks VALUES(?,?,0,0,?,?)').run(id, name.split('::').join('\x1f'), Buffer.alloc(0), pb(1, Buffer.alloc(0)));
    }
    db.exec('COMMIT');
    // Anki sorts names by a rule of its own that other programs lack, so a reader must manage without it.
    if (schema === 18) db.exec(`PRAGMA writable_schema=ON; UPDATE sqlite_schema SET sql=replace(sql, 'name text NOT NULL,', 'name text NOT NULL COLLATE unicase,') WHERE name IN ('notetypes','fields','templates','decks');`);
  });
}

/** What new packages carry so that an old Anki says something instead of failing. Reading it by mistake would bring in one note about upgrading. */
const dummy = () => collection({ born: 1_600_000_000, types: [basic], notes: [{ guid: 'dummy', type: 'Basic', deck: 'Default', fields: ['Please update to the latest Anki version, then import the file again.', ''], cards: [{ ord: 0 }] }] }, 11);

export function pack(d: FakeDeck, format: Format): Uint8Array {
  const media = Object.entries(d.media ?? {}), files: Record<string, Uint8Array> = {};
  if (format === 'newest') {
    files.meta = pb(1, 3); files['collection.anki21b'] = zstdCompressSync(collection(d, 18)); files['collection.anki2'] = dummy();
    files.media = zstdCompressSync(Buffer.concat(media.map(([name, b]) => pb(1, Buffer.concat([pb(1, name), pb(2, b.length), pb(3, createHash('sha1').update(b).digest())]))))); media.forEach(([, b], i) => { files[i] = zstdCompressSync(b); });
  } else {
    if (format === 'older') { files.meta = pb(1, 2); files['collection.anki21'] = collection(d, 11); files['collection.anki2'] = dummy(); } else files['collection.anki2'] = collection(d, 11);
    files.media = Buffer.from(JSON.stringify(Object.fromEntries(media.map(([name], i) => [i, name])))); media.forEach(([, b], i) => { files[i] = b; });
  }
  return zipSync(files, { level: format === 'newest' ? 0 : 6 });
}

/** A picture of nothing in particular. */
export const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
/** A tenth of a second of silence. */
export const wav = (() => { const n = 800, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); return new Uint8Array(b); })();
