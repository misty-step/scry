import { expect, test } from 'vitest';
import { box, read } from '../src/shared/lesson.ts';
import { cleaned, finish, type Told } from '../src/server/lesson/check.ts';
import { compose } from '../src/server/lesson/compose.ts';
import { LOCK } from '../src/server/lesson/example.ts';

const step = (draw: string, more: Partial<Told> = {}): Told => ({ say: 'A sentence about what is in the picture.', draw, gone: [], guess: null, ...more });
const room = '<rect id="a" class="ink" x="40" y="40" width="120" height="120"/><rect id="b" class="soft ink" x="220" y="40" width="140" height="120"/><circle id="c" class="spot" cx="100" cy="280" r="60"/><path id="d" class="fine" d="M200 220L360 360"/>';
const move = (n: number) => step(`<rect id="a" x="${40 + n * 20}"/><circle id="c" cx="${100 + n * 40}"/>`);
const good = () => [step(room), move(1), move(2), move(3)];
const says = (told: Told[]) => finish(told).flaws.map((f) => f.says).join(' ');

test('what is not mentioned stays, and what is named changes', () => {
  const [one, two, three] = compose([
    { draw: '<rect id="wall" class="ink" x="0" y="0" width="10" height="90"/><g id="cart"><rect class="ink" width="20" height="20"/><text id="name" class="label" x="4" y="4">cart</text></g>', gone: [] },
    { draw: '<g id="cart" transform="translate(50 0)"/><circle id="sun" class="spot" r="9" under="wall"/>', gone: ['name'] },
    { draw: '<rect id="wall" height="40"/><g id="cart"><circle class="solid" r="4"/></g>', gone: [] },
  ]).map((s) => s.marks);
  expect(one!.map((m) => m.a.id)).toEqual(['wall', 'cart']);
  expect(two!.map((m) => m.a.id)).toEqual(['sun', 'wall', 'cart']); expect(two![2]).toMatchObject({ a: { transform: 'translate(50 0)' }, kids: [{ tag: 'rect' }] });
  // Its place is kept, and only the height is new. Things without a name in a group are replaced together.
  expect(three![1]!.a).toMatchObject({ width: '10', height: '40', class: 'ink' }); expect(three![2]).toMatchObject({ a: { transform: 'translate(50 0)' }, kids: [{ tag: 'circle' }] });
  expect(one![1]!.kids).toHaveLength(2);                                  // the first drawing is not touched by what came later
});

test('a thing can be moved by its name alone, and can turn into another shape', () => {
  const [, two, three] = compose([{ draw: '<path id="wing" class="soft ink" d="M0 0H9V9Z"/><g id="cart"><rect width="9" height="9"/></g>', gone: [] }, { draw: '<g id="wing" transform="rotate(20 4 4)"/><path id="cart" transform="translate(5 5)"/>', gone: [] }, { draw: '<circle id="wing" r="6"/>', gone: [] }]).map((s) => s.marks);
  expect(two).toMatchObject([{ tag: 'path', a: { d: 'M0 0H9V9Z', transform: 'rotate(20 4 4)' } }, { tag: 'g', kids: [{ tag: 'rect' }], a: { transform: 'translate(5 5)' } }]);
  expect(three![0]).toMatchObject({ tag: 'circle', a: { r: '6', class: 'soft ink', transform: 'rotate(20 4 4)' } });
});

test('the example shown to every model passes every check', () => {
  const { steps, flaws } = finish(LOCK.steps); expect(flaws).toEqual([]); expect(steps).toHaveLength(5);
  const g = steps[1]!.guess!; expect(g.options[g.right]).toBe('Bring each cut to the gap'); expect(steps.filter((s) => s.guess)).toHaveLength(1);
});

test('a lesson in which nothing can be learned from the movement is sent back', () => {
  expect(says(good())).toBe('');
  expect(says([step(room), step(room), step(room), step(room)])).toMatch(/Nothing in the drawing changes.*Things only appear and disappear/s);
  const others = '<path class="ink" d="M10 10H90V90Z"/><path class="ink" d="M110 10H190V90Z"/><path class="ink" d="M210 10H290V90Z"/><path class="ink" d="M10 110H90V190Z"/>';
  expect(says([step(room), step(others, { gone: ['a', 'b', 'c', 'd'] }), move(1), move(2)])).toMatch(/replaces almost everything/);
  expect(says(good().slice(0, 3))).toMatch(/There are 3 steps. There must be 4 to 6/);
});

test('words nobody could read are named, with where they are', () => {
  const [first, ...rest] = good();
  expect(says([{ ...first!, say: 'word '.repeat(60) }, ...rest])).toMatch(/run to 60/);
  expect(says([{ ...first!, draw: room + '<text class="label" x="30" y="390">the whole of the thing being shown</text>' }, ...rest])).toMatch(/is long. Use one or two words/);
  const crowded = room + Array.from({ length: 12 }, (_, i) => `<rect class="solid" x="${10 + (i % 4) * 97}" y="${10 + Math.floor(i / 4) * 130}" width="92" height="126"/>`).join('') + '<text class="label" x="200" y="200">lost</text>';
  expect(says([{ ...first!, draw: crowded }, ...rest])).toMatch(/“lost” has no clear place/);
  expect(says([{ ...first!, draw: room + '<g transform="rotate(170 200 200)"><text class="word" x="100" y="200">cat</text></g>' }, ...rest])).toMatch(/“cat” is upside down/);
});

test('a scene drawn past the edge is brought in whole, by the same amount in every step', () => {
  const told = good(); told[0] = { ...told[0]!, draw: told[0]!.draw.replace('x="220" y="40" width="140"', 'x="220" y="-60" width="300"') };
  const { steps } = finish(told), all = steps.map((s) => read(s.svg!).parts);
  for (const p of all.flat()) { const b = box(p); expect(Math.min(b.l, b.t)).toBeGreaterThanOrEqual(13); expect(Math.max(b.r, b.b)).toBeLessThanOrEqual(387); }
  const still = all.map((parts) => parts.find((p) => p.key === 'd')!.nums.map(Math.round)); expect(new Set(still.map(String)).size).toBe(1);
});

test('what sails right off the sheet has left, and does not make the rest smaller', () => {
  const told = good(); told[3] = step('<rect id="b" transform="translate(300 0)"/><circle id="c" cx="150"/>');
  const { steps } = finish(told), at = (n: number, key: string) => box(read(steps[n]!.svg!).parts.find((p) => p.key === key)!);
  expect(at(0, 'a')).toEqual(box(read(finish(good()).steps[0]!.svg!).parts.find((p) => p.key === 'a')!)); expect(at(3, 'b').l).toBeGreaterThanOrEqual(400);
  // Something that is never on the sheet was put there by mistake, and is brought in.
  const lost = good(); lost[0] = { ...lost[0]!, draw: lost[0]!.draw + '<rect id="far" class="ink" x="460" y="60" width="60" height="60"/>' };
  expect(box(read(finish(lost).steps[0]!.svg!).parts.find((p) => p.key === 'far')!).r).toBeLessThanOrEqual(387);
});

test('a lesson drawn by hand may have three steps, and words that change places are movement', () => {
  const words = ['<text id="x" class="word" x="80" y="120">lupus</text><text id="y" class="word" x="200" y="120">agnum</text><path id="line" class="ink" d="M40 160H360"/><path id="mark" class="fine" d="M40 200H360"/>', '<text id="x" class="word" x="200" y="120">lupus</text><text id="y" class="word" x="80" y="120">agnum</text>', '<text id="x" class="word" x="300" y="120">lupus</text>'].map((d) => step(d));
  expect(finish(words, 'hand').flaws.filter((f) => f.fatal)).toEqual([]);
  expect(says(words)).toMatch(/There are 3 steps/);
});

test('one guess, before the end, with its right answer anywhere', () => {
  const g = { prompt: 'Which way?', options: ['Up', 'Down', 'Neither'], right: 1 }, seen = new Set<number>();
  for (let i = 0; i < 40; i++) { const told = good(); told[1]!.guess = g; told[3]!.guess = g; const { steps } = finish(told), it = steps[1]!.guess!; expect(it.options[it.right]).toBe('Down'); expect(steps[3]!.guess).toBeUndefined(); seen.add(it.right); }
  expect(seen.size).toBe(3);
  const told = good(); told[1]!.guess = { ...g, right: 7 }; expect(finish(told).steps.some((s) => s.guess)).toBe(false);
});

test('what is kept of a lesson somebody else drew holds nothing but shapes', () => {
  const kept = cleaned({ kind: 'steps', steps: [{ say: 'Look.', svg: '<svg viewBox="0 0 400 400" onload="alert(1)"><script>alert(2)</script><a href="https://example.test"><rect width="9" height="9"/></a><circle class="ink" cx="50" cy="50" r="20" onclick="alert(3)" style="fill:url(https://example.test)"/></svg>' }, { say: 'And.', focus: { x: 0.5, y: 0.5, zoom: 2 } }] });
  expect(JSON.stringify(kept)).not.toMatch(/script|alert|http|style|onclick|<a/); expect(kept).toMatchObject({ steps: [{ svg: expect.stringContaining('<path') }, { focus: { zoom: 2 } }] });
});
