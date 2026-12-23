// node scripts/starter.mjs <topic title> <slug>
// Turns a topic in the library at SCRY_STATE into one that ships with Scry: src/starters/<slug>.json and its pictures. Stop that library's server first, then list the slug in src/starters/index.ts.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleServer } from './bundle.mjs';
import { host, root } from './host.mjs';

const [title, slug] = process.argv.slice(2);
if (!title || !/^[a-z0-9-]+$/.test(slug ?? '')) { console.error('node scripts/starter.mjs "<topic title>" <slug>'); process.exit(2); }
const h = await host({ port: Number(process.env.PORT ?? 4799), script: await bundleServer(), mounts: 'http://localhost:4799/', quiet: true });
try {
  const db = await h.db(), files = await h.files(), all = async (sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;
  const [t] = await all('SELECT * FROM topic WHERE title=? AND deleted_at=0 ORDER BY created_at DESC', title); if (!t) throw new Error(`No topic called “${title}”.`);
  const ideas = await all('SELECT i.*, p.alt, p.files FROM idea i LEFT JOIN picture p ON p.id=i.picture WHERE i.topic=? AND i.deleted_at=0 AND i.archived_at=0 ORDER BY i.position', t.id), names = new Map(ideas.map((i) => [i.id, i.title])), folder = join(root, 'src/web/public/starters', slug), pictures = [];
  mkdirSync(folder, { recursive: true });
  const made = [];
  for (const i of ideas) {
    if (i.picture) { for (const mode of ['ink', 'glow']) { const o = await files.get(`${i.files}.${mode}`); writeFileSync(join(folder, `${pictures.length}.${mode}`), Buffer.from(await o.arrayBuffer())); } pictures.push({ id: i.picture, alt: i.alt ?? '' }); }
    const links = await all('SELECT b, how FROM link WHERE a=?', i.id), [cite] = await all('SELECT s.title, s.url, c.quote, c.place "where" FROM cite c JOIN source s ON s.id=c.source WHERE c.idea=? AND s.deleted_at=0 LIMIT 1', i.id);
    made.push({
      title: i.title, claim: i.claim, why: i.why, text: i.text, kind: i.kind, section: i.section, scene: '', ...(i.glyph ? { glyph: i.glyph } : {}), ...(i.picture ? { picture: i.picture } : {}),
      needs: links.filter((l) => l.how === 'needs').map((l) => names.get(l.b)).filter(Boolean), like: links.filter((l) => l.how === 'like').map((l) => names.get(l.b)).filter(Boolean),
      questions: (await all(`SELECT * FROM question WHERE idea=? AND deleted_at=0 AND state='ready' ORDER BY rung, created_at`, i.id)).map((q) => ({ prompt: q.prompt, answer: q.answer, parts: JSON.parse(q.parts), why: q.why, rung: q.rung, body: JSON.parse(q.body) })),
      lessons: (await all(`SELECT body FROM lesson WHERE idea=? AND deleted_at=0 AND state='ready' AND purpose='teach' ORDER BY created_at`, i.id)).map((l) => JSON.parse(l.body)), ...(cite ? { cite } : {}),
    });
  }
  writeFileSync(join(root, 'src/starters', slug + '.json'), JSON.stringify({ slug, title: t.title, about: t.about, kind: t.kind, keep: t.keep, ink: t.ink, pictures, ideas: made }, null, 1) + '\n');
  console.log(`${t.title}: ${made.length} ideas, ${pictures.length} pictures`);
} finally { await h.stop(); }
