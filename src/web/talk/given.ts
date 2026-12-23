/**
 * What another app gave to Scry. The share sheet of a phone hands it to the service worker, which keeps it on this shelf and opens `./library?add`;
 * anything that can open an address may put words in it itself: `./library?add=tides`. It waits in the box to be sent, and is taken only once.
 */
const SHELF = 'scry-given';

/** The words in the address. They are taken out of it, so that loading the page again does not say them twice. */
function inAddress(): string {
  const url = new URL(location.href), say = url.searchParams.get('add') ?? ''; if (!say) return '';
  url.searchParams.set('add', ''); history.replaceState(history.state, '', url); return say.trim();
}
/** Several windows, or one that starts twice, may look at the same moment. Only the one that clears a thing away has it. */
export interface Given { say: string; files: File[] }
async function onShelf(): Promise<Given> {
  const got = { say: '', files: [] as File[] }; if (!('caches' in window) || !(await caches.has(SHELF))) return got;
  const shelf = await caches.open(SHELF);
  for (const k of await shelf.keys()) {
    const r = await shelf.match(k); if (!r || !(await shelf.delete(k))) continue;
    if (k.url.endsWith('/words')) got.say = (await r.text()).trim(); else got.files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') ?? 'file'), { type: r.headers.get('content-type') ?? '' }));
  }
  return got;
}

let back: Given | null = null, before: Promise<unknown> = Promise.resolve();
/** The box that had it is gone before it was sent. The next one here has it. */
export const giveBack = (it: Given) => { back = it; };
export function given(): Promise<Given | null> {
  if (!new URLSearchParams(location.search).has('add')) return Promise.resolve(null);
  const last = before, now = (async () => {
    const say = inAddress(), kept = await onShelf().catch((): Given => ({ say: '', files: [] })); await last;
    const all = { say: [back?.say, say, kept.say].filter(Boolean).join('\n'), files: [...(back?.files ?? []), ...kept.files] }; back = null;
    return all.say || all.files.length ? all : null;
  })();
  before = now; return now;
}
