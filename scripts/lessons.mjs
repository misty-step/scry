// Draws lessons for a topic that ships with Scry, with a longer timeout, and writes them into src/starters/<slug>.json.
//   node scripts/lessons.mjs blue-sky --look ~/blue-sky.html     every idea a drawing would help and that has none, and a page with every drawing side by side
//   --only "Why Not Violet"    one idea, again · --about "the eye"  what it should show · --play  something to play with instead
//   --route steps              the everyday limits · --allow 1  the most it may spend, in dollars
// Each is checked in code and put right once. Whether it is true and good to look at only you can say: look at every drawing before it ships.
import './key.mjs';
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { root } from './host.mjs';

const [slug, ...args] = process.argv.slice(2), val = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d), only = val('--only', ''), about = val('--about', ''), route = val('--route', 'steps_shipped'), kind = args.includes('--play') ? 'play' : 'steps', allow = Number(val('--allow', 1)) * 1e6;
if (!/^[a-z0-9-]+$/.test(slug ?? '')) { console.error('node scripts/lessons.mjs <slug> [--look <page.html>] [--only "<idea>"] [--about "…"] [--play] [--allow <dollars>]'); process.exit(2); }
const bundle = async (contents, options) => (await build({ stdin: { contents, resolveDir: root, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', write: false, outdir: root, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' }, ...options })).outputFiles;
const run = (file) => import('data:text/javascript;base64,' + Buffer.from(file.contents).toString('base64'));
const { askWith, draw, plaything, sortOut } = await run((await bundle(`export * from './src/server/lesson/draw.ts'; export { sortOut } from './src/server/lesson/need.ts';`))[0]);

/** Just enough of a database for the meter: it knows what may be spent and adds up what was. */
let micros = 0; const statement = (sql, v = []) => ({ sql, v, bind: (...more) => statement(sql, more), first: async () => ({ status: 'active', customer_ref: 'x', period_end: 0, past_due_since: 0, a: allow, u: micros, t: 0, o: 0, held: 0 }), run: async () => {}, all: async () => ({ results: [] }) });
const db = { prepare: (sql) => statement(sql), batch: async (list) => { for (const { sql, v } of list) if (/INTO usage/.test(sql)) micros += v.at(-1); } };
const ctx = { env: { OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, MODEL_API: process.env.MODEL_API }, db, now: Date.now(), owner: 1, email: '', tz: 'UTC', actor: 'you', later: () => {}, home: 'http://localhost/' };

const file = join(root, 'src/starters', slug + '.json'), topic = JSON.parse(readFileSync(file, 'utf8')), todo = topic.ideas.filter((i) => (only ? i.title === only : !i.lessons?.some((l) => l.kind === kind)));
if (!todo.length) { console.log(only ? `No idea called “${only}”.` : 'Every idea has one.'); process.exit(only ? 1 : 0); }
for (const i of todo) {
  const before = micros, brief = { topic: topic.title, ink: topic.ink, title: i.title, claim: i.claim, why: i.why, text: i.text, about }, tell = (what) => console.log(`${i.title.padEnd(36)} ${what}  $${((micros - before) / 1e6).toFixed(3)}`);
  try {
    const need = only ? { shows: 'asked for', varies: true } : await sortOut(ctx, i); if (kind === 'play' ? !need.varies : !need.shows) { tell('better in words'); continue; }
    const made = kind === 'play' ? await plaything(askWith(ctx, route), brief) : await draw(askWith(ctx, route), brief); if (!made) { tell('came out poor, not kept'); continue; }
    i.lessons = [...(i.lessons ?? []).filter((l) => l.kind !== kind), kind === 'play' ? { kind, html: made } : { kind, steps: made.steps }];
    writeFileSync(file, JSON.stringify(topic, null, 1) + '\n'); tell(kind === 'play' ? 'something to play with' : [`${made.steps.length} drawings`, ...made.flaws.map((f) => `step ${f.step}: ${f.says}`)].join(' · '));
  } catch (e) { tell(e.message + ' ' + (e.fix ?? '')); if (e.code === 'plan') break; }
}
console.log(`$${(micros / 1e6).toFixed(3)} in all`);

if (args.includes('--look')) {
  const [js, css] = await bundle(`import '@fontsource/redaction/latin-400.css'; import '@fontsource-variable/geist/wght.css'; import './src/web/ui/tokens.css'; import { renderToStaticMarkup } from 'react-dom/server.browser'; import { StillDrawing } from './src/web/lesson/Drawing';
    export const page = (t) => renderToStaticMarkup(<body data-ink={t.ink}>{t.ideas.map((i) => i.lessons.flatMap((l) => l.steps ? [<section key={i.title}><h2>{i.title}</h2><div>{l.steps.map((s, n) => <figure key={n}><StillDrawing svg={s.svg ?? ''} alt="" /><p>{s.say}</p>{s.guess && <small>{s.guess.prompt} {s.guess.options.map((o, k) => (k === s.guess.right ? \`[\${o}]\` : o)).join(' / ')}</small>}</figure>)}</div></section>] : []))}</body>);`, { loader: { '.woff2': 'dataurl', '.woff': 'empty' }, jsx: 'automatic' }), { page } = await run(js);
  const look = resolve(val('--look').replace(/^~/, process.env.HOME));
  writeFileSync(look, `<!doctype html><meta charset="utf-8"><title>${topic.title}</title><style>${css.text}body{margin:32px;background:var(--bg);color:var(--ink);font:400 17px/1.4 var(--read)}h2{font:400 30px/1.2 var(--read);margin:0 0 12px}section{margin-bottom:64px}section>div{display:grid;grid-template-columns:repeat(auto-fill,340px);gap:24px}figure{margin:0}figure>div{height:340px!important}p{margin:8px 0}small{color:var(--ink-3)}</style>${page(topic)}`); console.log(look);
}
process.exit();     // what React leaves open would keep it waiting
