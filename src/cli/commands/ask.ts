/** `scry ask`: talk to it. What it says is printed as it comes; what it changes can be taken back. */
import { keepState, state } from '../files.ts';
import { Flow } from '../flow.ts';
import { allOf, piped } from '../input.ts';
import { remember, type Run } from '../main.ts';
import { fileAt, sent } from '../names.ts';
import { converse } from '../study/session.ts';
import { EXIT, Trouble } from '../trouble.ts';

export async function ask(run: Run, args: string[]): Promise<number> {
  const { t, api, json } = run, { io } = t, go = args.some((a) => a === '-c' || a === '--continue'), given = args.filter((a) => a !== '-c' && a !== '--continue'), paths = given.filter((a) => /[./]/.test(a) && fileAt(a)); let say = given.filter((a) => !paths.includes(a)).join(' '), thread = go ? state(io.env, api.url).thread?.id : undefined;
  if (piped(io)) { const more = (await allOf(io, say ? 200 : 0)).toString('utf8').trim(); if (more) say = [say, more].filter(Boolean).join('\n\n'); }
  const one = async (words: string, files: string[]) => {
    const flow = new Flow(t), said: string[] = [], did: { event: number; say: string }[] = []; let doing = ''; const hush = () => { if (doing) io.err.write('\r\x1b[K'); doing = ''; };
    try {
      for await (const bit of converse(api, { say: words, files, talk: true, ...(thread ? { thread } : {}) }, (id) => { thread = id; }, (it) => { if (it.did) { did.push(it.did); remember(run, { did: it.did }); } if (it.doing && t.live && !json) { hush(); doing = it.doing; io.err.write(t.dim(doing + '…')); } })) { hush(); said.push(bit); if (!json) flow.add(bit); }
    } finally { hush(); if (!json) flow.end(); if (thread) keepState(io.env, api.url, { thread: { id: thread, at: Date.now() } }); }
    if (json) t.line(JSON.stringify({ say: said.join(''), did, thread })); else for (const d of did) t.fit(`${d.say}. scry undo takes it back`).forEach((l) => t.line(t.dim(l)));
  };
  if (say || paths.length) { await one(say, await Promise.all(paths.map((p) => sent(api, p)))); return EXIT.fine; }
  if (!t.live) throw new Trouble(EXIT.usage, 'Ask something.', 'scry ask “why is thunder late?”');
  const { createInterface } = await import('node:readline/promises'), lines = createInterface({ input: io.in, output: io.out });
  try { for (; ;) { const words = (await lines.question(t.dim('› ')).catch(() => '')).trim(); if (!words) break; t.line(); await one(words, []); t.line(); } } finally { lines.close(); } return EXIT.fine;
}
