/** The installed app: what Settings says, and the service worker, in a browser made of a few lines. */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { clientName, type MyMe } from '../src/shared/account.ts';
import { agentWords, cityOf, clock, dayOf, honest, notSent, partOf, planWords, since } from '../src/web/account/words.ts';

// ── The service worker ───────────────────────────────────────────────────────

const HOME = 'https://scry.example.test/app/', SOURCE = readFileSync(new URL('../src/web/public/sw.js', import.meta.url), 'utf8');
type Line = 'up' | 'down' | 'slow';
/** A version of the app as the build makes it: a page that names a script, which names a part that is only fetched when it is opened. */
const build = (v: string): Record<string, string> => ({
  '': `<html><head><base href="/app/"></head><script type="module" src="./assets/index-${v}AAAAAAA.js"></script><link rel="stylesheet" href="./assets/index-${v}BBBBBBB.css"></html>`,
  [`assets/index-${v}AAAAAAA.js`]: `import("./MapPage-${v}CCCCCCC.js"),["./MapPage-${v}CCCCCCC.js","./index-${v}BBBBBBB.css"]`, [`assets/index-${v}BBBBBBB.css`]: 'src:url(./geist-latin-wght-normal-DDDDDDDD.woff2),url(./geist-cyrillic-wght-normal-EEEEEEEE.woff2)',
  [`assets/MapPage-${v}CCCCCCC.js`]: `import"./index-${v}AAAAAAA.js"`, 'assets/geist-latin-wght-normal-DDDDDDDD.woff2': 'letters', 'assets/geist-cyrillic-wght-normal-EEEEEEEE.woff2': 'other letters',
});
function browser() {
  let site = build('1'), line: Line = 'up'; const shelves = new Map<string, Map<string, Response>>(), heard: Record<string, (e: object) => void> = {}, shown: { title: string; body: string; actions?: { action: string }[]; data: Record<string, unknown> }[] = [], sent: unknown[] = [], synced: string[] = [], opened: string[] = [];
  let answer: () => Response = () => Response.json({ outcome: 'right', answer: 'Bogotá', parts: [] }); const windows: { url: string; focus(): Promise<void>; postMessage(m: { open: string }, ports: MessagePort[]): void; navigate(u: string): Promise<void> }[] = [];
  const url = (r: string | { url: string }) => (typeof r === 'string' ? r : r.url), kindOf = (p: string) => (p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.woff2') ? 'font/woff2' : 'text/html');
  const fetch = async (r: string | { url: string }, init?: { body?: string }): Promise<Response> => {
    if (line === 'down') throw new TypeError('Failed to fetch'); if (line === 'slow') await new Promise((f) => setTimeout(f, 90));
    const path = url(r).slice(HOME.length); if (init?.body) { sent.push([path, JSON.parse(init.body)]); return answer(); }
    // The server sends the app's page for anything it does not know, also for a file that is gone.
    const body = site[path] ?? site['']!; return new Response(body, { headers: { 'content-type': site[path] === undefined ? 'text/html' : kindOf(path || '.html') } });
  };
  const shelf = (name: string) => { const all = shelves.get(name) ?? new Map<string, Response>(); shelves.set(name, all); return { match: async (r: string) => all.get(url(r))?.clone(), put: async (r: string, x: Response) => { all.set(url(r), x); }, delete: async (r: string) => all.delete(url(r)), keys: async () => [...all.keys()].map((u) => ({ url: u })) }; };
  const self = {
    addEventListener: (t: string, f: (e: object) => void) => { heard[t] = f; }, skipWaiting() {}, Notification: { maxActions: 2 },
    registration: { scope: HOME, navigationPreload: { enable: async () => {} }, showNotification: async (title: string, o: object) => { shown.push({ title, ...o } as (typeof shown)[number]); }, sync: { register: async (tag: string) => { synced.push(tag); } } },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (u: string) => { opened.push(u); } },
  };
  // A second there is a hundredth of one here.
  vm.runInNewContext(SOURCE, { self, fetch, URL, Response, MessageChannel, console, caches: { open: async (n: string) => shelf(n), match: async (r: string, o: { cacheName: string }) => shelf(o.cacheName).match(r) }, setTimeout: (f: (x: unknown) => void, ms: number, x: unknown) => setTimeout(f, ms / 100, x) });
  const fire = async (type: string, more: object = {}) => { const waits: Promise<unknown>[] = []; let reply: Promise<Response> | undefined; heard[type]!({ ...more, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => { reply = p; } }); const r = await reply; await Promise.all(waits); return r; };
  const go = (path: string, mode = 'navigate') => fire('fetch', { request: { url: HOME + path, method: 'GET', mode }, preloadResponse: Promise.resolve(undefined) });
  return { go, fire, shown, sent, synced, opened, windows, line: (l: Line) => { line = l; }, release: (s: Record<string, string>) => { site = s; }, says: (f: () => Response) => { answer = f; }, files: () => [...(shelves.get('scry-files')?.keys() ?? [])].map((u) => u.split('/').pop()!).sort(), kept: () => [...shelves].flatMap(([, all]) => [...all.keys()]) };
}
const version = async (r?: Response) => /index-(\d)A/.exec((await r?.text()) ?? '')?.[1];

describe('the service worker', () => {
  test('opens the app at any address without a network, with every part of it', async () => {
    const b = browser(); await b.fire('install'); b.line('down');
    for (const path of ['', 'library', 'settings/plan', '?q=q_1']) expect(await version(await b.go(path)), path).toBe('1');
    expect(await (await b.go('assets/MapPage-1CCCCCCC.js', 'cors'))!.text()).toContain('index-1AAAAAAA');
    expect(b.files()).toEqual(['MapPage-1CCCCCCC.js', 'geist-latin-wght-normal-DDDDDDDD.woff2', 'index-1AAAAAAA.js', 'index-1BBBBBBB.css']);   // letters of other scripts only once they are needed
  });
  test('shows the newest version at once, and never waits long for it', async () => {
    const b = browser(); await b.fire('install'); b.release(build('2')); expect(await version(await b.go(''))).toBe('2'); b.line('down'); expect(await version(await b.go('library'))).toBe('2');
    b.line('slow'); b.release(build('3')); expect(await version(await b.go(''))).toBe('2'); b.line('down'); expect(await version(await b.go(''))).toBe('3');   // it had arrived after all
    // A window may still be using the version before. The one before that goes.
    expect(b.files().filter((f) => f.endsWith('.js'))).toEqual(['MapPage-2CCCCCCC.js', 'MapPage-3CCCCCCC.js', 'index-2AAAAAAA.js', 'index-3AAAAAAA.js']);
  });
  test('keeps a version whole or not at all', async () => {
    const b = browser(), { 'assets/MapPage-2CCCCCCC.js': _, ...torn } = build('2'); await b.fire('install'); b.release(torn); expect(await version(await b.go(''))).toBe('2'); b.line('down'); expect(await version(await b.go(''))).toBe('1');
  });
  test('stays out of the way of everything the server says itself', async () => {
    const b = browser(); await b.fire('install');
    for (const path of ['api/auth/magic-link/verify?token=x', 'api/v2/export.zip', 'api/oauth/authorize?x', 'billing?done', 'privacy', 'terms', 'media/feedback/1', 'webhooks/stripe', 'manifest.webmanifest']) expect(await b.go(path), path).toBeUndefined();
    expect(await b.go('api/v2/me', 'cors')).toBeUndefined(); expect(b.kept().filter((u) => /\/(api|media|speech)\//.test(u))).toEqual([]);
  });

  const push = (reply = true) => ({ data: { json: () => ({ web_push: 8030, notification: { title: 'Capitals', body: 'What is the capital of Colombia?', navigate: HOME + '?q=q_1', lang: 'en' }, scry: { question: 'q_1', key: 'push-1', reply } }) } });
  const tap = (b: ReturnType<typeof browser>, more: object = {}) => b.fire('notificationclick', { action: '', notification: { data: b.shown.at(-1)!.data, close() {} }, ...more });
  test('asks the question, and takes an answer where words are enough', async () => {
    const b = browser(); await b.fire('push', push()); expect(b.shown[0]).toMatchObject({ title: 'Capitals', body: 'What is the capital of Colombia?', tag: 'daily', actions: [{ action: 'pass' }, { action: 'answer', type: 'text' }] });
    await tap(b, { reply: ' Bogota ' }); expect(b.sent).toEqual([['api/v2/answer', { question: 'q_1', reply: { how: 'typed', text: 'Bogota' }, via: 'push', key: 'push-1' }]]); expect(b.shown[1]).toMatchObject({ title: 'Right', body: 'Bogotá', tag: 'daily', silent: true });
    await b.fire('push', push()); b.says(() => Response.json({ outcome: 'close', answer: 'Hot air bursting outward', parts: [{ says: 'the air is hot', got: 'yes' }, { says: 'it moves outward', got: 'no' }] })); await tap(b, { action: 'pass' }); expect(b.sent.at(-1)).toMatchObject(['api/v2/answer', { reply: { how: 'gave_up' } }]); expect(b.shown.at(-1)).toMatchObject({ title: 'Close', body: 'Hot air bursting outward\nMissed: it moves outward' });
    await b.fire('push', push(false)); expect(b.shown.at(-1)!.actions).toEqual([]);
  });
  test('an answer given without a connection goes when there is one', async () => {
    const b = browser(); await b.fire('push', push()); b.line('down'); await tap(b, { reply: 'Bogotá' }); expect(b.shown.at(-1)!.body).toContain('Your answer goes when you are back online.'); expect(b.synced).toEqual(['reply']);
    await expect(b.fire('sync')).rejects.toThrow('later'); expect(b.synced).toHaveLength(1); expect(b.shown).toHaveLength(2);                 // so the browser waits a little longer each time, and nothing goes round in circles
    b.line('up'); await b.fire('sync'); expect(b.sent).toHaveLength(1); expect(b.shown.at(-1)).toMatchObject({ title: 'Right' }); await b.fire('sync'); expect(b.sent).toHaveLength(1);
    await b.fire('push', push()); b.line('down'); await tap(b, { reply: 'Bogotá' }); await b.fire('sync', { lastChance: true }); expect(b.shown.at(-1)!.body).toContain('did not go through'); b.line('up'); await b.fire('sync'); expect(b.sent).toHaveLength(1);
    b.says(() => Response.json({}, { status: 401 })); await b.fire('push', push()); await tap(b, { reply: 'Bogotá' }); expect(b.shown.at(-1)).toMatchObject({ body: expect.stringContaining('did not go through'), data: { to: HOME + '?q=q_1' } });
  });
  test('a new address for this device is passed on, and turns nothing on', async () => {
    const b = browser(); await b.fire('pushsubscriptionchange', { newSubscription: { toJSON: () => ({ endpoint: 'https://push.example.test/2', keys: {} }) } }); expect(b.sent).toEqual([['api/v2/push_subscribe', { endpoint: 'https://push.example.test/2', keys: {}, again: true }]]);
  });
  test('a tap turns the open window to the question, and opens one if there is none', async () => {
    const b = browser(); await b.fire('push', push()); await tap(b); expect(b.opened).toEqual([HOME + '?q=q_1']);
    const said: string[] = [], gone: string[] = [], deaf = { url: HOME + 'library', focus: async () => {}, navigate: async (u: string) => { gone.push(u); }, postMessage: () => {} };
    b.windows.push({ ...deaf, postMessage: (m, [port]) => { said.push(m.open); port!.postMessage(true); port!.close(); } }); await tap(b); expect([said, gone]).toEqual([[HOME + '?q=q_1'], []]);
    b.windows[0] = deaf; await tap(b); expect(gone).toEqual([HOME + '?q=q_1']); expect(b.opened).toHaveLength(1);
  });
});

// ── What Settings says ───────────────────────────────────────────────────────

const TZ = 'America/Chicago', NOW = Date.parse('2026-12-22T20:00:00-06:00'), DAY = 86_400_000;
describe('days and hours', () => {
  test('are said the way people say them, by the calendar and not by the clock', () => {
    expect([0, 3, 5, 24, 5 * 24, 40 * 24, -21].map((h) => dayOf(NOW + h * 3_600_000, NOW, TZ))).toEqual(['today', 'today', 'tomorrow', 'tomorrow', 'Sunday', 'January 31', 'yesterday']);
    expect([0, 5, 60, 190, 60 * 21, 60 * 24 * 30].map((m) => since(NOW - m * 60_000, NOW, TZ))).toEqual(['just now', '5 minutes ago', 'an hour ago', '3 hours ago', 'yesterday', 'on November 22']);
    expect([clock(0), clock(8 * 60), clock(19 * 60 + 5), cityOf('America/Argentina/Buenos_Aires'), cityOf('Etc/UTC')]).toEqual(['12:00 AM', '8:00 AM', '7:05 PM', 'Buenos Aires', 'UTC']);
  });
});
describe('the plan', () => {
  const p = (more: Partial<MyMe['plan']>): MyMe['plan'] => ({ state: 'active', until: NOW + 20 * DAY, cancels: false, open: true, allowance: 1_000_000, used: 240_000, pays: true, ...more }), says = (more: Partial<MyMe['plan']>) => { const w = planWords(p(more), NOW, TZ); return [w.is, w.note, w.act.say, w.used?.is ?? '']; };
  test('says what they have, until when, and the one thing to do', () => {
    expect([
      says({ state: 'trial', pays: false, until: NOW + 6 * DAY }), says({ state: 'trial', pays: false, until: NOW + DAY }), says({ state: 'trial', until: NOW + 3 * DAY }), says({}), says({ cancels: true }),
      says({ state: 'past_due', until: NOW + 4 * DAY }), says({ state: 'past_due', open: false, until: NOW - DAY }), says({ state: 'ended', open: false, until: NOW - DAY }), says({ state: 'ended', open: false, pays: false, until: NOW - DAY }),
    ]).toMatchInlineSnapshot(`
      [
        [
          "Free until Monday",
          "If you subscribe now, billing starts today at $5 a month. Cancel any time.",
          "Subscribe",
          "about a quarter",
        ],
        [
          "Free until tomorrow",
          "If you subscribe now, billing starts today at $5 a month. Cancel any time.",
          "Subscribe",
          "about a quarter",
        ],
        [
          "Free until Friday",
          "Then $5 a month.",
          "Manage",
          "about a quarter",
        ],
        [
          "$5 a month",
          "Renews on January 11.",
          "Manage",
          "about a quarter",
        ],
        [
          "Ends on January 11",
          "You will not be charged again.",
          "Manage",
          "about a quarter",
        ],
        [
          "Your card was declined",
          "Nothing stops until Saturday. A working card settles it.",
          "Update card",
          "about a quarter",
        ],
        [
          "Your card was declined",
          "Everything you have is still here. A working card starts it again.",
          "Update card",
          "",
        ],
        [
          "Your plan has ended",
          "Everything you have is still here, and can be exported. $5 a month to go on studying.",
          "Subscribe",
          "",
        ],
        [
          "Your free week has ended",
          "Everything you have is still here, and can be exported. $5 a month to go on studying.",
          "Subscribe",
          "",
        ],
      ]
    `);
  });
  test('says how much of the month is used as a part, never as money', () => expect([0, 0.1, 0.25, 0.5, 0.8, 0.95, 1.2].map((x) => partOf(x * 1e6, 1e6))).toEqual(['almost nothing', 'about a tenth', 'about a quarter', 'about half', 'about three quarters', 'nearly all', 'all of it']));
});
test('an agent is said to be what it is, and two of one name are told apart by the day they came', () => {
  expect(['scry', 'scry-cli', 'scry-cli@studio.local', 'SCRY-CLI@<b>attic', 'scry-cli@', 'Claude Code', '  ', 'scryer'].map(clientName)).toEqual(['Terminal', 'Terminal', 'Terminal on studio', 'Terminal on b attic', 'Terminal', 'Claude Code', 'An agent', 'scryer']); expect(clientName('scry-cli@' + 'x'.repeat(200))).toHaveLength(60);
  const at = Date.UTC(2026, 11, 22, 18), a = { id: 1, name: 'Terminal', writes: true, added: at - 3 * 86_400_000, lastUsed: at - 300_000 }, say = (more: object, twin = false) => agentWords({ ...a, ...more }, twin, at, 'America/Chicago');
  expect([say({}), say({ writes: false }), say({ lastUsed: 0 }), say({}, true), say({ lastUsed: a.added + 1000 }, true), say({ lastUsed: 0, writes: false }, true), say({ added: at - 300_000 }, true)])
    .toEqual(['Used 5 minutes ago', 'Reads only · used 5 minutes ago', 'Not used yet', 'Added on December 19 · used 5 minutes ago', 'Added on December 19, not used since', 'Reads only · added on December 19, not used since', 'Added 5 minutes ago']);
});
test('signing out says what only this device has', () => {
  expect(notSent(0, 0, 1)).toContain('Signing out now loses it.');
  expect(notSent(1, 0)).toBe('This device still has an answer from when you were offline. Open your library online and it goes. Signing out now loses it.');
  expect(notSent(0, 1)).toContain('still has a message from'); expect(notSent(3, 2)).toBe('This device still has 3 answers and 2 messages from when you were offline. Open your library online and they go. Signing out now loses them.');
});
test('how good the predictions were is said in one sentence, once there are enough answers to mean something', () => {
  const c = (bins: { expected: number; actual: number; n: number }[]) => honest({ bins } as Parameters<typeof honest>[0]);
  expect(c([{ expected: 0.62, actual: 0.6, n: 60 }, { expected: 0.9, actual: 0.8915, n: 212 }])).toBe('Of the 212 answers Scry gave you a 90% chance of, you got 189.'); expect(c([{ expected: 0.9, actual: 1, n: 12 }])).toBe(''); expect(c([])).toBe('');
});
