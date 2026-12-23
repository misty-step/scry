/** A photo of a diagram or map with names printed on it: one idea a name, and a question that asks someone to point to it, on a copy with the names covered. */
import { z } from 'zod';
import { plain } from '../../shared/judge.ts';
import { insert } from '../db/changes.ts';
import type { TopicRow } from '../db/rows.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { dataUrl, stream } from '../models/openrouter.ts';
import { AMERICAN } from './ask.ts';
import { start, type Work } from './jobs.ts';
import { Partial } from './partial.ts';
import { fillIn, openTopic, Placer } from './place.ts';
import type { Given, Label } from './read/given.ts';
import { sizeOf, typeOf } from './read/type.ts';
import { row, writeIdea } from './write.ts';

const LABELS = `Someone photographed a picture with names printed on its parts, to learn them. You are told what it shows and the names on it. Make one idea for each name, in the order that makes the whole easiest to understand, leaving out any that is a title or a stray word. Write in the language they wrote in, or that of the names. ${AMERICAN}

For the whole: title, 2 to 5 words, with capitals only where a sentence has them; about, one plain sentence saying what they will be able to do.
For each idea:
- name: exactly as printed.
- ask: the question that has someone point to it on the picture, as it would be said: "Where is the crater?" or "Where are the rock layers?"
- claim: one plain sentence stating what it is or does, worth knowing by itself. True as far as the best knowledge goes.
- kind: "concept", "fact" or "place".
- scene: one concrete, striking, literal picture that would make it unforgettable: a single free-standing subject, no text in it, and say which one part is red.
- like: the name it is most easily confused with, else "".`;
const Labelled = z.object({ title: z.string(), about: z.string(), ideas: z.array(z.object({ name: z.string(), ask: z.string(), claim: z.string(), kind: z.enum(['concept', 'fact', 'place']), scene: z.string(), like: z.string() })) });
const Heard = z.object({ name: z.string().min(1), ask: z.string().catch(''), claim: z.string().min(1), kind: z.enum(['concept', 'fact', 'place']).catch('concept'), scene: z.string().catch(''), like: z.string().catch('') });

const COVERED = 8_000_000;
/**
 * The same photo with its printed names painted over, so that pointing is not reading. It is a drawing of ours around the photo, holding nothing but numbers and
 * the picture's own bytes. Kept apart from what people upload: only files under `covers/` are ever sent as a drawing.
 */
async function cover(ctx: Ctx, file: string, labels: Label[]): Promise<string> {
  const id = 'f_c' + file.slice(2), o = await ctx.env.FILES.get(`files/${file}`); if (!o) return file;
  const bytes = new Uint8Array(await o.arrayBuffer()), size = sizeOf(bytes), { type } = typeOf(bytes); if (!size || bytes.length > COVERED || !/^image\/(?:png|jpeg|gif|webp)$/.test(type)) return file;
  const { width: w, height: h } = size, pad = Math.max(w, h) * 0.006, boxes = labels.map(({ box: [l, t, r, b] }) => `<rect x="${Math.round(l * w - pad)}" y="${Math.round(t * h - pad)}" width="${Math.round((r - l) * w + pad * 2)}" height="${Math.round((b - t) * h + pad * 2)}" rx="${Math.round(pad)}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" href="${dataUrl(type, bytes)}"/><g fill="#d9d9d9" stroke="#8f8f8f" stroke-width="${Math.max(1, Math.round(pad / 6))}">${boxes}</g></svg>`;
  await ctx.env.FILES.put(`covers/${id}`, svg); await insert(ctx.db, 'file', { id, owner: ctx.owner, name: 'covered', type: 'image/svg+xml', size: svg.length, created_at: Date.now() }, 'OR IGNORE').run(); return id;
}

/** Near enough to be this one and no other. */
const reach = (l: Label, all: Label[]) => Math.min(0.14, Math.max(0.05, Math.min(...all.filter((o) => o !== l).map((o) => Math.hypot(o.at[0] - l.at[0], o.at[1] - l.at[1]))) * 0.5));

export async function labelled(ctx: Ctx, work: Work<{ event?: number; more?: string }>, topic: TopicRow, given: Given, said: string): Promise<void> {
  const labels = given.labels!, find = (name: string) => labels.find((l) => plain(l.name) === plain(name)) ?? labels.find((l) => plain(l.name).includes(plain(name)) || plain(name).includes(plain(l.name))), on = await cover(ctx, given.file, labels), place = await Placer.in(ctx, topic, work.input.event);
  const had = new Map((await ctx.db.prepare('SELECT id, title FROM idea WHERE topic=? AND deleted_at=0').bind(topic.id).all<{ id: string; title: string }>()).results.map((i) => [plain(i.title), i.id])), reader = new Partial<unknown>('ideas'), names = new Map(had); let first: Promise<void> | null = null, firstId = '', made = 0;
  await work.say('Going through the names');
  for await (const { text } of stream(ctx, 'list', [{ role: 'system', content: LABELS }, { role: 'user', content: `${said ? `What they said: ${said}\n\n` : ''}What it shows: ${given.text.slice(0, 6000)}\n\nNames printed on it: ${labels.map((l) => l.name).join(' | ')}` }], { name: 'labels', schema: Labelled })) {
    if (!text) continue;
    for (const raw of reader.push(text)) {
      const read = Heard.safeParse(raw), label = read.success ? find(read.data.name) : undefined; if (!read.success || !label || had.has(plain(label.name))) continue;
      const i = read.data, id = newId('i'), h = reader.head();
      if (!made++ && work.input.more === undefined) await ctx.db.prepare('UPDATE topic SET title=?, about=?, updated_at=? WHERE id=?').bind(String(h.title || given.title).slice(0, 120), String(h.about ?? '').slice(0, 300), Date.now(), topic.id).run();
      const name = label.name, like = i.like ? names.get(plain(i.like)) : undefined; had.set(plain(name), id); names.set(plain(name), id);
      await place.add({ title: name, claim: i.claim, kind: i.kind, scene: i.scene, like: like ? [like] : [], cite: { source: given.id, quote: name, where: '' } },
        [insert(ctx.db, 'question', row(ctx, id, { rung: 2, prompt: i.ask.trim() || `Where is ${name}?`, answer: name, parts: [{ says: name, core: true }], why: i.claim, body: { kind: 'place', on, at: label.at, within: Math.round(reach(label, labels) * 1000) / 1000, name, shape: '' } }, 'label'))], id);
      await work.say('Going through the names', made, labels.length + 1);
      if (made === 1 && topic.state === 'making') { firstId = id; first = writeIdea(ctx, id, given.text.slice(0, 2400), () => openTopic(ctx, topic.id)); first.catch(() => {}); }
      else await start(ctx, 'write', topic.id, { ideas: [id], from: given.text.slice(0, 2400) }, 1, `Writing ${name}`);
    }
  }
  if (first) await first.catch((e) => { if (e instanceof Fault && !['model', 'busy', 'slow_down'].includes(e.code)) throw e; });
  if (!place.ids.length) throw new Fault('bad_input', 'Scry could not make out the names on that picture.', 'Take it again straight on, or type the names.');
  await fillIn(ctx, topic.id);
}
