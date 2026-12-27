import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { Picture, preload } from '../grains/Picture';
import { useMode } from '../lib/look';
import { Start } from '../library/Start';
import { IconButton } from '../ui/Button';
import { Nav } from '../ui/Nav';
import { Asking } from './Asking';
import { End, useNothing } from './End';
import { byKeyboard } from './keys';
import { Learn } from './Learn';
import { useMoment } from './moment';
import { useSitting } from './session';
import s from './study.module.css';

export { useKeys } from './keys';

/** What drifts before anything is known, or when nothing can be. */
const DUST = { id: 'dust', picture: null, glyph: 'O' };

/** The first screen and the main one: the next idea to learn or question to answer. */
export function Study({ topic, more, first }: { topic?: string; more?: boolean; /** Begin with this question. */ first?: string }) {
  const it = useSitting({ topic, more, first }), v = it.view, { phase, step, question: q, told } = v, mode = useMode();
  const [main, setMain] = useState<HTMLElement | null>(null), slot = useRef<HTMLDivElement>(null), level = useRef(0), { hold, judging, ms } = useMoment(v);
  useEffect(() => { preload(v.ahead.slice(0, 3).map((a) => a.idea), mode); }, [v.ahead, mode]);
  // On a phone a short message goes over the picture, the one place where it covers neither words nor an answer.
  useEffect(() => { const root = document.documentElement.style, wide = matchMedia('(min-width: 900px)'), put = () => root.setProperty('--dock', wide.matches ? '40px' : 'calc(100% - var(--safe-t) - var(--safe-b) - 128px)'); put(); wide.addEventListener('change', put); return () => { wide.removeEventListener('change', put); root.removeProperty('--dock'); }; }, []);
  useTyping(main);
  if (useNothing(v, topic)) return <Start />;

  const asking = phase === 'guess' || phase === 'ask' || phase === 'judging' || phase === 'told', map = asking && q?.body.kind === 'place', drawing = q?.body.kind === 'draw' && !told, belongs = asking && !told && q?.media?.kind === 'picture' ? q.media : null, photo = asking && q?.media?.kind === 'image';
  // With a voice to follow, the picture never rests. So it gets one only while there is something to say.
  const voice = phase === 'ask' && !map && !drawing;
  const of = map || drawing || (phase === 'end' && !v.problem) ? null : belongs ? { id: belongs.src, picture: belongs.src, glyph: '' } : (step?.idea ?? DUST);
  return <main ref={setMain} className={s.study} data-ink={step?.topic.ink} data-phase={phase} data-question={q?.id} data-still={byKeyboard() || undefined}>
    <div className={s.stage} data-behind={(photo && told) || undefined}><Picture of={of} ink={step?.topic.ink} hold={belongs ? 1 : hold} ms={ms} judging={judging} slot={slot} alt={belongs?.alt ?? (step?.idea.alt || step?.idea.title)} level={voice ? level : undefined} /></div>
    <div className={s.slot} ref={slot} />
    <Nav end={<Link href="/library?add" asChild><IconButton icon="add" label="Add something to learn" /></Link>} />
    {/* Words are fitted to the screen as they appear, so the screen comes first. */}
    {main && asking && q && step && <Asking key={q.id + step.key} it={it} v={v} q={q} step={step} main={main} slot={slot} level={level} />}
    {(phase === 'lesson' || phase === 'whole') && step?.do === 'learn' && <Learn key={step.key} it={it} v={v} step={step} slot={slot} />}
    {main && phase === 'end' && <End it={it} v={v} topic={topic} main={main} />}
  </main>;
}

/** While a phone's keyboard is up the home bar is behind it, and its space is better used for words. */
function useTyping(main: HTMLElement | null) {
  useEffect(() => { const view = window.visualViewport; if (!view || !main) return; const see = () => main.toggleAttribute('data-typing', window.innerHeight - view.height * view.scale > 140); see(); view.addEventListener('resize', see); return () => view.removeEventListener('resize', see); }, [main]);
}
