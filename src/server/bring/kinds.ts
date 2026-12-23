import { json, newId, type Ctx } from '../env.ts';
import { start, type Kind, type Work } from '../make/jobs.ts';
import { lookOver } from './again.ts';
import { bringAnki, type AnkiPlan } from './anki/bring.ts';
import { inMemory, inStorage } from './bytes.ts';
import { bringCards } from './cards.ts';
import { readCovered } from './covered.ts';
import { finish } from './finish.ts';
import { Hand, type Brought } from './hand.ts';
import { bringHighlights } from './readwise.ts';
import { lookAgain, need } from './needed.ts';
import { bringLibrary } from './scry/in.ts';

/** A turn ends well inside what a Worker allows one, and the next begins where it stopped. */
const TURN = 15_000;

/** One turn of an import. The row in `brought` is the import; jobs are only its turns. */
async function run(ctx: Ctx, { input, job }: Work<{ brought: string; turn: number }>): Promise<void> {
  const b = await ctx.db.prepare('SELECT * FROM brought WHERE id=? AND owner=?').bind(input.brought, ctx.owner).first<Brought>(); if (!b || b.state === 'done' || b.state === 'failed') return;
  const plan = json<{ now?: number; actor?: string; tz?: string }>(b.plan, {}), as: Ctx = { ...ctx, now: plan.now ?? ctx.now, actor: plan.actor ?? 'you', tz: plan.tz ?? ctx.tz };
  await ctx.db.prepare(`UPDATE brought SET state='running', job=? WHERE id=?`).bind(job.id, b.id).run();
  const h = new Hand<AnkiPlan>(as, b, b.file ? await inStorage(ctx.env.FILES, `files/${b.file}`) : inMemory(new Uint8Array()), TURN), went = await readers[b.kind]!(h as never);
  if (went === true) { await finish(h); await lookAgain(ctx, h.plan.now); await next(ctx); return; }
  if (went) { h.plan.until = went; await h.save([ctx.db.prepare(`UPDATE brought SET state='waiting' WHERE id=?`).bind(b.id)]); return; }       // whoever we fetch from asked for a pause: the minute clock takes it up again
  const turn = await start(ctx, 'import', null, { brought: b.id, turn: input.turn + 1 }); await ctx.db.prepare('UPDATE brought SET job=? WHERE id=?').bind(turn, b.id).run();
}
const readers: Record<string, (h: never) => Promise<boolean | number>> = { anki: bringAnki, cards: bringCards, folder: bringCards, readwise: bringHighlights, scry: bringLibrary, covered: readCovered, hard: lookOver };

/** Another import of theirs is under way. One whose job has died does not count. */
const BUSY = `EXISTS(SELECT 1 FROM brought o LEFT JOIN job j ON j.id=o.job WHERE o.owner=?1 AND o.kind<>'readwise' AND o.job<>'' AND o.state IN ('waiting','running') AND COALESCE(j.state,'')<>'failed')`;
/** What was asked for is on its way already. */
const SAME = `o.owner=?1 AND o.kind=?2 AND o.file=?3 AND o.state IN ('waiting','running') AND json_extract(o.plan,'$.from') IS json_extract(?4,'$.from') AND json_extract(o.plan,'$.ideas') IS json_extract(?4,'$.ideas')`;
/** Start bringing something in. What comes back is what `receipt` takes. The same thing already on its way is not started twice, and several files come in one after another, so that the second knows what the first brought. */
export async function begin(ctx: Ctx, kind: string, name: string, file: string, plan: object): Promise<string> {
  const id = newId('j'), doing = OPENING[kind] ?? 'Opening it', whole = JSON.stringify({ now: ctx.now, actor: ctx.actor, tz: ctx.tz, ...plan });
  const made = await ctx.db.prepare(`INSERT INTO brought(id,owner,kind,name,file,plan,doing,created_at,job) SELECT ?5,?1,?2,?6,?3,?4,?7,?8,CASE WHEN ?2<>'readwise' AND ${BUSY} THEN '' ELSE 'next' END WHERE NOT EXISTS(SELECT 1 FROM brought o WHERE ${SAME}) RETURNING job`)
    .bind(ctx.owner, kind, file, whole, id, name, doing, ctx.now).first<{ job: string }>();
  if (!made) return (await ctx.db.prepare(`SELECT id FROM brought o WHERE ${SAME}`).bind(ctx.owner, kind, file, whole).first<string>('id')) ?? id;
  if (made.job) await set(ctx, id, doing); return id;
}
const OPENING: Record<string, string> = { readwise: 'Fetching highlights', covered: 'Looking at your pictures', hard: 'Seeing what makes them hard' };
async function set(ctx: Ctx, id: string, doing: string): Promise<void> { const job = await start(ctx, 'import', null, { brought: id, turn: 0 }, 1, doing); await ctx.db.prepare(`UPDATE brought SET job=? WHERE id=? AND job='next'`).bind(job, id).run(); }
/** Whatever they sent next, now that there is room for it. */
export async function next(ctx: Ctx): Promise<void> {
  const b = await ctx.db.prepare(`UPDATE brought SET job='next' WHERE id=(SELECT id FROM brought WHERE owner=?1 AND kind<>'readwise' AND state='waiting' AND job='' ORDER BY created_at, rowid LIMIT 1) AND NOT ${BUSY} RETURNING id, doing`).bind(ctx.owner).first<{ id: string; doing: string }>();
  if (b) await set(ctx, b.id, b.doing);
}

export const kinds: Record<string, Kind> = {
  needed: need as Kind,
  import: {
    run: run as Kind['run'],
    async gaveUp(ctx, { input }, why) {
      const b = await ctx.db.prepare('SELECT * FROM brought WHERE id=?').bind((input as { brought: string }).brought).first<Brought>(); if (!b) return;
      const got = json<{ ideas?: number }>(b.tally, {}).ideas ?? 0, made = json<{ made?: string[] }>(b.plan, {}).made ?? [];
      // Whatever came is whole: a note is written with its questions and its history or not at all.
      await ctx.db.batch([ctx.db.prepare(`UPDATE brought SET state='failed', error=?, ended_at=? WHERE id=?`).bind(got ? `${why} What came before that is here. Send the file again to bring the rest.` : why, Date.now(), b.id),
        ctx.db.prepare(`UPDATE topic SET state='learning' WHERE id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM idea WHERE topic=topic.id AND deleted_at=0)`).bind(JSON.stringify(made)),
        ctx.db.prepare('DELETE FROM topic WHERE id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM idea WHERE topic=topic.id)').bind(JSON.stringify(made))]);
      await next(ctx);
    },
  },
};
