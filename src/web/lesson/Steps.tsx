import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { bare } from '../../shared/rich';
import type { Lesson, LessonStep } from '../../shared/types';
import { Picture } from '../grains/Picture';
import { now } from '../lib/api';
import { useGet } from '../lib/data';
import { Button } from '../ui/Button';
import { Rich } from '../ui/Rich';
import { useAloud } from './aloud';
import { Drawing, drawings, type DrawingHandle } from './Drawing';
import type { LessonProps } from './Lesson';
import s from './lesson.module.css';
import { Dock, Next, Sheet, Spoken } from './parts';
import { Play, usePlay } from './Play';
import { Scenes } from './Scenes';
import { resist, useSwipe } from './swipe';

/** How much of the width a finger crosses to carry one drawing all the way to the next. */
const REACH = 0.8;
const fair = (g: LessonStep['guess']) => g && g.prompt && g.options.length > 1 && g.right >= 0 && g.right < g.options.length;

/** One scene, drawn a few times. Going on moves it from one drawing to the next, and the movement is the explanation. */
export function Steps({ lesson, idea, ink, text, onDone, done = 'Next' }: LessonProps & { lesson: Lesson }) {
  const steps = useSteps(lesson), all = useMemo(() => drawings(steps), [steps]), [n, setN] = useState(0), [asking, setAsking] = useState(false), [said, setSaid] = useState<Record<number, number>>({}), [playing, setPlaying] = useState<Lesson | null>(null);
  // While engravings are still being made, the idea's own picture stands in for each until it has loaded.
  const [whole] = useState(() => steps.every((x) => x.scene)), [here, setHere] = useState<Record<number, true>>({});
  const hand = useRef<DrawingHandle>(null), slot = useRef<HTMLDivElement>(null), show = useRef<HTMLDivElement>(null), leans = useRef(false);
  const at = Math.min(n, steps.length - 1), step = steps[at]!, last = at === steps.length - 1, drawn = (i: number) => (all[i]?.length ?? 0) > 0, asks = !last && fair(step.guess) && said[at] === undefined;
  // It is offered once the drawings have said what to look for.
  const play = usePlay(idea.id, at >= steps.length - 2);
  const aloud = useAloud(playing ? '' : asking ? `${step.guess!.prompt} ${step.guess!.options.join('. ')}.` : step.say, steps[at + 1]?.say);

  const words = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (words.current) words.current.scrollTop = 0; }, [at, asking]);

  const on = () => { if (asks && !asking) setAsking(true); else { setAsking(false); if (last) onDone(); else setN(at + 1); } };
  const back = () => { if (asking) setAsking(false); else if (at > 0) setN(at - 1); };
  const pick = (i: number) => { setSaid((was) => ({ ...was, [at]: i })); setAsking(false); setN(at + 1); };
  const keys: Record<string, () => void> = { ArrowRight: on, Enter: on, ' ': on, ArrowLeft: back }; if (asking) step.guess!.options.forEach((_, i) => { keys[i + 1] = () => pick(i); });

  const swipe = useSwipe({
    tap: () => { if (!asking) on(); },
    move(dx, wide) {
      const next = at + (dx < 0 ? 1 : -1), can = drawn(at) && drawn(next) && !(dx < 0 && (asks || asking));
      if (can) hand.current?.lean(all[next]!, Math.abs(dx) / (wide * REACH)); else if (leans.current) hand.current?.go(all[at]!, 0);
      leans.current = can; show.current!.style.transform = can || (dx < 0 ? !last || asks : at > 0) ? '' : `translateX(${resist(dx, wide)}px)`;
    },
    end(dx, speed, wide) {
      const el = show.current!, was = el.style.transform, far = dx !== 0 && (Math.abs(dx) > wide * 0.28 || Math.abs(speed) > 0.35) && Math.sign(speed || dx) === Math.sign(dx), next = at + (dx < 0 ? 1 : -1);
      if (was) { el.style.transform = ''; el.animate([{ transform: was }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.23, 1, .32, 1)' }); }
      if (leans.current) hand.current?.go(all[far ? next : at]!, far ? Math.abs(speed) / (wide * REACH) : 0);
      leans.current = false; if (far) { if (dx < 0) on(); else back(); }
    },
  });

  if (playing) return <Play lesson={playing} idea={idea} ink={ink} text={text} onDone={onDone} done={done} />;
  const anyDrawn = all.some((p) => p.length), shown = (i: number) => drawn(i) || (!!steps[i]!.scene && (whole || !!here[i])), anyNot = steps.some((_, i) => !shown(i));
  return <Sheet name={idea.title} ink={ink} keys={keys} {...swipe}
    show={<div ref={show} className={s.show} data-show="">
      {steps.some((x) => x.scene) && <Scenes steps={steps} at={at} onReady={(i) => { if (!whole && !here[i]) setHere((was) => ({ ...was, [i]: true })); }} />}
      {anyNot && <div className={s.layer} data-off={shown(at) || undefined}><div ref={slot} className={s.layer} /><Picture of={idea} ink={ink} hold={1} slot={slot} focus={shown(at) ? null : (step.focus ?? null)} alt={idea.alt} /></div>}
      {anyDrawn && <div className={s.layer} data-off={!drawn(at) || undefined}><Drawing ref={hand} parts={all[at]!} /></div>}
    </div>}
    words={<div ref={words} className={s.words}>
      {steps.length > 1 && <div className={s.ticks} aria-hidden>{steps.map((_, i) => <i key={i} data-on={i <= at || undefined} />)}</div>}
      <p className="sr" aria-live="polite">{asking ? bare(step.guess!.prompt) : `Step ${at + 1} of ${steps.length}. ${bare(step.say)}`}</p>
      <div className={s.stack}>{steps.map((x, i) => <Fragment key={i}>
        <div className={s.beat} data-on={(i === at && !asking) || undefined} aria-hidden>
          {i > 0 && said[i - 1] !== undefined && <Guessed guess={steps[i - 1]!.guess!} said={said[i - 1]!} />}
          <p dir="auto" className={s.say}><Spoken text={x.say} now={i === at ? aloud.now : null} /></p>
        </div>
        {fair(x.guess) && i < steps.length - 1 && <div className={s.beat} data-on={(i === at && asking) || undefined}>
          <p dir="auto" className={s.ask}><Rich text={x.guess!.prompt} /></p>
          <div className={s.choices}>{x.guess!.options.map((o, k) => <button type="button" key={k} className={s.choice} tabIndex={i === at && asking ? 0 : -1} onClick={() => pick(k)}><Rich text={o} noLinks /></button>)}</div>
        </div>}
      </Fragment>)}</div>
    </div>}
    dock={<Dock aloud={aloud}>
      {last && play && <Button onClick={() => setPlaying(play)}>Try it</Button>}
      <Next onClick={on} look={asking ? 'soft' : 'main'}>{asking ? 'Show me' : last ? done : 'Next'}</Next>
    </Dock>} />;
}

/** What they thought, beside what is so. */
const Guessed = ({ guess, said }: { guess: NonNullable<LessonStep['guess']>; said: number }) => <p className={s.guessed}>{said !== guess.right && <span><Rich text={guess.options[said]!} /></span>}<span data-right=""><Rich text={guess.options[guess.right]!} /></span></p>;

/** An explanation for someone who is stuck, and an engraved lesson, begin as words. Their pictures follow while they are read, and the words that are being read stay as they are. */
function useSteps(lesson: Lesson): LessonStep[] {
  const given = lesson.body.kind === 'steps' ? lesson.body.steps : [], waiting = (x: LessonStep[]) => x.some((y) => !y.svg && !y.focus && !y.scene) || x.some((y) => y.scene?.startsWith('media/') && !y.night);
  // One that was kept on this device before its pictures came is asked for once. After a few minutes nothing more is on its way.
  const fresh = () => now() - lesson.createdAt < 6 * 60_000, later = useGet('lesson', { id: lesson.id }, { enabled: waiting(given), every: (d) => (!fresh() || (d?.body.kind === 'steps' && !waiting(d.body.steps)) ? false : 1500) }).data?.body;
  return later?.kind === 'steps' && later.steps.length === given.length && later.steps.every((x, i) => x.say === given[i]!.say) ? later.steps : given;
}
