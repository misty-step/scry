import type { Judgement } from '../../shared/types';
import s from './study.module.css';

export type How = Judgement['outcome'] | 'waiting';
/** How something went, as a shape: full with a tick, half full, empty, or not known yet. The same four everywhere, and never by colour. */
export const Mark = ({ is, size = 20 }: { is: How; size?: number }) => <svg className={s.mark} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
  {is === 'right' ? <><circle cx="12" cy="12" r="11" fill="currentColor" stroke="none" /><path d="m7 12.600 3.400 3.400L17 8.800" stroke="var(--bg)" /></> : is === 'close' ? <><circle cx="12" cy="12" r="9.800" /><path d="M12 2.200a9.800 9.800 0 0 0 0 19.600Z" fill="currentColor" stroke="none" /></> : <circle cx="12" cy="12" r="9.800" strokeDasharray={is === 'waiting' ? '.1 5.030' : undefined} />}
</svg>;

export const howOf = (j: Judgement): How => (j.by === 'waiting' ? 'waiting' : j.outcome);
const WORD: Record<How, string> = { right: 'Right', close: 'Close', miss: 'Not yet', waiting: 'Saved' };
export const verdictWords = (is: How, hinted: boolean) => hinted && is === 'close' ? 'Close · with a hint' : WORD[is];
/** The first thing seen after an answer, in one place for every kind of question. */
export const Verdict = ({ judged, hinted }: { judged: Judgement; hinted: boolean }) => { const is = howOf(judged); return <p className={s.verdict} data-is={is}><Mark is={is} />{verdictWords(is, hinted)}</p>; };
