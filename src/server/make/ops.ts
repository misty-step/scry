import { z } from 'zod';
import { INKS, type Did } from '../../shared/types.ts';
import { Changes } from '../db/changes.ts';
import type { TopicRow } from '../db/rows.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { op } from '../ops/define.ts';
import { reopen, start } from './jobs.ts';
import { fillIn } from './place.ts';
import { amid, called, linksIn, youtube } from './read/given.ts';
import { unescaped } from './read/page.ts';
import { recut as cutAgain, type Recut } from './recut.ts';

const short = (words: string) => { const line = words.trim().split('\n')[0]!.trim(), s = line.length > 64 ? line.slice(0, 64).replace(/\s+\S*$/, '') + '…' : line; return s.charAt(0).toUpperCase() + s.slice(1); };
interface FileRow { id: string; name: string; type: string }
/** What to call something until it has been read: their words, or what its address or file name says it is. */
export function titleFrom(wish: string, files: FileRow[] = []): string {
  const { links, rest } = linksIn(wish); if (rest) return short(rest);
  if (links[0]) {
    if (youtube(links[0])) return 'A video';
    try { const u = new URL(links[0]), last = unescaped(u.pathname.split('/').filter(Boolean).at(-1) ?? '').replace(/\.\w{2,5}$/, '').replace(/[-_+\s]+/g, ' ').trim(); return /\p{L}{4}/u.test(last) ? short(last) : u.hostname.replace(/^www\./, ''); } catch { return 'A page'; }
  }
  const [f] = files; return f ? called(f.name) || ({ image: 'A photo', audio: 'A recording', video: 'A video' }[f.type.split('/')[0]!] ?? 'A document') : short(wish);
}

async function filesOf(ctx: Ctx, ids: string[]): Promise<FileRow[]> {
  if (!ids.length) return [];
  const { results } = await ctx.db.prepare(`SELECT id, name, type FROM file WHERE owner=? AND id IN (${ids.map(() => '?').join(',')})`).bind(ctx.owner, ...ids).all<FileRow>();
  if (results.length < new Set(ids).size) throw new Fault('not_found', 'One of those files is not here.', 'Send it to POST /api/v2/files first, then give the ID that comes back.');
  return ids.map((id) => results.find((f) => f.id === id)!);
}
const topicOf = async (ctx: Ctx, id: string) => { const t = await ctx.db.prepare('SELECT * FROM topic WHERE id=? AND owner=? AND deleted_at=0').bind(id, ctx.owner).first<TopicRow>(); if (!t) throw new Fault('not_found', 'There is no such topic.', 'Call `library` to see what there is.'); return t; };

const add = op({
  name: 'add', summary: 'Say what you want to know. Scry makes the lessons, questions and pictures.', reach: 'core', writes: true,
  detail: 'Give the person’s own words: a single word, a question, a subject, a pasted text, a link. Returns at once; ideas arrive over the next minute, so call `topic` to watch. With `topic` it adds what is missing to a topic they have; leave `wish` empty to simply go deeper.',
  input: z.object({ wish: z.string().trim().max(200_000).default(''), files: z.array(z.string()).max(12).default([]).describe('IDs from POST /api/v2/files: photos, PDFs, recordings'), topic: z.string().optional().describe('Add to this topic instead of making a new one'), title: z.string().trim().max(120).default('').describe('What to call the new topic. Left out, Scry names it'), start: z.boolean().default(false).describe('Learn this before anything already waiting') }).refine((v) => v.wish || v.files.length || v.topic, 'Say what you want to know, or attach something.'),
  async run(ctx, { wish, files: ids, topic, start: now, title: called }): Promise<{ topic: string; did: Did }> {
    const files = await filesOf(ctx, ids), given = files.length ? { files: files.map((f) => f.id) } : {}, { links, rest } = linksIn(wish), doing = files.length ? 'Opening the file' : links.length && !amid(links, rest) ? 'Opening the page' : 'Reading what you said';
    if (topic) {
      const t = await topicOf(ctx, topic), did = await new Changes(ctx, 'add').commit(`Adding to “${t.title}”`, t.id);
      await ctx.db.prepare(`UPDATE topic SET note='', state=CASE WHEN state='failed' THEN 'making' ELSE state END, updated_at=? WHERE id=?`).bind(ctx.now, t.id).run();
      await start(ctx, 'outline', t.id, { ...given, more: wish, event: did.event }, 1, wish || files.length ? doing : 'Seeing what is missing');
      return { topic: t.id, did };
    }
    const last = await ctx.db.prepare('SELECT COALESCE(MAX(position),0) top, COALESCE(MIN(position),0) low, COUNT(*) n FROM topic WHERE owner=? AND deleted_at=0').bind(ctx.owner).first<{ top: number; low: number; n: number }>();
    const id = newId('t'), title = called || titleFrom(wish, files);
    const did = await new Changes(ctx, 'add').insert('topic', { id, owner: ctx.owner, title, wish, state: 'making', ink: INKS[last!.n % INKS.length]!, position: now ? Math.min(-1, last!.low - 1) : last!.top + 1, made_by: ctx.actor === 'you' ? 'you' : ctx.actor, created_at: ctx.now, updated_at: ctx.now }).commit(`Added “${title}”`, id);
    await start(ctx, 'outline', id, { ...given, ...(called ? { called } : {}) }, 1, doing);
    return { topic: id, did };
  },
});

const retry = op({
  name: 'retry', summary: 'Try again to make a topic that stopped partway. It goes on from where it stopped.', reach: 'more', writes: true,
  detail: 'For a topic whose `state` is failed, or whose `note` says that some of it is missing. It also writes questions for ideas that have none.',
  input: z.object({ topic: z.string().describe('Topic ID, like t_8k2m4x1q0z') }),
  async run(ctx, { topic: id }): Promise<{ topic: string }> {
    const t = await topicOf(ctx, id), made = (await ctx.db.prepare('SELECT COUNT(*) n FROM idea WHERE topic=? AND deleted_at=0').bind(id).first<number>('n')) ?? 0;
    await ctx.db.prepare(`UPDATE topic SET note='', state=CASE WHEN state='failed' THEN 'making' ELSE state END, updated_at=? WHERE id=?`).bind(ctx.now, id).run();
    if (!(await reopen(ctx, id)) && !made) await start(ctx, 'outline', id, {}, 1, 'Reading what you said');
    if (made && t.kind !== 'text') await fillIn(ctx, id);
    return { topic: id };
  },
});

const redraw = op({
  name: 'redraw', summary: 'Make a new picture for an idea.', reach: 'more', writes: true,
  detail: 'Returns at once, and the new picture comes over the next minute. If none can be made the old one comes back, and `undo` brings it back too.',
  input: z.object({ idea: z.string().describe('Idea ID, like i_3f9x2abc7d'), scene: z.string().trim().max(400).default('').describe('What it should show. Left out, Scry thinks of something new.') }),
  async run(ctx, { idea, scene }): Promise<{ did: Did }> {
    const i = await ctx.db.prepare('SELECT id, title, topic, scene, picture FROM idea WHERE id=? AND owner=? AND deleted_at=0').bind(idea, ctx.owner).first<{ id: string; title: string; topic: string; scene: string; picture: string | null }>(); if (!i) throw new Fault('not_found', 'There is no such idea.');
    const did = await new Changes(ctx, 'redraw').update('idea', i.id, { picture: null, scene: scene || i.scene, updated_at: ctx.now }).commit(`Drawing “${i.title}” again`, i.id);
    await start(ctx, 'picture', i.topic, { ideas: [i.id], was: i.picture, ...(scene ? {} : { instead: i.scene }) }, 1, 'Drawing');
    return { did };
  },
});
const recut = op({
  name: 'recut', summary: 'Cut a text to know by heart into lines again, where someone saying it would breathe.', reach: 'more', writes: true,
  detail: 'For a topic of kind `text` whose lines break in odd places. Not a word of it changes, a poem keeps its poet’s lines, and what someone remembers stays with the line that has most of the words: no line comes out better known than it was. The short notes beside the lines are written again too, except those a person wrote. Leave `lines` out and Scry finds the places; send them to choose yourself. Comes back with how many `lines` there are now and `was` before, and without `did` when there was nothing to change. Call `topic` to see them; `undo` puts everything back.',
  input: z.object({ topic: z.string().describe('Topic ID, like t_8k2m4x1q0z'), lines: z.array(z.string().trim().min(1).max(1000)).min(1).max(400).optional().describe('The whole text, cut your way: every word, in order. 4 to 12 words a line, each a unit of sense, none ending on a word like “the” or “of”'), verse: z.boolean().default(false).describe('With `lines`: they are the lines of a poem, as its poet broke them') }),
  run: async (ctx, { topic, lines, verse }): Promise<Recut> => cutAgain(ctx, await topicOf(ctx, topic), lines && { lines, verse }),
});
export const ops = { add, retry, redraw, recut };
