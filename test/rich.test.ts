import { expect, test } from 'vitest';
import { aloud, around, bare, blocks, pieces } from '../src/shared/rich.ts';

const kinds = (s: string) => pieces(s).map((p) => (p.is === 'text' ? p.text : `<${p.is} ${p.text}${'over' in p ? '/' + p.over : 'to' in p ? ' ' + p.to : ''}>`)).join('');

test('formulas, code, stress, readings and links are found', () => {
  expect(kinds('The slope of $x^2$ at 3 is `6`.')).toBe('The slope of <math x^2> at 3 is <code 6>.');
  expect(kinds('Either \\(a+b\\) or $$\\frac{a}{b}$$')).toBe('Either <math a+b> or <show \\frac{a}{b}>');
  expect(kinds('*Gallia* est **omnis** divisa')).toBe('<em Gallia> est <strong omnis> divisa');
  expect(kinds('am*o*, am*amus*; *un*able and am*ic*us')).toBe('am<em o>, am<em amus>; <em un>able and am<em ic>us');
  expect(kinds('{漢字|かんじ} means characters, {你好|nǐ hǎo} hello')).toBe('<ruby 漢字/かんじ> means characters, <ruby 你好/nǐ hǎo> hello');
  expect(kinds('See [the paper](https://doi.org/10.1016/S0140-6736(97)11096-0).')).toBe('See <link the paper https://doi.org/10.1016/S0140-6736(97)11096-0>.');
  expect(kinds('$\\{x \\mid x > 0\\}$ and $5\\$$')).toBe('<math \\{x \\mid x > 0\\}> and <math 5\\$>');
});
test('money, sets, products, blanks and stray marks stay as they are', () => {
  for (const s of ['It costs $5 and then $10.', 'Between $5-$10 a head', 'US$6, A$7 and $8', 'The set {x | x > 0}', '2*3*4 = 24 and a * b * c', 'Fill in ____ and ___', 'f(x) = [1](2)', 'An array[0] of `', 'a $ sign', '5 * 3', 'a*b*c', 'x*y*2', 'javascript [x](javascript:alert)'])
    expect(kinds(s)).toBe(s);
  expect(kinds('Not a formula: \\$5\\$')).toBe('Not a formula: $5$');
});
test('longer text becomes paragraphs, lists, tables, code and formulas', () => {
  expect(blocks('One.\nStill one.\n\nTwo.')).toEqual([{ is: 'p', text: 'One.\nStill one.' }, { is: 'p', text: 'Two.' }]);
  expect(blocks('Endings:\n- amo, I love\n- amas, you\n  love\n\n1. first\n2. second')).toEqual([{ is: 'p', text: 'Endings:' }, { is: 'list', ordered: false, items: ['amo, I love', 'amas, you love'] }, { is: 'list', ordered: true, items: ['first', 'second'] }]);
  expect(blocks('| | Singular | Plural |\n|---|---|---|\n| 1 | amo | amamus |\n| 2 | $a\\|b$ | {你|nǐ} |')).toEqual([{ is: 'table', head: ['', 'Singular', 'Plural'], rows: [['1', 'amo', 'amamus'], ['2', '$a|b$', '{你|nǐ}']] }]);
  expect(blocks('Squares:\n```python\n[x**2 for x in y]\n```\nDone.')).toEqual([{ is: 'p', text: 'Squares:' }, { is: 'code', text: '[x**2 for x in y]', lang: 'python' }, { is: 'p', text: 'Done.' }]);
  expect(blocks('So\n$$\nE = mc^2\n$$\nholds.')).toEqual([{ is: 'p', text: 'So' }, { is: 'show', text: 'E = mc^2' }, { is: 'p', text: 'holds.' }]);
  expect(blocks('# Why\n> Look on my works,\n> ye Mighty')).toEqual([{ is: 'head', text: 'Why' }, { is: 'quote', text: 'Look on my works,\nye Mighty' }]);
  expect(blocks('In 1492. he sailed')).toEqual([{ is: 'p', text: 'In 1492. he sailed' }]); expect(blocks('')).toEqual([]);
});
test('without marks it can be said, printed or compared', () => {
  expect(bare('The area is $\\pi r^2$, *not* `2πr`.')).toBe('The area is π r², not 2πr.'); expect(bare('$\\frac{a}{b}$ of {水|みず}')).toBe('a/b of 水'); expect(bare('It costs $5 and $10')).toBe('It costs $5 and $10');
});
test('hostile text is read in no time', () => {
  const t = performance.now(); for (const s of ['$'.repeat(20_000), '*a'.repeat(10_000), '`'.repeat(20_001), '{漢'.repeat(9_000), '[a]('.repeat(9_000), '$a\\'.repeat(9_000), '|'.repeat(20_000) + '\n|-|', '**a '.repeat(9_000)]) { pieces(s); blocks(s); }
  expect(performance.now() - t).toBeLessThan(1500);
});

test('what is read out has no marks, a line for each item, and leaves code to the eyes', () => {
  expect(aloud('# Water\n\nIt *boils* at $100^\\circ$C.\n\n- one\n- **two**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet x = 1\n```')).toBe('Water\n\nIt boils at 100°C.\n\none\n\ntwo\n\na, b\n\n1, 2');
});
test('the words being heard are found in what is written, marks and all', () => {
  const text = 'First. The *force* is $F = ma$ here. Last.', said = (of: ReturnType<typeof pieces>) => of.map((p) => p.text).join('|');
  const [a, b, c] = around(text, 'The force is F = ma here.')!; expect(said(a)).toBe('First. '); expect(said(b)).toBe('The |force| is |F = ma| here.'); expect(said(c)).toBe(' Last.');
  expect(around(text, 'Not in it.')).toBeNull(); expect(around(text, '')).toBeNull();
});
