#!/usr/bin/env node
// Makes what one of the two places needs on Cloudflare and does not have yet: database, bucket, queue, and the queue for messages that keep failing. Run it as often as you like.
//   node scripts/release/setup.mjs <preview|production>
import { main, place, stop } from './cloudflare.mjs';

if (import.meta.main) await main(async () => {
  const at = place(process.argv[2]), { config, json, raw } = at, db = config.d1_databases[0].database_name;
  const make = (what, args) => { const r = raw(args); if (r.ok) console.log(`Made ${what}.`); else if (/already (exists|taken|owned)|\b(11009|10004)\b/i.test(r.err + r.out)) console.log(`${what} is there.`); else stop(`${what}: ${(r.err + r.out).trim().slice(-600)}`); };
  if (json(['d1', 'list', '--json']).some((d) => d.name === db)) console.log(`database ${db} is there.`);
  else if (at.name === 'production') stop(`There is no database ${db}. Production's is never made here: this is probably another account.`);
  else make(`database ${db}`, ['d1', 'create', db]);
  if (at.name === 'preview') for (const b of config.r2_buckets) make(`bucket ${b.bucket_name}`, ['r2', 'bucket', 'create', b.bucket_name]);        // production has its own already
  for (const q of config.queues.consumers) for (const name of [q.dead_letter_queue, q.queue]) make(`queue ${name}`, ['queues', 'create', name]);
});
