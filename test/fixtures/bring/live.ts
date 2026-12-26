/**
 * The first version's database, with invented people in it: every kind of card, topic and review it is known to hold, and the odd ones.
 * Times are Unix seconds, as they were there.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ROUTES } from '../../../src/server/models/routes.ts';
import type { World } from '../../world.ts';

/** Now, on the hour, so that what is snoozed until next week still is. */
export const NOW = Math.floor(Date.now() / 3_600_000) * 3600, DAY = 86_400, FOREVER = 253_402_214_400;
type Value = string | number | null | Uint8Array;
export interface Live { db: DatabaseSync; put(table: string, row: Record<string, Value>): number; review(card: number, row: Partial<Record<string, Value>> & { at: number }): number }

/** An empty copy, or the tables alone as statements. */
const iso = (s: number) => new Date(s * 1000).toISOString().replace('.000Z', 'Z');
export const TABLES = readFileSync(new URL('live.sql', import.meta.url), 'utf8');
export function live(file: string): Live {
  const db = new DatabaseSync(file); db.exec(`PRAGMA synchronous=OFF; PRAGMA journal_mode=MEMORY; BEGIN; ${TABLES} COMMIT;`);
  const put = (table: string, row: Record<string, Value>) => { const k = Object.keys(row); return Number(db.prepare(`INSERT INTO "${table}"(${k.map((c) => `"${c}"`).join(',')}) VALUES(${k.map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid); };
  let sequence = 0;
  return { db, put, review(card, { agent, key, ...row }) {
    const c = db.prepare('SELECT user_id, prompt, answer FROM items WHERE id=?').get(card) as { user_id: number; prompt: string; answer: string };
    const id = put('reviews', { user_id: c.user_id, item_id: card, session_id: agent ? 0 : 5, answer: c.answer, verdict: 'right', reason: 'That is it.', judge: ROUTES.judge.model, via: agent ? 'spoken' : 'typed', graded_prompt: c.prompt, graded_expected: c.answer, ...(row as Record<string, Value>) });
    put('review_commits', { sequence: ++sequence, user_id: c.user_id, review_id: id, agent: agent ? 1 : 0 }); put('interactions', { user_id: c.user_id, at: row.at, actor: agent ? `agent:${agent}` : 'learner', kind: 'review', item_id: card, review_id: id });
    if (key) {
      const r = db.prepare('SELECT verdict, answer, notes, duration_ms FROM reviews WHERE id=?').get(id) as { verdict: string; answer: string; notes: string; duration_ms: number }, sent = { Scope: 0, ItemID: card, Verdict: r.verdict, ReviewedAt: '0001-01-01T00:00:00Z', Response: r.answer, Notes: r.notes, DurationMS: r.duration_ms };
      put('agent_review_receipts', { user_id: c.user_id, retry_key: key, review_id: id, fingerprint: createHash('sha256').update(JSON.stringify(sent)).digest('hex'), schedule: JSON.stringify({ Stability: 4.5, Difficulty: 5.2, Reps: 3, Lapses: 0, Last: iso(row.at), Due: iso(row.at + 4 * DAY) }) });
    } return id;
  } };
}

/** The passage card it made of every highlight by itself. */
export const passage = (text: string) => { const w = text.split(/\s+/).slice(0, 22), n = Math.max(1, Math.floor(w.length / 3)); return { prompt: `Complete the passage: “${w.slice(0, -n).join(' ')} …”`, answer: w.slice(-n).join(' ') }; };
export const POEM = ['The kettle hums before the light,', 'the window holds a thread of gold,', 'and all the errands of the night', 'lie down like coats against the cold.'];
const TIDE = 'The tide does not decide to come in. It is asked, twice a day, by something too far away to be thanked, and it answers every time.';

/** What Ada's agents have been using since before the day. */
export const LAPTOP = 'scry_' + 'laptop'.padEnd(40, 'x'), READER = 'scry_' + 'reader'.padEnd(40, 'x');
/** Numbers of the things the tests ask about. */
export interface Known { [name: string]: number }

/** Ada pays, and has everything. Ben's trial is over. Cy has never added a thing. Dot reads. */
export function people(l: Live): Known {
  const { db, put, review } = l, k: Known = { ada: 1, ben: 2, cy: 3, dot: 4 }; db.exec('BEGIN');
  for (const [name, tz] of [['ada', 'America/Chicago'], ['ben', 'UTC'], ['cy', 'Etc/UTC'], ['dot', 'Europe/Lisbon']] as const) {
    const id = k[name]!, email = `${name}@example.test`, at = new Date((NOW - 90 * DAY) * 1000).toISOString(); put('users', { id, email, auth_subject: `subject-${id}`, tz, created_at: NOW - 90 * DAY });
    put('user', { id: `u${id}`, name: '', email, emailVerified: 1, createdAt: at, updatedAt: at }); put('identities', { subject: `u${id}`, learner: id });
  }
  const plan = { period_start: NOW - 10 * DAY, period_end: NOW + 20 * DAY, allowance_micros: 3_000_000 };
  put('subscriptions', { user_id: 1, customer_ref: 'cus_ada', subscription_ref: 'sub_ada', status: 'active', card_brand: 'visa', card_last4: '4242', period_used_micros: 120_000, topup_micros: 500_000, ...plan });
  put('subscriptions', { user_id: 2, customer_ref: '', subscription_ref: 'trial:2', status: 'ended', ...plan, period_start: 1, period_end: 5, allowance_micros: 0 }); put('subscriptions', { user_id: 3, customer_ref: '', subscription_ref: 'trial:3', status: 'trialing', trial_end: NOW + 3 * DAY, ...plan }); put('subscriptions', { user_id: 4, customer_ref: 'cus_dot', subscription_ref: 'sub_dot', status: 'active', ...plan });
  for (const [name, token, writes] of [['laptop', LAPTOP, 1], ['reader', READER, 0]] as const) put('agent_tokens', { user_id: 1, name, token_hash: createHash('sha256').update(token).digest('hex'), can_add: writes, created_at: NOW - 80 * DAY, last_used: NOW - DAY });
  put('ledger', { user_id: 1, at: NOW - 10 * DAY, kind: 'charge', description: 'Scry monthly', amount_cents: 1000, status: 'paid', ref: 'in_1' }); put('usage', { user_id: 1, at: NOW - DAY, kind: 'judge', model: ROUTES.judge.model, cost_micros: 120_000 });
  put('push_subscriptions', { user_id: 1, endpoint: 'https://push.example.test/1', p256dh: 'k', auth_secret: 'a' }); put('reminder_settings', { user_id: 1, minute: 480, timezone: 'America/Chicago', threshold: 5 }); put('feedback', { user_id: 1, note: 'Lovely', path: '/', card_ref: '', screenshot_png: new Uint8Array([137, 80, 78, 71]), created_at: NOW - DAY });

  const topic = (user_id: number, title: string, more: Record<string, Value> = {}) => put('ideas', { user_id, title, created_at: NOW - 80 * DAY, ...more });
  /** `days`: how long it was good for; `ago`: when it was last asked. */
  const card = (idea_id: number, prompt: string, answer: string, more: Record<string, Value> = {}) => { const user_id = (db.prepare('SELECT user_id FROM ideas WHERE id=?').get(idea_id) as { user_id: number }).user_id; return put('items', { user_id, idea_id, prompt, answer, created_at: NOW - 70 * DAY, due_at: NOW - 70 * DAY, ...more }); };
  const known = (days: number, ago: number, reps = 4, more: Record<string, Value> = {}) => ({ reps, stability: days, difficulty: 5.2, last_review: NOW - ago * DAY, due_at: NOW - ago * DAY + Math.round(days * DAY) + 17, direct_verdict: 'right', ...more });

  // Topics in topics, one name twice, one of them left alone, and a whole topic left alone.
  k.capitals = topic(1, 'Capitals', { summary: 'Which city governs which country' }); k.asia = topic(1, 'Asia', { parent_id: k.capitals }); k.asia2 = topic(1, 'Asia', { parent_id: k.capitals, summary: 'The rest of it' }); k.south = topic(1, 'South America', { parent_id: k.capitals });
  put('paused_topics', { user_id: 1, idea_id: k.south, paused_at: NOW - 3 * DAY }); k.tides = topic(1, 'Tides'); put('paused_topics', { user_id: 1, idea_id: k.tides, paused_at: NOW - DAY }); k.water = topic(1, 'Water', { pinned: 1 }); k.gone = topic(1, 'A topic they removed', { deleted_at: NOW - 6 * DAY });
  k.france = card(k.capitals, 'Capital of France?', 'Paris', known(30, 10)); for (const [d, verdict] of [[60, 'missed'], [58, 'close'], [40, 'right'], [10, 'right']] as const) review(k.france, { at: NOW - d * DAY, verdict, ...(verdict === 'missed' ? { answer: 'Lyon', reason: 'Lyon is its third city.' } : {}) }); review(k.france, { at: NOW - 60 * DAY + 40, practice: 1 });
  k.mongolia = card(k.asia, 'Capital of Mongolia?', 'Ulaanbaatar', known(1.4, 2, 3, { lapses: 2, direct_verdict: 'missed' })); for (const [d, verdict] of [[9, 'right'], [5, 'missed'], [2, 'missed']] as const) review(k.mongolia, { at: NOW - d * DAY, verdict });
  k.japan = card(k.asia2, 'Capital of Japan?', 'Tokyo', known(20, 25)); review(k.japan, { at: NOW - 25 * DAY, detail: 'not json' }); k.peru = card(k.south, 'Capital of Peru?', 'Lima', known(4, 6, 2)); review(k.peru, { at: NOW - 9 * DAY }); review(k.peru, { at: NOW - 6 * DAY });
  k.snoozed = card(k.capitals, 'Capital of Ghana?', 'Accra', known(3, 8, 2, { snoozed_until: NOW + 4 * DAY + 5 })); review(k.snoozed, { at: NOW - 8 * DAY }); k.archived = card(k.capitals, 'Capital of Canada?', 'Ottawa', known(3, 30, 2, { snoozed_until: FOREVER })); review(k.archived, { at: NOW - 30 * DAY });
  k.ocean = card(k.capitals, 'Largest ocean?', 'The Pacific', known(6, 6, 3, { due_at: NOW - 3600 })); review(k.ocean, { at: NOW - 6 * DAY }); k.hills = card(k.asia, 'Highest mountain?', 'Everest', known(6, 6, 3, { due_at: NOW + 2 * DAY })); review(k.hills, { at: NOW - 6 * DAY });
  k.new = card(k.capitals, 'Newest of all?', 'Yes', { created_at: NOW - 60, due_at: NOW - 60 }); k.later = card(k.capitals, 'Later, please?', 'Later', { snoozed_until: NOW + 9 * DAY }); k.deleted = card(k.capitals, 'A card they removed?', 'Yes', known(5, 5, 2, { deleted_at: NOW - 2 * DAY })); review(k.deleted, { at: NOW - 5 * DAY });
  k.inGone = card(k.gone, 'In a removed topic?', 'Yes', known(5, 5, 2)); review(k.inGone, { at: NOW - 5 * DAY });

  // What an agent added, with everything it can say about a card; and what a person typed.
  k.ice = card(k.water, 'Why does ice float?', 'Water expands as it freezes, so ice is less dense than the water around it.', { ...known(12.5, 3), created_by: 'agent:laptop', source: 'https://example.test/ice' }); for (const tag of ['physics', 'kitchen']) put('item_tags', { user_id: 1, item_id: k.ice, tag });
  put('learning_resources', { user_id: 1, item_id: k.ice, kind: 'explainer', title: 'Remember it', body: 'Ice cubes ride high in the glass.', created_at: NOW }); const film = put('learning_resources', { user_id: 1, item_id: k.ice, kind: 'video', title: 'Ice, slowly', url: 'https://example.test/film', body: 'Four minutes', created_at: NOW }); put('learning_resources', { user_id: 1, idea_id: k.water, kind: 'explainer', title: 'What water is', body: 'Two hydrogens and an oxygen, bent.', created_at: NOW });
  review(k.ice, { at: NOW - 15 * DAY, agent: 'laptop', key: 'once', duration_ms: 4200, notes: 'Hesitated' }); review(k.ice, { at: NOW - 3 * DAY, agent: 'laptop', answer: 'It is lighter', verdict: 'close', reason: 'Lighter for its size is the point.' });
  k.steam = card(k.water, 'What is steam?', 'Water as a gas', { source: 'A walk in June', source_material_id: film }); put('item_bridges', { user_id: 1, parent_item_id: k.ice, bridge_item_id: k.steam, accept_key: 'b', position: 1, created_at: NOW }); put('idea_links', { user_id: 1, a_id: k.capitals, b_id: k.water }); put('concept_edges', { user_id: 1, from_concept_id: k.tides, to_concept_id: k.water, relation: 'related_sibling', confidence: 0.8, live: 1 });
  k.html = card(k.water, 'Which <b>tag</b> & entity make "bold"?', "<b>, or <strong>; 'tis \\so {{c1::simple}} 🌊"); k.moon = card(k.tides, 'What makes tides?', 'The Moon’s pull', known(2, 9, 1)); review(k.moon, { at: NOW - 9 * DAY });
  k.maxim = card(k.water, 'The maxim at Delphi?', 'Know thyself', { exact: 1, ...known(8, 1) }); review(k.maxim, { at: NOW - DAY, judge: 'exact', answer: 'Know yourself', verdict: 'close', detail: JSON.stringify({ ops: [{ kind: 'same', word: 'Know' }, { kind: 'wrong', word: 'yourself', fix: 'thyself' }] }) });

  // A poem, line by line, and another with a line taken out.
  k.kettle = topic(1, 'Kettle Song'); const lines = (idea: number, title: string, more: (n: number) => Record<string, Value>) => POEM.map((line, n) => card(idea, n ? `${title}: what follows “${POEM[n - 1]}”` : `${title}: how does it begin?`, line, { exact: 1, text_title: title, line_no: n + 1, ...more(n) }));
  const first = lines(k.kettle, 'Kettle Song', (n): Record<string, Value> => (n < 2 ? known(6 + n, 2) : {})); k.line1 = first[0]!; k.line2 = first[1]!; k.line3 = first[2]!; for (const c of [k.line1, k.line2]) review(c, { at: NOW - 2 * DAY, judge: 'exact' });
  k.starter = topic(1, 'Kitchen numbers', { origin: 'starter:kitchen-numbers', summary: 'Numbers worth having by heart' }); card(k.starter, 'Teaspoons in a tablespoon?', 'Three', { source: 'starter · Kitchen numbers', created_by: 'learner' }); k.broken = topic(1, 'A gap'); lines(k.broken, 'A gap', (n): Record<string, Value> => (n === 1 ? { deleted_at: NOW } : n === 0 ? known(3, 1, 1) : {}));

  // Ben: a trial that is over, and long strings. Dot: Readwise.
  const tables = topic(2, 'Tables'); k.two = card(tables, 'Two by two?', 'Four', known(9, 40)); review(k.two, { at: NOW - 40 * DAY }); k.long = card(tables, `'; DROP TABLE users; -- ${'long '.repeat(30)}`, 'Ω'.repeat(1500)); put('learning_resources', { user_id: 2, item_id: k.long, kind: 'article', title: 'A very long note', body: `It’s “long”. ${'Ünïcode, over and over. '.repeat(5000)}`, created_at: NOW });
  const highlight = (idea: number, external: number, text: string, more: Record<string, Value> = {}, note = '', kind = '') => card(idea, passage(text).prompt, passage(text).answer, { exact: 1, created_by: 'readwise', source: JSON.stringify({ external_id: String(external), title: (db.prepare('SELECT title FROM ideas WHERE id=?').get(idea) as { title: string }).title, author: 'Ines Calder', url: 'https://example.test/harbour', text, note, ...(kind ? { kind, summary: text } : {}) }), ...more });
  k.harbour = topic(4, 'The Slow Harbour', { origin: 'readwise:901', summary: 'Ines Calder' }); k.shelf = topic(4, 'An Unread Shelf', { origin: 'readwise:903', summary: 'Mara Lind' }); k.beekeeper = topic(4, 'Letters to a Beekeeper', { origin: 'readwise:904', summary: 'J. Holt', deleted_at: NOW - DAY }); k.lighthouse = topic(4, 'Why lighthouses blink', { origin: 'readwise:reader:doc1', summary: 'Sam Reed' });
  k.marked = highlight(k.harbour, 90_101, TIDE, known(5, 2, 2), 'Read this aloud'); review(k.marked, { at: NOW - 2 * DAY, judge: 'exact' }); k.unread = highlight(k.harbour, 90_102, 'A harbour is a promise the land makes to the sea, and keeps, mostly, in winter.'); k.rewritten = highlight(k.harbour, 90_103, 'Every rope remembers the last hand that trusted it.', { prompt: 'What does a rope remember?', answer: 'The last hand that trusted it', exact: 0 }); k.dropped = highlight(k.harbour, 90_104, 'Not this one, they said, and took it out.', { deleted_at: NOW - DAY });
  for (let n = 0; n < 5; n++) highlight(k.shelf, 90_300 + n, `Number ${n + 1} of the lines that nobody has looked at since they were marked, one winter evening.`); highlight(k.beekeeper, 90_401, 'Bees do not read letters, but they notice who is calm.'); highlight(k.lighthouse, 90_501, 'Each lighthouse has its own rhythm, so that a sailor at night can tell which one it is.', { source: JSON.stringify({ external_id: 'reader:doc1', title: 'Why lighthouses blink', author: 'Sam Reed', url: 'https://example.test/lights', text: 'Each lighthouse has its own rhythm, so that a sailor at night can tell which one it is.', note: '', kind: 'article', summary: '' }) });
  put('readwise_connections', { user_id: 4, sealed: 'c2VhbGVk', revision: 'r1', cursor: '2026-12-01T00:00:00Z', synced_at: '2026-12-01T00:00:00Z' });
  db.exec('COMMIT'); return k;
}

/** The day itself: the real database still holds everything the first version made, and the work that was checked on the copy is run on it. */
export async function handedOver(w: World, file: string, sql: string): Promise<void> {
  const old = new DatabaseSync(file), have = new Set((await w.db.prepare(`SELECT name FROM sqlite_master`).all<{ name: string }>()).results.map((r) => r.name));
  const named = (s: string) => /^CREATE (?:UNIQUE )?(?:TABLE|INDEX) "?(\w+)/i.exec(s)?.[1] ?? '', make = TABLES.split('\n').map((s) => s.replace(/;$/, '')).filter((s) => named(s) && !have.has(named(s))); await w.db.batch(make.map((s) => w.db.prepare(s)));
  const tables = (old.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`).all() as { name: string }[]).map((t) => t.name);
  await w.db.batch([w.db.prepare('PRAGMA defer_foreign_keys=true'), ...tables.flatMap((t) => { const cols = (old.prepare('SELECT name FROM pragma_table_info(?)').all(t) as { name: string }[]).map((c) => `"${c.name}"`); return (old.prepare(`SELECT ${cols.join(',')} FROM "${t}"`).all() as Record<string, unknown>[]).map((r) => w.db.prepare(`INSERT INTO "${t}"(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).bind(...Object.values(r))); })]);
  old.close(); for (const s of readFileSync(sql, 'utf8').split(/;\n(?=CREATE|INSERT|UPDATE|ALTER)/)) if (!/^(CREATE|ALTER)/.test(s)) await w.db.prepare(s.replace(/;\s*$/, '')).run();
}
