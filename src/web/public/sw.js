// Opens Scry without a network, shows the daily question, and takes an answer to it from the notification itself.
// It never keeps anything the API says, and leaves the other caches (pictures, a day of study) to those who made them.
const HOME = self.registration.scope, at = (path) => new URL(path, HOME).href;
const PAGE = 'scry-page', FILES = 'scry-files', SCENES = 'scry-scenes';
/** Pages the server makes itself. Anything else that is opened is the app. */
const SERVED = /^(api|mcp|webhooks|media|speech|billing|privacy|terms|LICENSE|healthz|assets)(\/|$)|\.\w+$/;

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(fetch(at('./?app'), { cache: 'no-cache' }).then(keep).catch(() => {})); });
self.addEventListener('activate', (e) => e.waitUntil(Promise.all([self.clients.claim(), self.registration.navigationPreload?.enable()])));

// ── Opening without a network ────────────────────────────────────────────────

/** The build files a page, script or stylesheet names. Their names change whenever they do. Letters of other scripts are kept when first used. */
const named = (text) => [...text.matchAll(/\.\/(?:assets\/)?([\w-]+-[\w-]{8}\.(\w+))/g)].filter(([, name, kind]) => kind !== 'woff' && (kind !== 'woff2' || /-latin-(?!ext)/.test(name))).map(([, name]) => name);
/** For a file that is gone the server may send the app's page instead. That is not the file. */
const isFile = (r) => r.ok && !(r.headers.get('content-type') ?? '').includes('text/html');

/** Keep a version of the app: every file first, then the page, so what is kept is always whole. The version before stays too, for a window still using it. */
async function keep(page) {
  if (!page.ok) return;
  const html = await page.clone().text(), pages = await caches.open(PAGE), old = await pages.match(at('./'));
  // Every page carries a word that is new each time. It says nothing about the version.
  const version = (page) => page.replace(/ nonce="[^"]*"/, '');
  // Signed out, the same address has the public home page, which is not the app.
  if (!html.includes('src="./assets/') || html.includes(' data-home') || (old && version(await old.text()) === version(html))) return;
  const files = await caches.open(FILES), all = new Set();
  const take = async (name) => {
    if (all.has(name)) return;
    all.add(name); const url = at('assets/' + name); let r = await files.match(url);
    if (!r) { r = await fetch(url); if (!isFile(r)) throw new Error('missing ' + name); await files.put(url, r.clone()); }
    if (/\.(js|css)$/.test(name)) await Promise.all(named(await r.text()).map(take));
  };
  await Promise.all(named(html).map(take));
  const before = await (await pages.match(at('files.json')))?.json() ?? [], both = new Set([...before, ...all].map((n) => at('assets/' + n)));
  await pages.put(at('files.json'), Response.json([...all])); await pages.put(at('./'), page);
  for (const f of await files.keys()) if (!both.has(f.url)) await files.delete(f);
}

/** The newest page if it comes within two and a half seconds, otherwise the one that is kept. */
async function open(e) {
  const fresh = Promise.resolve(e.preloadResponse).then((r) => r ?? fetch(e.request));
  e.waitUntil(fresh.then((r) => keep(r.clone())).catch(() => {}));
  const soon = await Promise.race([fresh.catch(() => null), new Promise((r) => setTimeout(r, 2500, null))]);
  if (soon && soon.status < 500) return soon;
  return (await caches.match(at('./'), { cacheName: PAGE })) ?? fresh;
}
async function file(request, cache = FILES, want = isFile) {
  const files = await caches.open(cache), kept = await files.match(request.url); if (kept) return kept;
  const r = await fetch(request); if (want(r)) await files.put(request.url, r.clone()); return r;
}
/** Someone's own engravings, a few hundred kilobytes each. The oldest go once there are many. */
const isPicture = (r) => r.status === 200 && (r.headers.get('content-type') ?? '').startsWith('image/'), MANY = 150;
async function scene(request) {
  const r = await file(request, SCENES, isPicture), files = await caches.open(SCENES), all = await files.keys(); for (const old of all.slice(0, Math.max(0, all.length - MANY))) await files.delete(old); return r;
}
self.addEventListener('fetch', (e) => {
  const { request } = e; if (!request.url.startsWith(HOME)) return;
  const path = new URL(request.url).pathname.slice(new URL(HOME).pathname.length);
  if (path === 'share' && request.method === 'POST') { e.respondWith(given(request)); return; }
  if (request.method !== 'GET') return;
  if (path.startsWith('assets/')) e.respondWith(file(request));
  else if (/^starters\/.+\.webp$/.test(path)) e.respondWith(file(request, SCENES));
  else if (/^media\/file\/f_\w+$/.test(path) && request.mode !== 'navigate' && !request.headers.get('range')) e.respondWith(scene(request));
  else if (request.mode === 'navigate' && !SERVED.test(path)) e.respondWith(open(e));
});

// ── Given by another app ─────────────────────────────────────────────────────

/** Someone chose Scry in a share sheet. What they gave is kept here for the page that opens, which puts it in the box (see `talk/given.ts`). */
async function given(request) {
  const form = await request.formData(), shelf = await caches.open('scry-given'), word = (name) => String(form.get(name) ?? '').trim(), files = form.getAll('files').filter((f) => f instanceof File && f.size);
  // Most apps put the link among the words, some beside them. A title alone is better than nothing; next to a file or a link it says nothing new.
  const text = word('text'), link = word('url'), say = [text, text.includes(link) ? '' : link].filter(Boolean).join('\n') || (files.length ? '' : word('title'));
  for (const k of await shelf.keys()) await shelf.delete(k);
  if (say) await shelf.put(at('given/words'), new Response(say));
  await Promise.all(files.map((f, i) => shelf.put(at('given/' + i), new Response(f, { headers: { 'content-type': f.type, 'x-name': encodeURIComponent(f.name) } }))));
  return Response.redirect(at('library?add'), 303);
}

// ── Notifications: the daily question, and what is ready ─────────────────────

const SAID = { right: 'Right', close: 'Close', miss: 'Not yet' };
const show = (title, more) => self.registration.showNotification(title, { tag: 'daily', icon: at('icon-192.png'), badge: at('badge-96.png'), ...more });
/** Some phones can take an answer right here, when words can answer it. The plain button is first: after a reply box, Chromium on Linux mistakes one for the other. */
const actions = (reply) => (reply && (self.Notification.maxActions ?? 0) >= 2 ? [{ action: 'pass', title: 'I don’t know' }, { action: 'answer', type: 'text', title: 'Answer', placeholder: 'Your answer' }] : []);

self.addEventListener('push', (e) => {
  const { notification: n, scry } = e.data.json();
  e.waitUntil(show(n.title, { body: n.body, lang: n.lang, actions: actions(scry.reply), data: { to: n.navigate, title: n.title, body: n.body, ...scry }, ...(scry.tag && { tag: scry.tag }) }));
});
self.addEventListener('notificationclick', (e) => {
  // Not every browser says which button a reply came from. That there is one is enough.
  const { data } = e.notification, text = e.reply?.trim();
  if (text || e.action === 'pass') { e.waitUntil(answer(data, text ? { how: 'typed', text } : { how: 'gave_up' })); return; }
  e.notification.close(); e.waitUntil(goTo(data.to));
});

/** Judged like any other answer. What came of it takes the question's place. Without a connection it is kept until there is one, where a browser can say when that is. */
const WAITING = at('reply.json');
const send = ({ q, reply }) => fetch(at('api/v2/answer'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q.question, reply, via: 'push', key: q.key }) }).catch(() => null);
const nobody = (r) => !r || r.status >= 500;
async function answer(q, reply) {
  const r = await send({ q, reply }); if (!nobody(r) || !self.registration.sync) return outcome(q, r);
  // Kept and said before the browser is asked: with a line after all, its event comes at once.
  const pages = await caches.open(PAGE); await pages.put(WAITING, Response.json({ q, reply }));
  await show(q.title, { body: `${q.body}\nYour answer goes when you are back online.`, silent: true, data: { to: at('./') } });
  await self.registration.sync.register('reply').catch(async () => { await pages.delete(WAITING); await outcome(q, r); });
}
async function outcome(q, r) {
  if (!r?.ok) return show(q.title, { body: `${q.body}\nYour answer did not go through. Tap to try again.`, silent: true, data: q });
  const { outcome, answer, parts } = await r.json(), missed = parts.filter((p) => p.got !== 'yes').map((p) => p.says);
  return show(SAID[outcome], { body: outcome === 'close' && missed.length ? `${answer}\nMissed: ${missed.join('. ')}` : answer, silent: true, data: { to: at('./') } });
}
self.addEventListener('sync', (e) => e.waitUntil((async () => {
  const pages = await caches.open(PAGE), kept = await (await pages.match(WAITING))?.json(); if (!kept) return;
  const r = await send(kept); if (nobody(r) && !e.lastChance) throw new Error('later');      // the browser tries again by itself, waiting longer each time
  // Whoever signed out meanwhile took it with them.
  if (await pages.delete(WAITING)) await outcome(kept.q, r);
})()));
/** Use the window that is open. It turns to the question itself, so nothing half typed is lost to a reload. */
async function goTo(url) {
  const [open] = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => c.url.startsWith(HOME));
  if (!open) return self.clients.openWindow(url);
  await open.focus().catch(() => {});
  const heard = await new Promise((done) => { const line = new MessageChannel(); line.port1.onmessage = () => done(true); setTimeout(done, 500, false); open.postMessage({ open: url }, [line.port2]); });
  if (!heard) await open.navigate(url).catch(() => self.clients.openWindow(url));
}
/** The browser gave this device a new address. That is all that changes: someone who turned the question off meant it. */
self.addEventListener('pushsubscriptionchange', (e) => e.waitUntil((async () => {
  const s = e.newSubscription ?? (e.oldSubscription && (await self.registration.pushManager.subscribe(e.oldSubscription.options)));
  if (s) await fetch(at('api/v2/push_subscribe'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...s.toJSON(), again: true }) });
})()));
