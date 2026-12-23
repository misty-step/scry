// How well Scry reads an answer: every case in test/judge/cases.json goes through the app's own judge and the real models, and is compared with what a careful teacher would say.
//   node scripts/judge-eval.mjs                 about half a minute and two cents
//   node scripts/judge-eval.mjs --wrong         also lists every answer they disagree on
//   --only spoken      one kind of case, or spoken ones · --allow 0.1  the most it may spend, in dollars · --json <file>  everything, for a closer look
//   --root <folder>    another version of the source, to compare with · --cases <file>  another set of answers
import './key.mjs';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { root } from './host.mjs';

const args = process.argv.slice(2), has = (f) => args.includes(f), val = (f, d) => (has(f) ? args[args.indexOf(f) + 1] : d);
const source = resolve(val('--root', root)), only = val('--only', ''), allow = Number(val('--allow', 0.2)) * 1e6, AT_ONCE = 8;

const bundled = await build({ entryPoints: [join(source, 'src/server/judge/index.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const { judge } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));

/** Just enough of a database for the meter: it knows what may be spent and adds up what was. */
let micros = 0;
const statement = (sql, v = []) => ({ sql, v, bind: (...more) => statement(sql, more), first: async () => ({ status: 'active', customer_ref: 'x', period_end: 0, past_due_since: 0, a: allow, u: micros, t: 0, o: 0, held: 0 }), run: async () => {}, all: async () => ({ results: [] }) });
const db = { prepare: (sql) => statement(sql), batch: async (list) => { for (const { sql, v } of list) if (/INTO usage/.test(sql)) micros += v.at(-1); } };
const ctx = { env: { OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, MODEL_API: process.env.MODEL_API }, db, now: Date.now(), owner: 1, email: '', tz: 'UTC', actor: 'you', later: () => {}, home: 'http://localhost/' };

const GOT = { y: 'yes', n: 'no', x: 'wrong' };
const cases = JSON.parse(await readFile(val('--cases', join(root, 'test/judge/cases.json')), 'utf8')).flatMap(({ cases, accept = [], body = { kind: 'recall', accept, long: false }, ...q }) => cases.map((c) => ({ q: { ...q, body }, how: 'typed', ...c }))).filter((c) => !only || c.kind === only || c.how === only);
const rows = new Array(cases.length); let next = 0;
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (next < cases.length) {
    const i = next++, c = cases[i], t = performance.now();
    try { const j = await judge(ctx, c.q, { text: c.said, how: c.how, ...(c.pick ? { pick: c.pick } : {}) }); rows[i] = { ...c, got: j.outcome, parts: j.parts.map((p) => p.got), by: j.by, model: j.model ?? '', ms: performance.now() - t }; }
    catch (e) { rows[i] = { ...c, got: 'error', parts: [], by: 'model', model: '', ms: performance.now() - t, error: e.message }; }
  }
}));

const pass = (o) => o === 'right' || o === 'close', share = (n, of) => `${n} of ${of}`.padEnd(12) + `${(100 * n / (of || 1)).toFixed(1)}%`;
const miss = rows.filter((r) => r.want === 'miss'), had = rows.filter((r) => r.want !== 'miss'), read = rows.filter((r) => r.by === 'model'), errors = rows.filter((r) => r.got === 'error');
const wrong = {
  'False passes': miss.filter((r) => pass(r.got) && r.got !== r.or), 'False misses': had.filter((r) => r.got === 'miss' && r.or !== 'miss'),
  'Too kind': had.filter((r) => r.want === 'close' && r.got === 'right' && r.or !== 'right'), 'Too harsh': had.filter((r) => r.want === 'right' && r.got === 'close' && r.or !== 'close'),
};
const parts = rows.filter((r) => r.parts.length === r.had.length).flatMap((r) => [...r.had].map((h, i) => (GOT[h] === 'yes') === (r.parts[i] === 'yes')));
const quick = Object.entries(Object.groupBy(read, (r) => r.model)).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
const times = read.map((r) => r.ms).sort((a, b) => a - b), at = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))] ?? 0).toLocaleString('en-US') + ' ms';
const line = (name, value, note = '') => console.log(name.padEnd(16) + value.padEnd(22) + note);

if (has('--wrong')) for (const [name, list] of Object.entries(wrong)) {
  if (list.length) console.log(`\n${name}`);
  for (const r of list) console.log(`  ${r.q.prompt}\n    ${r.how === 'spoken' ? 'spoken: ' : ''}${JSON.stringify(r.pick ?? r.said)}  teacher ${r.want} ${r.had}, Scry ${r.got} ${r.parts.map((p) => p[0]).join('')}  (${r.kind}${r.model === quick ? '' : ', ' + (r.model || 'code')})`);
}
console.log();
line('Answers', String(rows.length), `${read.length} read by a model, ${rows.length - read.length} by code`);
line('False passes', share(wrong['False passes'].length, miss.length), 'wrong, but let through');
line('False misses', share(wrong['False misses'].length, had.length), 'right or close, but marked a miss');
line('Too kind', share(wrong['Too kind'].length, had.filter((r) => r.want === 'close').length), 'close, but called right');
line('Too harsh', share(wrong['Too harsh'].length, had.filter((r) => r.want === 'right').length), 'right, but called close');
line('Parts agreed', share(parts.filter(Boolean).length, parts.length));
line('Second reader', share(read.filter((r) => r.model !== quick).length, read.length), 'needed a slower, stronger model');
line('Time', `${at(0.5)} median`, `${at(0.95)} at the 95th percentile, of those a model read`);
line('Cost', `$${(micros / 1e6).toFixed(4)}`, `$${(micros / 1e6 / (read.length || 1)).toFixed(6)} an answer`);
if (errors.length) line('Failed', String(errors.length), errors[0].error);
if (has('--json')) await writeFile(val('--json'), JSON.stringify(rows));
