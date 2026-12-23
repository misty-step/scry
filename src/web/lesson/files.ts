import type { LessonStep } from '../../shared/types';

/** Where a step's engraving is, by day and by night. One made for somebody may have none for the night, or not yet. */
export const filesOf = ({ scene = '', night }: LessonStep) => (scene.startsWith('media/') ? { day: scene, night } : { day: scene && `${scene}.webp`, night: scene && `${scene}-night.webp` });
