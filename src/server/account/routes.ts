import type { Hono } from 'hono';
import { who, type App, type Web } from '../app.ts';
import { Fault } from '../env.ts';
import { mountOf } from './auth.ts';
import { notePicture, runsIt } from './feedback.ts';
import { cameBefore, front, license, robots, sitemap } from './front.ts';
import { privacy, terms } from './legal.ts';
import { esc, page } from './pages.ts';
import { sample } from './sample.ts';
import { localSecret, sign } from './signature.ts';
import { choose, desk, type Desk } from './simulator.ts';
import { receive, type StripeEvent } from './stripe.ts';

export function routes(app: Hono<App>) {
  /** Where Stripe tells us what happened to a plan. This address must never move. */
  app.post('/webhooks/stripe', async (c) => { const { status, receipt } = await receive(c.env, await c.req.text(), c.req.header('stripe-signature') ?? ''); return c.json({ received: status === 200, ...receipt }, status); });
  /** Older links and emails point here. */
  app.get('/billing', (c) => c.redirect(mountOf(c.env, c.req.raw).pathname + 'settings/plan' + new URL(c.req.url).search));

  /** The home page, for whoever is not signed in. `?app` is how the app itself opens: from a Home Screen, or when it is kept for later. */
  app.get('/', async (c, next) => (cameBefore(c) || c.req.query('app') !== undefined ? null : await front(c, mountOf(c.env, c.req.raw))) ?? next());
  app.get('/home', (c) => c.redirect(mountOf(c.env, c.req.raw).pathname, 301));
  /** Signed in already: go on to where these lead. A link that failed says so first. */
  for (const path of ['/signin', '/signup']) app.get(path, (c, next) => { const wish = c.req.query('learn')?.trim(); return cameBefore(c) && c.req.query('error') === undefined ? c.redirect(mountOf(c.env, c.req.raw).pathname + (wish ? 'library?add=' + encodeURIComponent(wish.slice(0, 2000)) : ''), 302) : next(); });
  app.post('/api/sample', sample);

  app.get('/privacy', (c) => page(c, 'Privacy', privacy, 200, '', 'What Scry keeps, who else sees it, and how to have it deleted.'));
  app.get('/terms', (c) => page(c, 'Terms', terms, 200, '', 'The agreement between you and Misty Step, which makes Scry.'));
  app.get('/LICENSE', license);
  app.get('/robots.txt', robots);
  app.get('/sitemap.xml', sitemap);

  app.get('/media/feedback/:id', async (c) => {
    const ctx = await who(c), png = (await runsIt(ctx)) ? await notePicture(ctx.db, Number(c.req.param('id'))) : null;
    if (!png) throw new Fault('not_found', 'There is no such picture.');
    return new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' } });
  });

  // ── The payment stand-in, on someone's own machine only ──
  const here = (c: Web) => { if (c.env.LOCAL !== '1') throw new Fault('not_found', 'There is nothing here.', 'GET /api/v2 lists what there is.'); };
  app.get('/api/local/stripe/:id', async (c) => {
    here(c); const d = await desk(c.env, (await who(c)).owner, c.req.param('id'));
    if (!d) throw new Fault('not_found', 'That payment page is gone.', 'Open Settings, then Plan.');
    return page(c, 'Payment stand-in', deskHtml(d, c.req.query('declined') !== undefined), 200, d.back);
  });
  app.post('/api/local/stripe/:id', async (c) => {
    here(c); const { owner } = await who(c), { events, to } = await choose(c.env, owner, c.req.param('id'), String((await c.req.formData()).get('do') ?? ''));
    for (const e of events) await deliver(app, c, e);
    return c.redirect(/^https?:/.test(to) ? to : new URL(to, mountOf(c.env, c.req.raw)).href, 303);
  });
}

/** Sent twice, as Stripe does when a reply gets lost. The second must change nothing. */
async function deliver(app: Hono<App>, c: Web, event: StripeEvent) {
  const payload = JSON.stringify(event), headers = { 'stripe-signature': await sign(await localSecret(c.env), payload, Math.floor(Date.now() / 1000)) };
  for (let n = 0; n < 2; n++) await app.request('/webhooks/stripe', { method: 'POST', headers, body: payload }, c.env);
}

const buttons = (list: { do: string; say: string; main?: boolean }[]) => list.length ? `<form method="post">${list.map((b) => `<button name="do" value="${b.do}"${b.main ? ' class="main"' : ''}>${esc(b.say)}</button>`).join('')}</form>` : '';
const deskHtml = (d: Desk, declined: boolean) => `<h1>${esc(d.title)}</h1><p class="quiet">This stands in for the payment page while Scry runs on your own machine. No money moves.</p><p>${esc(declined ? 'The card was declined. Nothing has changed.' : d.says)}</p>${buttons(d.choices)}${d.later ? `<h2>When the month is over</h2>${buttons(d.later)}` : ''}`;
