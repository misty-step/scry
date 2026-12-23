/** An export brought back: the same library, with every answer and every date. It may come home, or move in where somebody else's library already is. */
import list from '../../../starters/index.ts';
import type { LessonBody } from '../../../shared/types.ts';
import { json } from '../../env.ts';
import { cleaned } from '../../lesson/check.ts';
import { GRAINS } from '../../make/stipple.ts';
import { whole, words } from '../bytes.ts';
import { sniff } from '../file.ts';
import type { Hand, Plan } from '../hand.ts';
import { MARK } from '../inside.ts';
import { among, pour } from '../many.ts';
import { lose, reviewed } from '../tally.ts';
import { contents, unpack, type Entry } from '../zip.ts';
import { items } from './items.ts';
import { ANSWER, CITE, COVERED, EVENT, FILE, heard, HIGHLIGHT, ID, IDEA, LESSON, LINK, MEMORY, MET, moved, mover, PICTURE, PREFS, QUESTION, SAYS, SOURCE, TALK, TOPIC, type Field, type Move } from './shape.ts';

type Row = Record<string, unknown>;
type Named = Row & { id: string };
export interface ScryPlan extends Plan {
  /** How far into the file being read. */ at: number;
  /** The library's name when its IDs are taken here, so all of them are changed. */ move: string;
  /** Each topic in the file, and the one its ideas go in. */ goes: Record<string, string>;
}
const CHUNK = 100, ROOM = 3_000_000, HEAVY = 100_000_000, OWN = `EXISTS(SELECT 1 FROM idea i WHERE i.id=json_extract(value,'$[0]') AND i.owner=json_extract(value,'$[1]'))`;
const without = (fields: Field[], ...cols: string[]) => fields.filter((f) => !cols.includes(f.col)), columns = (fields: Field[]) => fields.map((f) => f.col), array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const good = (fields: Field[], rows: unknown[]) => rows.map((v) => heard(fields, v)).filter((r) => r !== null);
/** IDs inside an origin, as in `given:t_…:f_…`. */
const origins = (v: Row, to: Move | null) => { if (to && typeof v.origin === 'string') v.origin = v.origin.replace(/(?<=^|:)[a-z]_[0-9a-z]{4,40}(?=:|$)/g, to); };

export async function bringLibrary(h: Hand<ScryPlan>): Promise<boolean> {
  const { plan, b, owner } = h, zip = await contents(h.file), entry = (name: string) => zip.get(name), text = async (name: string, most = 64 << 20) => { const e = entry(name); return e ? words(await whole(unpack(h.file, e), most)) : ''; };
  if (!plan.phase) { await h.say('Opening your library'); await begin(h, zip, text); plan.phase = 'topics'; plan.at = 0; await h.save([]); }
  const change = plan.move ? await mover(owner, plan.move) : null, to: Move | null = change && ((id) => (SHIPPED.has(id) ? id : change(id))), read = (s: string): Row | null => { const v = json<Row | null>(s, null); if (!v || typeof v !== 'object') return null; const m = to ? moved(v, to) : v; origins(m, to); return m; };
  const rows = async (name: string) => json<unknown[]>(await text(`data/${name}.json`), []).flatMap((v) => (v && typeof v === 'object' ? [read(JSON.stringify(v))!] : []));
  if (plan.phase === 'topics') { await topics(h, await rows('topics')); await names(h, await rows('pictures'), await rows('files')); plan.phase = 'sources'; await h.save([]); }
  if (plan.phase === 'sources') { if (!(await through(h, entry('data/sources.json'), read, (some) => sources(h, some)))) return false; plan.phase = 'ideas'; plan.at = 0; await h.say('Bringing your ideas', 0, b.of); }
  if (plan.phase === 'ideas') { if (!(await through(h, entry('data/ideas.json'), read, (some) => ideas(h, some), 'Bringing your ideas'))) return false; plan.phase = 'ties'; plan.at = 0; await h.say('Putting it in order'); }
  if (plan.phase === 'ties') { if (!(await through(h, entry('data/ideas.json'), read, (some) => ties(h, some)))) return false; plan.phase = 'rest'; await h.save([]); }
  if (plan.phase === 'rest') { await rest(h, rows, json<Row>(await text('data/settings.json'), {})); plan.phase = 'media'; plan.at = 0; await h.save([]); }
  return media(h, zip, await rows('pictures'), await rows('files'), to);
}

/** Go on through a long list from where it stopped. What was made of each piece is saved with how far it got. */
async function through(h: Hand<ScryPlan>, e: Entry | undefined, read: (s: string) => Row | null, make: (some: Row[]) => Promise<D1PreparedStatement[]>, doing = ''): Promise<boolean> {
  const { plan, b } = h; if (!e) return true; let held: Row[] = [], size = 0, n = 0;
  const flush = async () => { const s = await make(held); plan.at += n; if (doing) { b.done = plan.at; b.doing = `${doing}, ${b.done.toLocaleString('en-US')} of ${b.of.toLocaleString('en-US')}`; } held = []; size = n = 0; await h.save(s); };
  for await (const s of items(unpack(h.file, e), plan.at)) { n++; const v = read(s); if (v) held.push(v); else lose(h.tally, 'unread', s.slice(0, 80)); size += s.length; if (n >= CHUNK || size > ROOM) { await flush(); if (h.late) return false; } }
  if (n) await flush(); return true;
}

/** Whether the IDs in it are free, or this person's own. If one is somebody else's, all of them get new ones. */
async function begin(h: Hand<ScryPlan>, zip: Map<string, Entry>, text: (name: string) => Promise<string>): Promise<void> {
  const { plan, b, db, owner } = h, mark = json<{ library?: string; ideas?: number }>(await text(MARK), {}); b.of = Number(mark.ideas) || 0; plan.goes = {}; plan.move = '';
  const taken = async (table: 'topic' | 'idea' | 'source' | 'file' | 'picture', ids: string[]) => ids.length > 0 && (await among(db, `SELECT 1 FROM "${table}" WHERE id IN (SELECT value FROM json_each(?1)) AND owner IS NOT ?2 LIMIT 1`, ids, owner)).length > 0;
  for (const [table, name] of [['topic', 'topics'], ['idea', 'ideas'], ['source', 'sources'], ['file', 'files'], ['picture', 'pictures']] as const) {
    const e = zip.get(`data/${name}.json`), ids: string[] = []; if (e) for await (const s of items(unpack(h.file, e))) { const id = /^\{\s*"id"\s*:\s*"([a-z]_[0-9a-z]+)"/.exec(s.slice(0, 80))?.[1] ?? json<Row>(s, {}).id; if (typeof id === 'string') ids.push(id); }
    if (await taken(table, ids)) { plan.move = String(mark.library || 'scry').slice(0, 64); return; }
  }
}

async function topics(h: Hand<ScryPlan>, rows: Row[]): Promise<void> {
  const { db, owner, plan, tally } = h, good = rows.flatMap((v) => { const r = heard(TOPIC, v) as Named | null; if (!r) lose(tally, 'unread', String(v.title ?? '')); return r ? [r] : []; });
  const old = await among<{ id: string; origin: string; deleted_at: number }>(db, `SELECT id, origin, deleted_at FROM topic WHERE owner=?2 AND (id IN (SELECT value->>0 FROM json_each(?1)) OR (origin<>'' AND origin IN (SELECT value->>1 FROM json_each(?1))))`, good.map((t) => [t.id, t.origin]), owner), fresh: Named[] = [], back: D1PreparedStatement[] = [];
  for (const t of good) {
    const was = old.find((o) => o.id === t.id) ?? old.find((o) => o.origin && o.origin === t.origin); plan.goes[t.id] = was?.id ?? t.id;
    if (was && !was.deleted_at) continue; plan.made.push(was?.id ?? t.id); tally.topics++;
    // Nothing is being made of it here. What there is of it can be learned.
    if (t.state === 'making') t.state = 'learning'; if (was) back.push(db.prepare('UPDATE topic SET deleted_at=0, archived_at=? WHERE id=?').bind(t.archived_at as number, was.id)); else fresh.push(t);
  }
  const own = without(TOPIC, 'roster', 'aimed', 'x', 'y'), pick = (...cols: string[]) => fresh.filter((t) => t[cols[0]!] !== null && t[cols[0]!] !== '').map((t) => [t.id, owner, ...cols.map((c) => t[c])]);
  await h.save([...pour(db, 'topic', ['owner', ...columns(own)], fresh.map((t) => [owner, ...own.map((f) => t[f.col])])), ...pour(db, 'roster', ['topic', 'owner', 'body'], pick('roster')), ...pour(db, 'aim', ['topic', 'owner', 'keep'], pick('aimed')), ...pour(db, 'seat', ['topic', 'owner', 'x', 'y'], pick('x', 'y')), ...back]);
}
/** Pictures that come with Scry are the same ones everywhere. */
const SHIPPED = new Map(list.flatMap((s) => s.pictures.map((x, n) => [x.id, [x.id, x.alt, `starter:${s.slug}/${n}`]] as [string, string[]])));
/** Rows for pictures and files, so that ideas can point to them. The files follow last. */
async function names(h: Hand<ScryPlan>, pictures: Row[], files: Row[]): Promise<void> {
  const { db, owner } = h, p = good(PICTURE, pictures), f = good(FILE, files);
  await h.save([...pour(db, 'picture', ['id', 'alt', 'files', 'created_at'], [...SHIPPED.values()], 'OR IGNORE', { created_at: '0' }), ...pour(db, 'picture', ['owner', 'files', ...columns(PICTURE)], p.map((r) => [owner, `pictures/${r.id}`, ...PICTURE.map((x) => r[x.col])])), ...pour(db, 'file', ['owner', 'size', ...columns(FILE)], f.map((r) => [owner, 0, ...FILE.map((x) => r[x.col])]))]);
}

async function sources(h: Hand<ScryPlan>, some: Row[]): Promise<D1PreparedStatement[]> {
  const { db, owner, plan, tally } = h, good = some.flatMap((v) => { const r = heard(SOURCE, v) as Named | null; if (!r) lose(tally, 'unread', String(v.title ?? '')); return r ? [{ r, v }] : []; });
  const had = new Map((await among<{ id: string; deleted_at: number }>(db, 'SELECT id, deleted_at FROM source WHERE owner=?2 AND id IN (SELECT value FROM json_each(?1))', good.map((g) => g.r.id), owner)).map((s) => [s.id, s.deleted_at])), marks: unknown[][] = [];
  for (const { r, v } of good) { r.topic = plan.goes[r.topic as string] ?? null; if (had.get(r.id) !== 0) tally.sources++; for (const x of array(v.highlights)) { const m = heard(HIGHLIGHT, x); if (m && had.get(r.id) !== 0) { marks.push([r.id, owner, ...HIGHLIGHT.map((f) => m[f.col])]); tally.newer++; } } }
  return [...pour(db, 'source', ['owner', ...columns(SOURCE)], good.map(({ r }) => [owner, ...SOURCE.map((f) => r[f.col])])), db.prepare('UPDATE source SET deleted_at=0 WHERE owner=?2 AND deleted_at>0 AND id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify([...had.keys()]), owner),
    ...pour(db, 'highlight', ['source', 'owner', ...columns(HIGHLIGHT)], marks, 'OR IGNORE', {}, `EXISTS(SELECT 1 FROM source s WHERE s.id=json_extract(value,'$[0]') AND s.owner=json_extract(value,'$[1]'))`)];
}

/** Ideas whole: with their questions, lessons, memory and answers, or not at all. */
async function ideas(h: Hand<ScryPlan>, some: Row[]): Promise<D1PreparedStatement[]> {
  const { db, owner, plan, tally } = h, good = some.flatMap((v) => { const r = heard(IDEA, v) as Named | null, topic = r && plan.goes[r.topic as string]; if (!r || !topic) { lose(tally, 'unread', String(v.title ?? '')); return []; } r.topic = topic; return [{ r, v }]; });
  const old = await among<{ id: string; origin: string; deleted_at: number }>(db, `SELECT id, origin, deleted_at FROM idea WHERE owner=?2 AND (id IN (SELECT value->>0 FROM json_each(?1)) OR (origin<>'' AND origin IN (SELECT value->>1 FROM json_each(?1))))`, good.map(({ r }) => [r.id, r.origin]), owner);
  const fresh = good.filter(({ r }) => { const was = old.find((o) => o.id === r.id) ?? old.find((o) => o.origin && o.origin === r.origin); if (was && (!was.deleted_at || was.id !== r.id)) { tally.already++; return false; } return true; });
  const own = without(IDEA, 'raw'), mind = without(MEMORY, 'held'), into = { idea: [] as unknown[][], question: [] as unknown[][], lesson: [] as unknown[][], memory: [] as unknown[][], base: [] as unknown[][], cite: [] as unknown[][], attached: [] as unknown[][], taught: [] as unknown[][], answer: [] as unknown[][], evidence: [] as unknown[][], original: [] as unknown[][] };
  // The first two values of every row are the idea it belongs to and whose it is: nothing goes in unless the idea is theirs.
  const rows = <T extends keyof typeof into>(table: T, fields: Field[], id: string, v: unknown, more: (r: Row) => unknown[] | null = () => []): number => { let n = 0; for (const x of array(v)) { const r = heard(fields, x), extra = r && more(r); if (r && extra) { into[table].push([id, owner, ...extra, ...fields.map((f) => r[f.col])]); n++; } else lose(tally, 'unread', `${table}: ${String((x as Row | null)?.prompt ?? (x as Row | null)?.id ?? '')}`); } return n; };
  for (const { r, v } of fresh) {
    const id = r.id; into.idea.push([owner, ...own.map((f) => r[f.col])]); if (r.raw) into.original.push([id, owner, r.raw]);
    const m = v.memory ? heard(MEMORY, v.memory) : null; if (m) { into.memory.push([id, owner, ...mind.map((f) => m[f.col])]); if (m.held) into.base.push([id, owner, m.held]); tally.kept++; }
    tally.questions += rows('question', QUESTION, id, v.questions, (q) => [json<{ kind: string }>(q.body as string, { kind: 'recall' }).kind]);
    tally.lessons += rows('lesson', LESSON, id, v.lessons, (l) => { const body = cleaned(json<LessonBody>(l.body as string, { kind: 'steps', steps: [] })); l.body = JSON.stringify(body); return [body.kind]; });
    rows('cite', CITE, id, v.cites); rows('taught', MET, id, v.met); for (const f of array(v.files)) if (typeof f === 'string' && ID.test(f)) into.attached.push([id, owner, f]);
    for (const a of array(v.answers)) { if (!rows('answer', ANSWER, id, [a])) continue; const x = a as Row, at = Date.parse(String(x.at)); tally.reviews++; reviewed(tally, at); for (const s of array(x.says)) { const e = heard(SAYS, s); if (e && e.idea === id) into.evidence.push([id, owner, x.id, at, x.question ?? '', x.tz ?? '', ...without(SAYS, 'idea').map((f) => e[f.col])]); } }
    tally.ideas++; if (!plan.made.includes(r.topic as string)) plan.added.push(id);
  }
  const put = (table: keyof typeof into, cols: string[], where = OWN, set: Record<string, string> = {}) => pour(db, table, table === 'idea' ? cols : ['idea', 'owner', ...cols], into[table], 'OR IGNORE', set, where), says = without(SAYS, 'idea');
  return [
    ...put('idea', ['owner', ...columns(own)], `EXISTS(SELECT 1 FROM topic t WHERE t.id=json_extract(value,'$[2]') AND t.owner=${owner})`, { picture: `(SELECT p.id FROM picture p WHERE p.id=json_extract(value,'$[${1 + own.findIndex((f) => f.col === 'picture')}]') AND (p.owner=${owner} OR p.owner IS NULL))` }),
    db.prepare('UPDATE idea SET deleted_at=0 WHERE owner=?2 AND deleted_at>0 AND id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(fresh.map(({ r }) => r.id)), owner),
    ...put('original', ['raw']), ...put('question', ['kind', ...columns(QUESTION)]), ...put('lesson', ['kind', ...columns(LESSON)]), ...put('memory', columns(mind)), ...put('base', ['held']), ...put('attached', ['file']), ...put('taught', columns(MET)), ...put('answer', columns(ANSWER)),
    // A citation has no owner of its own, so its source is looked at too.
    ...pour(db, 'cite', ['idea', ...columns(CITE)], into.cite.map(([id, , ...r]) => [id, ...r]), 'OR IGNORE', {}, `EXISTS(SELECT 1 FROM idea i WHERE i.id=json_extract(value,'$[0]') AND i.owner=${owner}) AND EXISTS(SELECT 1 FROM source s WHERE s.id=json_extract(value,'$[1]') AND s.owner=${owner})`),
    ...put('evidence', ['answer', 'at', 'question', 'tz', ...columns(says)], `${OWN} AND ${ANSWERED}`),
  ];
}
const ANSWERED = `EXISTS(SELECT 1 FROM answer a WHERE a.id=json_extract(value,'$[2]') AND a.owner=json_extract(value,'$[1]'))`;

/** What leans on what, once everything is there to lean on: links, and answers that say something about other ideas than their own. */
async function ties(h: Hand<ScryPlan>, some: Row[]): Promise<D1PreparedStatement[]> {
  const { db, owner } = h, links: unknown[][] = [], evidence: unknown[][] = [], says = without(SAYS, 'idea');
  for (const v of some) {
    for (const l of array(v.links)) { const r = heard(LINK, l); if (r && r.b !== v.id) links.push([v.id, owner, r.b, r.how, r.made_by, r.created_at]); }
    for (const a of array(v.answers) as Row[]) for (const s of array(a?.says)) { const e = heard(SAYS, s); if (e && e.idea !== v.id) evidence.push([e.idea, owner, a.id, Date.parse(String(a.at)), a.question ?? '', a.tz ?? '', ...says.map((f) => e[f.col])]); }
  }
  return [...pour(db, 'link', ['a', 'owner', 'b', 'how', 'made_by', 'created_at'], links, 'OR IGNORE', {}, `${OWN} AND EXISTS(SELECT 1 FROM idea i WHERE i.id=json_extract(value,'$[2]') AND i.owner=json_extract(value,'$[1]'))`),
    ...pour(db, 'evidence', ['idea', 'owner', 'answer', 'at', 'question', 'tz', ...columns(says)], evidence, 'OR IGNORE', {}, `${OWN} AND ${ANSWERED}`)];
}

async function rest(h: Hand<ScryPlan>, rows: (name: string) => Promise<Row[]>, settings: Row): Promise<void> {
  const { db, owner, plan } = h, put = (table: string, fields: Field[], list: Record<string, unknown>[], more: Record<string, unknown> = {}) => pour(db, table, ['owner', ...Object.keys(more), ...columns(fields)], list.map((r) => [owner, ...Object.values(more), ...fields.map((f) => r[f.col])]));
  const covered = (await rows('covered')).flatMap((v) => { const r = heard(COVERED, v), topic = r && plan.goes[r.topic as string]; return r && topic ? [{ ...r, topic }] : []; }), talk = good(TALK, await rows('talk')); for (const r of covered as Row[]) if (!r.read_at) lose(h.tally, 'covered', String(r.title));
  // Changes are remembered, but can no longer be undone one by one: what each would put back may not be the same here.
  const past = new Set((await db.prepare('SELECT at, op, say FROM event WHERE owner=?').bind(owner).all<{ at: number; op: string; say: string }>()).results.map((e) => `${e.at} ${e.op} ${e.say}`)), events = good(EVENT, await rows('history')).filter((e) => !past.has(`${e.at} ${e.op} ${e.say}`));
  const prefs = heard(PREFS, settings);
  await h.save([...put('covered', COVERED, covered, { brought: h.b.id }), ...put('talk', TALK, talk), ...put('event', EVENT, events), ...(prefs ? put('prefs', PREFS, [prefs]) : [])]);
}

/** Our own drawing around a photo whose labels are covered: numbers and the picture's own bytes, and nothing else at all. */
const N = '\\d{1,6}', A = '(?: (?:x|y|cx|cy|r|rx|ry|width|height|points|fill|stroke|stroke-width|font-size|font-family|font-weight|text-anchor|dominant-baseline|transform)="[a-zA-Z0-9 #.,()-]*")*';
const COVER = new RegExp(`^<svg xmlns="http://www\\.w3\\.org/2000/svg" width="${N}" height="${N}" viewBox="0 0 ${N} ${N}"><image width="${N}" height="${N}" href="data:image/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+"/><g${A}>(?:<(?:rect|ellipse|polygon)${A}/>|<text${A}>\\d{1,3}</text>)*</g></svg>$`);
/** The files themselves, a few at a time. */
async function media(h: Hand<ScryPlan>, zip: Map<string, Entry>, pictures: Row[], files: Row[], to: Move | null): Promise<boolean> {
  const { db, owner, plan, tally, ctx, b } = h, store = ctx.env.FILES, get = (e: Entry | undefined, most: number) => (e && e.size <= most ? whole(unpack(h.file, e), most).catch(() => null) : Promise.resolve(null));
  const drawings = [...zip.keys()].filter((n) => /^drawings\/a_[0-9a-z]+\.\w+$/.test(n)), all = [...files.map((f) => ({ f })), ...pictures.map((p) => ({ p })), ...drawings.map((d) => ({ d }))]; if (!plan.at) { b.of = all.length; b.done = 0; }
  const old = to ? new Map([...zip.keys()].flatMap((n) => { const id = /^pictures\/(p_[0-9a-z]+)\.png$/.exec(n)?.[1]; return id ? [[to(id), id] as const] : []; })) : null;
  while (plan.at < all.length) {
    const set: D1PreparedStatement[] = [], some = all.slice(plan.at, plan.at + 6);
    await Promise.all(some.map(async (x) => {
      if ('f' in x) {
        const id = String(x.f.id), path = String(x.f.path), e = /^files\/[\w.-]+$/.test(path) ? zip.get(path) : undefined; if (!(await db.prepare('SELECT 1 FROM file WHERE id=? AND owner=? AND size=0').bind(id, owner).first())) return;
        const drop = () => { lose(tally, 'missing', String(x.f.name ?? '')); set.push(db.prepare('DELETE FROM file WHERE id=? AND owner=? AND size=0').bind(id, owner)); }; if (!e || e.size > HEAVY || !e.size) return drop();
        if (e.size > 8 << 20) { const fixed = new FixedLengthStream(e.size), write = fixed.writable.getWriter(), fed = (async () => { for await (const c of unpack(h.file, e)) await write.write(c); await write.close(); })().catch((y: unknown) => write.abort(y).catch(() => undefined)); const kept = await store.put(`files/${id}`, fixed.readable).catch(() => null); await fed; if (!kept) return drop(); }
        else { const bytes = await get(e, 8 << 20); if (!bytes) return drop(); const ours = id.startsWith('f_') && sniff(bytes) === 'image/svg+xml' && COVER.test(words(bytes)); await store.put(`${ours ? 'covers' : 'files'}/${id}`, bytes as unknown as ArrayBuffer); }
        tally.files++; set.push(db.prepare('UPDATE file SET size=? WHERE id=? AND owner=?').bind(e.size, id, owner));
      } else if ('p' in x) {
        const id = String(x.p.id), was = old ? old.get(id) ?? id : id; if (!(await db.prepare('SELECT 1 FROM picture WHERE id=? AND owner=?').bind(id, owner).first()) || (await store.head(`pictures/${id}.ink`))) return;
        const [ink, glow, png] = await Promise.all([get(zip.get(`pictures/${was}.ink`), GRAINS * 6), get(zip.get(`pictures/${was}.glow`), GRAINS * 6), get(zip.get(`pictures/${was}.png`), 20 << 20)]), dots = (d: Uint8Array | null) => !!d?.length && d.length % 6 === 0;
        if (!dots(ink) || !dots(glow)) { lose(tally, 'missing', String(x.p.alt ?? '')); set.push(db.prepare('DELETE FROM picture WHERE id=? AND owner=?').bind(id, owner)); return; }
        await Promise.all([store.put(`pictures/${id}.ink`, ink as unknown as ArrayBuffer), store.put(`pictures/${id}.glow`, glow as unknown as ArrayBuffer), ...(png && sniff(png) === 'image/png' ? [store.put(`pictures/${id}.png`, png as unknown as ArrayBuffer, { httpMetadata: { contentType: 'image/png' } })] : [])]); tally.files++;
      } else {
        const was = /^drawings\/(a_[0-9a-z]+)/.exec(x.d)![1]!, id = to ? to(was) : was, bytes = await get(zip.get(x.d), 2 << 20), type = bytes ? sniff(bytes) : ''; if (!bytes || !/^image\/(png|jpeg|webp)$/.test(type) || !(await db.prepare('SELECT 1 FROM answer WHERE id=? AND owner=?').bind(id, owner).first())) return;
        let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); await store.put(`drawings/${id}`, `data:${type};base64,${btoa(s)}`);
      }
    }));
    plan.at += some.length; b.done = plan.at; b.doing = `Adding pictures and files, ${b.done.toLocaleString('en-US')} of ${b.of.toLocaleString('en-US')}`; await h.save(set); if (h.late && plan.at < all.length) return false;
  }
  return true;
}
