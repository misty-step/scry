import { z } from 'zod';
import { insert } from '../db/changes.ts';
import { ideaRows } from '../db/rows.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { paint, write } from '../models/openrouter.ts';
import { ROUTES } from '../models/routes.ts';
import type { Kind, Work } from './jobs.ts';
import { cut, decode, encode, shrink, type Pixels } from './png.ts';
import { stipple } from './stipple.ts';

const HAND = `a museum-quality steel engraving with rich continuous tone, strong directional light from the upper left, deep shadows and bright highlights, a single bold subject that reads instantly at thumbnail size. Every subject stands free in empty space, like an object lifted off the page: no ground, no horizon, no sky, no frame. Black ink only, plus exactly one spot colour, pure vermilion red, used on the one part of each picture that carries its meaning.
Fully transparent background.`;
const sheet = (scenes: string[]) => `A contact sheet of nine separate illustrations in a strict 3 by 3 grid of equal square cells, with generous empty margin around each subject so nothing touches or crosses a cell edge. No borders, no grid lines, no captions, no lettering, no numbers.
Every illustration shares one hand: ${HAND}
Row by row, left to right:
${scenes.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
const single = (scene: string) => `One illustration, centred, with a generous empty margin on every side. No caption, no lettering, no numbers. It is ${HAND}
The subject: ${scene}`;

interface Brief { idea: string; scene: string; title: string }
/** Nine pictures in one drawing, cut apart, turned into grains and given to their ideas. Fewer than nine leave cells empty; one alone has the whole sheet. */
async function pictures(ctx: Ctx, nine: Brief[]): Promise<void> {
  const alone = nine.length === 1, scenes = nine.map((b) => b.scene || b.title), image = await decode(await paint(ctx, alone ? single(scenes[0]!) : sheet([...scenes, ...Array<string>(9 - nine.length).fill('(leave this cell completely empty)')]))), size = Math.floor(image.width / 3); let made = 0;
  await Promise.all(nine.map(async (b, i) => { if (await keep(ctx, b, alone ? shrink(image, Math.max(1, Math.round(image.width / 340))) : cut(image, (i % 3) * size, Math.floor(i / 3) * size, size), i + 1)) made++; }));
  if (!made) throw new Fault('model', 'The pictures came back empty.');
}
async function keep(ctx: Ctx, b: Brief, px: Pixels, seed: number): Promise<boolean> {
  const id = newId('p'), files = `pictures/${id}`, ink = stipple(px, 'ink', undefined, seed), glow = stipple(px, 'glow', undefined, seed);
  if (ink.length < 6 * 400) return false;                               // an empty cell: keep the letter
  await Promise.all([ctx.env.FILES.put(files + '.ink', ink as unknown as ArrayBuffer), ctx.env.FILES.put(files + '.glow', glow as unknown as ArrayBuffer), encode(px).then((p) => ctx.env.FILES.put(files + '.png', p as unknown as ArrayBuffer, { httpMetadata: { contentType: 'image/png' } }))]);
  // Only where there is none: whatever came meanwhile, by undoing or by another run, was meant to stay.
  await ctx.db.batch([insert(ctx.db, 'picture', { id, owner: ctx.owner, scene: b.scene, alt: b.scene, files, model: ROUTES.picture.model, created_at: Date.now() }), ctx.db.prepare('UPDATE idea SET picture=? WHERE id=? AND owner=? AND picture IS NULL').bind(id, b.idea, ctx.owner)]);
  return true;
}

const ELSE = `An idea in a study app needs another picture; its owner did not care for the one it has. Think of one quite unlike it: a concrete, striking, literal picture that would make the idea unforgettable. A single free-standing subject, no text in it. Say which one part is red. One sentence.`;
const Scene = z.object({ scene: z.string() });

/** `instead` is the scene someone wanted rid of, `was` the picture to put back if no new one comes. */
type Input = { ideas: string[]; instead?: string; was?: string | null };
export const picture: Kind = {
  async run(ctx, { input, say }: Work<Input>) {
    const rows = (await ideaRows(ctx, `i.id IN (${input.ideas.map(() => '?').join(',')}) ORDER BY i.position`, ...input.ideas)).filter((r) => !r.picture); if (!rows.length) return;
    await say('Drawing');
    const [first] = rows;
    if (input.instead !== undefined && first!.scene === input.instead) {
      first!.scene = (await write(ctx, 'reword', ELSE, JSON.stringify({ idea: first!.title, claim: first!.claim, picture_it_has: input.instead }), Scene, { name: 'scene' })).scene.trim() || first!.scene;
      await ctx.db.prepare('UPDATE idea SET scene=? WHERE id=? AND owner=? AND picture IS NULL').bind(first!.scene, first!.id, ctx.owner).run();
    }
    for (let n = 0; n < rows.length; n += 9) await pictures(ctx, rows.slice(n, n + 9).map((r) => ({ idea: r.id, scene: r.scene, title: r.title })));
  },
  /** The letter stays, or the old picture comes back. Nothing else is lost. */
  async gaveUp(ctx, { input }: Work<Input>) { if (input.was) await ctx.db.prepare('UPDATE idea SET picture=? WHERE id=? AND owner=? AND picture IS NULL').bind(input.was, input.ideas[0], ctx.owner).run(); },
};
