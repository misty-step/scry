import { z } from 'zod';
import { nameIn, type Brought, type Earlier, type Inside } from '../../shared/bring.ts';
import { Curriculum } from '../../shared/overmind.ts';
import { syncOvermind } from './overmind.ts';
import { Fault } from '../env.ts';
import { op } from '../ops/define.ts';
import { left } from './covered.ts';
import { inside, preview } from './inside.ts';
import { begin } from './kinds.ts';
import { learnFrom, shelf, type Shelf } from './reading.ts';
import { connect, connected, connection, disconnect } from './readwise.ts';
import { earlier, receipt as receiptOf } from './receipt.ts';

const FIELD = z.enum(['question', 'answer', 'note', 'section', 'tags', 'none']);
const choices = {
  title: z.string().trim().max(120).optional().describe('What to call it. Left out, the file’s own name'),
  columns: z.array(FIELD).max(60).optional().describe('For rows: what each column is, in order. Left out, Scry works it out from the header and what is in them'),
  heading: z.boolean().optional().describe('For rows: whether the first line names the columns'),
};
const look = op({
  name: 'preview', summary: 'What is in a file, before bringing it in: how many questions, and three of them.', reach: 'more', writes: false, free: true,
  detail: 'kind "cards" has questions already, "prose" is something to learn from (give it to `add`), "anki" and "scry" come in whole.',
  input: z.object({ file: z.string(), ...choices }),
  run: (ctx, { file, ...how }): Promise<Inside> => preview(ctx, file, how),
});
const bring = op({
  name: 'import', summary: 'Bring in an Anki package, a CSV, Markdown or text file, a zipped folder of notes, or a Scry export.', reach: 'more', writes: true,
  detail: 'Upload with POST /api/v2/files first. Returns at once; ask `receipt` how it is going. Review history and due dates come along where the file has them. The same file twice adds only what is new.',
  input: z.object({ file: z.string(), into: z.string().optional().describe('Topic to add to'), ...choices }),
  async run(ctx, { file, into, ...how }): Promise<{ job: string }> {
    const { row, sort } = await inside(ctx, file); if (sort === 'material') throw new Fault('bad_input', 'There are no questions in that file yet.', 'Give it to `add`, and Scry will make a topic from it.');
    if (into && !(await ctx.db.prepare('SELECT 1 FROM topic WHERE id=? AND owner=? AND deleted_at=0').bind(into, ctx.owner).first())) throw new Fault('not_found', 'That topic is not here.', 'Leave `into` out to make new ones.');
    return { job: await begin(ctx, sort, row.name, file, { ...(into ? { into } : {}), ...how }) };
  },
});
const receipt = op({
  name: 'receipt', summary: 'What an import brought, and what it could not.', reach: 'more', writes: false, free: true,
  detail: 'Call it again until `state` is "done" or "failed". `doing` says how far it is, `share` how much of it is done. `minutes`, `hard`, `covered` and `pages` are what can be done next: `set_prefs`, `look_over`, `read_covered` and `learn_highlights`.',
  input: z.object({ job: z.string().describe('What `import` gave back') }),
  run: (ctx, { job }): Promise<Brought> => receiptOf(ctx, job),
});
const imports = op({
  name: 'imports', summary: 'What has been brought in before, newest first.', reach: 'more', writes: false, free: true, detail: 'Give an `id` to `receipt` for what came and what did not.',
  input: z.object({}), run: async (ctx): Promise<{ imports: Earlier[] }> => ({ imports: await earlier(ctx) }),
});
const look_over = op({
  name: 'look_over', summary: 'Go over ideas someone keeps missing: say what makes each one hard, and add another way of asking beside their own.', reach: 'more', writes: true,
  detail: 'Their own questions are never changed. `receipt` says how it is going, and what was found out about each.',
  input: z.object({ ideas: z.array(z.string()).min(1).max(20) }),
  async run(ctx, { ideas }): Promise<{ job: string }> {
    const mine = (await ctx.db.prepare(`SELECT id FROM idea WHERE owner=? AND deleted_at=0 AND kind<>'line' AND id IN (SELECT value FROM json_each(?))`).bind(ctx.owner, JSON.stringify(ideas)).all<{ id: string }>()).results.map((i) => i.id); if (!mine.length) throw new Fault('not_found', 'Those ideas are not here.', 'Call `library` for what is.');
    return { job: await begin(ctx, 'hard', 'What you keep missing', '', { ideas: mine }) };
  },
});
const read_covered = op({
  name: 'read_covered', summary: 'Read what is under the covered labels of pictures that came from Anki, and make each part something to be asked, with the history it had.', reach: 'more', writes: true,
  detail: '`receipt.covered` says how many pictures wait, and about what reading them costs. Returns at once; ask `receipt` how it is going.',
  input: z.object({ job: z.string().describe('The import the pictures came with') }),
  async run(ctx, { job }): Promise<{ job: string }> {
    const [came, waits] = await Promise.all([ctx.db.prepare('SELECT name FROM brought WHERE id=? AND owner=?').bind(job, ctx.owner).first<{ name: string }>(), left(ctx, job)]); if (!came) throw new Fault('not_found', 'There is no such import.', 'Call `imports` for what there is.');
    if (!waits.waits) throw new Fault('not_found', 'No pictures are waiting to be read.'); return { job: await begin(ctx, 'covered', `the pictures in ${nameIn(came.name)}`, '', { from: job }) };
  },
});
const connect_readwise = op({
  name: 'connect_readwise', summary: 'Keep Readwise highlights in Scry as sources, and fetch new ones every day.', reach: 'more', writes: true, free: true,
  input: z.object({ token: z.string().trim().min(10).max(512).describe('From readwise.io/access_token') }),
  async run(ctx, { token }): Promise<{ ok: true; job: string }> { await connect(ctx, token); return { ok: true, job: await begin(ctx, 'readwise', 'Readwise', '', {}) }; },
});
const sync_readwise = op({
  name: 'sync_readwise', summary: 'Fetch new highlights now.', reach: 'more', writes: true, free: true, detail: 'Returns at once; ask `receipt` how it is going.',
  input: z.object({}), async run(ctx): Promise<{ job: string }> { connected(await connection(ctx)); return { job: await begin(ctx, 'readwise', 'Readwise', '', {}) }; },
});
const disconnect_readwise = op({ name: 'disconnect_readwise', summary: 'Stop fetching highlights. What is here stays.', reach: 'more', writes: true, free: true, input: z.object({}), async run(ctx): Promise<{ ok: true }> { await disconnect(ctx); return { ok: true }; } });
const highlights = op({
  name: 'highlights', summary: 'Books, articles and notes someone has read, newest reading first, and what they marked in them.', reach: 'more', writes: false, free: true,
  detail: '`topic` is set once something has been made of one; `fresh` counts what was marked since.',
  input: z.object({ source: z.string().optional().describe('One book or article, with every highlight') }),
  run: (ctx, { source }): Promise<Shelf> => shelf(ctx, source),
});
const learn_highlights = op({
  name: 'learn_highlights', summary: 'Turn what someone marked in one book or article into a topic. A page of notes works too.', reach: 'core', writes: true,
  detail: 'Ideas are quoted from the highlights in the author’s own words. Returns at once; call `topic` to watch. If there is a topic already, only what was marked since is added.',
  input: z.object({ source: z.string(), start: z.boolean().default(false).describe('Learn this before anything already waiting') }),
  run: (ctx, { source, start }): Promise<{ topic: string }> => learnFrom(ctx, source, start),
});
const sync_overmind = op({
  name: 'sync_overmind', reach: 'more', writes: true,
  summary: 'Queue reviewed studio lessons and recall questions from Overmind.',
  detail: 'Send curated examples only. Reuse stable topic and card keys for revisions. New topics wait in the queue. Check the IDs and changes returned, then use topic or undo with did.event.',
  input: Curriculum, run: syncOvermind,
});

/** The whole library as a file is a route: GET /api/v2/export.zip in bring/routes.ts. */
export const ops = { sync_overmind, preview: look, import: bring, receipt, imports, look_over, read_covered, connect_readwise, sync_readwise, disconnect_readwise, highlights, learn_highlights };
