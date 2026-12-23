import { useCallback, useState } from 'react';

const KEPT = 'scry.draft';
const read = (id: string) => { try { const d = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as { id: string; text: string } | null; return d?.id === id ? d.text : ''; } catch { return ''; } };
/** What was typed to a question survives a call, a locked phone, or a look in the library. One question waits at a time, so one draft is kept. */
export function useDraft(id: string): [text: string, set: (text: string) => void, clear: () => void] {
  const [text, put] = useState(() => read(id));
  const set = useCallback((t: string) => { put(t); try { if (t) localStorage.setItem(KEPT, JSON.stringify({ id, text: t })); else localStorage.removeItem(KEPT); } catch { /* full: only the draft is lost */ } }, [id]);
  return [text, set, useCallback(() => { try { localStorage.removeItem(KEPT); } catch { /* nothing was kept */ } }, [])];
}
