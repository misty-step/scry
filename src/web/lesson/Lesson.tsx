import { useMemo } from 'react';
import { bare } from '../../shared/rich';
import type { IdeaCard, Ink, Lesson as LessonData } from '../../shared/types';
import { Clip } from './Clip';
import { StillDrawing } from './Drawing';
import { Play } from './Play';
import { Scenes } from './Scenes';
import { Steps } from './Steps';
import { Words } from './Words';

export interface LessonProps {
  /** null: there is only the text, and the idea's own picture. */
  lesson: LessonData | null;
  idea: IdeaCard;
  ink: Ink;
  /** The lesson in words, always there. */
  text: string;
  /** The person has been through it. */
  onDone(): void;
  /** What the last button says. */
  done?: string;
}
/**
 * Teaches one idea: drawings that move from one to the next, something to play with, the part of a video that explains it, or words beside the idea's picture.
 * It fills its parent and owns the one button. Whatever cannot be shown falls back to the words.
 */
export function Lesson({ done = 'Next', ...it }: LessonProps) {
  const kind = it.lesson?.body.kind;
  if (kind === 'steps' && it.lesson!.body.kind === 'steps' && it.lesson!.body.steps.length) return <Steps key={it.lesson!.id} {...it} lesson={it.lesson!} done={done} />;
  if (kind === 'play') return <Play key={it.lesson!.id} {...it} lesson={it.lesson!} done={done} />;
  if (kind === 'clip') return <Clip key={it.lesson!.id} {...it} lesson={it.lesson!} done={done} />;
  return <Words key={it.idea.id} {...it} done={done} />;
}

/** A lesson's last drawing, still, for pages that are read. Nothing when it has none. */
export function LessonStill({ lesson, ink }: { lesson: LessonData; ink: Ink }) {
  const last = useMemo(() => (lesson.body.kind === 'steps' ? lesson.body.steps.findLast((x) => x.svg || x.scene) : undefined), [lesson]);
  return last ? <div data-ink={ink} style={{ position: 'relative', aspectRatio: 1, width: '100%' }}>{last.scene ? <Scenes steps={[last]} at={0} alt={bare(last.say)} /> : <StillDrawing svg={last.svg!} alt={bare(last.say)} />}</div> : null;
}
