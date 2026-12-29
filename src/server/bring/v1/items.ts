/** Adding, changing and putting away cards for the first version's tools. Everything goes through the new library, with an undo of its own. */
import { sameId } from '../file.ts';
import { INKS } from '../../../shared/ink.ts';
import { run } from '../../app.ts';
import { Changes, insert } from '../../db/changes.ts';
import { glyphsFor, inUse, makeRoom } from '../../db/glyph.ts';
import { newId, type Ctx } from '../../env.ts';
import { remember } from '../../talk/alike.ts';
import { cardOf, heldUntil, numbered, outline, type Card, type Spot } from './cards.ts';
import { ARCHIVED } from './old.ts';
import { named, web, written } from './take.ts';

type Who = Ctx & { writes: boolean };
export interface New { question: string; answer: string; idea: string; exact?: boolean; summary?: string; relatedTags?: string[]; relatedIdeas?: string[]; source?: string }

const plain = (s: string) => s.trim().toLowerCase();
const quoted = (s: string) => `“${s.length > 60 ? s.slice(0, 58).trimEnd() + '…' : s}”`;

/** Topics by name, as these tools know them: the oldest one of that name, or a new one. */
async function shelf(ctx: Ctx, c: Changes) {
  const { list, at } = await outline(ctx), known = new Map<string, Spot>(), last = new Map<string, number>(); let made = 0;
  for (const p of list.toSorted((a, b) => b.id - a.id)) known.set(plain(p.title), at.get(p.id)!);
  const first = await ctx.db.prepare('SELECT COALESCE(MAX(position),0) n FROM topic WHERE owner=? AND deleted_at=0').bind(ctx.owner).first<number>('n') ?? 0;
  return {
    find(title: string, about = ''): Spot {
      const had = known.get(plain(title)); if (had) return had;
      const id = newId('t'), spot: Spot = { topic: id, section: '', near: [] }, n = ++made; known.set(plain(title), spot);
      c.insert('topic', { id, owner: ctx.owner, title, about, kind: 'subject', state: 'learning', position: first + n, ink: INKS[(first + n) % INKS.length]!, made_by: ctx.actor, created_at: ctx.now + n, updated_at: ctx.now }); return spot;
    },
    async next(spot: Spot): Promise<number> {
      const key = `${spot.topic} ${spot.section}`; if (!last.has(key)) last.set(key, await ctx.db.prepare('SELECT COALESCE(MAX(position),-1) n FROM idea WHERE topic=? AND (?2=\'\' OR section=?2)').bind(spot.topic, spot.section).first<number>('n') ?? -1);
      const n = last.get(key)! + 1; last.set(key, n); return n;
    },
  };
}

/** Up to fifty new cards, waiting to be asked. Returns their numbers. */
export async function add(ctx: Who, items: New[], source = ''): Promise<number[]> {
  const { db, owner, now } = ctx, c = new Changes(ctx, 'write_idea'), topics = await shelf(ctx, c), ids: string[] = [], ties: [string, string][] = [];
  const prepared = items.map((i, n) => ({ i, n, spot: topics.find(i.idea, i.summary), m: written({ prompt: i.question, answer: i.answer, exact: Number(!!i.exact) }, '', i.idea) }));
  for (const group of Map.groupBy(prepared, (x) => x.spot.topic).values()) {
    const glyphs = glyphsFor(group.map((x) => ({ kind: x.m.kind, title: x.m.title, claim: x.m.claim })), group[0]!.i.idea, await inUse(db, owner, group[0]!.spot.topic));
    group.forEach((x, k) => { x.m.glyph = glyphs[k]!; });
  }
  for (const { i, n, spot, m } of prepared) {
    const q = m.questions[0]!, id = newId('i'), at = now + n, from = i.source ?? source;
    c.insert('idea', { id, owner, topic: spot.topic, title: m.title, claim: m.claim, text: m.text, kind: m.kind, glyph: m.glyph, auto_glyph: 1, section: spot.section, position: await topics.next(spot), made_by: ctx.actor, created_at: at, updated_at: at });
    c.insert('question', { id: newId('q'), owner, idea: id, kind: q.body.kind, rung: q.rung, prompt: q.prompt, body: JSON.stringify(q.body), answer: q.answer, parts: JSON.stringify(q.parts), why: q.why, made_by: ctx.actor, created_at: at, updated_at: at });
    if (from || i.relatedTags?.length) c.also(insert(db, 'original', { idea: id, owner, raw: JSON.stringify({ card: { source: from }, tags: (i.relatedTags ?? []).map(plain) }) }));
    if (web(from)) { const sid = await sameId('s', owner, `v1:from:${from}`); c.also(insert(db, 'source', { id: sid, owner, topic: null, ...named(from), origin: `v1:from:${sid}`, added_at: now }, 'OR IGNORE')).also(insert(db, 'cite', { idea: id, source: sid, quote: '', place: '' }, 'OR IGNORE')); }
    for (const other of i.relatedIdeas ?? []) ties.push([i.idea, other]); ids.push(id);
  }
  await c.commit(items.length === 1 ? `Added ${quoted(items[0]!.question)} to “${items[0]!.idea}”` : `Added ${items.length} ideas`, ids[0]!); ctx.later(remember(ctx, ids)); await numbered(ctx);
  if (ties.length) await tie(ctx, ties);
  const numbers = new Map((await db.prepare(`SELECT id, n FROM v1_number WHERE kind='card' AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{ id: string; n: number }>()).results.map((r) => [r.id, r.n])); return ids.map((id) => numbers.get(id)!);
}
/** Two topics said to go together. */
async function tie(ctx: Ctx, pairs: [string, string][]) {
  const { list, at } = await outline(ctx), byName = new Map(list.toReversed().map((p) => [plain(p.title), p.id])), near = new Map<number, Set<number>>(), of = (n: number) => near.get(n) ?? near.set(n, new Set(at.get(n)!.near)).get(n)!;
  for (const [a, b] of pairs) { const x = byName.get(plain(a)), y = byName.get(plain(b)); if (x && y && x !== y) { of(x).add(y); of(y).add(x); } }
  if (near.size) await ctx.db.batch([...near].map(([n, set]) => ctx.db.prepare(`UPDATE v1_number SET near=? WHERE kind='topic' AND n=? AND owner=?`).bind(JSON.stringify([...set]), n, ctx.owner)));
}

/** New words for a card. What was only worked out from the old ones, its title and what it says, follows. */
export async function change(ctx: Who, c: Card, set: Partial<Pick<New, 'question' | 'answer' | 'exact' | 'idea'>>): Promise<void> {
  const { owner, now } = ctx, all = new Changes(ctx, 'edit'), words = set.question !== undefined || set.answer !== undefined || set.exact !== undefined, i = (await ctx.db.prepare('SELECT topic, title, claim, text, kind, glyph, auto_glyph FROM idea WHERE id=? AND owner=?').bind(c.id, owner).first<{ title: string; claim: string; text: string; kind: string; topic: string; glyph: string; auto_glyph: number }>())!;
  const topics = set.idea && plain(set.idea) !== plain(c.section || c.deck) ? await shelf(ctx, all) : null;
  const to = topics && set.idea ? topics.find(set.idea) : null;
  if (words && i.kind === 'line' && set.exact !== false) {
    // A line of a text: whatever quotes it has to follow.
    if (set.answer !== undefined && set.answer !== c.answer) await run(ctx, 'edit', { id: c.id, claim: set.answer });
    if (set.question !== undefined && set.question !== c.prompt && c.question) await run(ctx, 'edit', { id: c.question, prompt: set.question });
  } else if (words || (to && i.auto_glyph && i.kind !== 'line')) {
    const topic = set.idea ?? c.deck, was = written({ prompt: c.prompt, answer: c.answer, exact: Number(c.exact) }, '', topic), m = written({ prompt: set.question ?? c.prompt, answer: set.answer ?? c.answer, exact: Number(set.exact ?? c.exact) }, '', topic), q = m.questions[0]!;
    const asked = { kind: q.body.kind, prompt: q.prompt, body: JSON.stringify(q.body), answer: q.answer, parts: JSON.stringify(q.parts), updated_at: now }, follows = Object.fromEntries((['title', 'claim', 'text'] as const).filter((k) => i[k] === was[k] && m[k] !== was[k]).map((k) => [k, m[k]]));
    if (i.auto_glyph && i.kind !== 'line' && (to || follows.title || (i.kind === 'number' && follows.claim))) {
      follows.glyph = (await inUse(ctx.db, owner, to?.topic ?? i.topic, c.id)).take(m.glyph, m.title);
    }
    if (words) {
      if (c.question) all.update('question', c.question, asked); else all.insert('question', { id: newId('q'), owner, idea: c.id, rung: q.rung, why: '', made_by: ctx.actor, created_at: now, ...asked });
    }
    if (Object.keys(follows).length) all.update('idea', c.id, { ...follows, updated_at: now });
  }
  if (to && to.topic !== i.topic) {
    if (!i.auto_glyph && i.glyph) await makeRoom(ctx, all, to.topic, [i.glyph], c.id);
    if (i.auto_glyph && i.kind === 'line') all.update('idea', c.id, { glyph: (await inUse(ctx.db, owner, to.topic)).take(i.glyph, i.title) });
  }
  if (topics && to) all.update('idea', c.id, { topic: to.topic, section: to.section, position: await topics.next(to), updated_at: now });
  if (all.size) await all.commit(`Changed ${quoted(set.question ?? c.prompt)}`, c.id);
}

/** Put some off until a moment, put them away for good, or bring them back. What they remember is not touched, so every step can be taken back. Returns how each one was. */
export async function putOff(ctx: Ctx, list: { id: number; until: number }[]): Promise<{ id: number; until: number }[]> {
  const { db, owner, now } = ctx; await numbered(ctx);
  const till = new Map(list.map((x) => [x.id, x.until])), cards = (await db.prepare(`SELECT v.n, v.until, v.was, i.id, i.title, i.archived_at, COALESCE(m.reps,0) reps, m.due FROM v1_number v JOIN idea i ON i.id=v.id JOIN topic t ON t.id=i.topic LEFT JOIN memory m ON m.idea=i.id WHERE v.kind='card' AND v.owner=? AND i.deleted_at=0 AND t.deleted_at=0 AND v.n IN (SELECT value FROM json_each(?)) ORDER BY v.n`)
    .bind(owner, JSON.stringify([...till.keys()])).all<Pick<Card, 'n' | 'until' | 'was' | 'id' | 'title' | 'archived_at' | 'reps' | 'due'>>()).results; if (!cards.length) return [];
  const rows = JSON.stringify(cards.map((c) => { const to = till.get(c.n)!, away = to >= ARCHIVED, held = heldUntil({ ...c, archived_at: 0 }), was = c.reps ? (held ? c.was : c.due) : 0, until = away ? held : to; return [c.n, c.id, until, was, c.reps ? Math.max(was, until * 1000) : 0, away ? c.archived_at || now : 0]; }));
  const away = cards.every((c) => till.get(c.n)! >= ARCHIVED), back = cards.every((c) => till.get(c.n)! * 1000 <= now), what = cards.length > 1 ? `${cards.length} ideas` : quoted(cards[0]!.title);
  await db.batch([
    db.prepare(`UPDATE v1_number SET until=j.value->>2, was=j.value->>3 FROM json_each(?) j WHERE kind='card' AND n=j.value->>0 AND owner=?`).bind(rows, owner),
    db.prepare(`UPDATE memory SET due=j.value->>4 FROM json_each(?) j WHERE memory.idea=j.value->>1 AND memory.owner=? AND memory.reps>0`).bind(rows, owner),
    db.prepare(`UPDATE idea SET archived_at=j.value->>5 FROM json_each(?) j WHERE idea.id=j.value->>1 AND idea.owner=?`).bind(rows, owner),
    db.prepare('INSERT INTO event(owner,at,actor,op,ref,say,undo) VALUES(?,?,?,?,?,?,?)').bind(owner, now, ctx.actor, away ? 'archive' : back ? 'restore' : 'snooze', cards[0]!.id, `${away ? 'Put away' : back ? 'Brought back' : 'Put off'} ${what}`, ''),
  ]);
  return cards.map((c) => ({ id: c.n, until: heldUntil(c) }));
}

const MONTH = 30 * 86_400_000;
/** Bring one deleted card back, within thirty days. */
export async function undelete(ctx: Ctx, n: number): Promise<Card | null> {
  const row = await ctx.db.prepare(`SELECT i.id, i.title FROM v1_number v JOIN idea i ON i.id=v.id JOIN topic t ON t.id=i.topic WHERE v.kind='card' AND v.n=? AND v.owner=? AND i.deleted_at>? AND t.deleted_at=0`).bind(n, ctx.owner, ctx.now - MONTH).first<{ id: string; title: string }>();
  if (row) await new Changes(ctx, 'restore').update('idea', row.id, { deleted_at: 0 }).commit(`Brought back ${quoted(row.title)}`, row.id); return cardOf(ctx, n);
}
/** Delete a topic, or one part of it, with everything in it; or bring back what went with it. */
export async function topicGone(ctx: Who, n: number, back: boolean): Promise<boolean> {
  const { db, owner, now } = ctx, { at } = await outline(ctx), here = at.get(n); if (!back) {
    if (!here) return false; if (!here.section) { await run(ctx, 'remove', { ids: [here.topic] }); return true; }
    await db.batch([db.prepare('UPDATE idea SET deleted_at=? WHERE owner=? AND topic=? AND section=? AND deleted_at=0').bind(now, owner, here.topic, here.section), said(ctx, 'remove', here.topic, `Deleted “${here.section}”`)]); return true;
  }
  if (here) return false; const v = await db.prepare(`SELECT v.id, v.section, t.title, t.deleted_at gone FROM v1_number v JOIN topic t ON t.id=v.id WHERE v.kind='topic' AND v.n=? AND v.owner=?`).bind(n, owner).first<{ id: string; section: string; title: string; gone: number }>(); if (!v || (v.section && v.gone)) return false;
  const when = v.section ? await db.prepare('SELECT MAX(deleted_at) n FROM idea WHERE topic=? AND section=?').bind(v.id, v.section).first<number>('n') : v.gone; if (!when || when <= now - MONTH) return false;
  await db.batch([db.prepare(`UPDATE topic SET deleted_at=0 WHERE id=? AND owner=? AND deleted_at=?`).bind(v.id, owner, when), db.prepare(`UPDATE idea SET deleted_at=0 WHERE owner=?1 AND topic=?2 AND (?3='' OR section=?3) AND deleted_at=?4`).bind(owner, v.id, v.section, when), said(ctx, 'restore', v.id, `Brought back “${v.section || v.title}”`)]); return true;
}
const said = (ctx: Ctx, op: string, ref: string, say: string) => ctx.db.prepare('INSERT INTO event(owner,at,actor,op,ref,say,undo) VALUES(?,?,?,?,?,?,?)').bind(ctx.owner, ctx.now, ctx.actor, op, ref, say, '');
/** Pinned goes first. In the new library that is a place in the order. */
export async function pin(ctx: Ctx, n: number, pinned: boolean): Promise<void> {
  await ctx.db.batch([ctx.db.prepare(`UPDATE v1_number SET pinned=? WHERE kind='topic' AND n=? AND owner=?`).bind(Number(pinned), n, ctx.owner),
    ...(pinned ? [ctx.db.prepare(`UPDATE topic SET position=(SELECT MIN(position) FROM topic WHERE owner=?1)-1 WHERE owner=?1 AND id=(SELECT id FROM v1_number WHERE kind='topic' AND n=?2 AND section='')`).bind(ctx.owner, n)] : [])]);
}
