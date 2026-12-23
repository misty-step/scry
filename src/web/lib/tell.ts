/**
 * What Scry's own server is told, and nobody else: that something broke here, and which page someone went to. Never what an error says, what is on
 * the page or whose it is. The server reduces both once more, since anybody could send it anything.
 */
import { Problem } from './api';
import { at, mount } from './mount';

/** The page without its IDs. */
const page = () => '/' + location.pathname.slice(mount.length).replace(/\b[a-z]_[0-9a-z]+/g, ':id');
const send = (path: string, body: string, type: string) => void fetch(at(path), { method: 'POST', keepalive: true, headers: { 'content-type': type }, body }).catch(() => {});

// ── Something broke ──────────────────────────────────────────────────────────

/** Only where in our own files it happened. */
function trace(e: Error): string {
  const whole = String(e.stack ?? ''), from = e.message ? whole.indexOf(e.message) : -1, out: string[] = [];
  for (const line of (from < 0 ? whole : whole.slice(from + e.message.length)).split('\n')) {
    const m = /(https?:\/\/[^\s()@]+):(\d+):(\d+)\)?\s*$/.exec(line), url = m && URL.canParse(m[1]!) ? new URL(m[1]!) : null;
    if (url) out.push(`at ${url.origin === location.origin ? url.pathname.slice(mount.length - 1) : '/other'}:${m![2]}:${m![3]}`);
  }
  return out.slice(0, 30).join('\n');
}
let told = 0; const before = new WeakSet<Error>();
/** Three a page at most: after the first the rest are mostly its echo. A `Problem` was said to the person in words, and the server knows of it. */
export function broke(e: unknown, type = 'Error'): void {
  if (!(e instanceof Error) || e instanceof Problem || e.name === 'AbortError' || before.has(e) || told >= 3) return;
  before.add(e); told++; send('api/client-error', JSON.stringify({ type: e.name === 'Error' ? type : e.name, stack: trace(e), route: page() }), 'application/json');
}
addEventListener('error', (e: ErrorEvent) => broke(e.error));
addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => broke(e.reason, 'UnhandledRejection'));

// ── A page was opened ────────────────────────────────────────────────────────

const quiet = !!(navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl || navigator.doNotTrack === '1'; let last = '';
/** `anew`: the same address, now that they are signed in, is another page. */
export const opened = (anew?: unknown) => { const now = page(); if (quiet || (now === last && anew !== true)) return; last = now; send('api/opened', now, 'text/plain'); };
// The router says so itself whenever it changes the address.
for (const moved of ['pushState', 'replaceState', 'popstate']) addEventListener(moved, opened);
opened();
