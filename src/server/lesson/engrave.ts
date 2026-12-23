import type { LessonStep } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import type { IdeaRow } from '../db/rows.ts';
import { Fault, newId, type Ctx, type Env } from '../env.ts';
import { takeBack } from '../library/undo.ts';
import type { Work } from '../make/jobs.ts';
import { decode, encode, type Pixels } from '../make/png.ts';
import { Attached, engrave, look } from '../models/openrouter.ts';
import { ROUTES } from '../models/routes.ts';
import type { Scene } from './draw.ts';
import { asks, first, looks, next, nights, PASS, usable, weakest, type Mark } from './engraving.ts';
import { plate, sheet } from './plate.ts';
import { put } from './put.ts';

/** What a crash must not cost twice: the words, the row they are in, and the pictures that are done. */
export interface Kept { scenes?: Scene[]; lesson?: string; day?: string[]; night?: boolean; /** Pictures drawn a second time. */ again?: number }

const PNG = 'image/png', shown = async (px: Pixels) => new Attached(PNG, await encode(px));
/** Two pictures that say what the hand looks like. They ship with the app; without them the words have to do. */
async function house(env: Env): Promise<Attached[]> {
  const all = await Promise.all([1, 2].map((n) => env.ASSETS?.fetch(new Request(`https://scry/starters/style-${n}.jpg`)).then(async (r) => (r.ok ? new Attached('image/jpeg', new Uint8Array(await r.arrayBuffer())) : null))));
  return all.filter((x) => !!x);
}
/** Null when the model will not draw it. */
const drawn = (ctx: Ctx, prompt: string, from: Attached[]) => engrave(ctx, prompt, from).then(decode).catch((e: unknown) => { if (e instanceof Fault && e.code === 'bad_input') return null; throw e; });

/** Every picture costs more than a cent. One in a lesson may be drawn again because of a doubt, and one more only if it cannot be shown as it is. */
const AGAIN = 2;
/** One picture, looked at before anyone sees it, and drawn a second time if `again` allows. Null when nothing came that can be shown. */
async function picture(ctx: Ctx, s: Scene, before: Attached | null, style: Attached[], again: { n: number }): Promise<Uint8Array | null> {
  let best: { png: Uint8Array; least: number } | null = null;
  for (let n = 0; n < 2; n++) {
    if (n) { if (again.n >= (best ? AGAIN - 1 : AGAIN)) break; again.n++; }
    const px = await drawn(ctx, before ? next(s) : first(s, style.length > 0), before ? [before, ...style.slice(0, 1)] : style.slice(0, 1)); if (!px) continue;
    const png = await plate(px), marks = await look(ctx, looks(style, await shown(await decode(png)), before), asks(s, !!before)), { least, worst } = weakest(marks);
    if (least >= PASS) return png;
    console.log('engraving', worst, least.toFixed(2), n ? 'second try' : 'first try');
    if (usable(marks) && (!best || least > best.least)) best = { png, least };
  }
  return best?.png ?? null;
}

const SAME: Record<string, Mark> = {
  same: { type: 'noul', instructions: 'Does each quarter of the second picture show the same scene as that quarter of the first, with the same people and things in the same places?' },
  dark: { type: 'noul', instructions: 'Is the second picture drawn in white lines on black paper, with faces and hands that look natural and not like a photographic negative?' },
};
/** All of them by night in one go. Null when it did not come out: then the pictures by day are shown in the dark too. */
async function dark(ctx: Ctx, day: Pixels[]): Promise<Uint8Array[] | null> {
  // A quarter left empty would be filled with something made up.
  const all = await shown(sheet([0, 1, 2, 3].map((n) => day[Math.min(n, day.length - 1)])));
  for (let n = 0; n < 2; n++) {
    const px = await drawn(ctx, nights, [all]); if (!px) continue;
    if (weakest(await look(ctx, ['The first picture:', all, 'The second picture:', await shown(px)], SAME)).least < PASS) continue;
    const half = Math.floor(px.width / 2); return Promise.all(day.map((_, i) => plate(px, true, [(i % 2) * half, (i >> 1) * half, half])));
  }
  return null;
}

/** Puts a picture in someone's storage and into their lesson. False when the lesson has gone meanwhile. */
async function hang(ctx: Ctx, { lesson, at, as, name, png }: { lesson: string; at: number; as: 'scene' | 'night'; name: string; png: Uint8Array }): Promise<string | null> {
  const id = newId('f'); await ctx.env.FILES.put(`files/${id}`, png as unknown as ArrayBuffer, { httpMetadata: { contentType: PNG } });
  const [, , row] = await ctx.db.batch<{ id: string }>([
    insert(ctx.db, 'file', { id, owner: ctx.owner, name: `${name.slice(0, 160)}, ${at + 1}${as === 'night' ? ', by night' : ''}.png`, type: PNG, size: png.length, created_at: Date.now() }), insert(ctx.db, 'lesson_scene', { file: id, owner: ctx.owner, lesson }),
    ctx.db.prepare(`UPDATE lesson SET body=json_set(body,'$.steps[${at}].${as}',?) WHERE id=? AND owner=? AND deleted_at=0 AND json_type(body,'$.steps[${at}]')='object' RETURNING id`).bind(`media/file/${id}`, lesson, ctx.owner),
  ]);
  if (row!.results.length) return id;
  await clear(ctx.env, lesson); return null;
}

/**
 * Draws a lesson that has been written. Its words can be read as soon as this begins, and each picture is there when it is done. False when a picture would
 * not come out: then nothing of it is left. `scenes`, `lesson` and `day` are kept as it goes, so whoever takes over after a crash goes on from there.
 */
export async function engraved(ctx: Ctx, row: IdeaRow, { say, kept, keep }: Pick<Work<never>, 'say' | 'kept' | 'keep'>, scenes: Scene[], wanted: boolean): Promise<boolean> {
  const k = kept as Kept, id = k.lesson ?? newId('l'), title = `Drawing ${row.title}`;
  if (!k.lesson) await keep({ scenes, lesson: id });
  if (!(await ctx.db.prepare('SELECT 1 FROM lesson WHERE id=? AND owner=?').bind(id, ctx.owner).first())) {
    await put(ctx, row, { kind: 'steps', steps: scenes.map(({ say, guess }): LessonStep => ({ say, ...(guess ? { guess } : {}) })) }, { id, model: ROUTES.engrave.model, wanted });
  }
  const style = await house(ctx.env), day = [...(k.day ?? [])], px: Pixels[] = await Promise.all(day.map(async (f) => decode(new Uint8Array(await (await ctx.env.FILES.get(`files/${f}`))!.arrayBuffer())))), all = scenes.length + 1, again = { n: k.again ?? 0 };
  for (let n = day.length; n < scenes.length; n++) {
    await say(title, n, all); const from = scenes[n]!.from, png = await picture(ctx, scenes[n]!, from < 0 ? null : await shown(px[from]!), style, again);
    if (!png) { await undone(ctx, k); return false; }
    const file = await hang(ctx, { lesson: id, at: n, as: 'scene', name: row.title, png }); if (!file) return true;                 // undone or deleted meanwhile: nobody wants the rest
    day.push(file); px.push(await decode(png)); await keep({ day, again: again.n });
  }
  if (k.night) return true;
  // Whatever goes wrong here, the lesson is whole without it.
  await say(title, scenes.length, all);
  try { const some = await dark(ctx, px); for (const [at, png] of (some ?? []).entries()) if (!(await hang(ctx, { lesson: id, at, as: 'night', name: row.title, png }))) break; } catch (e) { console.error('night', e instanceof Error ? e.message : e); }
  await keep({ night: true }); return true;
}

/** A lesson that did not come out leaves nothing behind, and what it took the place of comes back. */
export async function undone(ctx: Ctx, k: Kept): Promise<void> {
  if (!k.lesson) return;
  const change = await ctx.db.prepare(`SELECT seq FROM event WHERE owner=? AND op='make_lesson' AND undone_at=0 AND instr(undo,?)>0 ORDER BY seq DESC LIMIT 1`).bind(ctx.owner, `"${k.lesson}"`).first<number>('seq');
  if (change) await takeBack(ctx, change).catch(() => {});
  await ctx.db.prepare('UPDATE lesson SET deleted_at=? WHERE id=? AND owner=? AND deleted_at=0').bind(Date.now(), k.lesson, ctx.owner).run();
  await clear(ctx.env, k.lesson);
}

/** The pictures of a lesson, gone for good. */
async function clear(env: Env, lesson: string): Promise<void> {
  const { results } = await env.DB.prepare('SELECT file FROM lesson_scene WHERE lesson=?').bind(lesson).all<{ file: string }>(); if (!results.length) return;
  await env.FILES.delete(results.map((r) => `files/${r.file}`)); const all = JSON.stringify(results.map((r) => r.file));
  await env.DB.batch([env.DB.prepare('DELETE FROM lesson_scene WHERE lesson=?').bind(lesson), env.DB.prepare('DELETE FROM file WHERE id IN (SELECT value FROM json_each(?))').bind(all)]);
}
const MONTH = 30 * 86_400_000;
/** A lesson that was deleted, or whose idea or topic was, keeps its pictures for a month, so that undoing brings them back. After that it comes back as words. */
export async function sweep(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT DISTINCT l.id, l.body FROM lesson_scene s JOIN lesson l ON l.id=s.lesson JOIN idea i ON i.id=l.idea JOIN topic t ON t.id=i.topic
    WHERE l.deleted_at BETWEEN 1 AND ?1 OR i.deleted_at BETWEEN 1 AND ?1 OR t.deleted_at BETWEEN 1 AND ?1 LIMIT 20`).bind(now - MONTH).all<{ id: string; body: string }>();
  for (const { id, body } of results) {
    const b = JSON.parse(body) as { steps: LessonStep[] }; for (const s of b.steps) { delete s.scene; delete s.night; if (!s.svg) s.focus ??= { x: 0.5, y: 0.5, zoom: 1 }; }
    await env.DB.prepare('UPDATE lesson SET body=? WHERE id=?').bind(JSON.stringify(b), id).run(); await clear(env, id);
  }
}
