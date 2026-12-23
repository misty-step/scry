import { ops as account } from '../account/ops.ts';
import { ops as ready } from '../account/ready.ts';
import { ops as bring } from '../bring/ops.ts';
import { ops as learn } from '../learn/ops.ts';
import { ops as lesson } from '../lesson/ops.ts';
import { ops as library } from '../library/ops.ts';
import { ops as make } from '../make/ops.ts';
import { ops as map } from '../map/ops.ts';
import { ops as talk } from '../talk/ops.ts';

/** Every operation, under the one name it has everywhere. Each area lists its own. */
export const ops = { ...learn, ...library, ...make, ...map, ...lesson, ...talk, ...bring, ...account, ...ready };
export type Ops = typeof ops;
export type OpName = keyof Ops;
