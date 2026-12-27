/** What an engraving is asked for and how it is judged: the same words for the lessons that ship with Scry (scripts/scenes.mjs) and for those it makes. intent/design/DESIGN.md, "Engraved lessons". */
export interface Moment { /** The whole picture, for whoever draws it. */ draw: string; /** The one red thing. */ red: string; /** What must be so in it, for whoever checks it. */ true: string }

const HAND = 'Style: a fine nineteenth century steel engraving. Dense, confident black lines that follow the form, rich blacks, one light from the upper left. Pure white paper. The scene stands free on the white paper and fades out softly at its edges: no frame, no border, no box around it. No lettering, no numbers, no signature. Correct anatomy: every hand has five fingers.';
/** With one picture to show the style. The heart was one of two once, and the cheap model's own guard now and then took it for a wound. */
export const first = (s: Moment, shown = true) => `${shown ? 'The picture shows only the style to draw in, not what to draw.\n' : ''}Draw: ${s.draw}\nExactly one thing is coloured, in flat vermilion red: ${s.red}. Everything else is black on white.\n${HAND}`;
export const next = (s: Moment) => `Change the first picture into the next moment of the same scene. Keep the same people, clothes, objects, viewpoint, scale and light wherever they still appear.\nNext moment: ${s.draw}\nExactly one thing is coloured, in flat vermilion red: ${s.red}. Everything else is black on white, including anything that was red before.\n${HAND}`;

const DARK = 'It is not a photographic negative: light still falls from the upper left, lit skin, paper and cloth are bright with fine white lines, shadows and empty space are pure black, hair and eyes look natural. Anything red stays the same flat vermilion red.';
export const night = (more = '') => `The same scene at night, as a white line engraving on solid pure black paper, like scratchboard. Keep every person, object, position, pose and the framing exactly. ${DARK} The scene fades out into black at its edges. No frame, no lettering. ${more}`;
/** A whole lesson by night in one picture: a quarter of the price, and the four look alike. Each is half as wide, which on a phone can hardly be seen. */
export const nights = `The same four scenes of this two by two sheet at night, in the same places, as white line engravings on solid pure black paper, like scratchboard. Keep the four equal squares, and in each of them every person, object, position, pose and the framing exactly. ${DARK} Where the paper is empty it stays pure black: add no moon, stars, clouds or anything else that is not in the picture. Each scene fades out into black at its edges. No frames, no lines between the squares, no lettering.`;

export interface Mark { type: 'noul'; instructions: string }
const yes = (instructions: string): Mark => ({ type: 'noul', instructions });
/** The least that every answer must reach before a picture is kept without another try. */
export const PASS = 0.4;
/** The last two are there because a dripping red mustache and a sleeper in a suit once passed the others. */
export const asks = (s: Pick<Moment, 'red' | 'true'>, before: boolean): Record<string, Mark> => ({
  style: yes('Is the last picture in the same style as the two examples: a dense black steel engraving on white paper with vermilion red as its only colour?'),
  free: yes('Is the last picture free of any frame, border line, lettering and numbers?'),
  true: yes(`Is this true of the last picture: ${s.true}`), red: yes(`In the last picture, is the main red thing ${s.red}?`),
  sound: yes('Is everything in the last picture drawn correctly, without extra or missing limbs or fingers, impossible objects or things floating by mistake?'),
  calm: yes('Is it certain that nobody could take anything red in the last picture for blood, a wound or an injury?'),
  ...(before ? { same: yes('If the same person or object is in both the moment before and the last picture, does it look the same, with clothes and form that fit the place and time shown? If nothing appears in both, the answer is yes.') } : {}),
});
/** What the judge is shown, in order. `T` is a picture in whatever form the caller sends it. */
export const looks = <T>(style: T[], image: T, before: T | null): (string | T)[] => ['House style, two examples:', ...style, ...(before ? ['The moment before, in the same lesson:', before] : []), 'The picture to check:', image];
/** It doubts the style of a quarter of the good pictures, and of no bad one, so that answer weighs little. With it so, 6 of the 7 bad pictures in test/scenes are caught and 34 of the 41 good ones pass. */
const sure = ([k, v]: [string, number]): [string, number] => [k, k === 'style' ? Math.min(1, v * 20) : v];
/** The answer that was least sure, and which it was. */
export function weakest(marks: Record<string, number>): { least: number; worst: string } { const [worst, least] = Object.entries(marks).map(sure).sort((a, b) => a[1] - b[1])[0] ?? ['', 0]; return { least, worst }; }
/** Good enough to be shown when a second try was no better: it says what its words say, the red is where it should be, and nobody bleeds. */
export const usable = (marks: Record<string, number>) => ['true', 'red', 'calm'].every((k) => (marks[k] ?? 0) >= 0.15);
