/** Cutting a text into lines to learn: where sentences end, where someone would breathe, and that no word is ever lost. */
import { describe, expect, test } from 'vitest';
import { SAID, chosen, lined, sentences, trimmed, units } from '../src/server/make/cut.ts';
import { carried, least, shares } from '../src/server/make/recut.ts';
import { reciting } from '../src/server/make/heart.ts';
import { TEXTS } from './make/public-texts.ts';
import { MARKED } from './make/sentences.ts';

const bare = (s: string) => s.replace(/\s+/g, ''), count = (s: string) => s.split(/[\s—]+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length, prose = (t: string) => units(t, false).map((u) => u.text);

describe('where a sentence ends', () => {
  for (const [language, all] of Object.entries(MARKED)) test.each(all)(`${language}: %s`, (marked) => { expect(sentences(marked.replaceAll('‖', ''))).toEqual(marked.split('‖').map((s) => s.trim())); });
});

describe('prose, by code alone', () => {
  test('the prayer to Saint Michael', () => {
    expect(prose(TEXTS.michael!)).toEqual(['St. Michael the Archangel, defend us in battle.', 'Be our defense against the wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray,', 'and do thou, O Prince of the heavenly hosts,', 'by the power of God, thrust into hell Satan,', 'and all the evil spirits,', 'who prowl about the world seeking the ruin of souls. Amen.']);
    expect(prose(TEXTS.michael!.replace(' Amen.', '\n\nAmen.')).at(-1)).toBe('who prowl about the world seeking the ruin of souls. Amen.');
  });
  test.each(Object.entries(TEXTS))('%s: every word, no line too short or too long, none left hanging', (_, text) => {
    const lines = prose(text); expect(bare(lines.join(''))).toBe(bare(text));
    for (const l of lines) { expect(count(l), l).toBeGreaterThanOrEqual(3); expect(count(l), l).toBeLessThanOrEqual(16); if (!/[\p{P}]$/u.test(l)) expect(l).not.toMatch(/ (?:the|a|of|and|to|who|that|de|la|el|que|y|et|der|die|und|di|e|\p{L}\.|Dr\.|St\.|\d{1,2})$/u); expect(l).not.toMatch(/, (?:and|but) (?:do )?(?:thou|he|I),?$/); }
  });
  test('small things', () => {
    expect(prose('Amen.')).toEqual(['Amen.']); expect(prose('Jesus wept.\n\nThen the Jews said, See how he loved him!')).toEqual(['Jesus wept. Then the Jews said, See how he loved him!']); expect(prose('   ')).toEqual([]); expect(prose('…')).toEqual(['…']);
    expect(prose('He came. He saw. He won.')).toEqual(['He came. He saw. He won.']); expect(prose('国境の長いトンネルを抜けると雪国であった。夜の底が白くなった。信号所に汽車が止まった。')).toEqual(['国境の長いトンネルを抜けると雪国であった。', '夜の底が白くなった。', '信号所に汽車が止まった。']);
    const long = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' '); expect(prose(long).every((l) => count(l) <= 16)).toBe(true); expect(bare(prose(long).join(''))).toBe(bare(long));
  });
});

describe('what a model proposes', () => {
  const text = TEXTS.michael!;
  test('is taken, in the words of the text and not the model’s', () => {
    expect(lined(text, 0, ['st michael the archangel defend us in battle', 'Be our defense against the wickedness and snares of the devil', 'May God rebuke him, we humbly pray,', 'and do thou, O Prince of the heavenly hosts,', 'by the power of God,', 'thrust into hell Satan, and all the evil spirits,', 'who prowl about the world', 'seeking the ruin of souls. Amen.']).map((u) => u.text)).toEqual(['St. Michael the Archangel, defend us in battle.', 'Be our defense against the wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray,', 'and do thou, O Prince of the heavenly hosts,', 'by the power of God,', 'thrust into hell Satan, and all the evil spirits,', 'who prowl about the world', 'seeking the ruin of souls. Amen.']);
  });
  test('is put right where it leaves something hanging, or alone', () => {
    const lines = lined(text, 0, ['St.', 'Michael the Archangel, defend us in battle.', 'Be our defense against the', 'wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray, and do thou,', 'O Prince of the heavenly hosts, by the power of God,', 'thrust into hell Satan, and all the evil spirits,', 'who prowl about the world seeking the ruin of souls.', 'Amen.']).map((u) => u.text);
    expect(lines).toEqual(['St. Michael the Archangel, defend us in battle.', 'Be our defense', 'against the wickedness and snares of the Devil.', 'May God rebuke him, we humbly pray,', 'and do thou, O Prince of the heavenly hosts,', 'by the power of God,', 'thrust into hell Satan, and all the evil spirits,', 'who prowl about the world seeking the ruin of souls. Amen.']);
  });
  test('is left aside when a word is missing, added or changed', () => {
    const own = prose(text); for (const wrong of [[text.replace('Prince', 'King')], [text.replace(' Amen.', '')], [text, 'Amen.'], [], ['']]) expect(lined(text, 0, wrong).map((u) => u.text)).toEqual(own);
  });
});

describe('what somebody wrote around a text is not part of it', () => {
  const hail = 'Hail Mary, full of grace, the Lord is with thee. Pray for us sinners, now and at the hour of our death. Amen.', ends = 'the hour of our death. Amen.';
  test.each(['Memorize this prayer: ', 'Help me learn this:', 'Can you teach me the Hail Mary word for word? ', 'I want to know this by heart — '])('%s', (lead) => { expect(trimmed(lead + hail, 'hail mary full of grace the', ends)).toBe(hail); expect(trimmed(`${lead}“${hail}” Thank you!`, 'Hail Mary, full of grace, the', ends)).toBe(hail); });
  test('only on its first and last lines, and the marks beside its words stay', () => {
    expect(trimmed('Learn: Row, row, row your boat\nGently down the stream\nRow, row, row your boat, please', 'Row, row, row your boat', 'row, row, row your boat')).toBe('Row, row, row your boat\nGently down the stream\nRow, row, row your boat');
    expect(trimmed('Aprende esto: ¿Qué es la vida? Un frenesí.', 'Que es la vida', 'un frenesi')).toBe('¿Qué es la vida? Un frenesí.'); expect(trimmed('这首诗：床前明月光，疑是地上霜。谢谢', '床前明月光', '疑是地上霜')).toBe('床前明月光，疑是地上霜。');
  });
  test('what cannot be found there cuts nothing', () => { for (const [b, e] of [['', ''], ['Our Father who art', 'for ever and ever'], ['ail Mary', 'of our deat']] as const) expect(trimmed(hail, b, e)).toBe(hail); expect(trimmed('One two\nthree four\nfive six', 'three four', 'three four')).toBe('One two\nthree four\nfive six'); expect(trimmed('“Be still.”', 'Be still', 'Be still')).toBe('“Be still.”'); });
});

test('lines somebody chose are kept exactly, or refused', () => {
  expect(chosen(['One two three four.', 'Five six.'], ['One', 'two three four.', 'Five six.'])!.map((u) => [u.text, u.part])).toEqual([['One', 0], ['two three four.', 0], ['Five six.', 1]]);
  for (const wrong of [['One two three four. Five six.'], ['One two three four.'], ['One two three four.', 'Five six.', 'Seven.'], ['One two three for.', 'Five six.']]) expect(chosen(['One two three four.', 'Five six.'], wrong)).toBeNull();
});

describe('verse', () => {
  const sonnet = `Shall I compare thee to a summer’s day?\nThou art more lovely and more temperate:\nRough winds do shake the darling buds of May,\nAnd summer’s lease hath all too short a date;`;
  test('keeps the poet’s lines, however they hang', () => { expect(units('So much depends\nupon\n\na red wheel\nbarrow', true).map((u) => [u.text, u.part])).toEqual([['So much depends', 0], ['upon', 0], ['a red wheel', 1], ['barrow', 1]]); expect(units(sonnet, true).map((u) => u.text)).toEqual(sonnet.split('\n')); });
  test('pasted with every line apart, wider gaps are the stanzas', () => {
    expect(units(sonnet.replaceAll('\n', '\n\n'), true).map((u) => u.part)).toEqual([0, 0, 0, 0]); expect(units('Row, row,\n\nrow your boat\n\n\ngently down\n \nthe stream', true).map((u) => u.part)).toEqual([0, 0, 1, 1]);
  });
});

test('at the very beginning a sentence is asked for by its number of lines, later by itself', () => {
  const all = units(TEXTS.gettysburg!, false), ids = all.map((_, n) => `i_${n}`), of = (n: number) => reciting(all, n, ids.slice(0, n + 1), false, SAID), first = all.findIndex((u) => u.stop), next = all.findIndex((u, n) => n > first && u.stop);
  expect(of(first).find((q) => q.rung === 4)).toMatchObject({ prompt: `Say the first ${first + 1} lines.`, body: { before: '' } }); expect(of(next).find((q) => q.rung === 4)).toMatchObject({ prompt: 'Say the whole sentence.', body: { before: all[first]!.text } });
  for (let n = 0; n < all.length; n++) for (const q of of(n)) if (q.body.kind === 'recite' && !q.body.before) expect(q.prompt).not.toMatch(/whole (?:sentence|paragraph)/);
});

test('what an old line gives to each new one, and how well a joined line is known', () => {
  expect(shares(['St.', 'Michael, defend us', 'in battle.'], ['St. Michael,', 'defend us in battle.'])).toEqual([[2, 0], [7, 8], [0, 8]]);
  const m = { s: 9, f: 5, d: 5, at: 100, due: 900, reps: 4, lapses: 0, misses: 0, solid: true, rung: 4 as const, state: 2, step: 0 };
  expect(least([m, { ...m, s: 3, at: 200, due: 500, reps: 2, misses: 1, solid: false, rung: 2 }])).toEqual({ ...m, s: 3, due: 500, reps: 2, misses: 1, solid: false, rung: 2 }); expect(least([m, null])).toBeNull(); expect(least([])).toBeNull();
  // “Amen.” was never asked for: the line it joins is still known, but has to show it now. Not when that is much of the line.
  expect(carried([{ memory: m, gives: 45 }, { memory: null, gives: 4 }], 500)).toEqual({ ...m, solid: false, step: 1, due: 500 }); expect(carried([{ memory: { ...m, due: 300 }, gives: 45 }, { memory: null, gives: 4 }], 500)!.due).toBe(300);
  expect(carried([{ memory: m, gives: 30 }, { memory: null, gives: 10 }], 500)).toBeNull(); expect(carried([{ memory: null, gives: 4 }], 500)).toBeNull(); expect(carried([{ memory: m, gives: 5 }], 500)).toEqual(m);
});
