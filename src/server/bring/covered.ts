/**
 * Pictures from Anki with their labels covered. What is under a patch is only in the picture, so each waited, with the history of every part,
 * until someone asked for it to be read. One look by a model reads all the patches of one picture.
 */
import { z } from 'zod';
import type { Body, Part } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { glyphFor } from '../db/rows.ts';
import { json, newId, type Ctx } from '../env.ts';
import { AMERICAN } from '../make/ask.ts';
import { sizeOf } from '../make/read/type.ts';
import { dataUrl, write } from '../models/openrouter.ts';
import { recalled, type Brief } from './anki/bring.ts';
import { sniff } from './file.ts';
import type { Hand, Plan } from './hand.ts';
import { Rows } from './made.ts';
import { pour } from './many.ts';
import { lose, reviewed } from './tally.ts';

export interface CoveredPlan extends Plan { /** The import they came with. */ from: string; /** Every topic something went into. */ topics: string[]; /** Topics that had nothing in them until now, and when they were put out of sight. */ shown: Record<string, number> }
interface Row { id: string; topic: string; origin: string; file: string; title: string; note: string; section: string; position: number; shapes: string; cards: string; raw: string; at: number; read_at: number; size: number; hidden: number }
/** Left, top, right and bottom, in shares of the picture. */
export type Box = [number, number, number, number];
export interface Patch { /** The card that asks about it, from 0. */ card: number; boxes: Box[] }

/** About what one picture costs to read, in millionths of a dollar. */
const PRICE = 6_000;
/** The largest picture that can be sent to be looked at. */
const MOST = 10_000_000;
/** Everything ever made from a picture has the picture's origin and a number after it. */
const MADE = `EXISTS(SELECT 1 FROM idea i WHERE i.owner=c.owner AND i.origin>c.origin||'#' AND i.origin<c.origin||'$'`;
/** A picture waits until it has been read, and again once what was read has been taken out. A topic of nothing but such pictures is out of sight until then. */
const WAITS = `(t.deleted_at=0 OR t.deleted_at=c.at) AND (c.read_at=0 OR (${MADE}) AND NOT ${MADE} AND i.deleted_at=0)))`;
/** Of the pictures that came with an import: how many can be read, and how many there is nothing of in the library. */
export async function left(ctx: Ctx, brought: string): Promise<{ waits: number; without: number; micros: number }> {
  const r = await ctx.db.prepare(`SELECT COALESCE(SUM(${WAITS}),0) waits, COALESCE(SUM(NOT ${MADE} AND i.deleted_at=0)),0) without FROM covered c JOIN topic t ON t.id=c.topic WHERE c.brought=? AND c.owner=?`).bind(brought, ctx.owner).first<{ waits: number; without: number }>(); return { waits: r?.waits ?? 0, without: r?.without ?? 0, micros: (r?.waits ?? 0) * PRICE };
}

/** What covers what, in Anki's own words: `{{c1::image-occlusion:rect:left=.23:top=.32:width=.2:height=.1}}`. Several shapes with one number are one card. */
export function patches(shapes: string): Patch[] {
  const by = new Map<number, Box[]>();
  for (const [, numbers, kind, rest] of shapes.matchAll(/\{\{c([\d,]+)::\s*image-occlusion:(\w+):((?:\\[^]|[^\\}]|\}(?!\}))*)\}\}/gi)) {
    const v = new Map(rest!.split(/(?<!\\):/).map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const; })), n = (k: string) => Number(v.get(k) ?? NaN), l = n('left'), t = n('top'); let box: Box | null = null;
    if (kind === 'rect') box = [l, t, l + n('width'), t + n('height')];
    else if (kind === 'ellipse') box = [l, t, l + n('rx') * 2, t + n('ry') * 2];
    else if (kind === 'polygon') { const p = (v.get('points') ?? '').trim().split(/\s+/).map((x) => x.split(',').map(Number)), xs = p.map((x) => x[0]!), ys = p.map((x) => x[1]!); if (p.length > 2) box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
    if (!box || box.some((x) => !Number.isFinite(x))) continue; box = box.map((x) => Math.min(1, Math.max(0, x))) as Box; if (box[2] - box[0] < 0.002 || box[3] - box[1] < 0.002) continue;
    for (const c of numbers!.split(',').map(Number)) if (c > 0) by.set(c, [...(by.get(c) ?? []), box]);
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([c, boxes]) => ({ card: c - 1, boxes }));
}

const UNDER = `Someone learns from a picture with patches laid over parts of it, and says what is under each one. You see the picture without its patches, and are told where each patch goes. Say what each one hides. Write in the language of the words in the picture. ${AMERICAN}
- title: what the picture shows, 2 to 6 words. Keep the one they gave it, if they gave it one that says so.
- asks: the question for what is under one patch, with {n} where its number goes: "What is number {n}?"
- patches: one for each number you are given.
  - name: the words printed under that patch, exactly as printed. When it hides a part of the drawing and no words, what that part is called. "" when you cannot tell.
  - also: other names that are exactly as right, such as an abbreviation or the everyday word. Usually none.
  - where: the question that has someone point to it on the picture: "Where is the crater?"
  - claim: one plain sentence saying what it is or does, worth knowing by itself. "" unless you are certain.
  - place: true only when it is a real place on Earth.
Boxes are [left, top, right, bottom] in thousandths of the picture.`;
const Under = z.object({ title: z.string(), asks: z.string(), patches: z.array(z.object({ n: z.number().int(), name: z.string(), also: z.array(z.string()), where: z.string(), claim: z.string(), place: z.boolean() })) });

/** Read what waits, a few pictures at a time. */
export async function readCovered(h: Hand<CoveredPlan>): Promise<boolean> {
  const { db, owner, plan, b } = h, list = () => db.prepare(`SELECT c.*, f.size, t.deleted_at hidden FROM covered c JOIN topic t ON t.id=c.topic JOIN file f ON f.id=c.file WHERE c.brought=? AND c.owner=? AND c.read_at<>? AND ${WAITS} ORDER BY c.position, c.id LIMIT 4`).bind(plan.from, owner, plan.now).all<Row>().then((r) => r.results);
  if (!plan.phase) { Object.assign(plan, { phase: 'pictures', shown: {}, topics: [] }); await h.say('Looking at your pictures', 0, (await left(h.ctx, plan.from)).waits); }
  for (let some = await list(); some.length; some = await list()) {
    // Each is held several times over while it is sent, so large ones go alone. One that fails costs only itself.
    let room = 6_000_000; const went = await Promise.allSettled(some.filter((r, i) => (room -= r.size) > 0 || !i).map(async (r) => {
      const writes = r.read_at ? await back(h, r) : await read(h, r); if (!plan.topics.includes(r.topic)) plan.topics.push(r.topic); if (r.hidden && !plan.shown[r.topic]) { plan.shown[r.topic] = r.hidden; plan.made.push(r.topic); }
      b.done++; b.doing = `Reading your pictures, ${b.done.toLocaleString('en-US')} of ${b.of.toLocaleString('en-US')}`;
      await h.save([...writes, db.prepare('UPDATE topic SET deleted_at=0 WHERE id=? AND owner=? AND deleted_at=?').bind(r.topic, owner, r.at), db.prepare('UPDATE covered SET read_at=? WHERE id=?').bind(plan.now, r.id)]);
    })), bad = went.find((w) => w.status === 'rejected'); if (bad) throw bad.reason;
    if (h.late) return false;
  }
  return true;
}
/** Read before, then taken out again. What was read is still known. */
async function back(h: Hand<CoveredPlan>, r: Row): Promise<D1PreparedStatement[]> {
  const ids = (await h.db.prepare(`SELECT id FROM idea WHERE owner=?1 AND origin>?2||'#' AND origin<?2||'$'`).bind(h.owner, r.origin).all<{ id: string }>()).results.map((i) => i.id); h.tally.ideas += ids.length; h.plan.added.push(...ids);
  return [h.db.prepare('UPDATE idea SET deleted_at=0, updated_at=? WHERE owner=? AND id IN (SELECT value FROM json_each(?))').bind(h.plan.now, h.owner, JSON.stringify(ids))];
}

async function read(h: Hand<CoveredPlan>, r: Row): Promise<D1PreparedStatement[]> {
  const { ctx, db, owner, plan, tally } = h, now = plan.now, held = await ctx.env.FILES.get(`files/${r.file}`), bytes = held && new Uint8Array(await held.arrayBuffer()), all = patches(r.shapes), cards = json<{ card: number; id: number; life: Brief }[]>(r.cards, []), type = bytes ? sniff(bytes) : '', size = bytes && sizeOf(bytes);
  if (!bytes || !size || bytes.length > MOST || !all.length || !/^image\/(?:png|jpeg|gif|webp)$/.test(type)) { lose(tally, 'unread', r.title); return []; }
  const seen = await write(ctx, 'read', UNDER, [{ type: 'image_url', image_url: { url: dataUrl(type, bytes) } }, { type: 'text', text: JSON.stringify({ called: r.title, ...(r.note ? { written_with_it: r.note.slice(0, 2000) } : {}), patches: all.map((p, i) => ({ n: i + 1, boxes: p.boxes.map((x) => x.map((v) => Math.round(v * 1000))) })) }) }], Under, { name: 'patches' });
  const on = await cover(ctx, r.file, type, bytes, size, all), made = new Rows(owner, now), title = seen.title.trim() || r.title, asks = seen.asks.includes('{n}') ? seen.asks.trim() : 'What is number {n}?', attached: unknown[][] = [], originals: unknown[][] = [], lives: Parameters<typeof recalled>[2] = [];
  for (const [i, p] of all.entries()) {
    const u = seen.patches.find((x) => x.n === i + 1), name = u?.name.trim().slice(0, 200) ?? '', card = cards.find((c) => c.card === p.card); if (!card) continue;
    if (!name) { lose(tally, 'nameless', `${title}, number ${i + 1}`); continue; }
    const id = newId('i'), { life } = card, kind = u!.place ? 'place' : 'fact', claim = u!.claim.trim() || `${title}: ${name}`, parts: Part[] = [{ says: name, core: true }], reviews = life.answers.length;
    made.idea(id, r.topic, { title: name, claim: claim.slice(0, 400), text: '', kind, glyph: glyphFor(kind, name) }, { section: r.section, position: r.position + i / 1000, origin: `${r.origin}#${p.card}`, taught: life.taught, archived: life.away });
    const put = (prompt: string, body: Body, rung: number, asked: number) => { const q = newId('q'); made.question(q, id, { rung, prompt, answer: name, parts, why: u!.claim.trim(), body }, { origin: `anki:${card.id}`, look: { kind: 'image', src: `media/file/${on}`, alt: title }, after: { kind: 'image', src: `media/file/${r.file}`, alt: title }, asked, askedAt: life.answers.at(-1)?.[0] ?? 0 }); return q; };
    const said = put(asks.replace('{n}', String(i + 1)), { kind: 'recall', accept: [...new Set(u!.also.map((a) => a.trim()).filter((a) => a && a !== name))].slice(0, 6), long: false }, 3, reviews), near = within(p, all);
    // Pointing is only fair where one patch cannot be taken for another.
    if (near && u!.where.trim()) made.question(newId('q'), id, { rung: 2, prompt: u!.where.trim(), answer: name, parts, why: u!.claim.trim(), body: { kind: 'place', on, at: middle(p.boxes[0]!), within: near, name, shape: '' } }, { origin: `anki:${card.id}` });
    attached.push([id, r.file, owner]); if (r.raw) originals.push([id, owner, r.raw]); lives.push({ idea: id, question: said, life });
    for (const a of life.answers) reviewed(tally, a[0]); tally.ideas++; tally.questions += near && u!.where.trim() ? 2 : 1; tally.reviews += reviews; if (life.away) tally.away++; plan.added.push(id);
  }
  tally.media++;
  return [...await made.writes(db), ...recalled(db, owner, lives), ...pour(db, 'original', ['idea', 'owner', 'raw'], originals), ...pour(db, 'attached', ['idea', 'file', 'owner'], attached)];
}

const middle = ([l, t, r, b]: Box): [number, number] => [(l + r) / 2, (t + b) / 2];
/** How far from its middle still means this patch and no other: half way to the nearest. 0 when they are too close together to point at. */
function within(p: Patch, all: Patch[]): number {
  if (p.boxes.length > 1) return 0; const [x, y] = middle(p.boxes[0]!), near = Math.min(...all.filter((o) => o !== p).flatMap((o) => o.boxes.map((q) => { const [a, c] = middle(q); return Math.hypot(a - x, c - y); })), 0.28) / 2;
  return near >= 0.035 ? Math.round(near * 1000) / 1000 : 0;
}

/**
 * The same picture with numbered patches where Anki had them. It is a drawing of ours around the picture, holding nothing but numbers and the picture's own bytes,
 * kept where only our own drawings are: files under `covers/` are the only ones ever sent as a drawing. scry/in.ts knows this shape and takes no other.
 */
async function cover(ctx: Ctx, file: string, type: string, bytes: Uint8Array, { width: w, height: h }: { width: number; height: number }, all: Patch[]): Promise<string> {
  const id = 'f_c' + file.slice(2), big = Math.max(w, h), line = Math.max(1, Math.round(big / 700)), at = (n: number, side: number) => Math.round(n * side);
  const shapes = all.flatMap((p, i) => p.boxes.map(([l, t, r, b]) => {
    const wide = Math.max(1, at(r - l, w)), tall = Math.max(1, at(b - t, h)), size = Math.round(Math.min(big / 14, Math.max(big / 55, Math.min(tall * 0.72, wide * 0.7))));
    return `<rect x="${at(l, w)}" y="${at(t, h)}" width="${wide}" height="${tall}" rx="${Math.round(Math.min(wide, tall) * 0.16)}"/><text x="${at((l + r) / 2, w)}" y="${Math.round(at((t + b) / 2, h) + size * 0.36)}" font-size="${size}" fill="#1c1c1e" stroke="none">${i + 1}</text>`;
  })).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" href="${dataUrl(type, bytes)}"/><g fill="#d9d9d9" stroke="#8f8f8f" stroke-width="${line}" font-family="sans-serif" font-weight="600" text-anchor="middle">${shapes}</g></svg>`;
  await ctx.env.FILES.put(`covers/${id}`, svg); await insert(ctx.db, 'file', { id, owner: ctx.owner, name: 'covered', type: 'image/svg+xml', size: svg.length, created_at: Date.now() }, 'OR IGNORE').run(); return id;
}
