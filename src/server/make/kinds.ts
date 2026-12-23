import { kinds as bring } from '../bring/kinds.ts';
import { kinds as learn } from '../learn/kinds.ts';
import { kinds as lesson } from '../lesson/kinds.ts';
import { kinds as talk } from '../talk/alike.ts';
import { cite } from './cite.ts';
import { gloss } from './heart.ts';
import type { Kind } from './jobs.ts';
import { apart, fix, fresh } from './more.ts';
import { picture } from './pictures.ts';
import { outline, write } from './topic.ts';

/** Every kind of background work, by the name stored on the job. Each area lists its own. */
export const kinds: Record<string, Kind> = { outline, write, picture, cite, gloss, fresh, apart, fix, ...learn, ...lesson, ...talk, ...bring };
