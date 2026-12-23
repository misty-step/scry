#!/usr/bin/env node
// The day production goes from the first version of Scry to this one. Six steps; each can be run again, and the whole can be left and taken up where it was.
//
//   node scripts/release/swap.mjs                      where it stands, and what comes next
//   node scripts/release/swap.mjs --go [--until move]  do what is left, up to and with a step
//   node scripts/release/swap.mjs --step move          do one step (again)
//   node scripts/release/swap.mjs --again              after going back: start over from the first step, with a new backup
//   … --secrets OPENROUTER_API_KEY,OPERATORS           sent along with the deploy, from this command's environment
//   … --accept name,name                               let a named trouble of takeover.mjs pass, once someone has looked
//   … --local <folder>                                 practise on the database wrangler keeps in that folder. Nothing leaves this machine, and nothing is deployed
//
// Until step 5 nobody notices anything. The first version goes on answering, reads and writes its own tables only, and the new ones beside them mean nothing
// to it. Twice, while D1 reads its data out or takes data in, a request may wait for a second or two or be told to try again.
// Between the last look before the deploy and the deploy itself people may still study in the first version. Step 6 carries that over as well.
//
// Someone may already have done something in the new version: in that minute, or before everyone went back to the first one for a while (--again). What they
// have in the new one is theirs and stays. What they added and answered in the first one since comes over, and whatever they answered in both is worked out
// from both. What stays behind in the old tables, for them alone: what they reworded, moved, snoozed, archived or removed there meanwhile.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { run as takeover } from '../takeover.mjs';
import { loaded, restorable } from './backup.mjs';
import { built } from './build.mjs';
import { flag, kept, main, option, place, read, stop, write } from './cloudflare.mjs';
import { deploy, health, secrets } from './deploy.mjs';
import { addTables, missing } from './tables.mjs';

const args = process.argv.slice(2), local = option(args, '--local'), names = (option(args, '--secrets') ?? '').split(',').filter(Boolean), accept = (option(args, '--accept') ?? '').split(',').filter(Boolean);
const until = option(args, '--until'), only = option(args, '--step'), go = flag(args, '--go'), again = flag(args, '--again');
const at = place('production', { local }), folder = local ? 'swap-practice' : 'swap'; mkdirSync(kept(folder), { recursive: true, mode: 0o700 });
const file = (name) => kept(folder, name), notes = file('state.json'), state = read(notes) ?? { done: {} }, save = () => write(notes, state), stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

const counted = (path, sql) => { const db = new DatabaseSync(path, { readOnly: true }); try { return Object.values(db.prepare(sql).get()); } finally { db.close(); } };

/** Read everything out, work out what is new on a copy, and put exactly that into the real database. Then look again: a copy taken afterwards must leave nothing to do. */
async function carry(round) {
  const sql = file(`${round}.sql`), copy = file(`${round}.sqlite`), work = file(`${round}-work.sql`);
  const look = async () => { at.export(sql); loaded(sql, copy); return takeover(copy, { sql: work, accept }).catch((e) => { if (e.why) stop(`The takeover will not go on, and wrote nothing:\n${e.why.map((w) => `  ${w.name}: ${w.say} (${w.n}${w.examples.length ? `, such as ${w.examples.join(', ')}` : ''})`).join('\n')}`); throw e; }); };
  try {
    const t = await look(), rows = Object.values(t.wrote).reduce((n, x) => n + x, 0);
    if (statSync(work).size) at.apply(work);
    const after = await look(), left = Object.entries(after.wrote).filter(([, n]) => n);
    // Someone may have studied in the first version in between. That is only more to carry, and the next round takes it.
    if (left.length) console.log(`  Since then there is more: ${left.map(([k, n]) => `${k} ${n}`).join(', ')}. The next look takes it.`);
    console.log(`  ${rows} rows written. ${t.people} people; ${after.counts.cards} cards are ${after.counts.ideas} ideas and ${after.counts.kept} highlights; ${after.counts.reviews} reviews are ${after.counts.answers} answers; ${after.due} dates are the same to the second.`);
    if (t.begun) console.log(`  ${t.begun} of them had begun in the new version, and what they did there stays. ${t.joined} answers they gave in the first one since were added to what they know; ${t.apart} of their dates are the new version’s own.`);
    return { rows, people: t.people, counts: after.counts, due: after.due, left: left.length };
  } finally { for (const f of [sql, copy, work]) rmSync(f, { force: true }); }
}

const STEPS = [
  { name: 'check', say: 'Is everything here and there that the rest needs', fails: 'Nothing has changed. Put right what it names and run it again.', async run() {
    if (local) { await built(); return { practice: true }; }
    const { build, server } = await built(), { payments, mail } = await health(at.home); if (/-changed$/.test(build)) stop('There are changes here that are not committed.');
    secrets(at, names); for (const q of at.config.queues.consumers) for (const n of [q.queue, q.dead_letter_queue]) if (!at.raw(['queues', 'info', n]).ok) stop(`There is no queue ${n}. Run: node scripts/release/setup.mjs production`);
    at.wrangler(['deploy', '--dry-run']); console.log(`  ${build}: ${server}. The first version says payments ${payments ?? 'nothing'}, mail ${mail ?? 'nothing'}.`); return { build };
  } },
  { name: 'backup', say: 'Two ways back for the database: a moment D1 can return to, and a file', fails: 'Nothing has changed. Do not go on without it.', run() {
    const bookmark = at.bookmark(), sql = file(`backup-${stamp()}.sql`), copy = sql.replace(/sql$/, 'sqlite'); at.export(sql); chmodSync(sql, 0o600); loaded(sql, copy);
    const long = restorable(copy, sql.replace(/\.sql$/, '-restorable.sql')), [sound] = counted(copy, 'PRAGMA integrity_check'), [people, cards, reviews] = counted(copy, 'SELECT (SELECT COUNT(*) FROM users),(SELECT COUNT(*) FROM items),(SELECT COUNT(*) FROM reviews)'); rmSync(copy, { force: true });
    if (sound !== 'ok' || !people) stop('The file that came out is not whole.'); if (long.length) console.log(`  Rows in ${long.join(', ')} are too long to go back in from the file. The moment has them.`);
    state.before ??= at.serving(); console.log(`  ${people} people, ${cards} cards, ${reviews} reviews in ${sql}\n  Moment: ${bookmark}\n  People have version ${state.before ?? '(none: practice)'}`);
    return { bookmark, sql, sha256: createHash('sha256').update(readFileSync(sql)).digest('hex'), people, cards, reviews };
  } },
  { name: 'tables', say: 'The new tables, beside the old ones', fails: 'All of them were added or none. The first version is not affected either way. Run it again.', run() { const added = addTables(at); console.log(`  ${added ? `${added} added.` : 'All there.'}`); return { added }; } },
  { name: 'move', say: 'Everyone’s library, from the old tables into the new', fails: 'All of a file goes in or none of it. The old tables are only read, and the first version does not know the new ones. Run it again.', run: () => carry('move') },
  { name: 'deploy', say: 'What people did since, and then the new version answers', fails: 'If the address does not work: node scripts/release/rollback.mjs production --to-first. That takes seconds, and the first version finds everything as it left it.', async run() {
    const build = await built(); if (!local) secrets(at, names); await carry('top-up');
    if (local) { if (missing(at).length) stop('Tables are missing.'); console.log('  Practice: not deployed.'); return { practice: true }; }
    return deploy(at, { names, build, log: (s) => console.log('  ' + s) });
  } },
  { name: 'last-look', say: 'What was done in the first version while the new one was on its way', fails: 'The new version works without it. Run it again. Old and new tables are both as they were.', run: () => carry('last-look') },
];

if (import.meta.main) await main(async () => {
  if (again) { if (existsSync(notes)) renameSync(notes, file(`state-${stamp()}.json`)); write(notes, { before: state.before, done: {} }); console.log('Starting over. The first version stays the one to go back to.'); return; }
  const pick = (n) => STEPS.find((s) => s.name === n) ?? stop(`There is no step ${n}. They are ${STEPS.map((s) => s.name).join(', ')}.`);
  const next = STEPS.find((s) => !state.done[s.name]), todo = only ? [pick(only)] : go ? STEPS.slice(next ? STEPS.indexOf(next) : STEPS.length, until ? STEPS.indexOf(pick(until)) + 1 : undefined) : [];
  if (only) { const early = STEPS.slice(0, STEPS.indexOf(todo[0])).find((s) => !state.done[s.name]); if (early) stop(`${early.name} comes first.`); }
  for (const s of todo) {
    console.log(`${s.name}: ${s.say}`); const began = Date.now();
    try { state.done[s.name] = { at: new Date().toISOString(), ...(await s.run()) }; save(); console.log(`  Done in ${((Date.now() - began) / 1000).toFixed(1)} seconds.`); }
    catch (e) { delete state.done[s.name]; save(); console.error(`\n${s.name} did not finish. ${s.fails}`); throw e; }
  }
  if (todo.length) console.log('');
  for (const s of STEPS) console.log(`${state.done[s.name] ? `done ${state.done[s.name].at.slice(0, 16).replace('T', ' ')}` : 'to do           '.padEnd(21)}  ${s.name.padEnd(10)} ${s.say}`);
  if (STEPS.every((s) => state.done[s.name])) console.log(`\nNow walk through it as a person: node scripts/release/smoke.mjs ${at.home}\nTo go back: node scripts/release/rollback.mjs production --to-first`);
});
