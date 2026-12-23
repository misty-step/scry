/** The daily question on this device: whether it can come here, and letting it. */
import { useCallback, useEffect, useState } from 'react';
import type { MyMe } from '../../shared/account';
import { call, Problem } from '../lib/api';
import { client } from '../lib/data';
import { at } from '../lib/mount';
import { installed, isApple, safari } from './device';
import { worker } from './start';

/** on: it comes here · ask: one tap away · blocked: refused in the browser · install: an iPhone wants the app on its Home Screen first · none: this browser cannot */
export type Reach = 'on' | 'ask' | 'blocked' | 'install' | 'none';
export async function reach(): Promise<Reach> {
  if (isApple && !installed()) return !safari || safari >= 16.4 ? 'install' : 'none';
  if (!('PushManager' in window) || !('Notification' in window) || !(await worker)) return 'none';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && (await (await worker)!.pushManager.getSubscription()) ? 'on' : 'ask';
}
/** Asked again whenever someone comes back, since it may have changed in the phone's own settings. */
export function useReach(): [Reach | null, () => void] {
  const [now, set] = useState<Reach | null>(null), look = useCallback(() => { void reach().then(set); }, []);
  useEffect(() => { look(); const back = () => { if (!document.hidden) look(); }; document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back); }, [look]);
  return [now, look];
}

const bytes = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
/** Turn it on here. Must come straight from a tap: the browser asks its own question. */
export async function listenHere(key: string): Promise<MyMe['reminder']> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Problem('blocked', 'Notifications are off for Scry here.', 'Allow them in your browser’s settings, then try again.');
  return subscribe(key);
}
/** `again`: it was allowed here before, so only the address is new. */
async function subscribe(key: string, again = false): Promise<MyMe['reminder']> {
  const { pushManager } = await navigator.serviceWorker.ready, options = { userVisibleOnly: true, applicationServerKey: bytes(key) };
  const fresh = async () => { await (await pushManager.getSubscription())?.unsubscribe(); return pushManager.subscribe(options); };
  // One made with another key, or by someone else who used this browser, is thrown away and made again.
  let s: PushSubscription; try { s = (await pushManager.getSubscription()) ?? (await pushManager.subscribe(options)); } catch (e) { if (!(e instanceof DOMException && e.name === 'InvalidStateError')) throw new Problem('broken', 'This browser would not allow notifications.', 'Try another browser, or your phone.'); s = await fresh(); }
  const tell = (x: PushSubscription) => call('push_subscribe', { ...(x.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }), again });
  const out = await tell(s).catch(async (e) => { if (!(e instanceof Problem && e.code === 'clash')) throw e; s = await fresh(); return tell(s); });
  localStorage.setItem('scry.push', s.endpoint); void client.invalidateQueries({ queryKey: ['me'] }); return out;
}
/** Browsers change a device's address now and then, and signing out everywhere forgets every device. Where it was allowed before, put it right without a word. */
export async function keepListening(r: MyMe['reminder']): Promise<void> {
  const was = localStorage.getItem('scry.push'); if (!was || !r.on || !r.key || !('Notification' in window) || Notification.permission !== 'granted') return;
  const s = await (await worker)?.pushManager.getSubscription(); if (!s || s.endpoint !== was || !r.devices) await subscribe(r.key, true).catch(() => {});
}
/** Someone signed in here again. The server may have been told to forget this device, so it is told once more. */
export const tellAgain = () => { if (localStorage.getItem('scry.push')) localStorage.setItem('scry.push', 'again'); };
/** The server first: without a connection nothing changes, here or there. */
export async function stopHere(everywhere = false): Promise<void> {
  const s = await (await worker)?.pushManager?.getSubscription();
  if (everywhere) await call('push_unsubscribe', {}); else if (s) await call('push_unsubscribe', { endpoint: s.endpoint });
  await s?.unsubscribe(); localStorage.removeItem('scry.push');
}
/** Whatever the server says, nothing more comes to this device, and nothing it showed or was about to send stays. */
export async function silence(): Promise<void> {
  const w = await worker; if (!w) return;
  await (await caches.open('scry-page')).delete(at('reply.json')); for (const n of (await w.getNotifications?.()) ?? []) n.close();
  await (await w.pushManager?.getSubscription())?.unsubscribe();
}
