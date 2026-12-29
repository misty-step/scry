/** Someone's Anki collection, made into topics, ideas and memories. It works in turns of a few seconds, each picking up where the last one stopped. */
import { newId } from '../../env.ts';
import { glyphsFor } from '../../db/glyph.ts';
import { unasked } from '../../models/meter.ts';
import type { Cell } from '../sqlite.ts';
import { contents } from '../zip.ts';
import { breathe, roomFor, type Hand, type Plan } from '../hand.ts';
import { returned, Rows, STRIDE } from '../made.ts';
import { among, fit, pieces, pour } from '../many.ts';
import { pictures, Wants, type Media as Wanted } from '../pictures.ts';
import { lose, reviewed } from '../tally.ts';
import { topicsFor } from '../topics.ts';
import { Collection, Log, mediaBytes, openPackage, spill, type Media, type Package } from './collection.ts';
import { shelve } from './decks.ts';
import { remember, type Life } from './history.ts';
import { convert, sides, type Look } from './note.ts';
import { unpaste } from './pasted.ts';
import { FEW, which } from './which.ts';

export interface AnkiPlan extends Plan { /** Deck → its topic, section and place. */ decks: Record<string, [string, string, number]>; keep: Record<string, number>; /** The last note dealt with. */ note: number; /** Minutes a day they gave Anki lately. */ pace: number; /** Note type and card → the fields that answer it, as far as that was found out. */ answers?: Record<string, string[]>; /** The model did not answer, so it is not asked again. */ alone?: boolean }
/** So many notes at a time, or so much text. */
const CHUNK = 1000, HEAVY = 3_000_000, KINDS = 200, SPARE = 'From Anki';
const text = (c: Cell | undefined) => (typeof c === 'string' ? c : c instanceof Uint8Array ? new TextDecoder().decode(c) : c === null || c === undefined ? '' : String(c));
const JUDGED = `'{"outcome":"' || json_extract(value,'$[4]') || '","parts":[],"note":"","by":"you","sure":true,"ms":0}'`;

export async function bringAnki(h: Hand<AnkiPlan>): Promise<boolean> {
  const { plan, tally, ctx, b } = h, zip = await contents(h.file), pack = await openPackage(h.file, zip), spilt = `import/${b.id}/collection`, find = (name: string) => { const m = pack.media.get(name) ?? [...pack.media.values()].find((x) => x.name.slice(0, 200) === name); return m && wanted(h, m); };
  if (!plan.phase) { await h.say('Opening your collection'); plan.phase = 'decks'; }
  if (plan.phase === 'media') return pictures(h, find);
  const c = await Collection.open(await spill(ctx.env.FILES, h.file, pack, spilt));
  if (plan.phase === 'decks') { await decks(h, c); plan.phase = 'notes'; plan.note = 0; await h.say('Reading your notes', 0, c.cards.notes); }

  const log = await Log.read(c);
  if (!plan.pace) plan.pace = log.pace(plan.now);
  let held: Raw[] = [], weight = 0;
  const flush = async () => { weight = 0; if (!held.length) return; const last = held.at(-1)!.id; b.done += held.length; b.doing = `Bringing your notes, ${b.done.toLocaleString('en-US')} of ${b.of.toLocaleString('en-US')}`; const s = await chunk(h, c, log, pack, held); plan.note = last; held = []; await h.save(s); };
  for await (const rows of c.db.rows('notes', ['id', 'guid', 'mid', 'tags', 'flds'])) {
    for (const r of rows) { const id = Number(r[0]); if (id <= plan.note || !c.cards.of(id).length) continue; held.push({ id, guid: text(r[1]) || String(id), type: Number(r[2]), tags: text(r[3]).trim(), fields: text(r[4]).split('\x1f') }); weight += String(r[4]).length; if (held.length >= CHUNK || weight > HEAVY) { await flush(); if (h.late) return false; } }
  }
  await flush(); plan.phase = 'media'; await h.say(tally.pictures ? 'Adding pictures and sounds' : 'Putting it in order', 0, tally.pictures);
  await ctx.env.FILES.delete(spilt); return h.late ? false : pictures(h, find);
}
const wanted = (h: Hand, m: Media): Wanted => ({ name: m.name, size: m.size, packed: m.entry.packed, mark: m.sha1 || `${m.name} ${m.entry.sum} ${m.size}`, bytes: async (most) => (await mediaBytes(h.file, m, most)) ?? new Uint8Array() });

/** Where every deck goes. A deck is a topic, its subdecks are sections. */
async function decks(h: Hand<AnkiPlan>, c: Collection): Promise<void> {
  roomFor(h.plan, c.cards.notes); const { plan, db } = h, held = new Map<number, number>(), wants = new Map<number, Map<number, number>>(), started = new Set<number>();
  for (const x of c.cards) { held.set(x.deck, (held.get(x.deck) ?? 0) + 1); if (x.type) started.add(x.deck); if (x.want) { const w = wants.get(x.deck) ?? new Map<number, number>(); w.set(x.want, (w.get(x.want) ?? 0) + 1); wants.set(x.deck, w); } }
  const shelves = shelve(c.decks, held, SPARE); plan.decks = {}; plan.keep = {};
  if (plan.into) {
    const t = await db.prepare('SELECT keep FROM topic WHERE id=?').bind(plan.into).first<{ keep: number }>(), base = (await db.prepare('SELECT COALESCE(MAX(position),0) n FROM idea WHERE topic=? AND deleted_at=0').bind(plan.into).first<number>('n')) ?? 0; let n = Math.ceil(base / STRIDE) + 1;
    for (const s of shelves) for (const d of s.decks) plan.decks[d.id] = [plan.into, (shelves.length > 1 ? [s.title, d.section] : [d.section]).filter(Boolean).join(' · '), n++]; plan.keep[plan.into] = t?.keep ?? 0.9; await h.save([]); return;
  }
  // How well they asked Anki to keep it, by the count of cards that say so.
  const wish = (ids: number[]) => { const votes = new Map<number, number>(); for (const d of ids) for (const [w, k] of wants.get(d) ?? []) votes.set(w, (votes.get(w) ?? 0) + k); return Math.min(0.97, Math.max(0.7, [...votes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0.9)); };
  const list = shelves.map((s) => ({ origin: `anki:${s.path.join('::')}`, title: s.title, keep: wish(s.decks.map((d) => d.id)), begun: s.decks.some((d) => started.has(d.id)) })), ids = await topicsFor(h, list);
  shelves.forEach((s, i) => { plan.keep[ids[i]!] = list[i]!.keep; for (const d of s.decks) plan.decks[d.id] = [ids[i]!, d.section, d.order]; }); await h.save([]);
}

interface Raw { id: number; guid: string; type: number; tags: string; fields: string[] }
interface Here { id: string; origin: string; topic: string; deleted_at: number; raw: string | null; newest: number | null; since: number | null }

/** The note word for word, or as much of it as one row can hold. */
const ROOM = 800_000, asItWas = (n: Raw, type: string) => JSON.stringify([n.guid, type, n.tags, n.fields.map((f) => fit(f, ROOM / n.fields.length))]);

/** Ask once about each way of asking that is new in these notes and turns up more than one field. Several hundred notes may hang on each answer, and a few of them show it. */
async function learnAnswers({ ctx, plan }: Hand<AnkiPlan>, c: Collection, notes: Raw[]): Promise<void> {
  const known = (plan.answers ??= {}), some = new Map<string, { type: string; shown: NonNullable<ReturnType<typeof sides>>[] }>(); if (plan.alone || !ctx.env.OPENROUTER_API_KEY) return;
  for (const n of notes) for (const i of c.cards.of(n.id)) {
    const { ord } = c.cards.get(i), key = `${n.type}:${ord}`, type = c.types.get(n.type); if (!type || known[key]) continue;
    const s = some.get(key) ?? { type: type.name, shown: [] }; if (s.shown.length >= FEW) continue;
    const it = sides(type, n.fields.map((f) => f.slice(0, 2000)), ord); if (it && it.adds.length > 1) { s.shown.push(it); some.set(key, s); }
  }
  const ask = [...some].slice(0, Math.max(0, KINDS - Object.keys(known).length)); if (!ask.length || (await unasked(ctx)) < 20_000) return;
  await Promise.all(Array.from({ length: 6 }, async () => { for (let a; !plan.alone && (a = ask.shift());) try { known[a[0]] = await which(ctx, a[1].type, a[1].shown); } catch { plan.alone = true; } }));
}

async function chunk(h: Hand<AnkiPlan>, c: Collection, log: Log, pack: Package, notes: Raw[]): Promise<D1PreparedStatement[]> {
  const { plan, tally, db, owner, ctx } = h, now = plan.now, origin = (guid: string) => `anki:${guid}`, cardsOf = (n: Raw) => c.cards.of(n.id).map((i) => ({ card: c.cards.get(i), seen: log.of(i) }));
  await learnAnswers(h, c, notes);
  const pictured = new Map((await among<{ origin: string; title: string; read_at: number }>(db, 'SELECT origin, title, read_at FROM covered WHERE owner=?2 AND origin IN (SELECT value FROM json_each(?1))', notes.map((n) => origin(n.guid)), owner)).map((x) => [x.origin, x]));
  const origins = notes.flatMap((n) => { const o = origin(n.guid); return pictured.get(o)?.read_at ? cardsOf(n).map(({ card }) => `${o}#${card.ord}`) : [o]; }), here = new Map((await among<Here>(db, `SELECT i.id, i.origin, i.topic, i.deleted_at, o.raw, (SELECT MAX(at) FROM answer a WHERE a.idea=i.id AND a.via='import') newest, (SELECT MAX(at) FROM answer a WHERE a.idea=i.id AND a.via<>'import') since
    FROM idea i LEFT JOIN original o ON o.idea=i.id WHERE i.owner=?2 AND i.origin IN (SELECT value FROM json_each(?1))`, origins, owner)).map((x) => [x.origin, x]));
  const made = new Rows(owner, now), wants = new Wants(h), memories: unknown[][] = [], answers: unknown[][] = [], originals: unknown[][] = [], covered: unknown[][] = [], again: unknown[][] = [], seen = new Set<string>(), outs = await h.takenOut(), back: string[] = [];
  const pending: { id: string; topic: string; m: ReturnType<typeof convert>; opt: { section: string; position: number; origin: string; taught: number; born: number; archived: boolean } }[] = [];
  const say = (life: Life, idea: string, asked: Map<number, string>, after = 0, counts = true) => { let n = 0; for (const a of life.answers) { if (a.at <= after) continue; reviewed(tally, a.at); answers.push([h.id('a'), idea, asked.get(a.card) ?? '', a.at, a.outcome, counts && a.counts ? 1 : 0, a.took]); n++; } return n; };
  const pasted = new Map<string, Wanted>(), media = (name: string) => { const m = pack.media.get(name); return m ? wanted(h, m) : pasted.get(name); };
  const kept = async (look: Look | null): Promise<Look | null> => (!look || look.src.startsWith('say:') ? look : { ...look, src: `media/file/${await wants.file(media(look.src)!)}` });

  /** They went on in Anki for a while. What they did there counts, unless they have answered it here since. */
  let theirs: Map<string, { id: string; origin: string }[]> | undefined;
  const goOn = async (was: Here, cards: ReturnType<typeof cardsOf>, life: Life) => {
    const fresh = life.answers.filter((a) => a.at > (was.newest ?? 0)); if (!fresh.length) return;
    theirs ??= Map.groupBy(await among<{ id: string; idea: string; origin: string }>(db, `SELECT id, idea, origin FROM question WHERE idea IN (SELECT value FROM json_each(?1)) AND origin LIKE 'anki:%'`, [...here.values()].map((x) => x.id)), (q) => q.idea);
    const newer = fresh.at(-1)!.at > (was.since ?? 0), asked = new Map((theirs.get(was.id) ?? []).map((q) => [cards.find(({ card }) => q.origin === `anki:${card.id}`)?.card.ord ?? -1, q.id]));
    tally.newer += say(life, was.id, asked, was.newest ?? 0, newer); if (newer && life.memory) memories.push(memory(was.id, owner, life));
  };

  for (const [i, n] of notes.entries()) {
    if (i % 25 === 24) await breathe(); tally.notes++; n.fields = await unpaste(n.fields, pasted, (what) => lose(tally, 'format', what || 'A picture in the text'));
    const type = c.types.get(n.type), cards = cardsOf(n), was = here.get(origin(n.guid)), picture = pictured.get(origin(n.guid)), raw = asItWas(n, type?.name ?? ''), named = () => n.fields[0]?.replace(/<[^>]*>/g, ' ') ?? '';
    if (seen.has(n.guid)) { tally.already++; continue; } seen.add(n.guid);
    const [topic, section, order] = plan.decks[cards[0]!.card.deck] ?? Object.values(plan.decks)[0]!, id = was?.id ?? h.id('i'), keep = plan.keep[topic] ?? 0.9, life = remember(id, cards, c.born, keep, ctx.tz, now);
    // Each covered part is an idea of its own: knowing one is not knowing its neighbour.
    const parts = () => cards.map((x) => ({ x, life: remember(`${id} ${x.card.ord}`, [x], c.born, keep, ctx.tz, now) })), written = () => JSON.stringify(parts().map(({ x, life }) => ({ card: x.card.ord, id: x.card.id, life: brief(life) })));
    if (picture) {
      if (!picture.read_at) { again.push([origin(n.guid), written(), h.b.id]); lose(tally, 'covered', picture.title); continue; }
      for (const { x, life } of parts()) { const one = here.get(`${origin(n.guid)}#${x.card.ord}`); if (one && !one.deleted_at) { tally.already++; await goOn(one, [x], life); } } continue;
    }
    if (was) {
      if (was.deleted_at) { if (!outs.has(was.deleted_at)) { lose(tally, 'removed', named()); continue; } back.push(was.id); tally.back++; h.adds(was.id, was.topic); }
      tally.already++; if (was.raw && was.raw !== raw) lose(tally, 'changed', named()); await goOn(was, cards, life); continue;
    }
    if (!type) { lose(tally, 'template', named(), cards.length); continue; }
    const m = convert(type, n.fields, cards.map(({ card }) => card.ord), (name) => !!media(name), (ord) => plan.answers?.[`${n.type}:${ord}`]); for (const l of m.lost) lose(tally, l.why, l.what);
    const born = n.id > 1.1e12 && n.id < now ? n.id : now, last = Math.max(0, ...life.answers.map((a) => a.at)), first = cards[0]!.card, position = order * STRIDE + (first.type ? Math.min(499_999, h.b.done) : 500_000 + Math.min(499_999, Math.max(0, first.due)));
    if (m.covered) {
      // The parts wait, with their histories, until someone asks for the picture to be read.
      const file = media(m.covered.picture); if (!file) { lose(tally, 'missing', m.covered.picture); continue; }
      covered.push([h.id('q'), owner, topic, h.b.id, origin(n.guid), await wants.file(file), m.title, m.text, section, position, m.covered.shapes, written(), raw, now]); lose(tally, 'covered', m.title); continue;
    }
    if (!m.questions.length) continue;
    pending.push({ id, topic, m, opt: { section, position, origin: origin(n.guid), taught: life.taught, born, archived: life.allAway } }); const asked = new Map<number, string>();
    for (const q of m.questions) {
      const { card } = cards.find((x) => x.card.ord === q.card)!, past = life.answers.filter((a) => a.card === q.card), qid = h.id('q'); asked.set(q.card, qid);
      made.question(qid, id, q, { origin: `anki:${card.id}`, look: await kept(q.media), after: await kept(q.after), retired: life.away.has(q.card) && !life.allAway, born,
        asked: past.length, askedAt: q.card === life.next ? past.at(-1)?.at ?? 0 : past.length ? Math.max(past.at(-1)!.at, 1) : last ? now : 0 });
    }
    for (const f of m.media) { const x = media(f); if (x) await wants.attach(id, x); else lose(tally, 'missing', f); }
    originals.push([id, owner, raw]); if (n.tags) tally.tagged++;
    if (life.memory) memories.push(memory(id, owner, life));
    if (life.allAway) tally.away++;
    tally.ideas++; tally.questions += m.questions.length; tally.reviews += say(life, id, asked); h.adds(id, topic);
  }
  if (pending.length) {
    const tids = [...new Set(pending.map((p) => p.topic))];
    const titles = new Map((await among<{ id: string; title: string }>(db, 'SELECT id, title FROM topic WHERE owner=?2 AND id IN (SELECT value FROM json_each(?1))', tids, owner)).map((t) => [t.id, t.title]));
    for (const [tid, group] of Map.groupBy(pending, (p) => p.topic)) {
      const glyphs = glyphsFor(group.map((p) => ({ kind: p.m.kind, title: p.m.title, claim: p.m.claim, said: p.m.said ?? p.m.title })), titles.get(tid) ?? '');
      group.forEach((p, k) => { if (p.m.kind !== 'line') p.m.glyph = glyphs[k]!; made.idea(p.id, p.topic, p.m, p.opt); });
    }
  }
  return [
    ...returned(db, back), ...await made.writes(db), ...past(db, owner, answers.sort((x, y) => (x[3] as number) - (y[3] as number))), ...remembered(db, memories), ...pour(db, 'original', ['idea', 'owner', 'raw'], originals), ...(await wants.writes()),
    ...pour(db, 'covered', ['id', 'owner', 'topic', 'brought', 'origin', 'file', 'title', 'note', 'section', 'position', 'shapes', 'cards', 'raw', 'at'], covered),
    ...pieces(again).map((p) => db.prepare(`UPDATE covered SET cards=json_extract(j.value,'$[1]'), brought=json_extract(j.value,'$[2]') FROM json_each(?1) j WHERE covered.owner=?2 AND covered.origin=json_extract(j.value,'$[0]')`).bind(p, owner)),
  ];
}
/** One part's history, small enough to keep until its picture is read. */
export type Brief = { memory: Life['memory']; taught: number; away: boolean; answers: [at: number, outcome: string, counts: 0 | 1, took: number][] };
const brief = (l: Life): Brief => ({ memory: l.memory, taught: l.taught, away: l.allAway, answers: l.answers.map((a) => [a.at, a.outcome, a.counts ? 1 : 0, a.took]) });

const memory = (idea: string, owner: number, { memory: m }: Pick<Life, 'memory'>) => [idea, owner, m!.s, m!.f, m!.d, m!.state, m!.step, m!.at, m!.due, m!.reps, m!.lapses, m!.misses, m!.solid ? 1 : 0, m!.rung];
const remembered = (db: D1Database, rows: unknown[][]) => pour(db, 'memory', ['idea', 'owner', 's', 'f', 'd', 'state', 'step', 'at', 'due', 'reps', 'lapses', 'misses', 'solid', 'rung'], rows, 'OR REPLACE');
/** Reviews as answers. What was asked is the question's own words, looked up as the row goes in rather than sent along three hundred thousand times. */
const past = (db: D1Database, owner: number, rows: unknown[][]) => pour(db, 'answer', ['id', 'idea', 'question', 'at', 'outcome', 'counts', 'took', 'owner', 'asked', 'reply', 'judged', 'via', 'key'], rows, 'OR IGNORE',
  { owner: String(owner), asked: `COALESCE((SELECT json_object('prompt', substr(q.prompt,1,120)) FROM question q WHERE q.id=json_extract(value,'$[2]')),'{}')`, reply: `'{}'`, judged: JUDGED, via: `'import'`, key: `'anki:' || json_extract(value,'$[3]')` });
/** What someone knew about ideas that were made from their cards only now. */
export const recalled = (db: D1Database, owner: number, list: { idea: string; question: string; life: Brief }[]): D1PreparedStatement[] => [
  ...past(db, owner, list.flatMap(({ idea, question, life }) => life.answers.map(([at, outcome, counts, took]) => [newId('a'), idea, question, at, outcome, counts, took]))),
  ...remembered(db, list.flatMap(({ idea, life }) => (life.memory ? [memory(idea, owner, life)] : []))),
];
