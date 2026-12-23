/** What goes on quietly for as long as someone is signed in. */
import type { MyMe } from '../../shared/account';
import { call, tz } from '../lib/api';
import { client } from '../lib/data';
import { at, mount } from '../lib/mount';
import { auth } from './auth';
import { keepListening } from './push';

const DAY = 86_400_000, HOUR = 3_600_000;
/** A sign-in lasts ninety days from the last time it was renewed. The server only does that when asked, so once a day the app asks. */
async function staySignedIn() {
  if (Date.now() - Number(localStorage.getItem('scry.renewed')) < DAY) return;
  await auth('get-session'); localStorage.setItem('scry.renewed', String(Date.now()));
}
/** Their days start where they are, unless they chose a zone themselves. */
async function followZone({ zone }: MyMe) { if (!zone.chosen && zone.kept !== tz) { await call('set_prefs', { tz, follow: true }); void client.invalidateQueries({ queryKey: ['me'] }); } }

/** Every version has its own files, so the page names the version. */
const version = (page: Document) => page.querySelector('script[src*="assets/"]')?.getAttribute('src') ?? '';
/** Something half written, a sheet that is open, or a walk or an import that goes on while the phone is in a pocket. */
const busy = () => /^(hands-free|bring)\b/.test(location.pathname.slice(mount.length)) || !!document.querySelector('[role="dialog"]') || [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input')].some((f) => f.value && /^(textarea|text|search|email|url|tel|number|password)$/.test(f.type));
/** An app on a Home Screen is not closed for weeks. When someone returns to it after an hour and there is a newer one, it starts again as that. */
async function stayNew() {
  const old = version(document); if (!old || busy()) return;
  const page = new DOMParser().parseFromString(await (await fetch(at('./'), { cache: 'no-cache' })).text(), 'text/html'), next = version(page);
  if (next && next !== old && !busy() && !document.hidden) location.reload();
}

/** Runs now, and again each time they come back. */
export function keepUp(me: () => MyMe | undefined): () => void {
  let left = 0;
  const now = () => { const m = me(); void staySignedIn().catch(() => {}); if (m) { void followZone(m).catch(() => {}); void keepListening(m.reminder).catch(() => {}); } };
  const seen = () => { if (document.hidden) { left ||= Date.now(); return; } if (!left) return; const away = Date.now() - left; left = 0; now(); if (away > HOUR) void stayNew().catch(() => {}); };
  now(); document.addEventListener('visibilitychange', seen); return () => document.removeEventListener('visibilitychange', seen);
}

/** A notification was tapped while the app is open: turn to its question here, instead of starting the app again. */
export function onOpened(go: (path: string) => void): () => void {
  const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined; if (!sw) return () => {};
  const hear = (e: MessageEvent) => { const to = (e.data as { open?: string } | null)?.open; if (!to) return; const url = new URL(to); if (url.origin !== location.origin || !url.pathname.startsWith(mount)) return; e.ports[0]?.postMessage(true); go('/' + url.pathname.slice(mount.length) + url.search); };
  sw.addEventListener('message', hear); return () => sw.removeEventListener('message', hear);
}
