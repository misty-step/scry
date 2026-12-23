#!/usr/bin/env node
// Builds what is here and gives it to people.
//
//   node scripts/release/deploy.mjs <preview|production> [--secrets NAME,NAME] [--check]
//
// In order: build; is every secret there; add what the database lacks (never takes away); deploy; wait until the address answers with this very build.
// --secrets sends those names along, each with the value it has in this command's own environment; run it under pass-env or `op run`. Nothing is written down.
// VAPID_PUBLIC and VAPID_PRIVATE, the pair that signs notifications, are made here when the worker has none. --check stops before anything is changed.
import { createECDH } from 'node:crypto';
import { built } from './build.mjs';
import { closed, flag, kept, main, option, place, read, stop, write } from './cloudflare.mjs';
import { addTables, missing } from './tables.mjs';

/** The pair of keys a browser knows our notifications by. Changing it later would silence every device that said yes. */
function pushKeys() { const key = createECDH('prime256v1'); key.generateKeys(); return { VAPID_PUBLIC: key.getPublicKey().toString('base64url'), VAPID_PRIVATE: key.getPrivateKey().toString('base64url') }; }

/** The secrets to send along, and whether that is all of them. */
export function secrets(at, names) {
  const there = at.secrets(), have = new Set(there ?? []), send = {};
  for (const n of names) send[n] = process.env[n]?.trim() || stop(`${n} was to be sent along, and is not in this command's environment.`);
  if (!have.has('VAPID_PRIVATE') && !send.VAPID_PRIVATE) Object.assign(send, pushKeys());
  const lacks = at.config.secrets.required.filter((n) => !have.has(n) && !send[n]);
  if (lacks.length) stop(`${at.worker} has no ${lacks.join(', ')}. Put ${lacks.length > 1 ? 'them' : 'it'} in the environment and name ${lacks.length > 1 ? 'them' : 'it'} after --secrets.`);
  if (at.name === 'production') { const k = send.STRIPE_SECRET_KEY; if (k && !/^(sk|rk)_live_/.test(k)) stop('STRIPE_SECRET_KEY is not a live key.'); if (send.AUTH_SECRET && have.has('AUTH_SECRET')) stop('AUTH_SECRET stays as it is: a new one signs everyone out and locks their Readwise away.'); }
  if (at.name === 'preview' && /^(sk|rk)_live_/.test(send.STRIPE_SECRET_KEY ?? '')) stop('A preview never gets a live Stripe key.');
  return { send, first: there === null };
}

/** What it runs with, in the few words a release needs. The first version says it the same way. */
export const said = (h) => ({ ...h, payments: h.stripe, mail: h.mail === 'ready', models: h.ai, push: h.push === 'ready' });
/** What the address says about itself. */
export async function health(home, gate) { try { const r = await fetch(new URL('healthz', home), { headers: gate ? { 'x-scry-gate': gate } : {}, signal: AbortSignal.timeout(10_000), cache: 'no-store' }); return { status: r.status, ...said(await r.json()) }; } catch (e) { return { status: 0, ok: false, problem: e.message }; } }

export async function deploy(at, { names = [], build, log = console.log }) {
  if (at.name === 'production' && /-changed$/.test(build.build)) stop('There are changes here that are not committed. Production only gets what is in a commit.');
  const { send, first } = secrets(at, names), before = first ? null : at.serving(), notes = kept(`${at.name}.json`), past = read(notes) ?? { deploys: [] };
  const added = addTables(at); log(added ? `Added ${added} things to the database.` : 'The database has everything.');
  // Written before, so that going back works even if this is cut off halfway.
  if (before) { past.deploys = closed(past.deploys, before); past.deploys.push({ at: new Date().toISOString(), build: build.build, before }); write(notes, past); }
  const some = Object.keys(send).length; if (some) log(`Sending along ${Object.keys(send).join(', ')}.`);
  at.wrangler(['deploy', '--var', `BUILD:${build.build}`, '--var', `RELEASE:${build.commit}`, '--message', `Scry ${build.build}`, ...(some ? ['--secrets-file', '/dev/stdin'] : [])], { input: some ? JSON.stringify(send) : undefined });
  // What it became. Without it the upload may never have gone through (`closed`).
  if (before) { past.deploys.at(-1).after = at.serving(); write(notes, past); }
  const until = Date.now() + 120_000; let seen, right = 0;
  // Three answers in a row: the first may come from one of many places that have it already.
  while (Date.now() < until && right < 3) { seen = await health(at.home); right = seen.ok && seen.build === build.build ? right + 1 : 0; await new Promise((r) => setTimeout(r, 1500)); }
  if (right < 3) stop(`${at.home} does not answer as this build after two minutes. It says: ${JSON.stringify(seen)}\nGo back with: node scripts/release/rollback.mjs ${at.name}`);
  log(`${at.home} is ${build.build}. Payments ${seen.payments}, mail ${seen.mail}, models ${seen.models}, notifications ${seen.push}.`);
  const wrong = [seen.local && 'it thinks it is on someone’s own machine', !seen.mail && 'it cannot send email', !seen.models && 'it has no model key', !seen.push && 'it cannot send notifications', at.name === 'production' && seen.payments !== 'live' && `payments are ${seen.payments}, not live`].filter(Boolean);
  if (wrong.length) stop(`It runs, but ${wrong.join(', and ')}.\nGo back with: node scripts/release/rollback.mjs ${at.name}`);
  return { before, build: build.build };
}

if (import.meta.main) await main(async () => {
  const args = process.argv.slice(2), names = (option(args, '--secrets') ?? '').split(',').filter(Boolean), check = flag(args, '--check'), at = place(args[0]), build = await built();
  // The first time, production's old tables have to be read over as well, which this does not do.
  if (at.name === 'production' && !at.ask(`SELECT 1 FROM sqlite_master WHERE name='v1_number'`).length) stop('Production is still the first version. Hand over with: node scripts/release/swap.mjs');
  console.log(`Built ${build.build}: ${build.server}.`);
  if (check) { secrets(at, names); at.wrangler(['deploy', '--dry-run']); console.log(`Everything is there. The database lacks ${missing(at).length} things, which a deploy would add.`); return; }
  await deploy(at, { names, build }); console.log(`To go back: node scripts/release/rollback.mjs ${at.name}`);
});
