/** Topics that ship with Scry, finished: lessons, questions, pictures. Taking one has nothing made: only the small model that files ideas for search reads it, for a hundredth of a cent. */
import { z } from 'zod';
import type { Ink } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { glyphFor } from '../db/rows.ts';
import { Fault, type Ctx } from '../env.ts';
import { op } from '../ops/define.ts';
import list from '../../starters/index.ts';
import { writeTopic, type NewIdea, type NewTopic } from './write.ts';

/** In src/starters/<slug>.json. Pictures are numbered files in src/web/public/starters/<slug>/. */
export interface Starter extends Omit<NewTopic, 'start'> { slug: string; ink: Ink; pictures: { id: string; alt: string }[]; /** The title of the idea whose picture stands for the topic, when that is not the first one. */ cover?: string }

/** What stands for an idea before anyone has it: its picture, its country, or a letter. */
function drawnAs(i: NewIdea) {
  const on = i.questions.map((q) => q.body).find((b) => b?.kind === 'place' && b.on === 'world');
  return { id: i.picture ?? i.title, title: i.title, kind: i.kind, picture: i.picture ?? null, glyph: i.glyph || glyphFor(i.kind, i.title, i.claim), ...(on?.kind === 'place' && on.shape ? { where: { in: on.shape, at: on.at } } : {}) };
}

/** Pictures that belong to nobody, so everyone may see them. Their grains are part of the app, not of anyone's storage. */
async function share(ctx: Ctx, of: Starter[]) {
  const rows = of.flatMap((s) => s.pictures.map((p, n) => insert(ctx.db, 'picture', { id: p.id, owner: null, scene: '', alt: p.alt, files: `starter:${s.slug}/${n}`, created_at: 0 }, 'OR IGNORE')));
  if (rows.length) await ctx.db.batch(rows);
}

const starters = op({
  name: 'starters', summary: 'Finished topics anyone can start with at once.', reach: 'more', writes: false, free: true,
  detail: 'Good for someone who has nothing yet and cannot think of anything. Give the `slug` of the one they pick to `start_with`. `have: true` marks those they took already.',
  input: z.object({}),
  async run(ctx) {
    await share(ctx, list);
    const have = new Set((await ctx.db.prepare(`SELECT origin FROM topic WHERE owner=? AND deleted_at=0 AND origin LIKE 'starter:%'`).bind(ctx.owner).all<{ origin: string }>()).results.map((r) => r.origin.slice(8)));
    return { starters: list.map((s) => ({ slug: s.slug, title: s.title, about: s.about, kind: s.kind, ink: s.ink, ideas: s.ideas.length, have: have.has(s.slug), pictures: [...s.ideas].sort((a, b) => Number(b.title === s.cover) - Number(a.title === s.cover)).map(drawnAs) })) };
  },
});

const start_with = op({
  name: 'start_with', summary: 'Take one of the finished topics into the library.', reach: 'more', writes: true, free: true,
  detail: 'It is there at once, with its lessons, questions and pictures: call `study` next. Taking one they have already changes nothing.',
  input: z.object({ slug: z.string().describe('From `starters`, like blue-sky'), start: z.boolean().default(true).describe('Learn this before anything already waiting') }),
  async run(ctx, { slug, start }) {
    const s = list.find((x) => x.slug === slug); if (!s) throw new Fault('not_found', 'There is no such starter topic.', 'Call `starters` to see them.');
    const had = await ctx.db.prepare('SELECT id, deleted_at FROM topic WHERE owner=? AND origin=?').bind(ctx.owner, 'starter:' + slug).first<{ id: string; deleted_at: number }>();
    if (had && !had.deleted_at) return { topic: had.id, did: null };
    // It was thrown away. Begin again, beside what is left of it.
    if (had) await ctx.db.batch([ctx.db.prepare(`UPDATE topic SET origin='' WHERE id=?`).bind(had.id), ctx.db.prepare(`UPDATE idea SET origin='' WHERE owner=? AND origin>=? AND origin<?`).bind(ctx.owner, `starter:${slug}/`, `starter:${slug}0`)]);
    await share(ctx, [s]);
    const { topic, did } = await writeTopic(ctx, { ...s, start, ideas: s.ideas.map((i, n) => ({ ...i, origin: `starter:${slug}/${n}` })) }, { origin: 'starter:' + slug, make: false, by: 'scry' });
    return { topic, did };
  },
});
export const ops = { starters, start_with };
