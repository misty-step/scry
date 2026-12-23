/** `scry study` */
import { keepState, state } from '../files.ts';
import { Stopped } from '../keys.ts';
import type { Run } from '../main.ts';
import { PlainStage } from '../study/lines.ts';
import { Pictures } from '../study/pictures.ts';
import { Screen } from '../study/screen.ts';
import { Session, type Left } from '../study/session.ts';
import { EXIT, Trouble } from '../trouble.ts';

const LONG = 12 * 3_600_000;
export async function study(run: Run, args: string[]): Promise<number> {
  // A program wants the steps, and does the asking itself.
  if (run.json) return (await import('./operation.ts')).operation(run, 'study', args);
  const { t, api, names } = run, { env } = t.io, more = args.includes('--more'), words = args.filter((a) => a !== '--more' && a !== '--topic').map((a) => a.replace(/^--topic=/, '')), odd = words.find((a) => /^--?[a-z]/i.test(a)); if (odd) throw new Trouble(EXIT.usage, `study has no ${odd}.`, 'See scry study --help');
  const name = words.join(' '), topic = name ? await names.id(name, 'topic') : undefined;
  // Whatever was open when they left is asked first, with what they had typed. Tomorrow it is just another question.
  const last = state(env, api.url).open, open = last && !topic && Date.now() - last.at < LONG ? last : undefined, pictures = new Pictures(api, t), screen = t.live ? new Screen(t, pictures) : null, stage = screen ?? new PlainStage(t);
  const session = new Session(api, stage, pictures, { more, ...(topic ? { topic } : {}), ...(open ? { open } : {}), drawn: !!screen && t.unicode });
  let left: Left; try { await screen?.open(); left = await session.run(); } catch (e) { const got = (e as { left?: Left }).left; if (!got || !(e instanceof Stopped)) { if (got?.open) keepState(env, api.url, { open: { ...got.open, at: Date.now() } }); stage.close(); throw e; } left = got; }
  stage.close(); keepState(env, api.url, { open: left.open ? { ...left.open, at: Date.now() } : undefined }); if (left.done) return EXIT.fine;
  t.line(); t.line(t.dim(`${screen ? '  ' : ''}${left.answered ? `${left.answered} answered` : 'Stopped'}${left.left ? `, ${left.left} left today. Run scry study to go on.` : '.'}`)); return EXIT.fine;
}
