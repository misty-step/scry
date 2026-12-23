/** What has to happen before the app draws: opening without a network, noticing a newer version, and being ready to be installed. */
import { useSyncExternalStore } from 'react';
import { giveBack } from '../talk/given';
import { who } from '../lib/api';
import { at } from '../lib/mount';
import { installed, isApple } from './device';

/** The service worker, once it is there. Nothing where a browser has none, or while developing. */
export const worker: Promise<ServiceWorkerRegistration | undefined> = new Promise((done) => {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return done(undefined);
  const go = () => void navigator.serviceWorker.register(at('sw.js'), { scope: at(''), updateViaCache: 'none' }).then(done, () => done(undefined));
  if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
});

/** A part of this version is gone from the server, so a newer one is out. Once a minute at most: a real fault must not go round in circles. */
addEventListener('vite:preloadError', (e) => {
  if (Date.now() - Number(sessionStorage.getItem('scry.again')) < 60_000) return;
  e.preventDefault(); sessionStorage.setItem('scry.again', String(Date.now())); location.reload();
});

/** A sign-in link from an old email comes back here when it no longer works. */
export const linkFailed = location.pathname === at('signin') && new URLSearchParams(location.search).has('error');
/** Someone who came to start, rather than to come back. */
export const starting = location.pathname === at('signup');
/** What they said on the home page they want to know. Kept while they fetch their code, and put into the box once they are in. */
const WISH = 'scry.wish';
{
  const here = new URL(location.href), learn = here.searchParams.get('learn')?.trim(); if (starting && learn) localStorage.setItem(WISH, JSON.stringify({ say: learn.slice(0, 2000), at: Date.now() }));
  // The address of these pages stays while someone signs in, so that loading them again does not lead back to the home page. `?app` only told the server which page was meant.
  if (starting || location.pathname === at('signin')) history.replaceState(null, '', who() ? at('') : here.pathname); else if (here.searchParams.has('app')) history.replaceState(null, '', at(''));
}
/** Where to go once someone is in. A wish from yesterday was somebody else's, or is forgotten. */
export function firstPlace(): string {
  let wish = ''; try { const w = JSON.parse(localStorage.getItem(WISH) ?? 'null') as { say: string; at: number } | null; if (w && Date.now() - w.at < 3_600_000) wish = w.say; } catch { /* not ours */ }
  localStorage.removeItem(WISH);
  if (!wish) return at('');
  giveBack({ say: wish, files: [] });
  return at('library?add');
}

// ── Being installed ──────────────────────────────────────────────────────────

interface InstallPrompt extends Event { prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }> }
let asked: InstallPrompt | null = null; const watchers = new Set<() => void>(), tell = () => { for (const f of watchers) f(); };
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); asked = e as InstallPrompt; tell(); });
addEventListener('appinstalled', () => { asked = null; tell(); });
/** Opens the browser's own question, where it has one. */
export const useInstall = (): (() => Promise<boolean>) | null => {
  const prompt = useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, () => asked);
  return prompt && (async () => { const { outcome } = await prompt.prompt(); asked = null; tell(); return outcome === 'accepted'; });
};

/** An iPhone shows a picture of exactly its own size while an app opens, and a white screen without one. Safari reads it when the app is put on the Home Screen. */
async function splash() {
  const mark = await (await fetch(at('favicon.svg'))).text(), w = Math.min(screen.width, screen.height) * devicePixelRatio, h = Math.max(screen.width, screen.height) * devicePixelRatio;
  for (const [scheme, paper, swap] of [['light', '#ffffff', {}], ['dark', '#0b0b0d', { '#1e293b': '#64748b' }]] as const) {
    const image = new Image(), side = w * 0.3, colours = Object.entries(swap).reduce((svg, [from, to]) => svg.replaceAll(from, to), mark.replace(/<style>.*?<\/style>/s, '').replace('<svg ', `<svg width="${side}" height="${side}" `));
    image.src = 'data:image/svg+xml,' + encodeURIComponent(colours); await image.decode();
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), pen = c.getContext('2d')!; pen.fillStyle = paper; pen.fillRect(0, 0, w, h); pen.drawImage(image, (w - side) / 2, (h - side) / 2, side, side);
    document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'apple-touch-startup-image', media: `(prefers-color-scheme: ${scheme}) and (orientation: portrait)`, href: c.toDataURL('image/png') }));
  }
}
if (isApple && !installed()) addEventListener('load', () => setTimeout(() => void splash().catch(() => {}), 1500));
