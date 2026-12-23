/** `scry` alone: what there is, and what today asks for. */
import { until } from '../../shared/memory.ts';
import type { Today } from '../../shared/types.ts';
import type { Run } from '../main.ts';
import * as show from '../show.ts';
import { EXIT } from '../trouble.ts';

export async function home(run: Run): Promise<number> {
  const { t, api, json } = run; if (!api.token) { const { overview } = await import('../help.ts'), { commands } = await import('../main.ts'), { operations } = await import('../ops.ts'); overview(t, await operations(t.io, api).catch(() => []), commands, false); t.line(); t.line('Begin with scry login.'); return EXIT.fine; }
  const [{ topics }, { today }] = await Promise.all([api.call<{ topics: Parameters<typeof show.library>[1] }>('library', { brief: true }), api.call<{ today: Today }>('study', { n: 1 })]); if (json) { t.line(JSON.stringify({ topics, today })); return EXIT.fine; }
  show.library(t, topics); if (!topics.length) return EXIT.fine; t.line();
  t.line(today.left ? `  ${today.left === 1 ? 'One thing' : `${today.left} things`} to go over today, about ${Math.max(1, Math.round(today.minutes))} minute${Math.round(today.minutes) > 1 ? 's' : ''}. ${t.dim('scry study')}` : `  Nothing to go over right now.${today.next ? ` Next questions ${until(today.next, Date.now())}.` : ''}`); return EXIT.fine;
}
