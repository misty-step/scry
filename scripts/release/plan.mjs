#!/usr/bin/env node
// Gives someone the plan they pay for, when Scry has lost track of it. It asks Stripe what the subscription is now and writes what a webhook would have written, with the very same rule.
//
//   STRIPE_SECRET_KEY=… node scripts/release/plan.mjs <preview|production> --user <users.id> --subscription <sub_…> [--write]
//
// Without --write it only says what it would do. Stripe is only read. Whoever has that number, their plan before and after, are shown without a name or address.
// It stops when the subscription is for another product, is over, or belongs to somebody else here, and when the person already pays for a different one.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { root } from '../host.mjs';
import { flag, kept, main, option, place, stop } from './cloudflare.mjs';

const rule = async () => import('data:text/javascript;base64,' + Buffer.from((await build({ entryPoints: [join(root, 'src/server/account/stripe.ts')], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' })).outputFiles[0].text).toString('base64'));
/** Just enough of a database to catch the statement the server would run, with its values written into it. */
const caught = { prepare: (sql) => ({ bind: (...v) => sql.replace(/\?(\d+)/g, (_, n) => { const x = v[n - 1]; return typeof x === 'number' && Number.isFinite(x) ? String(x) : `'${String(x).replaceAll("'", "''")}'`; }) }) };
const SHOWN = `customer_ref<>'' customer, subscription_ref, status, trial_end, period_start, period_end, cancel_at_period_end cancels, allowance_micros allowance, period_used_micros used, past_due_since`;

/** @param db { ask(sql): rows, put(sql): void } */
export async function link(db, { user, subscription, write = false, vars, key, stripe = 'https://api.stripe.com', now = Math.floor(Date.now() / 1000), log = console.log }) {
  if (!/^\d{1,15}$/.test(String(user))) stop('--user is a number, the id in the table users.'); if (!/^sub_\w+$/.test(subscription ?? '')) stop('--subscription begins with sub_.'); if (!key) stop('STRIPE_SECRET_KEY is not in the environment.');
  const get = async (path) => { const r = await fetch(`${stripe}/v1/${path}`, { headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) stop(`Stripe answered ${r.status} for ${path.split(/[/?]/)[0]}.`); return r.json(); };
  const { sync, about, ends } = await rule(), env = { DB: caught, LOCAL: '0', STRIPE_PRICE_ID: vars.STRIPE_PRICE_ID, ...(vars.ALLOWANCE_MICROS ? { ALLOWANCE_MICROS: vars.ALLOWANCE_MICROS } : {}) }, day = (t) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '-');
  const sub = await get('subscriptions/' + subscription), customer = await get('customers/' + sub.customer), others = (await get(`subscriptions?status=all&limit=100&customer=${sub.customer}`)).data.filter((s) => s.id !== sub.id);
  if (sub.livemode !== /_live_/.test(key)) stop('The key and the subscription are not from the same side of Stripe.'); if (customer.deleted) stop('Stripe has forgotten that customer.');
  if (!about(env, sub)) stop('That subscription is for another product.'); if (['canceled', 'incomplete_expired'].includes(sub.status)) stop(`That subscription is over (${sub.status}).`);
  const said = sub.metadata?.scry_user; if (said && said !== String(user)) stop('The subscription itself says it is somebody else’s.');
  const row = () => db.ask(`SELECT ${SHOWN} FROM subscriptions WHERE user_id=${user}`)[0], was = row(), owner = db.ask(`SELECT user_id id FROM subscriptions WHERE subscription_ref='${subscription}'`)[0]?.id;
  if (!was) stop('Nobody here has that number.'); if (owner !== undefined && owner !== Number(user)) stop('Somebody else here has that subscription.');
  if (was.customer && was.status !== 'ended' && was.subscription_ref !== subscription) stop('They already pay for another one.');
  const show = (r) => `${r.status}, ${r.customer ? 'with' : 'no'} customer, until ${day(r.period_end)}${r.cancels ? ', then it ends' : ''}, ${(r.used / 1e6).toFixed(2)} of ${(r.allowance / 1e6).toFixed(2)} dollars used`;
  log(`Now:    ${show(was)}`);
  // A webhook follows the same guards: they are in the statement.
  const sql = sync(env, sub, user, now); if (!sql) stop('Stripe’s answer does not say enough.');
  const item = sub.items?.data?.[0]; log(`Stripe: ${sub.status}, until ${day(sub.current_period_end ?? item?.current_period_end)}${ends(sub) ? `, then it ends${sub.cancel_at ? ` (${day(sub.cancel_at)})` : ''}` : ''}, price ${item?.price?.id === vars.STRIPE_PRICE_ID ? 'ours' : 'an older one'}`);
  if (others.length) log(`Note: this customer has ${others.length} other subscription${others.length > 1 ? 's' : ''} at Stripe, perhaps for another product. Deleting the Scry account would delete the customer and end ${others.length > 1 ? 'those' : 'that'} too.`);
  if (!write) { log('Nothing was written. Add --write to do it.'); return { was, sql }; }
  db.put(sql); const is = row(); log(`After:  ${show(is)}`); if (is.subscription_ref !== subscription) stop('It did not take. Nothing has changed.'); return { was, is, sql };
}

if (import.meta.main) await main(async () => {
  const args = process.argv.slice(2), user = option(args, '--user'), subscription = option(args, '--subscription'), local = option(args, '--local'), write = flag(args, '--write'), at = place(args[0], { local });
  await link({ ask: at.ask, put(sql) { const file = kept('plan.sql'); writeFileSync(file, sql + ';\n', { mode: 0o600 }); try { at.apply(file); } finally { rmSync(file, { force: true }); } } }, { user, subscription, write, vars: at.config.vars, key: process.env.STRIPE_SECRET_KEY?.trim(), stripe: process.env.STRIPE_API });
});
