import { useLayoutEffect, useRef, useState } from 'react';
import { bare } from '../../shared/rich';
import type { IdeaCard } from '../../shared/types';
import { Picture } from '../grains/Picture';
import { useGet } from '../lib/data';
import { Button } from '../ui/Button';
import { Material, Rich, settled } from '../ui/Rich';
import { useAloud } from './aloud';
import type { LessonProps } from './Lesson';
import s from './lesson.module.css';
import { Dock, Next, Sheet, Spoken } from './parts';
import { Play, usePlay } from './Play';
import { useSwipe } from './swipe';

/** The words beside the idea's own picture. What most ideas have, and what is left when a drawing or a model cannot be shown. */
export function Words({ idea, ink, text, onDone, done = 'Next', instead }: LessonProps & { /** These words stand in for something that would not run, so it is not offered again. */ instead?: boolean }) {
  const play = usePlay(idea.id, !instead), [playing, setPlaying] = useState(false);
  const slot = useRef<HTMLDivElement>(null), prose = useRef<HTMLDivElement>(null), said = (text || idea.claim).trim(), line = idea.kind === 'line', [first = '', ...rest] = said.split(/\n\s*\n/), note = line ? rest.join('\n\n') : '', before = useBefore(idea), long = useFit(prose, slot, before + said), aloud = useAloud(playing ? '' : said);
  // A word and what it means, a number: so little is said that it is the lesson, and is set as large as a heading. Where it opens with the title, or the picture is the line's number, the title would only say it twice.
  const few = said.length <= 90 && !said.includes('\n\n'), twice = line || (few && bare(said).toLowerCase().startsWith(idea.title.toLowerCase()));
  // The words are read, so touching them does nothing. The picture beside them is not, and goes on.
  const on = useRef(false), swipe = useSwipe({ tap: () => { if (on.current) onDone(); }, move() {}, end(dx) { if (dx < -80) onDone(); } });
  if (playing && play) return <Play lesson={play} idea={idea} ink={ink} text={text} onDone={onDone} done={done} />;
  return <Sheet name={idea.title} ink={ink} long={long} keys={{ ArrowRight: onDone, Enter: onDone, ' ': onDone }} {...swipe} onPointerDownCapture={(e: React.PointerEvent) => { on.current = !!(e.target as Element).closest('[data-show]'); }}
    show={<div className={s.show} data-show=""><div ref={slot} className={s.layer} />{!long && <Picture of={idea} ink={ink} hold={1} slot={slot} alt={idea.alt} />}</div>}
    words={<div ref={prose} className={`${s.words} ${s.prose}`} data-few={!line && few ? (twice ? 'alone' : '') : undefined}>
      <h1 dir="auto" className={twice ? 'sr' : s.title}>{idea.title}</h1>
      {/* The line is what is learned. What leads up to it is smaller, and a note about it is in the voice of the app, so that nobody takes either for the line. */}
      {line ? <div className={s.lines} data-long={first.length > 70 || undefined}>
        {before && <p dir="auto" className={s.before}><span className="sr">The line before: </span><Rich text={before} /></p>}
        <p dir="auto" className={s.line}><Spoken text={first} now={aloud.now} /></p>
        {note && <Material className={s.aside} text={note} line={(t) => <Spoken text={t} now={aloud.now} />} />}
      </div> : <div className={s.text}><Material text={said} line={(t) => <Spoken text={t} now={aloud.now} />} /></div>}
    </div>}
    dock={<Dock aloud={aloud}>{play && <Button onClick={() => setPlaying(true)}>Try it</Button>}<Next onClick={onDone}>{done}</Next></Dock>} />;
}

/** A line is learned as what comes after the one before it. One text goes on from section to section; where the numbers begin again, so does another one. */
function useBefore(idea: IdeaCard): string {
  const line = idea.kind === 'line' && idea.position > 0, topic = useGet('topic', { id: idea.topic }, { enabled: line, stale: 300_000 }).data;
  const last = line ? topic?.ideas.filter((i) => i.kind === 'line' && i.position < idea.position).at(-1) : undefined;
  return last && (last.section === idea.section || (topic!.kind === 'text' && !/(^|\D)1$/.test(idea.title))) ? last.claim : '';
}

/** One screen where it can be: the picture gives way first, then the words step down in size. Only then do they scroll, without a picture. */
function useFit(prose: React.RefObject<HTMLElement | null>, slot: React.RefObject<HTMLElement | null>, text: string): boolean {
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = prose.current!, whole = el.closest('section')!, room = [0.3, 0.25, 0.21, 0.17, 0.14];
    const fit = () => {
      delete whole.dataset.long; const beside = getComputedStyle(whole).gridTemplateColumns.split(' ').length > 1;
      const fits = (n: number) => { el.dataset.fit = String(n); return el.scrollHeight <= el.clientHeight + 1 && whole.scrollHeight <= whole.clientHeight + 1 && (beside || (slot.current?.clientHeight ?? 0) >= room[n]! * whole.clientHeight); };
      let n = 0; while (n < 5 && !fits(n)) n++; el.dataset.fit = String(n); const over = n === 5 && !beside; if (over) whole.dataset.long = ''; setLong(over);
    };
    fit(); let was = whole.clientHeight + whole.clientWidth; const watch = new ResizeObserver(() => { const is = whole.clientHeight + whole.clientWidth; if (is !== was) { was = is; fit(); } });
    watch.observe(whole); void settled(text).then(() => { if (prose.current) fit(); }); return () => watch.disconnect();
  }, [prose, slot, text]);
  return long;
}
