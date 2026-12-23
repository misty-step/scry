import { BESIDE, crowding, matrixOf, obstacles, over, read, settle, textBox, understand, write, type Part } from '../../shared/lesson.ts';
import type { LessonBody, LessonStep } from '../../shared/types.ts';
import { compose, type Written } from './compose.ts';
import { fit } from './fit.ts';

export type Purpose = 'teach' | 'help';
/** What is wrong, said so that whoever wrote it can put it right. */
export interface Flaw { step: number; says: string; /** Better no lesson than one with this in it. */ fatal: boolean }
export interface Told { say: string; draw: string; gone: string[]; guess: LessonStep['guess'] | null; /** What a repair changed, drawn on top. */ more?: Written[] }

export const WORDS = 32;
const LABELS = 5, LETTERS = 24;
export const HOW_MANY = { teach: [4, 6], /** Engraved: each costs more than a cent. */ scenes: [3, 4], help: [3, 5], /** Drawn by a person or an agent, who knows best how many it takes. */ hand: [3, 8] } as const;
type Made = keyof typeof HOW_MANY;

/** Puts a lesson together from what was written, sets it in its square, and says what is still wrong with it. */
export function finish(told: Told[], purpose: Made = 'teach'): { steps: LessonStep[]; flaws: Flaw[] } {
  const all = told.map((t) => [{ draw: t.draw, gone: t.gone }, ...(t.more ?? [])]), scenes = compose(all.flat()); let at = -1;
  const drawn = all.map((list) => { const odd = list.flatMap((_, i) => scenes[at + 1 + i]!.odd); at += list.length; const u = understand(scenes[at]!.marks); return { parts: u.parts, odd: [...new Set([...odd, ...u.odd])] }; });
  const parts = settle(fit(drawn.map((d) => d.parts)));
  const flaws = check(told.map((t, i) => ({ say: t.say.trim(), parts: parts[i]!, odd: drawn[i]!.odd })), purpose);
  const which = told.findIndex((t, i) => i < told.length - 1 && fair(t.guess));
  return { flaws, steps: told.map((t, i) => ({ say: t.say.trim(), ...(parts[i]!.length ? { svg: write(parts[i]!) } : {}), ...(i === which ? { guess: shuffled(t.guess!) } : {}) })) };
}

export const fair = (g: Told['guess']) => !!g && !!g.prompt.trim() && g.prompt.length <= 110 && g.options.length >= 2 && g.options.length <= 3 && g.options.every((o) => o.trim() && o.length <= 40) && g.right >= 0 && g.right < g.options.length;
/** The right answer lies anywhere: whoever writes three answers likes to put it in the same place. */
export function shuffled({ prompt, options, right }: NonNullable<LessonStep['guess']>) {
  const order = options.map((_, i) => [crypto.getRandomValues(new Uint32Array(1))[0]!, i] as const).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  return { prompt: prompt.trim(), options: order.map((i) => options[i]!.trim()), right: order.indexOf(right) };
}

const same = (a: Part, b: Part) => a.ops === b.ops && JSON.stringify([a.turns, a.nums.map(Math.round), a.paint]) === JSON.stringify([b.turns, b.nums.map(Math.round), b.paint]);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Everything code can see. Whether it is true, or beautiful, it cannot. */
export function check(steps: { say: string; parts: Part[]; odd: string[] }[], purpose: Made = 'teach'): Flaw[] {
  const flaws: Flaw[] = [], add = (step: number, fatal: boolean, says: string) => flaws.push({ step, fatal, says }), [least, most] = HOW_MANY[purpose]; let moves = 0;
  if (steps.length < least || steps.length > most) add(0, true, `There are ${plural(steps.length, 'step')}. There must be ${least} to ${most}.`);
  steps.forEach(({ say, parts, odd }, i) => {
    const n = i + 1, count = say.split(/\s+/).filter(Boolean).length, things = obstacles(parts), labels = parts.filter((p) => p.ops === 'T'), drawn = parts.filter((p) => p.ops !== 'T' || p.big);
    if (!count) add(n, true, 'It has no words under it.'); else if (count > WORDS) add(n, count > 48, `Its words run to ${count}. Say it in ${WORDS - 4} or fewer.`);
    if (odd.length) add(n, false, `It uses ${odd.join(', ')}, which a drawing cannot. Whatever that was is missing.`);
    if (drawn.length < 4) add(n, true, `There ${drawn.length === 1 ? 'is' : 'are'} only ${plural(drawn.length, 'shape')} in it. Draw the things themselves.`);
    const small = labels.filter((p) => !p.big); if (small.length > LABELS) add(n, small.length > LABELS + 3, `It has ${small.length} labels. Keep the three or four that matter and remove the others.`);
    labels.forEach((p, k) => {
      const at = textBox(p), bad = crowding(at, things), name = `The label “${p.words}”`;
      if (!p.big && p.words.length > LETTERS) add(n, false, `${name} is long. Use one or two words.`);
      if (matrixOf(p.turns)[0] < 0) add(n, true, `“${p.words}” is upside down. Take it out of the group that turns.`);
      if (!p.big && bad >= 60) add(n, bad >= 130, `${name} has no clear place near ${Math.round(p.nums[0]!)}, ${Math.round(p.nums[1]!)}: it lies on something dark, across an outline or over the edge. Put it on empty paper beside its thing, or leave it out.`);
      const on = labels.slice(0, k).find((q) => over(at, textBox(q), -2)), near = on ? null : labels.slice(0, k).find((q) => !p.big && !q.big && over(at, textBox(q), BESIDE - 2) && Math.abs(q.nums[1]! - p.nums[1]!) < 10);
      if (on) add(n, true, `The labels “${on.words}” and “${p.words}” lie over each other.`); else if (near) add(n, false, `The labels “${near.words}” and “${p.words}” are so close that they read as one. Put each on the far side of its own thing.`);
    });
    if (!i) return;
    const before = new Map(steps[i - 1]!.parts.map((p) => [p.key, p])), kept = parts.filter((p) => before.has(p.key)), moved = kept.filter((p) => (p.ops !== 'T' || p.big) && !same(before.get(p.key)!, p));
    if (moved.length) moves++;
    if (kept.length < Math.min(parts.length, before.size) * 0.34) add(n, true, 'It replaces almost everything that was there, so nothing can be seen to move. Keep the scene and change what the words are about.');
    else if (!moved.length && kept.length === parts.length && kept.length === before.size) add(n, false, 'Nothing in the drawing changes. Move, turn or reshape what its words are about.');
  });
  if (steps.length >= least && moves < 2) add(0, moves === 0, 'Things only appear and disappear. In at least two steps, something already drawn must move, turn or change shape, because that movement is the explanation.');
  return flaws;
}

/** Engravings that ship with Scry, and files of the person's own. Whose a file is, is asked when it is sent. */
const OWN = /^media\/file\/f_[0-9a-z]{4,40}$/, SCENE = /^(starters(\/[a-z0-9-]+)+|media\/file\/f_[0-9a-z]{4,40})$/;
/** A lesson somebody else wrote, holding nothing but what a drawing may. For lessons that come from agents, files and declarations. */
export const cleaned = (body: LessonBody): LessonBody => (body.kind !== 'steps' ? body : { kind: 'steps', steps: body.steps.map((x) => { const { svg, scene, night, ...rest } = x, kept = scene && SCENE.test(scene) ? { scene, ...(night && OWN.test(night) && OWN.test(scene) ? { night } : {}) } : {}, parts = svg ? read(svg).parts : []; return { ...rest, ...(parts.length ? { svg: write(parts) } : {}), ...kept }; }) });
