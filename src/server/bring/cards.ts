/** Notes, rows and question files, written into the library. Each becomes an idea that nobody has been asked about yet, exactly as it was written. */
import { SAID } from '../make/cut.ts';
import { reciting } from '../make/heart.ts';
import { sameId } from './file.ts';
import { roomFor, type Hand, type Plan } from './hand.ts';
import { library, type Choices, type Library } from './library.ts';
import { returned, Rows, STRIDE } from './made.ts';
import { among, pour, parts } from './many.ts';
import type { Group, Item } from './notes.ts';
import { named } from './folder.ts';
import { pictures, Wants } from './pictures.ts';
import { lose } from './tally.ts';
import { topicsFor } from './topics.ts';
import { contents } from './zip.ts';

export interface CardsPlan extends Plan, Choices { topics: string[]; at: number }
const CHUNK = 200;
/** What to ask of a line someone is learning by heart. */
export const SAY = SAID;
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** An idea with its place: which topic it goes in, and where it came from. */
interface Placed { group: number; item: Item; origin: string; n: number }
/** Where each comes from, so that the same file twice is brought once. A long question is known by its hash. */
async function placed(lib: Library): Promise<Placed[]> {
  const out: Placed[] = [];
  for (const [g, group] of lib.groups.entries()) { const scope = (await sameId('t', 0, group.key)).slice(2); for (const [n, item] of (group.verse ? lines(group) : group.items).entries()) out.push({ group: g, item, n, origin: `notes:${scope}:${(await sameId('i', 0, item.key)).slice(2)}` }); }
  return out;
}
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'], blank = { ref: [], needs: [], like: [], cites: [], lost: [], media: [], covered: null };
const lines = ({ verse }: Group): Item[] => { const { all } = verse!, parts = all.at(-1)!.part + 1; return all.map((u, n) => ({ ...blank, title: `${SAY.line} ${n + 1}`, claim: u.text, text: u.text, kind: 'line' as const, glyph: String(n + 1), questions: [], key: `${n} ${u.text}`, section: parts > 1 ? ROMAN[u.part] ?? String(u.part + 1) : '' })); };

export async function bringCards(h: Hand<CardsPlan>): Promise<boolean> {
  const { plan, tally, db, owner, b } = h, zip = b.kind === 'folder' && (await contents(h.file)).size > 0, lib = await library(h.file, b.name, zip, plan), find = (name: string) => lib.media.get(named(name)), all = await placed(lib);
  if (!plan.phase) {
    roomFor(plan, all.length); tally.lost = lib.left.lost; plan.topics = plan.into ? lib.groups.map(() => plan.into!) : await topicsFor(h, lib.groups.map((g) => ({ origin: `notes:${g.key}`.slice(0, 300), title: g.title, kind: g.kind })));
    plan.phase = 'notes'; plan.at = 0; await h.say('Bringing your notes', 0, all.length);
  }
  if (plan.phase === 'notes') {
    const base = plan.into ? Math.ceil(((await db.prepare('SELECT COALESCE(MAX(position),0) n FROM idea WHERE topic=? AND deleted_at=0 AND updated_at<>?').bind(plan.into, plan.now).first<number>('n')) ?? 0) / STRIDE) + 1 : 0;
    while (plan.at < all.length) { const some = all.slice(plan.at, plan.at + CHUNK), s = await chunk(h, lib, some, all, base); plan.at += some.length; b.done = plan.at; b.doing = `Bringing your notes, ${b.done.toLocaleString('en-US')} of ${b.of.toLocaleString('en-US')}`; await h.save(s); if (h.late && plan.at < all.length) return false; }
    await h.save([...(await ties(h, all)), ...(await pages(h, lib))]); plan.phase = 'media'; await h.say(tally.pictures ? 'Adding pictures and sounds' : 'Putting it in order', 0, tally.pictures);
  }
  return pictures(h, find);
}

async function chunk(h: Hand<CardsPlan>, lib: Library, some: Placed[], all: Placed[], base: number): Promise<D1PreparedStatement[]> {
  const { db, owner, plan, tally } = h, now = plan.now, outs = await h.takenOut(), back: string[] = [], here = new Map((await among<{ id: string; origin: string; topic: string; deleted_at: number }>(db, 'SELECT id, origin, topic, deleted_at FROM idea WHERE owner=?2 AND origin IN (SELECT value FROM json_each(?1))', some.map((x) => x.origin), owner)).map((x) => [x.origin, x]));
  const made = new Rows(owner, now), wants = new Wants(h), sources = new Map<string, unknown[]>(), cites: unknown[][] = [], recited = new Map<number, string[]>();
  /** Every line of a text to know by heart, by its name: a line is asked for together with those before it. */
  const linesOf = async (group: number) => { const had = recited.get(group); if (had) return had; const ids = await Promise.all(all.filter((x) => x.group === group).map((x) => sameId('i', owner, `${plan.topics[group]!} ${x.origin}`))); recited.set(group, ids); return ids; };
  for (const { group, item, origin, n } of some) {
    const was = here.get(origin); if (was) { if (was.deleted_at && !outs.has(was.deleted_at)) { lose(tally, 'removed', item.title); continue; } tally.already++; if (was.deleted_at) { back.push(was.id); tally.back++; h.adds(was.id, was.topic); } continue; }
    const topic = plan.topics[group]!, g = lib.groups[group]!, id = g.verse ? (await linesOf(group))[n]! : h.id('i');
    let asked = item.questions; for (const l of item.lost) lose(tally, l.why, l.what);
    if (g.verse) asked = reciting(g.verse.all, n, (await linesOf(group)).slice(0, n + 1), g.verse.verse, SAY).map((d) => ({ ...d, card: 0, media: null, after: null }));
    made.idea(id, topic, item, { section: (plan.into && lib.groups.length > 1 ? [g.title, item.section].filter(Boolean).join(' · ') : item.section).slice(0, 120), position: (base + group) * STRIDE + n, origin });
    const kept = async (look: (typeof asked)[number]['media']) => { const m = look && lib.media.get(named(look.src)); return look && m ? { ...look, src: `media/file/${await wants.file(m)}` } : look?.src.startsWith('say:') ? look : null; };
    for (const q of asked) made.question(h.id('q'), id, q, { origin, look: await kept(q.media), after: await kept(q.after) });
    for (const f of item.media) { const m = lib.media.get(named(f)); if (m) await wants.attach(id, m); else lose(tally, 'missing', f); }
    for (const c of item.cites) { const s = await sameId('s', owner, 'notes ' + plain(c.title)); sources.set(s, [s, owner, topic, 'text', c.title.slice(0, 300), `notes:${plain(c.title)}`.slice(0, 300), now]); cites.push([id, s, c.quote]); }
    tally.notes++; tally.ideas++; tally.questions += asked.length; h.adds(id, topic);
  }
  return [...returned(db, back), ...await made.writes(db), ...pour(db, 'source', ['id', 'owner', 'topic', 'kind', 'title', 'origin', 'added_at'], [...sources.values()]), ...pour(db, 'cite', ['idea', 'source', 'quote'], cites), ...(await wants.writes())];
}

/** What needs what, by the names the files use for each other. A ring of needs would leave none of them ever learned, so the link that closes one is left out. */
async function ties(h: Hand<CardsPlan>, all: Placed[]): Promise<D1PreparedStatement[]> {
  if (!all.some(({ item }) => item.needs.length || item.like.length)) return [];
  const ids = new Map((await among<{ id: string; origin: string }>(h.db, 'SELECT id, origin FROM idea WHERE owner=?2 AND deleted_at=0 AND origin IN (SELECT value FROM json_each(?1))', all.map((x) => x.origin), h.owner)).map((x) => [x.origin, x.id])), by = new Map<string, string>(), needs = new Map<string, string[]>(), rows: unknown[][] = [];
  for (const { item, origin } of all) { const id = ids.get(origin); if (id) for (const name of [item.title, ...item.ref]) if (!by.has(plain(name))) by.set(plain(name), id); }
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => from === to || (!seen.has(from) && !!seen.add(from) && (needs.get(from) ?? []).some((x) => reaches(x, to, seen)));
  for (const { item, origin } of all) {
    const a = ids.get(origin); if (!a) continue;
    for (const name of new Set(item.needs)) { const b = by.get(plain(name)); if (b && b !== a && !reaches(b, a)) { needs.set(a, [...(needs.get(a) ?? []), b]); rows.push([h.owner, a, b, 'needs', 'you', h.plan.now]); } }
    for (const name of new Set(item.like)) { const b = by.get(plain(name)); if (b && b !== a) rows.push([h.owner, ...[a, b].sort(), 'like', 'you', h.plan.now]); }
  }
  return pour(h.db, 'link', ['owner', 'a', 'b', 'how', 'made_by', 'created_at'], rows);
}

/** Prose is kept as something to learn from. Nothing is made of it until someone asks. */
async function pages(h: Hand<CardsPlan>, lib: Library): Promise<D1PreparedStatement[]> {
  const { db, owner, plan, tally } = h, whole = lib.pages.flatMap((p) => parts(p.text).map((text, n) => ({ ...p, text, title: n ? `${p.title}, part ${n + 1}` : p.title, key: n ? `${p.key} part ${n + 1}` : p.key }))),
    rows = await Promise.all(whole.map(async (p) => { const what = `page ${lib.title} ${p.key}`; return [await sameId('s', owner, what), owner, 'text', p.title.slice(0, 300), p.section.slice(0, 300), p.text, `page:${(await sameId('s', 0, what)).slice(2)}`, plan.now]; })); if (!rows.length) return [];
  const had = new Set((await among<{ origin: string }>(db, 'SELECT origin FROM source WHERE owner=?2 AND origin IN (SELECT value FROM json_each(?1))', rows.map((r) => r[6]), owner)).map((x) => x.origin)); tally.sources += rows.filter((r) => !had.has(r[6] as string)).length;
  return [...pour(db, 'source', ['id', 'owner', 'kind', 'title', 'note', 'text', 'origin', 'added_at'], rows), ...rows.filter((r) => had.has(r[6] as string)).map((r) => db.prepare('UPDATE source SET text=?, title=?, deleted_at=0 WHERE owner=? AND origin=? AND text<>?').bind(r[5], r[3], owner, r[6], r[5]))];
}
