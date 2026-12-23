#!/usr/bin/env node
// Goes back to what people had before the last deploy, or to the version named.
//   node scripts/release/rollback.mjs <preview|production> [version id] [--to-first]
//
// Only the worker goes back. The database stays as it is, so whatever people did since is kept, and shows again when a newer version returns.
// --to-first goes back to the first version of Scry (what production ran before scripts/release/swap.mjs). What that loses sight of, until the new version
// returns: topics, answers, lessons and highlights made since, because the first version reads its own old tables, which stood still. Dates people had moved
// by studying are where they were on the day of the swap. Coming forward again (swap.mjs --again) brings along what they add and answer in the first version
// meanwhile; what they reword, snooze or remove there stays behind if they had already used the new one. What stays right, because both versions use the same tables: accounts, being signed in, passkeys, plans and payments, tokens.
import { closed, flag, kept, main, place, read, stop, write } from './cloudflare.mjs';

if (import.meta.main) await main(async () => {
  const args = process.argv.slice(2), first = flag(args, '--to-first'), at = place(args[0]), notes = kept(`${at.name}.json`), swap = read(kept('swap', 'state.json')), old = swap?.before;
  const now = at.serving(), deploys = closed(read(notes)?.deploys ?? [], now), to = args[1] ?? (first ? old : deploys.at(-1)?.before) ?? stop('Nothing says what was there before. Pick one from `wrangler versions list --name ' + at.worker + '` and give its id.');
  const toOld = first || to === old; if (now === to) console.log(`People have ${to} already.`);
  else { write(notes, { deploys }); const r = at.raw(['rollback', to, '--name', at.worker, '--yes', '--message', 'Back from ' + now]); if (!r.ok) stop(`It did not go back:\n${(r.err + r.out).trim().slice(-1500)}\nIn the dashboard: Workers, ${at.worker}, Deployments.`); console.log(`${at.home} is back on ${to}.`); }
  if (!toOld) return;
  // The first version has no idea of a clock or a queue. Both belong to the worker and not to one version of it, so they are taken away by hand.
  const quiet = at.raw(['triggers', 'deploy', '--name', at.worker, '-c', calm(at)]); console.log(quiet.ok ? 'The clock is stopped.' : `The clock still ticks, which only makes noise in the log: ${quiet.err.trim().slice(-300)}`);
  for (const q of at.config.queues.consumers) { const r = at.raw(['queues', 'consumer', 'worker', 'remove', q.queue, at.worker]); console.log(r.ok ? `Nothing is taken from ${q.queue} any more.` : `${q.queue} still has a reader, which does no harm: ${r.err.trim().slice(-300)}`); }
  console.log('To come forward again: node scripts/release/swap.mjs --again');
});

/** The same worker with nothing that starts by itself. */
function calm(at) { const file = kept('calm.json'); write(file, { name: at.worker, compatibility_date: at.config.compatibility_date, workers_dev: false, preview_urls: false, triggers: { crons: [] } }); return file; }
