/** `scry undo` */
import { keepState, state } from '../files.ts';
import type { Run } from '../main.ts';
import { EXIT, Trouble } from '../trouble.ts';

export async function undo({ t, api, json }: Run, args: string[]): Promise<number> {
  const { env } = t.io, given = args.find((a) => !a.startsWith('--')) ?? args.find((a) => a.startsWith('--event='))?.slice(8), done = state(env, api.url).did ?? [], event = given === undefined ? done.at(-1) : Number(given);
  if (event === undefined) throw new Trouble(EXIT.usage, 'Nothing was changed from here yet.', 'To take back something else, give its number: scry undo 123'); if (!Number.isInteger(event)) throw new Trouble(EXIT.usage, `“${given}” is not the number of a change.`);
  const answer = await api.call<{ did: { event: number; say: string } }>('undo', { event }); keepState(env, api.url, { did: done.filter((n) => n !== event) }); t.line(json ? JSON.stringify(answer) : `${answer.did.say}.`.replace(/([.!?])\.$/, '$1')); return EXIT.fine;
}
