/** Everything someone has, as one zip that is read while it is being made. Their plan never comes into it. */
import type { Reply } from '../../../shared/types.ts';
import { answerRow, question, type MemoryRow, type QuestionRow } from '../../db/rows.ts';
import { json, type Ctx } from '../../env.ts';
import { run } from '../../app.ts';
import { endOf, mediaList, META, Pack, PAIRS } from '../anki/pack.ts';
import { each } from '../bytes.ts';
import { MARK } from '../inside.ts';
import { zipped, type Thing } from '../zip.ts';
import { readme, type Counts } from './readme.ts';
import { ANSWER, CITE, COVERED, EVENT, FILE, HIGHLIGHT, IDEA, LESSON, LINK, MEMORY, MET, PICTURE, PREFS, QUESTION, said, SAYS, SOURCE, TALK, TOPIC } from './shape.ts';

type Row = Record<string, unknown>;
const CHUNK = 100, encode = new TextEncoder(), bytes = (s: string) => encode.encode(s);

export async function* everything(ctx: Ctx): AsyncIterable<Thing> {
  const { db, owner, env, now, tz } = ctx, all = <T = Row>(sql: string, ...more: unknown[]) => db.prepare(sql).bind(owner, ...more).all<T>().then((r) => r.results);
  const live = 'i.owner=?1 AND i.deleted_at=0 AND t.deleted_at=0', from = 'FROM idea i JOIN topic t ON t.id=i.topic WHERE ' + live;
  const [count, order, topics, files, pictures, first] = await Promise.all([
    all<Counts & { most: number }>(`SELECT (SELECT COUNT(*) FROM topic WHERE owner=?1 AND deleted_at=0) topics, COUNT(*) ideas, COALESCE(SUM(n),0) questions, COALESCE(MAX(n),0) most, COALESCE(SUM(a),0) answers, (SELECT COUNT(*) FROM source WHERE owner=?1 AND deleted_at=0) sources, (SELECT COUNT(*) FROM file WHERE owner=?1 AND size>0) files FROM (SELECT (SELECT COUNT(*) FROM question q WHERE q.idea=i.id AND q.deleted_at=0) n, (SELECT COUNT(*) FROM answer x WHERE x.idea=i.id) a ${from})`).then((r) => r[0]!),
    all<{ id: string }>(`SELECT i.id ${from} ORDER BY t.position, t.id, i.position, i.id`).then((r) => r.map((i) => i.id)),
    all('SELECT t.*, r.body roster, a.keep aimed, s.x, s.y FROM topic t LEFT JOIN roster r ON r.topic=t.id LEFT JOIN aim a ON a.topic=t.id LEFT JOIN seat s ON s.topic=t.id WHERE t.owner=?1 AND (t.deleted_at=0 OR EXISTS(SELECT 1 FROM covered c WHERE c.topic=t.id AND c.at=t.deleted_at)) ORDER BY t.position, t.id'),
    all<{ id: string; name: string; type: string; size: number }>('SELECT * FROM file WHERE owner=?1 AND size>0 ORDER BY created_at, id'), all<{ id: string; files: string }>('SELECT * FROM picture WHERE owner=?1 ORDER BY created_at, id'),
    all<{ at: number | null }>('SELECT MIN(at) at FROM (SELECT MIN(at) at FROM answer WHERE owner=?1 UNION ALL SELECT MIN(MIN(due,at)) FROM memory WHERE owner=?1)').then((r) => Math.min(now, r[0]?.at || now)),
  ]);
  const pack = new Pack(tz, now, first, Math.min(PAIRS, Math.max(1, count.most)), new Map(files.map((f) => [f.id, f.type]))), title = new Map(topics.map((t) => [t.id as string, t])), drawn: string[] = [], where = (f: { id: string; type: string }) => `files/${f.id}.${endOf(f.type)}`;

  yield { name: 'README.md', data: bytes(readme(new Date(now).toISOString().slice(0, 10), count)) };
  yield { name: MARK, data: bytes(JSON.stringify({ format: 1, made: new Date(now).toISOString(), library: await name(ctx), topics: count.topics, ideas: count.ideas, answers: count.answers }, null, 2) + '\n') };
  yield { name: 'library.md', data: bytes(((await run(ctx, 'declaration', { peek: true })) as { markdown: string }).markdown) };
  yield { name: 'data/topics.json', data: lines(topics.map((t) => said(TOPIC, t))) };

  async function* ideas() {
    for (let k = 0; k < order.length; k += CHUNK) {
      const ids = JSON.stringify(order.slice(k, k + CHUNK)), of = (sql: string) => db.prepare(sql.replace('$', 'IN (SELECT value FROM json_each(?1))')).bind(ids);
      const [idea, memory, base, link, asked, lesson, cite, file, met, answer, says] = (await db.batch<Row>([
        of('SELECT i.*, o.raw FROM idea i LEFT JOIN original o ON o.idea=i.id WHERE i.id $'), of('SELECT * FROM memory WHERE idea $'), of('SELECT * FROM base WHERE idea $'), of('SELECT l.* FROM link l JOIN idea b ON b.id=l.b AND b.deleted_at=0 WHERE l.a $ ORDER BY l.how, l.b'), of('SELECT * FROM question WHERE idea $ AND deleted_at=0 ORDER BY created_at, id'),
        of('SELECT * FROM lesson WHERE idea $ AND deleted_at=0 ORDER BY created_at, id'), of('SELECT c.* FROM cite c JOIN source s ON s.id=c.source AND s.deleted_at=0 WHERE c.idea $ ORDER BY c.source, c.quote'), of('SELECT * FROM attached WHERE idea $ ORDER BY file'), of('SELECT * FROM taught WHERE idea $ ORDER BY at'),
        of('SELECT * FROM answer WHERE idea $ ORDER BY at, id'), of('SELECT e.*, a.idea main FROM evidence e JOIN answer a ON a.id=e.answer JOIN idea x ON x.id=e.idea AND x.deleted_at=0 WHERE a.idea $ ORDER BY e.idea'),
      ])).map((r) => r.results), by = (rows: Row[] | undefined, key = 'idea') => Map.groupBy(rows ?? [], (r) => r[key] as string);
      const m = by(memory), b = by(base), l = by(link, 'a'), q = by(asked), t = by(lesson), c = by(cite), f = by(file), x = by(met), a = by(answer), s = by(says, 'answer'), ideas = by(idea, 'id');
      for (const id of order.slice(k, k + CHUNK)) {
        const row = ideas.get(id)?.[0], topic = row && title.get(row.topic as string); if (!row || !topic) continue; const mine = a.get(id) ?? [], memory = m.get(id)?.[0], questions = q.get(id) ?? [];
        for (const z of mine) if (json<Partial<Reply>>(z.reply as string, {}).how === 'drawn') drawn.push(z.id as string);
        yield { ...said(IDEA, row), memory: memory ? said(MEMORY, { ...memory, held: b.get(id)?.[0]?.held }) : null, links: (l.get(id) ?? []).map((r) => said(LINK, r)), questions: questions.map((r) => said(QUESTION, r)), lessons: (t.get(id) ?? []).map((r) => said(LESSON, r)), cites: (c.get(id) ?? []).map((r) => said(CITE, r)), files: (f.get(id) ?? []).map((r) => r.file), met: (x.get(id) ?? []).map((r) => said(MET, r)),
          answers: mine.map((r) => ({ ...said(ANSWER, r), says: (s.get(r.id as string) ?? []).map((e) => said(SAYS, e)) })) };
        const ready = questions.filter((r) => r.state === 'ready');
        await pack.add({ id, topic: topic.id as string, deck: topic.title as string, section: row.section as string, keep: topic.keep as number, title: row.title as string, claim: row.claim as string, tags: json<string[]>(row.raw as string, [])[2] ?? '', archived: !!row.archived_at || !!topic.archived_at, picture: pictures.some((p) => p.id === row.picture) ? (row.picture as string) : null, memory: memory ? (memory as unknown as MemoryRow) : null,
          questions: (ready.length ? ready : questions).map((r) => ({ ...question(r as unknown as QuestionRow), asked: r.asked as number })), answers: mine.filter((r) => !r.void).map((r) => ({ at: r.at as number, outcome: r.outcome as string, took: r.took as number, help: r.help as number })) });
      }
    }
  }
  yield { name: 'data/ideas.json', data: lines(ideas()) };

  async function* answers() {
    yield 'when,topic,idea,question,you said,right answer,result,counted,with help,seconds,answered in\n';
    for (let at = -1, id = ''; ;) {
      const rows = await all<Row & { id: string; at: number }>(`SELECT a.id, a.at, a.reply, a.outcome, a.judged, a.expected, a.help, a.void, a.counts, a.took, a.via, a.tz, t.title topic, i.title idea, CASE WHEN a.via='import' THEN json_object('prompt', q.prompt, 'answer', q.answer) ELSE a.asked END asked FROM answer a JOIN idea i ON i.id=a.idea JOIN topic t ON t.id=i.topic LEFT JOIN question q ON q.id=a.question WHERE a.owner=?1 AND a.at>=?2 AND (a.at>?2 OR a.id>?3) AND i.deleted_at=0 AND t.deleted_at=0 ORDER BY a.at, a.id LIMIT 1000`, at, id);
      yield rows.map((r) => { const x = answerRow(r as never), asked = json<{ answer?: string }>(r.asked as string, {}); return [new Date(r.at).toISOString(), r.topic, r.idea, x.prompt ?? '', x.said, asked.answer ?? '', r.void ? 'taken back' : r.outcome, r.counts ? 'yes' : 'no', r.help ? 'yes' : 'no', Math.round((r.took as number) / 100) / 10, r.via].map(cell).join(',') + '\n'; }).join('');
      if (rows.length < 1000) return; ({ at, id } = rows.at(-1)!);
    }
  }
  yield { name: 'answers.csv', data: utf8(answers()) };

  async function* sources() {
    const ids = await all<{ id: string }>('SELECT id FROM source WHERE owner=?1 AND deleted_at=0 ORDER BY added_at, id');
    for (const { id } of ids) { const [s, h] = await db.batch<Row>([db.prepare('SELECT * FROM source WHERE id=?').bind(id), db.prepare('SELECT * FROM highlight WHERE source=? ORDER BY place, key').bind(id)]); if (s!.results[0]) yield { ...said(SOURCE, s!.results[0]), highlights: h!.results.map((r) => said(HIGHLIGHT, r)) }; }
  }
  yield { name: 'data/sources.json', data: lines(sources()) };
  yield { name: 'data/pictures.json', data: lines(pictures.map((p) => said(PICTURE, p as unknown as Row))) };
  yield { name: 'data/files.json', data: lines(files.map((f) => ({ ...said(FILE, f as unknown as Row), size: f.size, path: where(f) }))) };
  yield { name: 'data/covered.json', data: lines((await all('SELECT c.* FROM covered c JOIN topic t ON t.id=c.topic AND (t.deleted_at=0 OR t.deleted_at=c.at) WHERE c.owner=?1 ORDER BY c.at, c.position, c.id')).map((r) => said(COVERED, r))) };
  yield { name: 'data/history.json', data: lines((await all('SELECT * FROM event WHERE owner=?1 ORDER BY seq')).map((r) => said(EVENT, r))) };
  yield { name: 'data/talk.json', data: lines((await all('SELECT * FROM talk WHERE owner=?1 ORDER BY at, rowid')).map((r) => said(TALK, r))) };
  const [[prefs], [user], [reminder]] = await Promise.all([all('SELECT * FROM prefs WHERE owner=?1'), all('SELECT email, tz, created_at FROM users WHERE id=?1'), all('SELECT minute, timezone FROM reminder_settings WHERE user_id=?1 AND stopped=0')]), minute = reminder?.minute as number | undefined, two = (x: number) => String(x).padStart(2, '0');
  yield { name: 'data/settings.json', data: bytes(JSON.stringify({ ...(prefs ? said(PREFS, prefs) : {}), email: user?.email, timezone: tz, joined: new Date((user?.created_at as number) * 1000).toISOString(), reminder: minute === undefined ? null : `${two(Math.floor(minute / 60))}:${two(minute % 60)}` }, null, 2) + '\n') };

  const stored = async function* (key: string) { const o = await env.FILES.get(key); if (o) yield* each(o.body as ReadableStream<Uint8Array>); }, there = async (key: string) => !!(await env.FILES.head(key));
  async function* anki(): AsyncIterable<Thing> {
    const shown: [string, string][] = []; for (const [name, { file, picture }] of pack.media) { const key = picture ? `pictures/${file}.png` : file.startsWith('f_c') && (await there(`covers/${file}`)) ? `covers/${file}` : `files/${file}`; if (await there(key)) shown.push([name, key]); }
    yield { name: 'meta', data: META, asIs: true }; yield { name: 'collection.anki21', data: pages(pack.close()) }; yield { name: 'media', data: mediaList(shown.map(([name]) => name)) };
    for (const [i, [, key]] of shown.entries()) yield { name: String(i), data: stored(key), asIs: true };
  }
  yield { name: 'Anki.apkg', data: zipped(anki(), new Date(now)), asIs: true };

  for (const f of files) { const key = f.id.startsWith('f_c') && (await there(`covers/${f.id}`)) ? `covers/${f.id}` : `files/${f.id}`; yield { name: where(f), data: stored(key), asIs: /^(image\/(?!svg)|audio|video|application\/(pdf|zip|epub))/.test(f.type) }; }
  for (const p of pictures) for (const end of ['png', 'ink', 'glow']) yield { name: `pictures/${p.id}.${end}`, data: stored(`${p.files}.${end}`), asIs: end === 'png' };
  for (const id of drawn) { const o = await env.FILES.get(`drawings/${id}`), m = /^data:(image\/[a-z+]+);base64,/.exec(o ? await o.text() : ''); if (!m) continue; const all = await (await env.FILES.get(`drawings/${id}`))!.text(); yield { name: `drawings/${id}.${endOf(m[1]!)}`, data: Uint8Array.from(atob(all.slice(m[0].length)), (c) => c.charCodeAt(0)), asIs: true }; }
}

/** The library's own name, so that a file can be told from another library's. It says nothing about whose it is. */
const name = async (ctx: Ctx) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(`library ${ctx.owner} ${ctx.env.AUTH_SECRET}`))).subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
/** A JSON list with one thing on each line. */
async function* lines(rows: Iterable<unknown> | AsyncIterable<unknown>): AsyncIterable<Uint8Array> {
  let held = '[\n', any = false; for await (const r of rows) { held += (any ? ',\n' : '') + JSON.stringify(r); any = true; if (held.length > 65_000) { yield bytes(held); held = ''; } }
  yield bytes(held + (any ? '\n]\n' : ']\n'));
}
async function* utf8(from: AsyncIterable<string>): AsyncIterable<Uint8Array> { for await (const s of from) if (s) yield bytes(s); }
/** Let go of each page once it has been written. */
async function* pages(all: Uint8Array[]): AsyncIterable<Uint8Array> { for (let i = 0; i < all.length; i += 256) { const some = all.slice(i, i + 256), out = new Uint8Array(some.length * 4096); some.forEach((p, k) => out.set(p, k * 4096)); all.fill(NONE, i, i + 256); yield out; } }
const NONE = new Uint8Array();
/** A cell a spreadsheet will show and never run. */
const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?[\d.,]+%?$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
