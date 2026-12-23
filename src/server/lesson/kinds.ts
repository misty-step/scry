import type { Body, Ink, LessonBody, LessonStep } from '../../shared/types.ts';
import { ideaRows, type IdeaRow } from '../db/rows.ts';
import { Fault, json, newId, type Ctx } from '../env.ts';
import { askedSoon, type Asked } from '../make/check.ts';
import type { Kind, Work } from '../make/jobs.ts';
import { ROUTES } from '../models/routes.ts';
import type { Purpose } from './check.ts';
import { askWith, briefOf, draw, explain, plaything as build, stage, type Scene, type Stuck } from './draw.ts';
import { engraved, undone, type Kept } from './engrave.ts';
import { sortOut, type Hand } from './need.ts';
import { put } from './put.ts';

export interface Order { idea: string; /** A person or an agent asked for it: it takes the place of what is there, and they hear when nothing comes of it. */ wanted?: boolean; about?: string }
interface Mend { broke?: { lesson: string; why: string } }

/** The idea, unless it has gone or been put away since. */
async function still(ctx: Ctx, id: string): Promise<{ row: IdeaRow; topic: { title: string; ink: Ink } } | null> {
  const row = (await ideaRows(ctx, 'i.id=? AND i.archived_at=0', id))[0], topic = row && (await ctx.db.prepare('SELECT title, ink FROM topic WHERE id=? AND deleted_at=0').bind(row.topic).first<{ title: string; ink: Ink }>());
  return row && topic ? { row, topic } : null;
}
/** What they will be asked about it by name. */
export const askedOf = async (ctx: Ctx, idea: string): Promise<Asked[]> => askedSoon((await ctx.db.prepare(`SELECT rung, prompt, answer, body FROM question WHERE idea=? AND owner=? AND kind='recall' AND rung<=3 AND state='ready' AND deleted_at=0`).bind(idea, ctx.owner).all<{ rung: number; prompt: string; answer: string; body: string }>()).results.map((q) => ({ ...q, body: json<Body | null>(q.body, null) })));
export const has = async (ctx: Ctx, idea: string, kind: LessonBody['kind'], purpose: Purpose = 'teach') => !!(await ctx.db.prepare(`SELECT 1 FROM lesson WHERE idea=? AND owner=? AND kind=? AND purpose=? AND state='ready' AND deleted_at=0`).bind(idea, ctx.owner, kind, purpose).first());

/** Who draws it: decided with the idea, or now, when somebody asked for it and may have said what they want to see. The judge being away is no reason not to draw. */
async function handOf(ctx: Ctx, row: IdeaRow, about = ''): Promise<Hand> {
  const known = about ? '' : await ctx.db.prepare('SELECT hand FROM lesson_need WHERE idea=? AND owner=? AND decided_at>0').bind(row.id, ctx.owner).first<Hand | ''>('hand');
  return known || (await sortOut(ctx, row, about).catch(() => ({ hand: 'diagram' as const }))).hand;
}
const lesson: Kind = {
  async run(ctx, work: Work<Order>) {
    const { input, say, kept, keep } = work, it = await still(ctx, input.idea); if (!it || (!input.wanted && !kept.lesson && (await has(ctx, input.idea, 'steps')))) return;
    await say(`Drawing ${it.row.title}`);
    if (!kept.hand) await keep({ hand: await handOf(ctx, it.row, input.about) });
    const brief = { ...briefOf(it.row, it.topic, input.about), asked: await askedOf(ctx, input.idea) };
    if (kept.hand === 'engraving') {
      const scenes = (kept.scenes as Scene[] | undefined) ?? (await stage(askWith(ctx, 'scenes'), brief)); if (scenes) await keep({ scenes });
      if (scenes && (await engraved(ctx, it.row, work, scenes, !!input.wanted))) return;
      await keep({ hand: 'diagram' });
    }
    const made = await draw(askWith(ctx, 'steps'), brief);
    if (made) await put(ctx, it.row, { kind: 'steps', steps: made.steps }, { model: ROUTES.steps.model, wanted: input.wanted });
    else if (input.wanted) throw new Fault('bad_input', `No drawing of “${it.row.title}” came out well enough to show.`, 'Say what it should show, and try once more.');
  },
  async gaveUp(ctx, { kept }) { if (kept.hand === 'engraving') await undone(ctx, kept as Kept); },
};

const plaything: Kind = {
  async run(ctx, { input, say }: Work<Order & Mend>) {
    const it = await still(ctx, input.idea); if (!it || (!input.wanted && (await has(ctx, input.idea, 'play')))) return;
    await say(`Building ${it.row.title}`);
    const old = input.broke && json<{ html?: string }>(await ctx.db.prepare('SELECT body FROM lesson WHERE id=? AND owner=?').bind(input.broke.lesson, ctx.owner).first<string>('body'), {}).html;
    const html = await build(askWith(ctx, 'play'), briefOf(it.row, it.topic, input.about), old && input.broke ? { code: old.replace(/^<script>|<\/script>$/g, ''), why: input.broke.why } : undefined);
    if (html) await put(ctx, it.row, { kind: 'play', html }, { model: ROUTES.play.model, wanted: input.wanted });
    else if (input.wanted) throw new Fault('bad_input', `Nothing to play with came of “${it.row.title}”.`, 'Say what should be changed and what should be seen, and try once more.');
  },
};

/** The whole picture, which tells the player that no drawing is coming. */
const WHOLE = { x: 0.5, y: 0.5, zoom: 1 };
const help: Kind = {
  async run(ctx, { input, say, kept, keep }: Work<Order & Stuck>) {
    const it = await still(ctx, input.idea); if (!it) return;
    await say(`Explaining ${it.row.title} another way`);
    const id = (kept.lesson as string | undefined) ?? newId('l'); await keep({ lesson: id });
    // The words are there within seconds, to be read while the drawings are made. The one it replaces goes only then.
    const store = (steps: LessonStep[]) => ctx.db.batch([
      ctx.db.prepare(`UPDATE lesson SET deleted_at=? WHERE idea=? AND owner=? AND purpose='help' AND deleted_at=0 AND id<>?`).bind(Date.now(), it.row.id, ctx.owner, id),
      ctx.db.prepare(`INSERT INTO lesson(id,owner,idea,purpose,kind,body,made_by,model,created_at) VALUES(?1,?2,?3,'help','steps',?4,'scry',?5,?6) ON CONFLICT(id) DO UPDATE SET body=excluded.body`).bind(id, ctx.owner, it.row.id, JSON.stringify({ kind: 'steps', steps }), ROUTES.help.model, Date.now()),
    ]);
    const { says, drawn } = await explain(askWith(ctx, 'help'), briefOf(it.row, it.topic, input.about), input, async (words) => { await store(words.map((w) => ({ say: w }))); });
    if (!says.length) throw new Fault('model', 'No other explanation came back.', 'Try again.');
    await store(drawn ? drawn.steps : says.map((w) => ({ say: w, focus: WHOLE })));
  },
};
export const kinds: Record<string, Kind> = { lesson, plaything, help };
