/** What was said while offline. It stays on this device, attachments too, and goes as soon as there is a connection. */
import { useSyncExternalStore } from 'react';
import type { Me } from '../../shared/types';
import { client } from '../lib/data';
import type { About } from './thread';

export interface Kept { at: number; who: string; say: string; files: { name: string; id?: string; blob: Blob }[]; about?: About }

const database = () => new Promise<IDBDatabase>((yes, no) => { const r = indexedDB.open('scry.said', 1); r.onupgradeneeded = () => { r.result.createObjectStore('kept', { keyPath: 'at' }); }; r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
async function use<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try { return await new Promise<T>((yes, no) => { const t = db.transaction('kept', mode), r = f(t.objectStore('kept')); t.oncomplete = () => yes(r.result); t.onerror = t.onabort = () => no(t.error ?? new Error('not kept')); }); } finally { db.close(); }
}

let list: Kept[] = [], read = false; const watchers = new Set<() => void>();
/** Whoever is signed in. Two people may share a device, and neither may speak for the other. */
const me = () => client.getQueryData<Me>(['me', {}])?.email ?? '';
const refresh = async () => { const who = me(); list = (await use('readonly', (s) => s.getAll() as IDBRequest<Kept[]>)).filter((k) => k.who === who); for (const f of watchers) f(); };
export const keep = async (k: Pick<Kept, 'say' | 'files' | 'about'>) => { await use('readwrite', (s) => s.add({ ...k, at: Date.now(), who: me() })); await refresh(); };
export const forget = async (at: number) => { await use('readwrite', (s) => s.delete(at)); await refresh(); };
export const waiting = () => list;

let sending = false;
/** Send what is waiting and `fits`, oldest first. `send` fails when there is still no connection; then the rest waits too. */
export async function flush(fits: (k: Kept) => boolean, send: (k: Kept) => Promise<void>): Promise<void> {
  if (sending || !navigator.onLine) return; sending = true;
  // Two open windows must not send the same thing twice.
  const once = async () => { await refresh(); for (const k of list.filter(fits)) { await send(k); await forget(k.at); } };
  try { await (navigator.locks ? navigator.locks.request('scry.said', { ifAvailable: true }, async (lock) => { if (lock) await once(); }) : once()); } catch { /* still away */ } finally { sending = false; }
}
export function useWaiting(): Kept[] {
  return useSyncExternalStore((f) => { watchers.add(f); if (!read) { read = true; void refresh().catch(() => {}); } return () => { watchers.delete(f); }; }, waiting);
}
